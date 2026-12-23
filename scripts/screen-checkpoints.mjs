#!/usr/bin/env node
// Parallel 1-Turn Checkpoint-Fork Screening CLI Runner for Pi Modulator v2 (Plan Step 4 & Step 6).
//
// Usage:
//   node scripts/screen-checkpoints.mjs --checkpoints <file.json> --runner openai-compat --base-url <url> --model <model> [options]
//   node scripts/screen-checkpoints.mjs --checkpoints <file.json> --runner pi --model <model> [options]
//   node scripts/screen-checkpoints.mjs --checkpoints <file.json> --runner-module <runner.mjs> [options]
//   node scripts/screen-checkpoints.mjs --rule-id <id> --events <events.jsonl> --records <records.jsonl> --runner-cmd "<cmd>" [options]
//   node scripts/screen-checkpoints.mjs --checkpoints <file.json> --dry-run [options]
//
// Pure Node >=22.19 ESM, zero external dependencies.

import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { canonicalJson, validateRule } from '../src/contracts/index.mjs';
import { prepareCheckpoints } from '../src/distill/lifecycle.mjs';
import { redactEvidence } from '../src/distill/evidence.mjs';
import { ingestTranscripts, runParallelCheckpointScreen } from '../src/distill/index.mjs';
import {
  buildCheckpointPromptMessages,
  createOpenAICompatCheckpointRunner,
  createPiCliCheckpointRunner,
  extractCheckpoints,
  isLocalhostUrl,
  renderCheckpointScreenMarkdown,
  resolveChatCompletionsUrl,
  resolveRuleFromBundledPacks,
  sanitizeSecrets,
} from '../src/eval/index.mjs';

export const USAGE = `Usage:
  node scripts/screen-checkpoints.mjs --checkpoints PATH [options]
  node scripts/screen-checkpoints.mjs --rule-id ID --events PATH --records PATH [options]

Input Options:
  --rule-id ID                 Candidate rule ID (required when extracting from events/records)
  --checkpoints PATH           JSON file of extracted checkpoints (array or { rule_id, checkpoints })
  --events PATH                Complete recorded v2 events (JSON/JSONL)
  --records PATH               Recorded v2 intervention records (JSON/JSONL) for trigger extraction
  --include-all-opportunities  Extract all opportunities for rule-id instead of baseline misses only
  --max-checkpoints N          Maximum number of checkpoints to screen

Execution Options:
  --concurrency N              Max checkpoints evaluated concurrently (default: 4)
  --max-spend-usd AMOUNT       Reserve USD across concurrent pairs. Runners must enforce
                               input.maxSpendUsd before spending and return spend_usd.
  --max-arm-spend-usd AMOUNT   Reserve this much per arm when the price is known.
                               Otherwise divide remaining funds among free workers.
  --dry-run                    Validate checkpoints and emit execution plan without invoking a provider runner
  --runner openai-compat|pi    Built-in live 1-turn continuation runner mode
  --base-url URL               OpenAI-compatible base URL (required for --runner openai-compat)
  --api-key-env NAME           API key variable (default OPENAI_API_KEY for remote endpoints)
                               Loopback requests send a key only with an explicit --api-key-env.
  --model MODEL                Model ID for --runner openai-compat or --runner pi
  --input-price-per-1m USD     USD per 1M uncached input tokens and cache writes
  --output-price-per-1m USD    USD per 1M output tokens
                               Capped HTTP runs require both rates. Pi can use its model catalog.
                               HTTP reserves for request bytes plus framing and the output limit.
                               Pi reserves for the full input window and the output limit.
  --cached-price-per-1m USD    USD per 1M cached input tokens (defaults to --input-price-per-1m)
  --timeout-ms MS              Per-request/invocation timeout in ms for --runner modes (default: 60000 openai-compat, 120000 pi)
  --max-retries N              Bounded HTTP 429/5xx retries for --runner openai-compat (default: 3)
  --temperature FLOAT          Sampling temperature for live runners (default: 0)
  --max-tokens N               Max completion tokens for live runners (default: 1024)
  --thinking MODE              Thinking mode for --runner openai-compat: auto|disabled|enabled (default: auto)
  --reasoning-content-compat MODE
                               Include reasoning_content on reconstructed assistant tool turns for
                               --runner openai-compat: auto|always|never (default: auto)
  --pi-path PATH               Path to pi executable for --runner pi (default: pi)
  --rule-file PATH             JSON file containing a candidate RuleDefinition or RulePack
  --rule-message TEXT          Explicit treatment message override for live runners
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
  if (!raw.trim() || !Number.isFinite(n) || n < 0) {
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

function parseNonNegativeInt(raw, flagName) {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError(`${flagName} must be a non-negative integer (got ${JSON.stringify(raw)})`);
  }
  return n;
}

/**
 * Parse and validate CLI arguments for `scripts/screen-checkpoints.mjs`.
 */
export function parseCliArgs(argv = process.argv.slice(2), { env = process.env } = {}) {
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
      'max-arm-spend-usd': { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      runner: { type: 'string' },
      'base-url': { type: 'string' },
      'api-key-env': { type: 'string' },
      model: { type: 'string' },
      'input-price-per-1m': { type: 'string' },
      'output-price-per-1m': { type: 'string' },
      'cached-price-per-1m': { type: 'string' },
      'timeout-ms': { type: 'string' },
      'max-retries': { type: 'string', default: '3' },
      temperature: { type: 'string', default: '0' },
      'max-tokens': { type: 'string', default: '1024' },
      thinking: { type: 'string' },
      'reasoning-content-compat': { type: 'string' },
      'pi-path': { type: 'string', default: 'pi' },
      'rule-file': { type: 'string' },
      'rule-message': { type: 'string' },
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
  const maxArmSpendUsd = parseNonNegativeNumber(values['max-arm-spend-usd'], '--max-arm-spend-usd') ?? null;
  if (maxArmSpendUsd != null && (maxArmSpendUsd < 0.000001 || maxSpendUsd == null)) {
    throw new RangeError('--max-arm-spend-usd requires --max-spend-usd and a per-arm limit of at least 0.000001');
  }
  const maxCheckpoints = parsePositiveInt(values['max-checkpoints'], '--max-checkpoints');
  const minCheckpoints = parsePositiveInt(values['min-checkpoints'], '--min-checkpoints');
  const minLift = Number(values['min-lift']);
  if (!Number.isFinite(minLift) || minLift < -1 || minLift > 1) {
    throw new RangeError(`--min-lift must be a finite number in [-1, 1] (got ${JSON.stringify(values['min-lift'])})`);
  }
  const seed = parseInteger(values.seed, '--seed');
  const runnerTimeoutMs = parsePositiveInt(values['runner-timeout-ms'], '--runner-timeout-ms');
  if (runnerTimeoutMs > 2 ** 31 - 1) throw new RangeError('--runner-timeout-ms exceeds the timer limit');

  const timeoutMs = values['timeout-ms'] !== undefined
    ? parsePositiveInt(values['timeout-ms'], '--timeout-ms')
    : null;
  if (timeoutMs != null && timeoutMs > 2 ** 31 - 1) {
    throw new RangeError('--timeout-ms exceeds the timer limit');
  }

  const maxRetries = parseNonNegativeInt(values['max-retries'], '--max-retries');
  if (maxRetries > 20) {
    throw new RangeError('--max-retries must be <= 20');
  }
  const temperature = Number(values.temperature);
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new RangeError(`--temperature must be a finite number in [0, 2] (got ${JSON.stringify(values.temperature)})`);
  }
  const maxTokens = parsePositiveInt(values['max-tokens'], '--max-tokens');

  const inputPricePer1M = parseNonNegativeNumber(values['input-price-per-1m'], '--input-price-per-1m') ?? null;
  const outputPricePer1M = parseNonNegativeNumber(values['output-price-per-1m'], '--output-price-per-1m') ?? null;
  const cachedPricePer1M = parseNonNegativeNumber(values['cached-price-per-1m'], '--cached-price-per-1m') ?? null;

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
  const runner = values.runner ? values.runner.trim() : null;
  if (runner !== null && !['openai-compat', 'pi'].includes(runner)) {
    throw new RangeError(`--runner must be "openai-compat" or "pi" (got ${JSON.stringify(values.runner)})`);
  }

  const configuredRunners = [runner, values['runner-module'], values['runner-cmd']].filter(Boolean).length;
  if (configuredRunners > 1) {
    throw new Error('Specify at most one of --runner, --runner-module, or --runner-cmd');
  }
  if (!dryRun && configuredRunners === 0) {
    throw new Error(
      'Non-dry-run execution requires --runner openai-compat|pi, --runner-module PATH, or --runner-cmd COMMAND (or pass --dry-run)',
    );
  }

  if (runner !== 'openai-compat' && (
    values['base-url'] !== undefined ||
    values['api-key-env'] !== undefined ||
    values.thinking !== undefined ||
    values['reasoning-content-compat'] !== undefined
  )) {
    throw new Error(
      '--base-url, --api-key-env, --thinking, and --reasoning-content-compat are only valid with --runner openai-compat',
    );
  }

  const thinking = values.thinking !== undefined ? values.thinking.trim() : 'auto';
  if (!['auto', 'disabled', 'enabled'].includes(thinking)) {
    throw new RangeError(`--thinking must be auto, disabled, or enabled (got ${JSON.stringify(values.thinking)})`);
  }
  const reasoningContentCompat = values['reasoning-content-compat'] !== undefined
    ? values['reasoning-content-compat'].trim()
    : 'auto';
  if (!['auto', 'always', 'never'].includes(reasoningContentCompat)) {
    throw new RangeError(
      `--reasoning-content-compat must be auto, always, or never (got ${JSON.stringify(values['reasoning-content-compat'])})`,
    );
  }

  let baseUrl = null;
  let apiKeyEnv = null;
  if (runner === 'openai-compat') {
    if (!values['base-url'] || !values['base-url'].trim()) {
      throw new Error('--runner openai-compat requires --base-url URL');
    }
    baseUrl = values['base-url'].trim();
    resolveChatCompletionsUrl(baseUrl);
    apiKeyEnv = values['api-key-env'] !== undefined ? values['api-key-env'].trim() : 'OPENAI_API_KEY';
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(apiKeyEnv)) {
      throw new RangeError(`--api-key-env must be a valid environment variable name (got ${JSON.stringify(values['api-key-env'])})`);
    }
    if (isLocalhostUrl(baseUrl) && values['api-key-env'] === undefined) apiKeyEnv = null;
    if (!dryRun && !isLocalhostUrl(baseUrl)) {
      const keyVal = typeof env?.[apiKeyEnv] === 'string' ? env[apiKeyEnv].trim() : '';
      if (!keyVal) {
        throw new Error(
          `Refusing live --runner openai-compat against non-local URL because environment variable ${apiKeyEnv} is missing or empty`,
        );
      }
    }
  }

  const anyPrice = [inputPricePer1M, outputPricePer1M, cachedPricePer1M].some(rate => rate != null);
  if ((anyPrice || (!dryRun && runner === 'openai-compat' && maxSpendUsd > 0)) &&
      (inputPricePer1M == null || outputPricePer1M == null)) {
    throw new Error('Supply both --input-price-per-1m and --output-price-per-1m for token pricing or capped HTTP runs');
  }

  const piPath = values['pi-path'] ? values['pi-path'].trim() : 'pi';
  if (runner === 'pi' && !piPath) {
    throw new RangeError('--pi-path must be a non-empty executable path');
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
      maxArmSpendUsd,
      dryRun,
      runner,
      baseUrl,
      apiKeyEnv,
      model: values.model ? values.model.trim() : null,
      inputPricePer1M,
      outputPricePer1M,
      cachedPricePer1M,
      timeoutMs,
      maxRetries,
      temperature,
      maxTokens,
      thinking,
      reasoningContentCompat,
      piPath,
      ruleFile: values['rule-file'] ? resolve(values['rule-file']) : null,
      ruleMessage: values['rule-message'] ?? null,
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
      if (inferredRuleId && raw.rule_id != null && inferredRuleId !== raw.rule_id) {
        throw new Error('Checkpoint file rule_id differs from --rule-id');
      }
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
  if (ingestedEvents.warnings.length || ingestedRecords.warnings.length) {
    throw new Error('Incomplete checkpoint input: ' + [...ingestedEvents.warnings, ...ingestedRecords.warnings].join('; '));
  }
  if (!ingestedEvents.events.length || ingestedEvents.events.some((item) => item.source_format !== 'v2_event')) {
    throw new Error('Checkpoint extraction requires complete v2 events with replay observations');
  }
  if (ingestedRecords.events.length) throw new Error('Expected only v2 records in --records');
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
 * Sends `{ checkpoint, ruleId, enabled, arm, prefixEvents, prefixSha256, maxSpendUsd }` as JSON on stdin
 * and parses a single JSON response object from stdout.
 */
export function createCommandRunner(command, { timeoutMs = 120_000 } = {}) {
  if (typeof command !== 'string' || !command.trim()) {
    throw new TypeError('createCommandRunner: expected non-empty command string');
  }

  const group = process.platform !== 'win32';
  const active = new Set();
  let cancelled = false;
  function cancel() {
    cancelled = true;
    for (const stop of active) stop({ cancelled: true });
  }

  return async function commandRunner(input) {
    if (cancelled) return { cancelled: true, spend_usd: 0 };
    const payload = JSON.stringify(input);
    const started = Date.now();
    return new Promise((resolvePromise) => {
      const child = spawn(command, {
        shell: true,
        detached: group,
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
      let failure = null;
      function stop(result) {
        if (failure) return;
        failure = result;
        if (!child.pid) return;
        if (group) {
          try {
            process.kill(-child.pid, 'SIGKILL');
            return;
          } catch {
            // The group may have already exited.
          }
        } else {
          spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        }
        child.kill('SIGKILL');
      }

      if (!active.size) {
        process.once('SIGINT', cancel);
        process.once('SIGTERM', cancel);
      }
      active.add(stop);
      const timer = setTimeout(() => {
        stop({ timed_out: true, detail: `Runner command timed out after ${timeoutMs}ms` });
      }, timeoutMs);

      let bytes = 0;
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        bytes += Buffer.byteLength(chunk);
        if (bytes > 1024 * 1024) stop({ error: 'Runner response exceeded 1 MiB' });
        else stdout += chunk;
      });
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk).slice(-4000);
      });

      child.on('error', (err) => {
        failure ??= { error: `Runner command failed to launch: ${err.message}` };
      });

      child.on('close', (code, signal) => {
        clearTimeout(timer);
        active.delete(stop);
        if (!active.size) {
          process.off('SIGINT', cancel);
          process.off('SIGTERM', cancel);
        }
        const elapsedMs = Date.now() - started;
        if (failure) {
          resolvePromise({ ...failure, elapsed_ms: elapsedMs });
          return;
        }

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
            error: `Runner command exited with code ${code}${stderr.trim() ? `: ${redactEvidence(stderr.trim()).slice(0, 400)}` : ''}`,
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
        } catch {
          resolvePromise({
            error: 'Runner command emitted invalid JSON',
            elapsed_ms: elapsedMs,
          });
        }
      });

      child.stdin.on('error', () => {
        // Ignore EPIPE if child closed stdin early; exit status handles errors.
      });
      child.stdin.end(`${payload}\n`, 'utf8');
    });
  };
}

const PROPOSED_NEXT_ACTION_DETECTORS = new Set([
  'batched_turn',
  'native_edit',
  'executed',
  'read_outside_diff',
  'findings_reassessed',
  'verdict_resubmitted',
  'ts_typecheck_passed_for_head',
  'esm_import_fixed_cleanly',
]);

function inferRuleEvaluationBasis(rule) {
  if (!rule?.expect) return null;
  if (typeof rule.expect.command === 'string' && rule.expect.command.length > 0) {
    return 'proposed_next_action';
  }
  if (typeof rule.expect.detector === 'string' && PROPOSED_NEXT_ACTION_DETECTORS.has(rule.expect.detector)) {
    return 'proposed_next_action';
  }
  return null;
}

const KNOWN_EVALUATION_BASES = new Set([
  'proposed_next_action',
  'executed_tool_results',
]);

function tryResolveRuleMetadata({ ruleId, ruleFile, checkpoints }) {
  if (ruleFile) {
    const rule = loadRuleForLiveRunner({ ruleId, ruleFile, ruleMessage: null, checkpoints });
    return { rule, source: 'rule_file' };
  }
  for (const cp of checkpoints) {
    if (cp?.rule && typeof cp.rule === 'object' && cp.rule.id === ruleId) {
      return { rule: cp.rule, source: 'checkpoint' };
    }
  }
  const bundled = resolveRuleFromBundledPacks(ruleId);
  if (bundled) {
    return { rule: bundled, source: 'bundled' };
  }
  return { rule: null, source: null };
}

/**
 * Build a validated zero-spend dry-run plan for `--dry-run`.
 */
export function buildDryRunReport({ ruleId, checkpoints, opts, extraction = null }) {
  const planned = prepareCheckpoints(ruleId, checkpoints, opts).map(({ checkpoint: cp, prefixSha256, arms }) => ({
    checkpoint_id: cp.checkpoint_id,
    session_id: cp.session_id,
    task_id: cp.task_id ?? null,
    trigger_turn: cp.trigger_turn,
    trigger_seq: cp.trigger_seq,
    prefix_length: cp.prefix_events?.length ?? 0,
    prefix_sha256: prefixSha256,
    arm_order: arms.map((enabled) => enabled ? 'enabled' : 'disabled'),
    incomplete: false,
    redacted: false,
  }));
  const resolved = tryResolveRuleMetadata({
    ruleId,
    ruleFile: opts?.ruleFile ?? null,
    checkpoints,
  });
  const evaluationBasis = inferRuleEvaluationBasis(resolved.rule);

  return {
    dry_run: true,
    rule_id: ruleId,
    rule_resolved: Boolean(resolved.rule),
    rule_source: resolved.source,
    evaluation_basis: evaluationBasis,
    checkpoint_count: planned.length,
    planned_invocations: planned.length * 2,
    runner_configured: opts.runner
      ? opts.runner
      : opts.runnerModule
        ? 'module'
        : opts.runnerCmd
          ? 'command'
          : 'none (dry-run)',
    execution: {
      concurrency: opts.concurrency,
      max_spend_usd: opts.maxSpendUsd,
      max_arm_spend_usd: opts.maxArmSpendUsd,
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
      ...(report.rule_resolved !== undefined
        ? [`- **Rule resolution:** ${report.rule_resolved ? `resolved (${report.rule_source})` : 'unresolved'}${report.evaluation_basis ? ` | **Evaluation basis:** \`${report.evaluation_basis}\`` : ''}`]
        : []),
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
  const extra = [];
  if (report.evaluation_basis) {
    const basisNote = report.evaluation_basis === 'proposed_next_action'
      ? ' (1-turn proposed next-action screening; proposed tool calls were not executed)'
      : '';
    extra.push(`- **Evaluation basis:** \`${report.evaluation_basis}\`${basisNote}`);
  }
  if (ex) {
    const capStatus = ex.spend_error ?? (ex.spend_cap_reached ? 'REACHED' : 'within cap');
    extra.push(
      `- **Execution:** concurrency=${ex.concurrency} (peak ${ex.max_observed_concurrency}), executed=${ex.executed_checkpoints}/${ex.total_checkpoints} checkpoint(s), skipped_by_spend_cap=${ex.skipped_by_spend_cap}, elapsed=${ex.elapsed_ms}ms`,
      `- **Spend cap:** ${ex.max_spend_usd != null ? `$${ex.max_spend_usd.toFixed(4)} (${capStatus})` : 'unlimited'}`,
    );
  }
  if (extra.length === 0) return `${base}\n`;
  return `${base}\n${extra.join('\n')}\n`;
}

function writeFileWithDirs(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function loadRuleForLiveRunner({ ruleId, ruleFile, ruleMessage, checkpoints }) {
  if (ruleFile) {
    const raw = JSON.parse(readFileSync(ruleFile, 'utf8'));
    if (raw && typeof raw === 'object' && Array.isArray(raw.rules)) {
      const matches = raw.rules.filter(r => r?.id === ruleId);
      if (matches.length !== 1) throw new Error(`Expected one rule "${ruleId}" in rule pack ${ruleFile}`);
      return matches[0];
    }
    if (raw && typeof raw === 'object' && typeof raw.id === 'string') {
      if (raw.id !== ruleId) {
        throw new Error(`Rule file ${ruleFile} defines rule "${raw.id}", which differs from --rule-id "${ruleId}"`);
      }
      return raw;
    }
    throw new Error(`Invalid --rule-file ${ruleFile}: expected a RuleDefinition or RulePack JSON object`);
  }

  let embedded = null;
  for (const cp of checkpoints) {
    if (cp?.rule == null) continue;
    if (cp.rule.id !== ruleId || (embedded && canonicalJson(embedded) !== canonicalJson(cp.rule))) {
      throw new Error(`Checkpoint "${cp.checkpoint_id}" has an inconsistent embedded rule for "${ruleId}"`);
    }
    embedded = cp.rule;
  }
  if (embedded) return embedded;

  const bundled = resolveRuleFromBundledPacks(ruleId);
  if (bundled) return bundled;

  if (typeof ruleMessage === 'string' && ruleMessage.trim()) {
    return null;
  }

  throw new Error(
    `Cannot resolve rule definition for "${ruleId}". Pass --rule-file PATH or --rule-message TEXT, or use a bundled rule ID.`,
  );
}

function evaluateLiveContinuationOutcome({ continuation }) {
  if (continuation.outcome === 'observed') {
    return { status: 'pass', converted: true, detail: continuation.detail ?? null };
  }
  if (continuation.outcome === 'miss') {
    return { status: 'miss', converted: false, detail: continuation.detail ?? null };
  }
  return {
    status: 'unknown',
    converted: false,
    detail: continuation.detail ?? 'Next-turn outcome is unobservable in a 1-turn continuation',
  };
}

/**
 * Execute the screening CLI programmatically (useful for tests and scripting).
 */
export async function runCli(argv = process.argv.slice(2), { env = process.env } = {}) {
  const parsed = parseCliArgs(argv, { env });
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
    let runner;
    let evaluateBehavior = null;
    const secrets = [];

    if (opts.runner) {
      const rule = loadRuleForLiveRunner({
        ruleId: loaded.ruleId,
        ruleFile: opts.ruleFile,
        ruleMessage: opts.ruleMessage,
        checkpoints: loaded.checkpoints,
      });
      if (rule) {
        const check = validateRule(rule);
        if (!check.ok) throw new Error(`Invalid candidate rule: ${check.errors.join(', ')}`);
      }
      // A bad treatment or digest anywhere in the selection must fail before
      // even a randomized control arm can make a paid call.
      for (const checkpoint of loaded.checkpoints) {
        buildCheckpointPromptMessages({
          checkpoint,
          enabled: true,
          rule,
          ruleMessage: opts.ruleMessage,
          promptFormat: opts.runner,
          ...(opts.runner === 'openai-compat'
            ? {
                baseUrl: opts.baseUrl,
                model: opts.model,
                thinking: opts.thinking,
                reasoningContentCompat: opts.reasoningContentCompat,
              }
            : {}),
        });
      }
      const common = {
        model: opts.model,
        temperature: opts.temperature,
        maxTokens: opts.maxTokens,
        timeoutMs: opts.timeoutMs ?? undefined,
        pricing: opts.inputPricePer1M == null ? null : {
          inputPer1M: opts.inputPricePer1M,
          outputPer1M: opts.outputPricePer1M,
          cachedPer1M: opts.cachedPricePer1M ?? opts.inputPricePer1M,
        },
        rule,
        ruleMessage: opts.ruleMessage,
      };
      if (opts.runner === 'openai-compat') {
        const apiKey = opts.apiKeyEnv && typeof env?.[opts.apiKeyEnv] === 'string' ? env[opts.apiKeyEnv].trim() : '';
        if (apiKey) secrets.push(apiKey);
        runner = createOpenAICompatCheckpointRunner({
          ...common,
          baseUrl: opts.baseUrl,
          apiKey,
          maxRetries: opts.maxRetries,
          thinking: opts.thinking,
          reasoningContentCompat: opts.reasoningContentCompat,
        });
      } else {
        for (const [key, value] of Object.entries(env)) {
          if (value && /(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIALS?)$/i.test(key)) secrets.push(value);
        }
        runner = createPiCliCheckpointRunner({ ...common, piPath: opts.piPath, env });
      }
      evaluateBehavior = evaluateLiveContinuationOutcome;
    } else if (opts.runnerModule) {
      runner = await loadModuleRunner(opts.runnerModule);
    } else {
      runner = createCommandRunner(opts.runnerCmd, { timeoutMs: opts.runnerTimeoutMs });
    }

    const armEvaluationBasis = new Map();
    const trackedRunner = async (input) => {
      const out = await runner(input);
      if (out && typeof out === 'object' && KNOWN_EVALUATION_BASES.has(out.evaluation_basis)) {
        armEvaluationBasis.set(`${input.checkpoint?.checkpoint_id ?? ''}::${input.arm ?? ''}`, out.evaluation_basis);
      }
      return out;
    };

    report = await runParallelCheckpointScreen({
      ruleId: loaded.ruleId,
      checkpoints: loaded.checkpoints,
      runner: trackedRunner,
      evaluateBehavior,
      concurrency: opts.concurrency,
      maxSpendUsd: opts.maxSpendUsd,
      config: {
        maxArmSpendUsd: opts.maxArmSpendUsd,
        minCheckpoints: opts.minCheckpoints,
        minConversionLift: opts.minLift,
        randomizeOrder: opts.randomizeOrder,
        seed: opts.seed,
      },
    });
    const observedBases = new Set();
    for (const pair of report.checkpoints) {
      for (const arm of ['enabled', 'disabled']) {
        const basis = armEvaluationBasis.get(`${pair.checkpoint_id}::${arm}`) ?? null;
        if (basis) {
          pair[arm].evaluation_basis = basis;
          observedBases.add(basis);
        }
      }
    }
    if (observedBases.size === 1) {
      report.evaluation_basis = [...observedBases][0];
    } else if (observedBases.size > 1) {
      report.evaluation_basis = 'mixed';
    } else if (opts.runner) {
      report.evaluation_basis = null;
    }
    if (loaded.extraction) {
      report.extraction = loaded.extraction;
    }
    if (opts.runner) {
      report.rule_id = sanitizeSecrets(report.rule_id, secrets);
      report.execution.skipped_checkpoint_ids = report.execution.skipped_checkpoint_ids.map(id => sanitizeSecrets(id, secrets));
    }
    for (const pair of report.checkpoints) {
      if (opts.runner) {
        for (const key of ['checkpoint_id', 'session_id', 'task_id']) pair[key] = sanitizeSecrets(pair[key], secrets);
      }
      for (const outcome of [pair.enabled, pair.disabled]) {
        outcome.detail = sanitizeSecrets(redactEvidence(outcome.detail), secrets);
      }
    }
    if (typeof report.reason === 'string') {
      report.reason = sanitizeSecrets(report.reason, secrets);
    }
    if (typeof report.execution?.spend_error === 'string') {
      report.execution.spend_error = sanitizeSecrets(report.execution.spend_error, secrets);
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
    process.exitCode = res.exitCode;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${sanitizeSecrets(msg)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  await main();
}
