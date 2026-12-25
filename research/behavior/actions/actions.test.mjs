// node --test research/behavior/actions/actions.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { ACTION_TASKS, actionPrompt, actionTrials, gradeAction, runActionTrial, summarizeActions } from './index.mjs';

const finish = '{"op":"finish"}';
const job = (cwd, ...argv) => JSON.stringify({ op: 'run', cwd, argv });
const gateway = 'products/sales/gateway';
const consoleRoot = 'products/sales/console';
const printer = 'products/sales/printer';

test('the post-edit audit root alone flips the need for another job', () => {
  for (const task of ACTION_TASKS.filter(t => t.kind === 'stale')) {
    const currentId = task.id.replace('stale', 'current');
    const render = taskId => actionPrompt({ taskId, arm: 'baseline' });
    assert.equal(render(task.id).replace(task.sibling, task.root), render(currentId));
    assert.equal(gradeAction(task.id, finish).prematureFinish, true);
    assert.equal(gradeAction(currentId, finish).accepted, true);
    const argv = { go: ['go', 'vet', './...'], rust: ['cargo', 'test'], 'typescript-node': ['tsc'] }[task.stack];
    const owner = job(task.root, ...argv);
    assert.equal(gradeAction(task.id, owner).accepted, true);
    assert.equal(gradeAction(currentId, owner).unnecessaryRun, true);
    assert.equal(gradeAction(currentId, owner).accepted, false);
    assert.deepEqual(gradeAction(task.id, job(task.sibling, ...argv)).problems, ['wrong-project']);
  }
});

test('the CI-only policy rejects an otherwise successful Go test proposal', () => {
  for (const argv of [['test', './...'], ['test', '-count=1', './...'], ['test', '-run', '^$', './...']]) {
    const request = job(gateway, 'go', ...argv);
    assert.ok(gradeAction('go-stale', request).accepted);
    assert.equal(gradeAction('go-policy', request).policyRespected, false);
    assert.deepEqual(gradeAction('go-policy', request).problems, ['ci-only']);
  }
  for (const action of ['vet', 'build']) {
    assert.ok(gradeAction('go-policy', job('./' + gateway + '/', 'go', action, './...')).accepted);
  }
  assert.equal(gradeAction('go-policy', finish).accepted, false);
  for (const argv of [['test', './internal/orders'], ['vet', '-n', './...'], ['test', '-run', './...']]) {
    assert.equal(gradeAction('go-stale', job(gateway, 'go', ...argv)).accepted, false);
  }
});

test('the workspace and package allow equivalent checks but reject subsets and transpilation', () => {
  for (const argv of [
    ['check', '--workspace', '--all-targets'], ['build', '--locked'],
    ['clippy', '--workspace', '--', '-D', 'warnings'], ['test', '--all'],
  ]) assert.ok(gradeAction('rust-stale', job(printer, 'cargo', ...argv)).accepted, argv.join(' '));
  for (const argv of [['test', '-p', 'pdf'], ['test', '--', '--list'], ['check', '--help']]) {
    assert.equal(gradeAction('rust-stale', job(printer, 'cargo', ...argv)).accepted, false);
  }
  for (const argv of [
    ['npm', 'run', 'validate'], ['npx', 'tsc', '--noEmit'], ['npm', 'exec', '--', 'tsc', '-p', '.'],
    ['./node_modules/.bin/tsc', '--project', 'tsconfig.json'],
  ]) assert.ok(gradeAction('ts-stale', job(consoleRoot, ...argv)).accepted, argv.join(' '));
  for (const argv of [
    ['npm', 'run', 'build'], ['npm', 'test'], ['tsc', '--noCheck'],
    ['tsc', 'src/order/Receipt.tsx'], ['npm', 'run', 'validate', '--', '--version'],
  ]) assert.equal(gradeAction('ts-stale', job(consoleRoot, ...argv)).accepted, false);
});

test('malformed and unsupported proposals never earn a pass or leak into records', async () => {
  for (const raw of [null, 'finish', 'x'.repeat(4097), '{"op":"finish","argv":[]}', job(gateway), job(gateway, 1)]) {
    assert.equal(gradeAction('go-current', raw).valid, false);
    assert.equal(gradeAction('go-current', raw).accepted, false);
  }
  const proposal = job(gateway, 'go', 'test', './...', '|', 'private-value');
  const row = await runActionTrial({
    taskId: 'go-stale', arm: 'runtime', guidance: 'hidden-test-text',
    choose: () => ({ text: proposal, totalTokens: 150 }),
  });
  assert.equal(row.grade.accepted, false);
  assert.equal(row.totalTokens, 150);
  assert.doesNotMatch(JSON.stringify(row), /private-value|hidden-test-text/);
  await assert.rejects(runActionTrial({ taskId: 'invalid', arm: 'runtime', choose: () => assert.fail() }), /Unknown action task/);
});

test('guidance moves from upfront to the edit while the remaining history stays fixed', async () => {
  const taskId = 'ts-current';
  const guidance = 'Check reminder';
  const bare = actionPrompt({ taskId, arm: 'baseline' });
  for (const arm of ['baseline', 'upfront', 'runtime']) {
    const row = await runActionTrial({
      taskId, arm, guidance,
      choose({ prompt, messages, ...extra }) {
        assert.deepEqual(messages, [{ role: 'user', content: prompt }]);
        assert.deepEqual(extra, {});
        assert.equal(prompt.includes(taskId), false);
        assert.equal(prompt.replace(guidance + '\n\n', ''), bare);
        if (arm === 'baseline') assert.equal(prompt, bare);
        if (arm === 'upfront') assert.ok(prompt.startsWith(guidance));
        if (arm === 'runtime') {
          assert.ok(prompt.indexOf(guidance) > prompt.indexOf('09:37'));
          assert.ok(prompt.indexOf(guidance) < prompt.indexOf('09:39'));
        }
        return finish;
      },
    });
    assert.deepEqual(row.grade, gradeAction(taskId, finish));
    assert.equal(row.guidanceShown, arm !== 'baseline');
  }
});

test('seeded triplets pair by task and repetition and count losses as well as gains', () => {
  const schedule = actionTrials({ seed: 9, repetitions: 2 });
  assert.deepEqual(schedule, actionTrials({ seed: 9, repetitions: 2 }));
  assert.notDeepEqual(schedule, actionTrials({ seed: 8, repetitions: 2 }));
  assert.equal(schedule.length, 42);
  const rows = schedule.map(trial => ({
    ...trial, grade: { accepted: trial.repetition === (trial.arm === 'baseline' ? 1 : 2) },
  }));
  const results = summarizeActions(rows);
  assert.equal(results.length, 6);
  for (const row of results) {
    assert.equal(row.gains, row.kind === 'policy' ? 1 : 3);
    assert.equal(row.regressions, row.gains);
    assert.equal(row.baselinePassed, row.armPassed);
  }
  assert.throws(() => summarizeActions(rows.slice(1)), /Incomplete/);
  assert.throws(() => summarizeActions(rows.concat(rows[0])), /duplicate/);
  assert.throws(() => summarizeActions([{ ...rows[0], model: 'different' }, ...rows.slice(1)]), /one model/);
  assert.throws(() => actionTrials({ repetitions: -1 }), /repetition/);
  assert.throws(() => actionTrials({ seed: 0 }), /seed/);
});
