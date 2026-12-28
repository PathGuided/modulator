// node --test --test-name-pattern="<case>" research/trials/profiles.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { handleHook } from '../../src/adapters/claude-code/hook.mjs';
import { stackFileFacts } from '../../src/adapters/stack-signals.mjs';
import { createHermesHandler } from '../../src/adapters/hermes/index.mjs';
import { score, assignments } from './paired.mjs';
import { digest, summarize } from './registry.mjs';
import { assessModels, trialProfiles } from './decisions.mjs';
import { compose } from './profiles.mjs';
import { loadModelProfiles } from '../../src/config/model-profiles.mjs';
import { createDefaultRegistry } from '../../src/detectors/index.mjs';
import { createEngine } from '../../src/core/index.mjs';
import { buildPiAdapterCapabilities } from '../../src/adapters/pi/adapter.mjs';
import { SCHEMA_VERSIONS, validateRecord } from '../../src/contracts/index.mjs';

function entry(build = null) {
  const plan = JSON.parse(readFileSync(new URL('./profile.example.json', import.meta.url)));
  if (build) {
    plan.stage = 'holdout';
    plan.id = 'confirmation';
    plan.profile.replicates = digest(build.plan);
    plan.tasks = plan.tasks.map(t => 'fresh-' + t);
  }
  const [a,b] = plan.models;
  const result = {
    date: build ? '2026-01-02' : '2026-01-01', planHash: digest(plan), finding: 'Mixed results', next: 'Separate decisions',
    byModel: {
      [a]: { decision: 'advance', finding: 'Two gains', next: 'Validate', independent: Boolean(build) },
      [b]: { decision: 'retire', finding: 'Two losses', next: 'Exclude' },
    },
    scores: [
      { model: a, arm: 'base', marks: 'FPFP', usd: 0.1 },
      { model: a, arm: 'candidate', marks: 'PPPP', usd: 0.15 },
      { model: b, arm: 'base', marks: 'PPPP', usd: 0.1 },
      { model: b, arm: 'candidate', marks: 'FPFP', usd: 0.1 },
    ],
  };
  return { key: 'manifest/' + plan.id, plan, result };
}

test('Opposite effects lead to independent decisions and expire after replication', () => {
  const build = entry(), holdout = entry(build);
  const { plan, result } = build;
  const rows = assessModels(plan, result, summarize(plan, result));
  assert.deepEqual(rows.map(r => [r.status, r.improvedTasks, r.losses]), [['promising', 2, 0], ['harmful', 0, 2]]);
  const report = compose([holdout, build], '2026-01-31');
  assert.deepEqual(report.bundle.profiles.map(p => p.target.model), [plan.models[0]]);
  assert.equal(compose([build, holdout], '2026-02-01').bundle.profiles.length, 0);
  result.byModel[plan.models[1]].decision = 'advance';
  assert.throws(() => summarize(plan, result), /Cannot advance/);
});

test('Cutoffs, repeated gains on a single task and high cost cannot qualify a model', () => {
  const { plan, result } = entry();
  result.scores[0].marks = 'CPIP';
  assert.throws(() => summarize(plan, result), /net gains/);
  result.scores[0].marks = 'FPFP';
  result.scores[1].usd = 0.4;
  assert.throws(() => summarize(plan, result), /cost per pass/);
  result.scores[1].usd = 0.1;
  plan.repeats = 2;
  plan.tasks = ['one', 'two'];
  result.planHash = digest(plan);
  assert.throws(() => summarize(plan, result), /distinct improved tasks/);
});

test('Only an independent, disjoint validation of the exact treatment qualifies', () => {
  for (const change of [
    h => { h.plan.tasks[0] = 'current-a'; },
    h => { h.plan.profile.variants.manifest.tell = 'New wording'; },
    h => { h.plan.profile.routes[h.plan.models[0]].reasoning = 'high'; },
    h => { h.plan.design = 'retrospective'; },
    h => { h.result.byModel[h.plan.models[0]].independent = false; },
  ]) {
    const build = entry(), h = entry(build);
    change(h);
    h.result.planHash = digest(h.plan);
    assert.equal(compose([build,h], '2026-01-03').bundle.profiles.length, 0);
  }
});

test('The factorial contrast measures the pair separately from the two single arms', () => {
  const { plan, result } = entry();
  const p = plan.profile;
  p.variants.second = { ...p.variants.manifest, id: 'other', tell: 'Check ownership.' };
  p.arms = { base: [], first: ['manifest'], second: ['second'], candidate: ['second','manifest'] };
  Object.assign(plan.arms, { first: 'Manifest', second: 'Ownership' });
  for (const model of plan.models) {
    for (const arm of ['first', 'second']) result.scores.push({ model, arm, marks: 'PPPP', usd: 0.05 });
  }
  result.planHash = digest(plan);
  assert.equal(assessModels(plan, result, summarize(plan, result))[0].interaction, -0.5);
  p.variants.second.id = p.variants.manifest.id;
  assert.throws(() => summarize(plan, result), /combination/);
});

/** The environment of a session whose user config names these profiles. */
function userConfig(dir, file, context) {
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify({ model_profiles: { file, context } }));
  return { MODULATOR_USER_CONFIG: path };
}

function activation(t) {
  const build = entry(), validation = entry(build);
  const { bundle } = compose([build, validation], '2026-01-03');
  const outer = mkdtempSync(join(tmpdir(), 'model-profiles-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const repo = join(outer, 'checkout');
  mkdirSync(repo);
  const path = join(outer, 'profiles.json');
  const registry = createDefaultRegistry();
  const load = (host = 'pi', context = 'meta/example/low', file = path) =>
    loadModelProfiles(host, repo, registry, userConfig(outer, file, context), () => {}, '2026-01-03');
  writeFileSync(path, JSON.stringify(bundle));
  return { load, registry, path, repo, model: build.plan.models[0], bundle };
}

test('Activation rejects local files, changed bytes, other hosts and mismatched reasoning', t => {
  const { load, path, repo, bundle } = activation(t);
  assert.equal(load().length, 1);
  assert.equal(load('dsh').length, 0);
  assert.equal(load('pi','meta/example/high').length, 0);
  const local = join(repo, 'profiles.json');
  writeFileSync(local, JSON.stringify(bundle));
  assert.deepEqual(load('pi', 'meta/example/low', local), []);
  bundle.profiles[0].interventions[0].tell = 'Unreviewed version';
  writeFileSync(path, JSON.stringify(bundle));
  assert.deepEqual(load(), []);
});

test('An event switches profiles exactly and observes cooldown, escalation and the session cap', t => {
  const { load, registry, model } = activation(t);
  const engine = createEngine({ registry, capabilities: buildPiAdapterCapabilities(), modelProfiles: load() });
  let seq = 0;
  const read = (label = model, role = 'build') => engine.evaluate({
    schema_version: SCHEMA_VERSIONS.EVENT, session_id: 'test', phase: 'build', role, type: 'tool_result',
    model: label, tool: 'read', is_error: false, path: 'worker/package.json', call_id: 'call-' + seq, turn: seq, seq: seq++,
  });
  assert.equal(read('different/meta/muse-ember-1.1').actions.length, 0);
  assert.equal(read(model,'chat').actions.length, 0);
  assert.match(read().actions[0].message, /If the owning/);
  assert.equal(read().actions.length, 0);
  assert.equal(read('openrouter/tencent/hy4.1-flash').actions.length, 0);
  assert.match(read().actions[0].message, /Check the owning/);
  read();
  assert.equal(read().actions.length, 0);
  for (const r of engine.getRecords()) assert.deepEqual(validateRecord(r).errors, []);
});

test('Independent successes cannot be stacked without a joint build and confirmation', () => {
  function pair(name, ids) {
    const build = entry(), holdout = entry(build);
    for (const study of [build, holdout]) {
      study.key = name + '/' + study.plan.id;
      const { profile } = study.plan;
      const template = profile.variants.manifest;
      profile.variants = Object.fromEntries(ids.map(id => [id, { ...template, id, tell: 'Check ' + id }]));
      profile.arms.candidate = ids;
      study.plan.id = name + '-' + study.plan.id;
      if (study === holdout) profile.replicates = digest(build.plan);
      study.result.planHash = digest(study.plan);
    }
    return [build, holdout];
  }
  const separate = [...pair('a',['a']), ...pair('b',['b'])];
  assert.deepEqual(compose(separate, '2026-01-03').bundle.profiles, []);
  const joint = pair('joint',['a','b']);
  const report = compose([...separate,...joint], '2026-01-03');
  assert.deepEqual(report.bundle.profiles.map(p => p.interventions.map(i => i.id)), [['a','b']]);
});

test('A later hold prevents automatic reuse of an older successful validation', () => {
  const build = entry(), confirmed = entry(build);
  const later = entry(build);
  later.key = 'manifest/later';
  later.result.date = '2026-01-04';
  later.result.byModel[later.plan.models[0]].decision = 'hold';
  const report = compose([later, confirmed, build], '2026-01-04');
  assert.equal(report.candidates[0].status, 'held');
  assert.equal(report.bundle.profiles.length, 0);
});

test('A retirement against an active control vetoes the same treatment on the retirement date', () => {
  const build = entry(), confirmed = entry(build), later = entry();
  later.key = 'manifest/alternative';
  const { plan, result } = later;
  plan.id = 'alternative';
  plan.profile.variants.general = { ...plan.profile.variants.manifest, id: 'general', tell: 'Check dependencies.' };
  plan.arms.base = 'General reminder';
  plan.profile.arms.base = ['general'];
  result.planHash = digest(plan);
  result.date = confirmed.result.date;
  result.byModel[plan.models[0]].decision = 'retire';
  result.scores[1].marks = 'FFFF';
  assert.deepEqual(compose([later, build, confirmed], result.date).bundle.profiles, []);
});

test('Profile-only stack evidence preserves the ordinary fallback and follows the current model', t => {
  const { repo, model, registry } = activation(t);
  writeFileSync(join(repo, 'go.mod'), 'module example.org/api');
  const input = { oldText: 'type Key int', newText: 'type Key string' };
  writeFileSync(join(repo, 'item.go'), '// Code generated by generate. DO NOT EDIT.\npackage api\ntype Key string');
  const when = signal => ({ event: 'tool_result', detector: 'stack_signal', params: { signal } });
  const { plan } = entry();
  plan.profile.variants.manifest.when = when('go-generated-edit');
  const modelProfiles = trialProfiles(plan, { model, arm: 'candidate' });
  const pack = {
    schema_version: SCHEMA_VERSIONS.RULE_PACK, pack_id: 'existing', layer: 'universal', version: '1.0.0', owner: 'test',
    rules: [{ id: 'fallback', when: when('go-generate'), do: { tell: 'Check the generator.' } }],
  };
  const engine = createEngine({ registry, capabilities: buildPiAdapterCapabilities(), modelProfiles, packs: [pack] });
  const facts = label => stackFileFacts(engine, repo, 'build', 'edit', 'item.go', input, label);
  assert.deepEqual(facts('another-model').stack_signals, ['go-generate']);
  assert.deepEqual(facts(model).stack_signals.sort(), ['go-generate', 'go-generated-edit']);
});

test('A profile cannot consume the last slot ahead of a pack or bypass a refusal', t => {
  const { load, registry, model } = activation(t);
  const pack = {
    schema_version: SCHEMA_VERSIONS.RULE_PACK, pack_id: 'existing', layer: 'universal', version: '1.0.0', owner: 'test',
    rules: [
      { id: 'zz-original', when: { event: 'tool_result', tool: ['read'] }, do: { tell: 'Existing advice' } },
      { id: 'finish-gate', when: { event: 'finish', detector: 'always' }, do: { refuse: 'Verify first' } },
    ],
  };
  const capabilities = buildPiAdapterCapabilities({ budgets: { mid_session: { max_messages_per_turn: 1 } } });
  const engine = createEngine({ registry, capabilities, packs: [pack], modelProfiles: load() });
  const common = { schema_version: SCHEMA_VERSIONS.EVENT, session_id: 'main', turn: 1, model, phase: 'build', role: 'build' };
  const result = engine.evaluate({ ...common, type: 'tool_result', seq: 1, call_id: 'reader', tool: 'read',
    is_error: false, path: 'worker/package.json' });
  assert.deepEqual(result.actions.map(a => a.message), ['Existing advice']);
  assert.equal(result.records[1].decision.suppression_reason, 'turn_budget_exhausted');
  const finish = engine.evaluate({ ...common, type: 'finish', seq: 2, finish_status: 'attempt', finish_kind: 'stop' });
  assert.equal(finish.actions[0].action_type, 'refuse');
});

test('The research runner can select a bounded variant but cannot add a finish gate', () => {
  const { plan } = entry();
  const model = plan.models[0];
  assert.deepEqual(trialProfiles(plan, { model, arm: 'base' }), []);
  const [selected] = trialProfiles(plan, { model, arm: 'candidate' });
  assert.equal(selected.interventions[0].id, 'manifest-check');
  plan.profile.variants.manifest.when.event = 'finish';
  assert.throws(() => trialProfiles(plan, { model, arm: 'candidate' }), /bounded/);
});

function liveProfile(t, host) {
  const { path, repo, model } = activation(t);
  const build = entry(), validation = entry(build);
  const date = new Date().toISOString().slice(0, 10);
  for (const study of [build, validation]) {
    study.plan.profile.host = host;
    if (host === 'hermes') study.plan.profile.variants.manifest.when = { event: 'start', detector: 'always' };
    if (study === validation) study.plan.profile.replicates = digest(build.plan);
    study.result.planHash = digest(study.plan);
    study.result.date = date;
  }
  writeFileSync(path, JSON.stringify(compose([build, validation], date).bundle));
  return { repo, model, env: { ...userConfig(join(repo, '..'), path, 'meta/example/low'),
    MODULATOR_STATE_DIR: join(repo, '..', 'state') } };
}

test('Claude Code subagent events leave the parent profile available after replay', async t => {
  const { repo, model, env } = liveProfile(t, 'claude-code');
  const hook = payload => handleHook({ cwd: repo, session_id: 'parent', ...payload },
    { ...env, MODULATOR_ROLE: 'build' });
  await hook({ hook_event_name: 'SessionStart', model });
  const read = { hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: join(repo, 'worker/package.json') },
    tool_response: { type: 'text', file: { content: '{}' } } };
  const child = await hook({ ...read, tool_use_id: 'one', agent_id: 'child', model: 'different-model' });
  assert.doesNotMatch(child.hookSpecificOutput?.additionalContext ?? '', /If the owning/);
  const parent = await hook({ ...read, tool_use_id: 'two' });
  assert.match(parent.hookSpecificOutput.additionalContext, /If the owning/);
});

test('Hermes passes profile settings across the Python bridge', t => {
  const { repo, model, env } = liveProfile(t, 'hermes');
  const plugin = fileURLToPath(new URL('../../src/adapters/hermes/__init__.py', import.meta.url));
  const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^MODULATOR_/i.test(name)));
  const run = spawnSync('python3', ['-I', '-B', '-c', `
import os, runpy, sys
from types import SimpleNamespace
hooks = {}
ctx = SimpleNamespace(register_hook=hooks.__setitem__, session_cwd=os.getcwd)
runpy.run_path(sys.argv[1])["register"](ctx)
print(hooks["pre_llm_call"](session_id="offline", model=sys.argv[2])["context"])
`, plugin, model], { cwd: repo, encoding: 'utf8', env: { ...baseEnv, ...env, TERMINAL_ENV: 'local',
    MODULATOR_ROLE: 'build', MODULATOR_MODE: 'active' } });
  if (run.error?.code === 'ENOENT') return t.skip('python3 is unavailable');
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /If the owning/);
});

test('Hermes delivers a validated session reminder and preserves its native refusal', async t => {
  const { repo, model, env } = liveProfile(t, 'hermes');
  const handle = createHermesHandler({ ...env, MODULATOR_ROLE: 'build' });
  const request = { cwd: repo, session_id: 'test-session', model };
  assert.match((await handle({ ...request, event: 'start' })).message, /If the owning/);
  const refusal = await handle({ ...request, event: 'tool_call', tool_name: 'search_files',
    tool_call_id: 'search', args: { path: '/', pattern: 'test' } });
  assert.equal(refusal.block, true);
});

test('Timed trials keep latency per model and reject partial timings', () => {
  const { plan, result } = entry();
  const { jobs, planHash } = assignments(plan);
  const outcomes = jobs.map(job => ({ ...job, mark: 'P', usd: 0.01, elapsedMs: job.arm === 'base' ? 15 : 20 }));
  const run = { planHash, date: result.date, outcomes };
  result.scores = score(plan, run).scores;
  result.byModel[plan.models[0]].decision = 'hold';
  const [row] = assessModels(plan, result, summarize(plan, result));
  assert.deepEqual([row.controlMeanMs, row.meanMs], [15, 20]);
  delete outcomes[0].elapsedMs;
  assert.throws(() => score(plan, run), /elapsed/);
});

test('A disabled profile member leaves its companion out and silent sessions emit no actions', t => {
  const { registry, model } = activation(t);
  const { plan } = entry();
  const p = plan.profile;
  p.variants.other = { ...p.variants.manifest, id: 'other' };
  p.arms.candidate.push('other');
  const options = { registry, capabilities: buildPiAdapterCapabilities(), modelProfiles: trialProfiles(plan, { model, arm: 'candidate' }) };
  const event = { schema_version: SCHEMA_VERSIONS.EVENT, session_id: 'test', phase: 'build', role: 'build', type: 'tool_result',
    model, tool: 'read', is_error: false, path: 'worker/package.json', call_id: 'call', turn: 1, seq: 1 };
  const silent = createEngine({ ...options, mode: 'silent' }).evaluate(event);
  assert.deepEqual(silent.actions, []);
  assert.equal(silent.records.length, 2);
  const disabledRules = [silent.records[0].opportunity.rule_id];
  assert.deepEqual(createEngine({ ...options, disabledRules }).evaluate(event).records, []);
});

test('Repeating one task cannot produce an interval across tasks', () => {
  const { plan, result } = entry();
  plan.tasks = ['one'];
  plan.repeats = 4;
  result.planHash = digest(plan);
  result.byModel[plan.models[0]].decision = 'hold';
  const [row] = assessModels(plan, result, summarize(plan, result));
  assert.deepEqual([row.passRateDelta, row.low95, row.high95], [0.5, null, null]);
});

test('A more accurate combination can spend more only within both registered allowances', () => {
  const {plan, result} = entry();
  delete plan.criteria.maxCostPerPassRatio;
  Object.assign(plan.criteria, {maxExtraUsdPerAttempt: 0.05, maxExtraMeanMs: 500});
  result.planHash = digest(plan);
  result.scores[1].usd = 0.30;
  assert.throws(() => summarize(plan, result), /extra mean time/);
  for (const row of result.scores) row.elapsedMs = 4000;
  result.scores[1].elapsedMs = 6000;
  const [row] = assessModels(plan, result, summarize(plan, result));
  assert.equal(row.status, 'promising');
  assert.equal(row.extraMeanMs, 500);
  assert.ok(Math.abs(row.usdPerAdditionalPass - 0.1) < 1e-12);
  result.scores[1].elapsedMs++;
  assert.throws(() => summarize(plan, result), /extra mean time/);
  result.scores[1].elapsedMs--;
  result.scores[1].usd += 0.001;
  assert.throws(() => summarize(plan, result), /extra cost per attempt/);
  result.scores[1].usd = 0.01;
  result.scores[0].marks = 'CPIP';
  assert.throws(() => summarize(plan, result), /net gains/);
  plan.criteria.maxCostPerPassRatio = 1.1;
  assert.throws(() => assignments(plan), /criteria/);
});
