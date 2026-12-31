import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeExceptionScopeAndCachedDelegate,
  captureGitObservation,
  citesSource,
  createIsolatedWorkspace,
  createPiAdapter,
  createPiHookController,
  explainSourceCitationFailure,
} from '../src/adapters/pi/index.mjs';
import { fileCheckRules } from '../src/adapters/stack-session.mjs';
import { computePackDigest, DEFAULT_BUDGETS } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeRepo(t, files = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p011-fu-')));
  const cwd = join(root, 'repo');
  const scratchDir = join(root, 'scratch');
  const stateDir = join(root, 'state');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const write = (rel, content) => {
    const abs = join(cwd, rel);
    mkdirSync(dirname(abs), { recursive: true });
    if (Buffer.isBuffer(content)) writeFileSync(abs, content);
    else writeFileSync(abs, content, 'utf8');
  };
  for (const [rel, content] of Object.entries(files)) write(rel, content);

  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd });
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
    sessionId: 'post-011-fu-test',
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

test('011 Follow-up Fix 1 (horizontal tabs in source citations): accepts exact tab-delimited and tab-indented fragments, keeps path/newline/control validation intact, and aligns explainSourceCitationFailure', async (t) => {
  // 1. Reproduce the exact `research/behavior/placement.tsv:1` tab-delimited check from the report:
  const modulatorRoot = realpathSync.native(new URL('..', import.meta.url));
  const tsvHeader = readFileSync(join(modulatorRoot, 'research/behavior/placement.tsv'), 'utf8')
    .split(/\r?\n/)[0];
  const firstThreeColsTab = tsvHeader.split('\t').slice(0, 3).join('\t');
  const firstThreeColsSpace = tsvHeader.split('\t').slice(0, 3).join(' ');
  assert.ok(firstThreeColsTab.includes('\t'));

  assert.equal(citesSource(modulatorRoot, `research/behavior/placement.tsv:1: ${firstThreeColsTab}`), true);
  assert.equal(citesSource(modulatorRoot, `research/behavior/placement.tsv:1: ${firstThreeColsSpace}`), true);
  assert.equal(
    citesSource(modulatorRoot, `research/behavior/placement.tsv:1: ${firstThreeColsTab}_bogus`),
    false,
  );

  // 2. Reproduce C header citation with two horizontal tabs (`src/include/nodes/nodeFuncs.h:24`):
  const headerLines = Array.from({ length: 23 }, (_, i) => `/* header line ${i + 1} */`);
  headerLines.push('#define QTW_EXAMINE_RTES\t\t0x03\t/* union of 0x01 and 0x02 */');
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'src/include/nodes/nodeFuncs.h': `${headerLines.join('\n')}\n`,
  });

  const exactTabCitation =
    'src/include/nodes/nodeFuncs.h:24: #define QTW_EXAMINE_RTES\t\t0x03';
  assert.equal(citesSource(cwd, exactTabCitation), true);

  // Path validation still rejects tabs, and fragments still reject newlines and other ASCII controls:
  assert.equal(
    citesSource(cwd, 'src/include/\tnodes/nodeFuncs.h:24: #define QTW_EXAMINE_RTES\t\t0x03'),
    false,
  );
  assert.equal(
    citesSource(cwd, 'src/include/nodes/nodeFuncs.h:24: #define QTW_EXAMINE_RTES\n0x03'),
    false,
  );
  assert.equal(
    citesSource(cwd, 'src/include/nodes/nodeFuncs.h:24: #define QTW_EXAMINE_RTES\x070x03'),
    false,
  );

  // Diagnostics remain consistent with validator on tab-containing fragments with trailing prose:
  const explained = explainSourceCitationFailure(
    cwd,
    'src/include/nodes/nodeFuncs.h:24: `#define QTW_EXAMINE_RTES\t\t0x03` -- combined flag mask',
    { number: 1 },
  );
  assert.equal(explained.reason, 'trailing_commentary');

  // End-to-end controller rejection succeeds on exact tab-containing single-line C citation:
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    disabledRules: ['rothermel-verify', 'late-spec-recall'],
    reviewRunner: async () => ({
      verdict: 'needs-fix',
      summary: 'Check walker flags',
      findings: [
        {
          severity: 'blocking',
          path: 'src/include/nodes/nodeFuncs.h',
          line: 24,
          summary: 'Walker omitted 0x01 and 0x02 flags.',
          evidence: '#define QTW_EXAMINE_RTES\t\t0x03',
        },
      ],
    }),
  });

  await controller.onSessionStart({}, { cwd });
  await controller.onToolCall({
    toolCallId: 'e1',
    toolName: 'edit',
    input: { path: 'src/include/nodes/nodeFuncs.h' },
  });
  write('src/include/nodes/nodeFuncs.h', `${headerLines.join('\n')}\n/* checked */\n`);
  await controller.onToolResult({
    toolCallId: 'e1',
    toolName: 'edit',
    input: { path: 'src/include/nodes/nodeFuncs.h' },
    content: [{ type: 'text', text: 'ok' }],
    isError: false,
  });

  const rev1 = await controller.onFinishAttempt({ summary: 'Initial build' }, { cwd });
  assert.equal(rev1.accepted, false);

  const rejected = await controller.onFinishAttempt(
    {
      summary: '0x03 already combines 0x01 and 0x02',
      rejected_findings: [{ finding: 1, evidence: exactTabCitation }],
    },
    { cwd },
  );
  assert.equal(rejected.accepted, true);
  assert.equal(rejected.rejectedFindings.length, 1);
});

test('011 Follow-up Fix 2a (oversized CRLF->LF line-ending churn + small reviewable edit): streams exact revision digest, holds completion once naming path and limit, and runs review after line endings are restored', async (t) => {
  // Build a ~2.4 MiB CRLF file (~55,000 lines) so converting CRLF -> LF produces a >4.8 MiB diff (>4 MiB buffer):
  const crlfLines = Array.from(
    { length: 55_000 },
    (_, i) => `export const checkerSymbolRule_${String(i).padStart(5, '0')} = ${i};`,
  );
  const originalCrlf = `${crlfLines.join('\r\n')}\r\n`;

  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'src/checker.ts': originalCrlf,
  });

  // Make a 1-line edit while inadvertently rewriting CRLF -> LF across all 55,000 lines:
  const editedLines = [...crlfLines];
  editedLines[10] = 'export const checkerSymbolRule_00010 = 999999; // intentional small source edit';
  const churnedLf = `${editedLines.join('\n')}\n`;

  let reviewCalls = 0;
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    disabledRules: ['rothermel-verify', 'late-spec-recall'],
    reviewRunner: async () => {
      reviewCalls += 1;
      return { verdict: 'pass', summary: 'Reviewed clean 1-line diff', findings: [] };
    },
  });

  await controller.onSessionStart({}, { cwd });
  await controller.onToolCall({ toolCallId: 'e1', toolName: 'write', input: { path: 'src/checker.ts' } });
  write('src/checker.ts', churnedLf);
  await controller.onToolResult({
    toolCallId: 'e1',
    toolName: 'write',
    input: { path: 'src/checker.ts' },
    content: [{ type: 'text', text: 'wrote' }],
    isError: false,
  });

  // Verify captureGitObservation streams a complete revision digest instead of failing at 4 MiB:
  const obs = captureGitObservation(cwd);
  assert.equal(obs.missing, null);
  assert.match(obs.git.diff_sha256, /^sha256:[0-9a-f]{64}$/);
  assert.equal(obs.oversizedChanges?.[0]?.path, 'src/checker.ts');
  assert.equal(obs.oversizedChanges?.[0]?.kind, 'line_ending_churn');
  assert.equal(obs.oversizedChanges?.[0]?.eolTransition, 'CRLF -> LF');

  // First completion attempt holds BEFORE consuming a review pass, naming path + limit + CRLF->LF churn:
  const holdRes = await controller.onFinishAttempt({ summary: 'Done' }, { cwd });
  assert.equal(holdRes.accepted, false);
  assert.equal(holdRes.hold, 'oversized_change');
  assert.equal(reviewCalls, 0);
  assert.match(holdRes.reason, /src\/checker\.ts/);
  assert.match(holdRes.reason, /4\.0 MiB/);
  assert.match(holdRes.reason, /CRLF -> LF/);

  // Builder restores CRLF line endings while preserving its 1-line edit:
  const cleanCrlf = `${editedLines.join('\r\n')}\r\n`;
  write('src/checker.ts', cleanCrlf);

  // Next completion attempt runs independent review on the clean 1-line edit and accepts:
  const passRes = await controller.onFinishAttempt({ summary: 'Normalized EOL and verified' }, { cwd });
  assert.equal(passRes.accepted, true);
  assert.equal(reviewCalls, 1);
  assert.equal(passRes.reviewSkipReason, undefined);
});

test('011 Follow-up Fix 2b (oversized >16 MiB untracked binary artifact + small reviewable edit, plus >8 MiB streamed review worktree): holds once naming binary artifact, reviews after cleanup, and streams >8 MiB legitimate worktrees', async (t) => {
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'src/policy.c': 'int check_policy(void) { return 0; }\n',
  });

  let reviewCalls = 0;
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    model: 'openrouter-meta/meta/muse-ember-1.1',
    disabledRules: ['rothermel-verify', 'sprinter-closeout-spec-recall', 'reconstructed-verification-evidence'],
    reviewRunner: async () => {
      reviewCalls += 1;
      return { verdict: 'pass', summary: 'Reviewed src/policy.c cleanly', findings: [] };
    },
  });

  await controller.onSessionStart({ model: { provider: 'openrouter-meta', id: 'meta/muse-ember-1.1' } }, { cwd });

  // Small reviewable edit to `src/policy.c` + 17 MiB untracked binary `git-policy` (> 16 MiB budget):
  await controller.onToolCall({ toolCallId: 'e1', toolName: 'edit', input: { path: 'src/policy.c' } });
  write('src/policy.c', 'int check_policy(void) { return 1; }\n');
  const bigBinary = Buffer.alloc(17 * 1024 * 1024, 0x7f);
  bigBinary[0] = 0x00;
  bigBinary[1] = 0x45;
  bigBinary[2] = 0x4c;
  bigBinary[3] = 0x46;
  write('git-policy', bigBinary);
  await controller.onToolResult({
    toolCallId: 'e1',
    toolName: 'edit',
    input: { path: 'src/policy.c' },
    content: [{ type: 'text', text: 'edited' }],
    isError: false,
  });

  const obs = captureGitObservation(cwd);
  assert.equal(obs.missing, null);
  assert.match(obs.git.diff_sha256, /^sha256:[0-9a-f]{64}$/);
  assert.equal(obs.oversizedChanges?.[0]?.path, 'git-policy');
  assert.equal(obs.oversizedChanges?.[0]?.kind, 'untracked_binary_artifact');

  // First completion attempt holds naming `git-policy` and `16.0 MiB` limit:
  const holdRes = await controller.onFinishAttempt({ summary: 'Built git-policy' }, { cwd });
  assert.equal(holdRes.accepted, false);
  assert.equal(holdRes.hold, 'oversized_change');
  assert.equal(reviewCalls, 0);
  assert.match(holdRes.reason, /git-policy/);
  assert.match(holdRes.reason, /16\.0 MiB/);

  // Builder removes the generated `git-policy` binary and retries -> review runs on `src/policy.c`:
  unlinkSync(join(cwd, 'git-policy'));
  const passRes = await controller.onFinishAttempt({ summary: 'Cleaned binary and verified' }, { cwd });
  assert.equal(passRes.accepted, true);
  assert.equal(reviewCalls, 1);
  assert.equal(passRes.reviewSkipReason, undefined);

  // Also verify createIsolatedWorkspace streams a legitimate >8.5 MiB tracked diff without maxBuffer overflow:
  const largeText = `${'const row = "0123456789abcdef0123456789abcdef0123456789abcdef";\n'.repeat(170_000)}`;
  write('src/generated-fixture.js', largeText);
  // Modify tracked file to produce >8.5 MiB tracked diff against HEAD:
  execFileSync('git', ['add', 'src/generated-fixture.js'], { cwd });
  const ws = createIsolatedWorkspace({ cwd, scratchDir, sessionId: 'stream-8mb-test', preferWorktree: true });
  try {
    const mirrored = readFileSync(join(ws.workspacePath, 'src/generated-fixture.js'), 'utf8');
    assert.equal(mirrored.length, largeText.length);
  } finally {
    ws.cleanup();
  }

  // And if a legitimate >8.5 MiB change is retried unchanged after the one-shot oversized hold, review runs end-to-end:
  let bigReviewCalls = 0;
  const { controller: bigCtrl } = buildController(cwd, scratchDir, stateDir, {
    disabledRules: ['rothermel-verify', 'late-spec-recall'],
    reviewRunner: async () => {
      bigReviewCalls += 1;
      return { verdict: 'pass', summary: 'Reviewed streamed large diff', findings: [] };
    },
  });
  await bigCtrl.onSessionStart({}, { cwd });
  const bigHold = await bigCtrl.onFinishAttempt({ summary: 'Legitimate large fixture' }, { cwd });
  assert.equal(bigHold.accepted, false);
  assert.equal(bigHold.hold, 'oversized_change');
  assert.equal(bigReviewCalls, 0);

  const bigAccept = await bigCtrl.onFinishAttempt({ summary: 'Confirmed intentional large fixture' }, { cwd });
  assert.equal(bigAccept.accepted, true);
  assert.equal(bigReviewCalls, 1);
  assert.equal(bigAccept.reviewSkipReason, undefined);
});

// node --test --test-name-pattern='streamed observations' test/post-011-followup-fixes.test.mjs
test('streamed observations preserve added-line hygiene, revision bytes and per-file diff reads', t => {
  const old = "<<<<<<< old\nit.only('old', () => {});\n";
  const { cwd, write } = makeRepo(t, {
    'a.txt': 'a\n', 'b.txt': 'b\n', 'old.test.js': old, 'small.test.js': '// before\n',
  });
  write('a.txt', 'a'.repeat(2300000));
  write('b.txt', 'b'.repeat(2300000));
  write('old.test.js', old + '// harmless\n');
  write('small.test.js', "<<<<<<< HEAD\nit.only('new', () => {});\n");
  const diff = (...paths) => execFileSync('git', ['diff', '--binary', 'HEAD', '--', ...paths],
    { cwd, maxBuffer: 6 * 1024 * 1024 });
  const diffReads = new Map();
  const first = captureGitObservation(cwd, { diffReads, diffOutput: diff('a.txt').toString(), sessionStartMs: 0 });
  assert.deepEqual(first.oversizedChanges.map(item => item.path), ['a.txt', 'b.txt']);
  assert.deepEqual(first.git.problems, [
    'Merge conflict marker found in small.test.js',
    'Focused test that keeps the other tests from running in small.test.js',
  ]);
  assert.equal(first.git.diff_read_sha256, undefined);
  const expected = createHash('sha256').update(first.git.head_sha).update('\0').update(diff()).digest('hex');
  assert.equal(first.git.diff_sha256, 'sha256:' + expected);
  const rest = diff('b.txt', 'small.test.js', 'old.test.js').toString();
  const second = captureGitObservation(cwd, { diffReads, diffOutput: rest });
  assert.equal(second.git.diff_read_sha256, first.git.diff_sha256);
  assert.deepEqual(second.git.problems, ['Merge conflict marker found in small.test.js']);

  write('output.bin', Buffer.alloc(17 * 1024 * 1024));
  write('z.test.js', ' '.repeat(65532) + "\nit.only('later', () => {});\n");
  const streamed = captureGitObservation(cwd, { sessionStartMs: 0 });
  assert.ok(streamed.git.problems.includes('Focused test that keeps the other tests from running in z.test.js'));
});

// node --test --test-name-pattern='aggregate file limits' test/post-011-followup-fixes.test.mjs
test('aggregate file limits distinguish individual sizes from a hard observation ceiling', async t => {
  const { cwd, write, scratchDir, stateDir } = makeRepo(t, { 'app.js': '// app\n' });
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    disabledRules: ['rothermel-verify', 'late-spec-recall'],
  });
  await controller.onSessionStart({}, { cwd });
  for (const path of ['first output', 'second output']) {
    write(path, '');
    truncateSync(join(cwd, path), 9 * 1024 * 1024);
  }
  const hold = await controller.onFinishAttempt({ summary: 'Check outputs' }, { cwd });
  assert.equal(hold.hold, 'oversized_change');
  assert.match(hold.reason, /18\.0 MiB.*16\.0 MiB/);
  assert.match(hold.reason, /first output.*9\.0 MiB/);
  assert.doesNotMatch(hold.reason, /\brm |9\.0 MiB exceeds/);

  truncateSync(join(cwd, 'second output'), 250 * 1024 * 1024);
  const over = captureGitObservation(cwd);
  assert.equal(over.missing, 'git_diff_incomplete');
  assert.equal(over.git.diff_sha256, undefined);
  const ceiling = await controller.onFinishAttempt({ summary: 'Recheck outputs' }, { cwd });
  assert.equal(ceiling.hold, 'oversized_change');
  assert.match(ceiling.reason, /259\.0 MiB.*second output.*256\.0 MiB/);
  assert.doesNotMatch(ceiling.reason, /retry unchanged/i);
});

test('011 Follow-up Fix 2c (visible skipped review in completion message): reports incomplete/skipped review when git_diff_incomplete occurs', async (t) => {
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'src/app.js': 'export const ok = 1;\n',
  });

  // Stage a tracked nested git repo (submodule/gitlink) alongside `src/app.js` so Git diff is genuinely incomplete:
  const subDir = join(cwd, 'nested-sub');
  mkdirSync(subDir, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: subDir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: subDir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: subDir });
  writeFileSync(join(subDir, 'a.txt'), 'a\n', 'utf8');
  execFileSync('git', ['add', 'a.txt'], { cwd: subDir });
  execFileSync('git', ['commit', '-qm', 'sub'], { cwd: subDir });
  execFileSync('git', ['add', 'nested-sub'], { cwd });

  const { controller } = buildController(cwd, scratchDir, stateDir, {
    disabledRules: ['rothermel-verify', 'late-spec-recall'],
  });
  await controller.onSessionStart({}, { cwd });
  await controller.onToolCall({ toolCallId: 'e1', toolName: 'edit', input: { path: 'src/app.js' } });
  write('src/app.js', 'export const ok = 2;\n');
  await controller.onToolResult({
    toolCallId: 'e1',
    toolName: 'edit',
    input: { path: 'src/app.js' },
    content: [{ type: 'text', text: 'edited' }],
    isError: false,
  });

  // Partial diff is never certified with a diff_sha256, and reviewSkipReason names the affected path:
  const obs = captureGitObservation(cwd);
  assert.equal(obs.missing, 'git_diff_incomplete');
  assert.equal(obs.git.diff_sha256, undefined);

  const res = await controller.onFinishAttempt({ summary: 'Done' }, { cwd });
  assert.equal(res.accepted, true);
  assert.match(res.reviewSkipReason, /Git could not provide a complete diff of the changes/);
  assert.match(res.reviewSkipReason, /nested-sub/);
});

test('011 Follow-up Fix 3 (hybrid pre-parse null-observed budget report inside explain*): flags both direct and 1-hop delegated pre-parse budget report substitutions while keeping execution entry points silent', () => {
  // 1. Direct substitution in `explainCompile` (DeepSeek Svelte 2 pattern) with test asserting `observed === null` -> triggers!
  const dsSvelte2 = analyzeExceptionScopeAndCachedDelegate({
    prodFiles: [
      {
        path: 'src/compiler/index.js',
        isTest: false,
        added: [
          'function evaluate_preparse_source_budget({ source, policy }) {',
          '  return {',
          '    report: {',
          '      budget: {',
          '        sourceBytes: { observed: source.length, limit: policy.budget.maxSourceBytes, exceeded: true },',
          '        templateDepth: { observed: null, limit: 5, exceeded: false },',
          '        templateNodes: { observed: null, limit: 20, exceeded: false },',
          '        cssSelectors: { observed: null, limit: 10, exceeded: false },',
          '      }',
          '    }',
          '  };',
          '}',
          'export function explainCompile(source, policy) {',
          '  const limit = policy.budget.maxSourceBytes;',
          '  const force_preparse = limit !== null && policy.budgetMode === "enforce" && source.length > limit;',
          '  const partial_report = force_preparse ? evaluate_preparse_source_budget({ source, policy }).report : null;',
          '  const ast = _parse(source);',
          '  const evaluation = analyze_component(ast, source, policy);',
          '  return { report: partial_report ?? evaluation.report, summary: evaluation.summary };',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [
      {
        path: 'test/explain.test.js',
        isTest: true,
        added: [
          'test("over limit", () => {',
          '  const plan = explainCompile("<div><span>hi</span></div>", policy);',
          '  assert.equal(plan.report.violations.length, 1);',
          '  assert.equal(plan.summary.maxDepth, 2);',
          '  assert.equal(plan.report.budget.templateDepth.observed, null);',
          '});',
        ].join('\n'),
      },
    ],
  });
  assert.equal(dsSvelte2.triggered, true);
  assert.equal(dsSvelte2.findings[0].mode, 'hybrid_preparse_budget_report');

  // 2. 1-hop helper substitution `explainCompile -> explain_internal(source, options, true)` (Ember Svelte 2 pattern) -> triggers!
  const emSvelte2 = analyzeExceptionScopeAndCachedDelegate({
    prodFiles: [
      {
        path: 'src/compiler/index.js',
        isTest: false,
        added: [
          'function make_preparse_report(source, resolved) {',
          '  return { budget: { templateDepth: { observed: null }, templateNodes: { observed: null }, cssSelectors: { observed: null } } };',
          '}',
          'export function explainCompile(source, options) {',
          '  return explain_internal(source, options, true);',
          '}',
          'function explain_internal(source, resolved, want_plan) {',
          '  const parsed = _parse(source);',
          '  let report = evaluate_policy(parsed, resolved).report;',
          '  if (resolved.budgetMode === "enforce" && resolved.budget.maxSourceBytes !== null && source.length > resolved.budget.maxSourceBytes) {',
          '    report = make_preparse_report(source, resolved);',
          '  }',
          '  return { report, summary: { maxDepth: 2 } };',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [],
  });
  assert.equal(emSvelte2.triggered, true);
  assert.equal(emSvelte2.findings[0].mode, 'hybrid_preparse_budget_report');

  // 3. Clears when a test verifies BOTH populated summary metrics AND matching non-null numeric `budget.templateDepth.observed`:
  const coverage = {
    prodFiles: [
      {
        path: 'src/compiler/index.js',
        isTest: false,
        added: [
          'function make_preparse_report(source, resolved) {',
          '  return { budget: { templateDepth: { observed: null }, templateNodes: { observed: null }, cssSelectors: { observed: null } } };',
          '}',
          'export function explainCompile(source, resolved) {',
          '  if (resolved.budgetMode === "enforce" && source.length > resolved.budget.maxSourceBytes) {',
          '    const r = make_preparse_report(source, resolved);',
          '  }',
          '  const parsed = _parse(source);',
          '  return evaluate_policy(parsed, resolved);',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [
      {
        path: 'test/explain.test.js',
        isTest: true,
        added: [
          'test("over byte limit keeps both summary and observed depth", () => {',
          '  const plan = explainCompile("<div><span>hi</span></div>", policy);',
          '  assert.equal(plan.report.violations.length, 1);',
          '  assert.equal(plan.summary.maxDepth, 2);',
          '  assert.equal(plan.report.budget.templateDepth.observed, 2);',
          '});',
        ].join('\n'),
      },
    ],
  };
  assert.equal(analyzeExceptionScopeAndCachedDelegate(coverage).triggered, false);
  const bytesOnly = structuredClone(coverage);
  bytesOnly.testFiles[0].added = bytesOnly.testFiles[0].added.replace('templateDepth.observed, 2', 'sourceBytes.observed, 26');
  assert.equal(analyzeExceptionScopeAndCachedDelegate(bytesOnly).findings[0].mode, 'hybrid_preparse_budget_report');
  const inspect = structuredClone(coverage);
  for (const file of [...inspect.prodFiles, ...inspect.testFiles]) {
    file.added = file.added.replaceAll('explainCompile', 'inspectCompile');
  }
  assert.equal(analyzeExceptionScopeAndCachedDelegate({ ...inspect, testFiles: [] }).triggered, true);
  assert.equal(analyzeExceptionScopeAndCachedDelegate(inspect).triggered, false);

  // 4. Clean execution-only `compile()` calling `make_preparse_report` while `explainCompile()` runs full evaluation stays 100% quiet:
  const cleanControl = analyzeExceptionScopeAndCachedDelegate({
    prodFiles: [
      {
        path: 'src/compiler/index.js',
        isTest: false,
        added: [
          'function make_preparse_report(source, resolved) {',
          '  return { budget: { templateDepth: { observed: null }, templateNodes: { observed: null }, cssSelectors: { observed: null } } };',
          '}',
          'export function compile(source, resolved) {',
          '  if (resolved.budgetMode === "enforce" && source.length > resolved.budget.maxSourceBytes) {',
          '    throw make_preparse_report(source, resolved);',
          '  }',
          '  return _parse(source);',
          '}',
          'export function explainCompile(source, resolved) {',
          '  const ast = _parse(source);',
          '  return evaluate_policy(ast, resolved);',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [],
  });
  assert.equal(cleanControl.triggered, false);
});
