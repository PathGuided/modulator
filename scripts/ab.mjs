#!/usr/bin/env node
// Standalone, reproducible A/B evaluation harness for @pathguided/modulator.
//
//   node scripts/ab.mjs run --tasks tasks.json --model deepseek/deepseek-flash [options]
//   node scripts/ab.mjs summary <out dir>
//   node scripts/ab.mjs visualize <out dir> [--out <report.html>]
//   node scripts/ab.mjs bundle <out dir> [--out <proof-bundle.zip>]
//
// Arms:
//   vanilla    stock Pi (--no-extensions --no-skills) with matched discovery tools
//   profiled   Pi with extensions/modulator.ts + --skill <skills> + --modulator-profile <profile>
//   shadow     same as profiled with --modulator-mode silent (zero injected bytes, telemetry only)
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
import { createHash, randomBytes, randomInt } from 'node:crypto';
import {
  chmodSync,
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
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { stringifyYaml } from '../src/packs/local-files.mjs';
import { parseArgs } from 'node:util';
import { deflateRawSync } from 'node:zlib';
import { spawnPi, stopPi } from '../src/adapters/pi/pi-process.mjs';
import { reviewFinishFields } from '../src/adapters/pi/spawn-review.mjs';
import { buildPiAdapterCapabilities } from '../src/adapters/pi/index.mjs';
import { commandMatch, computePackDigest, validateRulePack } from '../src/contracts/index.mjs';
import { timingExclusion, timingRules } from '../src/core/timing.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { hangupStopsRun } from '../src/hangup.mjs';
import {
  analyzePairedRuns,
  computeScorecard,
  PAIRED_VERDICTS,
  renderPairedAnalysisMarkdown,
  renderPairedOutcomeLines,
  renderScorecardMarkdown,
  renderScorecardText,
} from '../src/eval/index.mjs';
import {
  assertPackNoPrivilegeExpansion,
  createTrustStore,
  DEFAULT_BUNDLED_PACKS_DIR,
  discoverPacks,
  loadPackFile,
  resolvePacks,
} from '../src/packs/index.mjs';
import {
  classifyExitReason,
  computeCacheHitShare,
  INJECTED_BYTES_DEFINITION,
  metricsFromJsonl,
  normalizeContaminationAudit,
  normalizePhases,
  parseJsonl,
  reconcileRunMetrics,
  splitActedAndArtifacts,
  textBlocks,
} from '../src/run-metrics.mjs';
import {
  readBuildAcceptance,
  readSelfReview,
  reviewActivityRows,
  reviewContrast,
  reviewEligibility,
  reviewNeverPossible,
  reviewReasonLines,
  reviewVerdictRows,
  selfReviewResult,
  summarizeReviewActivity,
  summarizeReviewVerdicts,
} from './ab-reviews.mjs';
import {
  computeArmSummary,
  extractTurnTimeline,
  generateAbHtmlReport,
  readRunV2Records,
  V2_RECORD_DIRS,
} from './visualize-ab.mjs';

export const EXTENSION_PATH = fileURLToPath(new URL('../extensions/modulator.ts', import.meta.url));
export const SKILLS_PATH = fileURLToPath(new URL('../pi-skills', import.meta.url));
export const V1_ARMS = Object.freeze(['vanilla', 'shadow', 'profiled']);
export const TIMING_ARMS = Object.freeze([
  't0-none',
  't1-upfront',
  't2-trigger',
  't3-upfront-trigger',
  't4-yoked-reminder',
  't2-live-facts',
]);
export const PRODUCT_FRONTIER_ARMS = Object.freeze([
  'p0-stock',
  'p1-rules-only',
  'p2-default-pack',
  'p3-frontier',
]);
export const SINGLE_RULE_ARMS = Object.freeze([
  'rule-enabled',
  'rule-disabled',
  'rule-silent',
]);
export const V2_ARMS = Object.freeze([
  'dev-static',
  ...TIMING_ARMS,
  ...PRODUCT_FRONTIER_ARMS,
  ...SINGLE_RULE_ARMS,
]);
export const VALID_ARMS = Object.freeze([...V1_ARMS, ...V2_ARMS]);
export const PARITY_DISCOVERY_TOOLS = Object.freeze(['grep', 'find', 'ls']);
export const DEFAULT_PARITY_TOOLS = '+grep,+find,+ls';
export const UPFRONT_GUIDANCE_MARKER = '<!-- pi-modulator:upfront-guidance -->';

const RE_SLUG = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const RE_STACK_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export const BUNDLE_RUN_FILES = Object.freeze([
  'result.json',
  'check-report.json',
  'check.log',
  'candidate.patch',
  'events.jsonl',
  'review-events.jsonl',
  'repair-events.jsonl',
  'yoked-schedule.json',
]);

export const USAGE = `Usage:
  node scripts/ab.mjs run --tasks tasks.json --model provider/model [options]
  node scripts/ab.mjs summary [out-dir]
  node scripts/ab.mjs visualize <out-dir> [--out <report.html>]
  node scripts/ab.mjs bundle <out-dir> [--out <proof-bundle.zip>]
  node scripts/ab.mjs blind-export <out-dir> --out <blind-dir> [--map <blind-map.json>] [--seed <value>]
  node scripts/ab.mjs blind-import <out-dir> --grades <grades.json> --map <blind-map.json>
  node scripts/ab.mjs analyze <out-dir> [--baseline <arm>] [--treatment <arm>] [options]

Options:
  --tasks PATH                  Path to tasks.json (required for run)
  --model PROVIDER/MODEL        Model selector passed to pi (required for run)
  --engine v2|v1                Engine version (auto-inferred from arms/flags; default v1 for v1 arms/profile)
  --profile ID|PATH|URL         Archived v1 modulator profile (default in v1: deepseek-official-v2)
  --sha256 HEX                  Optional SHA-256 hex pin for archived v1 profile
  --stack LIST                  Comma-separated v2 stack packs (e.g. typescript-node,elixir)
  --disable-rule LIST           Comma-separated v2 rule IDs to disable (or target for rule-disabled arm)
  --silent-rule LIST            Comma-separated v2 rule IDs for silent evaluation (or rule-silent arm)
  --candidate-pack PATH         Verified private team pack JSON to approve per run; no working copy contains it
  --candidate-digest DIGEST     Optional SHA-256 digest pin (sha256:<64-hex> or <64-hex>) for --candidate-pack
  --no-review                   Disable extra isolated same-model Review calls in v2
  --frontier-model PROV/MODEL   Frontier reference model selector for p3-frontier arm
  --upfront-guidance PATH       Fixed-text guidance file staged into AGENTS.md for dev-static / t1-upfront / t3-upfront-trigger
  --yoked-seed INT              Record the study seed for deterministic t4-yoked-reminder schedules
  --arms LIST                   Comma-separated arms:
                                  v1: vanilla,profiled,shadow
                                  Development: dev-static (stock Pi with --upfront-guidance)
                                  Step 5 Timing: t0-none,t1-upfront,t2-trigger,t3-upfront-trigger,t4-yoked-reminder[,t2-live-facts]
                                  Step 5 Product vs Frontier: p0-stock,p1-rules-only,p2-default-pack,p3-frontier
                                  Step 4 Single-Rule: rule-enabled,rule-disabled,rule-silent
  --tools LIST                  Pi --tools flag applied to all arms for tool parity (default: +grep,+find,+ls; "default" omits)
  --role ROLE                   Default role override for tasks without explicit role (build|review)
  --spec PATH                   Default spec.md path for tasks without explicit spec
  --repeats N                   Runs per task and arm (default: 1)
  --interleave                  Interleave tasks across repeats with counterbalanced/randomized arm order
  --seed VALUE                  Deterministic PRNG seed for paired randomized arm (and interleaved task) ordering
  --thinking LEVEL              Starting thinking level passed to pi
  --out PATH                    Output directory (run/blind-export) or destination file (visualize/bundle/analyze)
  --timeout-min N               Stop a run after N minutes across all stages (default: no limit)
  --pi PATH                     Path to pi executable (default: pi)
  --review-repair               Run fresh-context review + bounded repair pass across eligible build arms under combined budget
  --review-repair-arms LIST     Optional comma-separated arm subset for --review-repair ablations
  --sandbox-deny-read PATH      Deny Pi read access to host PATH via macOS Seatbelt (repeatable or comma-separated; macOS only)
  --pass-env NAME               Pass a credential variable to Pi that would be held back (repeatable or comma-separated)
  --keep                        Keep working copies and staged specs after grading
  --map PATH                    Path to blind-map.json (blind-export / blind-import; kept outside blind-dir)
  --grades PATH                 Path to blind grades.json (blind-import)
                                Set expected_check_ids on each task before running for blind grading
  --baseline ARM                Baseline arm for analyze (optional; auto-detected by study kind)
  --treatment ARM               Treatment arm for analyze (optional; auto-detected by study kind)
  --candidate-rule ID           Candidate rule ID for Step 4 paired analysis
  --format text|markdown|json   Output format for analyze (default: markdown)
  -h, --help                    Show this help text`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

export function normalizeArmName(raw) {
  const name = String(raw ?? '').trim().toLowerCase();
  if (name === 'modulated') return 'profiled';
  if (name === 't3-upfront-plus-trigger') return 't3-upfront-trigger';
  if (name === 'p2-default-product') return 'p2-default-pack';
  if (name === 'p3-frontier-ref') return 'p3-frontier';
  return name;
}

export function isV1Arm(arm) {
  return V1_ARMS.includes(normalizeArmName(arm));
}

export function isV2Arm(arm) {
  return V2_ARMS.includes(normalizeArmName(arm));
}

export function isTimingArm(arm) {
  return TIMING_ARMS.includes(normalizeArmName(arm));
}

export function isUpfrontArm(arm) {
  const n = normalizeArmName(arm);
  return n === 'dev-static' || n === 't1-upfront' || n === 't3-upfront-trigger';
}

export function isStockArm(arm) {
  const n = normalizeArmName(arm);
  return n === 'dev-static' || n === 'vanilla' || n === 'p0-stock' || n === 'p3-frontier';
}

/** Name the setting that turns off the review inside an arm's build, or return null. */
function reviewsOffReason(arm, noReview) {
  if (isStockArm(arm)) return 'a stock arm has no Modulator';
  if (normalizeArmName(arm) === 'p1-rules-only' || isTimingArm(arm)) return 'this arm runs without reviews';
  return noReview ? '--no-review was given' : null;
}

function supportsExtraReview(arm) {
  return isV1Arm(arm) || SINGLE_RULE_ARMS.includes(arm);
}

function parseCommaList(raw) {
  if (raw == null || raw === '') return [];
  const items = Array.isArray(raw) ? raw : String(raw).split(',');
  return [...new Set(items.map(s => String(s ?? '').trim()).filter(Boolean))];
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
      engine: { type: 'string' },
      profile: { type: 'string' },
      sha256: { type: 'string' },
      stack: { type: 'string' },
      'disable-rule': { type: 'string' },
      'silent-rule': { type: 'string' },
      'candidate-pack': { type: 'string' },
      'candidate-digest': { type: 'string' },
      'no-review': { type: 'boolean' },
      'frontier-model': { type: 'string' },
      'upfront-guidance': { type: 'string' },
      'yoked-seed': { type: 'string' },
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
      'sandbox-deny-read': { type: 'string', multiple: true },
      'pass-env': { type: 'string', multiple: true },
      keep: { type: 'boolean' },
      map: { type: 'string' },
      grades: { type: 'string' },
      'suite-id': { type: 'string' },
      'bundle-sha256': { type: 'string' },
      baseline: { type: 'string' },
      treatment: { type: 'string' },
      'candidate-rule': { type: 'string' },
      resamples: { type: 'string' },
      'min-tasks': { type: 'string' },
      'max-cpp-ratio': { type: 'string' },
      'non-inferiority-margin': { type: 'string' },
      'late-turn-threshold': { type: 'string' },
      format: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  return { values, positionals };
}

function parseYokedSeedOption(raw, fallbackSeed = null) {
  if (raw !== undefined && String(raw).trim() !== '') {
    const str = String(raw).trim();
    if (!/^-?\d+$/.test(str)) {
      throw new Error(`Invalid --yoked-seed ${JSON.stringify(raw)}; expected an integer`);
    }
    const parsed = Number.parseInt(str, 10);
    if (!Number.isSafeInteger(parsed)) {
      throw new Error(`Invalid --yoked-seed ${JSON.stringify(raw)}; integer out of safe range`);
    }
    return parsed;
  }
  if (fallbackSeed != null && String(fallbackSeed).trim() !== '') {
    const digest = createHash('sha256').update(String(fallbackSeed)).digest();
    return digest.readUInt32LE(0);
  }
  return 0;
}

export function normalizeCandidateDigest(raw) {
  if (raw == null) return null;
  const str = String(raw).trim().toLowerCase();
  const match = /^(?:sha256:)?([0-9a-f]{64})$/.exec(str);
  if (!match) {
    throw new Error(`Invalid --candidate-digest ${JSON.stringify(raw)}; expected sha256:<64-hex> or <64-hex>`);
  }
  return `sha256:${match[1]}`;
}

export const DEFAULT_SANDBOX_EXEC_BIN = '/usr/bin/sandbox-exec';

export function parseSandboxDenyRead(raw) {
  if (raw === undefined || raw === null) return [];
  const rawItems = Array.isArray(raw) ? raw : [raw];
  const entries = [];
  for (const item of rawItems) {
    if (typeof item !== 'string' || /[\x00-\x1f\x7f]/.test(item)) {
      throw new Error('Invalid --sandbox-deny-read path');
    }
    for (const part of item.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) throw new Error('--sandbox-deny-read requires at least one non-empty path per entry');
      // Validate even missing leaf paths against their nearest existing parent.
      physicalPath(resolve(trimmed));
      entries.push(resolve(trimmed));
    }
  }
  return [...new Set(entries)];
}

export function assertSandboxExecAvailable({
  platform = process.platform,
  sandboxExecBin = DEFAULT_SANDBOX_EXEC_BIN,
} = {}) {
  if (platform !== 'darwin') {
    throw new Error(
      `--sandbox-deny-read requires macOS (darwin) with sandbox-exec; unavailable on platform "${platform}"`,
    );
  }
  if (!sandboxExecBin || !existsSync(sandboxExecBin)) {
    throw new Error(
      `--sandbox-deny-read requires macOS sandbox-exec, which was not found at ${sandboxExecBin}`,
    );
  }
}

export function validateRunOptions(values, envOpts = {}) {
  if (!values.tasks || !values.model) {
    throw new Error('Missing required flags: --tasks <tasks.json> and --model <provider/model>');
  }

  const stacks = parseCommaList(values.stack);
  for (const s of stacks) {
    if (!RE_STACK_NAME.test(s)) {
      throw new Error(`Invalid --stack entry ${JSON.stringify(s)}; expected lowercase stack slug`);
    }
  }
  const disableRules = parseCommaList(values['disable-rule']);
  for (const id of disableRules) {
    if (!RE_SLUG.test(id)) {
      throw new Error(`Invalid --disable-rule ID ${JSON.stringify(id)}; expected lowercase rule slug`);
    }
  }
  const silentRules = parseCommaList(values['silent-rule']);
  for (const id of silentRules) {
    if (!RE_SLUG.test(id)) {
      throw new Error(`Invalid --silent-rule ID ${JSON.stringify(id)}; expected lowercase rule slug`);
    }
  }

  const candidatePackRaw = values['candidate-pack'] ? String(values['candidate-pack']).trim() : null;
  if (values['candidate-pack'] != null && !candidatePackRaw) throw new Error('--candidate-pack requires a nonempty path');
  const candidatePack = candidatePackRaw ? resolve(candidatePackRaw) : null;
  const candidateDigest = normalizeCandidateDigest(values['candidate-digest']);
  if (candidateDigest && !candidatePack) {
    throw new Error('--candidate-digest requires --candidate-pack <path>');
  }
  if (candidatePack && !existsSync(candidatePack)) {
    throw new Error(`--candidate-pack file does not exist: ${candidatePack}`);
  }

  const noReview = Boolean(values['no-review']);
  const frontierModel = values['frontier-model'] ? String(values['frontier-model']).trim() : null;
  const upfrontGuidanceRaw = values['upfront-guidance'] ? String(values['upfront-guidance']).trim() : null;
  const upfrontGuidance = upfrontGuidanceRaw ? resolve(upfrontGuidanceRaw) : null;
  if (upfrontGuidance && !existsSync(upfrontGuidance)) {
    throw new Error(`--upfront-guidance file does not exist: ${upfrontGuidance}`);
  }
  const hasYokedSeedFlag = values['yoked-seed'] !== undefined && String(values['yoked-seed']).trim() !== '';
  const hasV2Flag =
    stacks.length > 0
    || disableRules.length > 0
    || silentRules.length > 0
    || Boolean(candidatePack)
    || Boolean(candidateDigest)
    || noReview
    || Boolean(frontierModel)
    || Boolean(upfrontGuidance)
    || hasYokedSeedFlag;

  const explicitArms = values.arms !== undefined
    ? values.arms.split(',').map(normalizeArmName).filter(Boolean)
    : null;
  if (explicitArms !== null) {
    if (explicitArms.length === 0) throw new Error('At least one arm must be specified via --arms');
    for (const arm of explicitArms) {
      if (!VALID_ARMS.includes(arm)) {
        throw new Error(`Unknown arm ${JSON.stringify(arm)}; expected one of ${VALID_ARMS.join(', ')}`);
      }
    }
    if (new Set(explicitArms).size !== explicitArms.length) {
      throw new Error('Duplicate --arms entries would overwrite run output');
    }
  }

  const hasExplicitV2Arm = Boolean(explicitArms?.some(isV2Arm));
  const hasExplicitV1OnlyArm = Boolean(explicitArms?.some(a => a === 'profiled' || a === 'shadow'));
  const explicitProfile = values.profile !== undefined && String(values.profile).trim() !== '';

  let engine;
  if (values.engine !== undefined && String(values.engine).trim() !== '') {
    const rawEngine = String(values.engine).trim().toLowerCase();
    if (rawEngine !== 'v1' && rawEngine !== 'v2') {
      throw new Error(`Invalid --engine ${JSON.stringify(values.engine)}; expected "v2" or "v1"`);
    }
    engine = rawEngine;
  } else if (hasExplicitV2Arm || hasV2Flag) {
    engine = 'v2';
  } else {
    engine = 'v1';
  }

  if (engine === 'v1') {
    if (hasExplicitV2Arm) {
      throw new Error(`v2 arms cannot be used with --engine v1: ${explicitArms.filter(isV2Arm).join(', ')}`);
    }
    if (hasV2Flag) {
      throw new Error('v2 flags (--stack, --disable-rule, --silent-rule, --candidate-pack, --candidate-digest, --no-review, --frontier-model, --upfront-guidance, --yoked-seed) require --engine v2');
    }
  } else {
    if (explicitProfile) {
      throw new Error('--profile is only supported with --engine v1; omit --profile or pass --engine v1');
    }
    if (hasExplicitV1OnlyArm) {
      throw new Error('v1 arms (profiled, shadow) require --engine v1; use v2 arms such as p2-default-pack or rule-silent');
    }
  }

  let arms;
  if (explicitArms !== null) {
    arms = explicitArms;
  } else if (engine === 'v1') {
    arms = ['vanilla', 'profiled'];
  } else if (frontierModel) {
    arms = ['p0-stock', 'p1-rules-only', 'p2-default-pack', 'p3-frontier'];
  } else if (upfrontGuidance || hasYokedSeedFlag) {
    arms = ['t0-none', 't1-upfront', 't2-trigger', 't3-upfront-trigger', 't4-yoked-reminder'];
  } else if (disableRules.length > 0 && silentRules.length > 0) {
    arms = ['rule-disabled', 'rule-silent', 'rule-enabled'];
  } else if (disableRules.length > 0) {
    arms = ['rule-disabled', 'rule-enabled'];
  } else if (silentRules.length > 0) {
    arms = ['rule-silent', 'rule-enabled'];
  } else {
    arms = ['p0-stock', 'p2-default-pack'];
  }

  if (arms.includes('dev-static') && (!upfrontGuidance || !readFileSync(upfrontGuidance, 'utf8').trim())) {
    throw new Error('Arm "dev-static" requires a non-empty --upfront-guidance file');
  }
  if (arms.includes('p3-frontier') && !frontierModel) {
    throw new Error('Arm "p3-frontier" requires --frontier-model <provider/model>');
  }
  if (arms.includes('rule-disabled') && disableRules.length === 0) {
    throw new Error('Arm "rule-disabled" requires --disable-rule <rule-id[,...]>');
  }

  const reviewRepair = Boolean(values['review-repair']);
  if (arms.includes('rule-silent') && !silentRules.length) {
    throw new Error('Arm "rule-silent" requires --silent-rule');
  }
  if (arms.some(a => SINGLE_RULE_ARMS.includes(a)) && new Set([...disableRules, ...silentRules]).size !== 1) {
    throw new Error('Single-rule comparisons require exactly one candidate rule');
  }
  if (arms.includes('t4-yoked-reminder') && !arms.includes('t2-trigger')) {
    throw new Error('Arm "t4-yoked-reminder" requires a paired t2-trigger run');
  }
  let reviewRepairArms = arms.filter(supportsExtraReview);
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
      if (!supportsExtraReview(arm)) throw new Error('Extra review is unavailable for ' + arm);
      if (!arms.includes(arm)) throw new Error(`Arm ${arm} in --review-repair-arms is not enabled by --arms`);
    }
    if (!reviewRepair) throw new Error('--review-repair-arms requires --review-repair');
  }

  const repeats = Number(values.repeats ?? 1);
  if (!Number.isInteger(repeats) || repeats < 1) {
    throw new Error(`Invalid --repeats ${JSON.stringify(values.repeats)}; expected positive integer`);
  }
  const timeoutMin = Number(values['timeout-min'] ?? 0);
  if (!Number.isFinite(timeoutMin) || timeoutMin < 0) {
    throw new Error(`Invalid --timeout-min ${JSON.stringify(values['timeout-min'])}; expected non-negative number (0 disables timeout)`);
  }
  const timeoutMs = timeoutMin > 0 ? Math.max(1, Math.round(timeoutMin * 60_000)) : 0;
  if (timeoutMs > 2_147_483_647) throw new Error('--timeout-min exceeds the supported timer range');
  const tools = normalizeToolsOption(values.tools);
  const seed = values.seed !== undefined && String(values.seed).trim() !== ''
    ? String(values.seed).trim()
    : null;
  const yokedSeed = parseYokedSeedOption(values['yoked-seed'], seed);
  const sandboxDenyRead = parseSandboxDenyRead(values['sandbox-deny-read']);
  if (sandboxDenyRead.length > 0) {
    assertSandboxExecAvailable(envOpts);
  }
  const passEnv = (values['pass-env'] ?? []).flatMap(raw => raw.split(',')).map(name => name.trim()).filter(Boolean);

  return {
    engine,
    tasksFile: resolve(values.tasks),
    model: values.model,
    frontierModel,
    profile: engine === 'v1' ? (values.profile ?? 'deepseek-official-v2') : null,
    sha256: engine === 'v1' ? (values.sha256 ?? null) : null,
    stacks,
    disableRules,
    silentRules,
    candidatePack,
    candidateDigest,
    noReview,
    upfrontGuidance,
    yokedSeed,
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
    sandboxDenyRead,
    passEnv,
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

      // Protocol Section 4.2: in the timing study, ensure t2-trigger always precedes
      // t4-yoked-reminder within each (task, repeat) block by swapping their slots if needed.
      const idxT2 = roundArms.indexOf('t2-trigger');
      const idxT4 = roundArms.indexOf('t4-yoked-reminder');
      if (idxT2 !== -1 && idxT4 !== -1 && idxT4 < idxT2) {
        roundArms[idxT4] = 't2-trigger';
        roundArms[idxT2] = 't4-yoked-reminder';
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
    ...(valid.some(p => p.costIncomplete) ? { costIncomplete: true } : {}),
    acted: split.acted,
    interventionCount: split.interventionCount,
    artifactRecords: split.artifactRecords,
    artifactRecordCount: split.artifactRecordCount,
    wouldHaveFired: mergeCounterMaps(valid.map(p => p.wouldHaveFired)),
    guardRefusals: valid.flatMap(p => p.guardRefusals ?? []),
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

/**
 * Read a review's verdict from its Pi events. `problem` tells an answer that was never given
 * (`missing_verdict`) from one that cannot be used (`invalid_verdict`), or is null.
 */
export function readReviewSubmission(jsonlText, { arm, toolOnly = false } = {}) {
  let latestToolVerdict = null;
  let triedTool = false;
  let refused = false;
  let finalMessage = null;
  let finalText = '';
  for (const ev of parseJsonl(jsonlText)) {
    const msg = ev?.type === 'message_end' ? ev.message : null;
    if (msg?.role === 'assistant') {
      // Only the final answer can supply a text verdict. Ignore intermediate tool calls.
      finalMessage = msg;
      finalText = msg.stopReason === 'toolUse' || msg.stopReason === 'error'
        ? '' : textBlocks(msg.content).join('\n').trim();
    }
    const tool = ev?.type === 'tool_execution_end' ? ev : msg?.role === 'toolResult' ? msg : null;
    if (tool?.toolName !== 'modulator_complete_review') continue;
    const details = tool.result?.details ?? tool.details;
    triedTool = true;
    refused ||= details?.ok === false;
    if (tool.isError || details?.ok === false || (arm && details?.ok !== true)) continue;
    const parsed = parseJsonVerdictObject(details);
    if (parsed) latestToolVerdict = { ...details, ...parsed };
  }

  let payload = arm && isStockArm(arm) ? null : latestToolVerdict;
  // Like Modulator itself, accept a reply that is only the JSON verdict unless the tool refused one.
  if (!payload && (!arm || isStockArm(arm))) {
    payload = extractVerdictFromAssistantText(finalText);
  } else if (!payload && !toolOnly && !refused) {
    // Use Pi's effective verdict, but keep the original finding fields for repair.
    const finish = reviewFinishFields(finalMessage);
    if (finish) payload = { ...extractVerdictFromAssistantText(finalText), verdict: finish.verdict };
  }
  const attempted = triedTool || /\bverdict\b["'`*]*\s*[:=]/i.test(finalText);
  return { payload, problem: payload ? null : attempted ? 'invalid_verdict' : 'missing_verdict' };
}

export function extractReviewFindingsForRepair(jsonlText, options) {
  return readReviewSubmission(jsonlText, options).payload;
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

const VERDICT_SHAPE =
  '`{"verdict":"pass"|"needs-fix","summary":"...","findings":[{"severity":"HIGH"|"MED"|"LOW","file":"path","summary":"...","actionable":true}]}`';

/** Ask every arm for the same verdict fields. Stock Pi has no completion tool, so it answers in text. */
function verdictInstruction(arm) {
  return isStockArm(arm)
    ? `End your final response with a fenced \`\`\`json block of the exact shape ${VERDICT_SHAPE}.`
    : `End by calling modulator_complete_review with arguments of the exact shape ${VERDICT_SHAPE}.`;
}

export function buildReviewPrompt({ arm, baseSha, specPath = null, taskPrompt = '', diffStatText = '' }) {
  const seamContextBlock = diffStatText
    ? `\n\nChanged files summary (\`git diff --stat ${baseSha}\`):\n\`\`\`\n${diffStatText.slice(0, 3000)}\n\`\`\``
    : '';
  const target = specPath ? 'the specification at ' + specPath : 'the original task';
  const taskContext = !specPath && taskPrompt ? '\n\nOriginal task:\n' + taskPrompt : '';
  return (
    `Perform a fresh-context code review of all changes since ${baseSha} (\`git diff ${baseSha}\` and any untracked files) against ${target}. ` +
    'Inspect callers/producers outside the diff and run independent live verification probes against untested edge/fault clauses. ' +
    verdictInstruction(arm) + taskContext + seamContextBlock
  );
}

export function buildRepairPrompt({ arm, reviewPayload, baseSha, diffStatText = '' }) {
  const normalizedArm = normalizeArmName(arm);
  const seamContextBlock = diffStatText
    ? `\n\nChanged files summary (\`git diff --stat ${baseSha}\`):\n\`\`\`\n${diffStatText.slice(0, 3000)}\n\`\`\``
    : '';
  const findingsBlock = JSON.stringify(reviewPayload?.findings ?? [], null, 2);
  const closingInstruction = isStockArm(normalizedArm)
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
 * Resolve effective disabled and silent rule lists for a specific v2 arm.
 */
export function resolveArmRuleOverrides({
  arm,
  disableRules = [],
  silentRules = [],
} = {}) {
  const normalizedArm = normalizeArmName(arm);
  const baseDisable = parseCommaList(disableRules);
  const baseSilent = parseCommaList(silentRules);

  if (normalizedArm === 'rule-enabled') {
    // Hold all other rules fixed; candidate rule(s) stay enabled.
    return { disabledRules: [], silentRules: [] };
  }
  if (normalizedArm === 'rule-disabled') {
    return { disabledRules: baseDisable, silentRules: [] };
  }
  if (normalizedArm === 'rule-silent') {
    return { disabledRules: [], silentRules: baseSilent };
  }
  return { disabledRules: baseDisable, silentRules: baseSilent };
}

/**
 * Builds the exact Pi CLI arguments and environment overrides for a single arm run.
 * Preserves 100% backward compatibility with v1 arms (`vanilla`, `profiled`, `shadow`)
 * and adds first-class v2 engine, Step 4 single-rule, and Step 5 Timing / Product-vs-Frontier arms.
 * Applies `--tools` uniformly across all arms (defaulting to `+grep,+find,+ls`) for tool parity
 * unless explicitly overridden with `tools: null` or `tools: 'default'`.
 */
export function buildArmPiInvocation({
  arm,
  engine = null,
  model,
  frontierModel = null,
  profile = 'deepseek-official-v2',
  sha256 = null,
  stacks = [],
  disableRules = [],
  silentRules = [],
  noReview = false,
  yokedSchedulePath = null,
  stateDir = null,
  candidatePackPath = null,
  thinking = null,
  tools = DEFAULT_PARITY_TOOLS,
  role = 'build',
  specPath = null,
  prompt,
  extensionPath = EXTENSION_PATH,
  skillsPath = SKILLS_PATH,
}) {
  const normalizedArm = normalizeArmName(arm);
  const effectiveEngine = engine ?? (isV2Arm(normalizedArm) ? 'v2' : 'v1');
  const toolsFlag = normalizeToolsOption(tools);
  const args = ['--mode', 'json', '--no-session', '--no-extensions'];
  const env = {};
  let userConfig = null; // Settings that have no flag. The caller saves them and names the file.

  if (toolsFlag) {
    args.push('--tools', toolsFlag);
  }

  let effectiveModel = model;

  if (normalizedArm === 'vanilla' || normalizedArm === 'p0-stock' || normalizedArm === 'dev-static') {
    args.push('--no-skills');
  } else if (normalizedArm === 'p3-frontier') {
    if (!frontierModel) {
      throw new Error('buildArmPiInvocation: arm "p3-frontier" requires frontierModel');
    }
    effectiveModel = frontierModel;
    args.push('--no-skills');
  } else if (effectiveEngine === 'v1' && (normalizedArm === 'profiled' || normalizedArm === 'shadow')) {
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
      args.push('--modulator-mode', 'silent');
    }
  } else {
    // v2 modulator-enabled arm (Timing, Product-vs-Frontier p1/p2, or Step 4 single-rule A/B)
    // Passive study rules run as observers. Keep adapter safety identical in every arm.
    const effectiveStacks = parseCommaList(stacks);
    const effectiveNoReview = reviewsOffReason(normalizedArm, noReview) !== null;
    const overrides = resolveArmRuleOverrides({ arm: normalizedArm, disableRules, silentRules });

    args.push('-e', extensionPath, '--no-skills');
    args.push('--modulator-engine', 'v2');
    args.push('--modulator-mode', 'active');
    // Name the stacks in every run. Otherwise Pi would load packs that match the task's files.
    args.push('--modulator-stack', effectiveStacks.join(',') || 'none');
    if (effectiveNoReview) {
      args.push('--modulator-no-review');
    }

    const effectiveRole = role === 'review' ? 'review' : role === 'chat' ? 'chat' : 'build';
    args.push('--modulator-role', effectiveRole);
    if (specPath) {
      args.push('--modulator-spec', specPath);
    }

    if (toolsFlag) env.PI_MODULATOR_PRESERVE_TOOLS = '1';
    if (stateDir) {
      env.MODULATOR_STATE_DIR = stateDir;
      env.PI_MODULATOR_AB_STAGE = role;
    }
    if (candidatePackPath) env.PI_MODULATOR_AB_CANDIDATE_PACK = candidatePackPath;
    if (overrides.disabledRules.length > 0) {
      userConfig = { disabled_rules: overrides.disabledRules };
    }
    if (overrides.silentRules.length > 0) {
      env.PI_MODULATOR_SILENT_RULES = overrides.silentRules.join(',');
    }
    if (isTimingArm(normalizedArm)) {
      env.PI_MODULATOR_TIMING_ARM = normalizedArm;
    }
    if (normalizedArm === 't4-yoked-reminder') {
      if (yokedSchedulePath) env.PI_MODULATOR_YOKED_SCHEDULE = yokedSchedulePath;
    }
  }

  args.push('--model', effectiveModel);
  if (thinking) args.push('--thinking', thinking);
  args.push(prompt);
  return { args, env, userConfig, model: effectiveModel };
}

const CREDENTIAL_NAME = /(?:^|_)(?:API_?KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIALS?|PAT|DSN|COOKIE)(?:_|$)|^SSH_AUTH_SOCK$/i;
const URL_WITH_PASSWORD = /^[a-z][a-z0-9+.-]*:\/\/[^/\s:@]*:[^/\s@]+@/i;
// Providers whose variables do not start with a word of the provider's name.
const PROVIDER_ENV_WORDS = { google: 'gemini', vertex: 'google', bedrock: 'aws', gateway: 'ai', huggingface: 'hf' };

/**
 * Names of the variables that Pi must not get. A model can print its environment, which sends the
 * values to its provider and saves them in the run's log. A credential is kept when its first word
 * matches a word of the selected provider or its alias, such as OPENROUTER_API_KEY for openrouter/..., or when the user names it.
 */
export function credentialsToHoldBack(env, model, passEnv = []) {
  const words = String(model ?? '').split('/', 1)[0].toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  words.push(...words.map(word => PROVIDER_ENV_WORDS[word]).filter(Boolean));
  return Object.keys(env).filter(name => {
    if (passEnv.includes(name)) return false;
    if (!CREDENTIAL_NAME.test(name) && !URL_WITH_PASSWORD.test(env[name] ?? '')) return false;
    const provider = name.toLowerCase().split('_')[0];
    return !words.includes(provider);
  }).sort();
}

const MODULATOR_ENV_PREFIXES = ['PI_MODULATOR_', 'MODULATOR_'];

/**
 * Inherited Modulator settings that runPi removes, so that every arm starts with only the
 * settings ab.mjs gives it.
 */
export function inheritedModulatorVariables(env) {
  return Object.keys(env).filter(name => MODULATOR_ENV_PREFIXES.some(prefix => name.startsWith(prefix))).sort();
}

function runPi({
  pi,
  cwd,
  args,
  env,
  outFile,
  timeoutMs,
  sandboxProfile = null,
  sandboxExecBin = DEFAULT_SANDBOX_EXEC_BIN,
  heldBack = [],
}) {
  const childEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', PWD: cwd };
  for (const name of heldBack) delete childEnv[name];
  for (const name of Object.keys(childEnv)) {
    if (
      MODULATOR_ENV_PREFIXES.some(prefix => name.startsWith(prefix)) ||
      [
        'GH_TOKEN', 'GITHUB_TOKEN', 'OLDPWD',
        'AB_TASK_DIR', 'AB_RESULT_FILE', 'AB_CHECK_REPORT', 'AB_RUN_DIR',
      ].includes(name)
    ) {
      delete childEnv[name];
    }
  }
  // Empty, not unset: unset reads the developer's own models from ~/.config/modulator/config.json.
  childEnv.MODULATOR_USER_CONFIG = '';
  Object.assign(childEnv, env);

  // Write stdout directly to disk. A descendant holding a pipe open must not
  // keep the harness waiting after Pi exits.
  const group = process.platform !== 'win32';
  const started = performance.now();
  const fd = openSync(outFile, 'w');
  const options = { cwd, env: childEnv, detached: group, stdio: ['ignore', fd, 'pipe'] };
  let child;
  try {
    child = sandboxProfile
      ? spawnPi(sandboxExecBin, ['-p', sandboxProfile, pi, ...args], options)
      : spawnPi(pi, args, options);
  } finally {
    closeSync(fd);
  }

  return new Promise((resolvePromise, reject) => {
    let stderr = '';
    let timedOut = false;
    child.stderr.on('data', d => {
      stderr = (stderr + d).slice(-4000);
    });
    const terminate = () => stopPi(child);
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
    // Not once: a second Ctrl+C must not end the harness while it stops Pi.
    process.on('SIGINT', cancel);
    process.on('SIGTERM', cancel);
    if (hangupStopsRun) process.on('SIGHUP', cancel);
    function cleanup() {
      clearTimeout(timer);
      process.off('SIGINT', cancel);
      process.off('SIGTERM', cancel);
      process.off('SIGHUP', cancel);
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

// Ignoring SIGHUP in Node does not protect its children from a group hangup.
// Give a detached run's setup and grading commands their own process groups.
// Retrying a grader can repeat side effects or reuse an interrupted report.
function runToolSync(command, args, options) {
  return spawnSync(command, args, { maxBuffer: Infinity, ...options, detached: !hangupStopsRun });
}

const CHECK_LOG_BYTES = 16 * 1024 * 1024;

// A check can run for hours. spawnSync would block the signal handlers, so
// Ctrl+C could not reach a check in its own process group.
function runCheck(command, { cwd, env }) {
  // Keep the group addressable even if Ctrl+C makes the shell exit first.
  const detached = process.platform !== 'win32';
  // Track POSIX servers that start their own group and outlive the check shell.
  const launch = detached ? spawnPi : spawn;
  const child = launch('sh', ['-c', command], { cwd, env, detached, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolvePromise, reject) => {
    const output = { stdout: { chunks: [], bytes: 0 }, stderr: { chunks: [], bytes: 0 } };
    let cancelled = false;
    let grace;
    function finish(status) {
      child.off('close', finish);
      if (cancelled) stopPi(child); // Whatever ignored the signal or outlived the shell.
      clearTimeout(grace);
      process.off('SIGINT', cancel);
      process.off('SIGTERM', cancel);
      process.off('SIGHUP', cancel);
      child.stdout.destroy();
      child.stderr.destroy();
      if (cancelled) reject(new Error('A/B run cancelled'));
      else resolvePromise({
        status,
        stdout: Buffer.concat(output.stdout.chunks).toString('utf8'),
        stderr: Buffer.concat(output.stderr.chunks).toString('utf8'),
      });
    }
    // Forward the signal to the POSIX group and give the check time to clean up.
    function cancel(signal) {
      if (cancelled) return;
      cancelled = true;
      grace = setTimeout(finish, 2000);
      if (!detached) return;
      try { process.kill(-child.pid, signal); } catch { /* The group already exited. */ }
    }
    process.on('SIGINT', cancel);
    process.on('SIGTERM', cancel);
    if (hangupStopsRun) process.on('SIGHUP', cancel);
    for (const name of ['stdout', 'stderr']) {
      child[name].on('data', chunk => {
        // Never block a check that prints a lot, but keep only the end of its log.
        const log = output[name];
        log.chunks.push(chunk);
        log.bytes += chunk.length;
        while (log.bytes - log.chunks[0].length >= CHECK_LOG_BYTES) log.bytes -= log.chunks.shift().length;
      });
    }
    child.once('error', () => finish(null));
    child.once('close', finish);
    // A server the check left running would hold its output open and the run would never end.
    child.once('exit', status => {
      if (cancelled) return;
      stopPi(child);
      grace = setTimeout(() => finish(status), 2000);
    });
  });
}

// Only non-Git tasks and unborn branches use the working tree. Never silently
// switch a committed task to untracked files when an archive fails.
function exportTaskHead(repo, dest, modulatorOnly = false) {
  if (!existsSync(join(repo, '.git'))) return false;
  const git = (...args) => runToolSync('git', args, { cwd: repo, maxBuffer: 512 * 1024 * 1024 });
  const head = git('rev-parse', '--verify', '--quiet', 'HEAD');
  if (head.status === 1) return false;
  if (head.status !== 0) throw new Error(`Cannot resolve HEAD in ${repo}: ${head.error ?? head.stderr}`);
  const revision = head.stdout.toString().trim();
  const paths = modulatorOnly ? ['--', '.modulator'] : [];
  if (modulatorOnly) {
    const listing = git('ls-tree', '--name-only', revision, ...paths);
    if (listing.status !== 0) throw new Error(`Cannot inspect ${repo}: ${listing.error ?? listing.stderr}`);
    if (!listing.stdout.length) return true;
  }
  const archive = git('archive', '--format=tar', revision, ...paths);
  if (archive.status !== 0 || !archive.stdout?.length) {
    throw new Error(`Cannot archive ${repo}: ${archive.error ?? archive.stderr}`);
  }
  const untar = runToolSync('tar', ['-xf', '-'], { cwd: dest, input: archive.stdout, encoding: 'utf8' });
  if (untar.status !== 0) throw new Error(`tar extract failed for ${repo}: ${untar.error ?? untar.stderr}`);
  return true;
}

// The model can read every file of its working copy, and the first commit keeps a deleted one.
// Leave out the candidate pack, and the repository's own pack that it replaces.
function dropPackCopies(repo, work, candidatePath) {
  const root = physicalPath(work);
  const source = physicalPath(repo);
  const paths = new Set(['.modulator/pack.json']);
  // A candidate can be a link in the task, or point to a file committed there.
  const link = join(physicalPath(dirname(candidatePath)), basename(candidatePath));
  for (const file of [link, physicalPath(candidatePath)]) {
    if (isPathInside(file, source)) paths.add(relative(source, file));
  }
  for (const path of paths) {
    const copy = join(root, path);
    // A linked folder can lead to files of the original checkout.
    if (isPathInside(physicalPath(dirname(copy)), root)) rmSync(copy, { force: true });
  }
}

function copyRepository(repo, work, candidatePath = null) {
  const git = (...args) => runToolSync('git', args, { cwd: work, encoding: 'utf8' });
  mkdirSync(work, { recursive: true });
  if (!exportTaskHead(repo, work)) {
    cpSync(repo, work, {
      recursive: true,
      filter: src => !src.endsWith('/.git') && !src.includes('/.git/'),
    });
  }
  if (candidatePath) dropPackCopies(repo, work, candidatePath);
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
  const apply = runToolSync('git', ['apply', '--whitespace=nowarn', patchPath], { cwd: work, encoding: 'utf8' });
  if (apply.status !== 0) {
    throw new Error(`git apply failed for patch ${patchPath}: ${apply.stderr || apply.stdout}`);
  }
}

function getHeadSha(work) {
  const res = runToolSync('git', ['rev-parse', 'HEAD'], { cwd: work, encoding: 'utf8' });
  return res.status === 0 ? res.stdout.trim() : 'HEAD';
}

function sha256Hex(content) {
  return createHash('sha256').update(content).digest('hex');
}

// A copied repository can contain links to the original checkout or host files.
function requireRegularPath(path, directory = false) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1)) {
    throw new Error('Refusing linked or unexpected file type at ' + path);
  }
  return Boolean(stat);
}

function amendSyntheticBaseCommit(work) {
  const git = (...args) => runToolSync('git', args, { cwd: work, encoding: 'utf8' });
  git('add', '-A');
  const status = git('status', '--porcelain');
  if (!status.stdout?.trim()) return;
  const commit = git(
    '-c', 'user.name=modulator-ab',
    '-c', 'user.email=modulator-ab@example.invalid',
    'commit', '--amend', '--no-edit', '--quiet',
  );
  if (commit.status !== 0) {
    throw new Error(`could not amend synthetic task start commit: ${commit.stderr}`);
  }
}

/** Path of the user's upfront guidance file for a task, or null when the runner writes the text itself. */
function upfrontGuidanceSource(flagPath, task, tasksDir) {
  if (flagPath) return resolve(flagPath);
  return task?.upfront_guidance ? resolve(tasksDir ?? process.cwd(), task.upfront_guidance) : null;
}

/**
 * Load fixed-text upfront guidance for Timing Hypothesis upfront arms (`t1-upfront`,
 * `t3-upfront-trigger`). Uses explicit `--upfront-guidance <path>` or `task.upfront_guidance`
 * when supplied, otherwise use the same fixed variants as the trigger arm.
 */
export function loadUpfrontGuidanceText({
  upfrontGuidancePath = null,
  task = null,
  tasksDir = null,
  studyRules = [],
} = {}) {
  const sourcePath = upfrontGuidanceSource(upfrontGuidancePath, task, tasksDir);
  if (sourcePath) {
    if (!existsSync(sourcePath)) {
      throw new Error(`Upfront guidance file does not exist: ${sourcePath}`);
    }
    return {
      sourcePath,
      text: readFileSync(sourcePath, 'utf8'),
      synthesized: false,
    };
  }

  const lines = ['# Working Guidelines', ''];
  for (const { rule } of studyRules) lines.push('- ' + rule.do.tell);
  return {
    sourcePath: null,
    text: `${lines.join('\n')}\n`,
    synthesized: true,
  };
}

/**
 * Stage fixed-text upfront guidance into `<workDir>/AGENTS.md`, preserving any
 * repository-owned `AGENTS.md` content verbatim before appending the study section.
 */
export function stageUpfrontAgentsMd(workDir, guidanceText) {
  const agentsPath = join(workDir, 'AGENTS.md');
  const trimmed = String(guidanceText ?? '').trimEnd();
  const block = `${UPFRONT_GUIDANCE_MARKER}\n${trimmed}\n`;
  let appendedToExisting = false;

  if (requireRegularPath(agentsPath)) {
    const existing = readFileSync(agentsPath, 'utf8');
    const sep = existing.endsWith('\n') ? '\n' : '\n\n';
    writeFileSync(agentsPath, `${existing}${sep}${block}`, 'utf8');
    appendedToExisting = true;
  } else {
    writeFileSync(agentsPath, block, 'utf8');
  }

  return {
    path: agentsPath,
    bytes: Buffer.byteLength(trimmed, 'utf8'),
    sha256: sha256Hex(trimmed),
    appendedToExisting,
  };
}

/**
 * Load and verify a private team candidate pack JSON fail-closed before launching any runs.
 * Enforces schema, trusted registry detector/transform implementations, privilege boundaries,
 * team layer membership, embedded digest match, and optional `--candidate-digest` pin.
 */
export function loadVerifiedCandidatePack(packPath, {
  expectedDigest = null,
  registry = createDefaultRegistry(),
} = {}) {
  const absPath = resolve(packPath);
  if (!existsSync(absPath)) {
    throw new Error(`Candidate pack file does not exist: ${absPath}`);
  }

  const loaded = loadPackFile(absPath, {
    expectedLayer: 'team',
    sourceKind: 'explicit',
    verifyDigest: true,
    validateSchema: true,
    registry,
  });
  if (!loaded.ok || !loaded.loaded) {
    throw new Error(
      `Invalid --candidate-pack ${absPath}: ${loaded.errors.join('; ') || 'pack validation failed'}`,
    );
  }

  const pack = structuredClone(loaded.loaded.pack);
  const privCheck = assertPackNoPrivilegeExpansion(pack);
  if (!privCheck.ok) {
    throw new Error(`Candidate pack ${absPath} failed privilege check: ${privCheck.errors.join('; ')}`);
  }

  const valCheck = validateRulePack(pack, {
    registry,
    requireDetectorImpl: true,
    requireTransformImpl: true,
    verifyDigest: true,
  });
  if (!valCheck.ok) {
    throw new Error(`Candidate pack ${absPath} failed schema/registry validation: ${valCheck.errors.join('; ')}`);
  }

  if (pack.layer !== 'team') {
    throw new Error(`Candidate pack ${absPath} must have layer "team" (found "${pack.layer}")`);
  }
  if (!Array.isArray(pack.rules) || pack.rules.length === 0) {
    throw new Error(`Candidate pack ${absPath} must define at least one rule`);
  }

  const computedDigest = computePackDigest(pack);
  if (Object.hasOwn(pack, 'digest') && pack.digest !== computedDigest) {
    throw new Error(
      `Candidate pack ${absPath} digest mismatch (embedded ${pack.digest}, computed ${computedDigest})`,
    );
  }

  const pinnedDigest = normalizeCandidateDigest(expectedDigest);
  if (pinnedDigest && computedDigest !== pinnedDigest) {
    throw new Error(
      `Candidate pack digest mismatch for ${absPath}: expected ${pinnedDigest}, computed ${computedDigest}`,
    );
  }

  return {
    pack,
    packId: pack.pack_id,
    version: pack.version,
    layer: pack.layer,
    digest: computedDigest,
    declaredDigest: typeof pack.digest === 'string' ? pack.digest : null,
    sourcePath: absPath,
    ruleIds: pack.rules.map(r => r.id),
  };
}

/**
 * Stage a verified private candidate pack beside the per-run trust store, outside `workDir`,
 * where the Pi extension loads and then deletes it. It replaces `<workDir>/.modulator/pack.json`.
 * Approve ONLY that exact `(canonicalWorkDir, packId, exactSha256Digest)` in an isolated per-run
 * trust store (never mutating the user's global trust store).
 * Fails closed on symlinks, `.modulator/rules.json`, malformed existing packs, unrelated
 * existing `.modulator/pack.json` pack IDs, or candidates that drop existing repo rules.
 */
export function stageCandidatePack(workDir, candidatePack, {
  trustStore = null,
  stateDir = null,
} = {}) {
  if (!candidatePack || typeof candidatePack !== 'object' || !candidatePack.pack || !candidatePack.packId || !candidatePack.digest) {
    throw new Error('stageCandidatePack requires a verified candidate pack descriptor');
  }
  const store = trustStore ?? (stateDir ? createTrustStore({ stateDir }) : null);
  if (!store) {
    throw new Error('stageCandidatePack requires an isolated trustStore or stateDir');
  }

  const modDir = join(workDir, '.modulator');
  const repoPackPath = join(modDir, 'pack.json');
  const rulesPath = join(modDir, 'rules.json');
  requireRegularPath(modDir, true);

  if (lstatSync(rulesPath, { throwIfNoEntry: false })) {
    throw new Error(
      `Task repository contains .modulator/rules.json which conflicts with --candidate-pack "${candidatePack.packId}". Consolidate repository team rules into the candidate pack before running A/B.`,
    );
  }

  if (requireRegularPath(repoPackPath)) {
    const existing = loadPackFile(repoPackPath, { expectedLayer: 'team', registry: createDefaultRegistry() });
    if (!existing.ok) {
      throw new Error(`Task repository contains invalid .modulator/pack.json: ${existing.errors.join('; ')}`);
    }
    const { pack: existingPack, digest: existingDigest } = existing.loaded;
    if (existingPack.pack_id !== candidatePack.packId) {
      throw new Error(
        `Task repository already has an unrelated .modulator/pack.json (pack_id="${existingPack.pack_id}", digest=${existingDigest}) that conflicts with --candidate-pack "${candidatePack.packId}" (${candidatePack.digest}). Merge the candidate into the repository pack so the verified digest covers all team rules.`,
      );
    }
    if (existingDigest !== candidatePack.digest) {
      const candidateRuleIdSet = new Set(candidatePack.ruleIds ?? []);
      const existingRuleIds = existingPack.rules.map(r => r.id);
      const omittedRules = existingRuleIds.filter(id => !candidateRuleIdSet.has(id));
      if (omittedRules.length > 0) {
        throw new Error(
          `--candidate-pack "${candidatePack.packId}" (${candidatePack.digest}) omits existing rule(s) from task repository .modulator/pack.json: ${omittedRules.join(', ')}. Preserve existing repository team rules in the candidate pack before running A/B.`,
        );
      }
    }
    rmSync(repoPackPath);
  }

  const packToWrite = Object.hasOwn(candidatePack.pack, 'digest')
    ? structuredClone(candidatePack.pack)
    : { ...structuredClone(candidatePack.pack), digest: candidatePack.digest };
  const writtenDigest = computePackDigest(packToWrite);
  if (writtenDigest !== candidatePack.digest) {
    throw new Error(
      `Candidate pack digest verification failed during staging (expected ${candidatePack.digest}, got ${writtenDigest})`,
    );
  }

  const packPath = join(dirname(store.storePath), 'candidate-pack.json');
  const packText = `${JSON.stringify(packToWrite, null, 2)}\n`;
  mkdirSync(dirname(packPath), { recursive: true });
  writeFileSync(packPath, packText, 'utf8');

  const approval = store.approve({
    repoPath: workDir,
    pack: packToWrite,
    sourcePath: packPath,
    approvedBy: 'ab-candidate-pack',
  });
  if (approval.entry.pack_id !== candidatePack.packId || approval.entry.digest !== candidatePack.digest) {
    throw new Error(
      `Isolated trust store approval mismatch for ${candidatePack.packId} (${candidatePack.digest})`,
    );
  }

  return {
    ...candidatePack,
    packPath,
    packText,
    trustStorePath: store.storePath,
    repoPath: approval.entry.repo_path,
  };
}

/**
 * Compute deterministic active rule IDs and `other_rules_signature` for v2 runs so
 * `analyzePairedRuns` can validate paired rule-toggle integrity automatically.
 */
export function computeArmRuleInventory({
  arm,
  workDir = null,
  stacks = [],
  disableRules = [],
  silentRules = [],
  model = null,
  candidateRuleIds = [],
  noReview = false,
  role = 'build',
  trustStore = null,
  candidatePack = null,
} = {}) {
  const normalizedArm = normalizeArmName(arm);
  if (isStockArm(normalizedArm) || isV1Arm(normalizedArm)) {
    return {
      activeRuleIds: null, otherRulesSignature: null,
      review: { eligible: false, reason: reviewsOffReason(normalizedArm, noReview) },
    };
  }
  const overrides = resolveArmRuleOverrides({ arm: normalizedArm, disableRules, silentRules });
  const registry = createDefaultRegistry();
  const capabilities = buildPiAdapterCapabilities();
  const discovered = discoverPacks({
    repoPath: workDir,
    stacks: parseCommaList(stacks),
    includeFailedTeamPacks: true,
    extraPackPaths: candidatePack ? [candidatePack.packPath ?? candidatePack.sourcePath] : [],
    registry,
  });
  const mergedDisabled = [
    ...new Set([
      ...(Array.isArray(discovered.config?.disabled_rules) ? discovered.config.disabled_rules : []),
      ...overrides.disabledRules,
    ]),
  ];
  const resolution = resolvePacks(discovered.packs, {
    registry,
    capabilities,
    ...(trustStore ? { trustStore } : {}),
    repoPath: workDir,
    interactive: false,
    disabledRules: mergedDisabled,
    model: model ?? undefined,
    repoBudgets: discovered.config?.budgets ?? null,
  });
  if (!discovered.ok || !resolution.ok) {
    throw new Error([...discovered.errors, ...resolution.errors].join('; ') || 'Pack activation failed');
  }

  const candidateSet = new Set(parseCommaList(candidateRuleIds));
  const targetRuleIds = new Set([
    ...candidateSet,
    ...parseCommaList(disableRules),
    ...parseCommaList(silentRules),
  ]);

  // Fail closed when a repository team pack defining a targeted rule was skipped as unapproved,
  // preventing silent fallback to a same-ID bundled universal or stack rule.
  const unapprovedMatch = resolution.explain.find(
    entry => entry.status === 'rejected'
      && String(entry.reason ?? '').startsWith('unapproved_pack:')
      && targetRuleIds.has(entry.rule_id),
  );
  if (unapprovedMatch) {
    throw new Error(
      `Refused to evaluate rule "${unapprovedMatch.rule_id}": repository pack "${unapprovedMatch.pack_id}" (${unapprovedMatch.pack_digest}) defines "${unapprovedMatch.rule_id}" but was skipped as unapproved_pack in the isolated working copy. Pass --candidate-pack <path> (and optionally --candidate-digest ${unapprovedMatch.pack_digest}) to verify and stage this private team pack explicitly instead of falling back to bundled rules.`,
    );
  }

  if (candidatePack) {
    const loadedCandidate = resolution.packs.find(
      p => p.status === 'loaded'
        && p.layer === 'team'
        && p.pack_id === candidatePack.packId
        && p.digest === candidatePack.digest,
    );
    if (!loadedCandidate) {
      throw new Error(
        `Candidate pack "${candidatePack.packId}" (${candidatePack.digest}) did not load in isolated checkout`,
      );
    }
  }

  const studyRules = timingRules(resolution.activeRules).filter(({ rule }) =>
    !overrides.silentRules.includes(rule.id) && (!rule.when.role || [rule.when.role].flat().includes(role)));
  const rules = isTimingArm(normalizedArm) ? studyRules : resolution.activeRules;
  const activeRuleIds = rules.map(r => r.rule.id).filter(id => !overrides.silentRules.includes(id)).sort();
  const otherRulesSignature = sha256Hex(JSON.stringify({
    stacks: parseCommaList(stacks).sort(),
    other_rule_ids: activeRuleIds.filter(id => !candidateSet.has(id)),
  })).slice(0, 16);

  const review = reviewEligibility({
    role, model, resolution, packs: discovered.packs,
    reviewsOff: reviewsOffReason(normalizedArm, noReview),
    silentRules: overrides.silentRules, disabledRules: overrides.disabledRules,
  });

  const candidateRuleProvenance = {};
  if (SINGLE_RULE_ARMS.includes(normalizedArm)) {
    if (candidatePack) {
      for (const id of candidateSet) {
        if (!candidatePack.ruleIds.includes(id)) {
          throw new Error(
            `Candidate pack "${candidatePack.packId}" (${candidatePack.digest}) does not define target rule "${id}"`,
          );
        }
      }
    }

    if (normalizedArm !== 'rule-disabled') {
      for (const id of candidateSet) {
        const resolvedRule = rules.find(r => r.rule.id === id);
        if (!resolvedRule) {
          const explainEntry = resolution.explain.find(e => e.rule_id === id && e.pack_id === candidatePack?.packId)
            ?? resolution.explain.find(e => e.rule_id === id);
          const detail = explainEntry?.reason ? ` (${explainEntry.reason})` : '';
          throw new Error('Candidate rule is inactive or unknown: ' + id + detail);
        }
        if (normalizedArm === 'rule-enabled' && role === 'build' && resolvedRule.rule.do.review && !review.eligible) {
          throw new Error(`Candidate rule cannot run a review: ${id} (${review.reason})`);
        }
        if (
          candidatePack
          && (
            resolvedRule.pack_layer !== 'team'
            || resolvedRule.pack_id !== candidatePack.packId
            || resolvedRule.pack_digest !== candidatePack.digest
          )
        ) {
          throw new Error(
            `Candidate rule "${id}" resolved to ${resolvedRule.pack_layer} pack "${resolvedRule.pack_id}" (${resolvedRule.pack_digest}) instead of verified team candidate pack "${candidatePack.packId}" (${candidatePack.digest})`,
          );
        }
        candidateRuleProvenance[id] = {
          status: normalizedArm === 'rule-silent' ? 'silent' : 'active',
          packId: resolvedRule.pack_id,
          packLayer: resolvedRule.pack_layer,
          packVersion: resolvedRule.pack_version,
          packDigest: resolvedRule.pack_digest,
        };
      }
    } else {
      for (const id of candidateSet) {
        if (activeRuleIds.includes(id)) {
          throw new Error(`Candidate rule "${id}" remained active in rule-disabled arm`);
        }
        if (candidatePack) {
          const disabledEntry = resolution.explain.find(
            e => e.rule_id === id
              && e.status === 'disabled'
              && e.pack_layer === 'team'
              && e.pack_id === candidatePack.packId
              && e.pack_digest === candidatePack.digest,
          );
          if (!disabledEntry) {
            throw new Error(
              `Candidate rule "${id}" did not resolve to verified team candidate pack "${candidatePack.packId}" (${candidatePack.digest}) in rule-disabled arm`,
            );
          }
          candidateRuleProvenance[id] = {
            status: 'disabled',
            packId: disabledEntry.pack_id,
            packLayer: disabledEntry.pack_layer,
            packVersion: disabledEntry.pack_version,
            packDigest: disabledEntry.pack_digest,
          };
        }
      }
    }
  }

  return {
    activeRuleIds,
    otherRulesSignature,
    studyRules,
    review,
    resolution,
    ...(Object.keys(candidateRuleProvenance).length > 0 ? { candidateRuleProvenance } : {}),
  };
}

// Pi accepts an allowlist or changes to the user's defaults. Only rule out built-ins
// that the selection definitely excludes. Extensions can enable their own tools.
function excludesRuleTools(required, tools) {
  if (!required || !tools) return false;
  const entries = tools.split(',').map(name => name.trim()).filter(Boolean);
  if (!entries.length) return false;
  const excluded = name => {
    if (/^[+-]/.test(entries[0])) {
      return entries.findLast(entry => entry.slice(1) === name) === '-' + name;
    }
    return !entries.some(pattern => commandMatch(pattern, name));
  };
  return required.every(name => {
    // Pi reports both shell tools to the engine as bash.
    if (name === 'bash') return excluded('bash') && excluded('powershell');
    return ['read', 'edit', 'write', ...PARITY_DISCOVERY_TOOLS].includes(name) && excluded(name);
  });
}

/** List the candidate pack's rules that cannot fire for any of `roles` in this arm, each with its cause. */
function candidateRulesLeftOut({ arm, candidatePack, resolution, silentRules, roles, tools }) {
  const own = entry => entry.pack_digest === candidatePack.digest;
  return candidatePack.pack.rules.flatMap(({ id }) => {
    const rule = resolution.activeRules.find(entry => entry.rule.id === id && own(entry))?.rule;
    const ruleRoles = rule?.when.role ? [rule.when.role].flat() : roles;
    const reason = !rule ? resolution.explain.find(entry => entry.rule_id === id && own(entry))?.reason ?? 'it is not active'
      : silentRules.includes(id) ? '--silent-rule stops it from acting'
        : !ruleRoles.some(role => roles.includes(role)) ? `it runs only in the role ${ruleRoles.join(' or ')}`
          : excludesRuleTools(rule.when.tool, tools) ? `--tools excludes every matching tool (${rule.when.tool.join(', ')})`
            : isTimingArm(arm) ? timingExclusion(rule) : null;
    return reason ? [{ id, reason }] : [];
  });
}

/** Stop when an arm would run without any of the candidate's rules. Warn when it leaves some out. */
function reportRulesLeftOut(checks, { packId }) {
  const describe = rules => [...new Set(rules.map(({ id, reason }) => `${id} (${reason})`))].join('; ');
  const working = new Set(checks.filter(check => check.leftOut.length < check.total).map(check => check.arm));
  const idle = checks.filter(check => !working.has(check.arm));
  if (idle.length) {
    const arms = [...new Set(idle.map(check => check.arm))].join(', ');
    throw new Error(`No rule under test from candidate pack "${packId}" can fire in ${arms}: ${describe(idle.flatMap(check => check.leftOut))}. Change the pack, or leave it out of this run.`);
  }
  const warnings = new Map();
  for (const { arm, task, leftOut } of checks.filter(check => check.leftOut.length)) {
    const rules = describe(leftOut);
    const seen = warnings.get(rules) ?? { arms: new Set(), tasks: new Set() };
    warnings.set(rules, seen);
    seen.arms.add(arm);
    seen.tasks.add(task);
  }
  for (const [rules, { arms, tasks }] of warnings) {
    console.error(`WARNING: rules of candidate pack "${packId}" that cannot fire in ${[...arms].join(', ')} on ${[...tasks].join(', ')}: ${rules}.`);
  }
}

function copyTaskModulatorDir(repo, destWork) {
  mkdirSync(destWork, { recursive: true });
  if (exportTaskHead(repo, destWork, true)) return;
  const srcMod = join(repo, '.modulator');
  if (lstatSync(srcMod, { throwIfNoEntry: false })) {
    cpSync(srcMod, join(destWork, '.modulator'), { recursive: true, verbatimSymlinks: true });
  }
}

/**
 * Verify candidate pack provenance and rule inventory across all tasks and non-stock arms
 * before clearing output directories or launching any paid model runs.
 */
export function preflightV2Runs({ opts, tasks, candidatePack = null }) {
  if (opts.engine !== 'v2') {
    return { candidatePack: null };
  }

  const verifiedCandidatePack = candidatePack
    ?? (opts.candidatePack
      ? loadVerifiedCandidatePack(opts.candidatePack, { expectedDigest: opts.candidateDigest })
      : null);

  const candidateRuleIds = [...new Set([...opts.disableRules, ...opts.silentRules])];
  if (verifiedCandidatePack && opts.arms.some(a => SINGLE_RULE_ARMS.includes(a))) {
    for (const id of candidateRuleIds) {
      if (!verifiedCandidatePack.ruleIds.includes(id)) {
        throw new Error(
          `Candidate pack "${verifiedCandidatePack.packId}" (${verifiedCandidatePack.digest}) does not define target rule "${id}"`,
        );
      }
    }
  }

  const nonStockArms = opts.arms.filter(a => !isStockArm(a));
  if (nonStockArms.length === 0) {
    return { candidatePack: verifiedCandidatePack };
  }

  const reviews = []; // Whether each task's rules-plus-review build could run a review.
  const ruleChecks = []; // Which of the candidate's rules each arm leaves out, per task.
  const preflightRoot = mkdtempSync(join(realpathSync(tmpdir()), 'modulator-ab-preflight-'));
  try {
    for (let taskIdx = 0; taskIdx < tasks.length; taskIdx += 1) {
      const task = tasks[taskIdx];
      for (const arm of nonStockArms) {
        const slotDir = join(preflightRoot, `t${taskIdx}-${arm}`);
        const workDir = join(slotDir, 'work');
        const stateDir = join(slotDir, 'state');
        copyTaskModulatorDir(task.repo, workDir);

        let trustStore = null;
        let stagedCandidatePack = null;
        if (verifiedCandidatePack) {
          trustStore = createTrustStore({ stateDir });
          stagedCandidatePack = stageCandidatePack(workDir, verifiedCandidatePack, { trustStore });
        }

        const overrides = resolveArmRuleOverrides({
          arm,
          disableRules: opts.disableRules,
          silentRules: opts.silentRules,
        });

        const { review, resolution } = computeArmRuleInventory({
          arm,
          workDir,
          stacks: opts.stacks,
          disableRules: opts.disableRules,
          silentRules: opts.silentRules,
          model: opts.model,
          noReview: opts.noReview,
          role: task.role,
          candidateRuleIds,
          trustStore,
          candidatePack: stagedCandidatePack,
        });
        // These arms compare against the rules, or use a guidance text given by the user.
        const needsNoRule = ['t0-none', 'rule-disabled', 'rule-silent'].includes(arm)
          || (arm === 't1-upfront' && (opts.upfrontGuidance || task.upfront_guidance));
        if (stagedCandidatePack && !needsNoRule) {
          const reviewsLater = task.role === 'build' && opts.reviewRepair && opts.reviewRepairArms.includes(arm);
          const underTest = id => arm !== 'rule-enabled' || candidateRuleIds.includes(id);
          ruleChecks.push({
            arm, task: task.name,
            total: stagedCandidatePack.ruleIds.filter(underTest).length,
            leftOut: candidateRulesLeftOut({
              arm, candidatePack: stagedCandidatePack, resolution, silentRules: overrides.silentRules, tools: opts.tools,
              roles: reviewsLater ? [task.role, 'review'] : [task.role],
            }).filter(({ id }) => underTest(id)),
          });
        }
        if (arm === 'p2-default-pack') reviews.push({ task: task.name, ...review });
      }
    }
  } finally {
    rmSync(preflightRoot, { recursive: true, force: true });
  }

  if (verifiedCandidatePack) reportRulesLeftOut(ruleChecks, verifiedCandidatePack);

  const unreviewed = reviews.filter(review => !review.eligible);
  if (unreviewed.length) {
    const causes = [...new Set(unreviewed.map(review => review.reason))]
      .map(reason => `${reason} (${unreviewed.filter(review => review.reason === reason).map(review => review.task).join(', ')})`)
      .join('; ');
    if (unreviewed.length === reviews.length && opts.arms.includes('p1-rules-only')) {
      throw new Error(
        `p2-default-pack cannot run a review, so it would repeat p1-rules-only: ${causes}. Leave out one of the two arms to compare the rules alone, or change the setting that prevents the review.`,
      );
    }
    console.error(`WARNING: p2-default-pack runs without a review on ${unreviewed.length} of ${reviews.length} task(s), so these builds show nothing about reviews: ${causes}.`);
  }

  return { candidatePack: verifiedCandidatePack };
}

function stageObservations(runDir, stage) {
  for (const stateSubdir of ['v2-state', 'state']) {
    const path = join(runDir, stateSubdir, 'ab-' + stage + '.jsonl');
    if (requireRegularPath(path)) return [...parseJsonl(readFileSync(path, 'utf8'))];
  }
  return [];
}

/**
 * Extract ordered delivered mid-session messages from a completed run directory
 * (preferring private study observations, falling back to Pi JSONL timeline events).
 */
export function extractDeliveredMessagesFromRun(runDir) {
  if (!runDir || !existsSync(runDir)) return [];
  const messages = [];

  // The general record schema stores byte counts, never the delivered text.
  const observed = ['build', 'review'].flatMap(stage => stageObservations(runDir, stage));
  const tells = observed.filter(row => row.type === 'tell' && row.status === 'delivered');
  if (tells.length) return tells;

  const eventsFile = join(runDir, 'events.jsonl');
  if (existsSync(eventsFile)) {
    const timeline = extractTurnTimeline(readFileSync(eventsFile, 'utf8'));
    let seq = 0;
    for (const t of timeline.turns ?? []) {
      for (const iv of t.interventions ?? []) {
        if (iv.shadow || iv.isArtifact || !['tell', 'nudge'].includes(iv.action)) continue;
        if (!iv.bytes || !iv.text) continue;
        seq += 1;
        messages.push({
          rule_id: iv.ruleId,
          text: iv.text,
          bytes: iv.bytes,
          source_turn: Number(t.turn ?? 1),
          source_seq: seq,
        });
      }
    }
  }
  const delivered = readRunV2Records(runDir).filter(r =>
    r.opportunity.action_type === 'tell' && r.delivery.status === 'delivered');
  if (delivered.length && delivered.length !== messages.length) {
    throw new Error('Missing exact delivery text for paired trigger run');
  }
  return messages;
}

/**
 * Build a deterministic yoked-reminder schedule for `t4-yoked-reminder` from a
 * paired `t2-trigger` run's delivered messages and `--yoked-seed`.
 */
export function buildYokedSchedule({
  sourceMessages = [],
  task = 'task',
  repeat = 1,
  seed = 0,
  sourceArm = 't2-trigger',
  sourceRunDir = null,
  maxMessagesPerTurn = 2,
  maxBytesPerTurn = 4096,
} = {}) {
  const queue = (Array.isArray(sourceMessages) ? sourceMessages : []).map((msg, index) => {
    const text = String(msg.text ?? '');
    const bytes = Number.isFinite(Number(msg.bytes)) ? Number(msg.bytes) : Buffer.byteLength(text, 'utf8');
    const sourceTurn = Math.max(1, Number(msg.source_turn ?? msg.turn ?? 1));
    return {
      index,
      rule_id: String(msg.rule_id ?? msg.ruleId ?? `rule-${index + 1}`),
      text,
      bytes,
      source_turn: sourceTurn,
      source_seq: Number(msg.source_seq ?? index + 1),
      due_turn: sourceTurn,
    };
  });

  const totalScheduledBytes = queue.reduce((acc, q) => acc + q.bytes, 0);
  return {
    schema_version: 'pathguided-modulator-yoked-schedule/v1',
    seed: Number(seed),
    task,
    repeat,
    source_arm: sourceArm,
    source_run_dir: sourceRunDir,
    empty_queue: queue.length === 0,
    policy: {
      one_sided_exclusion: true,
      exclude_current_turn_match: true,
      exclude_preceding_turn_match: true,
      defer_to_next_eligible_turn: true,
      max_messages_per_turn: maxMessagesPerTurn,
      max_bytes_per_turn: maxBytesPerTurn,
    },
    queue,
    total_scheduled: queue.length,
    total_scheduled_bytes: totalScheduledBytes,
  };
}

/**
 * Evaluate the Protocol Section 2 deterministic one-sided yoked delivery policy over
 * a turn sequence:
 * - A queued message becomes due at `due_turn` (its recorded T2 turn).
 * - On turn `t`, deliver due messages in queue order whose rule matched on neither
 *   turn `t` nor turn `t - 1` and whose bytes fit the remaining turn caps.
 * - Defer ineligible or cap-blocked messages to subsequent turns.
 */
export function resolveYokedTurnSchedule({
  queue = [],
  matchedTurnsByRule = {},
  maxTurn = null,
  maxMessagesPerTurn = 2,
  maxBytesPerTurn = 4096,
} = {}) {
  const pending = queue.map((item, idx) => ({ ...item, _idx: idx, deferrals: 0 }));
  const matchedSets = new Map();
  for (const [ruleId, turns] of Object.entries(matchedTurnsByRule ?? {})) {
    matchedSets.set(ruleId, new Set(Array.isArray(turns) ? turns.map(Number) : [...turns].map(Number)));
  }

  const inferredMaxTurn = Math.max(
    1,
    ...pending.map(p => Number(p.due_turn ?? 1) + 4),
    ...[...matchedSets.values()].flatMap(s => [...s].map(t => t + 2)),
  );
  const lastTurn = maxTurn != null ? Math.max(1, Number(maxTurn)) : inferredMaxTurn;
  const deliveries = [];
  let totalDeferrals = 0;

  for (let turn = 1; turn <= lastTurn && pending.length > 0; turn += 1) {
    let turnCount = 0;
    let turnBytes = 0;
    const stillPending = [];

    for (const item of pending) {
      if (item.due_turn > turn) {
        stillPending.push(item);
        continue;
      }
      const ruleMatches = matchedSets.get(item.rule_id);
      const matchedCurrentOrPrev = Boolean(
        ruleMatches && (ruleMatches.has(turn) || ruleMatches.has(turn - 1)),
      );
      const fitsCap = turnCount < maxMessagesPerTurn && (turnBytes + item.bytes) <= maxBytesPerTurn;

      if (!matchedCurrentOrPrev && fitsCap) {
        turnCount += 1;
        turnBytes += item.bytes;
        deliveries.push({
          index: item.index ?? item._idx,
          rule_id: item.rule_id,
          text: item.text,
          bytes: item.bytes,
          due_turn: item.due_turn,
          delivered_turn: turn,
          offset_turns: turn - item.due_turn,
          deferrals: item.deferrals,
        });
      } else {
        item.deferrals += 1;
        totalDeferrals += 1;
        stillPending.push(item);
      }
    }

    pending.length = 0;
    pending.push(...stillPending);
  }

  return {
    deliveries,
    undelivered: pending.map(({ _idx, ...rest }) => rest),
    total_deferrals: totalDeferrals,
  };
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
    runToolSync('git', args, { cwd: workDir, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, ...opts });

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
  return resolve(tasksDir, specRaw);
}

function safePhysicalPath(targetPath) {
  const abs = resolve(targetPath);
  try {
    return physicalPath(abs);
  } catch {
    return abs;
  }
}

function expandPathVariants(targetPath) {
  if (!targetPath) return [];
  const abs = resolve(targetPath);
  const phys = safePhysicalPath(abs);
  return abs === phys ? [abs] : [abs, phys];
}

function auditPathVariants(candidate, workDir) {
  const variants = expandPathVariants(resolve(workDir || '.', candidate));
  if (process.platform === 'win32' || !candidate.includes('..')) return variants;

  // POSIX follows a directory symlink before applying "..". Preserve that
  // destination even for a write whose final file does not exist yet.
  const path = isAbsolute(candidate) ? candidate : `${workDir}/${candidate}`;
  const parts = path.split('/');
  const lastParent = parts.lastIndexOf('..');
  if (lastParent !== -1) {
    try {
      const parent = realpathSync.native(parts.slice(0, lastParent + 1).join('/'));
      variants.push(safePhysicalPath(join(parent, parts.slice(lastParent + 1).join('/'))));
    } catch {
      // The prefix may no longer exist when the transcript is inspected.
    }
  }
  return variants;
}

function pathsOverlap(pathA, pathB) {
  return isPathInside(pathA, pathB) || isPathInside(pathB, pathA);
}

function escapeSeatbeltString(value) {
  const str = String(value);
  if (/[\0\r\n]/.test(str)) {
    throw new Error(`Invalid Seatbelt path ${JSON.stringify(str)}: control characters are not allowed`);
  }
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Copy a resolved task specification into a clean, per-run isolated directory
 * (`<tmpSpecDir>/spec.md`, mode `0444`) outside `workDir` and away from the
 * original spec's parent directory so host sibling folders cannot leak through
 * the prompt or `--modulator-spec`.
 */
export function stageIsolatedSpec({ specRaw, tasksDir, workDir, outDir = null }) {
  if (specRaw == null) return null;
  if (typeof specRaw !== 'string' || !specRaw.trim()) throw new Error('Expected a non-empty task spec path');
  const resolved = resolveTaskSpec(specRaw, tasksDir, workDir);
  if (!resolved || !existsSync(resolved) || !statSync(resolved).isFile()) {
    throw new Error(`Task spec file does not exist: ${resolved ?? specRaw}`);
  }
  const sourcePath = resolve(resolved);
  const sourceRealPath = realpathSync(sourcePath);
  const bytes = readFileSync(sourcePath);
  const specSha256 = sha256Hex(bytes);
  const sourceParentDirs = [...new Set([dirname(sourcePath), dirname(sourceRealPath)])];

  const tempRoot = realpathSync(tmpdir());
  for (const root of [...sourceParentDirs, workDir, outDir]) {
    if (root && isPathInside(tempRoot, physicalPath(resolve(root)))) {
      throw new Error('Choose a TMPDIR outside the spec parent, working copy and output directory');
    }
  }
  const stagedDir = mkdtempSync(join(tempRoot, 'modulator-ab-spec-'));
  const stagedPath = join(stagedDir, 'spec.md');
  let fileId;
  try {
    writeFileSync(stagedPath, bytes, { flag: 'wx', mode: 0o444 });
    if (process.platform === 'win32') fileId = lstatSync(stagedPath, { bigint: true }).ino.toString();
    chmodSync(stagedPath, 0o444);
    if (process.platform !== 'win32') chmodSync(stagedDir, 0o500);
    return { sourcePath, sourceRealPath, sourceParentDirs, stagedDir, stagedPath, fileId, specSha256, bytes: bytes.length };
  } catch (error) {
    removeStagedSpec(stagedDir, fileId);
    throw error;
  }
}

function removeStagedSpec(dir, fileId) {
  if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    if (process.platform !== 'win32') {
      chmodSync(dir, 0o700);
    } else {
      // A task can replace the staged file. Only clear our own read-only bit.
      const path = join(dir, 'spec.md');
      const file = lstatSync(path, { bigint: true, throwIfNoEntry: false });
      if (file?.isFile() && file.ino.toString() === fileId && file.nlink === 1n) chmodSync(path, 0o600);
    }
  }
  rmSync(dir, { recursive: true, force: true });
}

function specIntact(stagedSpec) {
  if (!stagedSpec) return true;
  const { stagedDir, stagedPath, specSha256, bytes } = stagedSpec;
  try {
    const file = lstatSync(stagedPath);
    return lstatSync(stagedDir).isDirectory() && file.isFile() && file.nlink === 1 &&
      file.size === bytes && sha256Hex(readFileSync(stagedPath)) === specSha256;
  } catch {
    return false;
  }
}

/**
 * Build a minimal macOS Seatbelt read-deny profile for `--sandbox-deny-read` paths.
 * Fails closed on non-macOS hosts, missing `sandbox-exec`, or any overlap with
 * `workDir` or `stagedSpecPath`.
 */
export function buildSeatbeltReadDenyProfile(denyPaths, {
  workDir = null,
  stagedSpecPath = null,
  platform = process.platform,
  sandboxExecBin = DEFAULT_SANDBOX_EXEC_BIN,
} = {}) {
  const normalized = parseSandboxDenyRead(denyPaths);
  if (normalized.length === 0) return null;

  assertSandboxExecAvailable({ platform, sandboxExecBin });

  const protectedTargets = [];
  if (workDir) protectedTargets.push({ label: 'workDir', variants: expandPathVariants(workDir) });
  if (stagedSpecPath) protectedTargets.push({ label: 'stagedSpecPath', variants: expandPathVariants(stagedSpecPath) });

  const seatbeltPaths = new Set();
  for (const deny of normalized) {
    const denyVariants = new Set([deny, physicalPath(deny)]);
    for (const target of protectedTargets) {
      for (const dv of denyVariants) {
        for (const pv of target.variants) {
          if (pathsOverlap(dv, pv)) {
            throw new Error(
              `--sandbox-deny-read path ${JSON.stringify(deny)} overlaps ${target.label} (${pv})`,
            );
          }
        }
      }
    }
    for (const dv of denyVariants) seatbeltPaths.add(dv);
  }

  const clauses = [...seatbeltPaths]
    .map(p => `(subpath "${escapeSeatbeltString(p)}")`)
    .join(' ');
  return `(version 1)(allow default)(deny file-read* ${clauses})`;
}

const AUDIT_PATH_FIELD_NAMES = new Set([
  'path', 'file', 'filepath', 'file_path', 'dir', 'directory',
  'cwd', 'target', 'source', 'src', 'dest', 'destination',
  'root', 'workdir', 'workingdirectory', 'working_directory',
]);
const AUDIT_BROAD_ROOTS = new Set(
  [sep, '/', tmpdir(), safePhysicalPath(tmpdir()), homedir(), safePhysicalPath(homedir())].map(p => resolve(p)),
);
const AUDIT_SYSTEM_CHECK_PREFIXES = [
  '/bin', '/sbin', '/usr/bin', '/usr/sbin', '/usr/local/bin', '/opt/homebrew/bin',
  '/dev', '/etc', '/proc', '/System', dirname(process.execPath),
].map(p => resolve(p));

function isUnsafeBroadForbiddenRoot(p) {
  const variants = expandPathVariants(p);
  return variants.some(v => AUDIT_BROAD_ROOTS.has(v));
}

// Recognize common quoted paths and option assignments without executing
// commands. The audit only inspects recorded references.
function* pathTokens(text) {
  const tokens = /"([^"]+)"|'([^']+)'|[^\s"'=\x60<>|;&(),]+/g;
  for (const match of text.matchAll(tokens)) {
    yield expandLeadingTilde(match[1] ?? match[2] ?? match[0]);
  }
}

function extractCheckForbiddenPaths(checkCmd, tasksDir) {
  const paths = [];
  if (tasksDir && !isUnsafeBroadForbiddenRoot(tasksDir)) {
    paths.push({ path: tasksDir, label: 'task_dir' });
  }
  if (typeof checkCmd !== 'string' || !checkCmd.trim()) return paths;

  for (const token of pathTokens(checkCmd)) {
    if (!isAbsolute(token)) continue;
    const resolvedToken = resolve(token);
    if (AUDIT_SYSTEM_CHECK_PREFIXES.some(prefix => isPathInside(resolvedToken, prefix))) continue;
    let targetDir = resolvedToken;
    const st = statSync(resolvedToken, { throwIfNoEntry: false });
    if (st?.isFile()) {
      targetDir = dirname(resolvedToken);
    } else if (!st && /\.[a-z0-9]+$/i.test(basename(resolvedToken))) {
      targetDir = dirname(resolvedToken);
    }
    if (!isUnsafeBroadForbiddenRoot(targetDir)) {
      paths.push({ path: targetDir, label: 'check_dir' });
    }
  }
  return paths;
}

function buildRunForbiddenPaths({
  stagedSpec = null,
  tasksDir = null,
  checkCmd = null,
  outDir = null,
  workDir = null,
  sandboxDenyRead = [],
  studyFiles = null,
}) {
  const workVariants = expandPathVariants(workDir);
  const stagedDirVariants = stagedSpec?.stagedDir ? expandPathVariants(stagedSpec.stagedDir) : [];
  const entries = [];

  if (stagedSpec?.sourceParentDirs) {
    for (const parentDir of stagedSpec.sourceParentDirs) {
      if (isUnsafeBroadForbiddenRoot(parentDir)) continue;
      const parentVariants = expandPathVariants(parentDir);
      const isWorkDir = workVariants.some(wv => parentVariants.some(pv => isPathInside(pv, wv)));
      const isStagedDir = stagedDirVariants.some(sv => parentVariants.some(pv => pv === sv));
      if (!isWorkDir && !isStagedDir) {
        entries.push({ path: parentDir, label: 'original_spec_parent' });
      }
    }
  }

  for (const checkEntry of extractCheckForbiddenPaths(checkCmd, tasksDir)) {
    entries.push(checkEntry);
  }

  if (outDir && !isUnsafeBroadForbiddenRoot(outDir)) {
    entries.push({ path: outDir, label: 'out_dir' });
  }

  // The runner's process shows these paths and the location of this package to the model.
  if (studyFiles) entries.push({ path: DEFAULT_BUNDLED_PACKS_DIR, label: 'bundled_packs' });
  for (const [label, file] of Object.entries(studyFiles ?? {})) {
    if (!file) continue;
    const dir = dirname(file);
    entries.push({ path: isUnsafeBroadForbiddenRoot(dir) ? file : dir, label });
    // A file symlink can lead outside its parent's physical directory.
    const target = safePhysicalPath(file);
    if (!isPathInside(target, safePhysicalPath(dir))) entries.push({ path: target, label });
  }

  for (const denyPath of sandboxDenyRead ?? []) {
    entries.push({ path: denyPath, label: 'sandbox_deny_read' });
  }

  return entries;
}

function collectArgStrings(value, fieldName = '', out = []) {
  if (typeof value === 'string') {
    if (value.trim()) out.push({ field: fieldName, value });
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectArgStrings(item, fieldName, out);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value)) {
      collectArgStrings(val, key, out);
    }
  }
  return out;
}

function expandLeadingTilde(p) {
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return join(homedir(), p.slice(2));
  return p;
}

function extractCandidatePathAt(str, startIdx) {
  const quote = startIdx > 0 && (str[startIdx - 1] === '"' || str[startIdx - 1] === "'")
    ? str[startIdx - 1]
    : null;
  let end = startIdx;
  while (end < str.length) {
    const ch = str[end];
    if (quote) {
      if (ch === quote) break;
    } else if (/[\s"'`<>|;&(),\]}]/.test(ch)) {
      break;
    }
    end += 1;
  }
  return str.slice(startIdx, end);
}

// An echo or printf argument, which only prints a value, or a variable as $NAME, ${NAME} or $env:NAME.
const PRINT_OR_VARIABLE =
  /(?:^|[;&|\n(\x60"'])\s*(?:echo|printf)\b[^;&|\n<>()\x60]*|(?<!\\)\$(?:\{(?:env:)?(\w+)\}|(?:env:)?(\w+))/gi;

/** Put the values of the runner's variables into a command. This does not emulate a shell. */
function expandRunnerVariables(command, variables) {
  return command.replace(PRINT_OR_VARIABLE, (match, braced, plain) => {
    const name = braced ?? plain;
    // A command that sets the variable itself does not use the runner's value.
    return name && Object.hasOwn(variables, name) && !command.includes(name + '=') ? variables[name] : match;
  });
}

export function collectAllowedScratchDirs(stateDir) {
  if (!stateDir || typeof stateDir !== 'string' || !stateDir.trim()) return [];
  const stateStat = lstatSync(stateDir, { throwIfNoEntry: false });
  if (!stateStat?.isDirectory()) return [];
  const allowed = [];
  for (const scratchLabel of ['modulator-v2-scratch', 'modulator-scratch']) {
    const scratchRoot = join(resolve(stateDir), scratchLabel);
    if (!lstatSync(scratchRoot, { throwIfNoEntry: false })?.isDirectory()) continue;
    let entries = [];
    try {
      entries = readdirSync(scratchRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const sessionDir = join(scratchRoot, entry.name);
      for (const sub of ['workbench', 'artifacts']) {
        const candidate = join(sessionDir, sub);
        const subStat = lstatSync(candidate, { throwIfNoEntry: false });
        if (!subStat || subStat.isDirectory()) {
          allowed.push(candidate);
        }
      }
    }
  }
  return allowed;
}

/**
 * Audit a run's `events.jsonl` tool calls for references to forbidden host paths
 * (original `task.spec` parent directory, `AB_TASK_DIR`/grader directories,
 * sibling `outDir` runs, study files or `--sandbox-deny-read` paths). `variables` holds the
 * environment values to use in commands.
 */
export function auditRunContamination({
  eventsPath,
  workDir = null,
  stagedSpecPath = null,
  allowedScratchDirs = [],
  forbiddenPaths = [],
  variables = {},
} = {}) {
  const problems = new Set();
  let jsonlText = '';
  try {
    const stat = eventsPath && lstatSync(eventsPath, { throwIfNoEntry: false });
    if (!stat) {
      problems.add('missing_events');
    } else if (!stat.isFile()) {
      problems.add('unreadable_events');
    } else {
      jsonlText = readFileSync(eventsPath, 'utf8');
      if (!jsonlText.trim()) problems.add('empty_events');
    }
  } catch {
    problems.add('unreadable_events');
  }

  const allowedDirRoots = [
    ...expandPathVariants(workDir),
    ...(allowedScratchDirs ?? []).flatMap(dir => expandPathVariants(dir)),
  ];
  const allowedSpecFiles = expandPathVariants(stagedSpecPath);
  const isAllowedPath = path =>
    allowedDirRoots.some(root => isPathInside(path, root)) || allowedSpecFiles.includes(path);

  // Deduplicate normalized forbidden paths (both resolved and physical variants).
  const forbiddenByPath = new Map();
  for (const item of forbiddenPaths ?? []) {
    const rawPath = typeof item === 'string' ? item : item?.path;
    if (!rawPath || typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const label = typeof item === 'object' && item?.label ? String(item.label) : 'forbidden_path';
    const displayPath = resolve(rawPath);
    if (displayPath === sep || displayPath === '/') continue;
    for (const variant of expandPathVariants(displayPath)) {
      if (variant === sep || variant === '/') continue;
      if (!forbiddenByPath.has(variant) || label === 'sandbox_deny_read') {
        forbiddenByPath.set(variant, { path: variant, displayPath, label });
      }
    }
  }
  const forbiddenEntries = [...forbiddenByPath.values()]
    .sort((a, b) => b.path.length - a.path.length);

  const matchForbidden = (candidatePath) => {
    const variants = auditPathVariants(candidatePath, workDir);
    const restricted = variants.filter(path => !isAllowedPath(path));
    for (const entry of forbiddenEntries) {
      const paths = entry.label === 'sandbox_deny_read' ? variants : restricted;
      if (paths.some(v => isPathInside(v, entry.path))) {
        return entry;
      }
    }
    return null;
  };

  const seenById = new Map();
  let checkedCalls = 0;
  const suspiciousCalls = [];

  const inspectToolCall = (toolName, args, callId) => {
    const tool = typeof toolName === 'string' ? toolName : 'tool';
    const serializedArgs = JSON.stringify(args ?? null);
    if (callId) {
      let seenArgs = seenById.get(callId);
      if (seenArgs) {
        if (args == null || seenArgs.has(serializedArgs)) return;
        seenArgs.add(serializedArgs);
      } else {
        seenArgs = new Set([serializedArgs]);
        seenById.set(callId, seenArgs);
        checkedCalls += 1;
      }
    } else {
      checkedCalls += 1;
    }

    if (args == null && !callId) problems.add('missing_arguments');
    if (forbiddenEntries.length === 0 || args == null) return;

    const reportedForCall = new Set();
    const recordSuspicious = entry => {
      const dedupeKey = `${entry.label}:${entry.displayPath}`;
      if (reportedForCall.has(dedupeKey)) return;
      reportedForCall.add(dedupeKey);
      suspiciousCalls.push({ tool, reason: 'references ' + entry.label });
    };

    const stringFields = collectArgStrings(args);
    const home = homedir();

    for (const { field, value: rawValue } of stringFields) {
      const lowerField = String(field ?? '').toLowerCase();
      const isCommand = lowerField === 'command' || lowerField === 'cmd';
      const value = isCommand ? expandRunnerVariables(rawValue, variables) : rawValue;
      // 1. Direct path-field resolution (handles relative and ~ paths).
      if (AUDIT_PATH_FIELD_NAMES.has(lowerField)) {
        const expanded = expandLeadingTilde(value.trim());
        if (isAbsolute(expanded) || workDir) {
          const hit = matchForbidden(expanded);
          if (hit) recordSuspicious(hit);
          // A path field can contain spaces without shell quoting.
          if (hit || isAbsolute(expanded)) continue;
        }
      }

      // 2. Direct substring scan for forbidden paths inside commands/scripts/strings.
      //    `forbiddenEntries` is sorted longest-first so the most specific forbidden
      //    directory claims each extracted path without double-counting ancestors.
      const expandedText = value.replace(/(^|[\s"'`=:(<;&|,])~(?=\/)/g, `$1${home}`);
      const claimedSpans = [];
      for (const entry of forbiddenEntries) {
        const fp = entry.path;
        let searchFrom = 0;
        while (searchFrom < expandedText.length) {
          const idx = expandedText.indexOf(fp, searchFrom);
          if (idx === -1) break;
          searchFrom = idx + fp.length;

          const prevCh = idx > 0 ? expandedText[idx - 1] : '';
          const nextCh = idx + fp.length < expandedText.length ? expandedText[idx + fp.length] : '';
          const leftOk = idx === 0 || /[\s"'`=:(<;&|,{[\]]/.test(prevCh);
          const rightOk = nextCh === '' || /[\/\\\s"'`):>;&|,{}\[\]]/.test(nextCh);
          if (!leftOk || !rightOk) continue;

          const extracted = extractCandidatePathAt(expandedText, idx);
          const spanEnd = idx + extracted.length;
          if (claimedSpans.some(span => idx >= span.start && idx < span.end)) continue;
          const hit = matchForbidden(extracted);
          if (hit) {
            claimedSpans.push({ start: idx, end: spanEnd });
            recordSuspicious(hit);
          }
        }
      }

      // 3. Resolve whole command arguments, including worktree symlinks,
      // quoted names and traversal embedded in the middle of a path.
      if (workDir && (isCommand || value.includes('..'))) {
        for (const token of pathTokens(value)) {
          const hit = matchForbidden(token);
          if (hit) recordSuspicious(hit);
        }
      }
    }
  };

  // Metrics tolerate partial output. A successful audit needs valid JSONL.
  for (const line of jsonlText.split('\n')) {
    if (!line.trim()) continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      problems.add('malformed_event');
      continue;
    }
    if (typeof ev?.type !== 'string' || !ev.type.trim()) {
      problems.add('malformed_event');
      continue;
    }
    if (ev?.type === 'tool_execution_start') {
      inspectToolCall(
        ev.toolName ?? ev.name,
        ev.args ?? ev.arguments ?? ev.input,
        ev.toolCallId ?? ev.id ?? null,
      );
      continue;
    }
    if (ev.type === 'message_end' && ev.message?.role === 'assistant') {
      if (typeof ev.message.content === 'string') continue;
      if (!Array.isArray(ev.message.content)) {
        problems.add('malformed_event');
        continue;
      }
      for (const block of ev.message.content) {
        if (block?.type === 'toolCall' || block?.type === 'tool_use') {
          inspectToolCall(
            block.name,
            block.arguments ?? block.args ?? block.input,
            block.id ?? null,
          );
        }
      }
    }
  }

  // Either event for a tool call can supply the arguments.
  for (const args of seenById.values()) {
    if (args.size === 1 && args.has('null')) problems.add('missing_arguments');
  }
  return normalizeContaminationAudit({
    clean: !problems.size && !suspiciousCalls.length,
    checkedCalls,
    suspiciousCalls,
    problems: [...problems],
  });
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
  execCheck = (cmd, opts) => runToolSync('sh', ['-c', cmd], opts),
}) {
  const role = task.role ?? 'build';
  const resolvedRunDir = runDir ?? dirname(resultFile);
  const resolvedCheckReport = checkReportFile ?? join(resolvedRunDir, 'check-report.json');

  if (task.check) {
    const grade = check => {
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
    };
    const check = execCheck(task.check, {
      cwd: workDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        AB_TASK_DIR: tasksDir,
        AB_RESULT_FILE: resultFile,
        AB_RUN_DIR: resolvedRunDir,
        AB_CHECK_REPORT: resolvedCheckReport,
      },
    });
    // The runner's check is asynchronous, so that it can be cancelled.
    return check instanceof Promise ? check.then(grade) : grade(check);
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
        const v2Records = readRunV2Records(runDir);
        const result = reconcileRunMetrics(raw, events, v2Records);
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
        if (
          result.engine === 'v2' &&
          (result.role ?? 'build') === 'build' &&
          result.buildAccepted === undefined
        ) {
          const buildRows = stageObservations(runDir, 'build');
          if (buildRows.length > 0) {
            const acc = readBuildAcceptance({ rows: buildRows });
            result.buildAccepted = acc.accepted;
            result.reviewResolution = acc.reviewResolution;
            result.openFindings = acc.openFindings;
            if (acc.hold) result.buildFinishHold = acc.hold;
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
  const contaminatedByArm = new Map();
  for (const r of results) {
    const arm = normalizeArmName(r.arm);
    if (r.contaminationAudit?.clean === false) {
      contaminatedByArm.set(arm, (contaminatedByArm.get(arm) ?? 0) + 1);
    }
  }
  return computeArmSummary(results).map(s => ({
    arm: s.arm,
    runs: s.runs,
    passed: s.passedCount + '/' + s.runs + (s.infraErrorCount ? (s.attempts === s.runs ? ' (' : ' (+') + s.infraErrorCount + ' infra)' : ''),
    timeouts: s.timedOutCount,
    contaminated: contaminatedByArm.get(s.arm) ?? 0,
    checks: s.sumChecksTotal ? s.sumChecksPassed + '/' + s.sumChecksTotal : '—',
    'median wall s': s.runs ? (s.medianWallMs / 1000).toFixed(0) : '—',
    'median turns': s.runs ? s.medianTurns : '—',
    'single-call turns': s.runs ? s.singleCallPct + '%' : '—',
    'cache hit': s.cacheHitShare == null ? '—' : (s.cacheHitShare * 100).toFixed(1) + '%',
    'median cost $': s.runs && !s.costIncomplete ? s.medianCostUsd.toFixed(4) : '—',
    'total cost $': s.costIncomplete ? '—' : s.totalCostUsd.toFixed(4),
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
  const reviewActivity = summarizeReviewActivity(results);
  if (reviewActivity) {
    console.log('Reviews inside the build:');
    console.table(reviewActivityRows(reviewActivity));
    for (const line of reviewReasonLines(reviewActivity)) console.log('  - ' + line);
  }
  const reviewVerdicts = summarizeReviewVerdicts(results);
  if (reviewVerdicts) {
    console.log('Verdicts of review tasks:');
    console.table(reviewVerdictRows(reviewVerdicts));
  }
  const unaudited = results.filter(r => r.contaminationAudit == null).length;
  if (unaudited) console.log(unaudited + ' run(s) are unaudited.');
  const contaminated = results.filter(r => r.contaminationAudit?.clean === false);
  if (contaminated.length > 0) {
    console.log(`WARNING: ${contaminated.length} contaminated run(s) detected by transcript audit:`);
    for (const r of contaminated) {
      const count = r.contaminationAudit?.suspiciousCalls?.length ?? 0;
      const first = r.contaminationAudit?.suspiciousCalls?.[0];
      const detail = first ? ` (${first.tool}: ${first.reason})` : '';
      const issues = r.contaminationAudit.problems?.length ? ' — ' + r.contaminationAudit.problems.join(', ') : '';
      console.log(`  - ${r.task}/${r.arm}-${r.repeat ?? 1}: ${count} suspicious call(s)${detail}${issues}`);
    }
  }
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
    const zipRun = runToolSync('zip', ['-q', absZip, '--', ...relFiles], {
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
  const contaminatedRuns = results.filter(r => r.contaminationAudit?.clean === false).length;
  return {
    generatedAt: new Date().toISOString(),
    metricsDefinition: INJECTED_BYTES_DEFINITION,
    totalRuns: results.length,
    contaminatedRuns,
    unauditedRuns: results.filter(r => r.contaminationAudit == null).length,
    arms: computeArmSummary(results),
    reviewActivity: summarizeReviewActivity(results),
    reviewVerdicts: summarizeReviewVerdicts(results),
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
        engine: r.engine ?? 'v1',
        profile: r.profile ?? null,
        ...(Array.isArray(r.stacks) && r.stacks.length > 0 ? { stacks: r.stacks } : {}),
        ...(Array.isArray(r.disabledRules) && r.disabledRules.length > 0 ? { disabledRules: r.disabledRules } : {}),
        ...(Array.isArray(r.silentRules) && r.silentRules.length > 0 ? { silentRules: r.silentRules } : {}),
        ...(r.candidatePack ? { candidatePack: r.candidatePack } : {}),
        ...(r.noReview ? { noReview: true } : {}),
        ...(r.selfReview ? { selfReview: r.selfReview } : {}),
        ...(r.upfrontGuidanceBytes ? { upfrontGuidanceBytes: r.upfrontGuidanceBytes } : {}),
        ...(r.yokedSchedule ? { yokedSchedule: r.yokedSchedule } : {}),
        ...(r.blindGraded ? { blindGraded: true, blindSubmissionId: r.blindSubmissionId ?? null } : {}),
        ...(r.specSha256 ? { specSha256: r.specSha256 } : {}),
        ...(Array.isArray(r.sandboxDenyRead) && r.sandboxDenyRead.length > 0 ? { sandboxDenyReadCount: r.sandboxDenyRead.length } : {}),
        ...(r.contaminationAudit ? { contaminationAudit: r.contaminationAudit } : {}),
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
        costUsd: r.costIncomplete ? null : r.costUsd ?? 0,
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
        ...(r.buildAccepted !== undefined ? { buildAccepted: r.buildAccepted } : {}),
        ...(r.reviewResolution !== undefined ? { reviewResolution: r.reviewResolution } : {}),
        ...(r.openFindings !== undefined ? { openFindings: r.openFindings } : {}),
        ...(r.buildFinishHold ? { buildFinishHold: r.buildFinishHold } : {}),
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
      for (const records of V2_RECORD_DIRS) {
        const recordsDir = join(runDir, records);
        if (existsSync(recordsDir) && statSync(recordsDir).isDirectory()) {
          for (const recFile of readdirSync(recordsDir).filter(f => f.endsWith('.jsonl')).sort()) {
            relFiles.push(`${taskEntry}/${runEntry}/${records}/${recFile}`);
          }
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

// Parent Pi JSONL excludes the child session. Both completion-tool and
// ordinary settle reviews emit the same review_result event in the extension.
function chargeReviews(metrics, observations) {
  const seen = new Set();
  for (const row of observations) {
    if (row.type !== 'review' || seen.has(row.reviewer_session_id)) continue;
    seen.add(row.reviewer_session_id);
    const usage = row.usage ?? {};
    if (Number.isFinite(usage.spend_usd) && usage.spend_usd >= 0) metrics.costUsd += usage.spend_usd;
    else metrics.costIncomplete = true;
    metrics.inputTokens += usage.input_tokens ?? 0;
    metrics.outputTokens += usage.output_tokens ?? 0;
    metrics.cacheReadTokens += usage.cache_read_tokens ?? 0;
    metrics.cacheWriteTokens += usage.cache_write_tokens ?? 0;
  }
  metrics.cacheHitShare = computeCacheHitShare(metrics);
}

async function runStages({
  opts, task, arm, work, dir, baseSha, stagedSpec,
  yokedSchedulePath = null, stateDir = null,
  candidatePack = null, sandboxProfile = null,
}) {
  const specPath = stagedSpec?.stagedPath ?? null;
  const totalBudgetMs = opts.timeoutMs;
  const phases = {};
  const logs = [];
  const runnerEnv = {};
  let lastRun = { code: null, signal: null };
  let reviewPayload;
  let selfReview = null;
  let buildAcceptance = null;
  let cutoffStage = null;
  let cutoffReason = null;
  let exitReason = 'completed';
  let stderr = '';
  let effectiveModel = arm === 'p3-frontier' ? opts.frontierModel : opts.model;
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
    const requiresVerdict = role === 'review' && (!primary || (!task.check && task.expected_verdict));
    if ((isStockArm(arm) || opts.engine === 'v2') && specPath && (primary || stage === 'repair')) {
      prompt += '\n\nRead the specification at ' + specPath + '.';
    }
    if (primary && requiresVerdict) {
      prompt += '\n\n' + verdictInstruction(arm);
    }
    const invocation = buildArmPiInvocation({
      arm,
      engine: opts.engine,
      role,
      prompt,
      specPath,
      model: opts.model,
      frontierModel: opts.frontierModel,
      profile: opts.profile,
      sha256: opts.sha256,
      stacks: opts.stacks,
      disableRules: opts.disableRules,
      silentRules: opts.silentRules,
      noReview: opts.noReview,
      yokedSchedulePath,
      stateDir,
      candidatePackPath: candidatePack?.packPath,
      thinking: opts.thinking,
      tools: opts.tools,
    });
    effectiveModel = invocation.model;
    const { args, env } = invocation;
    if (stateDir) env.PI_MODULATOR_AB_STAGE = stage;
    if (invocation.userConfig) {
      env.MODULATOR_USER_CONFIG = join(dir, 'user-config.yaml');
      writeFileSync(env.MODULATOR_USER_CONFIG, stringifyYaml(invocation.userConfig), 'utf8');
    }
    Object.assign(runnerEnv, env);
    const outFile = join(dir, primary ? 'events.jsonl' : stage + '-events.jsonl');
    const budget = remaining();
    if (!budget.allowed) return exhaustBudget(stage);

    // The extension deletes the file before the model starts, so every stage needs a new one.
    if (candidatePack) writeFileSync(candidatePack.packPath, candidatePack.packText, 'utf8');
    lastRun = await runPi({
      pi: opts.pi,
      cwd: work,
      args,
      env,
      outFile,
      timeoutMs: budget.timeoutMs,
      sandboxProfile,
      heldBack: credentialsToHoldBack(process.env, effectiveModel, opts.passEnv),
    }).finally(() => {
      if (candidatePack) rmSync(candidatePack.packPath, { force: true });
    });
    if (lastRun.stderr) stderr = (stderr + '\n[' + stage + '] ' + lastRun.stderr).slice(-4000);
    const log = requireRegularPath(outFile) ? readFileSync(outFile, 'utf8') : '';
    logs.push(log.trimEnd());
    let hasAssistant = false;
    const metrics = metricsFromJsonl(log, {
      onEvent(event) {
        if (event.type === 'message_end' && event.message?.role === 'assistant') hasAssistant = true;
      },
    });
    exitReason = classifyExitReason({ ...lastRun, lastStopReason: metrics.lastStopReason });
    if (opts.engine === 'v2') {
      const rows = stateDir ? stageObservations(dir, stage) : [];
      if (stateDir && !rows.some(row => row.type === 'activated') && exitReason === 'completed') {
        exitReason = 'activation_failed';
      }
      chargeReviews(metrics, rows);
      if (!hasAssistant || (stateDir && exitReason !== 'completed')) metrics.costIncomplete = true;
      if (!hasAssistant && exitReason === 'completed') exitReason = 'missing_response';
      // A failed review can return to a builder that finishes normally with complete usage.
      if (stage === 'build' && stateDir) {
        selfReview = readSelfReview({
          rows, records: readRunV2Records(dir), jsonl: log, cutOff: exitReason !== 'completed',
        });
        buildAcceptance = readBuildAcceptance({ rows });
      }
      if (exitReason === 'completed' && rows.some(row => row.type === 'review'
          && !['pass', 'needs-fix'].includes(row.verdict))) exitReason = 'review_failed';
    }
    if (role === 'review') {
      const submission = readReviewSubmission(log, { arm });
      reviewPayload = submission.payload;
      metrics.reviewVerdict = reviewPayload?.verdict ?? null;
      metrics.reviewFindingsCount = reviewPayload?.findings.length ?? 0;
      if (submission.problem && exitReason === 'completed' && requiresVerdict) {
        exitReason = submission.problem;
      }
    }
    if (!specIntact(stagedSpec)) exitReason = 'spec_changed';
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
  if (
    opts.reviewRepair
    && task.role === 'build'
    && opts.reviewRepairArms.includes(arm)
    && supportsExtraReview(arm)
  ) {
    let diffStatText = '';
    if (exitReason !== 'completed') {
      phases.review = skippedStage(exitReason === 'timeout' ? 'budget_exhausted' : 'build_failed');
    } else {
      const budget = remaining();
      if (!budget.allowed) {
        exhaustBudget('review');
      } else {
        const diff = runToolSync('git', ['diff', '--stat', baseSha], {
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
    metrics, phases, selfReview, buildAcceptance, lastRun, stderr, timedOut, exitReason, cutoffStage, cutoffReason,
    effectiveModel, runnerEnv, emptyStageLog: logs.some(log => !log),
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

  let verifiedCandidatePack = null;
  if (opts.engine === 'v2') {
    try {
      const preflight = preflightV2Runs({ opts, tasks });
      verifiedCandidatePack = preflight.candidatePack;
    } catch (err) {
      fail(err.message);
    }
  }

  const schedule = buildRunSchedule({
    tasks,
    arms: opts.arms,
    repeats: opts.repeats,
    interleave: opts.interleave,
    seed: opts.seed,
  });

  const models = new Set(schedule.map(({ arm }) => arm === 'p3-frontier' ? opts.frontierModel : opts.model));
  for (const model of models) {
    const heldBack = credentialsToHoldBack(process.env, model, opts.passEnv);
    if (heldBack.length > 0) {
      process.stderr.write(`Not passed to Pi for ${model}, because they look like credentials for something else: ${heldBack.join(', ')}. If a run needs one, add --pass-env NAME.\n`);
    }
  }
  const droppedSettings = inheritedModulatorVariables(process.env);
  if (droppedSettings.length > 0) {
    process.stderr.write(`Not passed to Pi: ${droppedSettings.join(', ')}. ab.mjs removes inherited Modulator settings so that every arm starts with the same ones.\n`);
  }

  if (opts.sandboxDenyRead.length > 0) {
    try {
      assertSandboxExecAvailable();
      if (opts.keep) {
        for (const entry of schedule) {
          const keptWork = join(opts.outDir, entry.task.name, `${entry.arm}-${entry.repeat}`, 'work');
          buildSeatbeltReadDenyProfile(opts.sandboxDenyRead, { workDir: keptWork });
        }
      }
    } catch (err) {
      fail(err.message);
    }
  }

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
      await runEntry({ opts, entry, work, dir, tasksDir, scheduleLength: schedule.length, verifiedCandidatePack });
    } finally {
      if (!opts.keep) rmSync(isolatedParent, { recursive: true, force: true });
    }
  }

  printSummary(opts.outDir);
}

async function runEntry({ opts, entry, work, dir, tasksDir, scheduleLength, verifiedCandidatePack = null }) {
  const { sequenceIndex, repeat: n, task, arm } = entry;
  copyRepository(task.repo, work, verifiedCandidatePack?.sourcePath);

  // Stage the upfront AGENTS.md into the synthetic task-start commit BEFORE computing baseSha
  // so git status is clean and study inputs never leak into candidate.patch!
  let stagedUpfront = null;
  let stagedCandidatePack = null;
  let stagedRuleOverrides = { disabledRules: [], silentRules: [] };
  let yokedScheduleSummary = null;
  let yokedSchedulePath = null;
  let stateDir = null;
  let trustStore = null;
  let ruleInventory = { activeRuleIds: null, otherRulesSignature: null };

  if (opts.engine === 'v2') {
    if (!isStockArm(arm)) {
      stateDir = join(dir, 'v2-state');
      mkdirSync(stateDir, { recursive: true });
      trustStore = createTrustStore({ stateDir });

      if (verifiedCandidatePack) {
        stagedCandidatePack = stageCandidatePack(work, verifiedCandidatePack, { trustStore });
      }

      stagedRuleOverrides = resolveArmRuleOverrides({
        arm,
        disableRules: opts.disableRules,
        silentRules: opts.silentRules,
      });
    }

    ruleInventory = computeArmRuleInventory({
      arm,
      workDir: work,
      stacks: opts.stacks,
      disableRules: opts.disableRules,
      silentRules: opts.silentRules,
      model: opts.model,
      noReview: opts.noReview,
      role: task.role,
      candidateRuleIds: [...opts.disableRules, ...opts.silentRules],
      trustStore,
      candidatePack: stagedCandidatePack,
    });

    if (isUpfrontArm(arm)) {
      const guidance = loadUpfrontGuidanceText({
        upfrontGuidancePath: opts.upfrontGuidance,
        task,
        tasksDir,
        studyRules: ruleInventory.studyRules,
      });
      stagedUpfront = stageUpfrontAgentsMd(work, guidance.text);
      stagedUpfront.matchesRules = ruleInventory.studyRules?.every(({ rule }) => guidance.text.includes(rule.do.tell));
    }

    if (stagedUpfront) amendSyntheticBaseCommit(work);

    if (arm === 't4-yoked-reminder') {
      const pairedT2Dir = join(opts.outDir, task.name, `t2-trigger-${n}`);
      const sourceMessages = extractDeliveredMessagesFromRun(pairedT2Dir);
      const yoked = buildYokedSchedule({
        sourceMessages,
        task: task.name,
        repeat: n,
        seed: opts.yokedSeed,
        sourceArm: 't2-trigger',
        sourceRunDir: relative(dir, pairedT2Dir),
      });
      yokedSchedulePath = join(dir, 'yoked-schedule.json');
      writeFileSync(yokedSchedulePath, `${JSON.stringify(yoked, null, 2)}\n`, 'utf8');
      yokedScheduleSummary = {
        seed: yoked.seed,
        sourceArm: yoked.source_arm,
        emptyQueue: yoked.empty_queue,
        totalScheduled: yoked.total_scheduled,
        totalScheduledBytes: yoked.total_scheduled_bytes,
        scheduleFile: 'yoked-schedule.json',
      };
    }
  }

  if (task.role === 'review' && task.patch) {
    applyReviewPatch(work, task.patch);
  }
  const baseSha = getHeadSha(work);

  const stagedSpec = stageIsolatedSpec({ specRaw: task.spec, tasksDir, workDir: work, outDir: opts.outDir });
  const specPath = stagedSpec?.stagedPath ?? null;
  try {
    const sandboxProfile = opts.sandboxDenyRead.length > 0
      ? buildSeatbeltReadDenyProfile(opts.sandboxDenyRead, {
          workDir: work,
          stagedSpecPath: specPath,
        })
      : null;

    process.stdout.write(`[${sequenceIndex}/${scheduleLength}] ${task.name} [${task.role}] · ${arm} · run ${n}: `);
    const {
      metrics: rawMetrics, phases, selfReview, buildAcceptance, lastRun, stderr, timedOut, exitReason, cutoffStage, cutoffReason,
      effectiveModel, infra, emptyStageLog, runnerEnv,
    } = await runStages({
      opts,
      task,
      arm,
      work,
      dir,
      baseSha,
      stagedSpec,
      yokedSchedulePath,
      stateDir,
      candidatePack: stagedCandidatePack,
      sandboxProfile,
    });

    const forbiddenPaths = buildRunForbiddenPaths({
      stagedSpec,
      tasksDir,
      checkCmd: task.check,
      outDir: opts.outDir,
      workDir: work,
      sandboxDenyRead: opts.sandboxDenyRead,
      studyFiles: opts.engine === 'v2' ? {
        candidate_pack: verifiedCandidatePack?.sourcePath,
        upfront_guidance: upfrontGuidanceSource(opts.upfrontGuidance, task, tasksDir),
      } : null,
    });
    const contaminationAudit = auditRunContamination({
      eventsPath: join(dir, 'events.jsonl'),
      workDir: work,
      stagedSpecPath: specPath,
      allowedScratchDirs: collectAllowedScratchDirs(stateDir),
      forbiddenPaths,
      variables: { HOME: homedir(), TMPDIR: tmpdir(), PWD: work, ...runnerEnv },
    });

    if (emptyStageLog && !contaminationAudit.problems?.some(p => p === 'empty_events' || p === 'missing_events')) {
      contaminationAudit.clean = false;
      (contaminationAudit.problems ??= []).push('empty_events');
    }
    if (exitReason === 'spec_changed' || !specIntact(stagedSpec)) {
      contaminationAudit.clean = false;
      (contaminationAudit.problems ??= []).push('staged_spec_changed');
    }

    const v2Records = opts.engine === 'v2' ? readRunV2Records(dir) : [];
    const metrics = opts.engine === 'v2'
      ? reconcileRunMetrics({ ...rawMetrics, upfrontGuidanceBytes: stagedUpfront?.bytes ?? 0, exitReason, timedOut }, null, v2Records)
      : rawMetrics;
    if (yokedScheduleSummary) {
      const schedule = JSON.parse(readFileSync(yokedSchedulePath, 'utf8'));
      const attempts = stageObservations(dir, task.role).filter(row => row.type === 'tell');
      schedule.outcomes = schedule.queue.map(item => {
        const index = attempts.findIndex(row => row.rule_id === item.rule_id && row.text === item.text);
        const actual = index < 0 ? null : attempts.splice(index, 1)[0];
        return {
          index: item.index, rule_id: item.rule_id, status: actual?.status ?? 'undelivered',
          bytes: actual?.bytes ?? 0, turn: actual?.source_turn ?? null,
          offset_turns: actual ? actual.source_turn - item.due_turn : null,
          deferrals: Math.max(0, (actual?.source_turn ?? metrics.turns + 1) - item.due_turn),
        };
      });
      writeFileSync(yokedSchedulePath, JSON.stringify(schedule, null, 2) + '\n');
      yokedScheduleSummary.outcomes = schedule.outcomes;
    }

    // Capture candidate.patch before check runs or work/ is deleted.
    captureCandidatePatch(work, join(dir, 'candidate.patch'), baseSha);

    const resultFile = join(dir, 'result.json');
    const checkReportFile = join(dir, 'check-report.json');
    const effectiveNoReview = opts.engine === 'v2' && reviewsOffReason(arm, opts.noReview) !== null;

    const baseResult = {
      task: task.name,
      role: task.role,
      ...(task.expected_check_ids ? { expectedCheckIds: task.expected_check_ids } : {}),
      arm,
      engine: opts.engine,
      repeat: n,
      executionOrder: sequenceIndex,
      seed: opts.seed,
      interleave: opts.interleave,
      model: effectiveModel,
      profile: opts.engine === 'v1' ? (arm === 'vanilla' ? null : opts.profile) : null,
      ...(stagedSpec ? { specSha256: stagedSpec.specSha256 } : {}),
      sandboxDenyRead: opts.sandboxDenyRead,
      contaminationAudit,
      ...(opts.engine === 'v2' ? {
        plannedRuns: scheduleLength,
        stacks: opts.stacks,
        disabledRules: stagedRuleOverrides.disabledRules,
        silentRules: stagedRuleOverrides.silentRules,
        noReview: effectiveNoReview,
        selfReview: selfReviewResult(ruleInventory.review, selfReview),
        ...(task.role === 'build' ? {
          buildAccepted: buildAcceptance?.accepted ?? null,
          reviewResolution: buildAcceptance?.reviewResolution ?? null,
          openFindings: buildAcceptance?.openFindings ?? null,
          ...(buildAcceptance?.hold ? { buildFinishHold: buildAcceptance.hold } : {}),
        } : {}),
        ...(stagedUpfront ? {
          upfrontGuidanceStaged: true,
          upfrontMatchesRules: stagedUpfront.matchesRules,
          upfrontGuidanceBytes: stagedUpfront.bytes,
          upfrontGuidanceSha256: stagedUpfront.sha256,
        } : {}),
        ...(yokedScheduleSummary ? { yokedSchedule: yokedScheduleSummary } : {}),
        ...(stagedCandidatePack ? {
          candidatePack: {
            packId: stagedCandidatePack.packId,
            packVersion: stagedCandidatePack.version,
            packLayer: stagedCandidatePack.layer,
            packDigest: stagedCandidatePack.digest,
          },
        } : {}),
        ...(ruleInventory.candidateRuleProvenance ? { candidateRuleProvenance: ruleInventory.candidateRuleProvenance } : {}),
        ...(ruleInventory.activeRuleIds ? { activeRuleIds: ruleInventory.activeRuleIds } : {}),
        ...(ruleInventory.otherRulesSignature ? { otherRulesSignature: ruleInventory.otherRulesSignature } : {}),
      } : {}),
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

    let grade;
    try {
      grade = await gradeRun({
        task,
        workDir: work,
        tasksDir,
        runDir: dir,
        resultFile,
        checkReportFile,
        metrics,
        execCheck: runCheck,
      });
    } catch (error) {
      // An ungraded result would count as a failed run.
      rmSync(resultFile, { force: true });
      throw error;
    }
    const finalResult = {
      ...baseResult,
      graderPassed: grade.pass,
      pass: grade.pass && contaminationAudit.clean && !infra.infraError && exitReason === 'completed',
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
    const contaminationTag = contaminationAudit.problems?.length
      ? ` [AUDIT FAILED: ${contaminationAudit.problems.join(', ')}]`
      : contaminationAudit.clean ? '' : ` [CONTAMINATED: ${contaminationAudit.suspiciousCalls.length} suspicious call(s)]`;
    const statusLabel = finalResult.infraError
      ? `INFRA (${finalResult.infraErrorMessage})`
      : exitReason !== 'completed'
        ? `FAIL (${exitReason} during ${cutoffStage})`
        : finalResult.pass ? 'pass' : 'FAIL';
    console.log(
      `${statusLabel}${checksTag}${contaminationTag} in ${(finalResult.wallMs / 1000).toFixed(0)}s, ${finalResult.turns} turns${verdictTag}, ${finalResult.costIncomplete ? 'cost unavailable' : '$' + finalResult.costUsd.toFixed(4)}`,
    );
  } finally {
    if (stagedSpec) {
      if (opts.keep) {
        if (process.platform !== 'win32' && lstatSync(stagedSpec.stagedDir, { throwIfNoEntry: false })?.isDirectory()) {
          chmodSync(stagedSpec.stagedDir, 0o700);
        }
        console.log('Retained spec directory:', stagedSpec.stagedDir);
      } else {
        removeStagedSpec(stagedSpec.stagedDir, stagedSpec.fileId);
      }
    }
  }
}

// ============================================================================
// Detached Blind-Grading Export & Import (Contract Sections 4 & 5.2–5.3)
// ============================================================================

function isPathInside(childPath, parentPath) {
  const rel = relative(resolve(parentPath), resolve(childPath));
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

const BLIND_EXCLUDED_DIFF_PATHS = [
  /^\.modulator\//i,
  /^yoked-schedule\.json$/i,
];

/**
 * Strip harness preambles, arm/flag comment headers, and staged `.modulator/` or
 * schedule diff blocks. Reject upfront guidance in an otherwise genuine source hunk.
 */
export function sanitizeCandidatePatchForBlind(patchText) {
  const raw = String(patchText ?? '');
  if (!raw.trim()) return '';

  const diffStart = raw.search(/^diff --git /m);
  if (diffStart === -1) throw new Error('Expected a Git diff for blind grading');

  // Drop anything before the first `diff --git ` header (e.g. commit/arm metadata preambles).
  const body = raw.slice(diffStart);
  const sections = body.split(/(?=^diff --git )/m).filter(Boolean);
  const kept = [];

  for (const section of sections) {
    const headerMatch = /^diff --git a\/(.+?) b\/(.+?)\r?\n/.exec(section);
    const pathA = headerMatch ? headerMatch[1].replace(/^"|"$/g, '') : '';
    const pathB = headerMatch ? headerMatch[2].replace(/^"|"$/g, '') : '';
    const excludedPath = BLIND_EXCLUDED_DIFF_PATHS.some(re => re.test(pathA) || re.test(pathB));
    if (excludedPath) continue;
    if (section.includes(UPFRONT_GUIDANCE_MARKER)) {
      throw new Error('Candidate includes staged upfront guidance');
    }
    kept.push(section);
  }

  return kept.join('');
}

function generateOpaqueSubmissionId(usedIds, rng) {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    let hex;
    if (rng) {
      let s = '';
      for (let i = 0; i < 12; i += 1) {
        s += Math.floor(rng() * 16).toString(16);
      }
      hex = s;
    } else {
      hex = randomBytes(6).toString('hex');
    }
    const id = `sub_${hex}`;
    if (!usedIds.has(id)) {
      usedIds.add(id);
      return id;
    }
  }
  throw new Error('Failed to generate unique blind submission ID');
}

function shuffleCryptoOrRng(items, rng) {
  if (rng) return shuffleWithRng(items, rng);
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

// Resolve the nearest existing parent, including aliases of a not-yet-created output.
function physicalPath(path) {
  if (lstatSync(path, { throwIfNoEntry: false })) return realpathSync(path);
  return join(physicalPath(dirname(path)), basename(path));
}

function blindArtifact(item, submissionId) {
  let artifactType;
  let artifactFile;
  let contents;
  let validSubmission = false;

  if (item.role === 'review') {
    artifactType = 'review';
    artifactFile = 'review-submission.json';
    const eventsPath = join(item.runDir, 'events.jsonl');
    let reviewObj = null;
    if (requireRegularPath(eventsPath)) {
      // Older runs did not count a verdict in the reply. Reading one now would break their blind map.
      reviewObj = extractReviewFindingsForRepair(readFileSync(eventsPath, 'utf8'), {
        arm: item.arm, toolOnly: item.result.reviewVerdict == null,
      });
    }
    const verdict = reviewObj?.verdict ?? null;
    const findings = Array.isArray(reviewObj?.findings)
      ? reviewObj.findings.map(f => ({
          ...(f.id ? { id: f.id } : {}),
          ...(f.severity ? { severity: f.severity } : {}),
          ...(f.category ? { category: f.category } : {}),
          ...(f.file ? { file: f.file } : f.path ? { file: f.path } : {}),
          ...(f.line != null ? { line: f.line } : {}),
          ...(f.actionable !== undefined ? { actionable: Boolean(f.actionable) } : {}),
          ...(f.title ? { title: f.title } : {}),
          ...(f.summary ? { summary: f.summary } : {}),
          ...(f.detail ? { detail: f.detail } : {}),
          ...(f.evidence ? { evidence: f.evidence } : {}),
          ...(f.correction ? { correction: f.correction } : {}),
        }))
      : [];
    const payload = {
      submission_id: submissionId,
      task: item.task,
      verdict,
      findings,
      ...(typeof reviewObj?.summary === 'string' ? { summary: reviewObj.summary } : {}),
    };
    contents = `${JSON.stringify(payload, null, 2)}\n`;
    validSubmission = verdict === 'pass' || verdict === 'needs-fix';
  } else {
    artifactType = 'patch';
    artifactFile = 'candidate.patch';
    const rawPatchPath = join(item.runDir, 'candidate.patch');
    const rawPatch = requireRegularPath(rawPatchPath) ? readFileSync(rawPatchPath, 'utf8') : '';
    contents = sanitizeCandidatePatchForBlind(rawPatch);
    validSubmission = contents.trim().length > 0;
  }

  return { artifactType, artifactFile, contents, validSubmission, artifactSha256: sha256Hex(contents) };
}

function assertBlindContent(text, runs) {
  const tokens = new Set([
    UPFRONT_GUIDANCE_MARKER, '--modulator-', 'PI_MODULATOR_', 'MODULATOR_', '.modulator/', 'yoked-schedule.json',
    '--frontier-model', '--disable-rule', '--silent-rule', '--candidate-pack', '--candidate-digest',
    '--upfront-guidance', '--yoked-seed',
  ]);
  for (const { result, arm, runDir } of runs) {
    for (const value of [arm, result.model, result.model?.split('/').at(-1), result.profile, runDir]) {
      if (value && value.length >= 3) tokens.add(value);
    }
  }
  const lower = text.toLowerCase();
  for (const token of tokens) {
    if (lower.includes(token.toLowerCase())) throw new Error('Identity leak in blind submission. Review candidate and metadata before export.');
  }
}

/**
 * Export a detached blind-grading bundle from `<outDir>` into `<blindDir>`:
 * - Rejects known identity markers that remain after removing harness metadata.
 * - Assigns unique opaque randomized submission IDs and randomizes grading order.
 * - Writes `blind-map.json` strictly OUTSIDE `<blindDir>` (fail-closed if `--map` points inside).
 */
export function exportBlindBundle(outDir, blindDir, {
  mapPath = null,
  seed = null,
  suiteId = null,
  bundleSha256 = null,
} = {}) {
  const absOutDir = resolve(outDir);
  if (!existsSync(absOutDir)) {
    throw new Error(`Output directory does not exist: ${absOutDir}`);
  }
  const absBlindDir = resolve(blindDir);
  const absMapPath = resolve(mapPath ?? join(absOutDir, 'blind-map.json'));
  const target = physicalPath(absBlindDir);
  const source = realpathSync(absOutDir);
  const mapTarget = physicalPath(absMapPath);
  if (isPathInside(source, target) || isPathInside(target, source)) {
    throw new Error('Refused blind directory that equals or contains the run output, or is inside it');
  }
  if (isPathInside(mapTarget, target) || isPathInside(target, mapTarget)) {
    throw new Error('Refused to write blind-map.json inside the blind grader bundle directory');
  }
  if (requireRegularPath(absBlindDir, true) && readdirSync(absBlindDir).length) {
    throw new Error('Blind export needs a new or empty directory');
  }
  if (requireRegularPath(absMapPath)) throw new Error('Blind map already exists. Choose a new map path.');

  const discoveredRuns = [];
  for (const taskEntry of readdirSync(absOutDir).sort()) {
    const taskDir = join(absOutDir, taskEntry);
    if (!lstatSync(taskDir).isDirectory()) continue;
    for (const runEntry of readdirSync(taskDir).sort()) {
      const runDir = join(taskDir, runEntry);
      if (!lstatSync(runDir).isDirectory()) continue;
      const resultFile = join(runDir, 'result.json');
      if (!requireRegularPath(resultFile)) continue;
      const result = JSON.parse(readFileSync(resultFile, 'utf8'));
      const arm = normalizeArmName(result.arm ?? runEntry.replace(/-\d+$/, ''));
      const repeatMatch = /-(\d+)$/.exec(runEntry);
      const repeat = Number(result.repeat ?? (repeatMatch ? repeatMatch[1] : 1));
      if (result.task !== taskEntry || result.repeat !== repeat || !Number.isSafeInteger(repeat)
          || repeat < 1 || normalizeArmName(runEntry.replace(/-\d+$/, '')) !== arm
          || Number(repeatMatch?.[1]) !== repeat || !VALID_ARMS.includes(arm)
          || !['build', 'review'].includes(result.role ?? 'build')) {
        throw new Error('Invalid blind assignment in ' + resultFile);
      }
      discoveredRuns.push({
        taskEntry,
        runEntry,
        runDir,
        resultFile,
        result,
        task: String(result.task ?? taskEntry),
        role: String(result.role ?? 'build'),
        arm,
        repeat,
      });
    }
  }

  if (discoveredRuns.length === 0) {
    throw new Error(`No result.json files under ${absOutDir}`);
  }

  const rng = seed != null ? createSeededRng(`blind-export:${seed}`) : null;
  const randomized = shuffleCryptoOrRng(discoveredRuns, rng);
  const usedIds = new Set();

  // Validate the entire handoff before exposing any of it to the grader.
  const prepared = randomized.map(item => {
    const submissionId = generateOpaqueSubmissionId(usedIds, rng);
    const artifact = blindArtifact(item, submissionId);
    assertBlindContent(artifact.contents, discoveredRuns);
    const ids = item.result.expectedCheckIds;
    if (artifact.validSubmission && (!Array.isArray(ids) || !ids.length || ids.length !== new Set(ids).size
        || ids.some(id => typeof id !== 'string' || !id.trim()))) {
      throw new Error('Blind grading requires frozen expected_check_ids on task ' + item.task);
    }
    return { item, submissionId, artifact };
  });
  assertBlindContent(JSON.stringify([suiteId, ...discoveredRuns.map(item => item.task)]), discoveredRuns);
  mkdirSync(absBlindDir, { recursive: true });
  mkdirSync(dirname(absMapPath), { recursive: true });
  // Check again after creation for aliases on case-insensitive filesystems.
  if (isPathInside(physicalPath(absMapPath), realpathSync(absBlindDir))) {
    throw new Error('Refused to write blind-map.json inside the blind grader bundle directory');
  }
  mkdirSync(join(absBlindDir, 'submissions'));

  const graderManifestSubmissions = [];
  const sealedMapSubmissions = [];

  for (const { item, submissionId, artifact } of prepared) {
    const subDir = join(absBlindDir, 'submissions', submissionId);
    mkdirSync(subDir, { recursive: true });

    const { artifactType, artifactFile, artifactSha256, validSubmission, contents } = artifact;
    writeFileSync(join(subDir, artifactFile), contents, { flag: 'wx' });

    const submissionMeta = {
      submission_id: submissionId,
      task: item.task,
      role: item.role,
      artifact_type: artifactType,
      artifact_file: artifactFile,
      artifact_sha256: artifactSha256,
      valid_submission: validSubmission,
    };
    writeFileSync(join(subDir, 'submission.json'), `${JSON.stringify(submissionMeta, null, 2)}\n`, 'utf8');

    graderManifestSubmissions.push({
      submission_id: submissionId,
      task: item.task,
      role: item.role,
      artifact_type: artifactType,
      artifact_path: `submissions/${submissionId}/${artifactFile}`,
      artifact_sha256: artifactSha256,
      valid_submission: validSubmission,
    });

    sealedMapSubmissions.push({
      submission_id: submissionId,
      task: item.task,
      role: item.role,
      arm: item.arm,
      repeat: item.repeat,
      run_entry: item.runEntry,
      expected_check_ids: item.result.expectedCheckIds ?? null,
      model: item.result.model ?? null,
      result_file: `${item.taskEntry}/${item.runEntry}/result.json`,
      artifact_type: artifactType,
      valid_submission: validSubmission,
      artifact_sha256: artifactSha256,
      ...(artifactType === 'patch'
        ? { candidate_patch_sha256: artifactSha256 }
        : { review_submission_sha256: artifactSha256 }),
    });
  }

  const manifest = {
    schema_version: 'pathguided-modulator-blind-bundle/v1',
    suite_id: suiteId ?? null,
    bundle_sha256: bundleSha256 ?? null,
    submission_count: graderManifestSubmissions.length,
    submissions: graderManifestSubmissions,
  };
  const manifestPath = join(absBlindDir, 'manifest.json');
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  const blindMap = {
    schema_version: 'pathguided-modulator-blind-map/v1',
    suite_id: suiteId ?? null,
    bundle_sha256: bundleSha256 ?? null,
    out_dir: absOutDir,
    blind_dir: absBlindDir,
    created_at: new Date().toISOString(),
    submissions: sealedMapSubmissions,
  };
  writeFileSync(absMapPath, `${JSON.stringify(blindMap, null, 2)}\n`, { flag: 'wx', mode: 0o600 });

  return {
    blindDir: absBlindDir,
    manifestPath,
    mapPath: absMapPath,
    submissionCount: sealedMapSubmissions.length,
    manifest,
    blindMap,
  };
}

/**
 * Evaluate a single blind grade entry using the fail-closed formula from
 * `docs/evaluation/grader-and-holdout-contract.md` Section 5.2.
 */
export function evaluateFailClosedBlindGrade(gradeEntry, {
  workflowComplete,
  withinBudget,
  unrecoveredInfraError,
  mappedValidSubmission,
  expectedCheckIds,
} = {}) {
  if (!gradeEntry || typeof gradeEntry !== 'object') {
    return { graderPassed: false, pass: false, checkReport: null, reason: 'missing_grade' };
  }

  const validSubmission = mappedValidSubmission === true
    && (gradeEntry.validSubmission ?? gradeEntry.valid_submission) === true;
  const graderExitCode = gradeEntry.graderExitCode ?? gradeEntry.grader_exit_code;
  const report = gradeEntry.report ?? gradeEntry.check_report;
  const ids = Array.isArray(expectedCheckIds) ? expectedCheckIds : [];
  const remaining = new Set(ids);
  const normalizedReport = Array.isArray(report?.checks)
    && Number.isSafeInteger(report.total) && report.total > 0
    && report.total === report.checks.length
    && report.checks.every(c => typeof c?.ok === 'boolean' && typeof c.id === 'string' && c.id.trim())
    && report.passed === report.checks.filter(c => c.ok).length
    ? { passed: report.passed, total: report.total, checks: report.checks }
    : null;
  const graderPassed = validSubmission && graderExitCode === 0 && normalizedReport !== null
    && remaining.size === ids.length && report.total === remaining.size
    && report.passed === report.total
    && report.checks.every(c => c.ok === true && remaining.delete(c.id));

  const pass = Boolean(
    graderPassed
    && workflowComplete === true
    && withinBudget === true
    && unrecoveredInfraError === false,
  );
  return {
    graderPassed,
    pass,
    checkReport: normalizedReport,
    reason: pass
      ? 'passed'
      : !validSubmission
        ? 'invalid_submission'
        : !graderPassed
          ? 'grader_failed'
          : 'workflow_or_budget_failed',
  };
}

function normalizeGradesInput(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.grades)) return raw.grades;
    if (Array.isArray(raw.submissions)) return raw.submissions;
    const entries = [];
    for (const [id, val] of Object.entries(raw)) {
      if (val && typeof val === 'object') {
        entries.push({ submission_id: id, ...val });
      }
    }
    return entries;
  }
  throw new Error('grades.json must be an array, { grades: [...] }, { submissions: [...] }, or { [submission_id]: {...} }');
}

/**
 * Unblind sealed grader outputs (`grades.json`) using `blind-map.json` and update
 * run `result.json` files fail-closed under `<outDir>`.
 */
export function importBlindGrades(outDir, { gradesPath, mapPath }) {
  const absOutDir = resolve(outDir);
  if (!gradesPath) throw new Error('blind-import requires --grades <grades.json>');
  if (!mapPath) throw new Error('blind-import requires --map <blind-map.json>');

  const absGradesPath = resolve(gradesPath);
  const absMapPath = resolve(mapPath);
  if (!existsSync(absGradesPath)) throw new Error(`Grades file does not exist: ${absGradesPath}`);
  if (!existsSync(absMapPath)) throw new Error(`Blind map file does not exist: ${absMapPath}`);

  const blindMap = JSON.parse(readFileSync(absMapPath, 'utf8'));
  if (!Array.isArray(blindMap?.submissions) || blindMap.submissions.length === 0) {
    throw new Error(`Invalid blind-map.json: missing non-empty "submissions" array in ${absMapPath}`);
  }

  const mapById = new Map();
  for (const entry of blindMap.submissions) {
    if (!entry?.submission_id || typeof entry.submission_id !== 'string') {
      throw new Error('Invalid blind-map.json entry: missing submission_id');
    }
    if (mapById.has(entry.submission_id)) {
      throw new Error(`Duplicate submission_id ${entry.submission_id} in blind-map.json`);
    }
    mapById.set(entry.submission_id, entry);
  }

  const gradeEntries = normalizeGradesInput(JSON.parse(readFileSync(absGradesPath, 'utf8')));
  const gradesById = new Map();
  for (const g of gradeEntries) {
    const id = g?.submission_id ?? g?.submissionId;
    if (!id || typeof id !== 'string') {
      throw new Error('Invalid grade entry: missing submission_id');
    }
    if (!mapById.has(id)) {
      throw new Error(`Unknown submission_id ${JSON.stringify(id)} in grades.json (not present in blind-map.json)`);
    }
    if (gradesById.has(id)) {
      throw new Error(`Duplicate grade entry for submission_id ${JSON.stringify(id)}`);
    }
    const mapped = mapById.get(id);
    const digests = [g.artifact_sha256, g.candidate_patch_sha256, g.review_submission_sha256]
      .filter(value => value !== undefined);
    if ((mapped.valid_submission === true && !digests.length)
        || digests.some(value => value !== mapped.artifact_sha256)) {
      throw new Error('Digest mismatch or missing digest for ' + id);
    }
    gradesById.set(id, g);
  }

  const gradedAt = new Date().toISOString();
  const imported = [];
  let passedCount = 0;
  let failedCount = 0;
  let missingCount = 0;

  // Preflight the whole block so a stale map cannot partially overwrite a newer study.
  const seenResults = new Set();
  const prepared = blindMap.submissions.map(mapped => {
    const relResult = mapped.result_file;
    if (typeof relResult !== 'string' || !/^[^/\\]+\/[^/\\]+\/result\.json$/.test(relResult)
        || relResult.split('/').some(component => component === '.' || component === '..')) {
      throw new Error('Refused mapped result path ' + relResult);
    }
    const resultFile = resolve(absOutDir, relResult);
    const runDir = dirname(resultFile);
    requireRegularPath(dirname(runDir), true);
    requireRegularPath(runDir, true);
    requireRegularPath(resultFile);
    requireRegularPath(join(runDir, 'check-report.json'));
    requireRegularPath(join(runDir, 'check.log'));
    const real = realpathSync(resultFile);
    if (seenResults.has(real)) throw new Error('Duplicate mapped result ' + relResult);
    seenResults.add(real);
    const existing = JSON.parse(readFileSync(resultFile, 'utf8'));
    if (relResult !== `${mapped.task}/${mapped.run_entry}/result.json`
        || mapped.task !== existing.task || mapped.arm !== normalizeArmName(existing.arm)
        || mapped.repeat !== existing.repeat || mapped.role !== (existing.role ?? 'build')
        || mapped.model !== (existing.model ?? null)
        || JSON.stringify(mapped.expected_check_ids) !== JSON.stringify(existing.expectedCheckIds ?? null)) {
      throw new Error('Assignment mismatch for ' + mapped.submission_id);
    }
    const artifact = blindArtifact({ ...mapped, runDir, result: existing }, mapped.submission_id);
    if (mapped.artifact_sha256 !== artifact.artifactSha256 || mapped.valid_submission !== artifact.validSubmission
        || mapped.artifact_type !== artifact.artifactType) {
      throw new Error('Digest mismatch or invalid artifact for ' + mapped.submission_id);
    }
    return { mapped, resultFile, existing };
  });
  const summaryPath = join(absOutDir, 'blind-import-summary.json');
  requireRegularPath(summaryPath);
  for (const { mapped, resultFile, existing } of prepared) {
    const gradeEntry = gradesById.get(mapped.submission_id) ?? null;
    const isMissing = gradeEntry === null;
    if (isMissing) missingCount += 1;

    const workflowComplete = existing.exitReason === 'completed' && existing.workflowComplete !== false
      && !existing.cutoffStage && !existing.cutoffReason
      && (existing.piExitCode === undefined || existing.piExitCode === 0) && !existing.piSignal;
    const withinBudget = existing.timedOut === false && existing.withinBudget !== false
      && (!(existing.budgetMs > 0) || (Number.isFinite(existing.wallMs) && existing.wallMs <= existing.budgetMs));
    const unrecoveredInfraError = existing.unrecoveredInfraError ?? existing.infraError;

    const evaluation = evaluateFailClosedBlindGrade(gradeEntry, {
      workflowComplete,
      withinBudget,
      unrecoveredInfraError,
      mappedValidSubmission: mapped.valid_submission,
      expectedCheckIds: mapped.expected_check_ids,
    });

    if (evaluation.pass && normalizeContaminationAudit(existing.contaminationAudit)?.clean === false) {
      evaluation.pass = false;
      evaluation.reason = 'contamination_audit_failed';
    }
    if (evaluation.pass) passedCount += 1;
    else failedCount += 1;

    const updated = {
      ...existing,
      graderPassed: evaluation.graderPassed,
      pass: evaluation.pass,
      gradedBy: 'blind',
      blindGraded: true,
      blindGradeMissing: isMissing,
      blindSubmissionId: mapped.submission_id,
      blindGradedAt: gradedAt,
      checksPassed: evaluation.checkReport?.passed ?? 0,
      checksTotal: evaluation.checkReport?.total ?? 0,
      checks: evaluation.checkReport?.checks ?? [],
    };
    writeFileSync(resultFile, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');

    if (evaluation.checkReport) {
      writeFileSync(
        join(dirname(resultFile), 'check-report.json'),
        `${JSON.stringify(evaluation.checkReport, null, 2)}\n`,
        'utf8',
      );
    } else rmSync(join(dirname(resultFile), 'check-report.json'), { force: true });
    const checkLog = gradeEntry?.checkLog ?? gradeEntry?.check_log;
    writeFileSync(join(dirname(resultFile), 'check.log'), typeof checkLog === 'string' ? checkLog : '', 'utf8');

    imported.push({
      submission_id: mapped.submission_id,
      task: mapped.task,
      arm: mapped.arm,
      repeat: mapped.repeat,
      graderPassed: evaluation.graderPassed,
      pass: evaluation.pass,
      missing: isMissing,
      reason: evaluation.reason,
    });
  }

  const summary = {
    imported_at: gradedAt,
    out_dir: absOutDir,
    map_path: absMapPath,
    grades_path: absGradesPath,
    total_submissions: imported.length,
    passed: passedCount,
    failed: failedCount,
    missing: missingCount,
    submissions: imported,
  };
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  return { ...summary, summaryPath };
}

// ============================================================================
// Step 4 / Step 5 Statistical Analyzer (`analyze` subcommand)
// ============================================================================

function medianNumbers(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function collectRunRecordsByPath(outDir) {
  const runs = [];
  if (!existsSync(outDir)) return runs;
  for (const taskEntry of readdirSync(outDir).sort()) {
    const taskDir = join(outDir, taskEntry);
    if (!statSync(taskDir).isDirectory()) continue;
    for (const runEntry of readdirSync(taskDir).sort()) {
      const runDir = join(taskDir, runEntry);
      if (!statSync(runDir).isDirectory()) continue;
      const resultFile = join(runDir, 'result.json');
      if (!existsSync(resultFile)) continue;
      const raw = JSON.parse(readFileSync(resultFile, 'utf8'));
      const log = join(runDir, 'events.jsonl');
      const events = existsSync(log) ? metricsFromJsonl(readFileSync(log, 'utf8')) : null;
      const v2Records = readRunV2Records(runDir);
      const reconciled = reconcileRunMetrics(raw, events, v2Records);
      reconciled.arm = normalizeArmName(reconciled.arm ?? runEntry.replace(/-\d+$/, ''));
      const repeatMatch = /-(\d+)$/.exec(runEntry);
      reconciled.repeat = Number(reconciled.repeat ?? (repeatMatch ? repeatMatch[1] : 1));
      reconciled.task = String(reconciled.task ?? taskEntry);
      runs.push({ run: reconciled, v2Records, runDir });
    }
  }
  return runs;
}

function toPairedAnalyzerRuns(entries, { includeRuleSignatures = false } = {}) {
  return entries.map(({ run, v2Records }) => ({
    task_id: run.task,
    repeat: Number(run.repeat ?? 1),
    arm: run.arm,
    pass: run.pass,
    spend_usd: !run.costIncomplete && typeof run.costUsd === 'number' && Number.isFinite(run.costUsd) ? run.costUsd : null,
    wall_ms: typeof run.wallMs === 'number' && Number.isFinite(run.wallMs) ? run.wallMs : null,
    timed_out: Boolean(run.timedOut),
    infra_error: Boolean(run.infraError),
    unrecovered_infra_error: Boolean(run.infraError),
    workflow_complete: run.workflowComplete !== false && run.exitReason === 'completed',
    within_budget: run.withinBudget !== false && !run.timedOut,
    ...(includeRuleSignatures && typeof run.otherRulesSignature === 'string' && run.otherRulesSignature
      ? { other_rules_signature: run.otherRulesSignature }
      : {}),
    ...(includeRuleSignatures && Array.isArray(run.activeRuleIds)
      ? { active_rule_ids: run.activeRuleIds }
      : {}),
    ...(v2Records.length > 0 ? { records: v2Records } : {}),
  }));
}

function computeSurvivorshipDiagnostics(entries, lateTurnThreshold = 15) {
  const byArm = {};
  const arms = [...new Set(entries.map(e => e.run.arm))];
  for (const arm of arms) {
    const armRuns = entries.filter(e => e.run.arm === arm).map(e => e.run);
    const lateRuns = armRuns.filter(r => Number(r.turns ?? 0) > lateTurnThreshold);
    const earlyRuns = armRuns.filter(r => Number(r.turns ?? 0) <= lateTurnThreshold);
    const n = armRuns.length;
    byArm[arm] = {
      total_assigned_runs: n,
      runs_reaching_late: lateRuns.length,
      runs_finishing_early: earlyRuns.length,
      late_reach_rate: n > 0 ? Math.round((lateRuns.length / n) * 10000) / 10000 : 0,
      median_turns_all: medianNumbers(armRuns.map(r => Number(r.turns ?? 0))),
      median_turns_reaching_late: medianNumbers(lateRuns.map(r => Number(r.turns ?? 0))),
      median_turns_finishing_early: medianNumbers(earlyRuns.map(r => Number(r.turns ?? 0))),
    };
  }
  return {
    late_turn_threshold: lateTurnThreshold,
    caveat: `Comparisons conditioned on reaching late turns (turn > ${lateTurnThreshold}) are descriptive only due to post-treatment selection bias (interventions can cause easier or well-guided runs to finish earlier). All assigned runs remain in the primary intention-to-treat comparison.`,
    by_arm: byArm,
  };
}

function inferDefaultContrasts(armsPresent, explicitBaseline, explicitTreatment) {
  const set = new Set(armsPresent);
  if (explicitBaseline || explicitTreatment) {
    const baseline = explicitBaseline ? normalizeArmName(explicitBaseline) : null;
    const treatment = explicitTreatment ? normalizeArmName(explicitTreatment) : null;
    if (baseline && !set.has(baseline)) {
      throw new Error(`--baseline arm ${JSON.stringify(baseline)} not found in results (available: ${armsPresent.join(', ')})`);
    }
    if (treatment && !set.has(treatment)) {
      throw new Error(`--treatment arm ${JSON.stringify(treatment)} not found in results (available: ${armsPresent.join(', ')})`);
    }
    const resolvedBase = baseline ?? armsPresent.find(a => a !== treatment);
    const resolvedTreat = treatment ?? armsPresent.find(a => a !== resolvedBase);
    if (!resolvedBase || !resolvedTreat || resolvedBase === resolvedTreat) {
      throw new Error(`Need two distinct arms for paired analysis (available: ${armsPresent.join(', ')})`);
    }
    return {
      studyKind: 'custom',
      primary: { label: `${resolvedTreat} vs ${resolvedBase}`, armA: resolvedTreat, armB: resolvedBase },
      secondary: [],
    };
  }

  // Step 4 Single-Rule paired A/B
  if (set.has('rule-enabled') && (set.has('rule-disabled') || set.has('rule-silent'))) {
    const control = set.has('rule-disabled') ? 'rule-disabled' : 'rule-silent';
    return {
      studyKind: 'single-rule-ab',
      primary: { label: 'rule-enabled vs ' + control, armA: 'rule-enabled', armB: control },
      secondary: [],
    };
  }

  // Step 5 Timing Hypothesis (Claim 1)
  if (['t0-none', 't1-upfront', 't2-trigger', 't3-upfront-trigger', 't4-yoked-reminder'].some(a => set.has(a))) {
    const primary = set.has('t2-trigger') && set.has('t4-yoked-reminder')
      ? { label: 'Timing Primary: t2-trigger vs t4-yoked-reminder', armA: 't2-trigger', armB: 't4-yoked-reminder' }
      : set.has('t2-trigger') && set.has('t1-upfront')
        ? { label: 'Timing: t2-trigger vs t1-upfront', armA: 't2-trigger', armB: 't1-upfront' }
        : set.has('t2-trigger') && set.has('t0-none')
          ? { label: 'Timing: t2-trigger vs t0-none', armA: 't2-trigger', armB: 't0-none' }
          : null;
    const secondaryCandidates = [
      { label: 'Timing vs Upfront: t2-trigger vs t1-upfront', armA: 't2-trigger', armB: 't1-upfront' },
      { label: 'Timing vs Baseline: t2-trigger vs t0-none', armA: 't2-trigger', armB: 't0-none' },
      { label: 'Combined vs Upfront: t3-upfront-trigger vs t1-upfront', armA: 't3-upfront-trigger', armB: 't1-upfront' },
      { label: 'Upfront vs Baseline: t1-upfront vs t0-none', armA: 't1-upfront', armB: 't0-none' },
      { label: 'Live Facts vs Static Trigger: t2-live-facts vs t2-trigger', armA: 't2-live-facts', armB: 't2-trigger' },
    ];
    const secondary = secondaryCandidates.filter(c =>
      set.has(c.armA) && set.has(c.armB)
      && (!primary || c.armA !== primary.armA || c.armB !== primary.armB),
    );
    return { studyKind: 'timing-hypothesis', primary, secondary };
  }

  // Step 5 Product vs Frontier (Claim 2)
  if (['p0-stock', 'p1-rules-only', 'p2-default-pack', 'p3-frontier'].some(a => set.has(a))) {
    const primary = set.has('p2-default-pack') && set.has('p0-stock')
      ? { label: 'Gate 1 (Beats Stock): p2-default-pack vs p0-stock', armA: 'p2-default-pack', armB: 'p0-stock' }
      : set.has('p1-rules-only') && set.has('p0-stock')
        ? { label: 'Rules-Only vs Stock: p1-rules-only vs p0-stock', armA: 'p1-rules-only', armB: 'p0-stock' }
        : null;
    const secondary = [];
    if (set.has('p2-default-pack') && set.has('p3-frontier')) {
      secondary.push({
        label: 'Gate 2 & 3 (Frontier NI & Cost): p2-default-pack vs p3-frontier',
        armA: 'p2-default-pack',
        armB: 'p3-frontier',
        nonInferiorityMargin: 0.05,
        maxCppRatio: 0.70,
      });
    }
    if (set.has('p1-rules-only') && set.has('p0-stock') && (!primary || primary.armA !== 'p1-rules-only')) {
      secondary.push({ label: 'Ablation: p1-rules-only vs p0-stock', armA: 'p1-rules-only', armB: 'p0-stock' });
    }
    if (set.has('p2-default-pack') && set.has('p1-rules-only')) {
      secondary.push({ label: 'Review Lift: p2-default-pack vs p1-rules-only', armA: 'p2-default-pack', armB: 'p1-rules-only' });
    }
    return { studyKind: 'product-vs-frontier', primary, secondary };
  }

  // v1 or generic 2-arm fallback
  if (set.has('vanilla') && set.has('profiled')) {
    return {
      studyKind: 'v1-ab',
      primary: { label: 'profiled vs vanilla', armA: 'profiled', armB: 'vanilla' },
      secondary: [],
    };
  }
  if (armsPresent.length >= 2) {
    return {
      studyKind: 'custom',
      primary: { label: `${armsPresent[1]} vs ${armsPresent[0]}`, armA: armsPresent[1], armB: armsPresent[0] },
      secondary: [],
    };
  }
  return { studyKind: 'single-arm', primary: null, secondary: [] };
}

/**
 * Apply the protocol's rules-only criterion (Section 3): turn reviews on by default only when they
 * raise the pass rate and their cost per pass stays under a ceiling fixed before the study.
 */
function judgeDefaultReview(analysis, maxCppRatio) {
  const ratio = analysis.primary?.cost_comparison.cpp_ratio_ci95;
  const reasons = [];
  if (analysis.arm_a !== 'p2-default-pack') reasons.push('the comparison must be p2-default-pack against p1-rules-only');
  if (analysis.verdict_order <= 3) reasons.push(...analysis.verdict_reasons);
  if (!(analysis.primary?.pass_difference.ci95.low > 0)) reasons.push('the pass difference interval includes zero or a loss');
  if (maxCppRatio === null) reasons.push('no --max-cpp-ratio ceiling was given');
  else if (!ratio?.available) reasons.push('the cost-per-pass ratio interval is unavailable');
  else if (!(ratio.high <= maxCppRatio)) reasons.push(`the cost-per-pass ratio could be ${ratio.high.toFixed(3)}, above the ceiling of ${maxCppRatio}`);
  return { supports_default_on: !reasons.length, default_on_reasons: reasons };
}

/**
 * Analyze an `ab.mjs` output directory using Pi Modulator v2's `computeScorecard`
 * (`src/eval/scorecard.mjs`) and `analyzePairedRuns` (`@pathguided/agent-eval`),
 * reporting passes gained/lost, task-clustered bootstrap CIs, CPP including failed
 * attempts, survivorship caveats, and Protocol Section 4.6 verdicts.
 */
export function analyzeAbResults(outDir, {
  baseline = null,
  treatment = null,
  candidateRuleId = null,
  resamples = 10_000,
  seed = 20260401,
  minTasks = 10,
  maxCppRatio = null,
  nonInferiorityMargin = null,
  lateTurnThreshold = 15,
} = {}) {
  const absOutDir = resolve(outDir);
  const entries = collectRunRecordsByPath(absOutDir);
  if (entries.length === 0) {
    throw new Error(`No result.json files under ${absOutDir}`);
  }

  const studyArms = entries.filter(({ run }) => !isStockArm(run.arm));
  const candidatePacks = new Set(studyArms.map(({ run }) =>
    run.candidatePack ? JSON.stringify([run.candidatePack.packId, run.candidatePack.packDigest]) : null));
  if (candidatePacks.size > 1) {
    throw new Error('Mixed candidate packs or digests in A/B results. Use a fresh output directory for each candidate.');
  }

  const allV2Records = entries.flatMap(e => e.v2Records);
  const scorecard = computeScorecard(allV2Records);
  const armsPresent = [...new Set(entries.map(e => e.run.arm))];

  const scorecardByArm = {};
  for (const arm of armsPresent) {
    const armRecs = entries.filter(e => e.run.arm === arm).flatMap(e => e.v2Records);
    if (armRecs.length > 0) {
      scorecardByArm[arm] = computeScorecard(armRecs);
    }
  }

  // Single-rule comparisons must agree on the candidate across every control.
  let effectiveCandidateRule = candidateRuleId ?? null;
  const contrasts = inferDefaultContrasts(armsPresent, baseline, treatment);
  if (contrasts.primary?.armA === 'rule-enabled' && ['rule-silent', 'rule-disabled'].includes(contrasts.primary.armB)) {
    const control = contrasts.primary.armB;
    const key = control === 'rule-silent' ? 'silentRules' : 'disabledRules';
    const controls = entries.filter(e => e.run.arm === control).map(e => e.run[key]);
    effectiveCandidateRule ??= controls[0]?.[0];
    if (!effectiveCandidateRule || controls.some(ids => !Array.isArray(ids) || ids.length !== 1 || ids[0] !== effectiveCandidateRule)) {
      throw new Error('Expected the same single candidate for every control');
    }
  }
  const runsWithoutSignatures = toPairedAnalyzerRuns(entries, { includeRuleSignatures: false });
  const runsWithSignatures = toPairedAnalyzerRuns(entries, { includeRuleSignatures: true });

  const reviewActivity = summarizeReviewActivity(entries.map(e => e.run));
  let reviewEffect = null;
  const complete = entries.every(({ run }) => run.plannedRuns == null || run.plannedRuns === entries.length);
  const runComparison = (spec) => {
    if (!spec) return null;
    const isSingleRule = (spec.armA === 'rule-enabled' && ['rule-silent', 'rule-disabled'].includes(spec.armB));
    const activeCandidateRule = isSingleRule ? effectiveCandidateRule : candidateRuleId;
    // Explicitly selecting the review pair must preserve the protocol used for automatic comparisons.
    const contrast = reviewContrast(spec.armA, spec.armB, reviewActivity);
    const registered = contrast !== null || ['product-vs-frontier', 'timing-hypothesis'].includes(contrasts.studyKind);
    const compared = entries.filter(({ run }) => run.arm === spec.armA || run.arm === spec.armB);
    const blind = compared.every(({ run }) => run.blindGraded === true && run.gradedBy === 'blind');
    const stopReason = !complete ? 'Assignment count differs from the planned schedule'
      : registered && !blind ? 'Detached grading required'
      : registered && compared.some(({ run }) => run.upfrontMatchesRules === false) ? 'Upfront text differs from trigger rules'
      : compared.some(({ run }) => run.exitReason === 'activation_failed') ? 'Pi extension failed to activate'
      : null;
    const compConfig = {
      resamples,
      seed,
      minTasks: registered ? Math.max(10, minTasks) : minTasks,
      maxCppRatio: registered ? spec.maxCppRatio ?? null : maxCppRatio,
      nonInferiorityMargin: registered ? spec.nonInferiorityMargin ?? null : nonInferiorityMargin,
      ...(stopReason ? { scheduleComplete: false, stopReason } : {}),
    };
    const analysis = analyzePairedRuns({
      runs: activeCandidateRule ? runsWithSignatures : runsWithoutSignatures,
      armA: spec.armA,
      armB: spec.armB,
      candidateRuleId: activeCandidateRule,
      config: compConfig,
    });
    const contaminatedRuns = compared.filter(({ run }) => run.contaminationAudit?.clean === false);
    const issues = contaminatedRuns.map(({ run }) => {
      const audit = run.contaminationAudit;
      const reason = audit.problems?.join(', ') || audit.suspiciousCalls[0]?.reason || 'audit failed';
      return 'Contaminated run (' + run.task + ', arm=' + run.arm + ', repeat=' + run.repeat + ') — ' + reason;
    });
    const audited = compared.filter(({ run }) => run.contaminationAudit != null).length;
    if (audited > 0 && audited < compared.length) issues.push('Incomplete transcript audit coverage');
    const specs = new Map();
    const invalidSpecs = new Set();
    for (const { run } of compared) {
      const digest = run.specSha256 ?? null;
      if ((digest !== null && (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest))) ||
          (specs.has(run.task) && specs.get(run.task) !== digest)) {
        invalidSpecs.add(run.task);
      }
      specs.set(run.task, digest);
    }
    for (const task of invalidSpecs) issues.push('Invalid or mismatched task spec digest for ' + task);
    analysis.integrity.contaminated_runs = contaminatedRuns.length;
    if (issues.length) {
      analysis.integrity.ok = false;
      analysis.integrity.issues.push(...issues);
      analysis.verdict = PAIRED_VERDICTS.NOT_ENOUGH_RUNS;
      analysis.verdict_order = 1;
      analysis.verdict_reasons = issues;
    }
    if (contrast) {
      if (contrast.status !== 'available') {
        analysis.verdict = PAIRED_VERDICTS.NOT_ENOUGH_RUNS;
        analysis.verdict_order = 1;
        analysis.verdict_reasons = [contrast.reason, ...issues];
      }
      reviewEffect = { ...contrast, ...judgeDefaultReview(analysis, maxCppRatio) };
    }
    return {
      label: contrast && contrast.status !== 'available'
        ? `Review effect not measured: ${spec.armA} vs ${spec.armB}` : spec.label,
      ...analysis,
    };
  };

  const primaryComparison = runComparison(contrasts.primary);
  const secondaryComparisons = contrasts.secondary.map(runComparison).filter(Boolean);
  const survivorship = computeSurvivorshipDiagnostics(entries, lateTurnThreshold);
  const armSummary = computeArmSummary(entries.map(e => e.run));
  const contaminatedEntries = entries.filter(({ run }) => run.contaminationAudit?.clean === false);
  const auditedRuns = entries.filter(({ run }) => run.contaminationAudit != null).length;
  const contamination = {
    clean: auditedRuns === 0 ? null : auditedRuns === entries.length && contaminatedEntries.length === 0,
    audited_runs: auditedRuns,
    unaudited_runs: entries.length - auditedRuns,
    contaminated_runs: contaminatedEntries.length,
    runs: contaminatedEntries.map(({ run }) => ({
      task: run.task,
      arm: run.arm,
      repeat: run.repeat,
      checked_calls: run.contaminationAudit?.checkedCalls ?? 0,
      suspicious_calls: run.contaminationAudit?.suspiciousCalls ?? [],
      problems: run.contaminationAudit?.problems ?? [],
    })),
  };

  let frontierGates = null;
  if (contrasts.studyKind === 'product-vs-frontier') {
    const hasFrontier = armsPresent.includes('p3-frontier');
    const stockComp = primaryComparison?.arm_a === 'p2-default-pack' && primaryComparison?.arm_b === 'p0-stock'
      ? primaryComparison
      : null;
    const frontierComp = secondaryComparisons.find(
      c => c.arm_a === 'p2-default-pack' && c.arm_b === 'p3-frontier',
    ) ?? null;

    if (!hasFrontier) {
      frontierGates = {
        frontier_reference_present: false,
        claim_limit: 'No p3-frontier arm present; limit claims to improvement over stock (no frontier quality or cost claim permitted).',
        gate1_beats_stock: stockComp ? { verdict: stockComp.verdict, verdict_order: stockComp.verdict_order } : null,
      };
    } else if (stockComp && frontierComp) {
      const ablations = secondaryComparisons.filter(c => [c.arm_a, c.arm_b].includes('p1-rules-only'));
      const productRuns = entries.map(e => e.run).filter(run => PRODUCT_FRONTIER_ARMS.includes(run.arm));
      const configurations = new Set(productRuns.map(run =>
        JSON.stringify([run.tools, run.budgetMs, run.thinking])));
      const models = new Set(productRuns.filter(r => r.arm !== 'p3-frontier').map(r => r.model));
      const issues = [];
      if (ablations.length !== 2 || ablations.some(c => !c.integrity.ok || c.verdict_order === 3)) {
        issues.push('Missing or incomplete rules-only ablation');
      }
      if (!productRuns.every(run => run.blindGraded === true && run.gradedBy === 'blind')) {
        issues.push('Detached grading required for every assignment');
      }
      const frontiers = new Set(productRuns.filter(r => r.arm === 'p3-frontier').map(r => r.model));
      const packs = new Set(productRuns.filter(r => !isStockArm(r.arm)).map(r =>
        JSON.stringify([r.stacks, r.disabledRules, r.silentRules])));
      if (configurations.size !== 1 || packs.size !== 1 || models.size !== 1 || frontiers.size !== 1 || productRuns.some(run =>
        !run.model || (run.arm === 'p3-frontier' && models.has(run.model))
        || (run.arm === 'p2-default-pack' && run.noReview !== false)
        || (run.arm === 'p1-rules-only' && run.noReview !== true))) {
        issues.push('Inconsistent product models, tools, budgets or review settings');
      }
      const unreviewed = reviewNeverPossible(reviewActivity);
      if (unreviewed) issues.push(unreviewed);
      if (!stockComp.integrity.ok || !frontierComp.integrity.ok) issues.push('Invalid paired data');
      if (productRuns.some(run => run.contaminationAudit?.clean === false)) {
        issues.push('Contamination audit failed on one or more runs');
      }
      const g1 = stockComp.verdict === PAIRED_VERDICTS.BENEFIT;
      const niLow = frontierComp.primary?.pass_difference?.ci95?.low ?? null;
      const g2 = niLow != null && niLow >= -0.05;
      const ratioCi = frontierComp.primary?.cost_comparison?.cpp_ratio_ci95 ?? null;
      const g3 = Boolean(ratioCi?.available && ratioCi.high <= 0.70);
      const passed = !issues.length && g1 && g2 && g3 && frontierComp.verdict === PAIRED_VERDICTS.BENEFIT;
      frontierGates = {
        frontier_reference_present: true,
        issues,
        gate1_beats_stock: g1,
        gate2_within_frontier_margin: g2,
        gate3_lower_cpp: g3,
        all_gates_passed: passed,
        verdict: passed
          ? PAIRED_VERDICTS.BENEFIT
          : !issues.length && (stockComp.verdict === PAIRED_VERDICTS.HARM || frontierComp.verdict === PAIRED_VERDICTS.HARM)
            ? PAIRED_VERDICTS.HARM
            : PAIRED_VERDICTS.NOT_ENOUGH_RUNS,
      };
    }
  }

  let yokedDiagnostics = null;
  if (armsPresent.includes('t4-yoked-reminder')) {
    const t4Runs = entries.filter(e => e.run.arm === 't4-yoked-reminder').map(e => e.run);
    const outcomes = t4Runs.flatMap(r => r.yokedSchedule?.outcomes ?? []);
    yokedDiagnostics = {
      runs: t4Runs.length,
      delivered: outcomes.filter(o => o.status === 'delivered').length,
      failed: outcomes.filter(o => o.status === 'failed').length,
      undelivered: outcomes.filter(o => o.status === 'undelivered').length,
      delivered_bytes: outcomes.reduce((n, o) => n + o.bytes, 0),
      outcomes,
      empty_queues: t4Runs.filter(r => r.yokedSchedule?.emptyQueue === true).length,
      total_scheduled_messages: t4Runs.reduce((acc, r) => acc + Number(r.yokedSchedule?.totalScheduled ?? 0), 0),
      total_scheduled_bytes: t4Runs.reduce((acc, r) => acc + Number(r.yokedSchedule?.totalScheduledBytes ?? 0), 0),
      order_limitation: 't2-trigger precedes t4-yoked-reminder within each paired block so T4 can yoke against realized T2 messages; disclose order and exposure limitations per Protocol Section 2.',
    };
  }

  return {
    generated_at: new Date().toISOString(),
    out_dir: absOutDir,
    study_kind: contrasts.studyKind,
    total_runs: entries.length,
    arms_present: armsPresent,
    arm_summary: armSummary,
    contamination,
    primary_comparison: primaryComparison,
    secondary_comparisons: secondaryComparisons,
    review_activity: reviewActivity,
    review_verdicts: summarizeReviewVerdicts(entries.map(e => e.run)),
    review_effect: reviewEffect,
    frontier_gates: frontierGates,
    survivorship,
    yoked_diagnostics: yokedDiagnostics,
    scorecard,
    scorecard_by_arm: scorecardByArm,
  };
}

/**
 * Render `analyzeAbResults` output as Markdown, plain text, or JSON.
 */
export function renderAbAnalysisReport(analysis, { format = 'markdown' } = {}) {
  if (format === 'json') {
    return `${JSON.stringify(analysis, null, 2)}\n`;
  }

  const lines = [];
  if (analysis.primary_comparison) {
    lines.push(renderPairedAnalysisMarkdown(analysis.primary_comparison).trimEnd());
    lines.push('');
  } else {
    lines.push(`# A/B Analysis (${analysis.study_kind})`);
    lines.push('');
    lines.push(`Total runs: ${analysis.total_runs} across arm(s): ${analysis.arms_present.join(', ')}`);
    lines.push('');
  }

  if (analysis.contamination && !analysis.contamination.clean) {
    lines.push('## Contamination Audit Issues');
    lines.push('');
    if (analysis.contamination.unaudited_runs) {
      lines.push(analysis.contamination.unaudited_runs + ' run(s) are unaudited.');
    }
    if (analysis.contamination.audited_runs) {
      lines.push(`${analysis.contamination.contaminated_runs} of ${analysis.contamination.audited_runs} audited run(s) failed.`);
    }
    for (const run of analysis.contamination.runs) {
      const issues = run.problems?.length ? ' — ' + run.problems.join(', ') : '';
      const first = run.suspicious_calls?.[0];
      const detail = first ? ` — ${first.tool}: ${first.reason}` : '';
      lines.push(`- \`${run.task}/${run.arm}-${run.repeat}\`: ${run.suspicious_calls?.length ?? 0} suspicious call(s)${detail}${issues}`);
    }
    lines.push('');
  }

  if (analysis.secondary_comparisons?.length > 0) {
    lines.push('## Secondary Contrasts');
    lines.push('');
    for (const comp of analysis.secondary_comparisons) {
      const pd = comp.primary?.pass_difference;
      const ci = pd?.ci95;
      const diffStr = pd
        ? `${pd.point_estimate >= 0 ? '+' : ''}${(pd.point_estimate * 100).toFixed(1)} pp (95% CI [${(ci.low * 100).toFixed(1)}, ${(ci.high * 100).toFixed(1)}] pp)`
        : 'n/a';
      lines.push(`- **${comp.label}**: verdict=\`${comp.verdict}\` (Section 4.6 rule #${comp.verdict_order}) · Δpass=${diffStr}`);
    }
    lines.push('');
    for (const comp of analysis.secondary_comparisons.filter(c => c.primary)) {
      lines.push(`### ${comp.label}`, '', ...renderPairedOutcomeLines(comp), '');
    }
  }

  const table = rows => {
    const row = cells => `| ${cells.join(' | ')} |`;
    return [row(Object.keys(rows[0])), row(Object.keys(rows[0]).map(() => '---')), ...rows.map(r => row(Object.values(r))), ''];
  };
  if (analysis.review_verdicts) {
    lines.push('## Verdicts of Review Tasks', '', ...table(reviewVerdictRows(analysis.review_verdicts)));
  }
  if (analysis.review_activity) {
    lines.push('## Reviews Inside the Build', '', ...table(reviewActivityRows(analysis.review_activity)));
    lines.push(...reviewReasonLines(analysis.review_activity).map(line => '- ' + line), '');
  }

  if (analysis.review_effect) {
    const effect = analysis.review_effect;
    if (effect.status !== 'available') lines.push(`**Review effect not measured.** ${effect.reason}`, '');
    else {
      lines.push(effect.supports_default_on
        ? 'These results support turning reviews on by default.'
        : `These results do not support turning reviews on by default: ${effect.default_on_reasons.join('; ')}.`, '');
    }
  }

  if (analysis.frontier_gates) {
    lines.push('## Product vs. Frontier Gates');
    lines.push('');
    if (!analysis.frontier_gates.frontier_reference_present) {
      lines.push(`> ${analysis.frontier_gates.claim_limit}`);
    } else {
      for (const issue of analysis.frontier_gates.issues) lines.push('- ' + issue);
      lines.push(`- Gate 1 (Beats stock): ${analysis.frontier_gates.gate1_beats_stock ? 'PASS' : 'FAIL'}`);
      lines.push(`- Gate 2 (Within 5 pp frontier margin): ${analysis.frontier_gates.gate2_within_frontier_margin ? 'PASS' : 'FAIL'}`);
      lines.push(`- Gate 3 (CPP ratio <= 0.70): ${analysis.frontier_gates.gate3_lower_cpp ? 'PASS' : 'FAIL'}`);
      lines.push(`- Overall frontier verdict: \`${analysis.frontier_gates.verdict}\``);
    }
    lines.push('');
  }

  lines.push('## Survivorship & Late-Turn Reach');
  lines.push('');
  lines.push(`> ${analysis.survivorship.caveat}`);
  lines.push('');
  lines.push(`| Arm | Reached Turn > ${analysis.survivorship.late_turn_threshold} | Rate | Median Turns (All) | Median Turns (Late) | Median Turns (Early) |`);
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const [arm, s] of Object.entries(analysis.survivorship.by_arm)) {
    lines.push(
      `| ${arm} | ${s.runs_reaching_late}/${s.total_assigned_runs} | ${(s.late_reach_rate * 100).toFixed(1)}% | ${s.median_turns_all ?? 'n/a'} | ${s.median_turns_reaching_late ?? 'n/a'} | ${s.median_turns_finishing_early ?? 'n/a'} |`,
    );
  }
  lines.push('');

  if (analysis.yoked_diagnostics) {
    lines.push('## Yoked Reminder Diagnostics');
    lines.push('');
    lines.push(
      `Scheduled messages: ${analysis.yoked_diagnostics.total_scheduled_messages} (${analysis.yoked_diagnostics.total_scheduled_bytes} B) across ${analysis.yoked_diagnostics.runs} T4 run(s) (${analysis.yoked_diagnostics.empty_queues} empty queue(s)).`,
    );
    const { delivered, failed, undelivered, delivered_bytes } = analysis.yoked_diagnostics;
    lines.push(`Delivered ${delivered} (${delivered_bytes} B), failed ${failed}, undelivered ${undelivered}.`);
    lines.push(`> ${analysis.yoked_diagnostics.order_limitation}`);
    lines.push('');
  }

  if (analysis.scorecard?.overall?.opportunities > 0) {
    lines.push(
      format === 'text'
        ? renderScorecardText(analysis.scorecard).trimEnd()
        : renderScorecardMarkdown(analysis.scorecard).trimEnd(),
    );
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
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
    // Covers the whole run, including checks and Git commands between Pi launches.
    if (!hangupStopsRun) process.on('SIGHUP', () => {});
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
  } else if (command === 'blind-export') {
    const abDir = resolve(dir ?? 'modulator-ab');
    if (!values.out) fail('blind-export requires --out <blind-dir>');
    try {
      const res = exportBlindBundle(abDir, resolve(values.out), {
        mapPath: values.map ? resolve(values.map) : null,
        seed: values.seed ?? null,
        suiteId: values['suite-id'] ?? null,
        bundleSha256: values['bundle-sha256'] ?? null,
      });
      console.log(`Exported ${res.submissionCount} blind submissions to ${res.blindDir}`);
      console.log(`Sealed blind map written outside bundle at ${res.mapPath}`);
    } catch (err) {
      fail(err.message);
    }
  } else if (command === 'blind-import') {
    const abDir = resolve(dir ?? 'modulator-ab');
    try {
      const res = importBlindGrades(abDir, {
        gradesPath: values.grades ? resolve(values.grades) : null,
        mapPath: values.map ? resolve(values.map) : null,
      });
      console.log(
        `Imported ${res.total_submissions} blind grades into ${abDir}: ${res.passed} passed, ${res.failed} failed` +
        (res.missing ? ` (${res.missing} missing)` : ''),
      );
    } catch (err) {
      fail(err.message);
    }
  } else if (command === 'analyze') {
    const abDir = resolve(dir ?? 'modulator-ab');
    const format = String(values.format ?? 'markdown').trim().toLowerCase();
    if (!['markdown', 'text', 'json'].includes(format)) {
      fail(`Invalid --format ${JSON.stringify(values.format)}; expected markdown, text, or json`);
    }
    try {
      const analysis = analyzeAbResults(abDir, {
        baseline: values.baseline ?? null,
        treatment: values.treatment ?? null,
        candidateRuleId: values['candidate-rule'] ?? null,
        ...(values.resamples ? { resamples: Number(values.resamples) } : {}),
        ...(values.seed ? { seed: parseYokedSeedOption(values.seed) } : {}),
        ...(values['min-tasks'] ? { minTasks: Number(values['min-tasks']) } : {}),
        ...(values['max-cpp-ratio'] ? { maxCppRatio: Number(values['max-cpp-ratio']) } : {}),
        ...(values['non-inferiority-margin'] ? { nonInferiorityMargin: Number(values['non-inferiority-margin']) } : {}),
        ...(values['late-turn-threshold'] ? { lateTurnThreshold: Number(values['late-turn-threshold']) } : {}),
      });
      const rendered = renderAbAnalysisReport(analysis, { format });
      if (values.out) {
        const outPath = resolve(values.out);
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, rendered, 'utf8');
        console.log(`Wrote analysis report (${format}) to ${outPath}`);
      } else {
        process.stdout.write(rendered);
      }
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
