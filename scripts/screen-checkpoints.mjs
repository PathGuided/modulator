#!/usr/bin/env node
// Parallel 1-Turn Checkpoint-Fork Screening CLI Runner for Pi Modulator v2 (Plan Step 4 & Step 6).
//
// Usage:
//   node scripts/screen-checkpoints.mjs --checkpoints <file.json> --runner-module <runner.mjs> [options]
//   node scripts/screen-checkpoints.mjs --rule-id <id> --events <events.jsonl> --records <records.jsonl> --runner-cmd "<cmd>" [options]
//   node scripts/screen-checkpoints.mjs --checkpoints <file.json> --dry-run [options]
//
// Pure Node >=22.19 ESM, zero external dependencies.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { canonicalJson } from '../src/contracts/index.mjs';
import { ingestTranscripts, runParallelCheckpointScreen } from '../src/distill/index.mjs';
import {
  createSeededRng,
  extractCheckpoints,
  renderCheckpointScreenMarkdown,
} from '../src/eval/index.mjs';

export const USAGE = `Usage:
  node scripts/screen-checkpoints.mjs --checkpoints PATH [options]
  node scripts/screen-checkpoints.mjs --rule-id ID --events PATH --records PATH [options]

Input Options:
  --rule-id ID                 Candidate rule ID (required when extracting from events/records)
  --checkpoints PATH           JSON file of extracted checkpoints (array or { rule_id, checkpoints })
  --events PATH                Recorded v2 events (JSON/JSONL) or Pi JSONL transcript
  --records PATH               Recorded v2 intervention records (JSON/JSONL) for trigger extraction
  --include-all-opportunities  Extract all opportunities for rule-id instead of baseline misses only
  --max-checkpoints N          Maximum number of checkpoints to screen

Execution Options:
  --concurrency N              Max checkpoints evaluated concurrently (default: 4)
  --max-spend-usd AMOUNT       Hard cumulative spend cap in USD; stops launching new checkpoints when reached
  --dry-run                    Validate checkpoints and emit execution plan without invoking a provider runner
  --runner-module PATH         ESM module exporting default or \`runCheckpoint\` async function
  --runner-cmd COMMAND         Shell command invoked per (checkpoint, arm) with JSON payload on stdin
  --runner-timeout-ms MS       Per-invocation timeout for --runner-cmd in ms (default: 120000)

Screening Thresholds & Ordering:
  --min-checkpoints N          Minimum valid checkpoints required for verdict (default: 5)
  --min-lift FLOAT             Minimum next-turn conversion lift to pass (default: 0.20)
  --randomize-order            Randomize enabled/disabled arm order per checkpoint (seeded)
  --seed INT                   Deterministic PRNG seed (default: 20260401)

Output Options:
  --out-json PATH              Write full structured JSON report to PATH
  --out-md PATH                Write Markdown report to PATH
  --format md|json|both        Stdout format (default: md)
  -h, --help                   Show this help text`;

function sha256Canonical(value) {
  return `sha256:${createHash('sha256').update(canonicalJson(value)).digest('hex')}`;
}

function parsePositiveInt(raw, flagName) {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new RangeError(`${flagName} must be a positive integer (got ${JSON.stringify(raw)})`);
  }
  return n;
}

function parseNonNegativeNumber(raw, flagName) {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new RangeError(`${flagName} must be a finite number >= 0 (got ${JSON.stringify(raw)})`);
  }
  return n;
}

function parseInteger(raw, flagName) {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) {
    throw new RangeError(`${flagName} must be an integer (got ${JSON.stringify(raw)})`);
  }
  return n;
}

/**
 * Parse and validate CLI arguments for `scripts/screen-checkpoints.mjs`.
 */
export function parseCliArgs(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: false,
    strict: true,
    options: {
      'rule-id': { type: 'string' },
      checkpoints: { type: 'string' },
      events: { type: 'string' },
      records: { type: 'string' },
      'include-all-opportunities': { type: 'boolean', default: false },
      'max-checkpoints': { type: 'string' },
      concurrency: { type: 'string', default: '4' },
      'max-spend-usd': { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'runner-module': { type: 'string' },
      'runner-cmd': { type: 'string' },
      'runner-timeout-ms': { type: 'string', default: '120000' },
      'min-checkpoints': { type: 'string', default: '5' },
      'min-lift': { type: 'string', default: '0.20' },
      'randomize-order': { type: 'boolean', default: false },
      seed: { type: 'string', default: '20260401' },
      'out-json': { type: 'string' },
      'out-md': { type: 'string' },
      format: { type: 'string', default: 'md' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    return { help: true, options: values, positionals };
  }

  const concurrency = parsePositiveInt(values.concurrency, '--concurrency');
  const maxSpendUsd = values['max-spend-usd'] !== undefined
    ? parseNonNegativeNumber(values['max-spend-usd'], '--max-spend-usd')
    : null;
  const maxCheckpoints = parsePositiveInt(values['max-checkpoints'], '--max-checkpoints');
  const minCheckpoints = parsePositiveInt(values['min-checkpoints'], '--min-checkpoints');
  const minLift = Number(values['min-lift']);
  if (!Number.isFinite(minLift) || minLift < -1 || minLift > 1) {
    throw new RangeError(`--min-lift must be a finite number in [-1, 1] (got ${JSON.stringify(values['min-lift'])})`);
  }
  const seed = parseInteger(values.seed, '--seed');
  const runnerTimeoutMs = parsePositiveInt(values['runner-timeout-ms'], '--runner-timeout-ms');

  const format = values.format;
  if (!['md', 'json', 'both'].includes(format)) {
    throw new RangeError(`--format must be md, json, or both (got ${JSON.stringify(format)})`);
  }

  const hasCheckpoints = Boolean(values.checkpoints);
  const hasEvents = Boolean(values.events);
  if (!hasCheckpoints && !hasEvents) {
    throw new Error('Provide either --checkpoints PATH or --events PATH (with --records PATH and --rule-id ID)');
  }
  if (hasCheckpoints && hasEvents) {
    throw new Error('Provide either --checkpoints PATH or --events PATH, not both');
  }
  if (hasEvents && !values.records) {
    throw new Error('--events requires --records PATH to locate pre-trigger opportunities');
  }
  if (hasEvents && !values['rule-id']) {
    throw new Error('--events requires --rule-id ID');
  }

  const dryRun = Boolean(values['dry-run']);
  if (values['runner-module'] && values['runner-cmd']) {
    throw new Error('Specify at most one of --runner-module or --runner-cmd');
  }
  if (!dryRun && !values['runner-module'] && !values['runner-cmd']) {
    throw new Error('Non-dry-run execution requires --runner-module PATH or --runner-cmd COMMAND (or pass --dry-run)');
  }

  return {
    help: false,
    options: {
      ruleId: values['rule-id'] ?? null,
      checkpointsPath: values.checkpoints ? resolve(values.checkpoints) : null,
      eventsPath: values.events ? resolve(values.events) : null,
      recordsPath: values.records ? resolve(values.records) : null,
      includeAllOpportunities: Boolean(values['include-all-opportunities']),
      maxCheckpoints: maxCheckpoints ?? null,
      concurrency,
      maxSpendUsd,
      dryRun,
      runnerModule: values['runner-module'] ? resolve(values['runner-module']) : null,
      runnerCmd: values['runner-cmd'] ?? null,
      runnerTimeoutMs,
      minCheckpoints,
      minLift,
      randomizeOrder: Boolean(values['randomize-order']),
      seed,
      outJson: values['out-json'] ? resolve(values['out-json']) : null,
      outMd: values['out-md'] ? resolve(values['out-md']) : null,
      format,
    },
  };
}

/**
 * Load checkpoint specs either directly from a checkpoints JSON file or by extracting them
 * from v2 event + record files.
 */
export function loadCheckpointsInput(opts) {
  if (opts.checkpointsPath) {
    const raw = JSON.parse(readFileSync(opts.checkpointsPath, 'utf8'));
    let checkpoints;
    let inferredRuleId = opts.ruleId;

    if (Array.isArray(raw)) {
      checkpoints = raw;
    } else if (raw && typeof raw === 'object' && Array.isArray(raw.checkpoints)) {
      checkpoints = raw.checkpoints;
      if (!inferredRuleId && typeof raw.rule_id === 'string' && raw.rule_id.trim()) {
        inferredRuleId = raw.rule_id.trim();
      }
    } else {
      throw new Error(`Invalid checkpoints file ${opts.checkpointsPath}: expected array or { checkpoints: [...] }`);
    }

    if (!inferredRuleId) {
      const ruleIds = [...new Set(checkpoints.map((c) => c?.rule_id).filter(Boolean))];
      if (ruleIds.length === 1) {
        inferredRuleId = ruleIds[0];
      } else {
        throw new Error('Could not infer --rule-id from checkpoints file; pass --rule-id ID explicitly');
      }
    }

    const sliced = opts.maxCheckpoints ? checkpoints.slice(0, opts.maxCheckpoints) : checkpoints;
    return {
      ruleId: inferredRuleId,
      checkpoints: sliced,
      extraction: null,
    };
  }

  const ingestedEvents = ingestTranscripts([{ path: opts.eventsPath }]);
  const ingestedRecords = ingestTranscripts([{ path: opts.recordsPath }]);
  const extracted = extractCheckpoints({
    events: ingestedEvents.events.map((e) => e.event),
    records: ingestedRecords.records.map((r) => r.record),
    ruleId: opts.ruleId,
    config: {
      includeAllOpportunities: opts.includeAllOpportunities,
      ...(opts.maxCheckpoints ? { maxCheckpoints: opts.maxCheckpoints } : {}),
    },
  });

  return {
    ruleId: opts.ruleId,
    checkpoints: extracted.checkpoints,
    extraction: {
      selection: extracted.selection,
      skipped_redacted: extracted.skipped_redacted,
      skipped_duplicate: extracted.skipped_duplicate,
    },
  };
}

/**
 * Load an ESM runner module exporting `runCheckpoint` or default function.
 */
export async function loadModuleRunner(modulePath) {
  const url = pathToFileURL(resolve(modulePath)).href;
  const mod = await import(url);
  const fn = typeof mod.runCheckpoint === 'function'
    ? mod.runCheckpoint
    : typeof mod.default === 'function'
      ? mod.default
      : null;
  if (!fn) {
    throw new Error(`Runner module ${modulePath} must export a default function or named "runCheckpoint" function`);
  }
  return fn;
}

/**
 * Create a pluggable provider runner backed by a shell command (`--runner-cmd`).
 * Sends `{ checkpoint, ruleId, enabled, arm, prefixEvents, prefixSha256 }` as JSON on stdin
 * and parses a single JSON response object from stdout.
 */
export function createCommandRunner(command, { timeoutMs = 120_000 } = {}) {
  if (typeof command !== 'string' || !command.trim()) {
    throw new TypeError('createCommandRunner: expected non-empty command string');
  }

  return async function commandRunner(input) {
    const started = Date.now();
    return new Promise((resolvePromise) => {
      const child = spawn(command, {
        shell: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...process.env,
          MODULATOR_CHECKPOINT_ID: String(input.checkpoint?.checkpoint_id ?? ''),
          MODULATOR_RULE_ID: String(input.ruleId ?? ''),
          MODULATOR_ARM: String(input.arm ?? ''),
          MODULATOR_RULE_ENABLED: input.enabled ? '1' : '0',
          MODULATOR_PREFIX_SHA256: String(input.prefixSha256 ?? ''),
        },
      });

      let stdout = '';
      let stderr = '';
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill('SIGTERM');
        resolvePromise({
          timed_out: true,
          elapsed_ms: Date.now() - started,
          detail: `Runner command timed out after ${timeoutMs}ms`,
        });
      }, timeoutMs);

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk;
      });

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolvePromise({
          error: `Runner command failed to launch: ${err.message}`,
          elapsed_ms: Date.now() - started,
        });
      });

      child.on('close', (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const elapsedMs = Date.now() - started;

        if (signal) {
          resolvePromise({
            cancelled: true,
            elapsed_ms: elapsedMs,
            detail: `Runner command terminated by signal ${signal}`,
          });
          return;
        }

        if (code !== 0) {
          resolvePromise({
            error: `Runner command exited with code ${code}${stderr.trim() ? `: ${stderr.trim().slice(0, 400)}` : ''}`,
            elapsed_ms: elapsedMs,
          });
          return;
        }

        try {
          const parsed = JSON.parse(stdout.trim());
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            resolvePromise({
              error: 'Runner command stdout JSON must be an object',
              elapsed_ms: elapsedMs,
            });
            return;
          }
          resolvePromise({
            elapsed_ms: elapsedMs,
            ...parsed,
          });
        } catch (err) {
          resolvePromise({
            error: `Runner command emitted invalid JSON: ${err.message}`,
            elapsed_ms: elapsedMs,
          });
        }
      });

      child.stdin.on('error', () => {
        // Ignore EPIPE if child closed stdin early; exit status handles errors.
      });
      child.stdin.end(`${JSON.stringify(input)}\n`, 'utf8');
    });
  };
}

/**
 * Build a validated zero-spend dry-run plan for `--dry-run`.
 */
export function buildDryRunReport({ ruleId, checkpoints, opts, extraction = null }) {
  const rng = createSeededRng(opts.seed);
  const seenIds = new Set();
  const planned = checkpoints.map((cp, index) => {
    if (!cp || typeof cp !== 'object' || typeof cp.checkpoint_id !== 'string' || !cp.checkpoint_id.trim()) {
      throw new TypeError(`Dry-run checkpoint at index ${index} is missing a valid "checkpoint_id"`);
    }
    if (seenIds.has(cp.checkpoint_id)) {
      throw new Error(`Dry-run duplicate checkpoint_id "${cp.checkpoint_id}"`);
    }
    seenIds.add(cp.checkpoint_id);
    const prefixEvents = Array.isArray(cp.prefix_events) ? cp.prefix_events : [];
    const computedSha = sha256Canonical(prefixEvents);
    if (cp.prefix_sha256 && cp.prefix_sha256 !== computedSha) {
      throw new Error(
        `Dry-run prefix digest mismatch on checkpoint "${cp.checkpoint_id}" (expected ${cp.prefix_sha256}, computed ${computedSha})`,
      );
    }
    const arms = opts.randomizeOrder && rng() >= 0.5 ? ['disabled', 'enabled'] : ['enabled', 'disabled'];
    return {
      checkpoint_id: cp.checkpoint_id,
      session_id: cp.session_id,
      task_id: cp.task_id ?? null,
      trigger_turn: cp.trigger_turn,
      trigger_seq: cp.trigger_seq,
      prefix_length: prefixEvents.length,
      prefix_sha256: computedSha,
      arm_order: arms,
      incomplete: Boolean(cp.incomplete),
      redacted: Boolean(cp.redacted),
    };
  });

  return {
    dry_run: true,
    rule_id: ruleId,
    checkpoint_count: planned.length,
    planned_invocations: planned.length * 2,
    runner_configured: opts.runnerModule
      ? `module:${opts.runnerModule}`
      : opts.runnerCmd
        ? `cmd:${opts.runnerCmd}`
        : 'none (dry-run)',
    execution: {
      concurrency: opts.concurrency,
      max_spend_usd: opts.maxSpendUsd,
      spend_cap_reached: false,
      cumulative_spend_usd: 0,
      total_checkpoints: planned.length,
      executed_checkpoints: 0,
      skipped_by_spend_cap: 0,
    },
    thresholds: {
      min_checkpoints: opts.minCheckpoints,
      min_conversion_lift: opts.minLift,
      randomize_order: opts.randomizeOrder,
      seed: opts.seed,
    },
    extraction,
    verdict: 'dry_run',
    passed: false,
    reason: `Dry run validated ${planned.length} checkpoint(s) (${planned.length * 2} planned continuation calls) with $0.0000 spend`,
    checkpoints: planned,
  };
}

/**
 * Render Markdown report for either a dry-run plan or a completed parallel screening run.
 */
export function renderCliMarkdownReport(report) {
  if (report.dry_run) {
    const lines = [
      `# 1-Turn Checkpoint Screening (Dry Run): \`${report.rule_id}\``,
      '',
      `- **Status:** DRY RUN (${report.reason})`,
      `- **Concurrency:** ${report.execution.concurrency} | **Spend cap:** ${report.execution.max_spend_usd != null ? `$${report.execution.max_spend_usd.toFixed(4)}` : 'unlimited'}`,
      `- **Runner:** \`${report.runner_configured}\``,
      `- **Thresholds:** min_checkpoints=${report.thresholds.min_checkpoints}, min_lift=+${(report.thresholds.min_conversion_lift * 100).toFixed(1)} pp, randomize_order=${report.thresholds.randomize_order}, seed=${report.thresholds.seed}`,
      '',
    ];
    if (report.checkpoints.length > 0) {
      lines.push('| Checkpoint | Session | Turn (Seq) | Prefix Events | Arm Order | Prefix SHA-256 |');
      lines.push('| --- | --- | --- | --- | --- | --- |');
      for (const cp of report.checkpoints) {
        lines.push(
          `| \`${cp.checkpoint_id}\` | \`${cp.session_id}\` | ${cp.trigger_turn} (${cp.trigger_seq}) | ${cp.prefix_length} | ${cp.arm_order.join(' -> ')} | \`${cp.prefix_sha256.slice(0, 19)}...\` |`,
        );
      }
      lines.push('');
    }
    return lines.join('\n');
  }

  const base = renderCheckpointScreenMarkdown(report).trimEnd();
  const ex = report.execution;
  if (!ex) return `${base}\n`;

  const extra = [
    `- **Execution:** concurrency=${ex.concurrency} (peak ${ex.max_observed_concurrency}), executed=${ex.executed_checkpoints}/${ex.total_checkpoints} checkpoint(s), skipped_by_spend_cap=${ex.skipped_by_spend_cap}, elapsed=${ex.elapsed_ms}ms`,
    `- **Spend cap:** ${ex.max_spend_usd != null ? `$${ex.max_spend_usd.toFixed(4)} (${ex.spend_cap_reached ? 'REACHED' : 'within cap'})` : 'unlimited'}`,
    '',
  ];
  return `${base}\n${extra.join('\n')}`;
}

function writeFileWithDirs(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

/**
 * Execute the screening CLI programmatically (useful for tests and scripting).
 */
export async function runCli(argv = process.argv.slice(2)) {
  const parsed = parseCliArgs(argv);
  if (parsed.help) {
    return {
      exitCode: 0,
      stdout: `${USAGE}\n`,
      report: null,
      markdown: null,
    };
  }

  const opts = parsed.options;
  const loaded = loadCheckpointsInput(opts);

  let report;
  if (opts.dryRun) {
    report = buildDryRunReport({
      ruleId: loaded.ruleId,
      checkpoints: loaded.checkpoints,
      opts,
      extraction: loaded.extraction,
    });
  } else {
    const runner = opts.runnerModule
      ? await loadModuleRunner(opts.runnerModule)
      : createCommandRunner(opts.runnerCmd, { timeoutMs: opts.runnerTimeoutMs });

    report = await runParallelCheckpointScreen({
      ruleId: loaded.ruleId,
      checkpoints: loaded.checkpoints,
      runner,
      concurrency: opts.concurrency,
      maxSpendUsd: opts.maxSpendUsd,
      config: {
        minCheckpoints: opts.minCheckpoints,
        minConversionLift: opts.minLift,
        randomizeOrder: opts.randomizeOrder,
        seed: opts.seed,
      },
    });
    if (loaded.extraction) {
      report.extraction = loaded.extraction;
    }
  }

  const markdown = renderCliMarkdownReport(report);
  const jsonText = `${JSON.stringify(report, null, 2)}\n`;

  if (opts.outJson) {
    writeFileWithDirs(opts.outJson, jsonText);
  }
  if (opts.outMd) {
    writeFileWithDirs(opts.outMd, markdown);
  }

  let stdout;
  if (opts.format === 'json') {
    stdout = jsonText;
  } else if (opts.format === 'both') {
    stdout = `${markdown}\n${jsonText}`;
  } else {
    stdout = markdown;
  }

  return {
    exitCode: 0,
    stdout,
    report,
    markdown,
  };
}

async function main() {
  try {
    const res = await runCli(process.argv.slice(2));
    if (res.stdout) process.stdout.write(res.stdout);
    process.exit(res.exitCode);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${msg}`);
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  await main();
}
