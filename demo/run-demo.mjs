#!/usr/bin/env node
// Zero-API-key Pi Modulator v2 walkthrough (`npm run demo`).
//
// Exercises the real v2 stack at $0 with zero network calls and leaves ~/.pi untouched:
//   - `createDefaultRegistry` (trusted built-in detectors, facts, and transforms)
//   - `discoverPacks`, `createTrustStore`, `resolvePacks`, `formatExplain`
//     (packs/universal/pack.json + packs/stack/typescript-node/pack.json + temp .modulator/ team pack)
//   - `createEngine` + `createPiAdapter` (active vs. silent simulated build session)
//   - `computeScorecard` + `renderScorecardText` (real per-rule funnel & cost tables)
//
// Also exports `loadHostPi()` for Pi CLI smoke and integration tests.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildPiAdapterCapabilities, captureFileExcerpt, createPiAdapter, isPathOutsideCheckout, sha256Prefixed } from '../src/adapters/pi/index.mjs';
import { SCHEMA_VERSIONS, computePackDigest, validateRecord } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { computeScorecard, renderScorecardText } from '../src/eval/index.mjs';
import {
  DEFAULT_BUNDLED_PACKS_DIR,
  createTrustStore,
  discoverPacks,
  enginePackOptions,
  formatExplain,
  resolvePacks,
} from '../src/packs/index.mjs';

function packageImportEntry(pkgDir) {
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  const exp = pkg.exports?.['.'];
  const rel = typeof exp === 'string' ? exp : (exp?.import ?? exp?.default ?? pkg.main ?? 'index.js');
  return pathToFileURL(join(pkgDir, rel)).href;
}

function findHostPiRoot() {
  const candidates = [];
  const pushPiDir = (dir) => {
    if (!dir) return;
    candidates.push(dir, join(dir, 'node_modules', '@earendil-works', 'pi-coding-agent'));
  };
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const piBins = execFileSync(cmd, ['pi'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .trim()
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    for (const piBin of piBins) {
      let dir;
      try {
        dir = dirname(realpathSync(piBin));
      } catch {
        dir = dirname(piBin);
      }
      for (let i = 0; i < 6; i += 1) {
        pushPiDir(dir);
        const parent = dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
    }
  } catch {
    // pi not on PATH; fall back to npm root -g and standard global npm prefixes
  }
  try {
    const globalRoot = (
      process.platform === 'win32'
        ? execFileSync('npm.cmd', ['root', '-g'], { encoding: 'utf8', shell: true, stdio: ['ignore', 'pipe', 'ignore'] })
        : execFileSync('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    ).trim();
    if (globalRoot) candidates.push(join(globalRoot, '@earendil-works', 'pi-coding-agent'));
  } catch {
    // npm unavailable
  }
  if (process.platform === 'win32') {
    if (process.env.NPM_CONFIG_PREFIX) {
      pushPiDir(process.env.NPM_CONFIG_PREFIX);
    }
    if (process.env.APPDATA) {
      pushPiDir(join(process.env.APPDATA, 'npm'));
    }
  }
  for (const dir of candidates) {
    const pkgPath = join(dir, 'package.json');
    if (!existsSync(pkgPath)) continue;
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      if (pkg.name === '@earendil-works/pi-coding-agent') return dir;
    } catch {
      // ignore
    }
  }
  return null;
}

export async function loadHostPi() {
  try {
    const [piAgent, piAi] = await Promise.all([
      import('@earendil-works/pi-coding-agent'),
      import('@earendil-works/pi-ai'),
    ]);
    return { piAgent, piAi };
  } catch {
    const piRoot = findHostPiRoot();
    if (!piRoot) {
      throw new Error(
        'Could not locate @earendil-works/pi-coding-agent. Install Pi globally (`npm i -g @earendil-works/pi-coding-agent`) and retry.',
      );
    }
    const piAiDir = [
      join(piRoot, 'node_modules', '@earendil-works', 'pi-ai'),
      join(piRoot, '..', 'pi-ai'),
    ].find((d) => existsSync(join(d, 'package.json')));
    if (!piAiDir) {
      throw new Error(`Found Pi at ${piRoot} but could not locate @earendil-works/pi-ai.`);
    }
    const [piAgent, piAi] = await Promise.all([
      import(packageImportEntry(piRoot)),
      import(packageImportEntry(piAiDir)),
    ]);
    return { piAgent, piAi };
  }
}

const DEMO_MODEL = 'openrouter/deepseek/deepseek-v3.2';

function makeDemoWorkspace(outer) {
  const repoDir = join(outer, 'demo-ts-repo');
  const stateDir = join(outer, 'state');
  const scratchDir = join(outer, 'scratch');

  mkdirSync(join(repoDir, '.modulator'), { recursive: true });
  mkdirSync(join(repoDir, 'src'), { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });

  writeFileSync(
    join(repoDir, 'package.json'),
    `${JSON.stringify({ name: 'demo-ts-repo', type: 'module', scripts: { typecheck: 'tsc --noEmit' } }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(
    join(repoDir, 'tsconfig.json'),
    `${JSON.stringify({ compilerOptions: { strict: true, noEmit: true, module: 'NodeNext', moduleResolution: 'NodeNext' } }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(
    join(repoDir, 'src', 'cache.ts'),
    [
      'export interface CacheEntry<T> {',
      '  value: T;',
      '  expiresAt: number;',
      '}',
      '',
      'export function isExpired(entry: CacheEntry<unknown>, now: number): boolean {',
      '  return entry.expiresAt <= now;',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  // Repository `.modulator/config.json`: opt into the TypeScript-on-Node stack pack
  // and explicitly disable two universal rules (`batch-calls` and `fresh-self-review`).
  writeFileSync(
    join(repoDir, '.modulator', 'config.json'),
    `${JSON.stringify(
      {
        stacks: ['typescript-node'],
        disabled_rules: ['batch-calls', 'fresh-self-review'],
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  // Sample private team pack under `.modulator/pack.json`:
  //   1. Overrides universal `use-edit-tools` with a repository-specific reminder.
  //   2. Adds a private team rule `migration-needs-rollback`.
  const teamPackBase = {
    schema_version: SCHEMA_VERSIONS.RULE_PACK,
    pack_id: 'demo-team-rules',
    layer: 'team',
    version: '1.0.0',
    owner: 'demo-team',
    description: 'Sample private repository rules demonstrating team override and rollback obligation.',
    rules: [
      {
        id: 'use-edit-tools',
        pack: 'team',
        description: 'Repository override of universal use-edit-tools with team-specific guidance.',
        when: {
          event: 'tool_result',
          role: 'build',
          tool: ['bash'],
          detector: 'shell_rewrote_source',
        },
        do: {
          tell: 'Team standard: edit TypeScript files with native edit/write tools so change tracking stays accurate.',
        },
        expect: {
          detector: 'native_edit',
          within_turns: 4,
        },
        limit: {
          per_session: 2,
          cooldown_turns: 4,
        },
        tags: ['team-override', 'edit'],
      },
      {
        id: 'migration-needs-rollback',
        pack: 'team',
        description: 'Require verified rollback checks whenever a database migration is edited.',
        when: {
          event: 'tool_result',
          role: 'build',
          tool: ['edit', 'write'],
          path: 'db/migrations/**',
          detector: 'edit_applied',
        },
        do: {
          tell: 'Verify rollback for this migration in a disposable test database.',
        },
        expect: {
          detector: 'rollback_verified',
          within_turns: 10,
        },
        if_ignored: {
          refuse: 'Provide a passing rollback check for the current migration or report what blocked verification.',
        },
        tags: ['database', 'migration'],
      },
    ],
  };
  const teamPack = {
    ...teamPackBase,
    digest: computePackDigest(teamPackBase),
  };
  writeFileSync(join(repoDir, '.modulator', 'pack.json'), `${JSON.stringify(teamPack, null, 2)}\n`, 'utf8');

  return { repoDir, stateDir, scratchDir, teamPack };
}

function makeLargeVerboseOutput() {
  const lines = [];
  for (let i = 1; i <= 380; i += 1) {
    lines.push(`[test-log ${String(i).padStart(3, '0')}] PASS src/cache.test.ts :: case-${i} payload=${'x'.repeat(42)}`);
  }
  const text = `${lines.join('\n')}\n`;
  return {
    text,
    bytes: Buffer.byteLength(text, 'utf8'),
    lines: lines.length,
  };
}

function buildEventBase(sessionId, seq, turn, type, extra = {}) {
  return {
    schema_version: SCHEMA_VERSIONS.EVENT,
    session_id: sessionId,
    phase: 'build-1',
    role: 'build',
    turn,
    seq,
    type,
    model: DEMO_MODEL,
    call_id: null,
    ...extra,
  };
}

async function runBuildSession({ mode, packOptions, registry, repoDir, scratchDir }) {
  const sessionId = `demo-${mode}-build`;
  const modeScratchDir = join(scratchDir, mode);
  mkdirSync(modeScratchDir, { recursive: true });

  const adapter = createPiAdapter({
    cwd: repoDir,
    scratchDir: modeScratchDir,
    registry,
    mode,
    allowReviewCalls: false,
  });

  const engine = createEngine({
    ...packOptions,
    registry,
    capabilities: adapter.getCapabilities(),
    mode,
  });

  const largeLog = makeLargeVerboseOutput();
  const testCommand = 'node --test --test-reporter=spec';
  const baselineDigest = sha256Prefixed('ts-baseline-v1');
  const editedDigest = sha256Prefixed('ts-edited-v2');
  const { excerpt, missing } = captureFileExcerpt(repoDir, 'src/cache.ts');
  if (!excerpt) throw new Error(`Cannot read demo file: ${missing}`);

  const steps = [];
  let seq = 0;

  async function dispatch(label, event, deliveryContextOverrides = {}) {
    const decision = engine.evaluate(event);
    const ctx = adapter.createDeliveryContext(deliveryContextOverrides);
    const outcomes = await adapter.applyDecision(decision, event, ctx);

    // For start events in active mode, settle queued start-prefix tells as delivered
    // (mirroring Pi's before_agent_start attaching systemSections to the static prefix).
    let settledStartOutcomes = [];
    if (event.type === 'start' && mode === 'active') {
      const settled = adapter.settleTells(sessionId, null);
      settledStartOutcomes = settled.outcomes;
    }

    const finalOutcomes = settledStartOutcomes.length > 0 ? settledStartOutcomes : outcomes;
    if (finalOutcomes.length > 0) {
      engine.reportDelivery(finalOutcomes);
    }

    steps.push({
      label,
      turn: event.turn,
      type: event.type,
      finishStatus: event.finish_status,
      decision,
      outcomes: finalOutcomes,
      ctx,
    });
    return { decision, outcomes: finalOutcomes, ctx };
  }

  // Turn 0: Session start (universal `environment-facts` injects start prefix once).
  await dispatch(
    'Turn 0 · session start (`environment-facts`)',
    buildEventBase(sessionId, seq++, 0, 'start', {
      observations: {
        elapsed_ms: 50,
        facts: {
          facts: 'repo=demo-ts-repo · stack=typescript-node · typecheck="npm run typecheck"',
          ts_baseline_input_digest: baselineDigest,
        },
      },
      usage: { input_tokens: 1200, cache_read_tokens: 0, output_tokens: 0, spend_usd: 0 },
    }),
  );

  // Turn 1: Native edit fails anchor match -> universal `edit-mismatch` fires with `{current}` excerpt.
  await dispatch(
    'Turn 1 · edit mismatch on `src/cache.ts` (`edit-mismatch`)',
    buildEventBase(sessionId, seq++, 1, 'tool_result', {
      call_id: 'call-edit-1',
      tool: 'edit',
      path: 'src/cache.ts',
      is_error: true,
      output_excerpt: 'Error: could not find exact oldText match in src/cache.ts',
      observations: {
        elapsed_ms: 420,
        file_excerpts: [excerpt],
      },
      usage: { input_tokens: 1650, cache_read_tokens: 1200, output_tokens: 140, spend_usd: 0 },
    }),
  );

  // Turn 2: Native edit succeeds on `src/cache.ts` ->
  //   1. Resolves `edit-mismatch` expectation (`within_window`, 1 turn after delivery).
  //   2. Triggers stack rule `ts-typecheck-before-finish` and arms a 10-turn obligation (deadline turn 12).
  await dispatch(
    'Turn 2 · edit succeeds on `src/cache.ts` (clears `edit-mismatch`, arms `ts-typecheck-before-finish`)',
    buildEventBase(sessionId, seq++, 2, 'tool_result', {
      call_id: 'call-edit-2',
      tool: 'edit',
      path: 'src/cache.ts',
      is_error: false,
      output_excerpt: 'Successfully edited src/cache.ts',
      observations: {
        elapsed_ms: 910,
        git: {
          head_sha: '0123456789abcdef0123456789abcdef01234567',
          diff_sha256: editedDigest,
          changed_files: ['src/cache.ts'],
        },
        facts: {
          ts_baseline_input_digest: baselineDigest,
          ts_input_digest: editedDigest,
        },
      },
      usage: { input_tokens: 2100, cache_read_tokens: 1650, output_tokens: 180, spend_usd: 0 },
    }),
  );

  // Turn 4: Oversized 24+ KB / 380-line command log -> universal `offload-large-output` triggers
  // `store_and_reference`, offloading outside the repository checkout in active mode.
  await dispatch(
    'Turn 4 · oversized 380-line test log (`offload-large-output`)',
    buildEventBase(sessionId, seq++, 4, 'tool_result', {
      call_id: 'call-bash-log',
      tool: 'bash',
      command: testCommand,
      is_error: false,
      exit_code: 0,
      output_bytes: largeLog.bytes,
      output_lines: largeLog.lines,
      output_excerpt: largeLog.text.slice(0, 600),
      observations: {
        elapsed_ms: 1850,
        git: {
          head_sha: '0123456789abcdef0123456789abcdef01234567',
          diff_sha256: editedDigest,
          changed_files: ['src/cache.ts'],
        },
        test_runs: [
          {
            command: testCommand,
            target: 'test:unit',
            passed: true,
            exit_code: 0,
            revision_sha256: editedDigest,
          },
        ],
        facts: {
          ts_baseline_input_digest: baselineDigest,
          ts_input_digest: editedDigest,
        },
      },
      usage: { input_tokens: 2600, cache_read_tokens: 2100, output_tokens: 120, spend_usd: 0 },
    }),
    {
      toolResult: {
        text: largeLog.text,
        content: [{ type: 'text', text: largeLog.text }],
        isError: false,
      },
    },
  );

  // Turn 13: Agent attempts to finish without running `tsc --noEmit` (past the 10-turn deadline at turn 12).
  //   - Active mode: `ts-typecheck-before-finish` refuses finish (`finishRefusal` blocks settlement).
  //   - Silent mode: records proposed refusal with 0 B injected, does NOT block finish.
  const firstFinishAttempt = await dispatch(
    'Turn 13 · finish attempt without typecheck (`ts-typecheck-before-finish` gate)',
    buildEventBase(sessionId, seq++, 13, 'finish', {
      finish_status: 'attempt',
      observations: {
        elapsed_ms: 4200,
        git: {
          head_sha: '0123456789abcdef0123456789abcdef01234567',
          diff_sha256: editedDigest,
          changed_files: ['src/cache.ts'],
        },
        facts: {
          ts_baseline_input_digest: baselineDigest,
          ts_input_digest: editedDigest,
        },
      },
      usage: { input_tokens: 3400, cache_read_tokens: 2900, output_tokens: 210, spend_usd: 0 },
    }),
  );

  const sharedCount = steps.length;
  if (firstFinishAttempt.ctx.finishRefusal?.refused) {
    // Simulate the trusted compiler observations needed to clear the gate as a late pass.
    await dispatch(
      'Turn 14 · simulated `npx tsc --noEmit` passes (`ts-typecheck-before-finish` -> `late_pass`)',
      buildEventBase(sessionId, seq++, 14, 'tool_result', {
        call_id: 'call-tsc-1',
        tool: 'bash',
        command: 'npx tsc --noEmit',
        is_error: false,
        exit_code: 0,
        output_excerpt: 'Found 0 errors.',
        observations: {
          elapsed_ms: 5300,
          git: {
            head_sha: '0123456789abcdef0123456789abcdef01234567',
            diff_sha256: editedDigest,
            changed_files: ['src/cache.ts'],
          },
          test_runs: [
            {
              command: 'npx tsc --noEmit',
              target: 'ts:typecheck',
              passed: true,
              exit_code: 0,
              revision_sha256: editedDigest,
            },
          ],
          facts: {
            ts_baseline_input_digest: baselineDigest,
            ts_input_digest: editedDigest,
            ts_typecheck_verified: true,
            ts_typecheck_covers_changed_projects: true,
            ts_typecheck_command: 'npx tsc --noEmit',
            ts_typecheck_digest: editedDigest,
            ts_typecheck_start_digest: editedDigest,
            ts_typecheck_end_digest: editedDigest,
          },
        },
        usage: { input_tokens: 3900, cache_read_tokens: 3400, output_tokens: 95, spend_usd: 0 },
      }),
    );

    // Turn 15: Second finish attempt passes cleanly, followed by accepted finish.
    const retry = await dispatch(
      'Turn 15 · retry finish after typecheck',
      buildEventBase(sessionId, seq++, 15, 'finish', {
        finish_status: 'attempt',
        observations: {
          elapsed_ms: 5600,
          git: {
            head_sha: '0123456789abcdef0123456789abcdef01234567',
            diff_sha256: editedDigest,
            changed_files: ['src/cache.ts'],
          },
          facts: {
            ts_baseline_input_digest: baselineDigest,
            ts_input_digest: editedDigest,
          },
        },
        usage: { input_tokens: 4100, cache_read_tokens: 3800, output_tokens: 110, spend_usd: 0 },
      }),
    );

    if (retry.ctx.finishRefusal?.refused) {
      throw new Error(`Finish still refused after typecheck: ${retry.ctx.finishRefusal.reason}`);
    }

    await dispatch(
      'Turn 15 · finish accepted',
      buildEventBase(sessionId, seq++, 15, 'finish', {
        finish_status: 'accepted',
        observations: { elapsed_ms: 5650 },
      }),
    );
  } else {
    // Silent mode does not block finish; session settles directly at turn 13.
    await dispatch(
      'Turn 13 · finish accepted (unblocked in silent mode)',
      buildEventBase(sessionId, seq++, 13, 'finish', {
        finish_status: 'accepted',
        observations: { elapsed_ms: 4250 },
      }),
    );
  }

  const records = engine.getRecords();
  const scorecard = computeScorecard(records);
  return { mode, sessionId, steps, sharedCount, records, scorecard };
}

function summarizeStep(step) {
  const actions = step.decision.actions ?? [];
  if (actions.length > 0) {
    return actions
      .map((action) => {
        const outcome = step.outcomes.find((o) => o.record_id === action.record_id);
        const status = outcome?.status ?? 'unknown';
        const bytes = outcome?.injected_bytes ?? 0;
        const extra = [];
        if (action.action_type === 'change' && outcome?.stored_artifact_path) {
          extra.push('offloaded outside repo');
        }
        if (action.action_type === 'refuse' && step.ctx.finishRefusal?.refused) {
          extra.push('finish refused');
        }
        return `${action.rule_id} [${action.action_type}:${status}, ${bytes}B${extra.length ? `, ${extra.join('; ')}` : ''}]`;
      })
      .join(' | ');
  }

  const proposed = (step.decision.records ?? []).filter((r) => r.decision?.status === 'selected');
  if (proposed.length > 0) {
    return proposed
      .map((rec) => {
        const ruleId = rec.opportunity?.rule_id ?? 'unknown';
        const type = rec.opportunity?.action_type ?? 'action';
        const extra = type === 'refuse' ? ', finish NOT refused (silent)' : '';
        return `${ruleId} [${type}:proposed, 0B${extra}]`;
      })
      .join(' | ');
  }

  return 'no action';
}

export async function runDemo({ quiet = false } = {}) {
  const log = quiet ? () => {} : (...args) => console.log(...args);
  const outer = mkdtempSync(join(tmpdir(), 'pi-modulator-v2-demo-'));

  try {
    const { repoDir, stateDir, scratchDir, teamPack } = makeDemoWorkspace(outer);
    const registry = createDefaultRegistry();
    const capabilities = buildPiAdapterCapabilities();
    const trustStore = createTrustStore({ stateDir });

    const discovered = discoverPacks({
      packsDir: DEFAULT_BUNDLED_PACKS_DIR,
      repoPath: repoDir,
      registry,
      includeFailedTeamPacks: true,
    });

    // 1a. Fail-closed trust check before approval: unapproved `.modulator/pack.json` is skipped.
    const resolveDemoPacks = () => resolvePacks(discovered.packs, {
      registry,
      capabilities,
      trustStore,
      repoPath: repoDir,
      interactive: false,
      disabledRules: discovered.config?.disabled_rules ?? [],
      disabledRulesSource: '.modulator/config.json',
      model: DEMO_MODEL,
    });

    const before = resolveDemoPacks().explainReport;
    const isDemoPack = (p) => p.pack_id === teamPack.pack_id && p.digest === teamPack.digest;
    const skipped = before.packs.some((p) => isDemoPack(p) && p.status === 'skipped_unapproved');
    const warning = before.warnings.find((w) => isDemoPack(w) && w.status === 'unapproved');
    if (!before.ok || !skipped || !warning || before.grouped.active.some((rule) => rule.pack_layer === 'team')) {
      throw new Error('Expected the unapproved demo team pack to be skipped with a warning');
    }

    // 1b. Approve the `.modulator/pack.json` pack bound to repo path + exact SHA-256 digest.
    const approval = trustStore.approve({
      repoPath: repoDir,
      pack: teamPack,
      sourcePath: join(repoDir, '.modulator', 'pack.json'),
      approvedBy: 'demo',
    });

    const approvedResolution = resolveDemoPacks();
    const explainText = formatExplain(approvedResolution);
    const packOptions = enginePackOptions(discovered, approvedResolution);

    log('@pathguided/pi-modulator v2 — Zero-API-Key Walkthrough ($0, offline)');
    log(`Model: ${DEMO_MODEL} · Packs: universal + stack/typescript-node + .modulator/pack.json\n`);

    log('=== 1. Fail-Closed Trust Check & Rule Resolution (`explain`) ===');
    log(`Before approval : ${warning.message}`);
    log(`After approval  : approved ${approval.entry.pack_id} (${approval.entry.digest.slice(0, 19)}...)\n`);
    log(explainText.trimEnd());
    log('');

    // 2. Run active vs. silent simulated build sessions through the real v2 engine & Pi adapter.
    const active = await runBuildSession({ mode: 'active', packOptions, registry, repoDir, scratchDir });
    const silent = await runBuildSession({ mode: 'silent', packOptions, registry, repoDir, scratchDir });

    log('=== 2. Simulated Build Session (Active vs. Silent) ===');
    log('The demo supplies compiler evidence, token counts and timings. No compiler or model runs.');
    const { sharedCount } = active;
    for (let i = 0; i < sharedCount; i += 1) {
      const aStep = active.steps[i];
      const sStep = silent.steps[i];
      log(`  • ${aStep.label}`);
      log(`      active : ${summarizeStep(aStep)}`);
      log(`      silent : ${summarizeStep(sStep)}`);
    }
    for (const sStep of silent.steps.slice(sharedCount)) {
      log(`  • ${sStep.label}`);
      log(`      silent : ${summarizeStep(sStep)}`);
    }
    for (const aStep of active.steps.slice(sharedCount)) {
      log(`  • ${aStep.label}`);
      log(`      active : ${summarizeStep(aStep)}`);
    }
    log('');

    // 3. Print real `computeScorecard` tables for active and silent sessions.
    const activeScorecardText = renderScorecardText(active.scorecard);
    const silentScorecardText = renderScorecardText(silent.scorecard);

    log('=== 3. Per-Rule Scorecard (`computeScorecard`) — Active ===');
    log(activeScorecardText.trimEnd());
    log('');
    log('=== 4. Per-Rule Scorecard (`computeScorecard`) — Silent ===');
    log(silentScorecardText.trimEnd());

    // Self-check assertions so `npm run demo` doubles as a fast end-to-end verification gate.
    const problems = [];
    const check = (ok, msg) => {
      if (!ok) problems.push(msg);
    };

    // Trust & explain checks
    check(approvedResolution.ok === true, 'expected approved pack resolution to succeed');
    check(
      approvedResolution.explainReport.grouped.active.some((e) =>
        e.rule_id === 'use-edit-tools' && e.pack_id === teamPack.pack_id && e.pack_digest === teamPack.digest),
      'expected the approved team override of use-edit-tools to be active',
    );
    check(
      approvedResolution.explainReport.grouped.overridden.some((e) => e.rule_id === 'use-edit-tools' && e.pack_layer === 'universal'),
      'expected universal use-edit-tools to appear as overridden in explain',
    );
    check(
      approvedResolution.explainReport.grouped.disabled.some((e) => e.rule_id === 'batch-calls'),
      'expected batch-calls to appear as disabled in explain',
    );
    check(
      approvedResolution.explainReport.grouped.active.some((e) => e.rule_id === 'ts-typecheck-before-finish' && e.pack_layer === 'stack'),
      'expected stack ts-typecheck-before-finish to be active',
    );
    check(
      approvedResolution.explainReport.grouped.active.some((e) => e.rule_id === 'migration-needs-rollback' && e.pack_layer === 'team'),
      'expected team migration-needs-rollback to be active',
    );

    // Record schema validation
    for (const rec of [...active.records, ...silent.records]) {
      const valid = validateRecord(rec);
      check(valid.ok, `invalid record ${rec.record_id}: ${valid.errors.join('; ')}`);
    }

    // Active session checks
    const activeByRule = new Map(active.scorecard.rules.map((r) => [r.rule_id, r]));
    check((activeByRule.get('environment-facts')?.delivery.delivered ?? 0) === 1, 'active: environment-facts must deliver');
    check((activeByRule.get('edit-mismatch')?.responses.within_window ?? 0) === 1, 'active: edit-mismatch must clear within_window');
    check((activeByRule.get('offload-large-output')?.delivery.delivered ?? 0) === 1, 'active: offload-large-output must deliver');
    const offloadStep = active.steps.find((s) => s.turn === 4);
    const storedPath = offloadStep?.ctx?.toolResult?.storedArtifactPath;
    check(Boolean(storedPath && existsSync(storedPath) && isPathOutsideCheckout(storedPath, repoDir)), 'active: offloaded log must be stored outside repo checkout');
    const activeFirstFinish = active.steps.find((s) => s.turn === 13 && s.type === 'finish');
    check(activeFirstFinish?.ctx?.finishRefusal?.refused === true, 'active: turn 13 finish attempt must be refused');
    const tsActive = activeByRule.get('ts-typecheck-before-finish');
    check((tsActive?.delivery.delivered ?? 0) === 2, 'active: ts-typecheck-before-finish must deliver tell + finish refusal');
    check((tsActive?.responses.late_pass ?? 0) >= 1, 'active: ts-typecheck-before-finish must record late_pass after recovery');
    check((tsActive?.finish_gates_cleared ?? 0) >= 1, 'active: ts-typecheck-before-finish must clear finish gate');

    // Silent session checks
    const silentByRule = new Map(silent.scorecard.rules.map((r) => [r.rule_id, r]));
    check(silent.scorecard.overall.injected_bytes.total === 0, 'silent: total injected bytes must be 0');
    check(silent.scorecard.overall.delivery.delivered === 0, 'silent: zero actions may be delivered');
    const silentFinishAttempt = silent.steps.find(
      (s) =>
        s.turn === 13 &&
        s.type === 'finish' &&
        (s.decision.records ?? []).some(
          (r) => r.opportunity?.rule_id === 'ts-typecheck-before-finish' && r.opportunity?.action_type === 'refuse' && r.decision?.status === 'selected',
        ),
    );
    check(Boolean(silentFinishAttempt), 'silent: turn 13 must record proposed finish refusal');
    check(silent.steps.every((s) => s.decision.actions.length === 0), 'silent: engine must emit 0 executable actions');
    check(!silentFinishAttempt?.ctx?.finishRefusal?.refused, 'silent: finish must not be refused');
    check((silentByRule.get('edit-mismatch')?.responses.within_window ?? 0) === 1, 'silent: edit-mismatch must still observe within_window');
    check((silentByRule.get('ts-typecheck-before-finish')?.responses.miss ?? 0) >= 1, 'silent: unverified typecheck must record miss on finish');

    if (problems.length > 0) {
      throw new Error(`Demo verification failed: ${problems.join('; ')}`);
    }

    log('Demo check passed: explain resolved layered packs, active session recovered and enforced typecheck gate (late_pass), and silent mode injected 0 bytes.');
    return {
      beforeApproval: before,
      explain: approvedResolution.explainReport,
      explainText,
      active,
      silent,
      activeScorecardText,
      silentScorecardText,
    };
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
}

if (import.meta.main ?? (process.argv[1] && existsSync(process.argv[1]) &&
    realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  await runDemo();
}
