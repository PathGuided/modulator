import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildArmPiInvocation,
  buildRepairPrompt,
  buildReviewPrompt,
  buildRunSchedule,
  buildSummaryData,
  captureCandidatePatch,
  classifyExitReason,
  collectResults,
  computeStageBudget,
  createSeededRng,
  DEFAULT_PARITY_TOOLS,
  detectInfraError,
  extractReviewFindingsForRepair,
  gradeRun,
  hasActionableProductionFinding,
  mergePhaseMetrics,
  normalizeToolsOption,
  parseAbArgs,
  readCheckReport,
  summarizeResults,
  validateRunOptions,
} from '../scripts/ab.mjs';
import {
  computeCacheHitShare,
  INJECTED_BYTES_DEFINITION,
  metricsFromEvents,
  metricsFromJsonl,
  splitActedAndArtifacts,
} from '../src/run-metrics.mjs';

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
  assert.equal(shadowReview.env.MODULATOR_SHADOW, '1');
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
const prompt = process.argv.at(-1);
const review = prompt.includes('fresh-context code review');
if (process.env.PI_MODULATOR_OFF || process.env.MODULATOR_SHADOW || process.env.PI_MODULATOR_SPEC) process.exit(7);
if (!process.argv.includes('--modulator-role') && !prompt.includes(process.env.TEST_SPEC)) process.exit(8);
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
    env: { ...process.env, TEST_SPEC: spec, PI_MODULATOR_OFF: '1', MODULATOR_SHADOW: '1', PI_MODULATOR_SPEC: 'wrong' },
  });
  return collectResults(out);
}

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
