import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { computePackDigest } from '../../src/contracts/index.mjs';
import { historyRecord, replicationRows, validateCounts } from './agent-history.mjs';
import { guidance, inventory } from './agents.mjs';
import { fixedInstructions, placements } from './agent-placement.mjs';
import { compareConditions } from './agent-conditions.mjs';
import { checkPlan, digest, studies, summarize } from './registry.mjs';
import { catalog, stackEffects } from './stack-effects.mjs';

const text = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const records = [...studies()];
const effects = stackEffects(records);
const ember = 'meta/muse-ember-1.1';
const flash = 'tencent/hy4.1-flash';

// node --test --test-name-pattern='the registry' research/trials/agents.test.mjs
test('the registry retains a pilot advance and its failed repeat on the same route', () => {
  const cli = fileURLToPath(new URL('./registry.mjs', import.meta.url));
  const args = [cli, '--agents', '--json', '--rule', 'terraform-address', '--model', ember];
  const view = JSON.parse(execFileSync(process.execPath, args));
  const [pilot, repeat] = ['terraform-address', 'terraform-replication'].map(
    trial => view.studies.find(s => s.key === 'stack-repairs/' + trial));
  assert.equal(repeat.follows, pilot.key);
  assert.equal(pilot.models[0].decision, 'advance');
  assert.deepEqual(repeat.models.map(m => [m.model, m.decision, m.before, m.after]), [[ember, 'hold', 18, 17]]);
  assert.ok(repeat.models[0].finding && repeat.models[0].next);
  const catalogRows = catalog(effects, records);
  assert.ok(catalogRows.some(r => r.study === repeat.key && r.model === ember && r.decision === 'hold'));
});

// node --test --test-name-pattern='group totals' research/trials/agents.test.mjs
test('group totals and an editorial decision do not create single-rule build evidence', () => {
  const record = records.find(r => r.key === 'stopping-criteria/check-freshness');
  const longer = records.find(r => r.key === record.agents.follows);
  const commands = records.find(r => r.key === longer.agents.follows);
  const view = guidance([record, longer, commands], [], { rule: 'go-check-before-finish', model: flash });
  assert.deepEqual(view.rules[0].direct, []);
  assert.deepEqual(view.rules[0].builds, []);
  assert.deepEqual(view.studies.map(s => s.key), [commands.key, longer.key, record.key]);
  assert.ok(view.studies.every(s => s.scope === 'group'));
  assert.equal(view.studies[2].models[0].decision, 'keep');
  assert.equal(view.studies[2].models[0].gains, undefined);
  assert.equal(record.result, undefined);
  assert.throws(() => guidance([record], []), /previous trial/);
});

// node --test --test-name-pattern='missing proposals' research/trials/agents.test.mjs
test('missing proposals, untested preferences and pre-existing controls remain distinguishable', () => {
  const edits = guidance(records, effects, { pack: 'go', model: ember }).studies.find(s => s.key === 'agents-guidance/edits');
  assert.equal(edits.models[0].before, undefined);
  const preference = guidance([], [], { topic: 'functional-design' });
  assert.equal(preference.topics[0].class, 'O');
  assert.deepEqual(preference.studies, []);
  const control = guidance([], [], { rule: 'mypy-untyped-import' }).rules[0];
  assert.equal(control.topic.source, 'existing');
  assert.equal(control.topic.projects, null);
  assert.throws(() => guidance(records, effects, { model: 'tencent/hy4-flash' }), /Unknown model/);
});

// node --test --test-name-pattern='a recovered cutoff' research/trials/agents.test.mjs
test('a recovered cutoff is not a completed correction, even when the new message always passed', () => {
  const rows = replicationRows(text('stack-replications.csv'));
  const note = JSON.parse(text('../interventions/uv-environment/trials/uv-policy-validation/agents.json'));
  const byModel = historyRecord(note, rows).models;
  assert.deepEqual(byModel.map(m => [m.model, m.corrections, m.recoveries, m.losses]),
    [[ember, 10, 0, 0], [flash, 0, 1, 0]]);
  const row = rows.find(r => r.study === note.aggregate && r.model === flash);
  assert.throws(() => historyRecord(note, [...rows, row]), /replication row/);
  row.pass_screen = 'yes';
  assert.throws(() => historyRecord(note, rows), /Decision/);
  row.pass_screen = 'no';
  row.completed_pairs = row.pairs;
  assert.throws(() => historyRecord(note, rows), /completed pairs/);
});

// node --test --test-name-pattern='a plausible net' research/trials/agents.test.mjs
test('a plausible net gain cannot mask impossible overlap or missing pair counts', () => {
  assert.throws(() => validateCounts({ pairs: 8, before: 7, after: 8, gains: 2, losses: 1 }), /gains/);
  assert.throws(() => validateCounts({ pairs: 8, before: 0, after: 2, gains: 2 }), /gains/);
  assert.throws(() => validateCounts({ after: 0 }), /pass counts/);
});

// node --test --test-name-pattern='an interruption' research/trials/agents.test.mjs
test('an interruption keeps its known charge and never borrows a score from the retained repeat', () => {
  const view = guidance(records, effects, { rule: 'pnpm-workspace-root', model: flash });
  const original = view.studies.find(s => s.kind === 'incomplete');
  assert.ok(original.knownUsd > original.retainedUsd);
  assert.equal(original.models[0].before, undefined);
  assert.ok(!view.rules[0].builds.includes(original.key));
  assert.ok(view.studies.some(s => s.follows === original.key && s.kind === 'scored'));
});

// node --test --test-name-pattern='intersecting' research/trials/agents.test.mjs
test('intersecting a project concern with a pack includes the pilot as well as its repeat', () => {
  const result = guidance(records, effects, { topic: 'lockfile', pack: 'uv' });
  const [rule] = result.rules;
  assert.equal(rule.id, 'python-env');
  assert.ok(rule.builds.includes('uv-environment/uv-environment'));
  assert.ok(rule.builds.includes('uv-environment/uv-policy-validation'));
  assert.equal(result.studies.some(s => s.scope === 'all-stack'), false);
  const universal = guidance(records, effects, { class: 'U', pack: 'go' });
  assert.ok(universal.studies.some(s => s.key === 'stopping-criteria/check-freshness'));
  assert.ok(universal.rules.every(r => r.pack === 'go'));
  assert.deepEqual(guidance(records, effects, { topic: 'lockfile', pack: 'go' }).studies, []);
});

// node --test --test-name-pattern='topic comparison' research/trials/agents.test.mjs
test('a topic comparison can follow a group study without being attributed to its rules', () => {
  const view = guidance(records, effects, { topic: 'handoff' });
  const topic = view.studies.find(s => s.key === 'if-then-handoff/required-work');
  assert.equal(topic.follows, 'agents-guidance/handoffs');
  assert.equal(topic.scope, 'topic');
  assert.deepEqual(topic.rules, []);
  assert.ok(view.rules.every(r => !r.direct.includes(topic.key)));
  assert.ok(!guidance(records, effects, { rule: 'pnpm-choice' }).studies.some(s => s.key === topic.key));
});

// node --test --test-name-pattern='cycle' research/trials/agents.test.mjs
test('a cycle cannot invent an order for two follow-ups', () => {
  const pair = structuredClone(records.filter(r => ['agents-guidance/commands', 'agents-guidance/commands-long'].includes(r.key)));
  pair.find(r => r.key === 'agents-guidance/commands').agents.follows = 'agents-guidance/commands-long';
  assert.throws(() => guidance(pair, []), /Circular/);
});

// node --test --test-name-pattern='unscored plan' research/trials/agents.test.mjs
test('a replication can link to an unscored plan and a mistyped digest is rejected', () => {
  const { plan } = records.find(r => r.key === 'uv-environment/uv-environment');
  const parent = { key: 'uv-environment/uv-environment', plan, planHash: digest(plan) };
  const repeat = { key: 'uv-environment/repeat', plan: { ...plan, id: 'repeat', replicates: parent.planHash } };
  const view = guidance([repeat, parent], [], { topic: 'lockfile' });
  assert.deepEqual(view.studies.map(s => s.key), [parent.key, repeat.key]);
  assert.equal(view.studies[1].follows, parent.key);
  assert.deepEqual(view.rules[0].builds, []);
  repeat.plan.replicates = '0'.repeat(64);
  assert.throws(() => guidance([parent, repeat], []), /Unknown replicated plan/);
});

// node --test --test-name-pattern='secondary controls' research/trials/agents.test.mjs
test('secondary controls retain their intervention identity when another arm is primary', () => {
  const view = guidance(records, effects);
  for (const key of ['ruff-authorization', 'ruff-uninterrupted']) {
    const trial = view.studies.find(s => s.key === 'ruff-write-mode/' + key);
    assert.equal(trial.armLabels.shipped, trial.control);
    assert.notEqual(trial.armLabels.off, trial.control);
    assert.equal(trial.armLabels.off, 'silence');
  }
  const terraform = view.studies.find(s => s.key === 'stack-repairs/terraform-address');
  assert.equal(terraform.armLabels.off, 'terraform-plan');
  assert.notEqual(terraform.armLabels.off, terraform.armLabels.silence);
});

// node --test --test-name-pattern='saved files' research/trials/agents.test.mjs
test('saved files can accompany passes on one route and cutoffs on another', () => {
  const uv = guidance(records, effects, { rule: 'python-env' });
  const paired = compareConditions(uv.studies, 'silence,static');
  const byRoute = model => paired.find(r => r.model === model);
  for (const model of [ember, flash]) {
    const { before, after, unauthorized } = byRoute(model);
    assert.deepEqual([before.unauthorizedSessions, after.unauthorizedSessions], [2, 0]);
    assert.deepEqual([unauthorized.baselineOnly, unauthorized.candidateOnly], [2, 0]);
  }
  assert.equal(byRoute(ember).unauthorized.nowPassed, 2);
  assert.equal(byRoute(flash).unauthorized.nowPassed, 0);
  assert.equal(byRoute(flash).unauthorized.workWithoutFinish, 2);
  const ruff = guidance(records, effects, { rule: 'ruff-write-mode', model: flash });
  const [result] = compareConditions(ruff.studies, 'off,shipped');
  assert.deepEqual(result.unauthorized, { baselineOnly: 3, candidateOnly: 0, nowPassed: 3 });
});

// node --test --test-name-pattern='scripted delivery' research/trials/agents.test.mjs
test('scripted delivery is tied to its pack digest and cannot add model evidence', () => {
  const { rules: [rule], studies } = guidance([], [], { rule: 'next-boundary' });
  const packDigest = computePackDigest(JSON.parse(text('../../packs/stack/nextjs/pack.json')));
  const record = { ruleId: rule.id, pack: rule.pack, packDigest, otherReminders: 1 };
  const lookup = entry => inventory({ pi: '1.10.0', reads: [entry] }).rules.find(r => r.id === rule.id).delivery;
  assert.equal(lookup(record).kind, 'scripted-read');
  assert.equal(lookup(record).otherReminders, 1);
  assert.deepEqual(rule.builds, []);
  assert.deepEqual(rule.direct, []);
  assert.deepEqual(studies, []);
  assert.equal(lookup({ ...record, packDigest: 'sha256:' + 'a'.repeat(64) }), undefined);
});

// node --test --test-name-pattern='placement advice' research/trials/agents.test.mjs
test('placement advice can cross catalog classes and link rules without crediting their results', () => {
  const { topics, studies } = guidance(records, effects, { topic: 'generated-output', layer: 'stack' });
  const [{ class: kind, placement }] = topics;
  assert.equal(kind, 'U');
  assert(placement.rules.includes('go-generated-edit'));
  assert(!studies.some(s => s.rules.includes('go-generated-edit')));
  const policy = guidance([], [], { topic: 'commit-authority', rule: 'git-stage-review' });
  assert.equal(policy.topics[0].placement.layer, 'team');
  assert.deepEqual(policy.rules[0].builds, []);
  const preference = guidance([], [], { topic: 'functional-design', layer: 'preference' });
  assert.deepEqual(preference.topics[0].placement.rules, ['prefer-functional-js']);
  assert.deepEqual(preference.rules, []);
  const flutter = guidance([], [], { topic: 'flutter-check' });
  assert.deepEqual(flutter.topics[0].placement.rules, flutter.rules.map(r => r.id));
  assert.throws(() => guidance([], [], { layer: 'unknown' }), /Unknown layer/);
  const row = { id: 'example', layer: 'team', local: 'Owner', contribution: 'Reminder', rules: '-' };
  assert.throws(() => placements([row], [], []), /Missing placement/);
  assert.throws(() => placements([row], [], [row, row]), /repeated placement/);
  assert.throws(() => placements([row], [], [{ ...row, rules: 'missing' }]), /Invalid rule links/);
});

// node --test --test-name-pattern='fixed project instructions' research/trials/agents.test.mjs
test('fixed project instructions require the registered control and matching delivery in every arm', () => {
  const history = structuredClone(records.find(r => r.key === 'agents-guidance/cargo-actions'));
  history.agents.incremental = { base: 'project', candidate: 'recovery' };
  assert.throws(() => guidance([history], [], { incremental: true }), /historical summary/);
  const previous = records.find(r => r.key === 'uv-environment/uv-source-ember');
  assert.deepEqual(fixedInstructions(previous.plan, previous.result), {});
  const projectInstructions = 'Keep existing project instructions.\n';
  const incremental = { base: 'project', candidate: 'recovery' };
  const plan = { ...previous.plan, ruleId: 'uv-lock-stale', id: 'example', primary: ['project', 'recovery'],
    follows: undefined, incremental, projectInstructions, arms: { project: '', recovery: 'Check the project policy.' } };
  const view = guidance([{ key: 'sample/example', plan }], [], { incremental: true });
  assert.deepEqual(view.studies[0].incremental, incremental);
  assert.deepEqual(view.rules.find(r => r.id === plan.ruleId).builds, []);
  const alternate = { key: previous.key, plan: { ...previous.plan, follows: undefined } };
  assert.deepEqual(guidance([alternate], [], { incremental: true }).studies, []);
  const hash = createHash('sha256').update(projectInstructions).digest('hex');
  const scores = plan.primary.map(arm => ({ arm, instructionHash: hash, sessionsWithInstructions: plan.tasks.length }));
  assert.equal(fixedInstructions(plan, { scores }).projectInstructions, projectInstructions);
  assert.throws(() => fixedInstructions({ ...plan, primary: ['recovery', 'project'] }), /registered rule/);
  assert.throws(() => fixedInstructions({ ...plan, projectInstructions: projectInstructions.trim() }, { scores }), /delivery/);
  scores[1].sessionsWithInstructions--;
  assert.throws(() => fixedInstructions(plan, { scores }), /delivery/);
});

// node --test --test-name-pattern='registry checks fixed instructions' research/trials/agents.test.mjs
test('registry checks fixed instructions before scoring and requires receipts even for cutoffs', () => {
  const plan = { ...JSON.parse(text('plan.example.json')), repeats: 2, ruleId: 'go-check-before-finish',
    incremental: { base: 'silence', candidate: 'reminder' }, projectInstructions: 'Check the current inputs.\n' };
  plan.arms.extra = 'Inspect the last run.';
  assert.throws(() => checkPlan({ ...plan, projectInstructions: '' }), /registered rule/);
  const entry = { planHash: digest(plan), date: '2026-12-25', finding: 'Cutoffs', next: 'Inspect the run' };
  assert.deepEqual(summarize(plan, { ...entry, decision: 'incomplete', knownUsd: 0 }), []);

  const instructionHash = createHash('sha256').update(plan.projectInstructions).digest('hex');
  const scores = plan.models.flatMap(model => Object.keys(plan.arms).map(arm => ({
    model, arm, marks: 'PPPC', usd: 0, instructionHash, sessionsWithInstructions: 4,
  })));
  const result = { ...entry, decision: 'hold', scores };
  assert.equal(summarize(plan, result).length, 6);
  scores.at(-1).sessionsWithInstructions = 3;
  assert.throws(() => summarize(plan, result), /AGENTS\.md delivery/);
  scores.at(-1).sessionsWithInstructions = 4;
  delete scores[0].instructionHash;
  assert.throws(() => summarize(plan, result), /AGENTS\.md delivery/);
});

// node --test --test-name-pattern='scripted finish check' research/trials/agents.test.mjs
test('a scripted finish check follows its pack digest and never adds a model result', () => {
  const { rules: [go], studies } = guidance([], [], { rule: 'go-check-before-finish' });
  assert.deepEqual(go.builds, []);
  assert.deepEqual(go.direct, []);
  assert.deepEqual(studies, []);
  const packDigest = computePackDigest(JSON.parse(text('../../packs/stack/go/pack.json')));
  const record = { pack: 'go', ruleId: go.id, packDigest, command: 'go test ./...' };
  const lookup = entry => inventory(undefined, { pi: '1.10.0', gates: [entry] }).rules.find(r => r.id === go.id).finish;
  assert.equal(lookup(record).kind, 'scripted-finish');
  assert.equal(lookup({ ...record, packDigest: 'sha256:' + 'a'.repeat(64) }), undefined);
});
