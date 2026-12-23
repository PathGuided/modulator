#!/usr/bin/env node
// Standalone, reproducible A/B evaluation harness for @pathguided/pi-modulator.
//
//   node scripts/ab.mjs run --tasks tasks.json --model deepseek/deepseek-flash [options]
//   node scripts/ab.mjs summary <out dir>
//   node scripts/ab.mjs visualize <out dir> [--out <report.html>]
//   node scripts/ab.mjs bundle <out dir> [--out <proof-bundle.zip>]
//
// Arms:
//   vanilla    stock Pi (--no-extensions --no-skills) with matched discovery tools
//   profiled   Pi with extensions/modulator.ts + --skill <skills> + --modulator-profile <profile>
//   shadow     same as profiled with MODULATOR_SHADOW=1 (zero injected bytes, telemetry only)
//
// Task roles in tasks.json:
//   role: "build" (default)
//     - Runs in a fresh clone/copy of `repo`.
//     - If `spec` is set, passes `--modulator-role build --modulator-spec <absSpecPath>` on non-vanilla arms.
//     - Grades via `check` command (executed in working copy with AB_TASK_DIR, AB_RUN_DIR,
//       AB_RESULT_FILE, and AB_CHECK_REPORT set). A pass also requires successful stage completion.
//   role: "review"
//     - Applies optional `patch` file onto the fresh clone before running Pi.
//     - Passes `--modulator-role review` (and `--modulator-spec <absSpecPath>` if set) on non-vanilla arms.
//     - Grades via `check` command or `expected_verdict` matched against `reviewVerdict`.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { deflateRawSync } from 'node:zlib';
import {
  classifyExitReason,
  computeCacheHitShare,
  INJECTED_BYTES_DEFINITION,
  metricsFromJsonl,
  normalizePhases,
  parseJsonl,
  reconcileRunMetrics,
  splitActedAndArtifacts,
  textBlocks,
} from '../src/run-metrics.mjs';
import { computeArmSummary, generateAbHtmlReport } from './visualize-ab.mjs';

export const EXTENSION_PATH = fileURLToPath(new URL('../extensions/modulator.ts', import.meta.url));
export const SKILLS_PATH = fileURLToPath(new URL('../skills', import.meta.url));
export const VALID_ARMS = Object.freeze(['vanilla', 'shadow', 'profiled']);
export const PARITY_DISCOVERY_TOOLS = Object.freeze(['grep', 'find', 'ls']);
export const DEFAULT_PARITY_TOOLS = '+grep,+find,+ls';

export const BUNDLE_RUN_FILES = Object.freeze([
  'result.json',
  'check-report.json',
  'check.log',
  'candidate.patch',
  'events.jsonl',
  'review-events.jsonl',
  'repair-events.jsonl',
]);

export const USAGE = `Usage:
  node scripts/ab.mjs run --tasks tasks.json --model provider/model [options]
  node scripts/ab.mjs summary [out-dir]
  node scripts/ab.mjs visualize <out-dir> [--out <report.html>]
  node scripts/ab.mjs bundle <out-dir> [--out <proof-bundle.zip>]

Options:
  --tasks PATH              Path to tasks.json (required for run)
  --model PROVIDER/MODEL    Model selector passed to pi (required for run)
  --profile ID|PATH|URL     Modulator profile (default: deepseek-official-v2)
  --sha256 HEX              Optional SHA-256 hex pin for profile
  --arms LIST               Comma-separated arms: vanilla,profiled[,shadow] (default: vanilla,profiled)
  --tools LIST              Pi --tools flag applied to all arms for tool parity (default: +grep,+find,+ls; use "default" to omit)
  --role ROLE               Default role override for tasks without explicit role (build|review)
  --spec PATH               Default spec.md path for tasks without explicit spec
  --repeats N               Runs per task and arm (default: 1)
  --interleave              Interleave tasks across repeats with counterbalanced/randomized arm order
  --seed VALUE              Deterministic PRNG seed for paired randomized arm (and interleaved task) ordering
  --thinking LEVEL          Starting thinking level passed to pi
  --out PATH                Output directory (run) or destination file (visualize/bundle)
  --timeout-min N           Combined per-run wall-clock budget in minutes across all stages (default: 30; 0 disables)
  --pi PATH                 Path to pi executable (default: pi)
  --review-repair           Run fresh-context review + bounded repair pass across all build arms under the combined budget
  --review-repair-arms LIST Optional comma-separated arm subset for --review-repair ablations (default: all --arms)
  --keep                    Keep working copies after grading
  -h, --help                Show this help text`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

export function normalizeArmName(raw) {
  const name = String(raw ?? '').trim().toLowerCase();
  if (name === 'modulated') return 'profiled';
  return name;
}

export function normalizeToolsOption(raw) {
  if (raw === undefined) return DEFAULT_PARITY_TOOLS;
  if (raw === null || raw === false) return null;
  if (Array.isArray(raw)) {
    const cleaned = raw.map(s => String(s ?? '').trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned.join(',') : null;
  }
  const str = String(raw).trim();
  if (!str) return null;
  const lower = str.toLowerCase();
  if (lower === 'default' || lower === 'none' || lower === 'off') return null;
  return str;
}

export function parseAbArgs(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      tasks: { type: 'string' },
      model: { type: 'string' },
      profile: { type: 'string' },
      sha256: { type: 'string' },
      arms: { type: 'string' },
      tools: { type: 'string' },
      role: { type: 'string' },
      spec: { type: 'string' },
      repeats: { type: 'string' },
      interleave: { type: 'boolean' },
      seed: { type: 'string' },
      thinking: { type: 'string' },
      out: { type: 'string' },
      'timeout-min': { type: 'string' },
      pi: { type: 'string' },
      'review-repair': { type: 'boolean' },
      'review-repair-arms': { type: 'string' },
      keep: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  return { values, positionals };
}

export function validateRunOptions(values) {
  if (!values.tasks || !values.model) {
    throw new Error('Missing required flags: --tasks <tasks.json> and --model <provider/model>');
  }
  const arms = (values.arms ?? 'vanilla,profiled')
    .split(',')
    .map(normalizeArmName)
    .filter(Boolean);
  if (arms.length === 0) throw new Error('At least one arm must be specified via --arms');
  for (const arm of arms) {
    if (!VALID_ARMS.includes(arm)) {
      throw new Error(`Unknown arm ${JSON.stringify(arm)}; expected one of ${VALID_ARMS.join(', ')}`);
    }
  }

  if (new Set(arms).size !== arms.length) {
    throw new Error('Duplicate --arms entries would overwrite run output');
  }

  const reviewRepair = Boolean(values['review-repair']);
  let reviewRepairArms = [...arms];
  if (values['review-repair-arms'] !== undefined) {
    reviewRepairArms = values['review-repair-arms']
      .split(',')
      .map(normalizeArmName)
      .filter(Boolean);
    if (reviewRepairArms.length === 0) {
      throw new Error('At least one arm must be specified via --review-repair-arms');
    }
    for (const arm of reviewRepairArms) {
      if (!VALID_ARMS.includes(arm)) {
        throw new Error(`Unknown arm ${JSON.stringify(arm)} in --review-repair-arms; expected one of ${VALID_ARMS.join(', ')}`);
      }
      if (!arms.includes(arm)) throw new Error(`Arm ${arm} in --review-repair-arms is not enabled by --arms`);
    }
    if (!reviewRepair) throw new Error('--review-repair-arms requires --review-repair');
  }

  const repeats = Number(values.repeats ?? 1);
  if (!Number.isInteger(repeats) || repeats < 1) {
    throw new Error(`Invalid --repeats ${JSON.stringify(values.repeats)}; expected positive integer`);
  }
  const timeoutMin = Number(values['timeout-min'] ?? 30);
  if (!Number.isFinite(timeoutMin) || timeoutMin < 0) {
    throw new Error(`Invalid --timeout-min ${JSON.stringify(values['timeout-min'])}; expected non-negative number (0 disables timeout)`);
  }
  const timeoutMs = timeoutMin > 0 ? Math.max(1, Math.round(timeoutMin * 60_000)) : 0;
  if (timeoutMs > 2_147_483_647) throw new Error('--timeout-min exceeds the supported timer range');
  const tools = normalizeToolsOption(values.tools);
  const seed = values.seed !== undefined && String(values.seed).trim() !== ''
    ? String(values.seed).trim()
    : null;

  return {
    tasksFile: resolve(values.tasks),
    model: values.model,
    profile: values.profile ?? 'deepseek-official-v2',
    sha256: values.sha256 ?? null,
    arms,
    tools,
    defaultRole: values.role ?? null,
    defaultSpec: values.spec ?? null,
    repeats,
    interleave: Boolean(values.interleave),
    seed,
    thinking: values.thinking ?? null,
    outDir: resolve(values.out ?? 'modulator-ab'),
    timeoutMs,
    pi: values.pi ?? 'pi',
    reviewRepair,
    reviewRepairArms,
    keep: Boolean(values.keep),
  };
}

/**
 * Deterministic Mulberry32 PRNG seeded from SHA-256 of `seed`.
 */
export function createSeededRng(seed) {
  const digest = createHash('sha256').update(String(seed)).digest();
  let state = digest.readUInt32LE(0) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithRng(items, rng) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function rotateArray(items, shift) {
  if (items.length <= 1) return [...items];
  const s = ((shift % items.length) + items.length) % items.length;
  return [...items.slice(s), ...items.slice(0, s)];
}

/**
 * Build the ordered run schedule across `(repeats, tasks, arms)`:
 * - `interleave: false, seed: null`: backward-compatible fixed order.
 * - `interleave: true, seed: null`: counterbalanced rotation of tasks across repeats and arms across pairs.
 * - `seed != null`: deterministic seeded Fisher-Yates paired arm randomization (plus task shuffling per repeat when `interleave` is true).
 */
export function buildRunSchedule({
  tasks,
  arms,
  repeats = 1,
  interleave = false,
  seed = null,
}) {
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new Error('buildRunSchedule requires a non-empty tasks array');
  }
  if (!Array.isArray(arms) || arms.length === 0) {
    throw new Error('buildRunSchedule requires a non-empty arms array');
  }
  if (!Number.isInteger(repeats) || repeats < 1) {
    throw new Error(`Invalid repeats ${JSON.stringify(repeats)}; expected positive integer`);
  }

  const rng = seed != null ? createSeededRng(seed) : null;
  const schedule = [];
  let sequenceIndex = 0;

  for (let repeat = 1; repeat <= repeats; repeat += 1) {
    let roundTasks;
    if (rng && interleave) {
      roundTasks = shuffleWithRng(tasks, rng);
    } else if (interleave) {
      roundTasks = rotateArray(tasks, repeat - 1);
    } else {
      roundTasks = [...tasks];
    }

    for (let taskIdx = 0; taskIdx < roundTasks.length; taskIdx += 1) {
      const task = roundTasks[taskIdx];
      let roundArms;
      if (rng) {
        roundArms = shuffleWithRng(arms, rng);
      } else if (interleave) {
        // Rotate each task's starting arm independently of its position in this round.
        const originalIndex = (taskIdx + repeat - 1) % tasks.length;
        roundArms = rotateArray(arms, originalIndex + repeat - 1);
      } else {
        roundArms = [...arms];
      }

      for (const arm of roundArms) {
        sequenceIndex += 1;
        schedule.push({
          sequenceIndex,
          repeat,
          task,
          arm,
          pairId: `${task.name ?? task}#${repeat}`,
        });
      }
    }
  }

  return schedule;
}

/**
 * Compute remaining wall-clock budget for the next stage of a multi-stage run.
 */
export function computeStageBudget({ totalBudgetMs, elapsedMs = 0, stageCapMs = 0 }) {
  if (!Number.isFinite(totalBudgetMs) || totalBudgetMs <= 0) {
    return {
      allowed: true,
      timeoutMs: stageCapMs > 0 ? Math.round(stageCapMs) : 0,
      remainingMs: Infinity,
      exhausted: false,
    };
  }
  const remainingMs = Math.max(0, Math.round(totalBudgetMs - Math.max(0, Number(elapsedMs) || 0)));
  if (remainingMs <= 0) {
    return {
      allowed: false,
      timeoutMs: 0,
      remainingMs: 0,
      exhausted: true,
    };
  }
  const timeoutMs = stageCapMs > 0 ? Math.min(remainingMs, Math.round(stageCapMs)) : remainingMs;
  return {
    allowed: true,
    timeoutMs,
    remainingMs,
    exhausted: false,
  };
}

export { classifyExitReason };

export function mergeCounterMaps(maps) {
  const merged = {};
  for (const map of maps) {
    if (!map || typeof map !== 'object') continue;
    for (const [key, count] of Object.entries(map)) {
      const n = Number(count);
      if (Number.isFinite(n) && n > 0) {
        merged[key] = (merged[key] ?? 0) + n;
      }
    }
  }
  return merged;
}

export function detectInfraError(metrics, piRun = {}) {
  // Explicit wall-clock budget cutoffs are tracked via timedOut/cutoffReason rather than
  // dropped from the denominator as transient infrastructure errors.
  if (piRun?.timedOut === true) {
    return { infraError: false, infraErrorMessage: null };
  }
  const stop = metrics?.lastStopReason ?? null;
  const msg = String(metrics?.lastErrorMessage ?? '');
  if (piRun?.signal === 'SIGTERM' || piRun?.signal === 'SIGKILL') {
    return { infraError: true, infraErrorMessage: `process terminated by ${piRun.signal}` };
  }
  if (
    stop === 'error'
    && /\b(ECONNRESET|ETIMEDOUT|EPIPE|EAI_AGAIN|ENOTFOUND|socket hang up|fetch failed|terminated|rate.?limit|overloaded|429|502|503|529)\b/i.test(msg)
  ) {
    return { infraError: true, infraErrorMessage: msg };
  }
  return { infraError: false, infraErrorMessage: null };
}

export function mergePhaseMetrics(phases) {
  const valid = phases.filter(p => p && !p.skipped);
  const sum = field => valid.reduce((acc, p) => acc + (Number(p[field]) || 0), 0);
  const lastReview = [...valid].reverse().find(p => p.reviewVerdict != null);
  const lastPhase = valid[valid.length - 1] ?? null;

  const inputTokens = sum('inputTokens');
  const outputTokens = sum('outputTokens');
  const cacheReadTokens = sum('cacheReadTokens');
  const cacheWriteTokens = sum('cacheWriteTokens');
  const actedRaw = mergeCounterMaps(valid.map(p => p.acted));
  const artifactsRaw = mergeCounterMaps(valid.map(p => p.artifactRecords));
  const split = splitActedAndArtifacts(actedRaw, artifactsRaw);

  const startInjectedBytes = sum('startInjectedBytes');
  const midSessionInjectedBytes = sum('midSessionInjectedBytes');
  const injectedBytes = valid.reduce((total, phase) => {
    const parts = (Number(phase.startInjectedBytes) || 0) + (Number(phase.midSessionInjectedBytes) || 0);
    return total + (Number(phase.injectedBytes) || parts);
  }, 0);

  return {
    wallMs: sum('wallMs'),
    turns: sum('turns'),
    singleCallTurns: sum('singleCallTurns'),
    toolCalls: sum('toolCalls'),
    errors: sum('errors'),
    lastStopReason: lastPhase?.lastStopReason ?? null,
    lastErrorMessage: lastPhase?.lastErrorMessage ?? null,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    cacheHitShare: computeCacheHitShare({ inputTokens, cacheReadTokens, cacheWriteTokens }),
    costUsd: Number(sum('costUsd').toFixed(6)),
    acted: split.acted,
    interventionCount: split.interventionCount,
    artifactRecords: split.artifactRecords,
    artifactRecordCount: split.artifactRecordCount,
    wouldHaveFired: mergeCounterMaps(valid.map(p => p.wouldHaveFired)),
    injectedBytes,
    startInjectedBytes,
    midSessionInjectedBytes,
    injectedMessages: sum('injectedMessages'),
    startMessages: sum('startMessages'),
    midSessionMessages: sum('midSessionMessages'),
    reviewVerdict: lastReview?.reviewVerdict ?? null,
    reviewFindingsCount: lastReview?.reviewFindingsCount ?? 0,
    buildCompleted: valid.some(p => Boolean(p.buildCompleted)),
  };
}

function parseJsonVerdictObject(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const verdict = typeof raw.verdict === 'string' ? raw.verdict.trim().toLowerCase() : null;
  if (verdict !== 'pass' && verdict !== 'needs-fix') return null;
  const findings = Array.isArray(raw.findings) ? raw.findings : [];
  const summary = typeof raw.summary === 'string' ? raw.summary : null;
  return { verdict, summary, findings };
}

function extractVerdictFromAssistantText(text) {
  const str = String(text ?? '');
  if (!str.trim()) return null;

  // 1. Check fenced ```json ... ``` or ``` ... ``` blocks (prefer the last valid verdict block).
  const fencedMatches = [...str.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (let i = fencedMatches.length - 1; i >= 0; i -= 1) {
    try {
      const parsed = JSON.parse(fencedMatches[i][1].trim());
      const verdictObj = parseJsonVerdictObject(parsed);
      if (verdictObj) return verdictObj;
    } catch {
      // Ignore non-JSON fenced blocks.
    }
  }

  // 2. Try parsing whole text as JSON.
  try {
    const parsed = JSON.parse(str.trim());
    const verdictObj = parseJsonVerdictObject(parsed);
    if (verdictObj) return verdictObj;
  } catch {
    // Ignore non-JSON prose.
  }

  // 3. Fallback: explicit VERDICT: pass | needs-fix line.
  const lineMatch = [...str.matchAll(/^[ \t]*(?:final[ \t]+)?verdict[ \t]*[:=][ \t]*["'`]?(needs-fix|pass)["'`]?[ \t]*[.!]?[ \t]*$/gim)].at(-1);
  if (lineMatch) {
    return {
      verdict: lineMatch[1].toLowerCase(),
      summary: str.trim().slice(-1500),
      findings: [],
    };
  }
  return null;
}

export function extractReviewFindingsForRepair(jsonlText, { arm } = {}) {
  let latestToolVerdict = null;
  let finalText = '';
  for (const ev of parseJsonl(jsonlText)) {
    const msg = ev?.type === 'message_end' ? ev.message : null;
    if (msg?.role === 'assistant') {
      // Only the final answer can supply a text verdict. Ignore intermediate tool calls.
      finalText = msg.stopReason === 'toolUse' || msg.stopReason === 'error'
        ? '' : textBlocks(msg.content).join('\n').trim();
    }
    const tool = ev?.type === 'tool_execution_end' ? ev : msg?.role === 'toolResult' ? msg : null;
    if (tool?.toolName !== 'modulator_complete_review' || tool.isError) continue;
    const details = tool.result?.details ?? tool.details;
    if (details?.ok === false || (arm && details?.ok !== true)) continue;
    const parsed = parseJsonVerdictObject(details);
    if (parsed) latestToolVerdict = { ...details, ...parsed };
  }

  if (arm === 'vanilla') return extractVerdictFromAssistantText(finalText);
  if (arm) return latestToolVerdict;
  return latestToolVerdict ?? extractVerdictFromAssistantText(finalText);
}

export function hasActionableProductionFinding(reviewPayload) {
  const findings = reviewPayload?.findings;
  // A summary-only needs-fix verdict can still describe an actionable defect.
  if (!Array.isArray(findings) || !findings.length) return true;
  return findings.some(f => {
    if (!f || f.actionable === false) return false;
    const p = String(f.file ?? f.path ?? '').trim().replaceAll('\\', '/');
    return !/(?:^|\/)(?:test|tests|__tests__|spec|docs?)\/|(?:\.test\.|\.spec\.|_test\.|\.md$|\.out$)/i.test(p);
  });
}

const VANILLA_VERDICT_INSTRUCTION =
  'End your final response with a fenced ```json block of the exact shape ' +
  '`{"verdict":"pass"|"needs-fix","summary":"...","findings":[{"severity":"HIGH"|"MED"|"LOW","file":"path","summary":"...","actionable":true}]}`.';

export function buildReviewPrompt({ arm, baseSha, specPath = null, taskPrompt = '', diffStatText = '' }) {
  const normalizedArm = normalizeArmName(arm);
  const seamContextBlock = diffStatText
    ? `\n\nChanged files summary (\`git diff --stat ${baseSha}\`):\n\`\`\`\n${diffStatText.slice(0, 3000)}\n\`\`\``
    : '';
  const target = specPath ? 'the specification at ' + specPath : 'the original task';
  const taskContext = !specPath && taskPrompt ? '\n\nOriginal task:\n' + taskPrompt : '';
  const verdict = normalizedArm === 'vanilla'
    ? VANILLA_VERDICT_INSTRUCTION
    : 'Submit your verdict via modulator_complete_review.';
  return (
    `Perform a fresh-context code review of all changes since ${baseSha} (\`git diff ${baseSha}\` and any untracked files) against ${target}. ` +
    'Inspect callers/producers outside the diff and run independent live verification probes against untested edge/fault clauses. ' +
    verdict + taskContext + seamContextBlock
  );
}

export function buildRepairPrompt({ arm, reviewPayload, baseSha, diffStatText = '' }) {
  const normalizedArm = normalizeArmName(arm);
  const seamContextBlock = diffStatText
    ? `\n\nChanged files summary (\`git diff --stat ${baseSha}\`):\n\`\`\`\n${diffStatText.slice(0, 3000)}\n\`\`\``
    : '';
  const findingsBlock = JSON.stringify(reviewPayload?.findings ?? [], null, 2);
  const closingInstruction = normalizedArm === 'vanilla'
    ? 'Fix every valid production defect cleanly without regressing existing tests, re-run verification, and commit your edits.'
    : 'Fix every valid production defect cleanly without regressing existing tests, re-run verification, commit your edits, and call modulator_complete_build.';

  return (
    'A fresh-context review of your implementation returned needs-fix.\n\n' +
    `Summary: ${reviewPayload?.summary ?? 'Actionable defects found.'}\n\n` +
    `Findings:\n${findingsBlock}${seamContextBlock}\n\n` +
    closingInstruction
  );
}

/**
 * Builds the exact Pi CLI arguments and environment overrides for a single arm run.
 * Applies `--tools` uniformly across all arms (defaulting to `+grep,+find,+ls`) for tool parity
 * unless explicitly overridden with `tools: null` or `tools: 'default'`.
 */
export function buildArmPiInvocation({
  arm,
  model,
  profile = 'deepseek-official-v2',
  sha256 = null,
  thinking = null,
  tools = DEFAULT_PARITY_TOOLS,
  role = 'build',
  specPath = null,
  prompt,
  extensionPath = EXTENSION_PATH,
  skillsPath = SKILLS_PATH,
}) {
  const normalizedArm = normalizeArmName(arm);
  const toolsFlag = normalizeToolsOption(tools);
  const args = ['--mode', 'json', '--no-session', '--no-extensions'];
  const env = {};

  if (toolsFlag) {
    args.push('--tools', toolsFlag);
  }

  if (normalizedArm === 'vanilla') {
    args.push('--no-skills');
  } else if (normalizedArm === 'profiled' || normalizedArm === 'shadow') {
    args.push('-e', extensionPath, '--no-skills');
    if (skillsPath) args.push('--skill', skillsPath);
    args.push('--modulator-profile', profile);
    if (sha256) args.push('--modulator-sha256', sha256);

    if (role === 'review') {
      args.push('--modulator-role', 'review');
      if (specPath) args.push('--modulator-spec', specPath);
    } else if (specPath) {
      args.push('--modulator-role', 'build', '--modulator-spec', specPath);
    } else if (role === 'build') {
      args.push('--modulator-role', 'build');
    }

    // Keep the CLI tool selection intact when the extension activates its contract tools.
    if (toolsFlag) env.PI_MODULATOR_PRESERVE_TOOLS = '1';
    if (normalizedArm === 'shadow') {
      env.MODULATOR_SHADOW = '1';
    }
  }

  args.push('--model', model);
  if (thinking) args.push('--thinking', thinking);
  args.push(prompt);
  return { args, env };
}

function runPi({ pi, cwd, args, env, outFile, timeoutMs }) {
  const childEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  for (const name of [
    'GH_TOKEN', 'GITHUB_TOKEN', 'MODULATOR_SHADOW', 'PI_MODULATOR_OFF',
    'PI_MODULATOR_SPEC', 'PI_MODULATOR_PRESERVE_TOOLS',
  ]) delete childEnv[name];
  Object.assign(childEnv, env);

  // Write stdout directly to disk. A descendant holding a pipe open must not
  // keep the harness waiting after Pi exits.
  const group = process.platform !== 'win32';
  const started = performance.now();
  const fd = openSync(outFile, 'w');
  let child;
  try {
    child = spawn(pi, args, { cwd, env: childEnv, detached: group, stdio: ['ignore', fd, 'pipe'] });
  } finally {
    closeSync(fd);
  }

  return new Promise((resolvePromise, reject) => {
    let stderr = '';
    let timedOut = false;
    child.stderr.on('data', d => {
      stderr = (stderr + d).slice(-4000);
    });
    function terminate() {
      // A hard deadline applies to the tool subprocesses as well as Pi.
      if (group && child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
          return;
        } catch {
          // The group may already have exited.
        }
      }
      child.kill('SIGKILL');
    }

    const timer = timeoutMs > 0 ? setTimeout(() => {
      timedOut = true;
      terminate();
    }, Math.max(1, timeoutMs - (performance.now() - started))) : null;

    // Pi runs in a separate process group. Forward cancellation instead of
    // leaving it running when the operator interrupts the harness.
    let cancelled = false;
    function cancel() {
      cancelled = true;
      terminate();
    }
    process.once('SIGINT', cancel);
    process.once('SIGTERM', cancel);
    function cleanup() {
      clearTimeout(timer);
      process.off('SIGINT', cancel);
      process.off('SIGTERM', cancel);
      child.stderr.destroy();
    }
    child.once('error', error => {
      cleanup();
      reject(error);
    });
    child.once('exit', (code, signal) => {
      cleanup();
      if (cancelled) return reject(new Error('A/B run cancelled'));
      resolvePromise({ code, signal, timedOut, stderr, wallMs: Math.round(performance.now() - started) });
    });
  });
}

function copyRepository(repo, work) {
  const git = (...args) => spawnSync('git', args, { cwd: work, encoding: 'utf8' });
  mkdirSync(work, { recursive: true });
  if (existsSync(join(repo, '.git'))) {
    // Export HEAD cleanly via `git archive` so zero dangling objects, stashes,
    // remotes, or upstream history can leak into the working copy.
    const archive = spawnSync('git', ['archive', '--format=tar', 'HEAD'], {
      cwd: repo,
      maxBuffer: 512 * 1024 * 1024,
    });
    if (archive.status === 0 && archive.stdout?.length) {
      const untar = spawnSync('tar', ['-xf', '-'], {
        cwd: work,
        input: archive.stdout,
        encoding: 'utf8',
      });
      if (untar.status !== 0) throw new Error(`tar extract failed for ${repo}: ${untar.stderr}`);
    } else {
      cpSync(repo, work, {
        recursive: true,
        filter: src => !src.endsWith('/.git') && !src.includes('/.git/'),
      });
    }
  } else {
    cpSync(repo, work, {
      recursive: true,
      filter: src => !src.endsWith('/.git') && !src.includes('/.git/'),
    });
  }
  git('init', '--quiet');
  git('add', '.');
  const commit = git(
    '-c', 'user.name=modulator-ab',
    '-c', 'user.email=modulator-ab@example.invalid',
    'commit', '--quiet', '-m', 'task start',
  );
  if (commit.status !== 0) throw new Error(`could not commit copy of ${repo}: ${commit.stderr}`);
}

function applyReviewPatch(work, patchPath) {
  const apply = spawnSync('git', ['apply', '--whitespace=nowarn', patchPath], { cwd: work, encoding: 'utf8' });
  if (apply.status !== 0) {
    throw new Error(`git apply failed for patch ${patchPath}: ${apply.stderr || apply.stdout}`);
  }
}

function getHeadSha(work) {
  const res = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: work, encoding: 'utf8' });
  return res.status === 0 ? res.stdout.trim() : 'HEAD';
}

function isExcludedPatchPath(relPath) {
  const p = relPath.replace(/\\/g, '/');
  const segments = p.split('/');
  if (segments.includes('node_modules') || segments.includes('.git') || segments.includes('target')) return true;
  if (/\.(sqlite|sqlite3|db)(-wal|-shm|-journal)?$/i.test(p)) return true;
  return false;
}

/**
 * Capture unified diff of all tracked modifications and untracked non-node_modules files
 * in `workDir` against `baseRef` (default: HEAD), restoring intent-to-add state afterwards.
 */
export function captureCandidatePatch(workDir, patchFile, baseRef = 'HEAD') {
  const git = (args, opts = {}) =>
    spawnSync('git', args, { cwd: workDir, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, ...opts });

  let addedIntent = [];
  if (existsSync(join(workDir, '.git'))) {
    const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']);
    if (untracked.status === 0 && untracked.stdout) {
      addedIntent = untracked.stdout
        .split('\0')
        .filter(Boolean)
        .filter(rel => !isExcludedPatchPath(rel));
    }
    if (addedIntent.length > 0) {
      git(['add', '-N', '--', ...addedIntent]);
    }
  }

  let patch = '';
  try {
    const diff = git(['diff', '--no-ext-diff', baseRef]);
    if (diff.status === 0) {
      patch = diff.stdout ?? '';
    }
  } finally {
    if (addedIntent.length > 0) {
      git(['reset', '--quiet', '--', ...addedIntent]);
    }
  }

  if (patchFile) {
    mkdirSync(dirname(patchFile), { recursive: true });
    writeFileSync(patchFile, patch, 'utf8');
  }
  return patch;
}

export function resolveTaskSpec(specRaw, tasksDir, workDir) {
  if (!specRaw) return null;
  if (isAbsolute(specRaw)) return specRaw;
  const inWork = resolve(workDir, specRaw);
  if (existsSync(inWork)) return inWork;
  const fromTasks = resolve(tasksDir, specRaw);
  if (existsSync(fromTasks)) return fromTasks;
  return specRaw;
}

/**
 * Read and normalize a grader's `check-report.json` (`{ passed, total, checks }`).
 */
export function readCheckReport(reportPath) {
  if (!reportPath || !existsSync(reportPath)) return null;
  try {
    const raw = JSON.parse(readFileSync(reportPath, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    const checks = Array.isArray(raw.checks) ? raw.checks : [];
    const total = Number.isFinite(Number(raw.total)) ? Number(raw.total) : checks.length;
    const passed = Number.isFinite(Number(raw.passed))
      ? Number(raw.passed)
      : checks.filter(c => c && (c.ok === true || c.pass === true)).length;
    return { passed, total, checks };
  } catch {
    return null;
  }
}

/**
 * Grade a completed run for either build or review role.
 */
export function gradeRun({
  task,
  workDir,
  tasksDir,
  runDir,
  resultFile,
  checkReportFile,
  metrics,
  execCheck = (cmd, opts) => spawnSync('sh', ['-c', cmd], opts),
}) {
  const role = task.role ?? 'build';
  const resolvedRunDir = runDir ?? dirname(resultFile);
  const resolvedCheckReport = checkReportFile ?? join(resolvedRunDir, 'check-report.json');

  if (task.check) {
    const check = execCheck(task.check, {
      cwd: workDir,
      encoding: 'utf8',
      timeout: 10 * 60_000,
      env: {
        ...process.env,
        AB_TASK_DIR: tasksDir,
        AB_RESULT_FILE: resultFile,
        AB_RUN_DIR: resolvedRunDir,
        AB_CHECK_REPORT: resolvedCheckReport,
      },
    });
    const checkReport = readCheckReport(resolvedCheckReport);
    const reportValid = checkReport
      ? (checkReport.total > 0 && checkReport.passed === checkReport.total && (!Array.isArray(checkReport.checks) || checkReport.checks.length === 0 || checkReport.checks.every(c => c.ok)))
      : true;
    return {
      pass: check.status === 0 && reportValid,
      checkLog: `${check.stdout ?? ''}${check.stderr ?? ''}`,
      gradedBy: 'check',
      checkReport,
    };
  }

  if (role === 'review' && task.expected_verdict) {
    const actual = metrics.reviewVerdict ?? null;
    const expected = String(task.expected_verdict).trim().toLowerCase();
    const pass = actual === expected;
    return {
      pass,
      checkLog: `expected_verdict=${expected}, actual_reviewVerdict=${actual ?? '(none)'}\n`,
      gradedBy: 'expected_verdict',
      checkReport: null,
    };
  }

  throw new Error(`Task ${JSON.stringify(task.name)} has no grading mechanism ("check" or review "expected_verdict")`);
}

function validateTask(task, tasksDir, defaultRole, defaultSpec) {
  const role = (task.role ?? defaultRole ?? 'build').trim().toLowerCase();
  if (role !== 'build' && role !== 'review') {
    throw new Error(`Task ${JSON.stringify(task.name ?? task)} has invalid role ${JSON.stringify(role)}; expected "build" or "review"`);
  }
  for (const key of ['name', 'repo', 'prompt']) {
    if (!task[key]) throw new Error(`Task ${JSON.stringify(task.name ?? task)} is missing "${key}"`);
  }
  if (typeof task.name !== 'string' || !task.name.trim() || /[/\\\0]/.test(task.name) || ['.', '..'].includes(task.name)) {
    throw new Error('Task name must be a single directory name: ' + JSON.stringify(task.name));
  }
  if (role === 'build' && !task.check) {
    throw new Error(`Build task ${JSON.stringify(task.name)} is missing "check"`);
  }
  if (role === 'review' && !task.check && !task.expected_verdict) {
    throw new Error(`Review task ${JSON.stringify(task.name)} requires either "check" or "expected_verdict"`);
  }
  const repo = resolve(tasksDir, task.repo);
  if (!existsSync(repo)) throw new Error(`Task ${JSON.stringify(task.name)} repo does not exist: ${repo}`);
  let patch = null;
  if (task.patch) {
    patch = resolve(tasksDir, task.patch);
    if (!existsSync(patch)) throw new Error(`Task ${JSON.stringify(task.name)} patch does not exist: ${patch}`);
  }
  return {
    ...task,
    role,
    repo,
    patch,
    spec: task.spec ?? defaultSpec ?? null,
  };
}

export function collectResults(outDir) {
  const results = [];
  if (!existsSync(outDir)) return results;
  for (const taskEntry of readdirSync(outDir).sort()) {
    const taskDir = join(outDir, taskEntry);
    if (!statSync(taskDir).isDirectory()) continue;
    for (const runEntry of readdirSync(taskDir).sort()) {
      const runDir = join(taskDir, runEntry);
      if (!statSync(runDir).isDirectory()) continue;
      const file = join(runDir, 'result.json');
      if (existsSync(file)) {
        const raw = JSON.parse(readFileSync(file, 'utf8'));
        const log = join(runDir, 'events.jsonl');
        const events = existsSync(log) ? metricsFromJsonl(readFileSync(log, 'utf8')) : null;
        const result = reconcileRunMetrics(raw, events);
        result.arm = normalizeArmName(result.arm ?? runEntry.replace(/-\d+$/, ''));
        // Backfill check-report.json if present on disk and not yet embedded in result.json
        if (result.checksTotal == null) {
          const report = readCheckReport(join(runDir, 'check-report.json'));
          if (report) {
            result.checksPassed = report.passed;
            result.checksTotal = report.total;
            result.checks = report.checks;
          }
        }
        results.push(result);
      }
    }
  }
  return results;
}

function formatCounters(map) {
  return Object.entries(map).sort().map(([id, n]) => id + '×' + n).join(' ') || '—';
}

export function summarizeResults(results) {
  return computeArmSummary(results).map(s => ({
    arm: s.arm,
    runs: s.runs,
    passed: s.passedCount + '/' + s.runs + (s.infraErrorCount ? ' (+' + s.infraErrorCount + ' infra)' : ''),
    timeouts: s.timedOutCount,
    checks: s.sumChecksTotal ? s.sumChecksPassed + '/' + s.sumChecksTotal : '—',
    'median wall s': s.runs ? (s.medianWallMs / 1000).toFixed(0) : '—',
    'median turns': s.runs ? s.medianTurns : '—',
    'single-call turns': s.runs ? s.singleCallPct + '%' : '—',
    'cache hit': s.cacheHitShare == null ? '—' : (s.cacheHitShare * 100).toFixed(1) + '%',
    'median cost $': s.runs ? s.medianCostUsd.toFixed(4) : '—',
    'total cost $': s.totalCostUsd.toFixed(4),
    tokens: s.totalInputTokens + s.totalOutputTokens + s.totalCacheReadTokens + s.totalCacheWriteTokens,
    'injected B': s.totalInjectedBytes,
    acted: formatCounters(s.acted),
    artifacts: formatCounters(s.artifactRecords),
    'would have fired': formatCounters(s.wouldHaveFired),
  }));
}

export function printSummary(outDir) {
  const results = collectResults(outDir);
  if (!results.length) fail(`No result.json files under ${outDir}`);
  const rows = summarizeResults(results);
  console.log(`\n${results.length} runs in ${outDir}\n`);
  console.table(rows);
  console.log('Small samples vary run to run. Use --repeats and multiple tasks before drawing conclusions.');
  return rows;
}

// --- Pure-Node ZIP archive builder (IEEE CRC32 + DEFLATE/STORE) ---

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeZipNode(baseDir, relFiles, outZipPath) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const rel of relFiles) {
    const posixName = rel.replace(/\\/g, '/');
    const nameBuf = Buffer.from(posixName, 'utf8');
    const data = readFileSync(join(baseDir, rel));
    const checksum = crc32(data);
    const deflated = deflateRawSync(data);
    const useDeflate = deflated.length < data.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : data;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x0021, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x0021, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(relFiles.length, 8);
  eocd.writeUInt16LE(relFiles.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  mkdirSync(dirname(outZipPath), { recursive: true });
  writeFileSync(outZipPath, Buffer.concat([...localParts, centralBuf, eocd]));
}

export function createZipArchive(baseDir, relFiles, outZipPath, { preferNode = false } = {}) {
  const absBase = resolve(baseDir);
  const absZip = resolve(outZipPath);
  mkdirSync(dirname(absZip), { recursive: true });
  rmSync(absZip, { force: true });

  if (!preferNode) {
    const zipRun = spawnSync('zip', ['-q', absZip, '--', ...relFiles], {
      cwd: absBase,
      encoding: 'utf8',
    });
    if (zipRun.status === 0 && existsSync(absZip)) {
      return { zipPath: absZip, engine: 'system-zip', fileCount: relFiles.length };
    }
  }

  writeZipNode(absBase, relFiles, absZip);
  return { zipPath: absZip, engine: 'node-zip', fileCount: relFiles.length };
}

/**
 * Build a summary object for `summary.json`,
 * reconciling timeline injection bytes, artifact records vs intervention actions,
 * cache hit share, token counts, spend, per-stage elapsed times, and cutoff/timeout status.
 */
export function buildSummaryData(outDir) {
  const results = collectResults(outDir);
  if (!results.length) {
    throw new Error(`No result.json files under ${outDir}`);
  }
  return {
    generatedAt: new Date().toISOString(),
    metricsDefinition: INJECTED_BYTES_DEFINITION,
    totalRuns: results.length,
    arms: computeArmSummary(results),
    table: summarizeResults(results),
    runs: results.map(r => {
      const split = splitActedAndArtifacts(r.acted, r.artifactRecords);
      const inputTokens = Number(r.inputTokens ?? 0);
      const outputTokens = Number(r.outputTokens ?? 0);
      const cacheReadTokens = Number(r.cacheReadTokens ?? 0);
      const cacheWriteTokens = Number(r.cacheWriteTokens ?? 0);
      return {
        task: r.task,
        role: r.role ?? 'build',
        arm: r.arm,
        repeat: r.repeat ?? 1,
        executionOrder: r.executionOrder ?? null,
        seed: r.seed ?? null,
        interleave: r.interleave ?? null,
        model: r.model ?? null,
        profile: r.profile ?? null,
        thinking: r.thinking ?? null,
        tools: r.tools ?? null,
        pass: Boolean(r.pass),
        graderPassed: r.graderPassed ?? null,
        gradedBy: r.gradedBy ?? 'check',
        checksPassed: r.checksPassed ?? null,
        checksTotal: r.checksTotal ?? null,
        budgetMs: r.budgetMs ?? null,
        wallMs: r.wallMs ?? 0,
        timedOut: Boolean(r.timedOut),
        exitReason: r.exitReason ?? 'completed',
        cutoffStage: r.cutoffStage ?? null,
        cutoffReason: r.cutoffReason ?? null,
        piExitCode: r.piExitCode === undefined ? 0 : r.piExitCode,
        piSignal: r.piSignal ?? null,
        infraError: Boolean(r.infraError),
        turns: r.turns ?? 0,
        singleCallTurns: r.singleCallTurns ?? 0,
        toolCalls: r.toolCalls ?? 0,
        errors: r.errors ?? 0,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        cacheHitShare: r.cacheHitShare !== undefined
          ? r.cacheHitShare
          : computeCacheHitShare({ inputTokens, cacheReadTokens, cacheWriteTokens }),
        costUsd: r.costUsd ?? 0,
        injectedBytes: Number(r.injectedBytes ?? 0),
        startInjectedBytes: Number(r.startInjectedBytes ?? 0),
        midSessionInjectedBytes: Number(r.midSessionInjectedBytes ?? 0),
        injectedMessages: Number(r.injectedMessages ?? 0),
        startMessages: Number(r.startMessages ?? 0),
        midSessionMessages: Number(r.midSessionMessages ?? 0),
        acted: split.acted,
        interventionCount: split.interventionCount,
        artifactRecords: split.artifactRecords,
        artifactRecordCount: split.artifactRecordCount,
        wouldHaveFired: r.wouldHaveFired ?? {},
        buildCompleted: Boolean(r.buildCompleted),
        reviewVerdict: r.reviewVerdict ?? null,
        reviewFindingsCount: Number(r.reviewFindingsCount ?? 0),
        ...(r.phases ? { phases: normalizePhases(r.phases) } : {}),
      };
    }),
  };
}

/**
 * Bundle selected run artifacts without working trees. Logs and patches are unredacted.
 */
export function createProofBundle(outDir, zipPath = join(resolve(outDir), 'proof-bundle.zip'), options = {}) {
  const absOutDir = resolve(outDir);
  const absZipPath = resolve(zipPath);

  const summaryData = buildSummaryData(absOutDir);
  const summaryPath = join(absOutDir, 'summary.json');
  writeFileSync(summaryPath, `${JSON.stringify(summaryData, null, 2)}\n`, 'utf8');

  const reportPath = join(absOutDir, 'report.html');
  generateAbHtmlReport(absOutDir, reportPath);

  const relFiles = ['summary.json', 'report.html'];
  for (const taskEntry of readdirSync(absOutDir).sort()) {
    const taskDir = join(absOutDir, taskEntry);
    if (!statSync(taskDir).isDirectory()) continue;
    for (const runEntry of readdirSync(taskDir).sort()) {
      const runDir = join(taskDir, runEntry);
      if (!statSync(runDir).isDirectory()) continue;
      if (!existsSync(join(runDir, 'result.json'))) continue;
      for (const fileName of BUNDLE_RUN_FILES) {
        if (existsSync(join(runDir, fileName))) {
          relFiles.push(`${taskEntry}/${runEntry}/${fileName}`);
        }
      }
    }
  }

  const archive = createZipArchive(absOutDir, relFiles, absZipPath, options);
  return {
    ...archive,
    summaryPath,
    reportPath,
    files: relFiles,
  };
}

function skippedStage(reason, budgetMs = 0) {
  return {
    skipped: true,
    skippedReason: reason,
    wallMs: 0,
    budgetMs,
    turns: 0,
    singleCallTurns: 0,
    toolCalls: 0,
    errors: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cacheHitShare: null,
    costUsd: 0,
    acted: {},
    interventionCount: 0,
    artifactRecords: {},
    artifactRecordCount: 0,
    wouldHaveFired: {},
    injectedBytes: 0,
    startInjectedBytes: 0,
    midSessionInjectedBytes: 0,
    injectedMessages: 0,
    startMessages: 0,
    midSessionMessages: 0,
    exitCode: null,
    signal: null,
    timedOut: false,
    exitReason: 'skipped',
  };
}

function validateTaskOutput(outDir, name) {
  const taskDir = join(outDir, name);
  const info = lstatSync(taskDir, { throwIfNoEntry: false });
  if (info && !info.isDirectory()) {
    throw new Error('Expected a real directory for task output: ' + taskDir);
  }
}

async function runStages({ opts, task, arm, work, dir, baseSha, specPath }) {
  const totalBudgetMs = opts.timeoutMs;
  const phases = {};
  const logs = [];
  let lastRun = { code: null, signal: null };
  let reviewPayload;
  let cutoffStage = null;
  let cutoffReason = null;
  let exitReason = 'completed';
  let stderr = '';
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const remaining = () => computeStageBudget({ totalBudgetMs, elapsedMs: elapsed() });

  function exhaustBudget(stage) {
    phases[stage] = skippedStage('budget_exhausted');
    cutoffStage = stage;
    cutoffReason = 'budget_exhausted';
    exitReason = 'timeout';
  }

  async function execute(stage, prompt) {
    const primary = stage === task.role;
    const role = stage === 'review' ? 'review' : 'build';
    if (arm === 'vanilla' && specPath && (primary || stage === 'repair')) {
      prompt += '\n\nRead the specification at ' + specPath + '.';
    }
    if (primary && role === 'review' && arm === 'vanilla' && task.expected_verdict) {
      prompt += '\n\n' + VANILLA_VERDICT_INSTRUCTION;
    }
    const { args, env } = buildArmPiInvocation({
      arm, role, prompt, specPath,
      model: opts.model, profile: opts.profile, sha256: opts.sha256,
      thinking: opts.thinking, tools: opts.tools,
    });
    const outFile = join(dir, primary ? 'events.jsonl' : stage + '-events.jsonl');
    const budget = remaining();
    if (!budget.allowed) return exhaustBudget(stage);

    lastRun = await runPi({ pi: opts.pi, cwd: work, args, env, outFile, timeoutMs: budget.timeoutMs });
    if (lastRun.stderr) stderr = (stderr + '\n[' + stage + '] ' + lastRun.stderr).slice(-4000);
    const log = readFileSync(outFile, 'utf8');
    logs.push(log.trimEnd());
    const metrics = metricsFromJsonl(log);
    exitReason = classifyExitReason({ ...lastRun, lastStopReason: metrics.lastStopReason });
    if (role === 'review') {
      reviewPayload = extractReviewFindingsForRepair(log, { arm });
      metrics.reviewVerdict = reviewPayload?.verdict ?? null;
      metrics.reviewFindingsCount = reviewPayload?.findings.length ?? 0;
      if (!reviewPayload && exitReason === 'completed' && (!primary || task.expected_verdict)) {
        exitReason = 'missing_verdict';
      }
    }
    if (exitReason !== 'completed') {
      cutoffStage = stage;
      cutoffReason = exitReason;
    }
    phases[stage] = {
      ...metrics,
      wallMs: lastRun.wallMs,
      budgetMs: budget.timeoutMs,
      exitCode: lastRun.code,
      signal: lastRun.signal,
      timedOut: lastRun.timedOut,
      exitReason,
      skipped: false,
      skippedReason: null,
    };
  }

  await execute(task.role, task.prompt);
  if (opts.reviewRepair && task.role === 'build' && opts.reviewRepairArms.includes(arm)) {
    let diffStatText = '';
    if (exitReason !== 'completed') {
      phases.review = skippedStage(exitReason === 'timeout' ? 'budget_exhausted' : 'build_failed');
    } else {
      const budget = remaining();
      if (!budget.allowed) {
        exhaustBudget('review');
      } else {
        const diff = spawnSync('git', ['diff', '--stat', baseSha], {
          cwd: work, encoding: 'utf8', timeout: budget.timeoutMs, killSignal: 'SIGKILL',
        });
        if (diff.error?.code === 'ETIMEDOUT') {
          exhaustBudget('review');
        } else {
          if (diff.status === 0) diffStatText = diff.stdout.trim();
          await execute('review', buildReviewPrompt({ arm, baseSha, specPath, taskPrompt: task.prompt, diffStatText }));
        }
      }
    }

    if (exitReason !== 'completed') {
      phases.repair = skippedStage(phases.review.skippedReason ??
        (exitReason === 'timeout' ? 'budget_exhausted' : 'review_failed'));
    } else if (reviewPayload.verdict === 'pass') {
      phases.repair = skippedStage('review_passed');
    } else if (!hasActionableProductionFinding(reviewPayload)) {
      phases.repair = skippedStage('no_actionable_findings');
    } else {
      await execute('repair', buildRepairPrompt({ arm, reviewPayload, baseSha, diffStatText }));
    }
  }

  const metrics = mergePhaseMetrics(Object.values(phases));
  // Include work between Pi launches in the wall clock, excluding grading and bundling.
  metrics.wallMs = elapsed();
  if (logs.length > 1) {
    writeFileSync(join(dir, 'events.jsonl'), logs.filter(Boolean).join('\n') + '\n', 'utf8');
  }
  const timedOut = exitReason === 'timeout';
  return {
    metrics, phases, lastRun, stderr, timedOut, exitReason, cutoffStage, cutoffReason,
    infra: detectInfraError(metrics, { ...lastRun, timedOut }),
  };
}

async function runAb(values) {
  let opts;
  try {
    opts = validateRunOptions(values);
  } catch (err) {
    fail(`${err.message}\n\n${USAGE}`);
  }

  const parsed = JSON.parse(readFileSync(opts.tasksFile, 'utf8'));
  if (!Array.isArray(parsed.tasks) || parsed.tasks.length === 0) {
    fail('tasks.json needs a non-empty "tasks" array');
  }
  const tasksDir = dirname(opts.tasksFile);
  let tasks;
  try {
    tasks = parsed.tasks.map(t => validateTask(t, tasksDir, opts.defaultRole, opts.defaultSpec));
    const names = new Set();
    for (const { name } of tasks) {
      const key = name.normalize('NFC').toLowerCase();
      if (names.has(key)) throw new Error('Duplicate task name would overwrite run output: ' + name);
      names.add(key);
      validateTaskOutput(opts.outDir, name);
    }
  } catch (err) {
    fail(err.message);
  }

  const schedule = buildRunSchedule({
    tasks,
    arms: opts.arms,
    repeats: opts.repeats,
    interleave: opts.interleave,
    seed: opts.seed,
  });

  for (const entry of schedule) {
    const { repeat: n, task, arm } = entry;
    const dir = join(opts.outDir, task.name, `${arm}-${n}`);
    validateTaskOutput(opts.outDir, task.name);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    // Keep the working copy separate from sibling outputs by default. This is not a sandbox.
    const isolatedParent = opts.keep ? dir : mkdtempSync(join(realpathSync(tmpdir()), 'modulator-ab-work-'));
    const work = join(isolatedParent, 'work');
    try {
      await runEntry({ opts, entry, work, dir, tasksDir, scheduleLength: schedule.length });
    } finally {
      if (!opts.keep) rmSync(isolatedParent, { recursive: true, force: true });
    }
  }

  printSummary(opts.outDir);
}

async function runEntry({ opts, entry, work, dir, tasksDir, scheduleLength }) {
  const { sequenceIndex, repeat: n, task, arm } = entry;
  copyRepository(task.repo, work);
  if (task.role === 'review' && task.patch) {
    applyReviewPatch(work, task.patch);
  }
  const baseSha = getHeadSha(work);

  const specPath = resolveTaskSpec(task.spec, tasksDir, work);
  process.stdout.write(`[${sequenceIndex}/${scheduleLength}] ${task.name} [${task.role}] · ${arm} · run ${n}: `);
  const { metrics, phases, lastRun, stderr, timedOut, exitReason, cutoffStage, cutoffReason, infra } =
    await runStages({ opts, task, arm, work, dir, baseSha, specPath });

  // Capture candidate.patch before check runs or work/ is deleted.
  captureCandidatePatch(work, join(dir, 'candidate.patch'), baseSha);

  const resultFile = join(dir, 'result.json');
  const checkReportFile = join(dir, 'check-report.json');
  const baseResult = {
    task: task.name,
    role: task.role,
    arm,
    repeat: n,
    executionOrder: sequenceIndex,
    seed: opts.seed,
    interleave: opts.interleave,
    model: opts.model,
    profile: arm === 'vanilla' ? null : opts.profile,
    thinking: opts.thinking,
    tools: opts.tools,
    budgetMs: opts.timeoutMs,
    piExitCode: lastRun.code,
    piSignal: lastRun.signal,
    timedOut,
    exitReason,
    cutoffStage,
    cutoffReason,
    ...metrics,
    infraError: infra.infraError,
    infraErrorMessage: infra.infraErrorMessage,
    phases,
  };
  // Write preliminary result.json before check so review check scripts can read AB_RESULT_FILE.
  writeFileSync(resultFile, `${JSON.stringify(baseResult, null, 2)}\n`);

  const grade = gradeRun({
    task,
    workDir: work,
    tasksDir,
    runDir: dir,
    resultFile,
    checkReportFile,
    metrics,
  });
  const finalResult = {
    ...baseResult,
    graderPassed: grade.pass,
    pass: grade.pass && !infra.infraError && exitReason === 'completed',
    gradedBy: grade.gradedBy,
    ...(grade.checkReport
      ? {
          checksPassed: grade.checkReport.passed,
          checksTotal: grade.checkReport.total,
          checks: grade.checkReport.checks,
        }
      : {}),
  };
  writeFileSync(resultFile, `${JSON.stringify(finalResult, null, 2)}\n`);
  writeFileSync(join(dir, 'check.log'), grade.checkLog);
  if (exitReason !== 'completed') writeFileSync(join(dir, 'pi-stderr.log'), stderr);
  const verdictTag = task.role === 'review' ? `, verdict=${finalResult.reviewVerdict ?? 'none'}` : '';
  const checksTag = finalResult.checksTotal > 0 ? ` (${finalResult.checksPassed}/${finalResult.checksTotal} checks)` : '';
  const statusLabel = finalResult.infraError
    ? `INFRA (${finalResult.infraErrorMessage})`
    : exitReason !== 'completed'
      ? `FAIL (${exitReason} during ${cutoffStage})`
      : finalResult.pass ? 'pass' : 'FAIL';
  console.log(
    `${statusLabel}${checksTag} in ${(finalResult.wallMs / 1000).toFixed(0)}s, ${finalResult.turns} turns${verdictTag}, $${finalResult.costUsd.toFixed(4)}`,
  );
}

async function main() {
  let parsed;
  try {
    parsed = parseAbArgs();
  } catch (err) {
    fail(`${err.message}\n\n${USAGE}`);
  }
  const { values, positionals } = parsed;
  const [command, dir] = positionals;
  if (values.help || command === 'help') {
    console.log(USAGE);
    process.exit(0);
  }
  if (command === 'run') {
    await runAb(values);
  } else if (command === 'summary') {
    printSummary(resolve(dir ?? values.out ?? 'modulator-ab'));
  } else if (command === 'visualize') {
    const abDir = resolve(dir ?? 'modulator-ab');
    const reportPath = values.out ? resolve(values.out) : join(abDir, 'report.html');
    try {
      const { outPath, data } = generateAbHtmlReport(abDir, reportPath);
      console.log(`Wrote A/B HTML report (${data.runs.length} runs) to ${outPath}`);
    } catch (err) {
      fail(err.message);
    }
  } else if (command === 'bundle') {
    const abDir = resolve(dir ?? 'modulator-ab');
    const zipPath = values.out ? resolve(values.out) : join(abDir, 'proof-bundle.zip');
    try {
      const result = createProofBundle(abDir, zipPath);
      console.log(`Wrote proof bundle (${result.fileCount} files via ${result.engine}) to ${result.zipPath}`);
    } catch (err) {
      fail(err.message);
    }
  } else {
    fail(USAGE);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  await main();
}
