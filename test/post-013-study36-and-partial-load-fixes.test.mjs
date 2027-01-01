import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzePartialLoadWriteSet,
  buildLateRepairArbitrationNotice,
  classifyLateRepairArbitration,
  createPiAdapter,
  createPiHookController,
  formatReviewFindingsForBuilder,
} from '../src/adapters/pi/index.mjs';
import { fileCheckRules } from '../src/adapters/stack-session.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { computePackDigest, DEFAULT_BUDGETS } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

const FORBIDDEN_BENCHMARK_TOKENS_RE =
  /\b(?:sqlalchemy|conan|mypy|svelte|caddy|opentofu|mikroorm|meson|cpython|jackson|spring|sqlite|webpack|django|xref_policy|chi|opa|oxc|k8s|postgres)\b/i;

function makeRepo(t, files = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p013-s36-')));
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
    disabledRules = [],
    reviewRunner = null,
    maxReviewPasses = 4,
    onAuditDecision = null,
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

  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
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
    sessionId: 'post-013-s36-test',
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
    role: 'build',
    mode: 'active',
    disabledRules,
    fileRules: fileCheckRules(resolved.activeRules),
    ...(repairPackDigest ? { repairReview: { after: 2, packDigest: repairPackDigest } } : {}),
    onAuditDecision,
  });
  return { controller, adapter, engine };
}

test('Wave 11 Study 36 double-advance promotion: enabled on both DeepSeek and Ember, honors disabledRules, and has zero benchmark tokens', () => {
  const deepseek = { model: 'deepseek/deepseek-flash' };
  const ember = { model: 'openrouter-meta/meta/muse-ember-1.1' };

  assert.equal(isGuardEnabled('late-repair-behavior-change-arbitration', deepseek), true);
  assert.equal(isGuardEnabled('late-repair-behavior-change-arbitration', ember), true);
  assert.equal(
    isGuardEnabled('late-repair-behavior-change-arbitration', {
      ...deepseek,
      disabledRules: ['late-repair-behavior-change-arbitration'],
    }),
    false,
  );
  assert.equal(
    isGuardEnabled('late-repair-behavior-change-arbitration', {
      ...ember,
      disabledRules: ['late-repair-behavior-change-arbitration'],
    }),
    false,
  );

  for (const rel of [
    '../src/adapters/pi/late-repair-arbitration.mjs',
    '../src/adapters/pi/partial-load-write-set-audit.mjs',
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.doesNotMatch(src, FORBIDDEN_BENCHMARK_TOKENS_RE, `unexpected benchmark token in ${rel}`);
  }
});

test('classifyLateRepairArbitration & formatReviewFindingsForBuilder: silent on Round 1/2, fires on Round 3+ and final review rounds for behavior-altering blocking findings', () => {
  const dryRunNullFinding = {
    verdict: 'needs-fix',
    reviewer_session_id: 'rev-dry-run',
    summary: 'Dry-run analysis returns partial pre-parse metrics on budget breach.',
    findings: [
      {
        severity: 'blocking',
        path: 'src/policy/analyze.ts',
        line: 42,
        summary: 'When pre-parse input exceeds maxBytes, analyzePreview() still populates report.preparse instead of returning null.',
        suggested_correction: 'Align analyzePreview() with executeCompile() so pre-parse breaches return null.',
      },
    ],
  };

  // Round 1 (even under a 1-pass ceiling!) and Round 2 of 4 must stay completely silent.
  assert.equal(
    classifyLateRepairArbitration(dryRunNullFinding.findings, {
      reviewRound: 1,
      maxReviewRounds: 1,
      isFinalRound: true,
    }).triggered,
    false,
  );
  assert.equal(
    classifyLateRepairArbitration(dryRunNullFinding.findings, {
      reviewRound: 2,
      maxReviewRounds: 4,
      isFinalRound: false,
    }).triggered,
    false,
  );
  const round1Prompt = formatReviewFindingsForBuilder(dryRunNullFinding, {
    lateRepairArbitration: true,
    reviewRound: 1,
    maxReviewRounds: 4,
    isFinalReviewRound: false,
  });
  assert.doesNotMatch(round1Prompt, /LATE-REPAIR PRE-EDIT ARBITRATION/);

  // Round 3 of 4 (non-final late repair): fires when behavioral surface + behavior-change verb match.
  const sortFlagFinding = {
    verdict: 'needs-fix',
    reviewer_session_id: 'rev-sort-flag',
    findings: [
      {
        severity: 'blocking',
        path: 'src/schema/reindex.c',
        line: 118,
        summary: 'Reindex builder fails to copy descending primary-key sort direction flags onto legacy table indexes.',
      },
    ],
  };
  const round3Prompt = formatReviewFindingsForBuilder(sortFlagFinding, {
    lateRepairArbitration: true,
    reviewRound: 3,
    maxReviewRounds: 4,
    isFinalReviewRound: false,
  });
  assert.match(round3Prompt, /\[LATE-REPAIR PRE-EDIT ARBITRATION — late review round 3\/4\]/);
  assert.match(round3Prompt, /rejected_findings/);
  assert.doesNotMatch(round3Prompt, /\bSPEC\.md\b/);

  // Final round (Round 4 of 4): fires with final-round header and 3-point check.
  const round4Prompt = formatReviewFindingsForBuilder(dryRunNullFinding, {
    lateRepairArbitration: true,
    reviewRound: 4,
    maxReviewRounds: 4,
    isFinalReviewRound: true,
  });
  assert.match(
    round4Prompt,
    /\[LATE-REPAIR PRE-EDIT ARBITRATION — final automatic review round; no subsequent review pass remains\]/,
  );
  assert.match(round4Prompt, /1\. Observable change:/);
  assert.match(round4Prompt, /2\. Governing specification clause:/);
  assert.match(round4Prompt, /3\. Adjacent held-constant invariant:/);

  // Non-blocking minor/advisory findings never trigger late-repair blocking arbitration.
  const minorOnly = classifyLateRepairArbitration(
    [
      {
        severity: 'minor',
        path: 'src/cli/options.ex',
        summary: 'Consider tightening optional reason field validation.',
      },
    ],
    { reviewRound: 4, maxReviewRounds: 4, isFinalRound: true },
  );
  assert.equal(minorOnly.triggered, false);
  assert.match(buildLateRepairArbitrationNotice({ reviewRound: 2, maxReviewRounds: 2, isFinalRound: true }), /final automatic review round/);
});

test('Pi hook controller + adapter integration: emits late-repair arbitration and audit_decision telemetry only on Round 3/4 across a 4-review session', async (t) => {
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'src/policy.js': 'export function evaluateOption(opt = {}) { return { ok: true, scope: opt.scope ?? "all" }; }\n',
    'test/policy.test.js': 'export const ok = true;\n',
  });

  let reviewCalls = 0;
  const auditDecisions = [];
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    model: 'deepseek/deepseek-flash',
    maxReviewPasses: 4,
    onAuditDecision: (rec) => auditDecisions.push(rec),
    reviewRunner: async () => {
      reviewCalls += 1;
      return {
        verdict: 'needs-fix',
        summary: `Round ${reviewCalls} behavior finding.`,
        findings: [
          {
            severity: 'blocking',
            path: 'src/policy.js',
            line: 1,
            summary: 'Tighten evaluateOption() to reject omitted optional reason strings and wildcard scope.',
            evidence: 'src/policy.js:1 evaluateOption allows omitted reason',
          },
        ],
        usage: { spend_usd: 0.001 },
      };
    },
  });

  await controller.onSessionStart({ session_id: 's36-e2e', model: 'deepseek/deepseek-flash' }, { cwd });

  const reasons = [];
  for (let round = 1; round <= 4; round += 1) {
    await controller.onTurnStart({});
    await controller.onToolCall({ toolCallId: `e-${round}`, toolName: 'edit', input: { path: 'src/policy.js' } });
    write(
      'src/policy.js',
      `export function evaluateOption(opt = {}) { return { ok: true, round: ${round}, scope: opt.scope ?? "all" }; }\n`,
    );
    await controller.onToolResult({
      toolCallId: `e-${round}`,
      toolName: 'edit',
      input: { path: 'src/policy.js' },
      content: [{ type: 'text', text: 'Edited src/policy.js' }],
      isError: false,
    });
    await controller.onToolCall({ toolCallId: `t-${round}`, toolName: 'bash', input: { command: 'node --test test/policy.test.js' } });
    await controller.onToolResult({
      toolCallId: `t-${round}`,
      toolName: 'bash',
      input: { command: 'node --test test/policy.test.js' },
      content: [{ type: 'text', text: 'ℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
      exitCode: 0,
      isError: false,
    });
    const fin = await controller.onFinishAttempt(
      round === 1
        ? { reason: 'F0', summary: 'Initial implementation' }
        : { reason: `Repair ${round - 1}`, summary: 'Updated option handling', fixed_findings: [1] },
      { cwd },
    );
    assert.equal(fin.accepted, false);
    reasons.push(fin.reason);
  }

  assert.equal(reviewCalls, 4);
  assert.doesNotMatch(reasons[0], /LATE-REPAIR PRE-EDIT ARBITRATION/, 'Round 1 must stay silent');
  assert.doesNotMatch(reasons[1], /LATE-REPAIR PRE-EDIT ARBITRATION/, 'Round 2 must stay silent');
  assert.match(reasons[2], /\[LATE-REPAIR PRE-EDIT ARBITRATION — late review round 3\/4\]/);
  assert.match(
    reasons[3],
    /\[LATE-REPAIR PRE-EDIT ARBITRATION — final automatic review round; no subsequent review pass remains\]/,
  );

  const lateArbTelemetry = auditDecisions.filter(
    (d) => d.guard === 'late-repair-behavior-change-arbitration',
  );
  assert.equal(lateArbTelemetry.length, 2);
  assert.deepEqual(
    lateArbTelemetry.map((d) => ({ round: d.round, eligible: d.eligible, delivered: d.delivered })),
    [
      { round: 3, eligible: true, delivered: true },
      { round: 4, eligible: true, delivered: true },
    ],
  );
});

test('Pi hook controller honors disabledRules for late-repair-behavior-change-arbitration', async (t) => {
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'src/policy.js': 'export function evaluateOption(opt = {}) { return { ok: true, scope: opt.scope ?? "all" }; }\n',
    'test/policy.test.js': 'export const ok = true;\n',
  });

  const { controller } = buildController(cwd, scratchDir, stateDir, {
    model: 'deepseek/deepseek-flash',
    maxReviewPasses: 2,
    disabledRules: ['late-repair-behavior-change-arbitration'],
    reviewRunner: async () => ({
      verdict: 'needs-fix',
      summary: 'Final round option check.',
      findings: [
        {
          severity: 'blocking',
          path: 'src/policy.js',
          line: 1,
          summary: 'Tighten evaluateOption() to reject omitted optional reason strings.',
          evidence: 'src/policy.js:1 evaluateOption allows omitted reason',
        },
      ],
    }),
  });

  await controller.onSessionStart({ session_id: 's36-disabled', model: 'deepseek/deepseek-flash' }, { cwd });

  for (let round = 1; round <= 2; round += 1) {
    await controller.onTurnStart({});
    await controller.onToolCall({ toolCallId: `e-${round}`, toolName: 'edit', input: { path: 'src/policy.js' } });
    write('src/policy.js', `export function evaluateOption(opt = {}) { return { ok: true, round: ${round} }; }\n`);
    await controller.onToolResult({
      toolCallId: `e-${round}`,
      toolName: 'edit',
      input: { path: 'src/policy.js' },
      content: [{ type: 'text', text: 'Edited src/policy.js' }],
      isError: false,
    });
    await controller.onToolCall({ toolCallId: `t-${round}`, toolName: 'bash', input: { command: 'node --test test/policy.test.js' } });
    await controller.onToolResult({
      toolCallId: `t-${round}`,
      toolName: 'bash',
      input: { command: 'node --test test/policy.test.js' },
      content: [{ type: 'text', text: 'ℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
      exitCode: 0,
      isError: false,
    });
    const fin = await controller.onFinishAttempt(
      round === 1 ? { reason: 'F0' } : { reason: 'Repair 1', fixed_findings: [1] },
      { cwd },
    );
    assert.equal(fin.accepted, false);
    assert.doesNotMatch(fin.reason, /LATE-REPAIR PRE-EDIT ARBITRATION/);
  }
});

test('partial-load-write-set-audit: detects cross-file rollback journal baseline overwrites when partial-load tracking lives in a sibling persister', () => {
  const splitRollbackPatch = [
    'diff --git a/packages/orm/src/uow/ChangeSetPersister.ts b/packages/orm/src/uow/ChangeSetPersister.ts',
    '--- a/packages/orm/src/uow/ChangeSetPersister.ts',
    '+++ b/packages/orm/src/uow/ChangeSetPersister.ts',
    '@@ -10,2 +10,5 @@',
    '+export function markHydrated(helper, field) {',
    '+  helper.__loadedProperties.add(field);',
    '+}',
    'diff --git a/packages/orm/src/uow/RollbackJournal.ts b/packages/orm/src/uow/RollbackJournal.ts',
    '--- a/packages/orm/src/uow/RollbackJournal.ts',
    '+++ b/packages/orm/src/uow/RollbackJournal.ts',
    '@@ -1,2 +1,9 @@',
    '+export class RollbackJournal {',
    '+  restoreRollback(entries) {',
    '+    for (const entry of entries) {',
    '+      entry.helper.__originalEntityData = entry.originalEntityData;',
    '+    }',
    '+  }',
    '+}',
  ].join('\n');

  const unverified = analyzePartialLoadWriteSet({ patchText: splitRollbackPatch });
  assert.equal(unverified.triggered, true);
  assert.deepEqual(unverified.flaggedFiles, ['packages/orm/src/uow/RollbackJournal.ts']);

  // Clears when a same-instance post-rollback write-set payload test is included.
  const verifiedPatch = [
    splitRollbackPatch,
    'diff --git a/tests/rollback-partial.test.ts b/tests/rollback-partial.test.ts',
    '--- a/tests/rollback-partial.test.ts',
    '+++ b/tests/rollback-partial.test.ts',
    '@@ -1,1 +1,16 @@',
    '+test("partial load after write does not leak into post-rollback flush payload", async () => {',
    '+  const item = await em.loadPartial(1, ["title"]);',
    '+  item.title = "draft";',
    '+  await em.flush();',
    '+  await em.populate(item, ["summary"]);',
    '+  await em.rollback();',
    '+  const first = await em.flush();',
    '+  expect(first[0].columns).not.toContain("summary");',
    '+  item.summary = "updated";',
    '+  const second = await em.flush();',
    '+  expect(second[0].columns).toContain("summary");',
    '+});',
  ].join('\n');

  const verified = analyzePartialLoadWriteSet({ patchText: verifiedPatch });
  assert.equal(verified.triggered, false);
  assert.equal(verified.testCoverage.satisfied, true);
});
