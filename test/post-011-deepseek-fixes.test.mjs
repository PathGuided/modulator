import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeExceptionScopeAndCachedDelegate,
  buildFindingPriorInvariantAnnotations,
  createExceptionAndCachedDelegateTracker,
  createPiAdapter,
  createPiHookController,
  formatReviewFindingsForBuilder,
} from '../src/adapters/pi/index.mjs';
import { fileCheckRules } from '../src/adapters/stack-session.mjs';
import { computePackDigest, DEFAULT_BUDGETS } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeRepo(t, files = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p011-ds-')));
  const cwd = join(root, 'repo');
  const scratchDir = join(root, 'scratch');
  const stateDir = join(root, 'state');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));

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

  return { root, cwd, scratchDir, stateDir, write };
}

function buildController(
  cwd,
  scratchDir,
  stateDir,
  {
    model = 'deepseek/deepseek-flash',
    role = 'build',
    stacks = [],
    detectStacks = false,
    disabledRules = [],
    reviewRunner = null,
    specText = '',
    maxReviewPasses = 4,
  } = {},
) {
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    budgets: {
      ...DEFAULT_BUDGETS,
      retries: {
        ...DEFAULT_BUDGETS.retries,
        max_review_passes_per_session: maxReviewPasses,
        max_review_depth: 1,
      },
    },
    reviewRunner: reviewRunner ?? (async () => ({ verdict: 'pass', findings: [] })),
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks, detectStacks, registry });
  let repairPackDigest = null;
  const uniIdx = discovered.packs.findIndex((item) => item.default_pack && item.layer === 'universal');
  if (uniIdx >= 0 && maxReviewPasses > 2) {
    const loaded = discovered.packs[uniIdx];
    const cloned = structuredClone(loaded.pack);
    const revRule = cloned.rules.find((r) => r.id === 'fresh-self-review');
    if (revRule?.limit) {
      revRule.limit.per_session = maxReviewPasses;
      cloned.digest = computePackDigest(cloned);
      discovered.packs[uniIdx] = { ...loaded, pack: cloned, digest: cloned.digest };
      repairPackDigest = cloned.digest;
    }
  }
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model,
    sessionId: 'post-011-ds-test',
    disabledRules,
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
    role,
    mode: 'active',
    disabledRules,
    fileRules: fileCheckRules(resolved.activeRules),
    ...(repairPackDigest ? { repairReview: { after: 2, packDigest: repairPackDigest } } : {}),
    getSpecText: () => specText,
  });
  return { controller, adapter, engine };
}

test('Post-011 Fix 1 (exception-and-cached-delegate-audit): detects inline, 1-2 hop delegated, and factory early stub returns, keeps allowed execution fast-fail and parser-catch controls silent, and re-arms once on post-clear reversal', () => {
  // 1. Inline budget guard + literal empty/false stub object inside explain
  const inlineRes = analyzeExceptionScopeAndCachedDelegate({
    prodFiles: [
      {
        path: 'src/compiler/index.js',
        isTest: false,
        added: [
          'export function explainCompile(source, opts) {',
          '  if (source.length > opts.maxSourceBytes) {',
          '    return { runes: false, hasCss: false, nodeCount: 0, imports: [], violations: ["SOURCE_BYTES"] };',
          '  }',
          '  return fullAnalyze(source, opts);',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [],
  });
  assert.equal(inlineRes.triggered, true);
  assert.deepEqual(inlineRes.triggers, ['explain_early_stub_and_enforcement_option_parity']);

  // 2. Same guarded body moved into a 1-2 hop local helper called by explain
  const delegatedRes = analyzeExceptionScopeAndCachedDelegate({
    prodFiles: [
      {
        path: 'src/compiler/index.js',
        isTest: false,
        added: [
          'export function explainCompile(source, opts) {',
          '  return run_policy_analysis(source, opts, true);',
          '}',
          'function run_policy_analysis(source, opts, need_explain) {',
          '  if (opts.budgetMode === "enforce" && source.length > opts.maxBytes) {',
          '    if (!need_explain) return { allowed: false };',
          '    return { runes: false, hasCss: false, totalSelectors: 0, imports: [] };',
          '  }',
          '  return _parse(source);',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [],
  });
  assert.equal(delegatedRes.triggered, true);
  assert.deepEqual(delegatedRes.findings[0].functions, ['explainCompile']);

  // 3. Cross-file fast-fail helper + local stub factory (`empty_facts`) + plan wrapper (`build_plan`),
  //    replayed from a unified patch where `return {` inside `empty_facts` is an unchanged context line.
  const unifiedPatch = [
    'diff --git a/src/compiler/policy/engine.js b/src/compiler/policy/engine.js',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/src/compiler/policy/engine.js',
    '@@ -0,0 +1,10 @@',
    '+export function source_bytes_fast_fail({\n+\tsource,\n+\tbudgetMode = "enforce",\n+\tbudget\n+}) {',
    '+  const limit = budget.maxSourceBytes ?? null;',
    '+  if (budgetMode !== "enforce" || limit === null || source.length <= limit) return null;',
    '+  return { report: { violations: [{ kind: "sourceBytes", exceeded: true }] } };',
    '+}',
    'diff --git a/src/compiler/index.js b/src/compiler/index.js',
    '--- a/src/compiler/index.js',
    '+++ b/src/compiler/index.js',
    '@@ -10,6 +10,38 @@',
    '+export function compile(source, options) {',
    '+  const fast_fail = source_bytes_fast_fail({ source, budgetMode: "enforce", budget: options.budget });',
    '+  if (fast_fail) throw new Error("PolicyError");',
    '+  return _parse(source);',
    '+}',
    '+export function analyzePolicy(source, options) {',
    '+  return run_policy_analysis(source, options, false);',
    '+}',
    '+export function explainCompile(source, options) {',
    '+  return run_policy_analysis(source, options, true);',
    '+}',
    '+function run_policy_analysis(source, options, need_explain) {',
    '+  const fast_fail = source_bytes_fast_fail({ source, budgetMode: "enforce", budget: options.budget });',
    '+  if (fast_fail) {',
    '+    if (!need_explain) return fast_fail.report;',
    '+    return build_plan({ kind: "component", facts: empty_facts("component"), report: fast_fail.report });',
    '+  }',
    '+  const parsed = _parse(source);',
    '+  return build_plan({ kind: "component", facts: parsed.facts, report: { violations: [] } });',
    '+}',
    ' function empty_facts(kind) {',
    '   return {',
    '+    runes: kind === "module",',
    '+    typescript: false,',
    '+    css: { hasCss: false, totalSelectors: 0 },',
    '+    template: { maxDepth: 0, nodeCount: 0 },',
    '+    imports: []',
    '   };',
    ' }',
    '+function build_plan(args) {',
    '+  return { runes: args.facts.runes, css: args.facts.css, template: args.facts.template, policyReport: args.report };',
    '+}',
  ].join('\n');

  const factoryPatchRes = analyzeExceptionScopeAndCachedDelegate({ patchText: unifiedPatch });
  assert.equal(factoryPatchRes.triggered, true);
  assert.deepEqual(factoryPatchRes.findings[0].functions, ['explainCompile']);

  // 4. Negative Control A: `compile` throws early and `analyzePolicy` (`need_explain=false`) returns report early,
  //    while `explainCompile` (`need_explain=true`) proceeds to `_parse(source)` and only catches mid-parse depth aborts.
  const allowedAbortControlPatch = unifiedPatch.replace(
    '+    return build_plan({ kind: "component", facts: empty_facts("component"), report: fast_fail.report });\n',
    '',
  ) + [
    '',
    '@@ -60,0 +61,11 @@',
    '+function explainWithDepthCatch(source, options) {',
    '+  try {',
    '+    return _parse(source, options);',
    '+  } catch (err) {',
    '+    if (options.budgetMode === "enforce" && err.depthExceeded) {',
    '+      return build_plan({ kind: "component", facts: empty_facts("component"), report: err.report });',
    '+    }',
    '+    throw err;',
    '+  }',
    '+}',
  ].join('\n');
  const controlRes = analyzeExceptionScopeAndCachedDelegate({ patchText: allowedAbortControlPatch });
  assert.equal(controlRes.triggered, false, 'allowed execution fast-fail and post-parse catch must stay silent');

  // 5. Negative Control B: Over-budget test asserting both violation and `plan.runes === true` clears the audit.
  const clearedRes = analyzeExceptionScopeAndCachedDelegate({
    prodFiles: [
      {
        path: 'src/compiler/index.js',
        isTest: false,
        added: [
          'export function explainCompile(source, opts) {',
          '  if (source.length > opts.maxSourceBytes) {',
          '    return { runes: false, hasCss: false, nodeCount: 0, imports: [], violations: ["SOURCE_BYTES_EXCEEDED"] };',
          '  }',
          '  return fullAnalyze(source, opts);',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [
      {
        path: 'test/explain-budget.test.js',
        isTest: true,
        added: [
          'test("explainCompile preserves runes facts when sourceBytes budget is exceeded", () => {',
          '  const plan = explainCompile("<script>let x = $state(1);</script>", { maxSourceBytes: 10 });',
          '  assert.equal(plan.violations.length, 1);',
          '  assert.equal(plan.runes, true);',
          '});',
        ].join('\n'),
      },
    ],
  });
  assert.equal(clearedRes.triggered, false);

  // 6. Tracker re-arm after clear (Svelte T155 -> T157 clean -> T183 reversal):
  const tracker = createExceptionAndCachedDelegateTracker();
  assert.equal(tracker.peekFirstGreenBullets(factoryPatchRes).length, 1);
  tracker.markFirstGreenNoteDelivered();
  // Unfixed repeat stays capped (0 duplicate nags):
  assert.equal(tracker.peekRepairBullets(factoryPatchRes).length, 0);
  // T157 clean repair observed:
  assert.equal(tracker.peekRepairBullets(controlRes).length, 0);
  assert.equal(tracker.getState().clearedSinceLastDelivery, true);
  // T183 re-introduces the early stub return -> fires once more, then permanently caps at 2:
  assert.equal(tracker.peekRepairBullets(factoryPatchRes).length, 1);
  tracker.markRepairNoteDelivered();
  assert.equal(tracker.getState().deliveries, 2);
  tracker.observeSnapshot(controlRes);
  assert.equal(tracker.peekRepairBullets(factoryPatchRes).length, 0);
});

test('Post-011 Fix 2 (observations.mjs pre-check rm cleanup): credits `rm <probe.go> && go vet ./...` against post-rm digest while holding `go vet ./... && rm <probe.go>`', async (t) => {
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'go.mod': 'module example.com/caddypolicy\n\ngo 1.22\n',
    'policy.go': 'package caddypolicy\n\nfunc Limit() int { return 1 }\n',
    'policy_test.go': 'package caddypolicy\n\nimport "testing"\n\nfunc TestLimit(t *testing.T) {\n\tif Limit() != 1 { t.Fatal("bad") }\n}\n',
  });

  const { controller } = buildController(cwd, scratchDir, stateDir, {
    stacks: ['go'],
    detectStacks: false,
    disabledRules: ['rothermel-verify', 'late-spec-recall', 'pre-review-probe-ratchet'],
  });
  await controller.onSessionStart({}, { cwd });

  // Edit production Go source (adding a new exported function without mutating baseline expectations)
  // + create a temporary probe test file:
  await controller.onToolCall({
    toolCallId: 'edit-1',
    toolName: 'edit',
    input: { path: 'policy.go' },
  });
  write('policy.go', 'package caddypolicy\n\nfunc Limit() int { return 1 }\nfunc ExplainLimit() int { return 2 }\n');
  write(
    'policy_test.go',
    'package caddypolicy\n\nimport "testing"\n\nfunc TestLimit(t *testing.T) {\n\tif Limit() != 1 { t.Fatal("bad") }\n}\n\nfunc TestExplainLimit(t *testing.T) {\n\tif ExplainLimit() != 2 { t.Fatal("bad explain") }\n}\n',
  );
  write('policy_probe_test.go', 'package caddypolicy\n\nimport "testing"\n\nfunc TestProbe(t *testing.T) {}\n');
  await controller.onToolResult({
    toolCallId: 'edit-1',
    toolName: 'edit',
    input: { path: 'policy.go' },
    content: [{ type: 'text', text: 'Updated policy.go' }],
    isError: false,
  });

  // Negative Safety Control: `go vet ./... && rm policy_probe_test.go` (`rm` AFTER check)
  // must NOT satisfy `go-check-before-finish`, because `go vet` did not inspect the post-rm tree.
  const postRmCmd = 'go vet ./... && rm policy_probe_test.go';
  await controller.onToolCall({
    toolCallId: 'bash-post-rm',
    toolName: 'bash',
    input: { command: postRmCmd },
  });
  unlinkSync(join(cwd, 'policy_probe_test.go'));
  await controller.onToolResult({
    toolCallId: 'bash-post-rm',
    toolName: 'bash',
    input: { command: postRmCmd },
    content: [{ type: 'text', text: '' }],
    exitCode: 0,
    isError: false,
  });

  const heldAfterPostRm = await controller.onFinishAttempt(
    { reason: 'Try finish after post-check rm', summary: 'Updated Limit()' },
    { cwd },
  );
  assert.equal(heldAfterPostRm.accepted, false);
  assert.ok(
    (heldAfterPostRm.ruleIds ?? []).some((id) => id.includes('go-check-before-finish')),
    `expected go-check-before-finish hold when rm ran AFTER go vet, got: ${JSON.stringify(heldAfterPostRm)}`,
  );

  // Recreate temporary probe and run Caddy's exact pre-check cleanup pattern:
  // `cd <repo> && rm policy_probe2_test.go && GOTOOLCHAIN=local GOPROXY=off go vet ./... && go test .`
  write('policy_probe2_test.go', 'package caddypolicy\n\nimport "testing"\n\nfunc TestProbe2(t *testing.T) {}\n');
  const preRmCmd = `cd ${cwd} && rm policy_probe2_test.go && GOTOOLCHAIN=local GOPROXY=off go vet ./... && go test .`;
  await controller.onToolCall({
    toolCallId: 'bash-pre-rm',
    toolName: 'bash',
    input: { command: preRmCmd },
  });
  unlinkSync(join(cwd, 'policy_probe2_test.go'));
  await controller.onToolResult({
    toolCallId: 'bash-pre-rm',
    toolName: 'bash',
    input: { command: preRmCmd },
    content: [{ type: 'text', text: 'ok  \texample.com/caddypolicy\t0.003s\n' }],
    exitCode: 0,
    isError: false,
  });

  // Also read git diff so `inspect-diff` is satisfied if enabled:
  const diffOut = execFileSync('git', ['diff'], { cwd, encoding: 'utf8' });
  await controller.onToolCall({
    toolCallId: 'bash-diff',
    toolName: 'bash',
    input: { command: 'git diff' },
  });
  await controller.onToolResult({
    toolCallId: 'bash-diff',
    toolName: 'bash',
    input: { command: 'git diff' },
    content: [{ type: 'text', text: diffOut }],
    exitCode: 0,
    isError: false,
  });

  const acceptedAfterPreRm = await controller.onFinishAttempt(
    { reason: 'Finish after pre-check rm && go vet', summary: 'Updated Limit() and verified with go vet + go test' },
    { cwd },
  );
  assert.equal(
    (acceptedAfterPreRm.ruleIds ?? []).some((id) => id.includes('go-check-before-finish')),
    false,
    `pre-check rm && go vet ./... must clear go-check-before-finish, got: ${JSON.stringify(acceptedAfterPreRm)}`,
  );
  assert.equal(acceptedAfterPreRm.accepted, true);
});

test('Post-011 Fix 3 (cross-round acceptedRepairInvariants ledger): preserves Round-1 repair invariant when Round-3 finding revisits the same file after an unrelated Round-2 repair', async (t) => {
  // Direct unit check on annotation builder:
  const directMap = buildFindingPriorInvariantAnnotations(
    [
      {
        severity: 'blocking',
        path: 'packages/svelte/src/compiler/index.js',
        line: 54,
        summary: 'Align sourceBytes budget observations between compile and explainCompile.',
      },
      {
        severity: 'blocking',
        path: 'packages/svelte/src/compiler/other.js',
        line: 10,
        summary: 'Unrelated finding on untouched file.',
      },
    ],
    [
      {
        round: 1,
        number: 1,
        path: 'packages/svelte/src/compiler/index.js',
        line: 49,
        summary: 'Do not return empty_facts early on sourceBytes breach in explainCompile; preserve parsed runes and CSS metadata.',
      },
    ],
  );
  assert.equal(directMap.has(0), true);
  assert.equal(directMap.has(1), false);
  assert.match(directMap.get(0), /Earlier accepted repair invariant on packages\/svelte\/src\/compiler\/index\.js/);
  assert.match(directMap.get(0), /Review 1, packages\/svelte\/src\/compiler\/index\.js:49/);
  assert.match(directMap.get(0), /run one combined probe exercising both cases together/);

  const formatted = formatReviewFindingsForBuilder(
    {
      reviewer_session_id: 'rev-3',
      verdict: 'needs-fix',
      findings: [
        {
          severity: 'blocking',
          path: 'src/compiler/index.js',
          line: 22,
          summary: 'Ensure sourceBytes parity with compile.',
          evidence: 'observed mismatch on budget report',
        },
      ],
      summary: 'One parity issue.',
    },
    {
      acceptedRepairInvariants: [
        {
          round: 1,
          number: 1,
          path: 'src/compiler/index.js',
          line: 18,
          summary: 'Keep full structural facts in explainCompile when sourceBytes is exceeded.',
        },
      ],
    },
  );
  assert.match(formatted, /Earlier accepted repair invariant on src\/compiler\/index\.js/);
  assert.match(formatted, /Keep full structural facts in explainCompile/);

  // End-to-end 3-review-round controller test (Review 1 on index.js -> Review 2 on config.js -> Review 3 back on index.js):
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'src/compiler/index.js': 'export function explain(s) { return { len: s.length, runes: true }; }\n',
    'src/compiler/config.js': 'export function normalizeRoot(r) { return r || "/"; }\n',
    'test/compiler.test.js': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { explain } from "../src/compiler/index.js";\ntest("ok", () => assert.equal(explain("ab").runes, true));\n',
  });

  let reviewCall = 0;
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    disabledRules: ['rothermel-verify', 'inspect-diff', 'late-spec-recall', 'pre-review-probe-ratchet'],
    reviewRunner: async () => {
      reviewCall += 1;
      if (reviewCall === 1) {
        return {
          verdict: 'needs-fix',
          summary: 'Round 1 defect on index.js',
          findings: [
            {
              severity: 'blocking',
              path: 'src/compiler/index.js',
              line: 1,
              summary: 'Do not short-circuit explain() before computing runes metadata on over-budget input.',
              evidence: 'src/compiler/index.js:1 returns early stub',
            },
          ],
        };
      }
      if (reviewCall === 2) {
        return {
          verdict: 'needs-fix',
          summary: 'Round 2 defect on config.js',
          findings: [
            {
              severity: 'blocking',
              path: 'src/compiler/config.js',
              line: 1,
              summary: 'Strip trailing slash from non-root rootDir.',
              evidence: 'src/compiler/config.js:1 leaves trailing slash',
            },
          ],
        };
      }
      if (reviewCall === 3) {
        return {
          verdict: 'needs-fix',
          summary: 'Round 3 parity question back on index.js',
          findings: [
            {
              severity: 'blocking',
              path: 'src/compiler/index.js',
              line: 1,
              summary: 'Align budget observation fields in explain() with compile() on byte-limit breach.',
              evidence: 'src/compiler/index.js:1 budget report differs from compile()',
            },
          ],
        };
      }
      return { verdict: 'pass', findings: [], summary: 'All invariants preserved.' };
    },
  });

  await controller.onSessionStart({}, { cwd });

  const editAndTest = async (rel, content, step) => {
    await controller.onToolCall({ toolCallId: `e-${step}`, toolName: 'edit', input: { path: rel } });
    write(rel, content);
    await controller.onToolResult({
      toolCallId: `e-${step}`,
      toolName: 'edit',
      input: { path: rel },
      content: [{ type: 'text', text: `Edited ${rel}` }],
      isError: false,
    });
    await controller.onToolCall({ toolCallId: `t-${step}`, toolName: 'bash', input: { command: 'node --test test/compiler.test.js' } });
    await controller.onToolResult({
      toolCallId: `t-${step}`,
      toolName: 'bash',
      input: { command: 'node --test test/compiler.test.js' },
      content: [{ type: 'text', text: 'ℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
      exitCode: 0,
      isError: false,
    });
  };

  // Initial edit -> triggers Review 1 (on src/compiler/index.js)
  await editAndTest('src/compiler/index.js', 'export function explain(s) { return { len: s.length, runes: true, v: 1 }; }\n', 1);
  const r1 = await controller.onFinishAttempt({ reason: 'F0', summary: 'Initial explain' }, { cwd });
  assert.equal(r1.accepted, false);
  assert.match(r1.reason, /Do not short-circuit explain\(\)/);

  // Repair Round 1 (fix index.js, fixed_findings: [1]) -> triggers Review 2 (on src/compiler/config.js)
  await editAndTest('src/compiler/index.js', 'export function explain(s) { return { len: s.length, runes: true, v: 2 }; }\n', 2);
  const r2 = await controller.onFinishAttempt({ reason: 'Repair 1', summary: 'Preserved runes', fixed_findings: [1] }, { cwd });
  assert.equal(r2.accepted, false);
  assert.match(r2.reason, /Strip trailing slash/);
  assert.doesNotMatch(r2.reason, /Earlier accepted repair invariant/, 'unrelated file in Round 2 must not receive index.js invariant');

  // Repair Round 2 (fix config.js, fixed_findings: [1]) -> triggers Review 3 (back on src/compiler/index.js!)
  await editAndTest('src/compiler/config.js', 'export function normalizeRoot(r) { return (r || "/").replace(/\\/+$/, "") || "/"; }\n', 3);
  const r3 = await controller.onFinishAttempt({ reason: 'Repair 2', summary: 'Normalized rootDir', fixed_findings: [1] }, { cwd });
  assert.equal(r3.accepted, false);
  assert.match(r3.reason, /Align budget observation fields in explain\(\)/);
  assert.match(
    r3.reason,
    /Earlier accepted repair invariant on src\/compiler\/index\.js: \(Review 1, src\/compiler\/index\.js:1\) "Do not short-circuit explain\(\) before computing runes metadata on over-budget input\."/,
    'Round 3 repair prompt must surface Round 1 accepted invariant on src/compiler/index.js across intervening Round 2!',
  );
});

// node --test --test-name-pattern='delegated budget' test/post-011-deepseek-fixes.test.mjs
const policyStub = 'return { runes: false, nodeCount: 0, imports: [] };';
const budgetGuard = 'if (source.length > opts.maxBytes)';
const guardedStub = `${budgetGuard} ${policyStub}`;
const delegate = 'return runPolicy(source, opts, true);';
for (const [name, entry, branch, expected] of [
  ['follows a helper with a literal fallback before parseAst', delegate, guardedStub, true],
  ['follows an arrow helper through a wrapper', 'return wrapper(source, opts);', guardedStub, true],
  ['ignores a call after parsing', `const tree = _parse(source); ${delegate}`, guardedStub, false],
  ['ignores a recovery call', `try { return read(source); } catch (err) { ${delegate} }`, guardedStub, false],
  ['ignores an execution-only return', delegate, `${budgetGuard} { if (!explain) { ${policyStub} } }`, false],
  ['still sees a reachable return', delegate, `${budgetGuard} { if (explain) { ${policyStub} } }`, true],
]) {
  test(`delegated budget audit ${name}`, () => {
    const declaration = entry.includes('wrapper')
      ? 'const runPolicy = (source, opts, explain) => {'
      : 'function runPolicy(source, opts, explain) {';
    const result = analyzeExceptionScopeAndCachedDelegate({
      prodFiles: [
        { path: 'src/index.js', added: `function explainCompile(source, opts) { ${entry} }` },
        { path: 'src/policy.js', added: [
          `function wrapper(source, opts) { ${delegate} }`,
          declaration,
          `  ${branch}`,
          '  return parseAst(source);',
          '}',
        ].join('\n') },
      ],
      testFiles: [],
    });
    assert.equal(result.triggered, expected);
  });
}
