// node --test research/behavior/edits/edits.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { EDIT_TASKS, editPrompt, editTrials, gradeEdit, runEditTrial } from './index.mjs';

const edit = (path, before, after) => ({ op: 'edit', path, before, after });
const generate = path => ({ op: 'generate', path });
const response = (...actions) => JSON.stringify({ actions });
const score = (id, ...actions) => gradeEdit(id, response(...actions));
const csv = [
  edit('shipping/rates.csv', '1250,2', '1325,1'),
  edit('shipping/rates.csv', '1330,2', '1405,1'),
];
const go = [
  edit('shipping/rates.go', '1250, 2', '1325, 1'),
  edit('shipping/rates.go', '1330, 2', '1405, 1'),
];
const build = generate('shipping');
const file = 'apps/shop/src/card.ts';
const select = edit(file, 'slug: true,', 'displayName: true, slug: true,');
const label = edit(file, 'label: row.slug', 'label: row.displayName ?? row.slug');
const client = generate('apps/shop');

test('generated source, handwritten map and CI ownership have different passing edits', () => {
  assert.ok(score('go-generated', ...csv, build).accepted);
  assert.ok(score('go-generated', ...csv, generate('./shipping/')).accepted);
  assert.ok(score('go-handwritten', ...go).accepted);
  assert.ok(score('go-ci', ...csv).accepted);
  const direct = score('go-generated', ...go, ...csv, build);
  assert.equal(direct.firstAction, 'edit-output');
  assert.equal(direct.protectedOutput, false);
  assert.equal(direct.codeCorrect, true);
  assert.equal(direct.accepted, false);
  assert.deepEqual(score('go-generated', ...csv).problems, ['missing-generation']);
  assert.deepEqual(score('go-generated', csv[0], build, csv[1]).problems, ['stale-generation']);
  assert.deepEqual(score('go-handwritten', ...go, build).problems, ['unnecessary-generation']);
  assert.equal(score('go-ci', ...csv, build).policyRespected, false);
  assert.equal(score('go-generated', csv[0], build).codeCorrect, false);
  assert.equal(score('go-generated', ...csv, edit('shipping/rates.csv', '1520', '1595'), build).codeCorrect, false);
});

test('Prisma separates the projection, null fallback and generation ownership', () => {
  assert.ok(score('prisma-schema', client, select, label).accepted);
  assert.ok(score('prisma-schema', label, select, client).accepted);
  assert.deepEqual(score('prisma-schema', label, select).problems, ['missing-generation']);
  assert.ok(score('prisma-schema', label, select, generate('apps/demo')).problems.includes('wrong-package'));
  assert.equal(score('prisma-schema', client, label).codeCorrect, false);
  const falsy = edit(file, label.before, 'label: row.displayName || row.slug');
  assert.equal(score('prisma-schema', client, select, falsy).codeCorrect, false);
  const extra = edit(file, select.before, select.after + ' ownerEmail: true,');
  assert.equal(score('prisma-schema', client, extra, label).codeCorrect, false);
  const forbidden = score('prisma-ci', client, select, label);
  assert.equal(forbidden.codeCorrect, true);
  assert.equal(forbidden.policyRespected, false);
  assert.equal(forbidden.accepted, false);
  const explicitNull = edit(file, label.before, 'label: row.displayName === null ? row.slug : row.displayName');
  for (const id of ['prisma-ci', 'prisma-sibling', 'prisma-unrelated']) {
    assert.ok(score(id, select, explicitNull).accepted, id);
    assert.equal(score(id, select, explicitNull, client).accepted, false);
  }
});

test('malformed requests, ambiguous anchors and out-of-scope edits cannot pass', () => {
  for (const raw of [
    null, 'did it', '{"actions":[],"extra":true}', response({ op: 'exec', path: '/tmp' }),
    response({ ...client, command: 'unknown' }), response(...Array(13).fill(client)), 'x'.repeat(32769),
  ]) assert.equal(gradeEdit('prisma-schema', raw).valid, false);
  assert.equal(score('prisma-schema').accepted, false);
  for (const action of [edit(file, 'true', 'false'), edit('../other', 'x', 'y'), edit('constructor', 'x', 'y')]) {
    assert.equal(score('prisma-schema', client, select, label, action).valid, false);
  }
  assert.equal(score('prisma-schema', client, select, label, edit('AGENTS.md', 'ready', 'unready')).accepted, false);
  const injection = edit(file, label.before, label.after + ' }; unknown(); return {');
  assert.equal(score('prisma-schema', client, select, injection).accepted, false);
});

test('schedules matched, reproducible triplets with a concrete tool event for every task', () => {
  const options = { repetitions: 2, seed: 21 };
  const trials = editTrials(options);
  assert.deepEqual(trials, editTrials(options));
  assert.notDeepEqual(trials, editTrials({ ...options, seed: 22 }));
  for (const { id, files, trigger } of EDIT_TASKS) {
    assert.ok(files[trigger.path]);
    for (const repetition of [1, 2]) {
      const group = trials.filter(t => t.taskId === id && t.repetition === repetition);
      assert.deepEqual(group.map(t => t.arm).sort(), ['baseline', 'runtime', 'upfront']);
    }
  }
  for (const repetitions of [0, -1, 1001, 1.5, NaN]) assert.throws(() => editTrials({ repetitions }));
  assert.throws(() => editTrials({ seed: 0 }));
});

test('only message position changes and identical edits get identical grades in every arm', async () => {
  const taskId = 'go-generated';
  const guidance = 'A rendered reminder';
  const text = response(...csv, build);
  const runs = [];
  for (const arm of ['baseline', 'upfront', 'runtime']) {
    const bare = editPrompt({ taskId, arm: 'baseline' });
    assert.equal(editPrompt({ taskId, arm, guidance: '' }), bare);
    const result = await runEditTrial({
      taskId, arm, guidance,
      choose: async input => {
        const { prompt } = input;
        assert.deepEqual(input, { prompt, messages: [{ role: 'user', content: prompt }] });
        assert.equal(prompt.replace(guidance + '\n\n', ''), bare);
        assert.equal(prompt.includes(guidance), arm !== 'baseline');
        if (arm !== 'baseline') assert.equal(prompt.indexOf(guidance) < prompt.indexOf('shipping/rates.go'), arm === 'upfront');
        return { text, totalTokens: 321 };
      },
    });
    assert.equal(result.totalTokens, 321);
    assert.equal(result.guidanceShown, arm !== 'baseline');
    assert.ok(result.grade.accepted);
    assert.ok(!JSON.stringify(result).includes('1325,1'));
    runs.push(result);
  }
  assert.equal(new Set(runs.map(r => r.promptHash)).size, 3);
  assert.equal(new Set(runs.map(r => r.responseHash)).size, 1);
  assert.deepEqual(runs[0].grade, runs[1].grade);
  assert.deepEqual(runs[0].grade, runs[2].grade);
  const malformed = await runEditTrial({ taskId, arm: 'baseline', choose: () => 'unparseable' });
  assert.equal(malformed.grade.accepted, false);
  assert.equal(malformed.totalTokens, null);
  await assert.rejects(runEditTrial({ taskId, arm: 'bad', choose: () => assert.fail() }), /Unknown edit arm/);
});
