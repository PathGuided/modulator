import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  analyzeAbResults,
  buildArmPiInvocation,
  buildRepairPrompt,
  buildReviewPrompt,
  buildRunSchedule,
  buildSummaryData,
  buildYokedSchedule,
  captureCandidatePatch,
  classifyExitReason,
  collectResults,
  computeArmRuleInventory,
  computeStageBudget,
  createSeededRng,
  credentialsToHoldBack,
  inheritedModulatorVariables,
  DEFAULT_PARITY_TOOLS,
  detectInfraError,
  evaluateFailClosedBlindGrade,
  exportBlindBundle,
  extractReviewFindingsForRepair,
  gradeRun,
  hasActionableProductionFinding,
  importBlindGrades,
  loadVerifiedCandidatePack,
  mergePhaseMetrics,
  normalizeArmName,
  normalizeCandidateDigest,
  normalizeToolsOption,
  parseAbArgs,
  preflightV2Runs,
  readCheckReport,
  renderAbAnalysisReport,
  resolveYokedTurnSchedule,
  sanitizeCandidatePatchForBlind,
  stageCandidatePack,
  stageUpfrontAgentsMd,
  summarizeResults,
  UPFRONT_GUIDANCE_MARKER,
  validateRunOptions,
} from '../scripts/ab.mjs';
import {
  computeCacheHitShare,
  INJECTED_BYTES_DEFINITION,
  metricsFromEvents,
  metricsFromJsonl,
  splitActedAndArtifacts,
} from '../src/run-metrics.mjs';
import { computePackDigest, SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { createTrustStore } from '../src/packs/index.mjs';

const AB_SCRIPT = fileURLToPath(new URL('../scripts/ab.mjs', import.meta.url));

test('run-metrics: parses JSONL turns, tool calls, usage/cost, modulator acted/shadow, and build/review completions', () => {
  const lines = [
    'not valid json diagnostic line',
    JSON.stringify({
      type: 'message_end',
      message: { role: 'custom', customType: 'modulator-env-facts', content: '[env-fact-sheet]' },
    }),
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'assistant',
        content: [{ type: 'toolCall', name: 'bash', arguments: { command: 'cat > a.mjs <<EOF\nEOF' } }],
        usage: { input: 1000, output: 120, cacheRead: 400, cacheWrite: 50, cost: { total: 0.0012345 } },
      },
    }),
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolName: 'bash',
        isError: false,
        content: [{ type: 'text', text: 'ok' }],
        details: {
          modulator: [
            { ruleId: 'stop_shell_patching', primitive: 'shell_patch_guard', action: 'nudge' },
            { ruleId: 'fix_edit_anchor', primitive: 'edit_ergonomics', action: 'would_have_fired' },
          ],
        },
      },
    }),
    JSON.stringify({ type: 'turn_end' }),
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'assistant',
        content: [
          { type: 'toolCall', name: 'edit', arguments: {} },
          { type: 'toolCall', name: 'read', arguments: {} },
        ],
        stopReason: 'toolUse',
        usage: { input: 500, output: 80, cacheRead: 200, cost: { total: 0.002 } },
      },
    }),
    // Blocked tool_call (short-circuited without details.modulator)
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolName: 'edit',
        isError: true,
        content: [{ type: 'text', text: '[junior-protocol pre-edit matrix] Submit a matrix first.' }],
        details: {},
      },
    }),
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolName: 'bash',
        isError: true,
        content: [{ type: 'text', text: '[safety] Refused broad recursive traversal of "..".' }],
        details: {},
      },
    }),
    JSON.stringify({ type: 'turn_end' }),
    JSON.stringify({
      type: 'entry_appended',
      entry: { type: 'custom_message', customType: 'modulator-settle', content: '[modulator] finalize' },
    }),
    // Refused completion does NOT set buildCompleted
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolName: 'modulator_complete_build',
        isError: true,
        content: [{ type: 'text', text: 'refused' }],
        details: { ok: false, modulator: [{ ruleId: 'structured_junior_protocol', action: 'refuse_completion' }] },
      },
    }),
    // Accepted build completion
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolName: 'modulator_complete_build',
        isError: false,
        content: [{ type: 'text', text: 'Build completion accepted.' }],
        details: { ok: true, modulator: [] },
      },
    }),
    JSON.stringify({ type: 'turn_end' }),
  ];

  const m = metricsFromJsonl(lines.join('\n'));
  assert.equal(m.turns, 3);
  assert.equal(m.singleCallTurns, 1);
  assert.equal(m.toolCalls, 3);
  assert.equal(m.errors, 0);
  assert.equal(m.inputTokens, 1500);
  assert.equal(m.outputTokens, 200);
  assert.equal(m.cacheReadTokens, 600);
  assert.equal(m.cacheWriteTokens, 50);
  assert.equal(m.costUsd, 0.003235);
  assert.equal(m.buildCompleted, true);
  assert.equal(m.reviewVerdict, null);
  assert.deepEqual(m.acted, {
    env_fact_sheet: 1,
    stop_shell_patching: 1,
    structured_junior_protocol: 2,
    broad_traversal_guard: 1,
    before_settle_contract: 1,
  });
  assert.deepEqual(m.wouldHaveFired, { fix_edit_anchor: 1 });
});

test('run-metrics: captures reviewVerdict only from accepted modulator_complete_review', () => {
  const m = metricsFromEvents([
    {
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolName: 'modulator_complete_review',
        isError: true,
        content: [{ type: 'text', text: 'refused' }],
        details: {
          ok: false,
          verdict: 'pass',
          modulator: [{ ruleId: 'escalate_demoted_finding', action: 'refuse_completion' }],
        },
      },
    },
    {
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolName: 'modulator_complete_review',
        isError: false,
        content: [{ type: 'text', text: 'Review completion accepted (verdict: needs-fix, findings: 2).' }],
        details: {
          ok: true,
          verdict: 'needs-fix',
          findings: [{ id: 'F1' }, { id: 'F2' }],
          modulator: [],
        },
      },
    },
  ]);

  assert.equal(m.buildCompleted, false);
  assert.equal(m.reviewVerdict, 'needs-fix');
  assert.equal(m.reviewFindingsCount, 2);
  assert.equal(m.acted.escalate_demoted_finding, 1);
});

test('ab.mjs: CLI arg parsing and option validation', () => {
  const parsed = parseAbArgs([
    'run',
    '--tasks', 'tasks.json',
    '--model', 'deepseek/deepseek-flash',
    '--profile', 'https://example.com/p.json',
    '--sha256', 'deadbeef',
    '--arms', 'vanilla,shadow,modulated',
    '--repeats', '3',
    '--thinking', 'high',
    '--timeout-min', '15',
    '--keep',
  ]);
  assert.deepEqual(parsed.positionals, ['run']);
  const opts = validateRunOptions(parsed.values);
  assert.deepEqual(opts.arms, ['vanilla', 'shadow', 'profiled']);
  assert.equal(opts.profile, 'https://example.com/p.json');
  assert.equal(opts.sha256, 'deadbeef');
  assert.equal(opts.repeats, 3);
  assert.equal(opts.thinking, 'high');
  assert.equal(opts.timeoutMs, 15 * 60_000);
  assert.equal(opts.keep, true);

  assert.equal(validateRunOptions({ tasks: 't.json', model: 'm' }).timeoutMs, 0, 'a run has no time limit unless one is set');

  assert.throws(() => validateRunOptions({ model: 'deepseek/deepseek-flash' }), /Missing required flags/);
  assert.throws(() => validateRunOptions({ tasks: 't.json', model: 'm', arms: 'bogus' }), /Unknown arm/);
  assert.throws(() => validateRunOptions({ tasks: 't.json', model: 'm', repeats: '0' }), /Invalid --repeats/);
});

test('ab.mjs: buildArmPiInvocation generates exact flags & env for vanilla, profiled, and shadow across build & review', () => {
  const vanilla = buildArmPiInvocation({
    arm: 'vanilla',
    model: 'deepseek/deepseek-flash',
    role: 'build',
    specPath: 'spec.md',
    prompt: 'Implement feature',
  });
  assert.deepEqual(vanilla.args, [
    '--mode', 'json', '--no-session', '--no-extensions',
    '--tools', DEFAULT_PARITY_TOOLS,
    '--no-skills',
    '--model', 'deepseek/deepseek-flash',
    'Implement feature',
  ]);
  assert.ok(!vanilla.args.includes('-e'));
  assert.ok(!vanilla.args.includes('--skill'));
  assert.ok(!vanilla.args.includes('--modulator-profile'));
  assert.deepEqual(vanilla.env, {});

  // Explicit tools override and explicit opt-out
  const customTools = buildArmPiInvocation({
    arm: 'vanilla',
    model: 'deepseek/deepseek-flash',
    tools: 'read,bash,edit,write,grep,find,ls',
    prompt: 'Implement feature',
  });
  assert.equal(customTools.args[customTools.args.indexOf('--tools') + 1], 'read,bash,edit,write,grep,find,ls');

  const noParityTools = buildArmPiInvocation({
    arm: 'vanilla',
    model: 'deepseek/deepseek-flash',
    tools: 'default',
    prompt: 'Implement feature',
  });
  assert.ok(!noParityTools.args.includes('--tools'));

  const profiledBuild = buildArmPiInvocation({
    arm: 'profiled',
    model: 'deepseek/deepseek-flash',
    profile: 'deepseek-official-v2',
    sha256: 'abc123',
    thinking: 'max',
    role: 'build',
    specPath: '/abs/spec.md',
    prompt: 'Implement feature',
    extensionPath: '/ext/modulator.ts',
    skillsPath: '/pkg/skills',
  });
  assert.deepEqual(profiledBuild.args, [
    '--mode', 'json', '--no-session', '--no-extensions',
    '--tools', DEFAULT_PARITY_TOOLS,
    '-e', '/ext/modulator.ts',
    '--no-skills',
    '--skill', '/pkg/skills',
    '--modulator-profile', 'deepseek-official-v2',
    '--modulator-sha256', 'abc123',
    '--modulator-role', 'build',
    '--modulator-spec', '/abs/spec.md',
    '--model', 'deepseek/deepseek-flash',
    '--thinking', 'max',
    'Implement feature',
  ]);
  assert.equal(profiledBuild.env.PI_MODULATOR_PRESERVE_TOOLS, '1');

  const shadowReview = buildArmPiInvocation({
    arm: 'shadow',
    model: 'deepseek/deepseek-flash',
    profile: 'deepseek-official-v2',
    role: 'review',
    specPath: '/abs/spec.md',
    prompt: 'Review changes',
    extensionPath: '/ext/modulator.ts',
    skillsPath: '/pkg/skills',
  });
  assert.equal(shadowReview.args[shadowReview.args.indexOf('--tools') + 1], DEFAULT_PARITY_TOOLS);
  assert.ok(shadowReview.args.includes('--no-skills'));
  assert.ok(shadowReview.args.includes('--skill'));
  assert.equal(shadowReview.args[shadowReview.args.indexOf('--skill') + 1], '/pkg/skills');
  assert.ok(shadowReview.args.includes('--modulator-role'));
  assert.equal(shadowReview.args[shadowReview.args.indexOf('--modulator-role') + 1], 'review');
  assert.equal(shadowReview.args[shadowReview.args.indexOf('--modulator-mode') + 1], 'silent');
});

test('ab.mjs: gradeRun passes AB_RUN_DIR & AB_CHECK_REPORT, ingests check-report.json, and handles review verdicts', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pi-mod-ab-grade-'));
  try {
    const runDir = join(tmp, 'run-1');
    mkdirSync(runDir, { recursive: true });
    const resultFile = join(runDir, 'result.json');
    const checkReportFile = join(runDir, 'check-report.json');
    writeFileSync(resultFile, JSON.stringify({ reviewVerdict: 'needs-fix' }));

    // Build check writes check-report.json using AB_CHECK_REPORT and sees AB_RUN_DIR
    const buildOk = gradeRun({
      task: {
        name: 'b1',
        role: 'build',
        check: `node -e "
          const fs = require('fs');
          if (!process.env.AB_TASK_DIR || !process.env.AB_RESULT_FILE || !process.env.AB_RUN_DIR || !process.env.AB_CHECK_REPORT) process.exit(2);
          fs.writeFileSync(process.env.AB_CHECK_REPORT, JSON.stringify({
            passed: 2,
            total: 2,
            checks: [
              { id: 'c1', req: 'REQ-1', ok: true, detail: 'migration ok' },
              { id: 'c2', req: 'REQ-2', ok: true, detail: 'idempotency ok' }
            ]
          }));
        "`,
      },
      workDir: tmp,
      tasksDir: tmp,
      runDir,
      resultFile,
      checkReportFile,
      metrics: {},
    });
    assert.equal(buildOk.pass, true);
    assert.equal(buildOk.gradedBy, 'check');
    assert.deepEqual(buildOk.checkReport, {
      passed: 2,
      total: 2,
      checks: [
        { id: 'c1', req: 'REQ-1', ok: true, detail: 'migration ok' },
        { id: 'c2', req: 'REQ-2', ok: true, detail: 'idempotency ok' },
      ],
    });
    assert.deepEqual(readCheckReport(checkReportFile), buildOk.checkReport);

    // Review expected_verdict match & mismatch
    const revMatch = gradeRun({
      task: { name: 'r1', role: 'review', expected_verdict: 'needs-fix' },
      workDir: tmp,
      tasksDir: tmp,
      runDir,
      resultFile,
      metrics: { reviewVerdict: 'needs-fix' },
    });
    assert.equal(revMatch.pass, true);
    assert.equal(revMatch.gradedBy, 'expected_verdict');

    const revMismatch = gradeRun({
      task: { name: 'r2', role: 'review', expected_verdict: 'pass' },
      workDir: tmp,
      tasksDir: tmp,
      runDir,
      resultFile,
      metrics: { reviewVerdict: 'needs-fix' },
    });
    assert.equal(revMismatch.pass, false);

    // Review custom check script reading AB_RESULT_FILE
    const revCheck = gradeRun({
      task: {
        name: 'r3',
        role: 'review',
        check: 'node -e "const r = JSON.parse(require(\'fs\').readFileSync(process.env.AB_RESULT_FILE, \'utf8\')); process.exit(r.reviewVerdict === \'needs-fix\' ? 0 : 1)"',
      },
      workDir: tmp,
      tasksDir: tmp,
      runDir,
      resultFile,
      metrics: { reviewVerdict: 'needs-fix' },
    });
    assert.equal(revCheck.pass, true);
    assert.equal(revCheck.gradedBy, 'check');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('ab.mjs: captureCandidatePatch captures tracked + untracked source files while excluding node_modules & sqlite', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pi-mod-ab-patch-'));
  try {
    const repo = join(tmp, 'repo');
    mkdirSync(join(repo, 'src'), { recursive: true });
    writeFileSync(join(repo, 'src/existing.mjs'), 'export const v = 1;\n');
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo });

    // Modify tracked file, add new untracked source file, and create excluded node_modules + sqlite files
    writeFileSync(join(repo, 'src/existing.mjs'), 'export const v = 2;\n');
    writeFileSync(join(repo, 'src/new-feature.mjs'), 'export function hello() { return "world"; }\n');
    mkdirSync(join(repo, 'node_modules/pkg'), { recursive: true });
    writeFileSync(join(repo, 'node_modules/pkg/index.js'), 'module.exports = 1;\n');
    writeFileSync(join(repo, 'scratch.sqlite'), 'binary-ish\n');

    const patchFile = join(tmp, 'candidate.patch');
    const patch = captureCandidatePatch(repo, patchFile);
    assert.equal(readFileSync(patchFile, 'utf8'), patch);
    assert.ok(patch.includes('src/existing.mjs'));
    assert.ok(patch.includes('+export const v = 2;'));
    assert.ok(patch.includes('src/new-feature.mjs'));
    assert.ok(patch.includes('+export function hello()'));
    assert.ok(!patch.includes('node_modules'));
    assert.ok(!patch.includes('scratch.sqlite'));

    // Ensure intent-to-add was cleanly reset
    const status = execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' });
    assert.ok(status.includes('?? src/new-feature.mjs'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('ab.mjs: end-to-end run captures candidate.patch before deleting work/ and persists check-report into result.json', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pi-mod-ab-e2e-'));
  try {
    const repo = join(tmp, 'starter');
    mkdirSync(join(repo, 'src'), { recursive: true });
    writeFileSync(join(repo, 'src/index.mjs'), 'export const ok = false;\n');
    writeFileSync(join(repo, 'spec.md'), '# Demo Spec\n\n### REQ-1: Set ok true\n');

    // Fake pi executable that verifies flags, edits repo, creates untracked file, and emits JSONL
    const fakePi = join(tmp, 'fake-pi.mjs');
    writeFileSync(
      fakePi,
      `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const isProfiled = args.includes('--modulator-profile');
if (!args.includes('--no-skills')) {
  console.error('missing --no-skills');
  process.exit(9);
}
if (isProfiled && !args.includes('--skill')) {
  console.error('missing --skill on profiled arm');
  process.exit(10);
}
writeFileSync('src/index.mjs', 'export const ok = ' + (isProfiled ? 'true' : 'false') + ';\\n');
if (isProfiled) {
  writeFileSync('src/added.mjs', 'export const extra = 42;\\n');
}
console.log(JSON.stringify({
  type: 'message_end',
  message: {
    role: 'assistant',
    content: [{ type: 'toolCall', name: 'edit', arguments: { path: 'src/index.mjs' } }],
    usage: { input: 100, output: 20, cost: { total: 0.001 } }
  }
}));
console.log(JSON.stringify({ type: 'turn_end' }));
`,
    );
    chmodSync(fakePi, 0o755);

    const checkScript = join(tmp, 'check.mjs');
    writeFileSync(
      checkScript,
      `import { readFileSync, writeFileSync } from 'node:fs';
const src = readFileSync('src/index.mjs', 'utf8');
const c1 = src.includes('ok = true');
const checks = [
  { id: 'c1', req: 'REQ-1', ok: c1, detail: c1 ? 'ok=true' : 'expected ok=true' },
  { id: 'c2', req: 'REQ-2', ok: true, detail: 'baseline intact' }
];
const passed = checks.filter(c => c.ok).length;
writeFileSync(process.env.AB_CHECK_REPORT, JSON.stringify({ passed, total: checks.length, checks }, null, 2));
console.log('checks: ' + passed + '/' + checks.length);
process.exit(passed === checks.length ? 0 : 1);
`,
    );

    const tasksFile = join(tmp, 'tasks.json');
    writeFileSync(
      tasksFile,
      JSON.stringify({
        tasks: [
          {
            name: 'mini-task',
            role: 'build',
            repo: './starter',
            spec: 'spec.md',
            prompt: 'Fix src/index.mjs',
            check: 'node "$AB_TASK_DIR/check.mjs"',
          },
        ],
      }),
    );

    const outDir = join(tmp, 'out');
    const stdout = execFileSync(
      'node',
      [AB_SCRIPT, 'run', '--tasks', tasksFile, '--model', 'deepseek/deepseek-flash', '--pi', fakePi, '--out', outDir],
      { encoding: 'utf8' },
    );
    assert.ok(stdout.includes('2/2'));
    assert.ok(stdout.includes('1/2'));

    // work/ deleted because --keep was false, yet candidate.patch & check-report.json preserved
    const profiledDir = join(outDir, 'mini-task', 'profiled-1');
    const vanillaDir = join(outDir, 'mini-task', 'vanilla-1');
    assert.equal(existsSync(join(profiledDir, 'work')), false);
    assert.equal(existsSync(join(vanillaDir, 'work')), false);

    const patch = readFileSync(join(profiledDir, 'candidate.patch'), 'utf8');
    assert.ok(patch.includes('+export const ok = true;'));
    assert.ok(patch.includes('src/added.mjs'));

    const profiledRes = JSON.parse(readFileSync(join(profiledDir, 'result.json'), 'utf8'));
    assert.equal(profiledRes.pass, true);
    assert.equal(profiledRes.checksPassed, 2);
    assert.equal(profiledRes.checksTotal, 2);
    assert.equal(profiledRes.checks.length, 2);

    const vanillaRes = JSON.parse(readFileSync(join(vanillaDir, 'result.json'), 'utf8'));
    assert.equal(vanillaRes.pass, false);
    assert.equal(vanillaRes.checksPassed, 1);
    assert.equal(vanillaRes.checksTotal, 2);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('ab.mjs: collectResults, summarizeResults, and CLI --help / summary commands', () => {
  const helpOut = execFileSync('node', [AB_SCRIPT, '--help'], { encoding: 'utf8' });
  assert.ok(helpOut.includes('node scripts/ab.mjs run'));
  assert.ok(helpOut.includes('node scripts/ab.mjs visualize'));
  assert.ok(helpOut.includes('node scripts/ab.mjs bundle'));
  assert.ok(helpOut.includes('--profile'));

  const outDir = mkdtempSync(join(tmpdir(), 'pi-mod-ab-sum-'));
  try {
    const fixtures = [
      ['task-a/vanilla-1', { task: 'task-a', arm: 'vanilla', pass: false, checksPassed: 7, checksTotal: 12, wallMs: 20_000, turns: 10, singleCallTurns: 8, costUsd: 0.05, acted: {}, wouldHaveFired: {} }],
      ['task-a/shadow-1', { task: 'task-a', arm: 'shadow', pass: false, checksPassed: 8, checksTotal: 12, wallMs: 22_000, turns: 10, singleCallTurns: 7, costUsd: 0.05, acted: {}, wouldHaveFired: { fix_edit_anchor: 2 } }],
      ['task-a/profiled-1', { task: 'task-a', arm: 'profiled', pass: true, checksPassed: 12, checksTotal: 12, wallMs: 12_000, turns: 6, singleCallTurns: 1, costUsd: 0.03, acted: { fix_edit_anchor: 2, env_fact_sheet: 1 }, wouldHaveFired: {} }],
      ['task-b/profiled-1', { task: 'task-b', arm: 'profiled', pass: true, checksPassed: 12, checksTotal: 12, wallMs: 16_000, turns: 8, singleCallTurns: 2, costUsd: 0.04, acted: { env_fact_sheet: 1 }, wouldHaveFired: {} }],
    ];
    for (const [sub, data] of fixtures) {
      const dir = join(outDir, sub);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'result.json'), JSON.stringify(data));
    }

    const collected = collectResults(outDir);
    assert.equal(collected.length, 4);
    const rows = summarizeResults(collected);
    assert.deepEqual(rows.map(r => r.arm), ['vanilla', 'shadow', 'profiled']);
    assert.equal(rows[0].passed, '0/1');
    assert.equal(rows[0].checks, '7/12');
    assert.equal(rows[1]['would have fired'], 'fix_edit_anchor×2');
    assert.equal(rows[2].passed, '2/2');
    assert.equal(rows[2].checks, '24/24');
    assert.equal(rows[2]['median turns'], 7);
    assert.equal(rows[2].acted, 'env_fact_sheet×2 fix_edit_anchor×2');

    const cliSummary = execFileSync('node', [AB_SCRIPT, 'summary', outDir], { encoding: 'utf8' });
    assert.ok(cliSummary.includes('4 runs in'));
    assert.ok(cliSummary.includes('profiled'));
    assert.ok(cliSummary.includes('2/2'));
    assert.ok(cliSummary.includes('24/24'));
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('ab.mjs: --review-repair option, mergePhaseMetrics, and extractReviewFindingsForRepair', () => {
  const { values } = parseAbArgs([
    'run',
    '--tasks', 'tasks.json',
    '--model', 'deepseek/deepseek-flash',
    '--review-repair',
  ]);
  const opts = validateRunOptions(values);
  assert.equal(opts.reviewRepair, true);

  const merged = mergePhaseMetrics([
    { injectedBytes: 10, wallMs: 1000, turns: 10, singleCallTurns: 5, toolCalls: 20, errors: 1, inputTokens: 100, outputTokens: 200, cacheReadTokens: 300, cacheWriteTokens: 0, costUsd: 0.05, acted: { env_fact_sheet: 1, fix_edit_anchor: 2 }, wouldHaveFired: {}, buildCompleted: true },
    { startInjectedBytes: 7, midSessionInjectedBytes: 1, wallMs: 400, turns: 4, singleCallTurns: 1, toolCalls: 8, errors: 0, inputTokens: 40, outputTokens: 80, cacheReadTokens: 100, cacheWriteTokens: 0, costUsd: 0.015, acted: { env_fact_sheet: 1, verify_review_with_live_probe: 1 }, wouldHaveFired: {}, reviewVerdict: 'needs-fix', reviewFindingsCount: 1 },
    { wallMs: 600, turns: 5, singleCallTurns: 2, toolCalls: 9, errors: 0, inputTokens: 50, outputTokens: 90, cacheReadTokens: 120, cacheWriteTokens: 0, costUsd: 0.02, acted: { env_fact_sheet: 1 }, wouldHaveFired: {}, buildCompleted: true },
  ]);
  assert.equal(merged.wallMs, 2000);
  assert.equal(merged.injectedBytes, 18);
  assert.equal(merged.turns, 19);
  assert.equal(merged.costUsd, 0.085);
  assert.equal(merged.acted.env_fact_sheet, 3);
  assert.equal(merged.acted.verify_review_with_live_probe, 1);
  assert.equal(merged.reviewVerdict, 'needs-fix');
  assert.equal(merged.reviewFindingsCount, 1);
  assert.equal(merged.buildCompleted, true);

  const reviewJsonl = [
    JSON.stringify({ type: 'tool_execution_end', toolName: 'modulator_complete_review', isError: true, result: { details: { verdict: 'pass' } } }),
    JSON.stringify({ type: 'tool_execution_end', toolName: 'modulator_complete_review', isError: false, result: { details: { verdict: 'needs-fix', summary: 'Missed seam', findings: [{ file: 'src/a.rs', severity: 'high' }] } } }),
  ].join('\n');
  const extracted = extractReviewFindingsForRepair(reviewJsonl);
  assert.equal(extracted.verdict, 'needs-fix');
  assert.equal(extracted.findings.length, 1);
  assert.equal(extracted.findings[0].file, 'src/a.rs');
});

test('ab.mjs: detectInfraError flags transport errors and summarizeResults excludes them from pass denominator', () => {
  const m = metricsFromJsonl(JSON.stringify({
    type: 'message_end',
    message: { role: 'assistant', stopReason: 'error', errorMessage: 'terminated: read ECONNRESET', content: [] },
  }));
  assert.equal(m.lastStopReason, 'error');
  assert.equal(m.lastErrorMessage, 'terminated: read ECONNRESET');
  assert.equal(detectInfraError(m, { code: 0, signal: null }).infraError, true);
  assert.equal(detectInfraError({ lastStopReason: 'stop', lastErrorMessage: null }, { code: 0, signal: null }).infraError, false);
  assert.equal(detectInfraError({ lastStopReason: 'stop', lastErrorMessage: null }, { code: null, signal: 'SIGTERM' }).infraError, true);

  const rows = summarizeResults([
    { arm: 'vanilla', pass: true, turns: 10, singleCallTurns: 2, wallMs: 5000, costUsd: 0.1, checksPassed: 10, checksTotal: 10 },
    { arm: 'vanilla', pass: false, infraError: true, turns: 2, singleCallTurns: 0, wallMs: 1000, costUsd: 0.01, checksPassed: 0, checksTotal: 10 },
  ]);
  assert.equal(rows[0].runs, 1);
  assert.equal(rows[0].passed, '1/1 (+1 infra)');
  assert.equal(rows[0].checks, '10/10');
});

test('ab.mjs: tool parity normalization, CLI --tools/--interleave/--seed/--review-repair-arms parsing', () => {
  assert.equal(normalizeToolsOption(undefined), '+grep,+find,+ls');
  assert.equal(normalizeToolsOption('default'), null);
  assert.equal(normalizeToolsOption('none'), null);
  assert.equal(normalizeToolsOption('off'), null);
  assert.equal(normalizeToolsOption(null), null);
  assert.equal(normalizeToolsOption(['+grep', '+find']), '+grep,+find');

  const { values } = parseAbArgs([
    'run',
    '--tasks', 'tasks.json',
    '--model', 'deepseek/deepseek-flash',
    '--arms', 'vanilla,shadow,profiled',
    '--tools', '+grep,+find,+ls',
    '--interleave',
    '--seed', 'pilot-2026',
    '--review-repair',
    '--review-repair-arms', 'vanilla,profiled',
  ]);
  const opts = validateRunOptions(values);
  assert.equal(opts.tools, '+grep,+find,+ls');
  assert.equal(opts.interleave, true);
  assert.equal(opts.seed, 'pilot-2026');
  assert.equal(opts.reviewRepair, true);
  assert.deepEqual(opts.reviewRepairArms, ['vanilla', 'profiled']);

  // Default reviewRepairArms matches all enabled arms for stage parity
  const defaultParity = validateRunOptions(parseAbArgs([
    'run', '--tasks', 't.json', '--model', 'm', '--arms', 'vanilla,profiled', '--review-repair',
  ]).values);
  assert.deepEqual(defaultParity.reviewRepairArms, ['vanilla', 'profiled']);
  assert.equal(defaultParity.tools, DEFAULT_PARITY_TOOLS);
  assert.equal(defaultParity.interleave, false);
  assert.equal(defaultParity.seed, null);
  const required = { tasks: 't.json', model: 'm' };
  assert.throws(() => validateRunOptions({ ...required, arms: 'modulated,profiled' }), /Duplicate/);
  assert.throws(() => validateRunOptions({ ...required, 'review-repair-arms': 'vanilla' }), /requires/);
  assert.throws(() => validateRunOptions({
    ...required, 'review-repair': true, 'review-repair-arms': 'shadow',
  }), /not enabled/);

  assert.throws(
    () => validateRunOptions({ tasks: 't.json', model: 'm', 'review-repair-arms': 'bogus' }),
    /Unknown arm/,
  );
});

test('ab.mjs: buildRunSchedule supports default order, counterbalanced interleaving, and deterministic seeded randomization', () => {
  const tasks = [{ name: 't1' }, { name: 't2' }, { name: 't3' }];
  const arms = ['vanilla', 'profiled'];

  // 1. Default (backward-compatible) fixed order
  const fixed = buildRunSchedule({ tasks, arms, repeats: 2, interleave: false, seed: null });
  assert.deepEqual(
    fixed.map(e => `${e.repeat}:${e.task.name}:${e.arm}`),
    [
      '1:t1:vanilla', '1:t1:profiled',
      '1:t2:vanilla', '1:t2:profiled',
      '1:t3:vanilla', '1:t3:profiled',
      '2:t1:vanilla', '2:t1:profiled',
      '2:t2:vanilla', '2:t2:profiled',
      '2:t3:vanilla', '2:t3:profiled',
    ],
  );

  // 2. Counterbalanced interleaving (no seed): balanced first-arm counts and rotated task order across repeats
  const interleaved = buildRunSchedule({ tasks, arms, repeats: 2, interleave: true, seed: null });
  assert.equal(interleaved.length, 12);
  // First task of repeat 1 is t1; first task of repeat 2 is t2
  assert.equal(interleaved[0].task.name, 't1');
  assert.equal(interleaved[6].task.name, 't2');
  // Every adjacent pair shares the same (task, repeat)
  const firstArmCounts = { vanilla: 0, profiled: 0 };
  for (let i = 0; i < interleaved.length; i += 2) {
    assert.equal(interleaved[i].pairId, interleaved[i + 1].pairId);
    assert.notEqual(interleaved[i].arm, interleaved[i + 1].arm);
    firstArmCounts[interleaved[i].arm] += 1;
  }
  assert.equal(firstArmCounts.vanilla, 3);
  assert.equal(firstArmCounts.profiled, 3);

  const pairs = buildRunSchedule({ tasks: tasks.slice(0, 2), arms, repeats: 2, interleave: true });
  const firsts = pairs.filter((_, index) => index % 2 === 0);
  assert.deepEqual(firsts.filter(e => e.task.name === 't1').map(e => e.arm), ['vanilla', 'profiled']);
  assert.deepEqual(firsts.filter(e => e.task.name === 't2').map(e => e.arm), ['profiled', 'vanilla']);

  // 3. Deterministic seeded paired randomization
  const seededA1 = buildRunSchedule({ tasks, arms, repeats: 4, interleave: true, seed: 'step5-seed-1' });
  const seededA2 = buildRunSchedule({ tasks, arms, repeats: 4, interleave: true, seed: 'step5-seed-1' });
  const seededB = buildRunSchedule({ tasks, arms, repeats: 4, interleave: true, seed: 'step5-seed-2' });
  assert.deepEqual(
    seededA1.map(e => `${e.sequenceIndex}:${e.repeat}:${e.task.name}:${e.arm}`),
    seededA2.map(e => `${e.sequenceIndex}:${e.repeat}:${e.task.name}:${e.arm}`),
  );
  assert.notDeepEqual(
    seededA1.map(e => `${e.repeat}:${e.task.name}:${e.arm}`),
    seededB.map(e => `${e.repeat}:${e.task.name}:${e.arm}`),
  );
  // Seeded RNG itself is repeatable
  const r1 = createSeededRng('abc');
  const r2 = createSeededRng('abc');
  assert.deepEqual([r1(), r1(), r1()], [r2(), r2(), r2()]);
});

test('ab.mjs: computeStageBudget, classifyExitReason, and detectInfraError handle combined budgets and timeouts cleanly', () => {
  // Unlimited when totalBudgetMs === 0
  assert.deepEqual(computeStageBudget({ totalBudgetMs: 0, elapsedMs: 99_000 }), {
    allowed: true,
    timeoutMs: 0,
    remainingMs: Infinity,
    exhausted: false,
  });

  // Remaining budget decrements cleanly across stages
  assert.deepEqual(computeStageBudget({ totalBudgetMs: 60_000, elapsedMs: 25_000 }), {
    allowed: true,
    timeoutMs: 35_000,
    remainingMs: 35_000,
    exhausted: false,
  });

  // Stage cap respected when smaller than remaining budget
  assert.deepEqual(computeStageBudget({ totalBudgetMs: 60_000, elapsedMs: 10_000, stageCapMs: 15_000 }), {
    allowed: true,
    timeoutMs: 15_000,
    remainingMs: 50_000,
    exhausted: false,
  });

  // Exhausted budget refuses launching next stage (never silently passes 0 = unlimited!)
  assert.deepEqual(computeStageBudget({ totalBudgetMs: 60_000, elapsedMs: 60_500 }), {
    allowed: false,
    timeoutMs: 0,
    remainingMs: 0,
    exhausted: true,
  });

  assert.equal(classifyExitReason({ code: null, signal: 'SIGTERM', timedOut: true }), 'timeout');
  assert.equal(classifyExitReason({ code: 143, signal: null, timedOut: false }), 'signal_terminated');
  assert.equal(classifyExitReason({ code: 1, signal: null, timedOut: false }), 'nonzero_exit');
  assert.equal(classifyExitReason({ code: 0, signal: null, timedOut: false, lastStopReason: 'error' }), 'api_error');
  assert.equal(classifyExitReason({ code: 0, signal: null, timedOut: false, lastStopReason: 'stop' }), 'completed');

  // Budget timeout is NOT a transient infra flake (stays in denominator as timedOut)
  assert.equal(
    detectInfraError({ lastStopReason: 'toolUse' }, { code: null, signal: 'SIGTERM', timedOut: true }).infraError,
    false,
  );
});

test('ab.mjs: extractReviewFindingsForRepair and review/repair prompts support vanilla parity', () => {
  const vanillaJsonReview = [
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'assistant',
        content: [
          {
            type: 'text',
            text: 'Audited diff.\n```json\n{"verdict":"needs-fix","summary":"Missing TOAST table","findings":[{"severity":"HIGH","file":"src/index.mjs","summary":"Call toast helper","actionable":true}]}\n```',
          },
        ],
      },
    }),
  ].join('\n');
  const parsed = extractReviewFindingsForRepair(vanillaJsonReview);
  assert.equal(parsed.verdict, 'needs-fix');
  assert.equal(parsed.summary, 'Missing TOAST table');
  assert.equal(parsed.findings.length, 1);
  assert.equal(parsed.findings[0].file, 'src/index.mjs');

  const vanillaTextFallback = JSON.stringify({
    type: 'message_end',
    message: { role: 'assistant', content: [{ type: 'text', text: 'All good.\nVERDICT: pass\n' }] },
  });
  assert.equal(extractReviewFindingsForRepair(vanillaTextFallback).verdict, 'pass');
  assert.equal(extractReviewFindingsForRepair(vanillaTextFallback.replace('pass', 'passing')), null);
  assert.equal(extractReviewFindingsForRepair(vanillaTextFallback, { arm: 'profiled' }), null);
  const unfinished = JSON.stringify({ type: 'message_end', message: { role: 'assistant', content: 'Still investigating.' } });
  assert.equal(extractReviewFindingsForRepair(vanillaTextFallback + '\n' + unfinished), null);
  assert.equal(hasActionableProductionFinding({ findings: [{ actionable: false, file: 'src/app.mjs' }] }), false);
  assert.equal(hasActionableProductionFinding({ findings: [{ file: 'tests/app.mjs' }] }), false);
  assert.equal(hasActionableProductionFinding({ summary: 'Broken entry point', findings: [] }), true);

  const vRevPrompt = buildReviewPrompt({ arm: 'vanilla', baseSha: 'abc123', specPath: 'specs/external.md' });
  assert.ok(vRevPrompt.includes('specs/external.md'));
  assert.ok(!vRevPrompt.includes('modulator_complete_review'));
  assert.ok(vRevPrompt.includes('```json'));

  const pRevPrompt = buildReviewPrompt({ arm: 'profiled', baseSha: 'abc123', specPath: 'spec.md' });
  assert.ok(pRevPrompt.includes('modulator_complete_review'));

  const vRepPrompt = buildRepairPrompt({ arm: 'vanilla', reviewPayload: parsed, baseSha: 'abc123' });
  assert.ok(!vRepPrompt.includes('modulator_complete_build'));
  assert.ok(vRepPrompt.includes('Missing TOAST table'));

  const pRepPrompt = buildRepairPrompt({ arm: 'profiled', reviewPayload: parsed, baseSha: 'abc123' });
  assert.ok(pRepPrompt.includes('modulator_complete_build'));
});

test('run-metrics & summary.json: reconciles injected bytes (start vs mid-session), separates artifacts from actions, and computes cacheHitShare', () => {
  const envText = '[env-fact-sheet] Node v24 · npm test';
  const nudgeText = '[stop_shell_patching] Use edit tool instead of bash heredoc.';
  const settleText = '[modulator] Call modulator_complete_build.';
  const events = [
    JSON.stringify({
      type: 'message_end',
      message: { role: 'custom', customType: 'modulator-env-facts', content: envText },
    }),
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'c1', name: 'modulator_artifact', arguments: { kind: 'matrix' } }],
        usage: { input: 600, output: 100, cacheRead: 300, cacheWrite: 100, cost: { total: 0.01 } },
      },
    }),
    // Artifact record — MUST be separated from acted and add 0 injected bytes
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolCallId: 'c1',
        toolName: 'modulator_artifact',
        isError: false,
        content: [{ type: 'text', text: 'Recorded matrix artifact at /tmp/matrix.json' }],
        details: {
          ok: true,
          modulator: [
            { ruleId: 'modulator_artifact', primitive: 'junior_protocol_gate', action: 'artifact_recorded', kind: 'matrix' },
          ],
        },
      },
    }),
    // Mid-session nudge + shadow event
    JSON.stringify({
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolCallId: 'c2',
        toolName: 'bash',
        isError: false,
        content: [
          { type: 'text', text: 'ok' },
          { type: 'text', text: nudgeText },
        ],
        details: {
          modulator: [
            { ruleId: 'stop_shell_patching', primitive: 'shell_patch_guard', action: 'nudge' },
            { ruleId: 'fix_edit_anchor', primitive: 'edit_ergonomics', action: 'would_have_fired' },
          ],
        },
      },
    }),
    // Duplicate modulator-settle emitted via both entry_appended and message_end in the same turn (must count ONCE)
    JSON.stringify({
      type: 'entry_appended',
      entry: { type: 'custom_message', customType: 'modulator-settle', content: settleText },
    }),
    JSON.stringify({
      type: 'message_end',
      message: { role: 'custom', customType: 'modulator-settle', content: settleText },
    }),
    JSON.stringify({ type: 'turn_end' }),
  ].join('\n');

  const m = metricsFromJsonl(events);
  const expectedStart = Buffer.byteLength(envText, 'utf8');
  const expectedMid = Buffer.byteLength(nudgeText, 'utf8') + Buffer.byteLength(settleText, 'utf8');
  assert.equal(m.startInjectedBytes, expectedStart);
  assert.equal(m.midSessionInjectedBytes, expectedMid);
  assert.equal(m.injectedBytes, expectedStart + expectedMid);
  assert.equal(m.startMessages, 1);
  assert.equal(m.midSessionMessages, 2);
  assert.equal(m.injectedMessages, 3);
  assert.deepEqual(m.acted, {
    env_fact_sheet: 1,
    stop_shell_patching: 1,
    before_settle_contract: 1,
  });
  assert.equal(m.interventionCount, 3);
  assert.deepEqual(m.artifactRecords, { modulator_artifact: 1 });
  assert.equal(m.artifactRecordCount, 1);
  assert.deepEqual(m.wouldHaveFired, { fix_edit_anchor: 1 });
  assert.equal(m.cacheHitShare, 0.3);
  assert.equal(computeCacheHitShare({ inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }), null);

  // Legacy splitActedAndArtifacts handles v0.1 acted maps containing modulator_artifact
  const legacySplit = splitActedAndArtifacts({ env_fact_sheet: 3, modulator_artifact: 6, fix_edit_anchor: 3 });
  assert.deepEqual(legacySplit.acted, { env_fact_sheet: 3, fix_edit_anchor: 3 });
  assert.equal(legacySplit.interventionCount, 6);
  assert.deepEqual(legacySplit.artifactRecords, { modulator_artifact: 6 });
  assert.equal(legacySplit.artifactRecordCount, 6);

  // Verify buildSummaryData backfills legacy v0.1 result.json (missing injectedBytes + lumped modulator_artifact) from events.jsonl!
  const outDir = mkdtempSync(join(tmpdir(), 'pi-mod-ab-reconcile-'));
  try {
    const runDir = join(outDir, 'pg-sysver-full', 'profiled-1');
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, 'events.jsonl'), events, 'utf8');
    writeFileSync(
      join(runDir, 'result.json'),
      JSON.stringify({
        task: 'pg-sysver-full',
        arm: 'profiled',
        repeat: 1,
        pass: true,
        wallMs: 420_000,
        turns: 1,
        singleCallTurns: 1,
        toolCalls: 1,
        inputTokens: 600,
        outputTokens: 100,
        cacheReadTokens: 300,
        cacheWriteTokens: 100,
        costUsd: 0.01,
        // Simulate v0.1 result.json: no injectedBytes field, modulator_artifact lumped into acted
        acted: { env_fact_sheet: 1, stop_shell_patching: 1, before_settle_contract: 1, modulator_artifact: 1 },
        wouldHaveFired: { fix_edit_anchor: 1 },
      }),
      'utf8',
    );

    const summary = buildSummaryData(outDir);
    assert.deepEqual(summary.metricsDefinition, INJECTED_BYTES_DEFINITION);
    assert.equal(summary.arms[0].totalInjectedBytes, expectedStart + expectedMid);
    assert.equal(summary.arms[0].totalStartInjectedBytes, expectedStart);
    assert.equal(summary.arms[0].totalMidSessionInjectedBytes, expectedMid);
    assert.equal(summary.arms[0].totalActedCount, 3);
    assert.equal(summary.arms[0].totalInterventionCount, 3);
    assert.equal(summary.arms[0].totalArtifactRecordCount, 1);
    assert.deepEqual(summary.arms[0].artifactRecords, { modulator_artifact: 1 });
    assert.equal(summary.arms[0].cacheHitShare, 0.3);
    assert.equal(summary.runs[0].injectedBytes, expectedStart + expectedMid);
    assert.equal(summary.runs[0].artifactRecordCount, 1);
    assert.equal(summary.runs[0].interventionCount, 3);
    assert.equal(summary.table[0]['injected B'], expectedStart + expectedMid);
    assert.equal(summary.table[0].artifacts, 'modulator_artifact×1');
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('ab.mjs: end-to-end --review-repair runs stage parity across vanilla & profiled, enforces combined budget cutoff, and honors --interleave --seed', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pi-mod-ab-parity-e2e-'));
  try {
    const repo = join(tmp, 'starter');
    mkdirSync(join(repo, 'src'), { recursive: true });
    writeFileSync(join(repo, 'src/index.mjs'), 'export const fixed = false;\n');
    writeFileSync(join(repo, 'spec.md'), '# Parity Spec\n\n### REQ-1: Set fixed true\n');

    const orderLog = join(tmp, 'exec-order.log');
    // Fake pi that verifies tool parity (--tools +grep,+find,+ls), handles build, review, and repair for BOTH vanilla & profiled,
    // and optionally sleeps to trigger combined budget cutoff when SLOW_STAGE env is set.
    const fakePi = join(tmp, 'fake-pi-parity.mjs');
    writeFileSync(
      fakePi,
      `#!/usr/bin/env node
import { appendFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const toolsIdx = args.indexOf('--tools');
if (toolsIdx === -1 || args[toolsIdx + 1] !== '+grep,+find,+ls') {
  console.error('missing parity --tools +grep,+find,+ls: ' + JSON.stringify(args));
  process.exit(11);
}
const prompt = args[args.length - 1] || '';
const isProfiled = args.includes('--modulator-profile');
const arm = isProfiled ? 'profiled' : 'vanilla';
const stage = prompt.includes('fresh-context code review')
  ? 'review'
  : prompt.includes('returned needs-fix')
    ? 'repair'
    : 'build';

appendFileSync(${JSON.stringify(orderLog)}, arm + ':' + stage + '\\n');

const slowStage = process.env.FAKE_SLOW_STAGE || '';
const sleepMs = Number(process.env.FAKE_SLEEP_MS || 0);
if (slowStage && slowStage === stage && sleepMs > 0) {
  // Model a tool inheriting Pi's pipes while the parent waits for its result.
  const { spawn } = await import('node:child_process');
  const tool = spawn(process.execPath, ['-e', 'setTimeout(() => {}, ' + sleepMs + ')'], { stdio: 'inherit' });
  await new Promise(resolve => tool.on('exit', resolve));
}

if (stage === 'build') {
  // Build leaves a bug (fixed = false) so review catches it and repair fixes it!
  writeFileSync('src/index.mjs', 'export const fixed = false; // built by ' + arm + '\\n');
  if (isProfiled) {
    console.log(JSON.stringify({
      type: 'message_end',
      message: { role: 'custom', customType: 'modulator-env-facts', content: '[env-fact-sheet] node' }
    }));
  }
  console.log(JSON.stringify({
    type: 'message_end',
    message: {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'b1', name: 'edit', arguments: { path: 'src/index.mjs' } }],
      usage: { input: 200, output: 40, cacheRead: 100, cacheWrite: 0, cost: { total: 0.002 } }
    }
  }));
  console.log(JSON.stringify({ type: 'turn_end' }));
} else if (stage === 'review') {
  if (isProfiled) {
    console.log(JSON.stringify({
      type: 'tool_execution_end',
      toolName: 'modulator_complete_review',
      isError: false,
      result: {
        details: {
          ok: true,
          verdict: 'needs-fix',
          summary: 'fixed is still false',
          findings: [{ severity: 'HIGH', file: 'src/index.mjs', summary: 'Set fixed=true', actionable: true }]
        }
      }
    }));
    console.log(JSON.stringify({
      type: 'message_end',
      message: {
        role: 'toolResult',
        toolName: 'modulator_complete_review',
        isError: false,
        content: [{ type: 'text', text: 'Review completion accepted (verdict: needs-fix, findings: 1).' }],
        details: {
          ok: true,
          verdict: 'needs-fix',
          findings: [{ severity: 'HIGH', file: 'src/index.mjs', summary: 'Set fixed=true', actionable: true }]
        }
      }
    }));
  } else {
    console.log(JSON.stringify({
      type: 'message_end',
      message: {
        role: 'assistant',
        content: [{
          type: 'text',
          text: 'Found bug.\\n\`\`\`json\\n{"verdict":"needs-fix","summary":"fixed is still false","findings":[{"severity":"HIGH","file":"src/index.mjs","summary":"Set fixed=true","actionable":true}]}\\n\`\`\`'
        }],
        usage: { input: 150, output: 30, cacheRead: 50, cacheWrite: 0, cost: { total: 0.001 } }
      }
    }));
  }
  console.log(JSON.stringify({ type: 'turn_end' }));
} else if (stage === 'repair') {
  writeFileSync('src/index.mjs', 'export const fixed = true; // repaired by ' + arm + '\\n');
  console.log(JSON.stringify({
    type: 'message_end',
    message: {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'r1', name: 'edit', arguments: { path: 'src/index.mjs' } }],
      usage: { input: 180, output: 35, cacheRead: 120, cacheWrite: 0, cost: { total: 0.0015 } }
    }
  }));
  console.log(JSON.stringify({ type: 'turn_end' }));
}
`,
    );
    chmodSync(fakePi, 0o755);

    const checkScript = join(tmp, 'check.mjs');
    writeFileSync(
      checkScript,
      `import { readFileSync, writeFileSync } from 'node:fs';
const ok = readFileSync('src/index.mjs', 'utf8').includes('fixed = true');
writeFileSync(process.env.AB_CHECK_REPORT, JSON.stringify({
  passed: ok ? 1 : 0,
  total: 1,
  checks: [{ id: 'c1', req: 'REQ-1', ok, detail: ok ? 'fixed' : 'not fixed' }]
}));
process.exit(ok ? 0 : 1);
`,
    );

    const tasksFile = join(tmp, 'tasks.json');
    writeFileSync(
      tasksFile,
      JSON.stringify({
        tasks: [
          {
            name: 'parity-task',
            role: 'build',
            repo: './starter',
            spec: 'spec.md',
            prompt: 'Implement fixed=true',
            check: 'node "$AB_TASK_DIR/check.mjs"',
          },
        ],
      }),
    );

    // 1. Stage parity + seeded randomization: BOTH vanilla and profiled run build -> review -> repair and pass!
    const outParity = join(tmp, 'out-parity');
    execFileSync(
      'node',
      [
        AB_SCRIPT, 'run',
        '--tasks', tasksFile,
        '--model', 'deepseek/deepseek-flash',
        '--pi', fakePi,
        '--review-repair',
        '--interleave',
        '--seed', 'parity-seed-7',
        '--out', outParity,
      ],
      { encoding: 'utf8' },
    );

    const vanillaRes = JSON.parse(readFileSync(join(outParity, 'parity-task', 'vanilla-1', 'result.json'), 'utf8'));
    const profiledRes = JSON.parse(readFileSync(join(outParity, 'parity-task', 'profiled-1', 'result.json'), 'utf8'));

    assert.equal(vanillaRes.pass, true);
    assert.equal(profiledRes.pass, true);
    assert.equal(vanillaRes.tools, '+grep,+find,+ls');
    assert.equal(profiledRes.tools, '+grep,+find,+ls');
    assert.equal(vanillaRes.seed, 'parity-seed-7');
    assert.equal(vanillaRes.interleave, true);
    assert.equal(vanillaRes.reviewVerdict, 'needs-fix');
    assert.equal(profiledRes.reviewVerdict, 'needs-fix');
    assert.equal(vanillaRes.phases.build.skipped, false);
    assert.equal(vanillaRes.phases.review.skipped, false);
    assert.equal(vanillaRes.phases.repair.skipped, false);
    assert.equal(profiledRes.phases.build.skipped, false);
    assert.equal(profiledRes.phases.review.skipped, false);
    assert.equal(profiledRes.phases.repair.skipped, false);
    assert.equal(vanillaRes.timedOut, false);
    assert.equal(profiledRes.timedOut, false);
    assert.ok(profiledRes.injectedBytes > 0);
    assert.equal(profiledRes.startInjectedBytes, Buffer.byteLength('[env-fact-sheet] node', 'utf8'));
    assert.equal(vanillaRes.injectedBytes, 0);

    // Check execution order matches buildRunSchedule for --interleave --seed
    const expectedSched = buildRunSchedule({
      tasks: [{ name: 'parity-task' }],
      arms: ['vanilla', 'profiled'],
      repeats: 1,
      interleave: true,
      seed: 'parity-seed-7',
    });
    const actualOrder = readFileSync(orderLog, 'utf8').trim().split('\n');
    const expectedLines = expectedSched.flatMap(e => [`${e.arm}:build`, `${e.arm}:review`, `${e.arm}:repair`]);
    assert.deepEqual(actualOrder, expectedLines);
    assert.equal(
      expectedSched[0].arm === 'vanilla' ? vanillaRes.executionOrder : profiledRes.executionOrder,
      1,
    );
    assert.equal(
      expectedSched[1].arm === 'vanilla' ? vanillaRes.executionOrder : profiledRes.executionOrder,
      2,
    );

    // Check summary.json reconciles everything
    const summary = buildSummaryData(outParity);
    const profSummary = summary.arms.find(a => a.arm === 'profiled');
    assert.equal(profSummary.totalInjectedBytes, profiledRes.injectedBytes);
    assert.ok(profSummary.stageWallMs.build);
    assert.ok(profSummary.stageWallMs.review);
    assert.ok(profSummary.stageWallMs.repair);

    // 2. Combined wall-clock budget cutoff (review times out -> repair skipped with budget_exhausted)
    // Passing the checker cannot compensate for an unfinished workflow.
    writeFileSync(checkScript, 'process.exit(0);\n');
    const outTimeout = join(tmp, 'out-timeout');
    execFileSync(
      'node',
      [
        AB_SCRIPT, 'run',
        '--tasks', tasksFile,
        '--model', 'deepseek/deepseek-flash',
        '--arms', 'profiled',
        '--pi', fakePi,
        '--review-repair',
        '--timeout-min', '0.008', // 480ms combined budget across all stages
        '--out', outTimeout,
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, FAKE_SLOW_STAGE: 'review', FAKE_SLEEP_MS: '5000' },
      },
    );

    const timedOutRes = JSON.parse(readFileSync(join(outTimeout, 'parity-task', 'profiled-1', 'result.json'), 'utf8'));
    assert.equal(timedOutRes.graderPassed, true);
    assert.equal(timedOutRes.pass, false);
    assert.equal(timedOutRes.timedOut, true);
    assert.equal(timedOutRes.cutoffStage, 'review');
    assert.equal(timedOutRes.cutoffReason, 'timeout');
    assert.equal(timedOutRes.exitReason, 'timeout');
    assert.equal(timedOutRes.infraError, false);
    assert.equal(timedOutRes.phases.build.timedOut, false);
    assert.equal(timedOutRes.phases.review.timedOut, true);
    assert.ok(timedOutRes.phases.review.budgetMs <= timedOutRes.budgetMs - timedOutRes.phases.build.wallMs + 1);
    assert.equal(timedOutRes.phases.repair.skipped, true);
    assert.equal(timedOutRes.phases.repair.skippedReason, 'budget_exhausted');
    assert.ok(timedOutRes.wallMs < 3500, `Expected combined wallMs to be bounded by budget, got ${timedOutRes.wallMs}`);

    // 3. Combined wall-clock budget cutoff (build times out -> BOTH review & repair skipped with budget_exhausted)
    const outBuildTimeout = join(tmp, 'out-build-timeout');
    execFileSync(
      'node',
      [
        AB_SCRIPT, 'run',
        '--tasks', tasksFile,
        '--model', 'deepseek/deepseek-flash',
        '--arms', 'vanilla',
        '--pi', fakePi,
        '--review-repair',
        '--timeout-min', '0.004', // 240ms combined budget
        '--out', outBuildTimeout,
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, FAKE_SLOW_STAGE: 'build', FAKE_SLEEP_MS: '5000' },
      },
    );

    const buildTimedOutRes = JSON.parse(readFileSync(join(outBuildTimeout, 'parity-task', 'vanilla-1', 'result.json'), 'utf8'));
    assert.equal(buildTimedOutRes.graderPassed, true);
    assert.equal(buildTimedOutRes.pass, false);
    assert.equal(buildTimedOutRes.timedOut, true);
    assert.equal(buildTimedOutRes.cutoffStage, 'build');
    assert.equal(buildTimedOutRes.cutoffReason, 'timeout');
    assert.equal(buildTimedOutRes.exitReason, 'timeout');
    assert.equal(buildTimedOutRes.infraError, false);
    assert.equal(buildTimedOutRes.phases.build.timedOut, true);
    assert.equal(buildTimedOutRes.phases.review.skipped, true);
    assert.equal(buildTimedOutRes.phases.review.skippedReason, 'budget_exhausted');
    assert.equal(buildTimedOutRes.phases.repair.skipped, true);
    assert.equal(buildTimedOutRes.phases.repair.skippedReason, 'budget_exhausted');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// node --test --test-name-pattern='unsafe or duplicate' test/ab.test.mjs
test('ab.mjs: unsafe or duplicate task directories fail before any run output is cleared', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-path-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = join(root, 'out');
  const first = join(out, 'first', 'vanilla-1');
  mkdirSync(first, { recursive: true });
  const previous = join(first, 'previous');
  writeFileSync(previous, 'preserve');
  symlinkSync(root, join(out, 'linked'), 'dir');
  const tasks = join(root, 'tasks.json');
  const task = { name: 'first', repo: '.', prompt: 'Test', check: 'true' };
  for (const name of ['../outside', 'linked', 'first']) {
    writeFileSync(tasks, JSON.stringify({ tasks: [task, { ...task, name }] }));
    const run = spawnSync(process.execPath, [
      AB_SCRIPT, 'run', '--tasks', tasks, '--model', 'test', '--out', out, '--pi', 'false',
    ], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /directory|Duplicate task/);
    assert.equal(readFileSync(previous, 'utf8'), 'preserve');
  }
});

function runFixture(t, tasks, arms = 'vanilla') {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-stages-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const starter = join(root, 'starter');
  mkdirSync(starter);
  writeFileSync(join(starter, 'readme'), 'starter');
  const spec = join(root, 'requirements.md');
  writeFileSync(spec, '# External requirements');
  const manifest = join(root, 'tasks.json');
  writeFileSync(manifest, JSON.stringify({ tasks: tasks.map(task => ({
    repo: 'starter', spec: 'requirements.md', prompt: task.name, ...task,
  })) }));
  const pi = join(root, 'fake-pi.mjs');
  writeFileSync(pi, `#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const prompt = process.argv.at(-1);
const review = prompt.includes('fresh-context code review');
if (process.env.MODULATOR_MODE || process.env.MODULATOR_ROLE || process.env.PI_MODULATOR_SILENT_RULES) process.exit(7);
if (process.env.SEARCH_API_KEY || !process.env.TEST_API_KEY) process.exit(7);
// Unset would read personal review models from ~/.config/modulator and could bill for a second look.
if (process.env.MODULATOR_USER_CONFIG !== '') process.exit(7);
if (!process.argv.includes('--modulator-role')) {
  if (prompt.includes(process.env.TEST_SPEC)) process.exit(8);
  const match = /Read the specification at ([^\\n]+)\\.(?:\\n|$)/.exec(prompt);
  if (!match || match[1] === process.env.TEST_SPEC) process.exit(8);
  if (readFileSync(match[1], 'utf8') !== readFileSync(process.env.TEST_SPEC, 'utf8')) process.exit(9);
}
const error = prompt.startsWith('build-error') || review;
console.log(JSON.stringify({ type: 'message_end', message: {
  role: 'assistant', stopReason: error ? 'error' : 'stop',
  errorMessage: error ? 'fetch failed' : undefined,
  content: error ? '' : '{"verdict":"needs-fix","findings":[{"file":"app.js"}]}'
} }));
`, { mode: 0o755 });
  const out = join(root, 'out');
  execFileSync(process.execPath, [
    AB_SCRIPT, 'run', '--tasks', manifest, '--model', 'test', '--arms', arms, '--pi', pi,
    '--review-repair', '--timeout-min', '0', '--out', out,
  ], {
    env: {
      ...process.env, TEST_SPEC: spec, MODULATOR_MODE: 'off', MODULATOR_ROLE: 'chat', PI_MODULATOR_SILENT_RULES: 'wrong',
      MODULATOR_USER_CONFIG: join(root, 'personal.json'),
      TEST_API_KEY: 'provider', SEARCH_API_KEY: 'unrelated', // `--model test`
    },
  });
  return collectResults(out);
}

// node --test --test-name-pattern='holds back credentials' test/ab.test.mjs
test('ab.mjs: holds back credentials unless they belong to the model provider or are named', () => {
  const env = {
    PATH: '/bin', HOME: '/home/dev', KEYBOARD: 'us', MONKEY: '1', AWS_REGION: 'eu', PROXY_URL: 'http://proxy:8080',
    OPENROUTER_API_KEY: 'x', OPEN_API_KEY: 'x', GOOGLE_API_KEY: 'x', GEMINI_API_KEY: 'x', AWS_SECRET_ACCESS_KEY: 'x', HF_TOKEN: 'x', SEARCH_API_KEY: 'x',
    SSH_AUTH_SOCK: '/tmp/agent', DATABASE_URL: 'postgres://user:pass@db/app',
  };
  const kept = (model, passEnv) => {
    const held = credentialsToHoldBack(env, model, passEnv);
    return Object.keys(env).slice(6).filter(name => !held.includes(name));
  };
  assert.deepEqual(kept('openrouter/tencent/model-1'), ['OPENROUTER_API_KEY']);
  assert.deepEqual(kept('openrouter/google/gemini-2.5-pro'), ['OPENROUTER_API_KEY']);
  assert.deepEqual(kept('google/gemini-4-flash'), ['GOOGLE_API_KEY', 'GEMINI_API_KEY']);
  assert.deepEqual(kept('amazon-bedrock/model'), ['AWS_SECRET_ACCESS_KEY']);
  assert.deepEqual(kept('huggingface/model'), ['HF_TOKEN']);
  assert.deepEqual(kept('local/model', ['DATABASE_URL']), ['DATABASE_URL']);
  assert.ok(credentialsToHoldBack(env, 'local/model').every(name => !['PATH', 'HOME', 'KEYBOARD', 'MONKEY', 'AWS_REGION', 'PROXY_URL'].includes(name)));
});

// node --test --test-name-pattern='inherited Modulator settings' test/ab.test.mjs
test('ab.mjs: inherited Modulator settings are named by prefix only', () => {
  const env = {
    PI_MODULATOR_AB_STAGE: 'x', MODULATOR_MODE: 'off',
    TRIAL_MODULATOR_LEVEL: 'low', PATH: '/bin', GH_TOKEN: 'x',
  };
  assert.deepEqual(inheritedModulatorVariables(env),
    ['MODULATOR_MODE', 'PI_MODULATOR_AB_STAGE']);
});

// node --test --test-name-pattern='standalone vanilla' test/ab.test.mjs
test('ab.mjs: standalone vanilla review reads the external spec and grades the final JSON verdict', t => {
  const [result] = runFixture(t, [{ name: 'audit', role: 'review', expected_verdict: 'needs-fix' }]);
  assert.equal(result.pass, true);
  assert.equal(result.reviewVerdict, 'needs-fix');
  assert.equal(result.reviewFindingsCount, 1);
  assert.equal(result.phases.review.reviewVerdict, 'needs-fix');
  assert.equal(result.phases.repair, undefined);
});

// node --test --test-name-pattern='zero-exit API' test/ab.test.mjs
test('ab.mjs: zero-exit API failures stop later stages and preserve the responsible stage', t => {
  const [build, review] = runFixture(t, [
    { name: 'build-error', check: 'true' }, { name: 'review-error', check: 'true' },
  ], 'profiled');
  assert.equal(build.cutoffStage, 'build');
  assert.equal(build.phases.review.skippedReason, 'build_failed');
  assert.equal(review.cutoffStage, 'review');
  assert.equal(review.phases.repair.skippedReason, 'review_failed');
  for (const result of [build, review]) {
    assert.equal(result.piExitCode, 0);
    assert.equal(result.graderPassed, true);
    assert.equal(result.exitReason, 'api_error');
    assert.equal(result.infraError, true);
    assert.equal(result.infraErrorMessage, 'fetch failed');
    assert.equal(result.pass, false);
    assert.equal(result.phases.repair.skipped, true);
  }
});

// ============================================================================
// Wave 3A: Pi Modulator v2 Engine, Step 4/5 Arms, Blind Export/Import, Analyze
// ============================================================================

function makeValidV2Record({
  sessionId = 'sess-1',
  recordId = 'rec-1',
  ruleId = 'use-edit-tools',
  packId = 'pathguided-universal',
  packLayer = 'universal',
  packVersion = '2.0.0',
  mode = 'active',
  turn = 3,
  seq = 1,
  decisionStatus = 'selected',
  suppressionReason = null,
  deliveryStatus = 'delivered',
  promptPosition = 'tool_result',
  injectedBytes = 90,
  responseStatus = 'within_window',
  spendUsd = 0.01,
} = {}) {
  return {
    schema_version: SCHEMA_VERSIONS.RECORD,
    record_id: recordId,
    session_id: sessionId,
    phase: 'build-1',
    role: 'build',
    mode,
    opportunity: {
      event_type: 'tool_result',
      turn,
      seq,
      call_id: `call-${seq}`,
      model: 'deepseek/deepseek-flash',
      normalized_model: 'deepseek-flash',
      rule_id: ruleId,
      pack_id: packId,
      pack_layer: packLayer,
      pack_version: packVersion,
      pack_digest: 'sha256:' + 'a'.repeat(64),
      engine_version: '2.0.0',
      action_type: 'tell',
      obligation_armed: false,
      obligation_id: null,
    },
    decision: {
      status: decisionStatus,
      suppression_reason: suppressionReason,
      superseded_by_rule_id: null,
      budget_slot_consumer_rule_id: null,
      combined_with_rule_ids: [],
    },
    delivery: {
      status: deliveryStatus,
      prompt_position: promptPosition,
      proposed_bytes: injectedBytes,
      injected_bytes: deliveryStatus === 'delivered' ? injectedBytes : 0,
      failure_reason: null,
      stored_artifact_path: null,
      input_rewrite: null,
    },
    response: {
      status: responseStatus,
      turns_after_delivery: responseStatus === 'within_window' ? 1 : null,
      cleared_finish_gate: false,
      detail: null,
    },
    cost: {
      direct: {
        injected_bytes: deliveryStatus === 'delivered' ? injectedBytes : 0,
        input_tokens: 100,
        output_tokens: 20,
        cache_read_tokens: 50,
        cache_write_tokens: 0,
        elapsed_ms: 150,
        spend_usd: 0.0005,
      },
      total: {
        input_tokens: 1000,
        output_tokens: 200,
        cache_read_tokens: 500,
        cache_write_tokens: 50,
        elapsed_ms: 5000,
        spend_usd: spendUsd,
        review_sessions: 0,
        retry_count: 0,
      },
    },
    trace: {
      replayable: true,
      redacted: false,
      incomplete: false,
      incomplete_reasons: [],
      timestamp: '2026-12-23T00:00:00.000Z',
    },
  };
}

test('ab.mjs v2: CLI parsing, engine auto-inference, arm aliases, and conflict validation', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-v2-opts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const guidanceFile = join(root, 'upfront.md');
  writeFileSync(guidanceFile, '# Fixed Guidance\n- Use native edit tools.\n');

  // 1. Default invocation with no v2 flags stays on v1 for 100% backward compatibility
  const v1Default = validateRunOptions(parseAbArgs([
    'run', '--tasks', 't.json', '--model', 'deepseek/deepseek-flash',
  ]).values);
  assert.equal(v1Default.engine, 'v1');
  assert.deepEqual(v1Default.arms, ['vanilla', 'profiled']);
  assert.equal(v1Default.profile, 'deepseek-official-v2');

  // 2. Auto-infers v2 from v2 arms and normalizes canonical protocol aliases
  const productOpts = validateRunOptions(parseAbArgs([
    'run', '--tasks', 't.json', '--model', 'deepseek/deepseek-flash',
    '--arms', 'p0-stock,p1-rules-only,p2-default-product,p3-frontier-ref',
    '--frontier-model', 'anthropic/claude-opus-4-6',
    '--stack', 'typescript-node,elixir',
  ]).values);
  assert.equal(productOpts.engine, 'v2');
  assert.deepEqual(productOpts.arms, ['p0-stock', 'p1-rules-only', 'p2-default-pack', 'p3-frontier']);
  assert.equal(productOpts.frontierModel, 'anthropic/claude-opus-4-6');
  assert.deepEqual(productOpts.stacks, ['typescript-node', 'elixir']);
  assert.equal(productOpts.profile, null);

  // 3. Auto-infers v2 from --upfront-guidance / --yoked-seed and defaults to 5 Timing arms
  const timingOpts = validateRunOptions(parseAbArgs([
    'run', '--tasks', 't.json', '--model', 'deepseek/deepseek-flash',
    '--upfront-guidance', guidanceFile,
    '--yoked-seed', '42',
  ]).values);
  assert.equal(timingOpts.engine, 'v2');
  assert.deepEqual(timingOpts.arms, ['t0-none', 't1-upfront', 't2-trigger', 't3-upfront-trigger', 't4-yoked-reminder']);
  assert.equal(timingOpts.yokedSeed, 42);
  assert.equal(timingOpts.upfrontGuidance, guidanceFile);
  assert.equal(normalizeArmName('T3-upfront-plus-trigger'), 't3-upfront-trigger');

  // 4. Auto-infers v2 from --disable-rule / --silent-rule for Step 4 single-rule A/B
  const singleRuleOpts = validateRunOptions(parseAbArgs([
    'run', '--tasks', 't.json', '--model', 'deepseek/deepseek-flash',
    '--disable-rule', 'use-edit-tools',
    '--silent-rule', 'use-edit-tools',
    '--no-review',
  ]).values);
  assert.equal(singleRuleOpts.engine, 'v2');
  assert.deepEqual(singleRuleOpts.arms, ['rule-disabled', 'rule-silent', 'rule-enabled']);
  assert.deepEqual(singleRuleOpts.disableRules, ['use-edit-tools']);
  assert.deepEqual(singleRuleOpts.silentRules, ['use-edit-tools']);
  assert.equal(singleRuleOpts.noReview, true);

  // 5. Conflict and missing-prerequisite checks fail closed
  const req = { tasks: 't.json', model: 'deepseek/deepseek-flash' };
  assert.throws(() => validateRunOptions({ ...req, engine: 'v3' }), /Invalid --engine/);
  assert.throws(() => validateRunOptions({ ...req, engine: 'v1', arms: 'p0-stock,p2-default-pack' }), /cannot be used with --engine v1/);
  assert.throws(() => validateRunOptions({ ...req, engine: 'v1', stack: 'typescript-node' }), /require --engine v2/);
  assert.throws(() => validateRunOptions({ ...req, engine: 'v2', profile: 'deepseek-official-v2' }), /--profile is only supported with --engine v1/);
  assert.throws(() => validateRunOptions({ ...req, engine: 'v2', arms: 'profiled' }), /require --engine v1/);
  assert.throws(() => validateRunOptions({ ...req, arms: 'p0-stock,p3-frontier' }), /requires --frontier-model/);
  assert.throws(() => validateRunOptions({ ...req, arms: 'rule-enabled,rule-disabled' }), /requires --disable-rule/);
  assert.throws(() => validateRunOptions({ ...req, 'yoked-seed': 'not-an-int' }), /Invalid --yoked-seed/);
  assert.throws(() => validateRunOptions({ ...req, 'upfront-guidance': join(root, 'missing.md') }), /does not exist/);
});

test('ab.mjs v2: buildArmPiInvocation emits exact v2 CLI flags & env across Timing, Product-vs-Frontier, and Single-Rule arms', () => {
  // Product vs Frontier
  const p0 = buildArmPiInvocation({ arm: 'p0-stock', model: 'deepseek/deepseek-flash', prompt: 'Do work' });
  assert.ok(!p0.args.includes('-e'));
  assert.ok(!p0.args.includes('--modulator-engine'));
  assert.equal(p0.args[p0.args.indexOf('--model') + 1], 'deepseek/deepseek-flash');
  assert.equal(p0.args[p0.args.indexOf('--tools') + 1], DEFAULT_PARITY_TOOLS);

  const p1 = buildArmPiInvocation({
    arm: 'p1-rules-only',
    model: 'deepseek/deepseek-flash',
    stacks: ['typescript-node'],
    prompt: 'Do work',
    extensionPath: '/ext/modulator.ts',
  });
  assert.ok(p1.args.includes('--modulator-engine'));
  assert.equal(p1.args[p1.args.indexOf('--modulator-engine') + 1], 'v2');
  assert.equal(p1.args[p1.args.indexOf('--modulator-mode') + 1], 'active');
  assert.equal(p1.args[p1.args.indexOf('--modulator-stack') + 1], 'typescript-node');
  assert.ok(p1.args.includes('--modulator-no-review'), 'p1-rules-only must always pass --modulator-no-review');
  assert.equal(p1.env.PI_MODULATOR_PRESERVE_TOOLS, '1');

  const p2 = buildArmPiInvocation({
    arm: 'p2-default-pack',
    model: 'deepseek/deepseek-flash',
    stacks: ['typescript-node'],
    prompt: 'Do work',
    extensionPath: '/ext/modulator.ts',
  });
  assert.equal(p2.args[p2.args.indexOf('--modulator-engine') + 1], 'v2');
  assert.equal(p2.args[p2.args.indexOf('--modulator-mode') + 1], 'active');
  assert.ok(!p2.args.includes('--modulator-no-review'), 'p2-default-pack enables review unless --no-review is set');

  // Without named stacks, a run must not pick up packs from the task's own files.
  for (const arm of ['p1-rules-only', 'p2-default-pack', 't0-none', 't2-trigger', 'rule-enabled', 'rule-disabled', 'rule-silent']) {
    const { args } = buildArmPiInvocation({ arm, model: 'm', prompt: 'p', disableRules: ['use-edit-tools'] });
    assert.equal(args[args.indexOf('--modulator-stack') + 1], 'none', arm);
  }

  const p3 = buildArmPiInvocation({
    arm: 'p3-frontier',
    model: 'deepseek/deepseek-flash',
    frontierModel: 'anthropic/claude-opus-4-6',
    prompt: 'Do work',
  });
  assert.ok(!p3.args.includes('-e'));
  assert.equal(p3.args[p3.args.indexOf('--model') + 1], 'anthropic/claude-opus-4-6');
  assert.equal(p3.model, 'anthropic/claude-opus-4-6');

  // Timing arms: all enforce --modulator-no-review and matched --tools
  for (const timingArm of ['t0-none', 't1-upfront', 't2-trigger', 't3-upfront-trigger', 't4-yoked-reminder']) {
    const inv = buildArmPiInvocation({
      arm: timingArm,
      model: 'deepseek/deepseek-flash',
      yokedSchedulePath: '/tmp/yoked.json',
      prompt: 'Do work',
      extensionPath: '/ext/modulator.ts',
    });
    assert.ok(inv.args.includes('--modulator-no-review'), `${timingArm} must hold Review=OFF`);
    assert.equal(inv.args[inv.args.indexOf('--tools') + 1], DEFAULT_PARITY_TOOLS);
    assert.equal(inv.args[inv.args.indexOf('--modulator-mode') + 1], 'active');
    assert.equal(inv.env.PI_MODULATOR_TIMING_ARM, timingArm);
    if (timingArm === 't4-yoked-reminder') {
      assert.equal(inv.env.PI_MODULATOR_YOKED_SCHEDULE, '/tmp/yoked.json');
    }
  }

  // Step 4 single-rule arms
  const rEn = buildArmPiInvocation({ arm: 'rule-enabled', model: 'm', disableRules: ['use-edit-tools'], prompt: 'p' });
  const rDis = buildArmPiInvocation({ arm: 'rule-disabled', model: 'm', disableRules: ['use-edit-tools'], prompt: 'p' });
  const rSil = buildArmPiInvocation({ arm: 'rule-silent', model: 'm', silentRules: ['use-edit-tools'], prompt: 'p' });
  assert.equal(rEn.userConfig, null);
  assert.deepEqual(rDis.userConfig, { disabled_rules: ['use-edit-tools'] });
  assert.equal(rSil.args[rSil.args.indexOf('--modulator-mode') + 1], 'active');
  assert.equal(rSil.env.PI_MODULATOR_SILENT_RULES, 'use-edit-tools');
});

test('ab.mjs v2: deterministic yoking enforces T2-before-T4 order and Protocol Section 2 one-sided deferral', () => {
  // 1. buildRunSchedule guarantees t2-trigger precedes t4-yoked-reminder in every block across seeds
  const arms = ['t0-none', 't1-upfront', 't2-trigger', 't3-upfront-trigger', 't4-yoked-reminder'];
  const tasks = [{ name: 'task-a' }, { name: 'task-b' }];
  for (const seed of ['s1', 's2', 's3', 's4', 's5']) {
    const sched = buildRunSchedule({ tasks, arms, repeats: 3, interleave: true, seed });
    const byBlock = new Map();
    for (const entry of sched) {
      if (!byBlock.has(entry.pairId)) byBlock.set(entry.pairId, []);
      byBlock.get(entry.pairId).push(entry.arm);
    }
    for (const [pairId, blockArms] of byBlock.entries()) {
      assert.ok(
        blockArms.indexOf('t2-trigger') < blockArms.indexOf('t4-yoked-reminder'),
        `Expected t2-trigger before t4-yoked-reminder in ${pairId} (seed=${seed}), got ${blockArms.join(',')}`,
      );
    }
  }

  // 2. buildYokedSchedule is deterministic for the same seed and preserves exact T2 text/counts
  const sourceMessages = [
    { rule_id: 'use-edit-tools', text: 'Use native edit.', bytes: 16, source_turn: 5, source_seq: 1 },
    { rule_id: 'batch-calls', text: 'Batch reads.', bytes: 12, source_turn: 5, source_seq: 2 },
  ];
  const y1 = buildYokedSchedule({ sourceMessages, task: 't1', repeat: 1, seed: 77 });
  const y2 = buildYokedSchedule({ sourceMessages, task: 't1', repeat: 1, seed: 77 });
  assert.deepEqual(y1, y2);
  assert.equal(y1.total_scheduled, 2);
  assert.equal(y1.total_scheduled_bytes, 28);
  assert.equal(y1.empty_queue, false);

  // 3. Protocol Section 2 example: message due on turn 5 with a T4 match on turn 5 waits until turn 7!
  const resolved = resolveYokedTurnSchedule({
    queue: y1.queue,
    matchedTurnsByRule: {
      'use-edit-tools': [5], // matched on turn 5 -> ineligible on turns 5 & 6 -> delivered on turn 7!
      'batch-calls': [4],    // matched on turn 4 -> ineligible on turn 5 -> delivered on turn 6!
    },
    maxTurn: 10,
    maxMessagesPerTurn: 2,
    maxBytesPerTurn: 4096,
  });
  assert.equal(resolved.undelivered.length, 0);
  const byRule = Object.fromEntries(resolved.deliveries.map(d => [d.rule_id, d]));
  assert.equal(byRule['use-edit-tools'].delivered_turn, 7);
  assert.equal(byRule['batch-calls'].delivered_turn, 6);
});

test('ab.mjs v2 E2E: Timing arms stage upfront AGENTS.md (excluded from patch) and generate deterministic yoked-schedule.json', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-timing-e2e-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const repo = join(root, 'starter');
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'AGENTS.md'), '# Repo Rules\nKeep tests green.\n');
  writeFileSync(join(repo, 'src/app.mjs'), 'export const val = 0;\n');

  const upfrontPath = join(root, 'upfront-guidance.md');
  writeFileSync(upfrontPath, '# Study Guidance\nPrefer native edit tools and batch reads.\n');

  const observationsLog = join(root, 'obs.jsonl');
  const fakePi = join(root, 'fake-pi-timing.mjs');
  writeFileSync(
    fakePi,
    `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const timingArm = process.env.PI_MODULATOR_TIMING_ARM || 'unknown';
appendFileSync(process.env.MODULATOR_STATE_DIR + '/ab-build.jsonl', '{"type":"activated"}\\n');
const hasNoReview = args.includes('--modulator-no-review');
const mode = args[args.indexOf('--modulator-mode') + 1];
const tools = args[args.indexOf('--tools') + 1];
const agentsText = existsSync('AGENTS.md') ? readFileSync('AGENTS.md', 'utf8') : '';
const yokedPath = process.env.PI_MODULATOR_YOKED_SCHEDULE || null;
const yokedSchedule = yokedPath && existsSync(yokedPath) ? JSON.parse(readFileSync(yokedPath, 'utf8')) : null;

appendFileSync(${JSON.stringify(observationsLog)}, JSON.stringify({
  arm: timingArm,
  mode,
  hasNoReview,
  tools,
  hasRepoAgents: agentsText.includes('Keep tests green.'),
  hasStudyGuidance: agentsText.includes('Prefer native edit tools and batch reads.'),
  yokedSeed: yokedSchedule ? String(yokedSchedule.seed) : null,
  yokedScheduledCount: yokedSchedule ? yokedSchedule.total_scheduled : null,
  yokedQueueRule: yokedSchedule?.queue?.[0]?.rule_id ?? null,
}) + '\\n');

writeFileSync('src/app.mjs', 'export const val = 1;\\n');
// Emit a mid-session trigger message on t2-trigger so t4-yoked-reminder yokes against it
if (timingArm === 't2-trigger') {
  console.log(JSON.stringify({
    type: 'message_end',
    message: {
      role: 'toolResult',
      toolCallId: 'c1',
      toolName: 'bash',
      isError: false,
      content: [
        { type: 'text', text: 'ok' },
        { type: 'text', text: 'Use native edit tools instead of shell commands.' },
      ],
      details: {
        modulator: [{ ruleId: 'use-edit-tools', action: 'nudge' }],
      },
    },
  }));
}
console.log(JSON.stringify({
  type: 'message_end',
  message: {
    role: 'assistant',
    content: [{ type: 'toolCall', id: 'e1', name: 'edit', arguments: { path: 'src/app.mjs' } }],
    usage: { input: 200, output: 30, cacheRead: 100, cacheWrite: 0, cost: { total: 0.002 } },
  },
}));
console.log(JSON.stringify({ type: 'turn_end' }));
`,
    { mode: 0o755 },
  );

  const tasksFile = join(root, 'tasks.json');
  writeFileSync(tasksFile, JSON.stringify({
    tasks: [{
      name: 'timing-task',
      role: 'build',
      repo: './starter',
      prompt: 'Set val = 1',
      check: 'node -e "const s = require(\'fs\').readFileSync(\'src/app.mjs\', \'utf8\'); process.exit(s.includes(\'val = 1\') ? 0 : 1)"',
    }],
  }));

  const outDir = join(root, 'out-timing');
  execFileSync(process.execPath, [
    AB_SCRIPT, 'run',
    '--tasks', tasksFile,
    '--model', 'deepseek/deepseek-flash',
    '--upfront-guidance', upfrontPath,
    '--yoked-seed', '42',
    '--seed', 'timing-seed-9',
    '--pi', fakePi,
    '--out', outDir,
  ], { encoding: 'utf8' });

  const obs = readFileSync(observationsLog, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(obs.length, 5);
  const byArm = Object.fromEntries(obs.map(o => [o.arm, o]));

  // T2 ran before T4
  assert.ok(obs.findIndex(o => o.arm === 't2-trigger') < obs.findIndex(o => o.arm === 't4-yoked-reminder'));

  // All 5 arms have identical tools & review=OFF
  for (const o of obs) {
    assert.equal(o.hasNoReview, true);
    assert.equal(o.tools, DEFAULT_PARITY_TOOLS);
    assert.equal(o.hasRepoAgents, true, 'Repo AGENTS.md must be preserved');
  }

  // Upfront guidance staged ONLY on t1-upfront & t3-upfront-trigger, and NEVER leaks into candidate.patch!
  assert.equal(byArm['t0-none'].hasStudyGuidance, false);
  assert.equal(byArm['t1-upfront'].hasStudyGuidance, true);
  assert.equal(byArm['t2-trigger'].hasStudyGuidance, false);
  assert.equal(byArm['t3-upfront-trigger'].hasStudyGuidance, true);
  assert.equal(byArm['t4-yoked-reminder'].hasStudyGuidance, false);

  const t1Patch = readFileSync(join(outDir, 'timing-task', 't1-upfront-1', 'candidate.patch'), 'utf8');
  assert.ok(t1Patch.includes('+export const val = 1;'));
  assert.ok(!t1Patch.includes('AGENTS.md'), 'Staged upfront AGENTS.md must stay outside candidate.patch');
  assert.ok(!t1Patch.includes(UPFRONT_GUIDANCE_MARKER));

  // T4 yoked schedule received exact T2 message with deterministic seed 42
  assert.equal(byArm['t4-yoked-reminder'].yokedSeed, '42');
  assert.equal(byArm['t4-yoked-reminder'].yokedScheduledCount, 1);
  assert.equal(byArm['t4-yoked-reminder'].yokedQueueRule, 'use-edit-tools');
  const yokedFile = JSON.parse(readFileSync(join(outDir, 'timing-task', 't4-yoked-reminder-1', 'yoked-schedule.json'), 'utf8'));
  assert.equal(yokedFile.seed, 42);
  assert.equal(yokedFile.queue.length, 1);
  assert.equal(yokedFile.queue[0].rule_id, 'use-edit-tools');
  assert.equal(yokedFile.outcomes[0].status, 'undelivered');
  const t1 = JSON.parse(readFileSync(join(outDir, 'timing-task', 't1-upfront-1', 'result.json')));
  assert.equal(t1.pass, true);
  assert.equal(t1.startInjectedBytes, t1.upfrontGuidanceBytes);
  assert.equal(collectResults(outDir).find(r => r.arm === 't1-upfront').injectedBytes, t1.upfrontGuidanceBytes);
});

test('ab.mjs v2 E2E: Product-vs-Frontier (--frontier-model, p1-rules-only --modulator-no-review) & Step 4 single-rule staging', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-pvf-e2e-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const repo = join(root, 'starter');
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src/app.mjs'), 'export const x = 0;\n');

  const logFile = join(root, 'calls.jsonl');
  const localFilesUrl = new URL('../src/packs/local-files.mjs', import.meta.url).href;
  const fakePi = join(root, 'fake-pi-pvf.mjs');
  writeFileSync(
    fakePi,
    `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseConfigText } from ${JSON.stringify(localFilesUrl)};
const args = process.argv.slice(2);
const model = args[args.indexOf('--model') + 1];
const hasExt = args.includes('-e');
const noReview = args.includes('--modulator-no-review');
if (hasExt) {
  const receipt = process.env.MODULATOR_STATE_DIR + '/ab-build.jsonl';
  appendFileSync(receipt, '{"type":"activated"}\\n');
  if (!noReview) {
    const row = JSON.stringify({ type: 'review', reviewer_session_id: 'review1', verdict: 'needs-fix', usage: { spend_usd: 0.1, input_tokens: 27 } });
    appendFileSync(receipt, row + '\\n' + row + '\\n');
  }
}
const mode = args.includes('--modulator-mode') ? args[args.indexOf('--modulator-mode') + 1] : null;
const stack = args.includes('--modulator-stack') ? args[args.indexOf('--modulator-stack') + 1] : null;
appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({
  model, hasExt, noReview, mode, stack,
  disabled: process.env.MODULATOR_USER_CONFIG
    ? parseConfigText(readFileSync(process.env.MODULATOR_USER_CONFIG, 'utf8')).disabled_rules.join(',') : null,
  silentEnv: process.env.PI_MODULATOR_SILENT_RULES || null,
  hasRepoConfig: existsSync('.modulator'),
}) + '\\n');
writeFileSync('src/app.mjs', 'export const x = 1;\\n');
console.log(JSON.stringify({
  type: 'message_end',
  message: {
    role: 'assistant',
    content: [{ type: 'toolCall', id: 'e1', name: 'edit', arguments: { path: 'src/app.mjs' } }],
    usage: { input: 100, output: 20, cacheRead: 40, cacheWrite: 0, cost: { total: model.includes('opus') ? 0.05 : 0.005 } },
  },
}));
console.log(JSON.stringify({ type: 'turn_end' }));
`,
    { mode: 0o755 },
  );

  const tasksFile = join(root, 'tasks.json');
  writeFileSync(tasksFile, JSON.stringify({
    tasks: [{
      name: 'pvf-task',
      role: 'build',
      repo: './starter',
      prompt: 'Set x = 1',
      check: 'node -e "process.exit(require(\'fs\').readFileSync(\'src/app.mjs\', \'utf8\').includes(\'x = 1\') ? 0 : 1)"',
    }],
  }));

  // 1. Product vs Frontier 4-arm run
  const outPvf = join(root, 'out-pvf');
  execFileSync(process.execPath, [
    AB_SCRIPT, 'run',
    '--tasks', tasksFile,
    '--model', 'deepseek/deepseek-flash',
    '--frontier-model', 'anthropic/claude-opus-4-6',
    '--stack', 'typescript-node',
    '--pi', fakePi,
    '--out', outPvf,
  ], { encoding: 'utf8' });

  const pvfCalls = readFileSync(logFile, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(pvfCalls.length, 4);
  // Order: p0-stock, p1-rules-only, p2-default-pack, p3-frontier
  assert.equal(pvfCalls[0].hasExt, false);
  assert.equal(pvfCalls[0].model, 'deepseek/deepseek-flash');
  assert.equal(pvfCalls[1].hasExt, true);
  assert.equal(pvfCalls[1].noReview, true);
  assert.equal(pvfCalls[1].stack, 'typescript-node');
  assert.equal(pvfCalls[2].hasExt, true);
  assert.equal(pvfCalls[2].noReview, false);
  assert.equal(pvfCalls[2].stack, 'typescript-node');
  assert.equal(pvfCalls[3].hasExt, false);
  assert.equal(pvfCalls[3].model, 'anthropic/claude-opus-4-6');

  const p3Res = JSON.parse(readFileSync(join(outPvf, 'pvf-task', 'p3-frontier-1', 'result.json'), 'utf8'));
  assert.equal(p3Res.model, 'anthropic/claude-opus-4-6');
  assert.equal(p3Res.engine, 'v2');
  const p1Res = JSON.parse(readFileSync(join(outPvf, 'pvf-task', 'p1-rules-only-1', 'result.json'), 'utf8'));
  assert.equal(p1Res.noReview, true);
  const p2Res = JSON.parse(readFileSync(join(outPvf, 'pvf-task', 'p2-default-pack-1', 'result.json')));
  assert.equal(p2Res.costUsd, 0.105);
  assert.equal(p2Res.inputTokens, 127);
  assert.equal(p1Res.costUsd, 0.005);

  // 2. Step 4 single-rule A/B run: the arms differ only in the environment, not in the files of the checkout
  writeFileSync(logFile, '');
  const outRule = join(root, 'out-rule');
  execFileSync(process.execPath, [
    AB_SCRIPT, 'run',
    '--tasks', tasksFile,
    '--model', 'deepseek/deepseek-flash',
    '--disable-rule', 'use-edit-tools',
    '--silent-rule', 'use-edit-tools',
    '--pi', fakePi,
    '--out', outRule,
  ], { encoding: 'utf8' });

  const ruleCalls = readFileSync(logFile, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(ruleCalls.length, 3); // rule-disabled, rule-silent, rule-enabled
  assert.deepEqual(ruleCalls.map(call => call.hasRepoConfig), [false, false, false]);
  assert.equal(ruleCalls[0].disabled, 'use-edit-tools');
  assert.equal(ruleCalls[1].mode, 'active');
  assert.equal(ruleCalls[1].silentEnv, 'use-edit-tools');
  assert.equal(ruleCalls[2].mode, 'active');

  const enRes = JSON.parse(readFileSync(join(outRule, 'pvf-task', 'rule-enabled-1', 'result.json'), 'utf8'));
  const disRes = JSON.parse(readFileSync(join(outRule, 'pvf-task', 'rule-disabled-1', 'result.json'), 'utf8'));
  assert.equal(enRes.otherRulesSignature, disRes.otherRulesSignature);
  assert.ok(enRes.activeRuleIds.includes('use-edit-tools'));
  assert.ok(!disRes.activeRuleIds.includes('use-edit-tools'));
  const silent = JSON.parse(readFileSync(join(outRule, 'pvf-task', 'rule-silent-1', 'result.json')));
  assert.deepEqual(silent.activeRuleIds, disRes.activeRuleIds);
  rmSync(join(outRule, 'pvf-task', 'rule-disabled-1', 'result.json'));
  const pair = analyzeAbResults(outRule, { resamples: 200 }).primary_comparison;
  assert.equal(pair.arm_a, 'rule-enabled');
  assert.equal(pair.arm_b, 'rule-silent');
  assert.equal(pair.candidate_rule_id, 'use-edit-tools');
  assert.equal(pair.integrity.ok, true);
});

// node --test --test-name-pattern='study staging|blind export protects|blind grade evidence' test/ab.test.mjs
test('study staging refuses links', t => {
  const root = mkdtempSync(join(tmpdir(), 'ab-staging-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, 'original');
  writeFileSync(target, 'original');
  symlinkSync(target, join(root, 'AGENTS.md'));
  assert.throws(() => stageUpfrontAgentsMd(root, 'extra'), /linked/);
  assert.equal(readFileSync(target, 'utf8'), 'original');
});

test('blind export protects existing files and rejects identity leaks and map aliases', t => {
  const root = mkdtempSync(join(tmpdir(), 'ab-export-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = join(root, 'out');
  const run = join(out, 'build', 'p0-stock-1');
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, 'result.json'), JSON.stringify({ arm: 'p0-stock', task: 'build', repeat: 1 }));
  const patch = join(run, 'candidate.patch');
  writeFileSync(patch, 'diff --git a/file b/file\n+p0-stock\n');
  const blind = join(root, 'blind');
  mkdirSync(blind);
  const alias = join(root, 'alias');
  symlinkSync(blind, alias);
  assert.throws(() => exportBlindBundle(out, blind, { mapPath: join(alias, '..private', 'map.json') }), /inside/);
  assert.throws(() => exportBlindBundle(out, run), /inside/);
  assert.throws(() => exportBlindBundle(out, blind), /Identity leak/);
  assert.equal(existsSync(join(blind, 'submissions')), false);
  writeFileSync(patch, 'diff --git a/file b/file\n+ordinary change\n');
  assert.throws(() => exportBlindBundle(out, blind), /expected_check_ids/);
  writeFileSync(join(run, 'result.json'), JSON.stringify({
    arm: 'p0-stock', task: 'build', role: 'review', repeat: 1, expectedCheckIds: ['check'],
  }));
  writeFileSync(join(run, 'events.jsonl'), JSON.stringify({
    type: 'message_end', message: { role: 'assistant', content: JSON.stringify({
      verdict: 'needs-fix', findings: [{ summary: 'Observed on p0-stock' }],
    }) },
  }));
  assert.throws(() => exportBlindBundle(out, blind), /Identity leak/);
  const keep = join(blind, 'keep');
  writeFileSync(keep, 'keep');
  assert.throws(() => exportBlindBundle(out, blind), /empty directory/);
  assert.equal(readFileSync(keep, 'utf8'), 'keep');
});

test('blind grade evidence must include a report matching the sealed checks and explicit success', () => {
  const status = {
    expectedCheckIds: ['frozen'], workflowComplete: true, withinBudget: true,
    unrecoveredInfraError: false, mappedValidSubmission: true,
  };
  const good = {
    valid_submission: true, grader_exit_code: 0,
    report: { passed: 1, total: 1, checks: [{ id: 'frozen', ok: true }] },
  };
  assert.equal(evaluateFailClosedBlindGrade(good, status).pass, true);
  for (const change of [{ pass: true, report: undefined }, { grader_exit_code: undefined }, { valid_submission: undefined }]) {
    assert.equal(evaluateFailClosedBlindGrade({ ...good, ...change }, status).pass, false);
  }
  for (const change of [{ expectedCheckIds: null }, { expectedCheckIds: ['unrelated'] }, { withinBudget: undefined },
    { unrecoveredInfraError: undefined }, { workflowComplete: false }, { mappedValidSubmission: undefined }]) {
    assert.equal(evaluateFailClosedBlindGrade(good, { ...status, ...change }).pass, false);
  }
});

test('ab.mjs v2: blind-export strips arm labels/flags with zero leakage and blind-import unblinds fail-closed', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-blind-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const outDir = join(root, 'out');
  const runs = [
    {
      task: 'task-01', arm: 'p0-stock', repeat: 1, model: 'deepseek/deepseek-flash',
      patch: [
        '# arm=p0-stock --modulator-engine v2',
        'diff --git a/src/a.mjs b/src/a.mjs',
        '--- a/src/a.mjs',
        '+++ b/src/a.mjs',
        '@@ -1 +1 @@',
        '-export const a = 0;',
        '+export const a = 1;',
        '',
      ].join('\n'),
      timedOut: false,
    },
    {
      task: 'task-01', arm: 'p2-default-pack', repeat: 1, model: 'deepseek/deepseek-flash',
      patch: [
        'diff --git a/.modulator/config.json b/.modulator/config.json',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/.modulator/config.json',
        '@@ -0,0 +1 @@',
        '+{"disabled_rules":[]}',
        'diff --git a/src/a.mjs b/src/a.mjs',
        '--- a/src/a.mjs',
        '+++ b/src/a.mjs',
        '@@ -1 +1 @@',
        '-export const a = 0;',
        '+export const a = 2;',
        '',
      ].join('\n'),
      timedOut: false,
    },
    {
      task: 'task-01', arm: 'p3-frontier', repeat: 1, model: 'anthropic/claude-opus-4-6',
      patch: 'diff --git a/src/a.mjs b/src/a.mjs\n--- a/src/a.mjs\n+++ b/src/a.mjs\n@@ -1 +1 @@\n-export const a = 0;\n+export const a = 3;\n',
      timedOut: true, // Timed out run MUST fail closed even if blind grader passes its patch!
    },
  ];

  for (const r of runs) {
    const runDir = join(outDir, r.task, `${r.arm}-${r.repeat}`);
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, 'candidate.patch'), r.patch, 'utf8');
    writeFileSync(join(runDir, 'result.json'), JSON.stringify({
      task: r.task,
      role: 'build',
      arm: r.arm,
      engine: 'v2',
      repeat: r.repeat,
      model: r.model,
      pass: false,
      expectedCheckIds: ['c1', 'c2'],
      timedOut: r.timedOut,
      exitReason: r.timedOut ? 'timeout' : 'completed',
      infraError: false,
      wallMs: 10_000,
      turns: 5,
      costUsd: 0.02,
    }, null, 2));
  }

  const blindDir = join(root, 'blind-bundle');
  const mapPath = join(root, 'private', 'blind-map.json');

  // Refuse writing blind-map.json inside blindDir or overwriting outDir
  assert.throws(
    () => exportBlindBundle(outDir, blindDir, { mapPath: join(blindDir, 'blind-map.json') }),
    /inside the blind grader bundle/,
  );
  assert.throws(
    () => exportBlindBundle(outDir, outDir),
    /equals or contains/,
  );

  // CLI blind-export roundtrip
  execFileSync(process.execPath, [
    AB_SCRIPT, 'blind-export', outDir,
    '--out', blindDir,
    '--map', mapPath,
    '--seed', 'blind-seed-1',
    '--suite-id', 'ts-holdout-v1',
  ], { encoding: 'utf8' });

  assert.equal(existsSync(mapPath), true);
  assert.equal(existsSync(join(blindDir, 'blind-map.json')), false);

  // Recursively scan EVERY file and filename in blindDir for ZERO arm/flag/model leakage!
  const forbiddenTokens = [
    'p0-stock', 'p1-rules-only', 'p2-default-pack', 'p3-frontier',
    'vanilla', 'profiled', 't0-none', 't2-trigger',
    '--modulator-', 'deepseek-flash', 'claude-opus-4-6', '.modulator/config.json',
  ];
  const walkFiles = (dir) => {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkFiles(full));
      else if (entry.isFile()) out.push(full);
    }
    return out;
  };
  const blindFiles = walkFiles(blindDir);
  assert.ok(blindFiles.length >= 7); // manifest + 3*(submission.json + candidate.patch)
  for (const file of blindFiles) {
    const content = readFileSync(file, 'utf8');
    for (const token of forbiddenTokens) {
      assert.ok(!file.includes(token), `Forbidden token ${token} leaked in blind path: ${file}`);
      assert.ok(!content.includes(token), `Forbidden token ${token} leaked in ${file}`);
    }
  }

  // Verify sanitizeCandidatePatchForBlind directly
  assert.equal(
    sanitizeCandidatePatchForBlind('# arm=p2-default-pack\ndiff --git a/x.js b/x.js\n+1\n'),
    'diff --git a/x.js b/x.js\n+1\n',
  );

  // Construct blind grades (p2 passes all checks, p0 fails a check, p3 passes checks BUT timedOut=true!)
  const blindMap = JSON.parse(readFileSync(mapPath, 'utf8'));
  assert.equal(blindMap.submissions.length, 3);
  const grades = blindMap.submissions.map(s => {
    if (s.arm === 'p2-default-pack' || s.arm === 'p3-frontier') {
      return {
        submission_id: s.submission_id,
        candidate_patch_sha256: s.candidate_patch_sha256,
        valid_submission: true,
        grader_exit_code: 0,
        expected_check_ids: ['c1', 'c2'],
        report: {
          passed: 2,
          total: 2,
          checks: [
            { id: 'c1', ok: true, detail: 'ok' },
            { id: 'c2', ok: true, detail: 'ok' },
          ],
        },
      };
    }
    return {
      submission_id: s.submission_id,
      candidate_patch_sha256: s.candidate_patch_sha256,
      valid_submission: true,
      grader_exit_code: 1,
      expected_check_ids: ['c1', 'c2'],
      report: {
        passed: 1,
        total: 2,
        checks: [
          { id: 'c1', ok: true, detail: 'ok' },
          { id: 'c2', ok: false, detail: 'failed' },
        ],
      },
    };
  });

  // Fail closed on digest mismatch or unknown submission_id
  const badGradesFile = join(root, 'bad-grades.json');
  writeFileSync(badGradesFile, JSON.stringify([{ submission_id: 'sub_doesnotexist', pass: true }]));
  assert.throws(() => importBlindGrades(outDir, { gradesPath: badGradesFile, mapPath }), /Unknown submission_id/);

  writeFileSync(badGradesFile, JSON.stringify([{
    ...grades[0],
    candidate_patch_sha256: '0'.repeat(64),
  }]));
  assert.throws(() => importBlindGrades(outDir, { gradesPath: badGradesFile, mapPath }), /Digest mismatch/);

  writeFileSync(badGradesFile, JSON.stringify([{ ...grades[0], candidate_patch_sha256: undefined }]));
  assert.throws(() => importBlindGrades(outDir, { gradesPath: badGradesFile, mapPath }), /missing digest/);
  const lastRun = blindMap.submissions.at(-1);
  const changed = join(outDir, lastRun.task, lastRun.run_entry, 'candidate.patch');
  const original = readFileSync(changed);
  writeFileSync(changed, 'diff --git a/src/a.mjs b/src/a.mjs\n+changed\n');
  writeFileSync(badGradesFile, JSON.stringify(grades));
  assert.throws(() => importBlindGrades(outDir, { gradesPath: badGradesFile, mapPath }), /Digest mismatch/);
  assert.equal(JSON.parse(readFileSync(join(outDir, blindMap.submissions[0].result_file))).blindGraded, undefined);
  writeFileSync(changed, original);

  // CLI blind-import roundtrip
  const gradesFile = join(root, 'grades.json');
  writeFileSync(gradesFile, JSON.stringify({ grades }, null, 2));
  execFileSync(process.execPath, [
    AB_SCRIPT, 'blind-import', outDir,
    '--grades', gradesFile,
    '--map', mapPath,
  ], { encoding: 'utf8' });

  const p0After = JSON.parse(readFileSync(join(outDir, 'task-01', 'p0-stock-1', 'result.json'), 'utf8'));
  const p2After = JSON.parse(readFileSync(join(outDir, 'task-01', 'p2-default-pack-1', 'result.json'), 'utf8'));
  const p3After = JSON.parse(readFileSync(join(outDir, 'task-01', 'p3-frontier-1', 'result.json'), 'utf8'));

  assert.equal(p0After.gradedBy, 'blind');
  assert.equal(p0After.pass, false);
  assert.equal(p0After.checksPassed, 1);

  assert.equal(p2After.gradedBy, 'blind');
  assert.equal(p2After.pass, true);
  assert.equal(p2After.graderPassed, true);
  assert.equal(p2After.checksPassed, 2);

  // p3 timed out -> MUST remain pass=false even though blind grader returned 2/2!
  assert.equal(p3After.gradedBy, 'blind');
  assert.equal(p3After.graderPassed, true);
  assert.equal(p3After.pass, false);

  const treatmentFile = join(outDir, 'task-01', 'p2-default-pack-1', 'result.json');
  p2After.contaminationAudit = { clean: false, checkedCalls: 0, suspiciousCalls: [], problems: ['empty_events'] };
  writeFileSync(treatmentFile, JSON.stringify(p2After));
  const regraded = importBlindGrades(outDir, { gradesPath: gradesFile, mapPath });
  assert.equal(regraded.passed, 0);
  assert.ok(regraded.submissions.some(s => s.reason === 'contamination_audit_failed'));
  const audited = JSON.parse(readFileSync(treatmentFile));
  assert.equal(audited.graderPassed, true);
  assert.equal(audited.pass, false);

  // A missing grade must not retain a previous report or pass.
  writeFileSync(gradesFile, '[]');
  const missing = importBlindGrades(outDir, { gradesPath: gradesFile, mapPath });
  assert.equal(missing.missing, 3);
  const ungraded = JSON.parse(readFileSync(join(outDir, 'task-01', 'p2-default-pack-1', 'result.json')));
  assert.equal(ungraded.pass, false);
  assert.equal(ungraded.checksTotal, 0);
  assert.equal(existsSync(join(outDir, 'task-01', 'p2-default-pack-1', 'check-report.json')), false);

  // Verify Section 5.2 fail-closed check rejects missing expected check IDs
  const missingCheckEval = evaluateFailClosedBlindGrade({
    valid_submission: true,
    grader_exit_code: 0,
    expected_check_ids: ['c1'],
    report: { passed: 1, total: 1, checks: [{ id: 'c1', ok: true }] },
  }, { expectedCheckIds: ['c1', 'c2'], mappedValidSubmission: true,
    workflowComplete: true, withinBudget: true, unrecoveredInfraError: false });
  assert.equal(missingCheckEval.pass, false);

  // Regression: empty candidate.patch sealed as valid_submission=false in blind-map.json MUST fail closed
  // even if grades.json omits valid_submission and reports pass: true (or a passing report).
  const emptyOutDir = join(root, 'empty-patch-out');
  for (const [arm, patch] of [['p0-stock', ''], ['p1-rules-only', '   \n']]) {
    const runDir = join(emptyOutDir, 'task-empty', `${arm}-1`);
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, 'candidate.patch'), patch, 'utf8');
    writeFileSync(join(runDir, 'result.json'), JSON.stringify({
      task: 'task-empty',
      role: 'build',
      arm,
      engine: 'v2',
      repeat: 1,
      model: 'deepseek/deepseek-flash',
      pass: false,
      timedOut: false,
      exitReason: 'completed',
      infraError: false,
      wallMs: 5000,
      turns: 2,
      costUsd: 0.01,
    }, null, 2));
  }
  const emptyBlindDir = join(root, 'empty-blind');
  const emptyMapPath = join(root, 'empty-blind-map.json');
  const exportedEmpty = exportBlindBundle(emptyOutDir, emptyBlindDir, { mapPath: emptyMapPath, seed: 'empty-1' });
  assert.equal(exportedEmpty.blindMap.submissions.length, 2);
  for (const s of exportedEmpty.blindMap.submissions) {
    assert.equal(s.valid_submission, false);
  }
  const emptyGradesPath = join(root, 'empty-grades.json');
  writeFileSync(emptyGradesPath, JSON.stringify({
    grades: exportedEmpty.blindMap.submissions.map((s, idx) => idx === 0
      ? { submission_id: s.submission_id, pass: true }
      : {
          submission_id: s.submission_id,
          grader_exit_code: 0,
          report: { passed: 1, total: 1, checks: [{ id: 'c1', ok: true }] },
        }),
  }, null, 2));
  const emptyImported = importBlindGrades(emptyOutDir, { gradesPath: emptyGradesPath, mapPath: emptyMapPath });
  assert.equal(emptyImported.passed, 0);
  assert.equal(emptyImported.failed, 2);
  for (const s of emptyImported.submissions) {
    assert.equal(s.graderPassed, false);
    assert.equal(s.pass, false);
    assert.equal(s.reason, 'invalid_submission');
  }
  for (const arm of ['p0-stock', 'p1-rules-only']) {
    const res = JSON.parse(readFileSync(join(emptyOutDir, 'task-empty', `${arm}-1`, 'result.json'), 'utf8'));
    assert.equal(res.pass, false);
    assert.equal(res.graderPassed, false);
    assert.equal(res.gradedBy, 'blind');
  }
});

test('ab.mjs v2: analyze subcommand invokes computeScorecard + analyzePairedRuns with CIs, CPP, survivorship, and Section 4.6 verdicts', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-analyze-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  // 1. Step 5 Product-vs-Frontier across 12 paired tasks:
  //    p0-stock: 4/12 pass, $0.05/run
  //    p2-default-pack: 11/12 pass, $0.06/run (beats stock, within frontier margin, <0.70x frontier CPP!)
  //    p3-frontier: 11/12 pass, $0.25/run
  const pvfDir = join(root, 'pvf-study');
  for (let i = 1; i <= 12; i += 1) {
    const task = `task-${String(i).padStart(2, '0')}`;
    const configs = [
      { arm: 'p0-stock', pass: i <= 4, costUsd: 0.05, turns: i <= 4 ? 10 : 20, model: 'deepseek/deepseek-flash' },
      { arm: 'p1-rules-only', pass: i <= 8, costUsd: 0.055, turns: i <= 8 ? 12 : 19, model: 'deepseek/deepseek-flash' },
      { arm: 'p2-default-pack', pass: i <= 11, costUsd: 0.06, turns: i <= 11 ? 14 : 22, model: 'deepseek/deepseek-flash' },
      { arm: 'p3-frontier', pass: i <= 11, costUsd: 0.25, turns: i <= 11 ? 11 : 18, model: 'anthropic/claude-opus-4-6' },
    ];
    for (const c of configs) {
      const runDir = join(pvfDir, task, `${c.arm}-1`);
      mkdirSync(runDir, { recursive: true });
      writeFileSync(join(runDir, 'result.json'), JSON.stringify({
        task,
        role: 'build',
        arm: c.arm,
        engine: 'v2',
        repeat: 1,
        model: c.model,
        noReview: c.arm !== 'p2-default-pack',
        gradedBy: 'blind',
        blindGraded: true,
        pass: c.pass,
        timedOut: false,
        exitReason: 'completed',
        infraError: false,
        wallMs: 12_000,
        turns: c.turns,
        costUsd: c.costUsd,
      }, null, 2));

      if (c.arm === 'p2-default-pack') {
        const recDir = join(runDir, 'v2-state', 'records');
        mkdirSync(recDir, { recursive: true });
        const rec = makeValidV2Record({
          sessionId: `sess-${task}`,
          recordId: `rec-${task}-1`,
          ruleId: 'use-edit-tools',
          spendUsd: c.costUsd,
        });
        writeFileSync(join(recDir, `sess-${task}.jsonl`), `${JSON.stringify(rec)}\n`, 'utf8');
      }
    }
  }

  const analysis = analyzeAbResults(pvfDir, { resamples: 1000, seed: 20260401 });
  assert.equal(analysis.study_kind, 'product-vs-frontier');
  assert.equal(analysis.contamination.clean, null);
  assert.equal(analysis.contamination.unaudited_runs, 48);
  assert.equal(analysis.scorecard.overall.opportunities, 12);
  assert.equal(analysis.scorecard.overall.delivery.delivered, 12);
  assert.equal(analysis.scorecard.by_rule['use-edit-tools'].responses.within_window, 12);

  // Gate 1 (p2 vs p0): benefit
  assert.equal(analysis.primary_comparison.verdict, 'benefit');
  assert.equal(analysis.primary_comparison.primary.pass_difference.tasks_gained, 7);
  assert.equal(analysis.primary_comparison.primary.pass_difference.tasks_lost, 0);
  assert.ok(analysis.primary_comparison.primary.pass_difference.ci95.low > 0);

  // CPP including failed attempts: p2 total spend = 12*0.06 = 0.72 / 11 passes; p3 = 12*0.25 = 3.0 / 11 passes -> ratio = 0.24 <= 0.70!
  assert.equal(analysis.frontier_gates.frontier_reference_present, true);
  assert.equal(analysis.frontier_gates.gate1_beats_stock, true);
  assert.equal(analysis.frontier_gates.gate2_within_frontier_margin, true);
  assert.equal(analysis.frontier_gates.gate3_lower_cpp, true);
  assert.equal(analysis.frontier_gates.all_gates_passed, true);
  assert.equal(analysis.frontier_gates.verdict, 'benefit');

  // Survivorship diagnostics present with mandatory caveat
  assert.ok(analysis.survivorship.caveat.includes('post-treatment selection bias'));
  assert.equal(analysis.survivorship.by_arm['p0-stock'].runs_reaching_late, 8);
  assert.equal(analysis.survivorship.by_arm['p2-default-pack'].runs_reaching_late, 1);

  // CLI analyze --format json and --format markdown
  const jsonOut = execFileSync(process.execPath, [
    AB_SCRIPT, 'analyze', pvfDir,
    '--baseline', 'p0-stock',
    '--treatment', 'p2-default-pack',
    '--resamples', '500',
    '--format', 'json',
  ], { encoding: 'utf8' });
  const cliParsed = JSON.parse(jsonOut);
  assert.equal(cliParsed.primary_comparison.verdict, 'benefit');
  assert.equal(cliParsed.scorecard.overall.opportunities, 12);

  const mdReport = renderAbAnalysisReport(analysis, { format: 'markdown' });
  assert.ok(mdReport.includes('Survivorship & Late-Turn Reach'));
  assert.ok(mdReport.includes('Rule Measurement Scorecard'));
  assert.ok(mdReport.includes('Product vs. Frontier Gates'));

  const firstP1 = join(pvfDir, 'task-01', 'p1-rules-only-1', 'result.json');
  const rulesOnly = JSON.parse(readFileSync(firstP1));
  writeFileSync(firstP1, JSON.stringify({ ...rulesOnly, gradedBy: 'check', blindGraded: false }));
  const unblinded = analyzeAbResults(pvfDir, { resamples: 200 });
  assert.equal(unblinded.frontier_gates.all_gates_passed, false);
  assert.match(unblinded.frontier_gates.issues.join(' '), /Detached grading/);
  rmSync(firstP1);
  const partial = analyzeAbResults(pvfDir, { resamples: 200 });
  assert.equal(partial.frontier_gates.all_gates_passed, false);
  assert.equal(partial.frontier_gates.verdict, 'not_enough_runs');
  assert.match(partial.frontier_gates.issues.join(' '), /ablation/);
  for (let i = 1; i <= 12; i++) {
    const stock = join(pvfDir, 'task-' + String(i).padStart(2, '0'), 'p0-stock-1', 'result.json');
    writeFileSync(stock, JSON.stringify({ ...JSON.parse(readFileSync(stock)), pass: i <= 11 }));
  }
  const tied = analyzeAbResults(pvfDir, { resamples: 200, nonInferiorityMargin: 0.5 });
  assert.equal(tied.frontier_gates.gate1_beats_stock, false);

  // 2. Verify harm, retire_no_practical_benefit, and not_enough_runs verdicts via analyzeAbResults
  const smallDir = join(root, 'too-small');
  for (let i = 1; i <= 5; i += 1) {
    for (const arm of ['rule-disabled', 'rule-enabled']) {
      const runDir = join(smallDir, `t${i}`, `${arm}-1`);
      mkdirSync(runDir, { recursive: true });
      writeFileSync(join(runDir, 'result.json'), JSON.stringify({
        task: `t${i}`, arm, repeat: 1, pass: arm === 'rule-enabled', costUsd: 0.05, turns: 8, exitReason: 'completed',
        disabledRules: arm === 'rule-disabled' ? ['use-edit-tools'] : [],
        activeRuleIds: arm === 'rule-enabled' ? ['edit-mismatch', 'use-edit-tools'] : ['edit-mismatch'],
        otherRulesSignature: 'sig-1',
      }));
    }
  }
  const smallAnalysis = analyzeAbResults(smallDir, { resamples: 200, maxCppRatio: 1.1 });
  assert.equal(smallAnalysis.primary_comparison.verdict, 'not_enough_runs');
  assert.equal(smallAnalysis.primary_comparison.verdict_order, 1);

  const harmDir = join(root, 'harm-study');
  for (let i = 1; i <= 12; i += 1) {
    for (const arm of ['rule-disabled', 'rule-enabled']) {
      const runDir = join(harmDir, `t${String(i).padStart(2, '0')}`, `${arm}-1`);
      mkdirSync(runDir, { recursive: true });
      writeFileSync(join(runDir, 'result.json'), JSON.stringify({
        task: `t${String(i).padStart(2, '0')}`,
        arm,
        repeat: 1,
        pass: arm === 'rule-disabled' ? i <= 10 : i <= 2,
        costUsd: 0.05,
        turns: 10,
        exitReason: 'completed',
        disabledRules: arm === 'rule-disabled' ? ['bad-rule'] : [],
        activeRuleIds: arm === 'rule-enabled' ? ['edit-mismatch', 'bad-rule'] : ['edit-mismatch'],
        otherRulesSignature: 'sig-harm',
      }));
    }
  }
  const harmAnalysis = analyzeAbResults(harmDir, { resamples: 500, maxCppRatio: 1.1 });
  assert.equal(harmAnalysis.primary_comparison.verdict, 'harm');

  const retireDir = join(root, 'retire-study');
  for (let i = 1; i <= 80; i += 1) {
    for (const arm of ['rule-disabled', 'rule-enabled']) {
      const runDir = join(retireDir, `t${String(i).padStart(2, '0')}`, `${arm}-1`);
      mkdirSync(runDir, { recursive: true });
      writeFileSync(join(runDir, 'result.json'), JSON.stringify({
        task: `t${String(i).padStart(2, '0')}`,
        arm,
        repeat: 1,
        pass: i <= 50, // every task ties, on enough tasks to retire
        costUsd: 0.05,
        turns: 10,
        exitReason: 'completed',
        disabledRules: arm === 'rule-disabled' ? ['noop-rule'] : [],
        activeRuleIds: arm === 'rule-enabled' ? ['edit-mismatch', 'noop-rule'] : ['edit-mismatch'],
        otherRulesSignature: 'sig-retire',
      }));
    }
  }
  const retireAnalysis = analyzeAbResults(retireDir, { resamples: 500, maxCppRatio: 1.1 });
  assert.equal(retireAnalysis.primary_comparison.verdict, 'retire_no_practical_benefit');
});

// ============================================================================
// Private-Pack Candidate Provenance in scripts/ab.mjs
// ============================================================================

function makePrivateTeamPack({
  packId = 'acme-team-rules',
  version = '0.2.0',
  rules,
  disabledRules = undefined,
  includeDigest = true,
  layer = 'team',
} = {}) {
  const pack = {
    schema_version: SCHEMA_VERSIONS.RULE_PACK,
    pack_id: packId,
    layer,
    version,
    owner: 'acme-team',
    description: 'Private team candidate pack for offline A/B provenance tests.',
    ...(disabledRules ? { disabled_rules: disabledRules } : {}),
    rules: rules ?? [
      {
        id: 'migration-needs-rollback',
        pack: layer,
        description: 'Remind engineers to verify migration rollback after editing migrations.',
        when: {
          event: 'tool_result',
          role: 'build',
          tool: ['edit', 'write'],
          path: 'db/migrations/**',
          detector: 'edit_applied',
        },
        do: {
          tell: 'Run the migration up and down in a disposable test database and inspect the result.',
        },
        expect: {
          detector: 'executed',
          within_turns: 3,
        },
        limit: {
          per_session: 1,
        },
        tags: ['team', 'database', 'migration'],
      },
    ],
  };
  if (includeDigest) {
    pack.digest = computePackDigest(pack);
  }
  return pack;
}

function makeOverrideUseEditToolsRule(tell = 'Team override: always use native edit tools for source files.') {
  return {
    id: 'use-edit-tools',
    pack: 'team',
    description: 'Private team override of the bundled universal use-edit-tools rule.',
    when: {
      event: 'tool_result',
      role: 'build',
      tool: ['bash'],
      detector: 'shell_rewrote_source',
    },
    do: {
      tell,
    },
    expect: {
      detector: 'native_edit',
      within_turns: 5,
    },
    limit: {
      cooldown_turns: 2,
    },
    tags: ['team', 'edit'],
  };
}

function writeRealActivationFakePi(fakePiPath, logFile) {
  const packsUrl = new URL('../src/packs/index.mjs', import.meta.url).href;
  const localFilesUrl = new URL('../src/packs/local-files.mjs', import.meta.url).href;
  const detectorsUrl = new URL('../src/detectors/index.mjs', import.meta.url).href;
  const piAdapterUrl = new URL('../src/adapters/pi/index.mjs', import.meta.url).href;

  writeFileSync(
    fakePiPath,
    `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createTrustStore, discoverPacks, resolvePacks } from ${JSON.stringify(packsUrl)};
import { parseConfigText } from ${JSON.stringify(localFilesUrl)};
import { createDefaultRegistry } from ${JSON.stringify(detectorsUrl)};
import { buildPiAdapterCapabilities } from ${JSON.stringify(piAdapterUrl)};

const args = process.argv.slice(2);
const model = args[args.indexOf('--model') + 1];
const stateDir = process.env.MODULATOR_STATE_DIR || null;
const userConfig = process.env.MODULATOR_USER_CONFIG;
const disableEnv = userConfig ? parseConfigText(readFileSync(userConfig, 'utf8')).disabled_rules.join(',') : null;
const silentEnv = process.env.PI_MODULATOR_SILENT_RULES || null;

if (stateDir) {
  appendFileSync(stateDir + '/ab-build.jsonl', '{"type":"activated"}\\n');
}

const registry = createDefaultRegistry();
const trustStore = createTrustStore({ stateDir: stateDir || undefined });
const candidatePackFile = process.env.PI_MODULATOR_AB_CANDIDATE_PACK;
const discovered = discoverPacks({
  repoPath: process.cwd(), registry, includeFailedTeamPacks: true,
  extraPackPaths: candidatePackFile ? [candidatePackFile] : [],
});
const resolution = resolvePacks(discovered.packs, {
  registry,
  capabilities: buildPiAdapterCapabilities(),
  trustStore,
  repoPath: process.cwd(),
  interactive: false,
  disabledRules: [...(discovered.config?.disabled_rules ?? []), ...(disableEnv?.split(',') ?? [])],
  model,
});

const activeById = Object.fromEntries(
  resolution.activeRules.map(r => [r.rule.id, {
    pack_id: r.pack_id,
    pack_layer: r.pack_layer,
    pack_version: r.pack_version,
    pack_digest: r.pack_digest,
    tell: r.rule.do?.tell ?? null,
  }]),
);

appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({
  cwd: process.cwd(),
  stateDir,
  trustStorePath: trustStore.storePath,
  disableEnv,
  silentEnv,
  discoveredOk: discovered.ok,
  resolutionOk: resolution.ok,
  loadedTeamPacks: resolution.packs.filter(p => p.layer === 'team'),
  activeById,
  hasPackInCheckout: existsSync('.modulator/pack.json'),
}) + '\\n');

writeFileSync('src/app.mjs', 'export const migrated = true;\\n');
console.log(JSON.stringify({
  type: 'message_end',
  message: {
    role: 'assistant',
    content: [{ type: 'toolCall', id: 'e1', name: 'edit', arguments: { path: 'src/app.mjs' } }],
    usage: { input: 100, output: 20, cacheRead: 40, cacheWrite: 0, cost: { total: 0.004 } },
  },
}));
console.log(JSON.stringify({ type: 'turn_end' }));
`,
    { mode: 0o755 },
  );
}

test('ab.mjs private-pack: CLI options, digest normalization, and loadVerifiedCandidatePack fail closed', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-cand-opts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const validPack = makePrivateTeamPack();
  const packPath = join(root, 'candidate-pack.json');
  writeFileSync(packPath, `${JSON.stringify(validPack, null, 2)}\n`, 'utf8');

  // 1. CLI parsing & auto-inference to v2 with both prefixed and bare 64-hex digests
  const bareHex = validPack.digest.slice('sha256:'.length).toUpperCase();
  assert.equal(normalizeCandidateDigest(bareHex), validPack.digest);
  assert.equal(normalizeCandidateDigest(validPack.digest), validPack.digest);
  assert.equal(normalizeCandidateDigest(null), null);
  assert.throws(() => normalizeCandidateDigest('  '), /Invalid --candidate-digest/);
  assert.throws(() => validateRunOptions({ tasks: 't', model: 'a/b', 'candidate-pack': '' }), /nonempty path/);
  assert.throws(() => normalizeCandidateDigest('not-a-digest'), /Invalid --candidate-digest/);

  const parsed = validateRunOptions(parseAbArgs([
    'run',
    '--tasks', 'tasks.json',
    '--model', 'deepseek/deepseek-flash',
    '--disable-rule', 'migration-needs-rollback',
    '--candidate-pack', packPath,
    '--candidate-digest', bareHex,
  ]).values);
  assert.equal(parsed.engine, 'v2');
  assert.deepEqual(parsed.arms, ['rule-disabled', 'rule-enabled']);
  assert.equal(parsed.candidatePack, packPath);
  assert.equal(parsed.candidateDigest, validPack.digest);

  // Conflict checks
  const req = { tasks: 'tasks.json', model: 'deepseek/deepseek-flash' };
  assert.throws(
    () => validateRunOptions({ ...req, 'candidate-digest': validPack.digest }),
    /--candidate-digest requires --candidate-pack/,
  );
  assert.throws(
    () => validateRunOptions({ ...req, 'candidate-pack': join(root, 'missing.json') }),
    /--candidate-pack file does not exist/,
  );
  assert.throws(
    () => validateRunOptions({ ...req, engine: 'v1', 'candidate-pack': packPath }),
    /require --engine v2/,
  );

  // 2. loadVerifiedCandidatePack succeeds on valid pack + matching digest
  const verified = loadVerifiedCandidatePack(packPath, { expectedDigest: validPack.digest });
  assert.equal(verified.packId, 'acme-team-rules');
  assert.equal(verified.layer, 'team');
  assert.equal(verified.digest, validPack.digest);
  assert.deepEqual(verified.ruleIds, ['migration-needs-rollback']);

  // 3. Fail closed on tampered --candidate-digest mismatch
  const wrongDigest = `sha256:${'0'.repeat(64)}`;
  assert.throws(
    () => loadVerifiedCandidatePack(packPath, { expectedDigest: wrongDigest }),
    /digest mismatch/,
  );

  // 4. Fail closed on tampered embedded pack.digest
  const tamperedPackPath = join(root, 'tampered-embedded.json');
  writeFileSync(tamperedPackPath, JSON.stringify({ ...validPack, digest: wrongDigest }, null, 2));
  assert.throws(
    () => loadVerifiedCandidatePack(tamperedPackPath),
    /digest mismatch/,
  );

  // 5. Fail closed on privilege expansion key
  const privPackPath = join(root, 'priv-pack.json');
  const privPack = makePrivateTeamPack({ includeDigest: false });
  privPack.bypass_approval = true;
  writeFileSync(privPackPath, JSON.stringify(privPack, null, 2));
  assert.throws(
    () => loadVerifiedCandidatePack(privPackPath),
    /bypass_approval|privilege/,
  );

  // 6. Fail closed on non-team layer
  const universalPackPath = join(root, 'universal-pack.json');
  const universalPack = makePrivateTeamPack({ layer: 'universal' });
  writeFileSync(universalPackPath, JSON.stringify(universalPack, null, 2));
  assert.throws(
    () => loadVerifiedCandidatePack(universalPackPath),
    /expected pack layer "team"/,
  );

  // 7. Fail closed on unregistered detector
  const badDetectorPath = join(root, 'bad-detector.json');
  const badDetectorPack = makePrivateTeamPack({
    rules: [{
      ...validPack.rules[0],
      when: { ...validPack.rules[0].when, detector: 'totally_unregistered_detector' },
    }],
  });
  writeFileSync(badDetectorPath, JSON.stringify(badDetectorPack, null, 2));
  assert.throws(
    () => loadVerifiedCandidatePack(badDetectorPath),
    /detector|validation/,
  );
});

test('ab.mjs private-pack E2E: brand-new private team rule runs with isolated trust store, verified team provenance, and zero candidate.patch leakage', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-priv-new-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const repo = join(root, 'starter');
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src/app.mjs'), 'export const migrated = false;\n');

  const candidatePack = makePrivateTeamPack();
  const candidatePackPath = join(root, 'staged', 'candidate-pack.json');
  mkdirSync(join(root, 'staged'), { recursive: true });
  writeFileSync(candidatePackPath, `${JSON.stringify(candidatePack, null, 2)}\n`, 'utf8');

  const piLog = join(root, 'pi-calls.jsonl');
  const fakePi = join(root, 'fake-pi-real-activation.mjs');
  writeRealActivationFakePi(fakePi, piLog);

  const tasksFile = join(root, 'tasks.json');
  writeFileSync(tasksFile, JSON.stringify({
    tasks: [{
      name: 'migration-task',
      role: 'build',
      repo: './starter',
      prompt: 'Update migration',
      check: 'node -e "process.exit(require(\'fs\').readFileSync(\'src/app.mjs\', \'utf8\').includes(\'migrated = true\') ? 0 : 1)"',
    }],
  }));

  const fakeXdgState = join(root, 'fake-global-xdg-state');
  mkdirSync(fakeXdgState, { recursive: true });
  const outDir = join(root, 'out');

  execFileSync(process.execPath, [
    AB_SCRIPT, 'run',
    '--tasks', tasksFile,
    '--model', 'deepseek/deepseek-flash',
    '--arms', 'rule-disabled,rule-silent,rule-enabled',
    '--disable-rule', 'migration-needs-rollback',
    '--silent-rule', 'migration-needs-rollback',
    '--candidate-pack', candidatePackPath,
    '--candidate-digest', candidatePack.digest,
    '--pi', fakePi,
    '--out', outDir,
  ], {
    encoding: 'utf8',
    env: { ...process.env, XDG_STATE_HOME: fakeXdgState },
  });

  // Global user trust store MUST remain completely untouched!
  assert.equal(existsSync(join(fakeXdgState, 'modulator', 'trust-store.json')), false);
  assert.equal(existsSync(join(fakeXdgState, 'pi-modulator', 'trust-store.json')), false);

  const calls = readFileSync(piLog, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(calls.length, 3); // rule-disabled, rule-silent, rule-enabled
  const [disCall, silCall, enCall] = calls;

  // All 3 arms ran with isolated per-run trust stores inside their own v2-state/ directory
  for (const [armName, call] of [['rule-disabled', disCall], ['rule-silent', silCall], ['rule-enabled', enCall]]) {
    assert.equal(call.discoveredOk, true, `${armName} discovery must succeed`);
    assert.equal(call.resolutionOk, true, `${armName} resolution must succeed`);
    assert.equal(call.hasPackInCheckout, false, `${armName} must not show the model the candidate pack`);
    assert.equal(call.trustStorePath, join(outDir, 'migration-task', `${armName}-1`, 'v2-state', 'trust-store.json'));
    assert.equal(existsSync(call.trustStorePath), true);
    const trustJson = JSON.parse(readFileSync(call.trustStorePath, 'utf8'));
    const entries = Object.values(trustJson.approvals);
    assert.equal(entries.length, 1, 'Isolated trust store must approve ONLY the exact candidate pack');
    assert.equal(entries[0].pack_id, candidatePack.pack_id);
    assert.equal(entries[0].digest, candidatePack.digest);
    assert.equal(call.loadedTeamPacks.length, 1);
    assert.equal(call.loadedTeamPacks[0].status, 'loaded');
    assert.equal(call.loadedTeamPacks[0].digest, candidatePack.digest);
  }

  // Provenance in real Pi activation: active in rule-enabled & rule-silent, disabled in rule-disabled
  assert.equal(disCall.activeById['migration-needs-rollback'], undefined);
  assert.deepEqual(enCall.activeById['migration-needs-rollback'], {
    pack_id: candidatePack.pack_id,
    pack_layer: 'team',
    pack_version: candidatePack.version,
    pack_digest: candidatePack.digest,
    tell: candidatePack.rules[0].do.tell,
  });
  assert.deepEqual(silCall.activeById['migration-needs-rollback'], enCall.activeById['migration-needs-rollback']);
  assert.equal(silCall.silentEnv, 'migration-needs-rollback');

  // Result metadata & paired integrity
  const enRes = JSON.parse(readFileSync(join(outDir, 'migration-task', 'rule-enabled-1', 'result.json'), 'utf8'));
  const disRes = JSON.parse(readFileSync(join(outDir, 'migration-task', 'rule-disabled-1', 'result.json'), 'utf8'));
  const silRes = JSON.parse(readFileSync(join(outDir, 'migration-task', 'rule-silent-1', 'result.json'), 'utf8'));

  assert.equal(enRes.pass, true);
  assert.equal(disRes.pass, true);
  assert.equal(JSON.stringify(enRes).includes(candidatePackPath), false);
  assert.equal(enRes.candidatePack.packId, candidatePack.pack_id);
  assert.equal(enRes.candidatePack.packDigest, candidatePack.digest);
  assert.equal(enRes.candidateRuleProvenance['migration-needs-rollback'].packLayer, 'team');
  assert.equal(enRes.candidateRuleProvenance['migration-needs-rollback'].packDigest, candidatePack.digest);
  assert.equal(enRes.candidateRuleProvenance['migration-needs-rollback'].status, 'active');
  assert.equal(disRes.candidateRuleProvenance['migration-needs-rollback'].status, 'disabled');
  assert.equal(disRes.candidateRuleProvenance['migration-needs-rollback'].packDigest, candidatePack.digest);
  assert.equal(silRes.candidateRuleProvenance['migration-needs-rollback'].status, 'silent');
  assert.ok(enRes.activeRuleIds.includes('migration-needs-rollback'));
  assert.ok(!disRes.activeRuleIds.includes('migration-needs-rollback'));
  assert.ok(!silRes.activeRuleIds.includes('migration-needs-rollback'));
  assert.equal(enRes.otherRulesSignature, disRes.otherRulesSignature);
  assert.equal(enRes.otherRulesSignature, silRes.otherRulesSignature);

  // Zero leakage of .modulator/pack.json or .modulator/config.json into candidate.patch!
  for (const armName of ['rule-disabled', 'rule-silent', 'rule-enabled']) {
    const patch = readFileSync(join(outDir, 'migration-task', `${armName}-1`, 'candidate.patch'), 'utf8');
    assert.ok(patch.includes('+export const migrated = true;'));
    assert.ok(!patch.includes('.modulator/pack.json'), `${armName} candidate.patch leaked .modulator/pack.json`);
    assert.ok(!patch.includes('.modulator/config.json'), `${armName} candidate.patch leaked .modulator/config.json`);
  }

  // Paired analyzer confirms rule toggle integrity cleanly
  const analysis = analyzeAbResults(outDir, { resamples: 200 });
  assert.equal(analysis.primary_comparison.candidate_rule_id, 'migration-needs-rollback');
  assert.equal(analysis.primary_comparison.integrity.ok, true);
  disRes.candidatePack.packDigest = 'sha256:' + '0'.repeat(64);
  writeFileSync(join(outDir, 'migration-task', 'rule-disabled-1', 'result.json'), JSON.stringify(disRes));
  assert.throws(() => analyzeAbResults(outDir), /Mixed candidate packs/);
});

test('ab.mjs private-pack E2E: private override of bundled rule resolves exact candidate digest and fails closed without --candidate-pack', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-priv-override-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const overrideTell = 'Team override: never use bash heredocs; edit files with the native edit tool.';
  const overridePack = makePrivateTeamPack({
    packId: 'acme-override-pack',
    rules: [makeOverrideUseEditToolsRule(overrideTell)],
  });

  // Create a git-backed starter repo that already commits .modulator/pack.json overriding bundled `use-edit-tools`!
  const repo = join(root, 'starter-git');
  mkdirSync(join(repo, 'src'), { recursive: true });
  mkdirSync(join(repo, '.modulator'), { recursive: true });
  writeFileSync(join(repo, 'src/app.mjs'), 'export const migrated = false;\n');
  writeFileSync(join(repo, '.modulator/pack.json'), `${JSON.stringify(overridePack, null, 2)}\n`, 'utf8');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-q', '-m', 'init with team override pack'], { cwd: repo });

  const piLog = join(root, 'pi-calls.jsonl');
  const fakePi = join(root, 'fake-pi-override.mjs');
  writeRealActivationFakePi(fakePi, piLog);

  const tasksFile = join(root, 'tasks.json');
  writeFileSync(tasksFile, JSON.stringify({
    tasks: [{
      name: 'override-task',
      role: 'build',
      repo: './starter-git',
      prompt: 'Edit src/app.mjs',
      check: 'node -e "process.exit(require(\'fs\').readFileSync(\'src/app.mjs\', \'utf8\').includes(\'migrated = true\') ? 0 : 1)"',
    }],
  }));

  // 1. WITHOUT --candidate-pack: MUST FAIL CLOSED before launching ANY Pi subprocess!
  //    Must NOT silently fall back to bundled universal `use-edit-tools`!
  const outNoFlag = join(root, 'out-no-flag');
  const noFlagRun = spawnSync(process.execPath, [
    AB_SCRIPT, 'run',
    '--tasks', tasksFile,
    '--model', 'deepseek/deepseek-flash',
    '--arms', 'rule-disabled,rule-enabled',
    '--disable-rule', 'use-edit-tools',
    '--pi', fakePi,
    '--out', outNoFlag,
  ], { encoding: 'utf8' });
  assert.equal(noFlagRun.status, 1);
  assert.match(noFlagRun.stderr, /unapproved_pack/);
  assert.match(noFlagRun.stderr, /--candidate-pack/);
  assert.equal(existsSync(piLog), false, 'Zero Pi runs may launch when unapproved repo pack shadows target rule');

  // 2. WITH --candidate-pack + --candidate-digest: resolves exact team override (NOT bundled universal)!
  const outWithFlag = join(root, 'out-with-flag');
  execFileSync(process.execPath, [
    AB_SCRIPT, 'run',
    '--tasks', tasksFile,
    '--model', 'deepseek/deepseek-flash',
    '--arms', 'rule-disabled,rule-enabled',
    '--disable-rule', 'use-edit-tools',
    '--candidate-pack', join(repo, '.modulator/pack.json'),
    '--candidate-digest', overridePack.digest,
    '--pi', fakePi,
    '--out', outWithFlag,
  ], { encoding: 'utf8' });

  const calls = readFileSync(piLog, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(calls.length, 2);
  const [disCall, enCall] = calls;

  // rule-enabled resolved the EXACT team override pack digest & text — NOT pathguided-universal!
  assert.deepEqual(enCall.activeById['use-edit-tools'], {
    pack_id: 'acme-override-pack',
    pack_layer: 'team',
    pack_version: overridePack.version,
    pack_digest: overridePack.digest,
    tell: overrideTell,
  });
  // rule-disabled completely disabled use-edit-tools (no fallback to universal!)
  assert.equal(disCall.activeById['use-edit-tools'], undefined);

  const enRes = JSON.parse(readFileSync(join(outWithFlag, 'override-task', 'rule-enabled-1', 'result.json'), 'utf8'));
  const disRes = JSON.parse(readFileSync(join(outWithFlag, 'override-task', 'rule-disabled-1', 'result.json'), 'utf8'));
  assert.equal(enRes.candidateRuleProvenance['use-edit-tools'].packLayer, 'team');
  assert.equal(enRes.candidateRuleProvenance['use-edit-tools'].packId, 'acme-override-pack');
  assert.equal(enRes.candidateRuleProvenance['use-edit-tools'].packDigest, overridePack.digest);
  assert.equal(disRes.candidateRuleProvenance['use-edit-tools'].packLayer, 'team');
  assert.equal(disRes.candidateRuleProvenance['use-edit-tools'].status, 'disabled');
  assert.equal(enRes.otherRulesSignature, disRes.otherRulesSignature);

  const enPatch = readFileSync(join(outWithFlag, 'override-task', 'rule-enabled-1', 'candidate.patch'), 'utf8');
  assert.ok(enPatch.includes('+export const migrated = true;'));
  assert.ok(!enPatch.includes('.modulator/pack.json'));
});

test('ab.mjs private-pack: fails closed before any Pi run on missing target rule, tampered digest, model exclusion, and repo pack conflicts', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-priv-failclosed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const repo = join(root, 'starter');
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src/app.mjs'), 'export const migrated = false;\n');

  const piCalledMarker = join(root, 'pi-was-called');
  const fakePi = join(root, 'fake-pi-should-not-run.mjs');
  writeFileSync(fakePi, `#!/usr/bin/env node\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(piCalledMarker)}, 'called');\nprocess.exit(99);\n`, { mode: 0o755 });

  const tasksFile = join(root, 'tasks.json');
  writeFileSync(tasksFile, JSON.stringify({
    tasks: [{ name: 't1', role: 'build', repo: './starter', prompt: 'Do work', check: 'true' }],
  }));

  // 1. Candidate pack missing the target rule ID (even though `use-edit-tools` exists in bundled universal!)
  const otherPack = makePrivateTeamPack(); // defines only `migration-needs-rollback`
  const otherPackPath = join(root, 'other-pack.json');
  writeFileSync(otherPackPath, JSON.stringify(otherPack, null, 2));

  const missingRuleRun = spawnSync(process.execPath, [
    AB_SCRIPT, 'run',
    '--tasks', tasksFile,
    '--model', 'deepseek/deepseek-flash',
    '--arms', 'rule-disabled,rule-enabled',
    '--disable-rule', 'use-edit-tools',
    '--candidate-pack', otherPackPath,
    '--pi', fakePi,
    '--out', join(root, 'out-missing-rule'),
  ], { encoding: 'utf8' });
  assert.equal(missingRuleRun.status, 1);
  assert.match(missingRuleRun.stderr, /does not define target rule "use-edit-tools"/);
  assert.equal(existsSync(piCalledMarker), false);

  // 2. Tampered --candidate-digest fails before launching Pi
  const badDigestRun = spawnSync(process.execPath, [
    AB_SCRIPT, 'run',
    '--tasks', tasksFile,
    '--model', 'deepseek/deepseek-flash',
    '--arms', 'rule-disabled,rule-enabled',
    '--disable-rule', 'migration-needs-rollback',
    '--candidate-pack', otherPackPath,
    '--candidate-digest', `sha256:${'f'.repeat(64)}`,
    '--pi', fakePi,
    '--out', join(root, 'out-bad-digest'),
  ], { encoding: 'utf8' });
  assert.equal(badDigestRun.status, 1);
  assert.match(badDigestRun.stderr, /digest mismatch/);
  assert.equal(existsSync(piCalledMarker), false);

  // 3. Candidate rule excluded by when.model.exclude fails before launching Pi
  const excludedPack = makePrivateTeamPack({
    rules: [{
      ...otherPack.rules[0],
      when: { ...otherPack.rules[0].when, model: { exclude: ['deepseek-flash'] } },
    }],
  });
  const excludedPackPath = join(root, 'excluded-pack.json');
  writeFileSync(excludedPackPath, JSON.stringify(excludedPack, null, 2));
  const modelExcludedRun = spawnSync(process.execPath, [
    AB_SCRIPT, 'run',
    '--tasks', tasksFile,
    '--model', 'deepseek/deepseek-flash',
    '--arms', 'rule-disabled,rule-enabled',
    '--disable-rule', 'migration-needs-rollback',
    '--candidate-pack', excludedPackPath,
    '--pi', fakePi,
    '--out', join(root, 'out-excluded'),
  ], { encoding: 'utf8' });
  assert.equal(modelExcludedRun.status, 1);
  assert.match(modelExcludedRun.stderr, /Candidate rule is inactive or unknown: migration-needs-rollback/);
  assert.equal(existsSync(piCalledMarker), false);

  // 4. Task repo with an unrelated .modulator/pack.json (different pack_id) fails closed
  const unrelatedRepo = join(root, 'unrelated-repo');
  mkdirSync(join(unrelatedRepo, '.modulator'), { recursive: true });
  const unrelatedExisting = makePrivateTeamPack({ packId: 'existing-other-team' });
  writeFileSync(join(unrelatedRepo, '.modulator/pack.json'), JSON.stringify(unrelatedExisting, null, 2));
  const unrelatedTasks = join(root, 'unrelated-tasks.json');
  writeFileSync(unrelatedTasks, JSON.stringify({
    tasks: [{ name: 't-conflict', role: 'build', repo: './unrelated-repo', prompt: 'Do work', check: 'true' }],
  }));
  const conflictRun = spawnSync(process.execPath, [
    AB_SCRIPT, 'run',
    '--tasks', unrelatedTasks,
    '--model', 'deepseek/deepseek-flash',
    '--arms', 'rule-disabled,rule-enabled',
    '--disable-rule', 'migration-needs-rollback',
    '--candidate-pack', otherPackPath,
    '--pi', fakePi,
    '--out', join(root, 'out-conflict'),
  ], { encoding: 'utf8' });
  assert.equal(conflictRun.status, 1);
  assert.match(conflictRun.stderr, /unrelated \.modulator\/pack\.json/);
  assert.equal(existsSync(piCalledMarker), false);

  // 5. Same pack_id dropping existing repo rules fails closed, while preserving existing rules + adding candidate succeeds!
  const repoSameId = join(root, 'repo-same-id');
  mkdirSync(join(repoSameId, '.modulator'), { recursive: true });
  const existingRule = makeOverrideUseEditToolsRule('Keep existing repo rule.');
  const baseRepoPack = makePrivateTeamPack({ packId: 'acme-team-rules', rules: [existingRule] });
  writeFileSync(join(repoSameId, '.modulator/pack.json'), JSON.stringify(baseRepoPack, null, 2));

  const stateDir = join(root, 'stage-state');
  const trustStore = createTrustStore({ stateDir });
  const verifiedOmitted = loadVerifiedCandidatePack(otherPackPath); // same pack_id, missing `use-edit-tools`
  assert.throws(
    () => stageCandidatePack(repoSameId, verifiedOmitted, { trustStore }),
    /omits existing rule\(s\).*use-edit-tools/,
  );

  // Superset candidate pack (same pack_id, preserves `use-edit-tools` + adds `migration-needs-rollback`) succeeds!
  const supersetPack = makePrivateTeamPack({
    packId: 'acme-team-rules',
    rules: [existingRule, otherPack.rules[0]],
  });
  const supersetPath = join(root, 'superset-pack.json');
  writeFileSync(supersetPath, JSON.stringify(supersetPack, null, 2));
  const verifiedSuperset = loadVerifiedCandidatePack(supersetPath);
  const staged = stageCandidatePack(repoSameId, verifiedSuperset, { trustStore });
  assert.equal(staged.digest, supersetPack.digest);
  const inv = computeArmRuleInventory({
    arm: 'rule-enabled',
    workDir: repoSameId,
    disableRules: ['migration-needs-rollback'],
    candidateRuleIds: ['migration-needs-rollback'],
    model: 'deepseek/deepseek-flash',
    trustStore,
    candidatePack: verifiedSuperset,
  });
  assert.ok(inv.activeRuleIds.includes('use-edit-tools'));
  assert.ok(inv.activeRuleIds.includes('migration-needs-rollback'));
  assert.equal(inv.candidateRuleProvenance['migration-needs-rollback'].packLayer, 'team');
  assert.equal(inv.candidateRuleProvenance['migration-needs-rollback'].packDigest, supersetPack.digest);

  const malformed = { ...supersetPack, rules: [null] };
  const repoFile = join(repoSameId, '.modulator/pack.json');
  writeFileSync(repoFile, JSON.stringify(malformed));
  assert.throws(() => stageCandidatePack(repoSameId, verifiedSuperset, { trustStore }), /invalid .*pack.json/);
  assert.deepEqual(JSON.parse(readFileSync(repoFile, 'utf8')), malformed);

  // 6. Symlinked .modulator/pack.json and conflicting .modulator/rules.json fail closed
  const symRepo = join(root, 'sym-repo');
  mkdirSync(join(symRepo, '.modulator'), { recursive: true });
  symlinkSync(otherPackPath, join(symRepo, '.modulator/pack.json'));
  assert.throws(
    () => stageCandidatePack(symRepo, verifiedOmitted, { trustStore }),
    /linked/,
  );

  const rulesJsonRepo = join(root, 'rules-json-repo');
  mkdirSync(join(rulesJsonRepo, '.modulator'), { recursive: true });
  writeFileSync(join(rulesJsonRepo, '.modulator/rules.json'), JSON.stringify([existingRule]));
  assert.throws(
    () => stageCandidatePack(rulesJsonRepo, verifiedOmitted, { trustStore }),
    /\.modulator\/rules\.json/,
  );

  // 7. --keep mode keeps isolated v2-state/trust-store.json outside work/ and works with p0-stock,p2-default-pack
  const keepLog = join(root, 'keep-calls.jsonl');
  const keepFakePi = join(root, 'fake-pi-keep.mjs');
  writeRealActivationFakePi(keepFakePi, keepLog);
  const outKeep = join(root, 'out-keep');
  execFileSync(process.execPath, [
    AB_SCRIPT, 'run',
    '--tasks', tasksFile,
    '--model', 'deepseek/deepseek-flash',
    '--arms', 'p0-stock,p2-default-pack',
    '--candidate-pack', otherPackPath,
    '--candidate-digest', otherPack.digest,
    '--keep',
    '--pi', keepFakePi,
    '--out', outKeep,
  ], { encoding: 'utf8' });
  const keepCalls = readFileSync(keepLog, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(keepCalls.length, 2);
  assert.deepEqual(keepCalls.map(call => call.hasPackInCheckout), [false, false]);
  assert.equal(keepCalls[1].activeById['migration-needs-rollback'].pack_digest, otherPack.digest);
  assert.equal(existsSync(join(outKeep, 't1', 'p2-default-pack-1', 'work', '.modulator', 'pack.json')), false);
  assert.equal(existsSync(join(outKeep, 't1', 'p2-default-pack-1', 'v2-state', 'candidate-pack.json')), false);
  assert.equal(existsSync(join(outKeep, 't1', 'p2-default-pack-1', 'v2-state', 'trust-store.json')), true);
  const keepPatch = readFileSync(join(outKeep, 't1', 'p2-default-pack-1', 'candidate.patch'), 'utf8');
  assert.ok(!keepPatch.includes('.modulator/pack.json'));
});

// node --test --test-name-pattern='candidate pack is hidden' test/ab.test.mjs
test('ab.mjs private-pack E2E: the candidate pack is hidden from the model in every arm and stage', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-hidden-pack-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });

  // The repository commits an earlier version of the pack, and also the candidate under another name.
  const repo = join(root, 'tasks', 'starter');
  mkdirSync(join(repo, '.modulator'), { recursive: true });
  mkdirSync(join(repo, 'rules'));
  const candidate = makePrivateTeamPack();
  const { tell } = candidate.rules[0].do;
  writeFileSync(join(repo, 'app.mjs'), 'export default 1;\n');
  writeFileSync(join(repo, '.modulator/pack.json'), JSON.stringify(makePrivateTeamPack({ version: '0.0.1' })));
  const committedPack = join(repo, 'rules/candidate.json');
  writeFileSync(committedPack, JSON.stringify(candidate));
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'init');
  const outsidePack = join(root, 'staged', 'pack.json');
  mkdirSync(join(root, 'staged'));
  writeFileSync(outsidePack, JSON.stringify(candidate));

  const tasksFile = join(root, 'tasks', 'tasks.json');
  writeFileSync(tasksFile, JSON.stringify({ tasks: [{ name: 'hidden', repo, prompt: 'Do work', check: 'true' }] }));
  const piLog = join(root, 'calls.jsonl');
  const fakePi = join(root, 'fake-pi.mjs');
  // Load the pack as the extension does. Then look where a model can look.
  writeFileSync(fakePi, `#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, rmSync } from 'node:fs';
const { PI_MODULATOR_AB_CANDIDATE_PACK: file, MODULATOR_STATE_DIR: state, PI_MODULATOR_AB_STAGE: stage } = process.env;
const loaded = file ? JSON.parse(readFileSync(file, 'utf8')).digest : null;
if (file) rmSync(file);
if (state) appendFileSync(state + '/ab-' + stage + '.jsonl', '{"type":"activated"}\\n');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
appendFileSync(${JSON.stringify(piLog)}, JSON.stringify({
  loaded, stage, tree: git('ls-tree', '-r', 'HEAD'),
  leaked: git('cat-file', '--batch-all-objects', '--batch').includes(${JSON.stringify(tell)}) ||
    git('ls-files', '--others').length > 0,
}) + '\\n');
const content = [{ type: 'text', text: '{"verdict":"pass","findings":[],"summary":"ok"}' }];
if (process.env.READ_PACK) content.unshift({ type: 'toolCall', id: 'r', name: 'read', arguments: { path: process.env.READ_PACK } });
console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', content, stopReason: 'stop', usage: { cost: { total: 0 } } } }));
`, { mode: 0o755 });

  const run = (out, args, env = {}) => {
    rmSync(piLog, { force: true });
    const stdout = execFileSync(process.execPath, [
      AB_SCRIPT, 'run', '--tasks', tasksFile, '--model', 'deepseek/deepseek-flash', '--pi', fakePi, '--out', join(root, out), ...args,
    ], { encoding: 'utf8', env: { ...process.env, ...env } });
    return { stdout, calls: readFileSync(piLog, 'utf8').trim().split('\n').map(line => JSON.parse(line)) };
  };

  const { calls } = run('out', ['--arms', 'p0-stock,t0-none,t2-trigger', '--candidate-pack', committedPack]);
  assert.deepEqual(calls.map(call => call.leaked), [false, false, false]);
  assert.deepEqual(calls.map(call => call.loaded), [null, candidate.digest, candidate.digest]);
  assert.equal(new Set(calls.map(call => call.tree)).size, 1, 'Every arm must start from the same files');
  assert.ok(existsSync(committedPack) && existsSync(join(repo, '.modulator/pack.json')), 'The source repository must stay as it is');

  // Each later stage starts Pi again and needs the pack again.
  const staged = run('out-stages', [
    '--arms', 'rule-enabled', '--disable-rule', candidate.rules[0].id, '--review-repair', '--candidate-pack', committedPack,
  ]);
  assert.deepEqual(staged.calls.map(call => [call.stage, call.loaded, call.leaked]), [
    ['build', candidate.digest, false], ['review', candidate.digest, false],
  ]);

  // The process arguments of the runner name the original file.
  const read = run('out-read', ['--arms', 't0-none', '--candidate-pack', outsidePack], { READ_PACK: outsidePack });
  assert.match(read.stdout, /CONTAMINATED: 1/);
  const result = JSON.parse(readFileSync(join(root, 'out-read/hidden/t0-none-1/result.json'), 'utf8'));
  assert.equal(result.pass, false);
  assert.deepEqual(result.contaminationAudit.suspiciousCalls, [{ tool: 'read', reason: 'references candidate_pack' }]);
});

// node --test --test-name-pattern='candidate symlink' test/ab.test.mjs
test('ab.mjs private-pack: stock omits a candidate symlink and flags reads of its target', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-link-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tasks = join(root, 'tasks');
  const repo = join(tasks, 'starter');
  mkdirSync(repo, { recursive: true });
  writeFileSync(join(repo, 'app.mjs'), 'export default 1;');
  const target = join(root, 'private.json');
  const link = join(repo, 'candidate.json');
  writeFileSync(target, JSON.stringify(makePrivateTeamPack()));
  symlinkSync(target, link);
  const tasksFile = join(tasks, 'tasks.json');
  writeFileSync(tasksFile, JSON.stringify({ tasks: [{ name: 'alias', repo, prompt: 'Do work', check: 'true' }] }));
  const fakePi = join(root, 'pi.mjs');
  writeFileSync(fakePi, `#!/usr/bin/env node
const content = [{ type: 'toolCall', id: 'r', name: 'read', arguments: { path: ${JSON.stringify(target)} } }];
console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', content, stopReason: 'stop' } }));
`, { mode: 0o755 });
  execFileSync(process.execPath, [
    AB_SCRIPT, 'run', '--tasks', tasksFile, '--model', 'test/fake', '--pi', fakePi, '--out', join(root, 'out'),
    '--keep', '--arms', 'p0-stock', '--candidate-pack', link,
  ]);
  const dir = join(root, 'out/alias/p0-stock-1');
  assert.ok(existsSync(link), 'preserve the original link and its target');
  assert.ok(!readdirSync(join(dir, 'work')).includes('candidate.json'));
  const result = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'));
  assert.equal(result.pass, false);
  assert.deepEqual(result.contaminationAudit.suspiciousCalls, [{ tool: 'read', reason: 'references candidate_pack' }]);
});

// node --test --test-name-pattern='preflight stops an arm' test/ab.test.mjs
test('ab.mjs private-pack: preflight stops an arm in which no candidate rule can fire and warns when some cannot', t => {
  const root = mkdtempSync(join(tmpdir(), 'pi-ab-idle-pack-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const [result] = makePrivateTeamPack().rules;
  const rule = (id, when, tell = result.do.tell) => ({
    ...result, id, when: { ...result.when, ...when }, do: { tell }, expect: undefined,
  });
  const call = rule('before-edit', { event: 'tool_call', detector: undefined });
  const live = rule('live-facts', {}, 'The file now has {current}.');
  const reviewOnly = rule('review-only', { role: 'review' });

  const warnings = t.mock.method(console, 'error', () => {});
  const preflight = (arms, rules, options = {}) => {
    const packPath = join(root, 'pack.json');
    writeFileSync(packPath, JSON.stringify(makePrivateTeamPack({ rules })));
    warnings.mock.resetCalls();
    preflightV2Runs({
      opts: validateRunOptions({ tasks: 't', model: 'deepseek/deepseek-flash', arms, 'candidate-pack': packPath, ...options }),
      tasks: [{ name: 'build-task', repo, role: 'build' }],
    });
    return warnings.mock.calls.map(({ arguments: [text] }) => text).join('\n');
  };

  assert.throws(() => preflight('t0-none,t2-trigger', [call, live, reviewOnly]), error => {
    assert.match(error.message, /No rule under test .* can fire in t2-trigger/);
    assert.match(error.message, /before-edit \(it runs on tool_call/);
    assert.match(error.message, /live-facts \(its message contains live values/);
    assert.match(error.message, /review-only \(it runs only in the role review\)/);
    return true;
  });
  assert.match(preflight('t0-none,t2-trigger', [result, call]), /cannot fire in t2-trigger on build-task: before-edit/);
  assert.equal(preflight('t0-none,t2-trigger', [result]), '');

  assert.throws(() => preflight('t2-trigger', [result], { tools: 'read' }), /--tools excludes every matching tool .*edit, write/);
  assert.throws(() => preflight('t2-trigger', [result], { tools: '-edit,-write' }), /--tools excludes/);
  assert.equal(preflight('t2-trigger', [result], { tools: 'read,ed*' }), '');
  assert.equal(preflight('t2-trigger', [result], { tools: '-edit,-write,+write' }), '');

  // Other arms use every event, so only the role leaves these rules out.
  assert.equal(preflight('p0-stock,p1-rules-only', [call, live]), '');
  assert.throws(() => preflight('p0-stock,p1-rules-only', [reviewOnly]), /can fire in p1-rules-only: review-only/);
  const single = { 'disable-rule': 'review-only' };
  assert.throws(() => preflight('rule-disabled,rule-enabled', [result, reviewOnly], single), /can fire in rule-enabled: review-only/);
  assert.equal(preflight('rule-disabled,rule-enabled', [result, reviewOnly], { ...single, 'review-repair': true }), '');
});
