import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { detectCallerFrameMutationHazards } from '../src/adapters/pi/caller-frame-guard.mjs';
import { analyzeFalsificationAndPublicContracts } from '../src/adapters/pi/falsification-contract-audit.mjs';
import { createPiAdapter } from '../src/adapters/pi/adapter.mjs';
import { createPiHookController } from '../src/adapters/pi/pi-hooks.mjs';
import {
  analyzeRepresentationConsumerSweep,
  detectMigratedRawAccessors,
} from '../src/adapters/pi/representation-consumer-sweep.mjs';
import { evaluateRothermelVerifyGate } from '../src/adapters/pi/rothermel-verify.mjs';
import { piStudyOptions } from '../src/adapters/pi/study.mjs';
import {
  createWorkbenchSoftFailureTracker,
  identifyScratchProbeCommand,
} from '../src/adapters/pi/workbench-soft-failure.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeGitRepo(t, files) {
  const outer = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p0-004-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  const scratchDir = join(outer, 'scratch');
  const stateDir = join(outer, 'state');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  const write = (rel, content) => {
    const abs = join(cwd, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  };
  for (const [rel, content] of Object.entries(files)) write(rel, content);
  execFileSync('git', ['add', '-A'], { cwd });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd });
  return { outer, cwd, scratchDir, stateDir, write };
}

test('Ember Conan T82-84 & T202 replay: workbench-soft-failure splits compound commands, skips passive setup/cleanup, and preserves argument identity', () => {
  const wb = '/run/eval/state/modulator-v2-scratch/01a2c7bc/workbench';
  const t82 = `cat > ${wb}/smoke2.py <<'PY'\nprint("setup")\nPY\nPYTHONPATH=/work .venv/bin/python ${wb}/smoke2.py`;
  const t83 = `sed -i 's/a/b/' ${wb}/smoke2.py\nPYTHONPATH=/work .venv/bin/python ${wb}/smoke2.py 2>&1 | tail -80`;
  const t84 = `python3 - <<'PY'\np="${wb}/smoke2.py"\nopen(p,"w").write("ok")\nPY\nPYTHONPATH=/work .venv/bin/python ${wb}/smoke2.py`;
  const t202 = `rm -f ${wb}/smoke1.py ${wb}/smoke2.py; .venv/bin/python ${wb}/probe_disprove.py`;

  // Passive-only controls must never register as probe runs
  for (const passive of [
    `cat ${wb}/smoke2.py`,
    `cat ${wb}/smoke2.py | head -20`,
    `grep -n "FAIL" ${wb}/smoke2.py`,
    `rm -f ${wb}/smoke1.py ${wb}/smoke2.py`,
  ]) {
    assert.equal(identifyScratchProbeCommand(passive, wb), null, `passive command must stay null: ${passive}`);
  }

  const tracker = createWorkbenchSoftFailureTracker();
  const r82 = tracker.observeCommandResult({
    command: t82,
    exitCode: 0,
    outputText: 'Traceback (most recent call last):\n  File "smoke2.py", line 4',
    workbenchDir: wb,
    turn: 82,
  });
  assert.equal(r82?.recorded, true);
  assert.equal(r82.record.label, 'workbench/smoke2.py');

  const r83 = tracker.observeCommandResult({
    command: t83,
    exitCode: 0,
    outputText: 'Traceback (most recent call last):\n  File "smoke2.py", line 8',
    workbenchDir: wb,
    turn: 83,
  });
  assert.equal(r83?.recorded, true);
  assert.equal(r83.record.key, r82.record.key, 'setup prefix and `2>&1 | tail -80` must resolve to the same probe key');

  // Argument identity must still distinguish separate invocations of the same script
  const argA = tracker.observeCommandResult({
    command: `.venv/bin/python ${wb}/probe_disprove.py --mode strict`,
    exitCode: 0,
    outputText: 'FAIL strict mode mismatch',
    workbenchDir: wb,
    turn: 90,
  });
  assert.equal(argA?.recorded, true);
  tracker.observeCommandResult({
    command: `.venv/bin/python ${wb}/probe_disprove.py --mode lenient`,
    exitCode: 0,
    outputText: 'PASS lenient mode',
    workbenchDir: wb,
    turn: 91,
  });
  assert.equal(
    tracker.evaluate().unresolvedProbes.some((p) => p.key === argA.record.key),
    true,
    'a passing run with different CLI arguments must not clear a failing argument variant',
  );

  // Clean T84 rerun clears smoke2.py, and T202 `rm -f ...; python probe_disprove.py --mode strict` clears argA
  const r84 = tracker.observeCommandResult({
    command: t84,
    exitCode: 0,
    outputText: 'ALL CASES PASSED',
    workbenchDir: wb,
    turn: 84,
  });
  assert.equal(r84?.cleared, true);
  assert.equal(identifyScratchProbeCommand(t202, wb)?.label, 'workbench/probe_disprove.py');
  tracker.observeCommandResult({
    command: `${t202} --mode strict`,
    exitCode: 0,
    outputText: 'PASS strict mode',
    workbenchDir: wb,
    turn: 202,
  });
  assert.deepEqual(tracker.evaluate().unresolvedProbes, []);
});

test('OXC, Chi & Mypy 004 replay: representation-consumer-sweep requires local hunk flow and ignores self/AST/collection calls while catching real multi-entrypoint migrations', () => {
  // 1. Cross-function `.span` removal + `self.enter_depth()` + `map.insert(...)` in Rust produces 0 candidates
  const oxcLikeDiff = [
    '+++ b/crates/oxc_parser/src/lib.rs',
    '@@ -10,2 +10,5 @@',
    '+    pub(crate) fn enter_depth(&mut self) {}',
    '+    pub(crate) fn insert(&mut self, k: u32) {}',
    '+++ b/crates/oxc_parser/src/js/expression.rs',
    '@@ -20,4 +20,4 @@',
    ' fn parse_primary(&mut self) {',
    '-    let s = tok.span;',
    '+    let s = tok.as_str();',
    ' }',
    '@@ -120,3 +120,5 @@',
    ' fn parse_binary(&mut self) {',
    '+    self.enter_depth();',
    '+    seen.insert(node);',
    ' }',
    '+++ b/crates/oxc_parser/src/jsx/mod.rs',
    '@@ -15,4 +15,5 @@',
    ' fn parse_jsx(&mut self) {',
    '-    let sp = elem.span;',
    '+    self.enter_depth();',
    ' }',
  ].join('\n');
  assert.deepEqual(detectMigratedRawAccessors({ diffText: oxcLikeDiff }), []);

  // 2. Single-file `catch { journal.restore() }` and `if h == nil { mx.MethodNotAllowedHandler() }` stay silent
  const chiJacksonLikeDiff = [
    '+++ b/policy.go',
    '@@ -1,2 +1,4 @@',
    '+func (mx *Mux) syncResolvedRoute() {}',
    '+++ b/mux.go',
    '@@ -40,4 +40,8 @@',
    '-if h := mx.tree.FindRoute(); h != nil {',
    '+h := mx.tree.FindRoute()',
    '+if h == nil {',
    '+    mx.MethodNotAllowedHandler()',
    '+}',
    '+mx.syncResolvedRoute()',
  ].join('\n');
  assert.deepEqual(detectMigratedRawAccessors({ diffText: chiJacksonLikeDiff }), []);

  // 3. Genuine local-hunk direct replacement across 2 entrypoints still flags unmigrated 3rd entrypoint
  const realMigration = analyzeRepresentationConsumerSweep({
    diffText: [
      '+++ b/v1/tester/runner.go',
      '@@ -10,3 +10,3 @@',
      '-    mods := bundle.RawModules()',
      '+    mods := bundle.EffectiveModules()',
      '+++ b/v1/repl/repl.go',
      '@@ -22,3 +22,3 @@',
      '-    mods := bundle.RawModules()',
      '+    mods := bundle.EffectiveModules()',
    ].join('\n'),
    filesOverride: {
      'v1/bundle/bundle.go': 'package bundle\nfunc (b *Bundle) RawModules() map[string]Mod { return nil }\n',
      'v1/tester/runner.go': 'package tester\nfunc run(b *Bundle) { compile(b.EffectiveModules()) }\n',
      'v1/repl/repl.go': 'package repl\nfunc eval(b *Bundle) { compile(b.EffectiveModules()) }\n',
      'cmd/deps.go': 'package cmd\nfunc checkDeps(b *Bundle) { compile(b.RawModules()) }\n',
    },
  });
  assert.equal(realMigration.triggered, true);
  assert.deepEqual(
    realMigration.unmigratedConsumers.map((c) => c.path),
    ['cmd/deps.go'],
  );
});

test('OXC T155 replay: falsification-contract-audit respects public submodules and cross-crate export scoping', (t) => {
  const specText = [
    '# Oxc Multi-Crate Spec',
    '1. `oxc_diagnostics`: Publicly export `TextEdit` and `TextEditError` from the `oxc_diagnostics` crate root (`oxc_diagnostics::TextEditError`).',
    '2. `oxc_semantic`: Add a public `policy` module (`pub mod policy`) defining `PolicyConfig`, `DynamicImportPolicy`, and `PolicyRuleCode`.',
  ].join('\n');

  const { cwd, write } = makeGitRepo(t, {
    'crates/oxc_diagnostics/src/lib.rs': 'pub struct OxcDiagnostic;\n',
    'crates/oxc_semantic/src/lib.rs': 'pub struct Semantic;\n',
  });
  // Newly added submodules during the build (not pre-existing in HEAD):
  write('crates/oxc_diagnostics/src/lib.rs', 'mod text_edit;\npub struct OxcDiagnostic;\n');
  write('crates/oxc_diagnostics/src/text_edit.rs', 'pub struct TextEdit;\npub enum TextEditError { Overlap }\n');
  write('crates/oxc_semantic/src/lib.rs', 'pub mod policy;\npub struct Semantic;\n');
  write(
    'crates/oxc_semantic/src/policy.rs',
    [
      'pub struct PolicyConfig;',
      'pub struct DynamicImportPolicy;',
      'pub enum PolicyRuleCode { DeniedImport }',
    ].join('\n'),
  );

  const res = analyzeFalsificationAndPublicContracts({
    cwd,
    specText,
    editedPaths: [
      'crates/oxc_diagnostics/src/text_edit.rs',
      'crates/oxc_semantic/src/policy.rs',
    ],
  });

  // Must flag `oxc_diagnostics` symbols trapped in private `mod text_edit;`, while emitting ZERO warnings for `oxc_semantic`'s public `pub mod policy;`!
  assert.deepEqual(
    res.unexportedPublicSymbols.map((u) => `${u.missingFromRoot}:${u.symbol}`).sort(),
    [
      'crates/oxc_diagnostics/src/lib.rs:TextEdit',
      'crates/oxc_diagnostics/src/lib.rs:TextEditError',
    ],
  );
});

test('Commander T55 replay: rothermel-verify excludes suffixed fixture directories while keeping real tests', (t) => {
  const { cwd, write } = makeGitRepo(t, {
    'lib/command.js': 'export function createCommand() { return 1; }\n',
    'tests/command.help.test.js': 'import { createCommand } from "../lib/command.js";\ncreateCommand();\n',
    'tests/fixtures-extensions/pm.js': 'import { createCommand } from "../../lib/command.js";\ncreateCommand();\n',
  });
  write('lib/command.js', 'export function createCommand() { return 2; }\n');

  const holdOnlyReal = evaluateRothermelVerifyGate({
    cwd,
    editedSinceCheck: new Set(),
    lastCheckedContent: new Map([['lib/command.js', 'export function createCommand() { return 2; }\n']]),
    allEditedSources: new Set(['lib/command.js']),
    verifiedTestFiles: new Set(),
  });
  assert.ok(holdOnlyReal);
  assert.match(holdOnlyReal, /tests\/command\.help\.test\.js/);
  assert.doesNotMatch(holdOnlyReal, /fixtures-extensions\/pm\.js/);
});

test('Commander replay: caller-frame-guard scopes parameter names lexically per function while preserving class-field ingress taint', () => {
  const sameNameLocalInOtherFn = [
    'export function formatHelp() {',
    '  const items = [];',
    '  items.push("line");',
    '  return items;',
    '}',
    'export function parseOptions(items) {',
    '  return items.slice();',
    '}',
  ].join('\n');
  assert.deepEqual(detectCallerFrameMutationHazards('lib/command.js', sameNameLocalInOtherFn), []);

  const classFieldTaintAcrossMethods = [
    'export class Parser {',
    '  configure(items) {',
    '    this._items = items;',
    '  }',
    '  appendDefault() {',
    '    this._items.push("z");',
    '  }',
    '}',
  ].join('\n');
  const classHazards = detectCallerFrameMutationHazards('lib/command.js', classFieldTaintAcrossMethods);
  assert.equal(classHazards.length, 1);
  assert.equal(classHazards[0].target, 'this._items');
});

test('Ember TypeScript T310-311 & Jackson 004 replay: post-review missing dispositions prompt IDs explicitly, study logs stopped=true, and binding-mode advisory caps at 2 reviews', async (t) => {
  const { cwd, scratchDir, stateDir, write } = makeGitRepo(t, {
    'src/UnwrappingWriter.java': [
      'class UnwrappingWriter {',
      '  void write() { Object s = _boundSerializer; NameTransformer.chainedTransformer(a, b); }',
      '}',
    ].join('\n'),
  });

  write('src/UnwrappingWriter.java', [
    'class UnwrappingWriter {',
    '  void write() { if (_boundSerializer != null) { NameTransformer.chainedTransformer(a, b); } }',
    '}',
  ].join('\n'));
  write('src/NewUnwrappingTest.java', [
    'class NewUnwrappingTest {',
    '  @Test void testDynamic() {',
    '    ObjectMapper mapper = new ObjectMapper();',
    '    assertEquals("{\\"o_geo_lat\\":1,\\"o_geo_lon\\":2}", mapper.writeValueAsString(a));',
    '    assertEquals("{\\"emp_geo_lat\\":2,\\"emp_geo_lon\\":3}", mapper.writeValueAsString(b));',
    '  }',
    '}',
  ].join('\n'));

  const study = piStudyOptions({
    stateDir,
    cwd,
    env: { PI_MODULATOR_AB_STAGE: 'build' },
  });
  study.activated();

  let reviewCalls = 0;
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const disabledRules = ['late-spec-recall', 'sprinter-closeout-spec-recall'];
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    reviewRunner: async () => {
      reviewCalls += 1;
      return {
        reviewer_session_id: `rev-${reviewCalls}`,
        verdict: 'needs-fix',
        summary: 'Three issues found.',
        findings: [
          { severity: 'blocking', path: 'src/UnwrappingWriter.java', line: 2, summary: 'Fix ref path' },
          { severity: 'blocking', path: 'src/UnwrappingWriter.java', line: 2, summary: 'Fix depth cache' },
          { severity: 'blocking', path: 'src/UnwrappingWriter.java', line: 2, summary: 'Fix diagnostic span' },
        ],
      };
    },
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    disabledRules,
    model: 'deepseek/deepseek-flash',
    sessionId: 'ts-stop-replay',
  });
  const engine = createEngine({
    ...enginePackOptions(discovered, resolved),
    registry,
    capabilities: adapter.getCapabilities(),
    disabledRules,
  });
  const controller = createPiHookController({
    adapter,
    engine,
    cwd,
    scratchDir,
    role: 'build',
    mode: 'active',
    disabledRules,
    onEvent: study.hooks.onEvent,
    onFirstFinishAttempt: study.hooks.onFirstFinishAttempt,
    onFinishResult: study.hooks.onFinishResult,
  });

  await controller.onSessionStart(
    { session_id: 'ts-stop-replay', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash', allowReviewCalls: true },
    { cwd },
  );

  // Advisory cap check on `nested_binding_mode_myopia`: fires on Review 1 & 2, capped on Review 3+
  assert.equal(controller.evaluateContextVariation().triggered, true);
  assert.equal(controller.evaluateContextVariation().triggered, true);
  const thirdAdvisory = controller.evaluateContextVariation();
  assert.equal(thirdAdvisory.triggered, false);
  assert.equal(thirdAdvisory.reason, 'nested_binding_mode_myopia_advisory_cap_reached');

  // Run a clean test + diff read so finish reaches Review 1
  const runTest = { toolName: 'bash', toolCallId: 'c0', input: { command: 'node --test' } };
  await controller.onToolCall(runTest);
  await controller.onToolResult({
    ...runTest,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ ok (1ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
  });
  const diffCmd = { toolName: 'bash', toolCallId: 'c1', input: { command: 'git diff' } };
  await controller.onToolCall(diffCmd);
  await controller.onToolResult({ ...diffCmd, isError: false, exitCode: 0, content: [{ type: 'text', text: 'diff --git a/src/UnwrappingWriter.java b/src/UnwrappingWriter.java\n' }] });

  const r1 = await controller.onFinishAttempt({ summary: 'Initial implementation' });
  assert.equal(r1.accepted, false, `expected r1 refusal, got: ${JSON.stringify(r1)}`);
  assert.equal(reviewCalls, 1, `expected reviewCalls === 1, got r1=${JSON.stringify(r1)}`);

  // Builder edits code after Review 1 (`repaired === true`), then calls finish WITHOUT `fixed_findings`
  const editCall = {
    toolName: 'edit',
    toolCallId: 'e1',
    input: { path: 'src/UnwrappingWriter.java', oldText: 'a, b', newText: 'a, b /* fixed 1-3 */' },
  };
  await controller.onToolCall(editCall);
  write('src/UnwrappingWriter.java', [
    'class UnwrappingWriter {',
    '  void write() { if (_boundSerializer != null) { NameTransformer.chainedTransformer(a, b /* fixed 1-3 */); } }',
    '}',
  ].join('\n'));
  await controller.onToolResult({ ...editCall, isError: false, content: [{ type: 'text', text: 'ok' }] });

  await controller.onToolCall(runTest);
  await controller.onToolResult({
    ...runTest,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ ok (1ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
  });
  await controller.onToolCall(diffCmd);
  await controller.onToolResult({ ...diffCmd, isError: false, exitCode: 0, content: [{ type: 'text', text: 'diff --git a/src/UnwrappingWriter.java b/src/UnwrappingWriter.java\n' }] });

  // T310: First empty disposition call must surface open IDs [1, 2, 3] explicitly at the top without inferring fixes
  const t310 = await controller.onFinishAttempt({ summary: 'Fixed all three' });
  assert.equal(t310.accepted, false);
  assert.equal(t310.hold, 'findings');
  assert.deepEqual(t310.openFindings, [1, 2, 3]);
  assert.match(t310.reason, /^Dispositions missing after edits — explicitly map open finding ID\(s\) \[1, 2, 3\]/);

  // T311: Second empty disposition call stops without accepting and records `stopped: true` + `open_findings: [1, 2, 3]` in `ab-build.jsonl`
  const t311 = await controller.onFinishAttempt({ summary: 'Still omitted dispositions' });
  assert.equal(t311.accepted, false);
  assert.equal(t311.stopped, true);
  assert.deepEqual(t311.openFindings, [1, 2, 3]);

  const abRows = readFileSync(join(stateDir, 'ab-build.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  const lastFinish = abRows.filter((r) => r.type === 'finish').at(-1);
  assert.equal(lastFinish.accepted, false);
  assert.equal(lastFinish.stopped, true);
  assert.deepEqual(lastFinish.open_findings, [1, 2, 3]);
});

// node --test --test-name-pattern='probe evidence|crate root obligations|arrow parameter|self calls' test/post-004-p0-cleanups.test.mjs
test('probe evidence preserves literal arguments and requires an observed rerun of the failing invocation', () => {
  const tracker = createWorkbenchSoftFailureTracker();
  const run = (command, outputText = '') => {
    tracker.observeCommandResult({ command, outputText, exitCode: 0 });
    return tracker.evaluate().unresolvedProbes.length;
  };
  const strict = 'python probe.py --pattern "a  b"';
  const other = 'python probe.py --pattern "a b"';
  assert.equal(run(strict, 'FAIL strict case'), 1);
  assert.equal(run(other, 'PASS'), 1);
  assert.equal(run(`true || ${strict}`), 1);
  assert.equal(run(`${strict} > /dev/null`), 1);
  assert.equal(run(`${strict} | grep PASS`, 'PASS other'), 1);
  assert.equal(run(`${strict} 2>&1 | tail -80`, 'PASS'), 0);

  const both = `${strict}; ${other}`;
  assert.equal(run(both, 'FAIL strict case\nPASS other'), 1);
  assert.equal(run(other, 'PASS'), 1);
  assert.equal(run(both, 'PASS both'), 0);
});

test('crate root obligations and private types remain visible in a public Rust module', t => {
  const { cwd, write } = makeGitRepo(t, { 'crates/api/src/lib.rs': 'pub mod policy;\n' });
  const file = 'crates/api/src/policy.rs';
  write(file, [
    'pub struct PolicyConfig;',
    'pub(crate) struct PolicyRule;',
    'struct PolicyError;',
    'pub enum PolicyMode { Strict }',
  ].join('\n'));
  const audit = () => analyzeFalsificationAndPublicContracts({
    cwd,
    specText: [
      'Add a public `policy` module with `PolicyConfig`, `PolicyRule` and `PolicyError`.',
      'Define `api::policy::PolicyMode`. Publicly re-export `PolicyMode` from the crate root.',
    ].join('\n'),
    editedPaths: [file],
  }).unexportedPublicSymbols.map(item => item.symbol).sort();
  assert.deepEqual(audit(), ['PolicyError', 'PolicyMode', 'PolicyRule']);
  write('crates/api/src/lib.rs', 'pub mod policy;\npub use policy::PolicyMode;\n');
  assert.deepEqual(audit(), ['PolicyError', 'PolicyRule']);
});

test('arrow parameter scope covers next-line expressions and ignores punctuation in comments', () => {
  const source = [
    'const append = (values) =>',
    '  values.push(1);',
    'const copy = (items) => {',
    "  // don't mutate items",
    '  return items.slice();',
    '};',
    'function help() {',
    '  const items = [];',
    '  items.push(1);',
    '}',
  ].join('\n');
  const hazards = detectCallerFrameMutationHazards('src/help.js', source);
  assert.deepEqual(hazards.map(h => [h.target, h.mutationLine]), [['values', 2]]);
});

test('post-read transformations ignore self calls and retain external reads', () => {
  const scan = (reader, transform) => detectMigratedRawAccessors({
    diffText: ['first', 'second'].map(file => [
      `+++ b/${file}.py`,
      '@@ -1,2 +1,3 @@',
      ' def render(self):',
      `     items = ${reader}.raw_items()`,
      `+    items = ${transform}(items)`,
    ].join('\n')).join('\n'),
  }).map(m => m.rawAccessor);
  assert.deepEqual(scan('self', 'filter_shadowed_items'), []);
  assert.deepEqual(scan('store', 'self.filter_shadowed_items'), []);
  assert.deepEqual(scan('store', 'filter_shadowed_items'), ['raw_items']);
});
