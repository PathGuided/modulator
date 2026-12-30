import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  buildPiAdapterCapabilities,
  classifyVerifiedTestsFromCommand,
  createPiAdapter,
  createPiHookController,
  createWorkbenchSoftFailureTracker,
  explainAffectedPythonTestSelection,
  extractProbeSoftFailureLines,
  formatWorkbenchSoftFailureAuditBlock,
  identifyScratchProbeCommand,
} from '../src/adapters/pi/index.mjs';
import { fileCheckRules } from '../src/adapters/stack-session.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import {
  CLAIM_SCOPE_COUNTEREXAMPLE_GUIDE,
  FINAL_PASS_COUNTEREXAMPLE_DISCIPLINE,
  formatFollowUpReviewGuidance,
  harnessReviewPrompt,
} from '../src/harness/review.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeRepo(t, files = {}) {
  const outer = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-wave2-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  const scratchDir = join(outer, 'scratch');
  const workbenchDir = join(outer, 'workbench');
  const stateDir = join(outer, 'state');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(workbenchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  const write = (rel, text) => {
    const abs = join(cwd, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, 'utf8');
  };
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  execFileSync('git', ['add', '-A'], { cwd });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd });
  return { outer, cwd, scratchDir, workbenchDir, stateDir, write };
}

test('workbench-soft-failure-guard catches exit-0 workbench/probe failure output, holds once, and clears on clean rerun', async (t) => {
  const { cwd, scratchDir, workbenchDir, stateDir, write } = makeRepo(t, {
    'src/parser.py': 'def parse(x):\n    return x\n',
  });
  const probePath = join(workbenchDir, 'probe_falsify.py');
  writeFileSync(probePath, 'SECRET = "DO_NOT_LEAK"\nprint("FAIL reuse after fail")\n', 'utf8');

  // Unit checks on soft-failure extraction & command identification
  assert.deepEqual(extractProbeSoftFailureLines('DONE, fails= 0\nFAILS []\n0 failed\n'), []);
  assert.equal(
    extractProbeSoftFailureLines(
      "FAIL reuse after fail (parse err expected) UnexpectedToken\nDONE, fails= 1\nFAILS ['reuse after fail']",
    ).length,
    3,
  );
  assert.equal(identifyScratchProbeCommand(`cat ${probePath}`, workbenchDir), null);
  assert.equal(identifyScratchProbeCommand(`.venv/bin/python ${probePath}`, workbenchDir)?.label, 'workbench/probe_falsify.py');

  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    reviewRunner: async () => ({ verdict: 'pass', findings: [] }),
  });
  const engine = createEngine({ packs: [], registry, capabilities: buildPiAdapterCapabilities() });
  const controller = createPiHookController({
    adapter,
    engine,
    cwd,
    scratchDir,
    workbenchDir,
    role: 'build',
    mode: 'active',
  });
  await controller.onSessionStart(
    { session_id: 'wsf-1', role: 'build', mode: 'active', model: 'openrouter-meta/meta/muse-ember-1.1', allowReviewCalls: false },
    { cwd },
  );

  // Edit source
  const e1 = { toolName: 'edit', toolCallId: 'e1', input: { path: 'src/parser.py', oldText: 'return x', newText: 'return x.strip()' } };
  await controller.onToolCall(e1);
  write('src/parser.py', 'def parse(x):\n    return x.strip()\n');
  await controller.onToolResult({ ...e1, isError: false, content: [{ type: 'text', text: 'ok' }] });

  // Passive cat of probe source must NOT trigger soft-failure
  const cCat = { toolName: 'bash', toolCallId: 'c-cat', input: { command: `cat ${probePath}` } };
  await controller.onToolCall(cCat);
  await controller.onToolResult({
    ...cCat,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: 'FAIL reuse after fail\n' }],
  });
  assert.equal(controller.evaluateWorkbenchSoftFailures().unresolvedProbes.length, 0);

  // Execute probe exiting 0 while printing FAIL
  const cRunFail = { toolName: 'bash', toolCallId: 'c-fail', input: { command: `.venv/bin/python ${probePath}` } };
  await controller.onToolCall(cRunFail);
  await controller.onToolResult({
    ...cRunFail,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: "FAIL reuse after fail (parse err expected)\nDONE, fails= 1\nFAILS ['reuse after fail']\n" }],
  });
  const snap = controller.evaluateWorkbenchSoftFailures();
  assert.equal(snap.unresolvedProbes.length, 1);
  rmSync(probePath);
  assert.equal(controller.evaluateWorkbenchSoftFailures().unresolvedProbes.length, 1);
  const audit = formatWorkbenchSoftFailureAuditBlock(snap);
  assert.match(audit, /workbench\/probe_falsify\.py/);
  assert.doesNotMatch(audit, /DO_NOT_LEAK/);

  // Finish attempt holds once on workbench_soft_failure
  const fin1 = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(fin1.refused, true);
  assert.equal(fin1.hold, 'workbench_soft_failure');
  assert.deepEqual(fin1.ruleIds, ['workbench-soft-failure-guard']);
  assert.match(fin1.reason, /probe_falsify\.py/);

  // Recreate and run the same probe cleanly to clear its recorded failure.
  writeFileSync(probePath, 'print("PASS reuse after fail")\n', 'utf8');
  const cRunPass = { toolName: 'bash', toolCallId: 'c-pass', input: { command: `.venv/bin/python ${probePath}` } };
  await controller.onToolCall(cRunPass);
  await controller.onToolResult({
    ...cRunPass,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: 'DONE, fails= 0\nFAILS []\n' }],
  });
  assert.equal(controller.evaluateWorkbenchSoftFailures().unresolvedProbes.length, 0);
  const fin2 = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(fin2.accepted, true);
});

// node --test --test-name-pattern='only the failing scratch probe' test/sprinter-wave2.test.mjs
test('only the failing scratch probe can clear its own soft failure', () => {
  const tracker = createWorkbenchSoftFailureTracker();
  const commands = [
    ['python -c "print(1)"', 'python -c "print(2)"'],
    ['python first/probe.py', 'python second/probe.py'],
  ];
  for (const [failed, unrelated] of commands) {
    tracker.observeCommandResult({ command: failed, exitCode: 0, outputText: 'FAIL first case' });
    tracker.observeCommandResult({ command: unrelated, exitCode: 0, outputText: 'PASS another case' });
    assert.equal(tracker.evaluate().unresolvedProbes.length, 1);
    tracker.observeCommandResult({ command: failed, exitCode: 0, outputText: 'PASS first case' });
    assert.equal(tracker.evaluate().unresolvedProbes.length, 0);
  }
});

// node --test --test-name-pattern='unittest module and discovery coverage' test/sprinter-wave2.test.mjs
test('rothermel-verify limits unittest module and discovery coverage to selected files', (t) => {
  const { cwd } = makeRepo(t, {
    'lark/grammar_diff.py': 'class GrammarDiff:\n    pass\n',
    'tests/__init__.py': '',
    'tests/__main__.py': 'import unittest\n',
    'tests/test_trees.py': 'import lark.grammar_diff\n',
    'tests/parser_test.py': 'import lark.grammar_diff\n',
    'tests/nested/__init__.py': '',
    'tests/nested/test_parser.py': 'import lark.grammar_diff\n',
    'tests/no_package/test_parser.py': 'import lark.grammar_diff\n',
  });

  const mainRun = classifyVerifiedTestsFromCommand('PYTHONPATH=. .venv/bin/python -m unittest tests.__main__', cwd);
  assert.equal(mainRun.isTestRun, true);
  assert.equal(mainRun.isFullSuite, false);
  assert.deepEqual(mainRun.testPaths, ['tests/__main__.py']);

  const mainFileRun = classifyVerifiedTestsFromCommand('.venv/bin/python -m unittest tests/__main__.py', cwd);
  assert.equal(mainFileRun.isTestRun, true);
  assert.equal(mainFileRun.isFullSuite, false);
  assert.deepEqual(mainFileRun.testPaths, ['tests/__main__.py']);
  assert.deepEqual(classifyVerifiedTestsFromCommand('python -m unittest tests', cwd).testPaths, ['tests/__init__.py']);

  const modRun = classifyVerifiedTestsFromCommand('.venv/bin/python -m unittest tests.test_trees', cwd);
  assert.deepEqual(modRun.testPaths, ['tests/test_trees.py']);

  const discRun = classifyVerifiedTestsFromCommand('python3 -m unittest discover -s tests -v', cwd);
  assert.equal(discRun.isFullSuite, false);
  assert.deepEqual(discRun.testPaths, ['tests/nested/test_parser.py', 'tests/test_trees.py']);
  assert.deepEqual(classifyVerifiedTestsFromCommand('python -m unittest discover -s tests -k parse', cwd).testPaths, []);

  const sel = explainAffectedPythonTestSelection({
    cwd,
    uncheckedPy: [],
    allModifiedPy: ['lark/grammar_diff.py'],
    verifiedTestFiles: new Set(mainRun.testPaths),
  });
  assert.ok(sel.selected.includes('tests/test_trees.py'));

  // A package hook can return one test and skip an affected sibling.
  const { cwd: hookCwd, write: writeHook } = makeRepo(t, {
    'lark/grammar_diff.py': 'class GrammarDiff:\n    pass\n',
    'tests/__init__.py': '',
    'tests/test_trees.py': 'import lark.grammar_diff\n',
    'tests/custom_suite/__init__.py': [
      'def load_tests(loader, standard_tests, pattern):',
      '    return loader.loadTestsFromName(__name__ + ".test_included")',
      '',
    ].join('\n'),
    'tests/custom_suite/test_included.py': 'import unittest\nclass Included(unittest.TestCase):\n    def test_ok(self): pass\n',
    'tests/custom_suite/test_omitted.py': 'import lark.grammar_diff\nimport unittest\nclass Omitted(unittest.TestCase):\n    def test_ok(self): pass\n',
  });

  for (const args of ['', '-v', 'discover', 'discover -s tests']) {
    const run = classifyVerifiedTestsFromCommand(`python3 -m unittest ${args}`.trim(), hookCwd);
    assert.deepEqual(run, { isTestRun: true, isFullSuite: false, testPaths: ['tests/test_trees.py'] }, args);
    const selection = explainAffectedPythonTestSelection({
      cwd: hookCwd,
      uncheckedPy: [],
      allModifiedPy: ['lark/grammar_diff.py'],
      verifiedTestFiles: new Set(run.testPaths),
    });
    assert.deepEqual(selection.selected, ['tests/custom_suite/test_omitted.py'], args);
  }

  const subdir = 'python3 -m unittest discover -s tests/custom_suite';
  assert.deepEqual(classifyVerifiedTestsFromCommand(subdir, hookCwd).testPaths, [
    'tests/custom_suite/test_included.py', 'tests/custom_suite/test_omitted.py',
  ]);
  assert.deepEqual(classifyVerifiedTestsFromCommand(subdir + ' -t .', hookCwd).testPaths, [
    'tests/custom_suite/__init__.py',
  ]);

  writeHook('tests/custom_suite/__init__.py', 'from .hooks import (\n    load_tests,\n)\n');
  writeHook('tests/custom_suite/hooks.py', 'def load_tests(loader, standard_tests, pattern):\n    return loader.loadTestsFromName(__package__ + ".test_included")\n');
  assert.deepEqual(classifyVerifiedTestsFromCommand('python3 -m unittest discover -s tests', hookCwd).testPaths, [
    'tests/test_trees.py',
  ]);
});

test('python-pytest-before-finish ignores uninstalled third-party collection errors on selections while still flagging broken local imports', async (t) => {
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'pyproject.toml': '[project.optional-dependencies]\ntest = ["js2py>=0.74"]\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\n',
    'lark/__init__.py': 'x = 1\n',
    'lark/parser.py': 'def run():\n    return 1\n',
    'tests/test_parser.py': 'from lark.parser import run\ndef test_run():\n    assert run() == 1\n',
    'tests/test_nearley/test_nearley.py': 'import js2py\n',
  });

  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    reviewRunner: async () => ({ verdict: 'pass', findings: [] }),
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: ['python-pytest'], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model: 'openrouter-meta/meta/muse-ember-1.1',
    sessionId: 'pytest-ext-dep',
  });
  const engine = createEngine({
    ...enginePackOptions(discovered, resolved),
    registry,
    capabilities: adapter.getCapabilities(),
  });
  const controller = createPiHookController({
    adapter,
    engine,
    cwd,
    scratchDir,
    role: 'build',
    mode: 'active',
    fileRules: fileCheckRules(resolved.activeRules),
  });
  await controller.onSessionStart(
    { session_id: 'pytest-ext-dep', role: 'build', mode: 'active', model: 'openrouter-meta/meta/muse-ember-1.1', allowReviewCalls: false },
    { cwd },
  );

  // Edit lark/parser.py to open python-pytest-before-finish
  const e1 = { toolName: 'edit', toolCallId: 'e1', input: { path: 'lark/parser.py', oldText: 'return 1', newText: 'return 2' } };
  await controller.onToolCall(e1);
  write('lark/parser.py', 'def run():\n    return 2\n');
  await controller.onToolResult({ ...e1, isError: false, content: [{ type: 'text', text: 'ok' }] });

  // 1) Collection error (exitCode 2) due to uninstalled external package `js2py` must NOT poison failedSelections
  const cExt = { toolName: 'bash', toolCallId: 'c-ext', input: { command: 'pytest tests/test_nearley/test_nearley.py' } };
  await controller.onToolCall(cExt);
  await controller.onToolResult({
    ...cExt,
    isError: true,
    exitCode: 2,
    content: [{
      type: 'text',
      text: "ImportError while importing test module 'tests/test_nearley/test_nearley.py'.\nE   ModuleNotFoundError: No module named 'js2py'\n=== Interrupted: 1 error during collection ===\n=== 1 error in 0.12s ===\n",
    }],
  });

  // Running the relevant local test selection now cleanly settles python-pytest-before-finish!
  const cPass = { toolName: 'bash', toolCallId: 'c-pass', input: { command: 'pytest tests/test_parser.py' } };
  await controller.onToolCall(cPass);
  await controller.onToolResult({
    ...cPass,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '1 passed in 0.03s\n' }],
  });

  // Also run rothermel / other checks? Since tests/test_parser.py passed, python-pytest-before-finish is settled!
  assert.equal(
    engine.getOpenObligations('pytest-ext-dep').some((o) => o.rule_id === 'python-pytest-before-finish'),
    false,
  );

  // A misspelled local import must record a failed selection even when no matching path exists.
  const e2 = { toolName: 'edit', toolCallId: 'e2', input: { path: 'lark/parser.py', oldText: 'return 2', newText: 'return 3' } };
  await controller.onToolCall(e2);
  write('lark/parser.py', 'def run():\n    return 3\n');
  await controller.onToolResult({ ...e2, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const cLocalErr = { toolName: 'bash', toolCallId: 'c-loc', input: { command: 'pytest tests/test_nearley/test_nearley.py' } };
  await controller.onToolCall(cLocalErr);
  await controller.onToolResult({
    ...cLocalErr,
    isError: true,
    exitCode: 2,
    content: [{
      type: 'text',
      text: "E   ModuleNotFoundError: No module named 'lkar'\n=== 1 error in 0.11s ===\n",
    }],
  });

  // Passing a DIFFERENT selection (`pytest tests/test_parser.py`) must NOT clear the failed local-import selection!
  const cOtherPass = { toolName: 'bash', toolCallId: 'c-other', input: { command: 'pytest tests/test_parser.py' } };
  await controller.onToolCall(cOtherPass);
  await controller.onToolResult({
    ...cOtherPass,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '1 passed in 0.03s\n' }],
  });
  assert.equal(
    engine.getOpenObligations('pytest-ext-dep').some((o) => o.rule_id === 'python-pytest-before-finish'),
    true,
  );

  // 3) Quiet `-qq` dot-progress output (e.g. `addopts = "-q"` + `pytest ... -q` printing `....... [100%]`) settles python-pytest-before-finish!
  const e3 = { toolName: 'edit', toolCallId: 'e3', input: { path: 'lark/parser.py', oldText: 'return 3', newText: 'return 4' } };
  await controller.onToolCall(e3);
  write('lark/parser.py', 'def run():\n    return 4\n');
  await controller.onToolResult({ ...e3, isError: false, content: [{ type: 'text', text: 'ok' }] });
  const cQuietPass = { toolName: 'bash', toolCallId: 'c-qq', input: { command: '.venv/bin/python -m pytest tests/test_parser.py -q' } };
  await controller.onToolCall(cQuietPass);
  await controller.onToolResult({
    ...cQuietPass,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '...................................                                      [100%]\n' }],
  });
  assert.equal(
    engine.getOpenObligations('pytest-ext-dep').some((o) => o.rule_id === 'python-pytest-before-finish'),
    false,
  );
});

test('claim-scope-counterexample-review orders spec/diff ahead of claims, highlights uncited changed non-test files, and enforces final-pass counterexample discipline', () => {
  const prompt = harnessReviewPrompt({ claimScopeCounterexample: true });
  assert.ok(prompt.includes(CLAIM_SCOPE_COUNTEREXAMPLE_GUIDE));
  assert.match(prompt, /Post-operation quiescence & negative-boundary no-effect/);
  assert.doesNotMatch(
    harnessReviewPrompt({ claimScopeCounterexample: false }),
    /Post-operation quiescence & negative-boundary no-effect/,
  );
  const finalGuidance = formatFollowUpReviewGuidance({
    priorFindings: [{ number: 1, path: 'src/analyzer.ts', line: 639, summary: 'Check inline HTML' }],
    uncitedChangedFiles: ['lark/lark.py', 'lark/exceptions.py'],
    isFinalReviewPass: true,
    independent: true,
    claimScopeCounterexample: true,
  });
  assert.ok(finalGuidance.includes(FINAL_PASS_COUNTEREXAMPLE_DISCIPLINE));
  assert.match(finalGuidance, /Changed non-test files not yet cited.*lark\/lark\.py, lark\/exceptions\.py/);
});
