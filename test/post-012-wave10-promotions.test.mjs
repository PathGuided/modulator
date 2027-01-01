import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeExternalConsumerContract,
  createPiAdapter,
  createPiHookController,
  formatExternalConsumerContractAuditBlock,
  formatReviewFindingsForBuilder,
} from '../src/adapters/pi/index.mjs';
import { fileCheckRules } from '../src/adapters/stack-session.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { DEFAULT_BUDGETS } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeRepo(t, files = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p012-w10-')));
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

test('Wave 10 profile-scoped promotions: enables Study 33 across both profiles, scopes Study 32 to marathoner only, and keeps modules free of benchmark tokens', () => {
  const deepseek = { model: 'deepseek/deepseek-flash' };
  const ember = { model: 'openrouter-meta/meta/muse-ember-1.1' };

  // Study 33 (PR #1012): double advance on BOTH DeepSeek (+8/0, 0.42x cost/pass) and Ember (+5/0, 0.51x cost/pass)
  assert.equal(isGuardEnabled('required-vs-optional-review-arbitration', deepseek), true);
  assert.equal(isGuardEnabled('required-vs-optional-review-arbitration', ember), true);
  assert.equal(
    isGuardEnabled('required-vs-optional-review-arbitration', {
      ...deepseek,
      disabledRules: ['required-vs-optional-review-arbitration'],
    }),
    false,
  );

  // Study 32 (PR #1012): advanced on DeepSeek (+8/0, 0% control FP), held on Ember (ctrlFP=2/4) -> marathoner only
  assert.equal(isGuardEnabled('external-consumer-contract-audit', deepseek), true);
  assert.equal(isGuardEnabled('external-consumer-contract-audit', ember), false);

  const forbiddenRe =
    /\b(?:caddy|sqlalchemy|opentofu|mikroorm|svelte|jackson|conan|meson|django|mypy|xref_policy)\b/i;
  for (const rel of [
    'src/adapters/pi/external-consumer-contract-audit.mjs',
  ]) {
    const src = readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, forbiddenRe, `unexpected benchmark identifier in ${rel}`);
  }
});

test('Study 33 (required-vs-optional-review-arbitration): separates mandatory blocking findings from optional minor/advisory interpretations while preserving 1-based finding numbering', async (t) => {
  const mixedReview = {
    verdict: 'needs-fix',
    reviewer_session_id: 'rev-1',
    summary: 'Out-of-range reflog crash and optional hex existence suggestion.',
    findings: [
      {
        severity: 'blocking',
        path: 'src/rev.mjs',
        line: 12,
        summary: 'Out-of-range reflog throws uncaught error instead of returning exitCode 2.',
        correction: 'Pass { gentle: true } when parsing reflog selectors.',
      },
      {
        severity: 'minor',
        path: 'src/rev.mjs',
        line: 15,
        summary: 'Consider allowing syntactically valid 12-hex OIDs absent from store.',
        correction: 'Skip !store.has(oid) for 12-hex strings.',
      },
    ],
  };

  const separated = formatReviewFindingsForBuilder(mixedReview, {
    separateRequiredAndOptional: true,
    counterDerivation: true,
  });
  assert.match(separated, /REQUIRED BLOCKING FINDINGS \(#1\b/);
  assert.match(separated, /OPTIONAL NON-BLOCKING INTERPRETATIONS \(#2\b.*DO NOT BLOCK APPROVAL/);
  assert.match(separated, /1\. \[blocking\] \(src\/rev\.mjs:12\):/);
  assert.match(separated, /2\. \[minor\] \(src\/rev\.mjs:15\):/);
  assert.match(separated, /Before reversing any working pre-review public status\/exit code/);
  assert.match(separated, /check each finding against the spec/);

  // Verify live PiHookController delivers separated required/optional blocks during isolated review handoff:
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'package.json': JSON.stringify({ name: 'ws-test', type: 'module', scripts: { test: 'node --test' } }),
    'src/rev.mjs': 'export const check = () => 2;\n',
    'test/rev.test.mjs': 'import test from "node:test"; import assert from "node:assert"; import { check } from "../src/rev.mjs"; test("ok", () => assert.equal(check(), 2));\n',
  });
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    budgets: DEFAULT_BUDGETS,
    reviewRunner: async () => mixedReview,
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model: 'deepseek/deepseek-flash',
    sessionId: 'w10-review-sep',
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
    model: 'deepseek/deepseek-flash',
    fileRules: fileCheckRules(resolved.activeRules),
  });
  await controller.onSessionStart({}, { cwd });
  write('src/rev.mjs', 'export const check = () => 2; // edited\n');
  const tc = { toolName: 'bash', toolCallId: 't1', input: { command: 'node --test' } };
  await controller.onToolCall(tc);
  await controller.onToolResult({ ...tc, isError: false, exitCode: 0, content: [{ type: 'text', text: 'pass 1' }] });

  const fin = await controller.onFinishAttempt({ summary: 'done' }, { cwd });
  assert.equal(fin.accepted, false);
  assert.match(fin.reason, /REQUIRED BLOCKING FINDINGS \(#1/);
  assert.match(fin.reason, /OPTIONAL NON-BLOCKING INTERPRETATIONS \(#2/);
});

test('Study 32 (external-consumer-contract-audit): paired positive and negative fixtures for identical sibling explain envelopes, helper projections, and .d.ts vs runtime drift', () => {
  // Positive 1: Standalone `analyzeQuota` and `explainCompile` both return `CompileExplainPlan` even though `QuotaReport` is nested inside `.quotaReport`
  const identicalDts = {
    path: 'types/index.d.ts',
    isTest: false,
    added: [
      'export interface QuotaReport { passed: boolean; violations: string[]; }',
      'export interface CompileExplainPlan { code?: string; quotaReport?: QuotaReport; }',
      'export function analyzeQuota(src: string): CompileExplainPlan;',
      'export function explainCompile(src: string): CompileExplainPlan;',
    ].join('\n'),
  };
  const hitA = analyzeExternalConsumerContract({ prodFiles: [identicalDts], testFiles: [] });
  assert.equal(hitA.triggered, true);
  assert.ok(hitA.triggers.includes('identical_sibling_envelope_return'));
  assert.match(formatExternalConsumerContractAuditBlock(hitA), /Step-1 external-caller/);

  // Negative 1: `analyzeQuota` returns `QuotaReport` directly while `explainCompile` returns `CompileExplainPlan`
  const distinctDts = {
    path: 'types/index.d.ts',
    isTest: false,
    added: [
      'export interface QuotaReport { passed: boolean; violations: string[]; }',
      'export interface CompileExplainPlan { code?: string; quotaReport?: QuotaReport; }',
      'export function analyzeQuota(src: string): QuotaReport;',
      'export function explainCompile(src: string): CompileExplainPlan;',
    ].join('\n'),
  };
  assert.equal(analyzeExternalConsumerContract({ prodFiles: [distinctDts], testFiles: [] }).triggered, false);

  // Positive 2: Test helper projection `res.findingsReport ?? res` masking top-level shape
  const helperMaskedTest = {
    path: 'test/sheet.test.mjs',
    isTest: true,
    added: 'const readReport = (r) => r.findingsReport ?? r;\nassert.equal(readReport(auditSheet(rows)).passed, true);\n',
  };
  const hitB = analyzeExternalConsumerContract({ prodFiles: [], testFiles: [helperMaskedTest] });
  assert.equal(hitB.triggered, true);
  assert.ok(hitB.triggers.includes('helper_projection_masks_top_level_shape'));

  // Positive 3: `.d.ts` declares `evaluateRisk(...): RiskLedger` with `{ allowed, advisories, totalWeight }`
  // while runtime `evaluateRisk` returns `{ allowed, warnings, score }`
  const dtsProd = {
    path: 'types/index.d.ts',
    isTest: false,
    added: [
      'export interface RiskLedger { allowed: boolean; advisories: string[]; totalWeight: number; }',
      'export function evaluateRisk(cfg: object): RiskLedger;',
    ].join('\n'),
  };
  const driftedJsProd = {
    path: 'src/index.mjs',
    isTest: false,
    added: 'export function evaluateRisk(cfg) {\n  return { allowed: true, warnings: [], score: 0 };\n}\n',
  };
  const partialTest = {
    path: 'test/risk.test.mjs',
    isTest: true,
    added: 'assert.equal(evaluateRisk({}).allowed, true);\n',
  };
  const hitC = analyzeExternalConsumerContract({
    prodFiles: [dtsProd, driftedJsProd],
    testFiles: [partialTest],
  });
  assert.equal(hitC.triggered, true);
  assert.ok(hitC.triggers.includes('dts_vs_runtime_return_field_mismatch'));

  // Negative 3: Runtime `evaluateRisk` returns exact declared fields `{ allowed, advisories, totalWeight }`
  const alignedJsProd = {
    path: 'src/index.mjs',
    isTest: false,
    added: 'export function evaluateRisk(cfg) {\n  return { allowed: true, advisories: [], totalWeight: 0 };\n}\n',
  };
  assert.equal(
    analyzeExternalConsumerContract({ prodFiles: [dtsProd, alignedJsProd], testFiles: [partialTest] }).triggered,
    false,
  );
});
