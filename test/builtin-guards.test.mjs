import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { buildPiAdapterCapabilities, createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import { captureObservationsForEvent as observeDsh } from '../src/adapters/dsh/observations.mjs';
import { captureObservationsForEvent as observeOpenCode } from '../src/adapters/opencode/observations.mjs';
import { captureObservationsForEvent as observePi } from '../src/adapters/pi/observations.mjs';
import { createOpenCodePluginRuntime } from '../src/adapters/opencode/index.mjs';
import { attachDshModulator } from '../src/adapters/dsh/plugin.mjs';
import { createHermesHandler } from '../src/adapters/hermes/index.mjs';
import { CLAUDE_CODE_HOST, prepareClaudeReviews, resolveHookConfig } from '../src/adapters/claude-code/hook.mjs';
import { reviewerArgs } from '../src/adapters/claude-code/spawn-review.mjs';
import { CODEX_HOST } from '../src/adapters/codex/index.mjs';
import { BUILTIN_GUARDS, isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { loadBehavioralProfileOverrides } from '../src/config/behavioral-profiles.mjs';
import { resolveBehavioralProfile, resolveWorkloadThinking, setCustomBehavioralOverrides, validateBehavioralProfileBundle } from '../src/config/family-policy.mjs';
import { resolveSessionConfig } from '../src/config/resolve-config.mjs';
import { BEHAVIORAL_TRAIT_KEYS, matchesModelCondition, SCHEMA_VERSIONS, validateRulePack } from '../src/contracts/index.mjs';
import { buildReturnShapeConsumerNote } from '../src/adapters/pi/return-shape-guard.mjs';
import { buildZeroHitSearchFallbackNote, extractZeroHitSearchQuery } from '../src/adapters/pi/zero-hit-search-fallback.mjs';
import { runCli } from '../src/cli/modulator.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { extractInterfaceCone } from '../src/harness/second-look.mjs';

// One case: node --test --test-name-pattern='<name>' test/builtin-guards.test.mjs
function project(t, files = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-guards-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  const write = (path, text) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  mkdirSync(cwd);
  execFileSync('git', ['init', '-q'], { cwd });
  for (const [path, text] of Object.entries(files)) write(path, text);
  execFileSync('git', ['add', '-A'], { cwd });
  return { outer, cwd, write };
}

test('Fireworks HY4.1 Flash uses the HY4.1 profile and workload reasoning policy', () => {
  const model = 'fireworks/accounts/fireworks/models/hy4p1-flash';

  assert.deepEqual(resolveBehavioralProfile(model).matched_overrides, ['override:hy4.1-flash']);
  assert.equal(resolveWorkloadThinking(model, 'build', 'low').thinking, 'high');
  for (const workload of ['review', 'second_look', 'witness']) {
    assert.equal(resolveWorkloadThinking(model, workload, 'high').thinking, 'low', workload);
  }
});

test('disabled_rules comes before behavioral traits and the model family', () => {
  assert.equal(isGuardEnabled('fisheye-read'), false);
  assert.equal(isGuardEnabled('dimensional-guard'), false);
  assert.equal(isGuardEnabled('sink-taint-guard'), true);
  assert.equal(isGuardEnabled('sink-taint-guard', { disabledRules: ['sink-taint-guard'] }), false);
  const deepseek = 'deepseek/deepseek-v4.1-flash';
  const hy = 'openrouter-tencent/tencent/hy4.1-flash';
  const ember = 'openrouter-meta/meta/muse-ember-1.1';
  assert.equal(isGuardEnabled('hoare-shared-guard'), false);
  assert.equal(isGuardEnabled('hoare-shared-guard', { model: deepseek }), true);
  assert.equal(isGuardEnabled('hoare-shared-guard', { model: deepseek, disabledRules: ['hoare-shared-guard'] }), false);
  // Contraindicated traits turn off retire-mismatched guards automatically while keeping targeted traits active.
  assert.equal(isGuardEnabled('exception-contract-guard', { model: deepseek }), true);
  assert.equal(isGuardEnabled('exception-contract-guard', { model: hy }), false);
  assert.equal(isGuardEnabled('nonvacuous-test-guard', { model: hy }), true);
  assert.equal(isGuardEnabled('nonvacuous-test-guard', { model: deepseek }), false);
  assert.equal(isGuardEnabled('rothermel-verify', { model: ember }), true);
  assert.equal(isGuardEnabled('rothermel-verify', { model: deepseek }), true);
  assert.equal(isGuardEnabled('rothermel-verify', { model: hy }), false);
  // Phase 2 trait-promoted guards:
  assert.equal(isGuardEnabled('return-shape-guard', { model: hy }), true);
  assert.equal(isGuardEnabled('return-shape-guard', { model: ember }), true);
  assert.equal(isGuardEnabled('return-shape-guard', { model: deepseek }), false);
  assert.equal(isGuardEnabled('zero-hit-search-fallback', { model: deepseek }), true);
  assert.equal(isGuardEnabled('zero-hit-search-fallback', { model: hy }), true);
  assert.equal(isGuardEnabled('zero-hit-search-fallback', { model: ember }), false);
  assert.equal(isGuardEnabled('late-spec-recall', { model: 'deepseek/deepseek-flash' }), true);
  assert.equal(isGuardEnabled('late-spec-recall', { model: deepseek }), true);
  assert.equal(isGuardEnabled('late-spec-recall', { model: hy }), true);
  assert.equal(isGuardEnabled('late-spec-recall', { model: ember }), false);
  assert.equal(isGuardEnabled('sprinter-closeout-spec-recall', { model: ember }), true);
  assert.equal(isGuardEnabled('sprinter-closeout-spec-recall', { model: deepseek }), false);
  assert.equal(isGuardEnabled('sprinter-auto-certification', { model: ember }), true);
  assert.equal(isGuardEnabled('sprinter-auto-certification', { model: deepseek }), false);
  assert.equal(isGuardEnabled('claim-scope-counterexample-review', { model: ember }), true);
  assert.equal(isGuardEnabled('claim-scope-counterexample-review', { model: deepseek }), false);
  assert.equal(isGuardEnabled('probe-drift-review-audit', { model: ember }), true);
  assert.equal(isGuardEnabled('probe-drift-review-audit', { model: deepseek }), false);
  assert.equal(isGuardEnabled('pre-review-probe-ratchet', { model: ember }), false);
  assert.equal(isGuardEnabled('pre-review-probe-ratchet', { model: deepseek }), true);
  assert.equal(isGuardEnabled('workbench-soft-failure-guard', { model: ember }), true);
  assert.equal(isGuardEnabled('workbench-soft-failure-guard', { model: deepseek }), false);
  assert.equal(isGuardEnabled('late-spec-recall', { model: 'anthropic/claude-opus-4-6' }), false);
  assert.equal(isGuardEnabled('independent-followup-review', { model: deepseek }), true);
  assert.equal(isGuardEnabled('independent-followup-review', { model: ember }), true);
  assert.equal(isGuardEnabled('independent-followup-review', { model: deepseek, disabledRules: ['independent-followup-review'] }), false);
  assert.equal(isGuardEnabled('stuck-repair-tabu-ledger', { model: hy }), true);
  assert.throws(() => isGuardEnabled('fisheye'), /Unknown built-in guard/);
});

test('no guard has the ID of a bundled rule, because disabled_rules would then turn off both', () => {
  const packs = new URL('../packs/', import.meta.url);
  const rules = new Set(readdirSync(packs, { recursive: true }).filter((path) => path.endsWith('pack.json'))
    .flatMap((path) => JSON.parse(readFileSync(new URL(path.replaceAll('\\', '/'), packs))).rules.map(({ id }) => id)));
  assert.ok(rules.size > 50);
  assert.deepEqual(BUILTIN_GUARDS.map(({ id }) => id).filter((id, i, ids) => rules.has(id) || ids.indexOf(id) !== i), []);
});

// The edit makes `load` throw where it returned null, and the file has a generated-file banner.
const BEFORE = '// Code generated by tool. DO NOT EDIT.\nexport function load(id) {\n  if (!id) return null;\n  return { id };\n}\n';
const AFTER = BEFORE.replace('return null', "throw new MissingIdError(id)");

async function guardController(cwd, outer, model, disabledRules = []) {
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({ cwd, scratchDir: join(outer, 'scratch'), registry, mode: 'active' });
  const engine = createEngine({ packs: [], registry, capabilities: buildPiAdapterCapabilities() });
  const pi = createPiHookController({ adapter, engine, cwd, role: 'build', mode: 'active', disabledRules });
  await pi.onSessionStart({ session_id: 'guards', role: 'build', mode: 'active', model }, { cwd });
  return pi;
}

async function notesAfterEdit(t, disabledRules) {
  const { cwd, outer, write } = project(t, {
    'src/load.mjs': BEFORE,
    'src/use.mjs': "import { load } from './load.mjs';\nexport function name(id) {\n  const item = load(id);\n  return item ? item.id : 'none';\n}\n",
  });
  const pi = await guardController(cwd, outer, 'acme/one', disabledRules);
  const event = { toolName: 'edit', toolCallId: 'e1', input: { path: 'src/load.mjs', oldText: 'return null', newText: "throw new MissingIdError(id)" } };
  await pi.onToolCall(event);
  write('src/load.mjs', AFTER);
  const result = await pi.onToolResult({ ...event, isError: false, content: [{ type: 'text', text: 'ok' }] });
  const text = (result?.content ?? []).map((part) => part.text).join('\n');
  return { exception: /Nullable->Throw/.test(text), provenance: /provenance/i.test(text) };
}

test('a disabled guard is silent and the others still report', async (t) => {
  assert.deepEqual(await notesAfterEdit(t, []), { exception: true, provenance: true });
  assert.deepEqual(await notesAfterEdit(t, ['exception-contract-guard']), { exception: false, provenance: true });
  assert.deepEqual(await notesAfterEdit(t, ['codegen-provenance']), { exception: true, provenance: false });
  // This one used to turn off every guard that compares an edit.
  assert.deepEqual(await notesAfterEdit(t, ['unread-coherence']), { exception: true, provenance: true });
});

test('hub-topology can be turned off in the start facts of every kind of host', (t) => {
  const files = { 'src/hub.mjs': 'export const hub = 1;\n' };
  for (let i = 0; i < 8; i += 1) files[`src/user-${i}.mjs`] = "import { hub } from './hub.mjs';\nexport const x = hub;\n";
  const { cwd } = project(t, files);
  for (const observe of [observePi, observeDsh, observeOpenCode]) {
    const facts = (disabledRules) => observe({ cwd, eventType: 'start', role: 'build', disabledRules }).facts.facts;
    assert.match(facts([]), /hub\.mjs/);
    assert.doesNotMatch(facts(['hub-topology']), /hub\.mjs/);
  }
});

test('second-look-zero-import-seams can be turned off for the context of a second look', (t) => {
  const { cwd } = project(t, {
    'server/routes.mjs': "app.get('/v1/items/:id', (req, res) => res.json({ total: 1 }));\n",
    'web/client.mjs': "export const item = (id) => fetch(`/v1/items/${id}`).then((r) => r.json()).then((d) => d.count);\n",
  });
  const diff = [
    'diff --git a/server/routes.mjs b/server/routes.mjs', '--- a/server/routes.mjs', '+++ b/server/routes.mjs', '@@ -1 +1 @@',
    "-app.get('/v1/items/:id', (req, res) => res.json({ count: 1 }));", "+app.get('/v1/items/:id', (req, res) => res.json({ total: 1 }));", '',
  ].join('\n');
  assert.match(extractInterfaceCone(cwd, diff), /web\/client\.mjs/);
  assert.doesNotMatch(extractInterfaceCone(cwd, diff, { disabledRules: ['second-look-zero-import-seams'] }), /web\/client\.mjs/);
});

const SAVED = { opinions: ['test-first'], disabled_rules: ['batch-calls'], review_model: 'acme/one', second_look_model: 'anthropic/opus:low' };

function saved(t, data = SAVED, files = {}) {
  const { outer, cwd } = project(t, files);
  const path = join(outer, 'user.json');
  writeFileSync(path, JSON.stringify(data));
  return { cwd, stateDir: join(outer, 'state'), env: { MODULATOR_USER_CONFIG: path, MODULATOR_ROLE: 'build', MODULATOR_STATE_DIR: join(outer, 'state') } };
}
const hasOpinion = ({ packs }) => packs.some(({ pack_id: id, status }) => /test-first/.test(id) && status === 'loaded');
const isActive = ({ activeRules }, id) => activeRules.some(({ rule }) => rule.id === id);

test('OpenCode uses the saved opinions, rules and mode', async (t) => {
  const { cwd, env } = saved(t);
  const { resolution, mode } = await createOpenCodePluginRuntime({ directory: cwd }, {}, env);
  assert.deepEqual([hasOpinion(resolution), isActive(resolution, 'batch-calls'), mode], [true, false, 'active']);
});

test('OpenCode and dsh honor explicit off before activation checks', async (t) => {
  const { cwd, env } = saved(t, {}, { '.modulator/config.yaml': '{' });
  const offEnv = { ...env, MODULATOR_MODE: 'off' };
  const runtime = await createOpenCodePluginRuntime({ directory: cwd }, {}, offEnv);
  assert.equal(runtime.mode, 'off');
  assert.deepEqual(runtime.hooks, {});
  const dsh = attachDshModulator({}, { cwd, stateDir: join(cwd, 'state'), env: offEnv, bin: '/opt/dsh' });
  assert.equal(dsh.mode, 'off');
  assert.equal(dsh.active, false);
});

test('dsh uses the saved settings, and a stand-in for dsh does not', (t) => {
  const { cwd, env } = saved(t);
  const attach = (options = {}) => {
    const handle = attachDshModulator({ on: () => () => {}, effect() {} }, { cwd, env, ...options });
    t.after(() => handle.dispose());
    return [hasOpinion(handle.resolution), isActive(handle.resolution, 'batch-calls'), handle.config.reviewModel];
  };
  assert.deepEqual(attach({ bin: '/opt/dsh' }), [true, false, 'acme/one']);
  assert.deepEqual(attach(), [false, true, null]);
  assert.deepEqual(attach({ disabledRules: [' batch-calls '] }), [false, false, null]);
});

test('Hermes stays off when MODULATOR_MODE is off', async (t) => {
  const { cwd, env, stateDir } = saved(t, {});
  const reply = await createHermesHandler({ ...env, MODULATOR_MODE: 'off' })({ session_id: 'one', model: 'offline', cwd, event: 'start' });
  assert.deepEqual([reply, existsSync(stateDir)], [{}, false]);
});

test('Claude Code and Codex review with the saved models in active build only', (t) => {
  const { cwd, env } = saved(t);
  const reviews = (host, adapterId, extra = {}) => {
    const all = { ...env, ...extra };
    const cfg = resolveHookConfig(all, host);
    prepareClaudeReviews(cfg, all, cwd, resolveSessionConfig({ adapterId, cwd, env: all }), [], host);
    return [cfg.review, cfg.secondLook];
  };
  const labels = (...args) => reviews(...args).map((check) => check && `${check.kind}:${check.model}`);
  assert.deepEqual(labels(CLAUDE_CODE_HOST, 'claude-code'), ['pi:acme/one', 'claude:opus']);
  assert.deepEqual(labels(CODEX_HOST, 'codex'), ['pi:acme/one', 'pi:anthropic/opus:low']);
  assert.deepEqual(labels(CLAUDE_CODE_HOST, 'claude-code', { MODULATOR_ROLE: 'chat' }), [null, null]);
  assert.deepEqual(labels(CLAUDE_CODE_HOST, 'claude-code', { MODULATOR_MODE: 'silent' }), [null, null]);
});

test('native reviewers get the saved model and explicit reasoning effort', (t) => {
  const { cwd, env } = saved(t, { review_model: 'openai/gpt-5:high', second_look_model: 'anthropic/opus:low' });
  const config = (host) => {
    const cfg = resolveHookConfig(env, host);
    prepareClaudeReviews(cfg, env, cwd, resolveSessionConfig({ adapterId: host.id, cwd, env }), [], host);
    return cfg;
  };
  assert.deepEqual(reviewerArgs(config(CLAUDE_CODE_HOST).secondLook).slice(-4), ['--model', 'opus', '--effort', 'low']);
  assert.deepEqual(reviewerArgs(config(CODEX_HOST).review).slice(-5), ['--model', 'gpt-5', '--effort', 'high', '-']);
});

test('when.model.traits and when.model.exclude_traits validate fail-closed and match behavioral archetypes', () => {
  const registry = createDefaultRegistry();
  const makePack = (modelCond) => ({
    schema_version: SCHEMA_VERSIONS.RULE_PACK,
    pack_id: 'trait-test-pack',
    layer: 'team',
    version: '1.0.0',
    owner: 'test',
    rules: [
      {
        id: 'trait-gated-rule',
        when: { event: 'tool_result', role: 'build', model: modelCond, detector: 'always' },
        do: { tell: 'Targeted reminder.' },
      },
    ],
  });

  const valid = validateRulePack(
    makePack({
      exclude_group: 'frontier',
      traits: [{ buildTempo: ['marathoner', 'heavy_marathoner'] }],
      exclude_traits: { directiveStyle: 'concise' },
    }),
    registry,
  );
  assert.equal(valid.ok, true, valid.errors.join('; '));

  const invalidTraitAxis = validateRulePack(makePack({ traits: { unknownTrait: 'fast' } }), registry);
  assert.equal(invalidTraitAxis.ok, false);

  const invalidTraitValue = validateRulePack(makePack({ traits: { buildTempo: 'supersonic' } }), registry);
  assert.equal(invalidTraitValue.ok, false);

  const cond = {
    exclude_group: 'frontier',
    traits: { buildTempo: ['marathoner', 'heavy_marathoner'] },
    exclude_traits: { directiveStyle: 'concise' },
  };
  assert.equal(matchesModelCondition(cond, 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214'), true);
  assert.equal(matchesModelCondition(cond, 'openrouter-tencent/tencent/hy4.1-flash'), true);
  assert.equal(matchesModelCondition(cond, 'openrouter-meta/meta/muse-ember-1.1'), false);
  assert.equal(matchesModelCondition(cond, 'moonshotai/kimi-k2'), false);
  assert.equal(matchesModelCondition(cond, 'anthropic/claude-opus-4-6'), false);
});

test('Pi delivers the return-shape and search notes once per distinct hit', async (t) => {
  const before = 'export function quote() { return { amount: 2, currency: "USD" }; }\n';
  const after = 'export function quote() { return { amount: 2 }; }\n';
  const { cwd, write, outer } = project(t, {
    'src/quote.mjs': before,
    'src/bill.mjs': "import { quote } from './quote.mjs';\nexport function bill() {\n  const value = quote();\n  return value.currency;\n}\n",
    'src/search.mjs': 'export function renderBudget() {}\nexport function collectDiagnostics() {}\n',
  });
  const pi = await guardController(cwd, outer, 'tencent/hy4.1-flash');
  const edit = { toolName: 'edit', toolCallId: 'edit', input: { path: 'src/quote.mjs', oldText: before, newText: after } };
  await pi.onToolCall(edit);
  write('src/quote.mjs', after);
  const text = result => (result?.content ?? []).map(part => part.text).join('\n');
  const edited = await pi.onToolResult({ ...edit, isError: false, content: [{ type: 'text', text: 'ok' }] });
  assert.match(text(edited), /Return-shape contract.*currency/);
  async function search(id, query, output) {
    const event = { toolName: 'bash', toolCallId: id, input: { command: 'rg ' + query } };
    await pi.onToolCall(event);
    return text(await pi.onToolResult({ ...event, isError: true, structuredContent: { exit_code: 1 },
      content: [{ type: 'text', text: output }] }));
  }
  const status = '(no output)\n\nCommand exited with code 1';
  assert.match(await search('first', 'budgetLimit', status), /renderBudget/);
  assert.doesNotMatch(await search('repeat', 'budgetLimit', status), /renderBudget/);
  assert.match(await search('other', 'diagnosticReport', 'Exit code 1'), /collectDiagnostics/);
});

test('return-shape-guard catches dropped return keys across barrel aliases and stays silent on additive extensions', (t) => {
  const pre = 'export function computeQuote(w) {\n  return { baseCents: w * 10, fuelCents: 25, totalCents: w * 10 + 25 };\n}\n';
  const postDrop = 'export function computeQuote(w) {\n  return { baseCents: w * 10, surcharges: { fuelCents: 25 }, totalCents: w * 10 + 25 };\n}\n';
  const postAdd = 'export function computeQuote(w) {\n  return { baseCents: w * 10, fuelCents: 25, taxCents: 5, totalCents: w * 10 + 30 };\n}\n';

  const { cwd } = project(t, {
    'src/freight/quote.mjs': postDrop,
    'src/freight/index.mjs': "export { computeQuote as quoteShipment } from './quote.mjs';\n",
    'src/checkout/summary.mjs': "import { quoteShipment } from '../freight/index.mjs';\nexport function summarize(w) {\n  const q = quoteShipment(w);\n  return q.baseCents + q.fuelCents;\n}\n",
    'src/checkout/safe.mjs': "import { quoteShipment } from '../freight/index.mjs';\nexport const total = (w) => quoteShipment(w).totalCents;\n",
  });

  const note = buildReturnShapeConsumerNote(cwd, 'src/freight/quote.mjs', pre, postDrop);
  assert.ok(note, 'expected return-shape note when fuelCents is nested');
  assert.match(note.text, /fuelCents/);
  assert.match(note.text, /src\/checkout\/summary\.mjs:4/);
  assert.doesNotMatch(note.text, /safe\.mjs/);

  assert.equal(buildReturnShapeConsumerNote(cwd, 'src/freight/quote.mjs', pre, postAdd), null);
});

test('zero-hit-search-fallback ranks IDF morphological symbols on empty grep/rg and stays silent on hits', (t) => {
  const { cwd } = project(t, {
    'src/budget/tracker.ts': 'export function enforceMaxRenderBudget(tokens, limit) { return true; }\n',
    'src/analyzer/diagnostics.ts': 'export function collectFootnoteDiagnostics(doc) { return []; }\n',
  });

  assert.equal(
    extractZeroHitSearchQuery({ toolName: 'bash', command: 'rg renderBudgetLimit', exitCode: 0, rawText: 'src/a.ts:1:x' }),
    null,
  );
  const piResult = { toolName: 'bash', command: 'rg renderBudgetLimit', isError: true, exitCode: 1 };
  const status = 'Command exited with code 1';
  assert.equal(extractZeroHitSearchQuery({ ...piResult, rawText: `(no output)\n\n${status}` }), 'renderBudgetLimit');
  assert.equal(extractZeroHitSearchQuery({ ...piResult, rawText: `rg: unreadable path\n\n${status}` }), null);
  const q = extractZeroHitSearchQuery({ toolName: 'bash', command: 'rg renderBudgetLimit', exitCode: 1, rawText: '' });
  assert.equal(q, 'renderBudgetLimit');

  const note = buildZeroHitSearchFallbackNote(cwd, q);
  assert.ok(note);
  assert.match(note.text, /src\/budget\/tracker\.ts:1:.*enforceMaxRenderBudget/);
});

test('10-dimension behavioral profiles layer sub-model overrides and private behavioral_profiles config bundles', (t) => {
  t.after(() => setCustomBehavioralOverrides([]));
  assert.equal(BEHAVIORAL_TRAIT_KEYS.length, 10);

  const ember = resolveBehavioralProfile('openrouter-meta/meta/muse-ember-1.1');
  const genericLlama = resolveBehavioralProfile('meta/llama-4-maverick');
  assert.equal(ember.traits.toolHabitProfile, 'shell_rewriter');
  assert.equal(ember.traits.reasoningElasticity, 'high_benefits_both');
  assert.equal(ember.traits.selfTestDiscipline, 'happy_path_prolific');
  assert.deepEqual(ember.matched_overrides, ['override:muse-ember-1.1']);
  assert.equal(genericLlama.traits.toolHabitProfile, 'serial_explorer');
  assert.equal(genericLlama.traits.reasoningElasticity, 'balanced');

  const dsFlash = resolveBehavioralProfile('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214');
  const dsR1 = resolveBehavioralProfile('openrouter/deepseek/deepseek-r1');
  assert.equal(dsFlash.traits.buildTempo, 'marathoner');
  assert.equal(dsR1.traits.buildTempo, 'heavy_marathoner');

  const hy = resolveBehavioralProfile('openrouter-tencent/tencent/hy4.1-flash');
  assert.equal(hy.traits.reasoningElasticity, 'workload_asymmetric');
  assert.equal(hy.traits.contextDecayProfile, 'constraint_dropper');
  assert.equal(hy.traits.fixationMode, 'local_oscillator');

  const bundle = {
    schema_version: 'pathguided-modulator-behavioral-profile/v1',
    generated_at: '2026-12-28T22:30:00Z',
    profiles: [
      {
        id: 'custom-novel-coder',
        pattern: 'novel-coder-*',
        summary: 'Empirically profiled novel workhorse model.',
        traits: {
          feedbackStance: 'skeptical',
          buildTempo: 'heavy_marathoner',
          fixationMode: 'local_oscillator',
          selfTestDiscipline: 'vacuous_runner',
        },
      },
    ],
  };
  assert.equal(validateBehavioralProfileBundle(bundle).ok, true);
  for (const invalid of [
    { ...bundle, generated_at: 123 },
    ...[{ pattern: 123 }, { model: '' }, { family: false }, { summary: 'x'.repeat(501) }, { evidence: [] }]
      .map(fields => ({ ...bundle, profiles: [bundle.profiles[0], { ...bundle.profiles[0], id: 'bad', ...fields }] })),
  ]) {
    const result = validateBehavioralProfileBundle(invalid);
    assert.equal(result.ok, false);
    assert.deepEqual(result.profiles, []);
  }
  assert.equal(
    validateBehavioralProfileBundle({ ...bundle, profiles: [{ id: 'bad', pattern: 'x*', traits: { buildTempo: 'warp' } }] }).ok,
    false,
  );

  const { outer, cwd } = project(t);
  const bundlePath = join(outer, 'custom-profiles.json');
  writeFileSync(bundlePath, JSON.stringify(bundle), { mode: 0o600 });

  // Inside-checkout path must be rejected fail-closed.
  const inRepoPath = join(cwd, 'in-repo-profiles.json');
  writeFileSync(inRepoPath, JSON.stringify(bundle));
  const inRepoUserCfg = join(outer, 'user-in-repo.json');
  writeFileSync(inRepoUserCfg, JSON.stringify({ behavioral_profiles: inRepoPath }));
  const warnings = [];
  assert.equal(
    loadBehavioralProfileOverrides(cwd, { MODULATOR_USER_CONFIG: inRepoUserCfg }, (w) => warnings.push(w)).length,
    0,
  );
  assert.equal(warnings.length, 1);

  const validUserCfg = join(outer, 'user-valid.json');
  writeFileSync(validUserCfg, JSON.stringify({ behavioral_profiles: bundlePath }));
  const loaded = loadBehavioralProfileOverrides(cwd, { MODULATOR_USER_CONFIG: validUserCfg });
  assert.equal(loaded.length, 1);
  const novel = resolveBehavioralProfile('openrouter/acme/novel-coder-7b');
  assert.equal(novel.known, true);
  assert.deepEqual(novel.matched_overrides, ['custom:custom-novel-coder']);
  assert.equal(novel.traits.buildTempo, 'heavy_marathoner');
  assert.equal(isGuardEnabled('exception-contract-guard', { model: 'openrouter/acme/novel-coder-7b' }), false);
  assert.equal(isGuardEnabled('stuck-repair-tabu-ledger', { model: 'openrouter/acme/novel-coder-7b' }), true);
});

test('explain resolves rules with the configured behavioral_profiles bundle and restores the caller profile', async t => {
  const { outer, cwd } = project(t);
  const path = join(outer, 'traits.json');
  writeFileSync(path, JSON.stringify({
    schema_version: SCHEMA_VERSIONS.BEHAVIORAL_PROFILE,
    profiles: [{ id: 'formal', pattern: 'novel-coder', traits: { directiveStyle: 'formal_algorithmic' } }],
  }), { mode: 0o600 });
  const userCfg = join(outer, 'user-config.json');
  writeFileSync(userCfg, JSON.stringify({ behavioral_profiles: path }), { mode: 0o600 });
  const priorCfg = process.env.MODULATOR_USER_CONFIG;
  t.after(() => {
    if (priorCfg === undefined) delete process.env.MODULATOR_USER_CONFIG;
    else process.env.MODULATOR_USER_CONFIG = priorCfg;
    setCustomBehavioralOverrides([]);
  });
  process.env.MODULATOR_USER_CONFIG = userCfg;
  let out = '', err = '';
  const code = await runCli(['explain', '--repo', cwd, '--state-dir', join(outer, 'state'), '--model', 'novel-coder', '--json'], {
    stdout: s => { out += s; }, stderr: s => { err += s; },
  });
  assert.equal(code, 0, err);
  const { behavioral_profile, explain } = JSON.parse(out);
  assert.equal(behavioral_profile.sources.directiveStyle, 'custom:formal');
  assert.ok(explain.grouped.disabled.some(rule => rule.rule_id === 'batch-calls'));
  assert.equal(resolveBehavioralProfile('novel-coder').known, false);
});
