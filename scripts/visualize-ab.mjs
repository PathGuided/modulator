#!/usr/bin/env node
// Self-contained single-file HTML report generator for @pathguided/modulator A/B runs.
//
//   node scripts/visualize-ab.mjs <out-dir> [--out <report.html>]
//
// Zero external dependencies, zero external CSS/JS/CDN links (opens cleanly via file://).

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  computeCacheHitShare,
  INJECTED_BYTES_DEFINITION,
  latestV2Records,
  metricsFromJsonl,
  normalizePhases,
  parseV2RecordsJsonl,
  reconcileRunMetrics,
  sumCounterMap,
  splitActedAndArtifacts,
  textBlocks,
} from '../src/run-metrics.mjs';

const ARM_ORDER = [
  'vanilla',
  'shadow',
  'profiled',
  't0-none',
  't1-upfront',
  't2-trigger',
  't3-upfront-trigger',
  't4-yoked-reminder',
  't2-live-facts',
  'p0-stock',
  'p1-rules-only',
  'p2-default-pack',
  'p3-frontier',
  'rule-disabled',
  'rule-silent',
  'rule-enabled',
];
const MAX_PATCH_CHARS = 1_500_000;
const MAX_LOG_CHARS = 500_000;
const MAX_PREVIEW_CHARS = 320;
const LATE_TURN_THRESHOLD = 15;

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeJsonForScript(data) {
  return JSON.stringify(data)
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function normalizeArm(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'modulated') return 'profiled';
  if (s === 't3-upfront-plus-trigger') return 't3-upfront-trigger';
  if (s === 'p2-default-product') return 'p2-default-pack';
  if (s === 'p3-frontier-ref') return 'p3-frontier';
  return s;
}

function classifyStudyKind(arms) {
  const set = new Set(arms.map(normalizeArm));
  const hasTiming = ['t0-none', 't1-upfront', 't2-trigger', 't3-upfront-trigger', 't4-yoked-reminder', 't2-live-facts'].some(a => set.has(a));
  const hasProduct = ['p0-stock', 'p1-rules-only', 'p2-default-pack', 'p3-frontier'].some(a => set.has(a));
  const hasSingleRule = ['rule-enabled', 'rule-disabled', 'rule-silent'].some(a => set.has(a));
  if (hasTiming && !hasProduct && !hasSingleRule) return 'timing-hypothesis';
  if (hasProduct && !hasTiming && !hasSingleRule) return 'product-vs-frontier';
  if (hasSingleRule && !hasTiming && !hasProduct) return 'single-rule-ab';
  if (hasTiming || hasProduct || hasSingleRule) return 'v2-mixed';
  return 'v1-ab';
}

function pickScoreboardContrast(armSummaries) {
  const find = name => armSummaries.find(a => a.arm === name && a.runs > 0) ?? null;
  const pairs = [
    ['vanilla', 'profiled', 'Profiled − Vanilla'],
    ['p0-stock', 'p2-default-pack', 'P2-Default-Pack − P0-Stock'],
    ['p0-stock', 'p1-rules-only', 'P1-Rules-Only − P0-Stock'],
    ['t4-yoked-reminder', 't2-trigger', 'T2-Trigger − T4-Yoked'],
    ['t0-none', 't2-trigger', 'T2-Trigger − T0-None'],
    ['t1-upfront', 't2-trigger', 'T2-Trigger − T1-Upfront'],
    ['rule-disabled', 'rule-enabled', 'Rule-Enabled − Rule-Disabled'],
    ['rule-silent', 'rule-enabled', 'Rule-Enabled − Rule-Silent'],
  ];
  for (const [baseName, treatName, label] of pairs) {
    const base = find(baseName);
    const treat = find(treatName);
    if (base && treat) return { baseline: base, treatment: treat, label };
  }
  return null;
}

// Below the run's state folder. Runs that were saved before have `v2-records` instead.
export const V2_RECORD_DIRS = Object.freeze(['v2-state/records', 'v2-records']);

/**
 * Load all v2 InterventionRecord objects persisted inside a run directory
 * (`<runDir>/v2-state/records/*.jsonl` and/or `<runDir>/records.jsonl`).
 */
export function readRunV2Records(runDir) {
  const all = [];
  for (const records of V2_RECORD_DIRS) {
    const recordsDir = join(runDir, records);
    if (!existsSync(recordsDir)) continue;
    try {
      for (const file of readdirSync(recordsDir).filter(f => f.endsWith('.jsonl')).sort()) {
        const full = join(recordsDir, file);
        if (statSync(full).isFile()) {
          all.push(...parseV2RecordsJsonl(readFileSync(full, 'utf8')));
        }
      }
    } catch {
      // Ignore unreadable records directory
    }
  }
  const singleFile = join(runDir, 'records.jsonl');
  if (existsSync(singleFile)) {
    try {
      if (statSync(singleFile).isFile()) {
        all.push(...parseV2RecordsJsonl(readFileSync(singleFile, 'utf8')));
      }
    } catch {
      // Ignore unreadable records file
    }
  }
  return latestV2Records(all);
}

function armRank(arm) {
  const idx = ARM_ORDER.indexOf(normalizeArm(arm));
  return idx === -1 ? 99 : idx;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function truncateText(str, maxChars) {
  const s = String(str ?? '');
  if (s.length <= maxChars) return s;
  return `${s.slice(0, maxChars)}\n... [truncated ${s.length - maxChars} chars]`;
}

function summarizeToolArgs(name, args) {
  if (!args || typeof args !== 'object') return '';
  if (name === 'bash' && typeof args.command === 'string') {
    return truncateText(args.command.replace(/\s+/g, ' ').trim(), MAX_PREVIEW_CHARS);
  }
  if ((name === 'read' || name === 'edit' || name === 'write') && typeof args.path === 'string') {
    const extra = args.offset != null || args.limit != null
      ? ` (offset=${args.offset ?? 0}, limit=${args.limit ?? ''})`
      : '';
    return `${args.path}${extra}`;
  }
  if (name === 'modulator_artifact' && typeof args.kind === 'string') {
    return `kind=${args.kind}`;
  }
  if (name === 'modulator_complete_review' && typeof args.verdict === 'string') {
    const count = Array.isArray(args.findings) ? args.findings.length : 0;
    return `verdict=${args.verdict}, findings=${count}`;
  }
  if (name === 'modulator_complete_build' && typeof args.summary === 'string') {
    return truncateText(args.summary.replace(/\s+/g, ' ').trim(), 160);
  }
  try {
    return truncateText(JSON.stringify(args), 200);
  } catch {
    return '';
  }
}

/**
 * Parse `events.jsonl` into a structured turn-by-turn timeline with tool calls
 * and exact modulator interventions (ruleId, action, injected bytes, text),
 * reconciling start vs mid-session bytes and separating artifact records from
 * intervention actions.
 */
export function extractTurnTimeline(jsonl) {
  return parseTimeline(jsonl).timeline;
}

function parseTimeline(jsonl) {
  const turns = [];
  const newTurn = index => ({
    turn: index,
    toolCalls: [],
    interventions: [],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 },
    stopReason: null,
    singleCall: false,
    injectedBytes: 0,
  });

  let current = newTurn(1);
  let hasActivity = false;

  const pushIntervention = entry => {
    current.interventions.push(entry);
    current.injectedBytes += entry.bytes;
    hasActivity = true;
  };

  const flushTurn = () => {
    if (current.toolCalls.length === 1) current.singleCall = true;
    turns.push(current);
    current = newTurn(turns.length + 1);
    hasActivity = false;
  };

  function onEvent(event) {
    if (event.type === 'turn_end') {
      flushTurn();
      return;
    }
    if (event.type !== 'message_end') return;
    const msg = event.message ?? {};
    if (msg.role === 'assistant') {
      hasActivity = true;
      const content = Array.isArray(msg.content) ? msg.content : [];
      for (const block of content) {
        if (block?.type === 'toolCall') {
          current.toolCalls.push({
            id: block.id ?? null,
            name: String(block.name ?? 'tool'),
            argsPreview: summarizeToolArgs(block.name, block.arguments),
            isError: false,
            resultPreview: '',
          });
        }
      }
      if (msg.stopReason) current.stopReason = String(msg.stopReason);
      const u = msg.usage ?? {};
      current.usage.input += Number(u.input ?? 0);
      current.usage.output += Number(u.output ?? 0);
      current.usage.cacheRead += Number(u.cacheRead ?? 0);
      current.usage.cacheWrite += Number(u.cacheWrite ?? 0);
      current.usage.costUsd += Number(u.cost?.total ?? 0);
      return;
    }

    if (msg.role === 'toolResult') {
      hasActivity = true;
      const firstText = textBlocks(msg.content)[0] ?? '';
      const toolName = String(msg.toolName ?? 'tool');
      const isError = Boolean(msg.isError);

      // Attach result metadata to matching tool call in current turn
      let matched = null;
      if (msg.toolCallId) {
        matched = current.toolCalls.find(tc => tc.id === msg.toolCallId) ?? null;
      }
      if (!matched) {
        for (let i = current.toolCalls.length - 1; i >= 0; i -= 1) {
          if (current.toolCalls[i].name === toolName && !current.toolCalls[i].resultPreview) {
            matched = current.toolCalls[i];
            break;
          }
        }
      }
      if (matched) {
        matched.isError = isError;
        matched.resultPreview = truncateText(firstText.replace(/\s+/g, ' ').trim(), MAX_PREVIEW_CHARS);
      } else {
        current.toolCalls.push({
          id: msg.toolCallId ?? null,
          name: toolName,
          argsPreview: '',
          isError,
          resultPreview: truncateText(firstText.replace(/\s+/g, ' ').trim(), MAX_PREVIEW_CHARS),
        });
      }
    }
  }

  const metrics = metricsFromJsonl(jsonl, { onEvent, onIntervention: pushIntervention });
  if (hasActivity) flushTurn();
  return {
    metrics,
    timeline: {
      turns,
      totalInjectedBytes: metrics.injectedBytes,
      startInjectedBytes: metrics.startInjectedBytes,
      midSessionInjectedBytes: metrics.midSessionInjectedBytes,
      totalInjectedMessages: metrics.injectedMessages,
      startMessages: metrics.startMessages,
      midSessionMessages: metrics.midSessionMessages,
      totalInterventions: metrics.interventionCount,
      totalArtifactRecords: metrics.artifactRecordCount,
      totalShadowInterventions: sumCounterMap(metrics.wouldHaveFired),
    },
  };
}

function readOptionalText(filePath, maxChars) {
  if (!existsSync(filePath)) return '';
  try {
    return truncateText(readFileSync(filePath, 'utf8'), maxChars);
  } catch {
    return '';
  }
}

function readOptionalJson(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function normalizeChecks(result, checkReport) {
  const sourceChecks = Array.isArray(result.checks)
    ? result.checks
    : Array.isArray(checkReport?.checks)
      ? checkReport.checks
      : [];
  const checks = sourceChecks
    .filter(c => c && typeof c === 'object')
    .map((c, i) => ({
      id: String(c.id ?? `check-${i + 1}`),
      req: String(c.req ?? c.requirement ?? 'GENERAL'),
      ok: Boolean(c.ok ?? c.pass),
      detail: String(c.detail ?? c.message ?? ''),
    }));
  const checksTotal = Number.isFinite(Number(result.checksTotal))
    ? Number(result.checksTotal)
    : Number.isFinite(Number(checkReport?.total))
      ? Number(checkReport.total)
      : checks.length;
  const checksPassed = Number.isFinite(Number(result.checksPassed))
    ? Number(result.checksPassed)
    : Number.isFinite(Number(checkReport?.passed))
      ? Number(checkReport.passed)
      : checks.filter(c => c.ok).length;
  return { checks, checksPassed, checksTotal };
}

/**
 * Compute per-arm KPI summary stats from loaded runs.
 */
export function computeArmSummary(runs) {
  const arms = [...new Set(runs.map(r => r.arm))].sort((a, b) => armRank(a) - armRank(b));
  return arms.map(arm => {
    const attempts = runs.filter(r => r.arm === arm);
    const study = attempts.some(r => r.engine === 'v2') || /^(?:[pt][0-9]|rule)-/.test(arm);
    const rs = study ? attempts : attempts.filter(r => !r.infraError || r.timedOut);
    const costIncomplete = study && attempts.some(r => r.costIncomplete || !Number.isFinite(r.costUsd) || r.costUsd < 0);
    const passedCount = rs.filter(r => r.pass === true && !r.timedOut && !r.infraError && r.contaminationAudit?.clean !== false).length;
    const timedOutCount = rs.filter(r => Boolean(r.timedOut)).length;
    const infraErrorCount = attempts.filter(r => r.infraError && !r.timedOut).length;
    const totalTurns = rs.reduce((acc, r) => acc + (r.turns ?? 0), 0);
    const totalSingle = rs.reduce((acc, r) => acc + (r.singleCallTurns ?? 0), 0);
    // All attempts incur cost, including transport errors excluded from scoring.
    const totalWallMs = attempts.reduce((acc, r) => acc + Number(r.wallMs ?? 0), 0);
    const totalCostUsd = Number(attempts.reduce((acc, r) => acc + Number(r.costUsd ?? 0), 0).toFixed(6));
    const totalInputTokens = attempts.reduce((acc, r) => acc + Number(r.inputTokens ?? 0), 0);
    const totalOutputTokens = attempts.reduce((acc, r) => acc + Number(r.outputTokens ?? 0), 0);
    const totalCacheReadTokens = attempts.reduce((acc, r) => acc + Number(r.cacheReadTokens ?? 0), 0);
    const totalCacheWriteTokens = attempts.reduce((acc, r) => acc + Number(r.cacheWriteTokens ?? 0), 0);
    const cacheHitShare = computeCacheHitShare({
      inputTokens: totalInputTokens,
      cacheReadTokens: totalCacheReadTokens,
      cacheWriteTokens: totalCacheWriteTokens,
    });

    const withChecks = rs.filter(r => (r.checksTotal ?? 0) > 0);
    const sumChecksPassed = withChecks.reduce((acc, r) => acc + (r.checksPassed ?? 0), 0);
    const sumChecksTotal = withChecks.reduce((acc, r) => acc + (r.checksTotal ?? 0), 0);
    const avgChecksPassed = withChecks.length ? sumChecksPassed / withChecks.length : null;
    const avgChecksTotal = withChecks.length ? sumChecksTotal / withChecks.length : null;
    const acted = {};
    const artifactRecords = {};
    const wouldHaveFired = {};
    let totalActedCount = 0;
    let totalArtifactRecordCount = 0;
    let totalShadowCount = 0;
    let totalInjectedBytes = 0;
    let totalStartInjectedBytes = 0;
    let totalMidSessionInjectedBytes = 0;

    const stageWallBuckets = { build: [], review: [], repair: [] };
    let v2Opportunities = 0;
    let v2Selected = 0;
    let v2Suppressed = 0;
    let v2Delivered = 0;
    let v2Proposed = 0;
    let v2Failed = 0;
    let hasV2Metrics = false;
    let runsReachingLate = 0;

    for (const r of rs) {
      if ((Number(r.turns ?? 0)) > LATE_TURN_THRESHOLD) {
        runsReachingLate += 1;
      }
      if (r.v2Summary && typeof r.v2Summary === 'object') {
        hasV2Metrics = true;
        v2Opportunities += Number(r.v2Summary.opportunities ?? 0);
        v2Selected += Number(r.v2Summary.selected ?? 0);
        v2Suppressed += Number(r.v2Summary.suppressed ?? 0);
        v2Delivered += Number(r.v2Summary.delivered ?? 0);
        v2Proposed += Number(r.v2Summary.proposed ?? 0);
        v2Failed += Number(r.v2Summary.failed ?? 0);
      }
      const split = splitActedAndArtifacts(r.acted, r.artifactRecords);
      for (const [id, n] of Object.entries(split.acted)) {
        acted[id] = (acted[id] ?? 0) + Number(n);
        totalActedCount += Number(n);
      }
      for (const [id, n] of Object.entries(split.artifactRecords)) {
        artifactRecords[id] = (artifactRecords[id] ?? 0) + Number(n);
        totalArtifactRecordCount += Number(n);
      }
      for (const [id, n] of Object.entries(r.wouldHaveFired ?? {})) {
        wouldHaveFired[id] = (wouldHaveFired[id] ?? 0) + Number(n);
        totalShadowCount += Number(n);
      }
      const runInjected = r.injectedBytes != null
        ? Number(r.injectedBytes)
        : Number(r.timeline?.totalInjectedBytes ?? 0);
      const runStartInjected = r.startInjectedBytes != null
        ? Number(r.startInjectedBytes)
        : Number(r.timeline?.startInjectedBytes ?? 0);
      const runMidInjected = r.midSessionInjectedBytes != null
        ? Number(r.midSessionInjectedBytes)
        : Number(r.timeline?.midSessionInjectedBytes ?? 0);
      totalInjectedBytes += Number.isFinite(runInjected) ? runInjected : 0;
      totalStartInjectedBytes += Number.isFinite(runStartInjected) ? runStartInjected : 0;
      totalMidSessionInjectedBytes += Number.isFinite(runMidInjected) ? runMidInjected : 0;

      if (r.phases && typeof r.phases === 'object') {
        for (const stage of ['build', 'review', 'repair']) {
          if (r.phases[stage] && !r.phases[stage].skipped) {
            stageWallBuckets[stage].push(Number(r.phases[stage].wallMs ?? 0));
          }
        }
      }
    }

    const stageWallMs = {};
    for (const stage of ['build', 'review', 'repair']) {
      if (stageWallBuckets[stage].length > 0) {
        stageWallMs[stage] = {
          runs: stageWallBuckets[stage].length,
          medianWallMs: median(stageWallBuckets[stage]),
          totalWallMs: stageWallBuckets[stage].reduce((a, b) => a + b, 0),
        };
      }
    }

    const cppUsd = !costIncomplete && passedCount > 0 ? Number((totalCostUsd / passedCount).toFixed(6)) : null;

    return {
      arm,
      attempts: attempts.length,
      runs: rs.length,
      passedCount,
      passRatePct: rs.length ? Math.round((100 * passedCount) / rs.length) : null,
      timedOutCount,
      infraErrorCount,
      sumChecksPassed,
      sumChecksTotal,
      avgChecksPassed,
      avgChecksTotal,
      avgCheckPct: sumChecksTotal > 0 ? Math.round((100 * sumChecksPassed) / sumChecksTotal) : null,
      medianWallMs: median(rs.map(r => r.wallMs ?? 0)),
      totalWallMs,
      medianTurns: median(rs.map(r => r.turns ?? 0)),
      runsReachingLate,
      singleCallPct: Math.round((100 * totalSingle) / Math.max(1, totalTurns)),
      medianCostUsd: costIncomplete ? null : median(rs.map(r => r.costUsd ?? 0)),
      totalCostUsd: costIncomplete ? null : totalCostUsd,
      cppUsd,
      costIncomplete,
      totalInputTokens,
      totalOutputTokens,
      totalCacheReadTokens,
      totalCacheWriteTokens,
      cacheHitShare,
      cacheHitPct: cacheHitShare == null ? null : Math.round(cacheHitShare * 1000) / 10,
      totalActedCount,
      totalInterventionCount: totalActedCount,
      totalArtifactRecordCount,
      totalShadowCount,
      totalInjectedBytes,
      totalStartInjectedBytes,
      totalMidSessionInjectedBytes,
      acted,
      artifactRecords,
      wouldHaveFired,
      ...(hasV2Metrics ? {
        v2Metrics: {
          opportunities: v2Opportunities,
          selected: v2Selected,
          suppressed: v2Suppressed,
          delivered: v2Delivered,
          proposed: v2Proposed,
          failed: v2Failed,
        },
      } : {}),
      ...(Object.keys(stageWallMs).length > 0 ? { stageWallMs } : {}),
    };
  });
}

/**
 * Load all runs, check reports, logs, patches, and event timelines from an `ab.mjs` output directory.
 */
export function loadAbRunData(outDir) {
  const absOutDir = resolve(outDir);
  const runs = [];
  if (!existsSync(absOutDir)) {
    throw new Error(`Output directory does not exist: ${absOutDir}`);
  }

  for (const taskEntry of readdirSync(absOutDir).sort()) {
    const taskDir = join(absOutDir, taskEntry);
    if (!statSync(taskDir).isDirectory()) continue;
    for (const runEntry of readdirSync(taskDir).sort()) {
      const runDir = join(taskDir, runEntry);
      if (!statSync(runDir).isDirectory()) continue;
      const resultFile = join(runDir, 'result.json');
      if (!existsSync(resultFile)) continue;

      const raw = readOptionalJson(resultFile);
      if (!raw) continue;

      const eventsPath = join(runDir, 'events.jsonl');
      const hasEvents = existsSync(eventsPath);
      const { timeline, metrics } = parseTimeline(hasEvents ? readFileSync(eventsPath, 'utf8') : '');
      const v2Records = readRunV2Records(runDir);
      const result = reconcileRunMetrics(raw, hasEvents ? metrics : null, v2Records);
      const checkReport = readOptionalJson(join(runDir, 'check-report.json'));
      const { checks, checksPassed, checksTotal } = normalizeChecks(result, checkReport);
      const checkLog = readOptionalText(join(runDir, 'check.log'), MAX_LOG_CHARS);
      const candidatePatch = readOptionalText(join(runDir, 'candidate.patch'), MAX_PATCH_CHARS);
      const arm = normalizeArm(result.arm ?? runEntry.replace(/-\d+$/, ''));
      const repeatMatch = /-(\d+)$/.exec(runEntry);
      const repeat = Number(result.repeat ?? (repeatMatch ? repeatMatch[1] : 1));
      const inputTokens = Number(result.inputTokens ?? 0);
      const outputTokens = Number(result.outputTokens ?? 0);
      const cacheReadTokens = Number(result.cacheReadTokens ?? 0);
      const cacheWriteTokens = Number(result.cacheWriteTokens ?? 0);
      const cacheHitShare = result.cacheHitShare !== undefined
        ? result.cacheHitShare
        : computeCacheHitShare({ inputTokens, cacheReadTokens, cacheWriteTokens });

      runs.push({
        runId: `${result.task ?? taskEntry}/${runEntry}`,
        label: runEntry,
        task: String(result.task ?? taskEntry),
        role: String(result.role ?? 'build'),
        arm,
        repeat,
        executionOrder: result.executionOrder ?? null,
        seed: result.seed ?? null,
        interleave: result.interleave ?? null,
        model: String(result.model ?? 'unknown'),
        engine: result.engine ?? 'v1',
        profile: result.profile ?? null,
        stacks: Array.isArray(result.stacks) ? result.stacks : [],
        disabledRules: Array.isArray(result.disabledRules) ? result.disabledRules : [],
        silentRules: Array.isArray(result.silentRules) ? result.silentRules : [],
        noReview: Boolean(result.noReview),
        upfrontGuidanceBytes: Number(result.upfrontGuidanceBytes ?? 0),
        yokedSchedule: result.yokedSchedule ?? null,
        blindGraded: Boolean(result.blindGraded),
        thinking: result.thinking ?? null,
        tools: result.tools ?? null,
        pass: Boolean(result.pass),
        graderPassed: result.graderPassed ?? null,
        gradedBy: result.gradedBy ?? 'check',
        budgetMs: result.budgetMs != null ? Number(result.budgetMs) : null,
        piExitCode: result.piExitCode === undefined ? 0 : result.piExitCode,
        piSignal: result.piSignal ?? null,
        timedOut: result.timedOut,
        exitReason: result.exitReason,
        cutoffStage: result.cutoffStage ?? null,
        cutoffReason: result.cutoffReason ?? null,
        infraError: Boolean(result.infraError),
        wallMs: Number(result.wallMs ?? 0),
        turns: Number(result.turns ?? timeline.turns.length),
        singleCallTurns: Number(result.singleCallTurns ?? 0),
        toolCalls: Number(result.toolCalls ?? 0),
        errors: Number(result.errors ?? 0),
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        cacheHitShare,
        costUsd: Number(result.costUsd ?? 0),
        costIncomplete: result.costIncomplete === true || (result.engine === 'v2' && !Number.isFinite(result.costUsd)),
        injectedBytes: result.injectedBytes,
        startInjectedBytes: result.startInjectedBytes,
        midSessionInjectedBytes: result.midSessionInjectedBytes,
        acted: result.acted,
        interventionCount: result.interventionCount,
        artifactRecords: result.artifactRecords,
        artifactRecordCount: result.artifactRecordCount,
        wouldHaveFired: result.wouldHaveFired ?? {},
        reviewVerdict: result.reviewVerdict ?? null,
        reviewFindingsCount: Number(result.reviewFindingsCount ?? 0),
        buildCompleted: Boolean(result.buildCompleted),
        ...(result.v2Summary ? { v2Summary: result.v2Summary } : {}),
        phases: normalizePhases(result.phases),
        checks,
        checksPassed,
        checksTotal,
        checkLog,
        candidatePatch,
        timeline,
      });
    }
  }

  runs.sort((a, b) => {
    if (a.task !== b.task) return a.task.localeCompare(b.task);
    const ar = armRank(a.arm) - armRank(b.arm);
    if (ar !== 0) return ar;
    return a.repeat - b.repeat;
  });

  const tasks = [...new Set(runs.map(r => r.task))];
  const models = [...new Set(runs.map(r => r.model).filter(Boolean))];
  const profiles = [...new Set(runs.map(r => r.profile).filter(Boolean))];
  const engines = [...new Set(runs.map(r => r.engine).filter(Boolean))];
  const stacks = [...new Set(runs.flatMap(r => r.stacks ?? []).filter(Boolean))];
  const summary = computeArmSummary(runs);
  const studyKind = classifyStudyKind(summary.map(s => s.arm));

  return {
    generatedAt: new Date().toISOString(),
    metricsDefinition: INJECTED_BYTES_DEFINITION,
    studyKind,
    engines,
    stacks,
    tasks,
    models,
    profiles,
    summary,
    runs,
  };
}

function formatDuration(ms) {
  const s = Math.round(Number(ms ?? 0) / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

function formatSignedDuration(deltaMs) {
  const s = Math.round(Number(deltaMs ?? 0) / 1000);
  if (s === 0) return '0s';
  const sign = s > 0 ? '+' : '−';
  const abs = Math.abs(s);
  if (abs < 60) return `${sign}${abs}s`;
  const m = Math.floor(abs / 60);
  const rem = abs % 60;
  return `${sign}${m}m ${rem}s`;
}

function formatBytes(n) {
  const bytes = Number(n ?? 0);
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatNum(n) {
  return Number(n ?? 0).toLocaleString('en-US');
}

function formatAvgChecks(s) {
  if (s.avgChecksTotal == null || s.avgChecksTotal === 0) return '—';
  const passedStr = Number.isInteger(s.avgChecksPassed)
    ? String(s.avgChecksPassed)
    : s.avgChecksPassed.toFixed(1);
  const totalStr = Number.isInteger(s.avgChecksTotal)
    ? String(s.avgChecksTotal)
    : s.avgChecksTotal.toFixed(1);
  return `${passedStr}/${totalStr}`;
}

function formatCompactArg(argsPreview) {
  const s = String(argsPreview ?? '').trim();
  if (!s) return '';
  if (s.length <= 96) return s;
  return `${s.slice(0, 93)}...`;
}

function formatPct(share) {
  if (share == null || !Number.isFinite(Number(share))) return '—';
  return `${(Number(share) * 100).toFixed(1)}%`;
}

function formatRunStatusTag(run) {
  if (run.timedOut) {
    const stagePart = run.cutoffStage ? ` (${run.cutoffStage})` : '';
    return `TIMED OUT${stagePart}`;
  }
  if (run.infraError) return 'INFRA';
  if (run.exitReason && run.exitReason !== 'completed') {
    return run.exitReason.toUpperCase();
  }
  return null;
}

function renderStageBreakdownHtml(phases) {
  if (!phases || typeof phases !== 'object') return '';
  const stages = ['build', 'review', 'repair'].filter(s => phases[s]);
  if (stages.length === 0) return '';
  const chips = stages.map(stage => {
    const p = phases[stage];
    const label = stage.charAt(0).toUpperCase() + stage.slice(1);
    let detail;
    let cls = 'stage-chip';
    if (p.skipped) {
      detail = `skipped (${p.skippedReason || 'n/a'})`;
      cls = 'stage-chip stage-chip-skipped';
    } else if (p.timedOut) {
      detail = `${formatDuration(p.wallMs)} · TIMEOUT`;
      cls = 'stage-chip stage-chip-timeout';
    } else {
      const costStr = p.costUsd ? ` · $${Number(p.costUsd).toFixed(4)}` : '';
      detail = `${formatDuration(p.wallMs)} · ${p.turns}t${costStr}`;
    }
    return `<span class="${cls}"><strong>${escapeHtml(label)}</strong> ${escapeHtml(detail)}</span>`;
  }).join('');
  return `<div class="stage-bar" aria-label="Per-stage timings">${chips}</div>`;
}

function renderDeltaPill(text, tone = 'neutral') {
  const cls = tone === 'good'
    ? 'delta-pill delta-good'
    : tone === 'bad'
      ? 'delta-pill delta-bad'
      : tone === 'info'
        ? 'delta-pill delta-info'
        : 'delta-pill delta-neutral';
  return `<span class="${cls}">${escapeHtml(text)}</span>`;
}

function renderScoreboardHtml(data) {
  const arms = data.summary ?? [];
  const contrast = pickScoreboardContrast(arms);
  const vanilla = contrast?.baseline ?? null;
  const profiled = contrast?.treatment ?? null;
  const hasDelta = Boolean(vanilla?.runs && profiled?.runs);
  const deltaHeaderLabel = contrast?.label ?? 'Profiled − Vanilla';

  const deltaPassRate = () => {
    const diff = profiled.passRatePct - vanilla.passRatePct;
    const label = diff === 0 ? '0 pp' : `${diff > 0 ? '+' : '−'}${Math.abs(diff)} pp`;
    return renderDeltaPill(label, diff > 0 ? 'good' : diff < 0 ? 'bad' : 'neutral');
  };

  const deltaChecks = () => {
    if (profiled.avgCheckPct == null || vanilla.avgCheckPct == null) {
      return renderDeltaPill('—', 'neutral');
    }
    const diffPp = profiled.avgCheckPct - vanilla.avgCheckPct;
    const diffAvg = (profiled.avgChecksPassed ?? 0) - (vanilla.avgChecksPassed ?? 0);
    if (diffPp === 0 && Math.abs(diffAvg) < 0.05) {
      return renderDeltaPill('0 pp', 'neutral');
    }
    const avgStr = `${diffAvg > 0 ? '+' : '−'}${Math.abs(diffAvg).toFixed(Number.isInteger(diffAvg) ? 0 : 1)}`;
    const ppStr = `${diffPp > 0 ? '+' : '−'}${Math.abs(diffPp)} pp`;
    return renderDeltaPill(`${avgStr} (${ppStr})`, diffPp > 0 || diffAvg > 0 ? 'good' : 'bad');
  };

  const deltaWall = () => {
    const diffMs = profiled.medianWallMs - vanilla.medianWallMs;
    const pct = vanilla.medianWallMs > 0 ? Math.round((1000 * diffMs) / vanilla.medianWallMs) / 10 : null;
    const durStr = formatSignedDuration(diffMs);
    if (durStr === '0s' || (pct != null && Math.abs(pct) < 1)) {
      const label = pct != null && Math.abs(pct) >= 0.1
        ? `${durStr} (${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%)`
        : '0s';
      return renderDeltaPill(label, 'neutral');
    }
    const pctStr = pct != null ? ` (${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%)` : '';
    return renderDeltaPill(`${durStr}${pctStr}`, diffMs < 0 ? 'good' : 'bad');
  };

  const deltaTurns = () => {
    const diff = profiled.medianTurns - vanilla.medianTurns;
    if (Math.abs(diff) < 0.05) return renderDeltaPill('0', 'neutral');
    const pct = vanilla.medianTurns > 0 ? Math.round((100 * diff) / vanilla.medianTurns) : null;
    const valStr = `${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(Number.isInteger(diff) ? 0 : 1)}`;
    const pctStr = pct != null ? ` (${pct > 0 ? '+' : '−'}${Math.abs(pct)}%)` : '';
    return renderDeltaPill(`${valStr}${pctStr}`, diff < 0 ? 'good' : 'bad');
  };

  const deltaSingleCall = () => {
    const diff = profiled.singleCallPct - vanilla.singleCallPct;
    if (diff === 0) return renderDeltaPill('0 pp', 'neutral');
    const label = `${diff > 0 ? '+' : '−'}${Math.abs(diff)} pp`;
    return renderDeltaPill(label, diff < 0 ? 'good' : 'bad');
  };

  const deltaCost = () => {
    if (profiled.costIncomplete || vanilla.costIncomplete) return '—';
    const diff = profiled.medianCostUsd - vanilla.medianCostUsd;
    if (Math.abs(diff) < 0.00005) return renderDeltaPill('$0.0000', 'neutral');
    const pct = vanilla.medianCostUsd > 0 ? Math.round((1000 * diff) / vanilla.medianCostUsd) / 10 : null;
    const valStr = `${diff > 0 ? '+' : '−'}$${Math.abs(diff).toFixed(4)}`;
    const pctStr = pct != null ? ` (${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%)` : '';
    return renderDeltaPill(`${valStr}${pctStr}`, diff < 0 ? 'good' : 'bad');
  };

  const deltaCacheHit = () => {
    if (profiled.cacheHitShare == null || vanilla.cacheHitShare == null) {
      return renderDeltaPill('—', 'neutral');
    }
    const diffPp = Math.round((profiled.cacheHitShare - vanilla.cacheHitShare) * 1000) / 10;
    if (Math.abs(diffPp) < 0.05) return renderDeltaPill('0.0 pp', 'neutral');
    const label = `${diffPp > 0 ? '+' : '−'}${Math.abs(diffPp).toFixed(1)} pp`;
    return renderDeltaPill(label, diffPp > 0 ? 'good' : 'bad');
  };

  const deltaTimeouts = () => {
    const diff = (profiled.timedOutCount ?? 0) - (vanilla.timedOutCount ?? 0);
    if (diff === 0) return renderDeltaPill('0', 'neutral');
    const label = `${diff > 0 ? '+' : '−'}${Math.abs(diff)}`;
    return renderDeltaPill(label, diff < 0 ? 'good' : 'bad');
  };

  const deltaInterventions = () => {
    const diff = profiled.totalActedCount - vanilla.totalActedCount;
    const bytes = profiled.totalInjectedBytes;
    const artSuffix = profiled.totalArtifactRecordCount > 0 ? ` · ${profiled.totalArtifactRecordCount} artifacts` : '';
    const label = `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${Math.abs(diff)} acted · ${formatBytes(bytes)}${artSuffix}`;
    return renderDeltaPill(label, diff > 0 ? 'info' : 'neutral');
  };

  const rows = [
    {
      label: 'Pass Rate',
      hint: 'Completed runs passing all acceptance checks',
      cells: arms.map(s => {
        const cls = s.passedCount === s.runs && s.runs > 0 ? 'text-pass' : s.passedCount === 0 ? 'text-fail' : '';
        return `<strong class="${cls}">${s.passedCount}/${s.runs}</strong> <span class="cell-sub">(${s.passRatePct}%)</span>`;
      }),
      delta: hasDelta ? deltaPassRate() : '',
    },
    {
      label: 'Avg Check Score',
      hint: 'Mean passed checks per run',
      cells: arms.map(s => {
        const cls = s.avgCheckPct === 100 ? 'text-pass' : s.avgCheckPct != null && s.avgCheckPct < 100 ? 'text-fail' : '';
        return `<strong class="${cls}">${escapeHtml(formatAvgChecks(s))}</strong>${s.avgCheckPct != null ? ` <span class="cell-sub">(${s.avgCheckPct}%)</span>` : ''}`;
      }),
      delta: hasDelta ? deltaChecks() : '',
    },
    {
      label: 'Cutoffs / Timeouts',
      hint: 'Runs truncated by wall-clock budget',
      cells: arms.map(s => {
        const cls = (s.timedOutCount ?? 0) > 0 ? 'text-fail' : '';
        return `<strong class="${cls}">${s.timedOutCount ?? 0}/${s.runs}</strong>`;
      }),
      delta: hasDelta ? deltaTimeouts() : '',
    },
    {
      label: 'Median Wall Time',
      hint: 'Combined end-to-end duration across all stages (lower is faster)',
      cells: arms.map(s => `<strong>${escapeHtml(formatDuration(s.medianWallMs))}</strong>`),
      delta: hasDelta ? deltaWall() : '',
    },
    {
      label: 'Median Turns',
      hint: 'Agent turns per run (lower is leaner)',
      cells: arms.map(s => `<strong>${s.medianTurns}</strong>`),
      delta: hasDelta ? deltaTurns() : '',
    },
    {
      label: 'Single-Call Turns',
      hint: 'Share of turns with 1 tool call (lower = more parallel)',
      cells: arms.map(s => `<strong>${s.singleCallPct}%</strong>`),
      delta: hasDelta ? deltaSingleCall() : '',
    },
    {
      label: 'Cache Hit Share',
      hint: 'cacheRead / (input + cacheRead + cacheWrite)',
      cells: arms.map(s => `<strong>${escapeHtml(formatPct(s.cacheHitShare))}</strong> <span class="cell-sub">(${escapeHtml(formatNum(s.totalCacheReadTokens))} read)</span>`),
      delta: hasDelta ? deltaCacheHit() : '',
    },
    {
      label: 'Median Cost',
      hint: 'Median per scored run. Totals include all attempts.',
      includeUnscored: true,
      cells: arms.map(s => {
        if (s.costIncomplete) return 'Unavailable';
        const median = s.runs ? '$' + s.medianCostUsd.toFixed(4) : '—';
        const tokens = s.totalInputTokens + s.totalOutputTokens + s.totalCacheReadTokens + s.totalCacheWriteTokens;
        return `<strong>${median}</strong> <span class="cell-sub">(Σ $${s.totalCostUsd.toFixed(4)} · ${escapeHtml(formatNum(tokens))} tok)</span>`;
      }),
      delta: hasDelta ? deltaCost() : '',
    },
    {
      label: 'Interventions Acted',
      hint: 'Behavioral interventions fired (artifact records separated)',
      cells: arms.map(s => {
        const artPart = (s.totalArtifactRecordCount ?? 0) > 0
          ? ` <span class="cell-sub">(+${s.totalArtifactRecordCount} artifacts)</span>`
          : '';
        const shadowPart = s.totalShadowCount ? ` <span class="cell-sub">(${s.totalShadowCount} shadow)</span>` : '';
        return `<strong>${s.totalActedCount}</strong>${artPart}${shadowPart}`;
      }),
      delta: hasDelta ? deltaInterventions() : '',
    },
  ];

  const armHeaders = arms.map(s => `
    <th class="num-col">
      <div class="arm-col-head">
        <span class="pill pill-arm pill-arm-${escapeHtml(s.arm)}">${escapeHtml(s.arm.toUpperCase())}</span>
        <span class="arm-col-runs">${s.runs} run${s.runs === 1 ? '' : 's'}${s.infraErrorCount ? ' · ' + s.infraErrorCount + (s.runs === s.attempts ? ' infra' : ' infra excluded') : ''}</span>
      </div>
    </th>
  `).join('');

  const bodyRows = rows.map(row => `
    <tr>
      <th scope="row">
        <div class="metric-name">${escapeHtml(row.label)}</div>
        <div class="metric-hint">${escapeHtml(row.hint)}</div>
      </th>
      ${row.cells.map((c, i) => `<td class="num-col mono-val">${arms[i].runs || row.includeUnscored ? c : '—'}</td>`).join('')}
      ${hasDelta ? `<td class="num-col delta-col">${row.delta}</td>` : ''}
    </tr>
  `).join('');

  const armActivityHtml = arms.map(s => {
    const topActed = Object.entries(s.acted ?? {})
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([id, n]) => `<span class="badge badge-mod">${escapeHtml(id)} ×${n}</span>`)
      .join('');
    const topArtifacts = Object.entries(s.artifactRecords ?? {})
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([id, n]) => `<span class="badge badge-artifact">${escapeHtml(id)} ×${n} (artifact)</span>`)
      .join('');
    const topShadow = Object.entries(s.wouldHaveFired ?? {})
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([id, n]) => `<span class="badge badge-shadow">${escapeHtml(id)} ×${n} (shadow)</span>`)
      .join('');
    const byteDetail = s.totalInjectedBytes > 0
      ? `${formatBytes(s.totalInjectedBytes)} injected (${formatBytes(s.totalStartInjectedBytes ?? 0)} start · ${formatBytes(s.totalMidSessionInjectedBytes ?? 0)} mid)`
      : '0 B injected';
    return `
      <div class="activity-row">
        <div class="activity-arm">
          <span class="pill pill-arm pill-arm-${escapeHtml(s.arm)}">${escapeHtml(s.arm.toUpperCase())}</span>
          <span class="activity-meta">${escapeHtml(byteDetail)}</span>
        </div>
        <div class="activity-badges">
          ${topActed}${topArtifacts}${topShadow || (!topActed && !topArtifacts ? '<span class="muted-note">No modulator interventions fired (baseline control).</span>' : '')}
        </div>
      </div>
    `;
  }).join('');

  return `
    <section class="panel scoreboard-panel" aria-label="A/B comparison scoreboard">
      <div class="table-scroll">
        <table class="scoreboard-table">
          <thead>
            <tr>
              <th>Metric</th>
              ${armHeaders}
              ${hasDelta ? `<th class="num-col">Delta <span class="th-sub">(${escapeHtml(deltaHeaderLabel)})</span></th>` : ''}
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
      <div class="activity-footer">
        <div class="activity-title">Modulator Activity by Arm</div>
        <div class="activity-list">${armActivityHtml}</div>
      </div>
    </section>
  `;
}

const STUDY_LABELS = Object.freeze({
  'v1-ab': 'v1 Profile A/B',
  'timing-hypothesis': 'Step 5 Claim 1 · Timing Hypothesis',
  'product-vs-frontier': 'Step 5 Claim 2 · Product vs. Frontier',
  'single-rule-ab': 'Step 4 · Paired Single-Rule A/B',
  'v2-mixed': 'Modulator Evaluation',
});

function renderStep5StudySummaryHtml(data) {
  const hasV2 = data.studyKind !== 'v1-ab'
    || (data.engines ?? []).includes('v2')
    || (data.summary ?? []).some(s => s.v2Metrics);
  if (!hasV2) return '';

  const rows = (data.summary ?? []).map(s => {
    const cppLabel = s.costIncomplete ? 'Unavailable' : s.cppUsd != null ? `$${s.cppUsd.toFixed(4)}` : '∞ (0 passes)';
    const latePct = s.runs > 0 ? `${s.runsReachingLate}/${s.runs} (${Math.round((100 * s.runsReachingLate) / s.runs)}%)` : '—';
    const v2 = s.v2Metrics;
    const v2Cell = v2
      ? `${v2.opportunities} opps · ${v2.delivered} deliv · ${v2.suppressed} supp${v2.proposed ? ` · ${v2.proposed} silent` : ''}`
      : '—';
    return `
      <tr>
        <td><span class="pill pill-arm pill-arm-${escapeHtml(s.arm)}">${escapeHtml(s.arm.toUpperCase())}</span></td>
        <td class="num-col mono-val">${s.passedCount}/${s.runs}</td>
        <td class="num-col mono-val">${escapeHtml(cppLabel)}</td>
        <td class="num-col mono-val">${escapeHtml(latePct)}</td>
        <td class="mono-val">${escapeHtml(v2Cell)}</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="section-head" id="study-summary">
      <h2>${escapeHtml(STUDY_LABELS[data.studyKind] ?? 'v2 Study Summary')}</h2>
      <span class="section-note">Cost per passing task includes all failed attempts · late-turn reach (turn &gt; ${LATE_TURN_THRESHOLD}) is descriptive only</span>
    </div>
    <section class="panel" aria-label="Step 4 and Step 5 study summary">
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Arm</th>
              <th class="num-col">Passes / Runs</th>
              <th class="num-col">CPP (incl. failures)</th>
              <th class="num-col">Reached Turn &gt; ${LATE_TURN_THRESHOLD}</th>
              <th>v2 Record Funnel</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="activity-footer">
        <span class="muted-note">Survivorship caveat: interventions can change which runs finish early; primary pass-rate comparisons retain all assigned runs (intention-to-treat). Run <code>node scripts/ab.mjs analyze &lt;out-dir&gt;</code> for task-clustered bootstrap CIs and Section 4.6 verdicts.</span>
      </div>
    </section>
  `;
}

function renderPatchHtml(patchText) {
  if (!patchText || !patchText.trim()) {
    return '<div class="empty-state">No code diff captured for this run.</div>';
  }
  const lines = patchText.split('\n');
  let added = 0;
  let removed = 0;
  let files = 0;
  const rows = [];
  for (const line of lines) {
    let cls = 'diff-ctx';
    if (line.startsWith('diff --git ')) {
      cls = 'diff-file';
      files += 1;
    } else if (line.startsWith('+++ ') || line.startsWith('--- ') || line.startsWith('index ') || line.startsWith('new file') || line.startsWith('deleted file')) {
      cls = 'diff-meta';
    } else if (line.startsWith('@@ ')) {
      cls = 'diff-hunk';
    } else if (line.startsWith('+')) {
      cls = 'diff-add';
      added += 1;
    } else if (line.startsWith('-')) {
      cls = 'diff-del';
      removed += 1;
    }
    rows.push(`<div class="diff-line ${cls}">${escapeHtml(line || ' ')}</div>`);
  }
  return `
    <div class="diff-stats">
      <span class="pill pill-muted">${files || 1} file${files === 1 ? '' : 's'}</span>
      <span class="pill pill-pass">+${added} additions</span>
      <span class="pill pill-fail">−${removed} deletions</span>
    </div>
    <div class="diff-view" role="region" aria-label="Candidate patch diff">${rows.join('')}</div>
  `;
}

function renderRunInspectorInitialHtml(run) {
  if (!run) {
    return '<div class="empty-state">No runs available to inspect.</div>';
  }
  const actedBadges = Object.entries(run.acted ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, n]) => `<span class="badge badge-mod">${escapeHtml(id)} ×${n}</span>`)
    .join('');
  const artifactBadges = Object.entries(run.artifactRecords ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, n]) => `<span class="badge badge-artifact">${escapeHtml(id)} ×${n} (artifact)</span>`)
    .join('');
  const shadowBadges = Object.entries(run.wouldHaveFired ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, n]) => `<span class="badge badge-shadow">${escapeHtml(id)} ×${n} (shadow)</span>`)
    .join('');
  const statusTag = formatRunStatusTag(run);
  const stagesHtml = renderStageBreakdownHtml(run.phases);
  const runInjected = run.injectedBytes ?? run.timeline?.totalInjectedBytes ?? 0;
  const runStartInjected = run.startInjectedBytes ?? run.timeline?.startInjectedBytes ?? 0;
  const runMidInjected = run.midSessionInjectedBytes ?? run.timeline?.midSessionInjectedBytes ?? 0;

  const turnsHtml = (run.timeline?.turns ?? []).length === 0
    ? '<div class="empty-state">No JSONL events captured for this run.</div>'
    : `<div class="turn-list">${run.timeline.turns.map(t => {
        const hasMod = t.interventions.length > 0;
        const callsHtml = t.toolCalls.length === 0
          ? '<div class="muted-note">No tool calls in this turn.</div>'
          : `<ul class="tool-list">${t.toolCalls.map(tc => {
              const compactArg = formatCompactArg(tc.argsPreview);
              const longArgs = Boolean(tc.argsPreview && tc.argsPreview.length > 96);
              const needsDetails = Boolean(tc.resultPreview) || longArgs;
              const mainHtml = `
                <span class="tool-name-tag ${tc.isError ? 'tool-name-err' : ''}">${escapeHtml(tc.name)}</span>
                ${tc.isError ? '<span class="pill pill-fail">error</span>' : ''}
                ${compactArg ? `<code class="tool-args-inline" title="${escapeHtml(tc.argsPreview)}">${escapeHtml(compactArg)}</code>` : '<span class="muted-note">(no args)</span>'}
              `;
              if (!needsDetails) {
                return `<li class="tool-row ${tc.isError ? 'tool-row-err' : ''}"><div class="tool-row-main">${mainHtml}</div></li>`;
              }
              return `
                <li class="tool-row ${tc.isError ? 'tool-row-err' : ''}">
                  <details class="tool-disclosure"${tc.isError ? ' open' : ''}>
                    <summary class="tool-row-main tool-summary">
                      <span class="tool-summary-left">${mainHtml}</span>
                      <span class="tool-caret" aria-hidden="true"></span>
                    </summary>
                    <div class="tool-detail-body">
                      ${longArgs ? `<div class="tool-detail-label">Arguments</div><pre class="tool-detail-pre">${escapeHtml(tc.argsPreview)}</pre>` : ''}
                      ${tc.resultPreview ? `<div class="tool-detail-label">Result preview</div><pre class="tool-detail-pre">${escapeHtml(tc.resultPreview)}</pre>` : ''}
                    </div>
                  </details>
                </li>`;
            }).join('')}</ul>`;

        const modHtml = !hasMod
          ? ''
          : `<div class="mod-list">${t.interventions.map(iv => `
              <div class="mod-callout ${iv.shadow ? 'mod-shadow' : iv.isArtifact ? 'mod-artifact' : iv.action === 'block' || iv.action === 'refuse_completion' ? 'mod-refusal' : 'mod-active'}">
                <div class="mod-head">
                  <span class="badge ${iv.shadow ? 'badge-shadow' : iv.isArtifact ? 'badge-artifact' : iv.action === 'block' || iv.action === 'refuse_completion' ? 'badge-refusal' : 'badge-mod'}">${escapeHtml(iv.ruleId)}</span>
                  <span class="pill pill-muted">${escapeHtml(iv.action)}</span>
                  ${iv.isArtifact ? '<span class="pill pill-muted">artifact record</span>' : `<span class="pill pill-bytes">${escapeHtml(formatBytes(iv.bytes))} injected</span>`}
                  ${iv.toolName ? `<span class="mod-target">on <code>${escapeHtml(iv.toolName)}</code></span>` : ''}
                </div>
                ${iv.text ? `<details class="mod-details"><summary>Inspect injected text (${escapeHtml(formatBytes(iv.bytes))})</summary><pre class="code-block">${escapeHtml(iv.text)}</pre></details>` : ''}
              </div>`).join('')}</div>`;

        return `
          <article class="turn-row ${hasMod ? 'turn-row-mod' : ''}" data-has-mod="${hasMod ? '1' : '0'}">
            <header class="turn-head">
              <div class="turn-title">
                <span class="turn-num">Turn ${t.turn}</span>
                <span class="pill pill-muted">${t.toolCalls.length} tool call${t.toolCalls.length === 1 ? '' : 's'}</span>
                ${t.singleCall ? '<span class="pill pill-warn">single-call</span>' : t.toolCalls.length >= 2 ? '<span class="pill pill-info">parallel</span>' : ''}
                ${hasMod ? `<span class="pill pill-mod">${t.interventions.length} intervention${t.interventions.length === 1 ? '' : 's'} · ${escapeHtml(formatBytes(t.injectedBytes))}</span>` : ''}
              </div>
              <div class="turn-usage">in ${escapeHtml(formatNum(t.usage.input))} · out ${escapeHtml(formatNum(t.usage.output))}${t.usage.costUsd ? ` · $${t.usage.costUsd.toFixed(4)}` : ''}</div>
            </header>
            ${modHtml}
            ${callsHtml}
          </article>`;
      }).join('')}</div>`;

  const checksRows = run.checks.length === 0
    ? '<div class="empty-state">No structured check-report.json recorded for this run.</div>'
    : `<div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Req</th><th>Check ID</th><th>Status</th><th>Detail</th></tr></thead>
          <tbody>${run.checks.map(c => `
            <tr class="${c.ok ? '' : 'row-fail'}">
              <td><span class="pill pill-req">${escapeHtml(c.req)}</span></td>
              <td><code>${escapeHtml(c.id)}</code></td>
              <td><span class="pill ${c.ok ? 'pill-pass' : 'pill-fail'}">${c.ok ? 'PASS' : 'FAIL'}</span></td>
              <td class="detail-cell">${escapeHtml(c.detail || '—')}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`;

  return `
    <div class="run-meta-bar">
      <div class="run-meta-top">
        <div class="run-meta-title">
          <span class="pill ${run.pass ? 'pill-pass' : 'pill-fail'}">${run.pass ? 'PASS' : 'FAIL'}</span>
          ${statusTag ? `<span class="pill pill-timeout">${escapeHtml(statusTag)}</span>` : ''}
          <strong class="run-meta-name">${escapeHtml(run.task)} / ${escapeHtml(run.label)}</strong>
          <span class="pill pill-arm pill-arm-${escapeHtml(run.arm)}">${escapeHtml(run.arm)}</span>
          ${run.checksTotal > 0 ? `<span class="pill pill-muted">${run.checksPassed}/${run.checksTotal} checks</span>` : ''}
        </div>
        <div class="run-meta-stats">
          <span><span class="stat-k">Wall</span> <strong>${escapeHtml(formatDuration(run.wallMs))}</strong></span>
          <span><span class="stat-k">Turns</span> <strong>${run.turns}</strong></span>
          <span><span class="stat-k">Tool Calls</span> <strong>${run.toolCalls}</strong></span>
          <span><span class="stat-k">Cache Hit</span> <strong>${escapeHtml(formatPct(run.cacheHitShare))}</strong></span>
          <span><span class="stat-k">Tokens</span> <strong>${escapeHtml(formatNum(run.inputTokens))} in / ${escapeHtml(formatNum(run.cacheReadTokens))} cr / ${escapeHtml(formatNum(run.outputTokens))} out</strong></span>
          <span><span class="stat-k">Cost</span> <strong>${run.costIncomplete ? 'Unavailable' : '$' + run.costUsd.toFixed(4)}</strong></span>
          <span><span class="stat-k">Injected</span> <strong>${escapeHtml(formatBytes(runInjected))}</strong>${runInjected > 0 ? ` <span class="cell-sub">(${escapeHtml(formatBytes(runStartInjected))} start · ${escapeHtml(formatBytes(runMidInjected))} mid)</span>` : ''}</span>
        </div>
      </div>
      ${stagesHtml}
      ${actedBadges || artifactBadges || shadowBadges ? `<div class="badge-row">${actedBadges}${artifactBadges}${shadowBadges}</div>` : ''}
    </div>

    <div class="subtabs" role="tablist" aria-label="Run inspector views">
      <div class="subtab-group">
        <button type="button" class="subtab active" role="tab" aria-selected="true" data-subtab="timeline">Timeline <span class="tab-count">${run.timeline?.turns?.length ?? 0}</span></button>
        <button type="button" class="subtab" role="tab" aria-selected="false" data-subtab="checks">Check Log${run.checksTotal ? ` <span class="tab-count">${run.checksPassed}/${run.checksTotal}</span>` : ''}</button>
        <button type="button" class="subtab" role="tab" aria-selected="false" data-subtab="patch">Diff Patch</button>
      </div>
      <div class="timeline-controls" id="timeline-controls">
        <label class="filter-toggle">
          <input type="checkbox" id="filter-interventions-only" />
          <span>Interventions only</span>
        </label>
        <label class="filter-toggle">
          <input type="checkbox" id="toggle-expand-tools" />
          <span>Expand tool details</span>
        </label>
      </div>
    </div>

    <div class="subtab-panel active" data-panel="timeline">${turnsHtml}</div>
    <div class="subtab-panel" data-panel="checks">
      ${checksRows}
      <h4 class="section-sub">Raw check.log</h4>
      <pre class="code-block">${escapeHtml(run.checkLog || '(empty check.log)')}</pre>
    </div>
    <div class="subtab-panel" data-panel="patch">
      ${renderPatchHtml(run.candidatePatch)}
    </div>
  `;
}

function renderCheckMatricesHtml(data) {
  const sections = [];
  for (const taskName of data.tasks) {
    const taskRuns = data.runs.filter(r => r.task === taskName && !r.infraError);
    const passedRuns = taskRuns.filter(r => r.pass).length;
    const checkKeys = [];
    const seen = new Set();
    for (const r of taskRuns) {
      for (const c of r.checks) {
        const key = `${c.req}::${c.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          checkKeys.push({ key, req: c.req, id: c.id });
        }
      }
    }
    if (checkKeys.length === 0) {
      sections.push(`
        <div class="panel matrix-card">
          <div class="panel-head">
            <h3>${escapeHtml(taskName)}</h3>
          </div>
          <div class="panel-body">
            <p class="muted-note">No per-requirement <code>check-report.json</code> entries found for this task.</p>
          </div>
        </div>
      `);
      continue;
    }

    const headCols = taskRuns
      .map(r => `<th class="matrix-col-head"><span class="pill pill-arm pill-arm-${escapeHtml(r.arm)}">${escapeHtml(r.label)}</span></th>`)
      .join('');

    const bodyRows = checkKeys.map(ck => {
      const cells = taskRuns.map(r => {
        const found = r.checks.find(c => `${c.req}::${c.id}` === ck.key);
        if (!found) return '<td class="matrix-cell cell-na">—</td>';
        const title = `${r.label} · ${found.req} ${found.id}: ${found.ok ? 'PASS' : 'FAIL'}${found.detail ? ` — ${found.detail}` : ''}`;
        return `<td class="matrix-cell ${found.ok ? 'cell-pass' : 'cell-fail'}">
          <button type="button" class="matrix-btn" title="${escapeHtml(title)}"
            data-run-id="${escapeHtml(r.runId)}"
            data-check-req="${escapeHtml(found.req)}"
            data-check-id="${escapeHtml(found.id)}"
            data-check-ok="${found.ok ? '1' : '0'}"
            data-check-detail="${escapeHtml(found.detail)}">${found.ok ? 'PASS' : 'FAIL'}</button>
        </td>`;
      }).join('');
      return `<tr>
        <td class="req-col"><span class="pill pill-req">${escapeHtml(ck.req)}</span></td>
        <td class="check-id-col"><code>${escapeHtml(ck.id)}</code></td>
        ${cells}
      </tr>`;
    }).join('');

    const totalCols = taskRuns
      .map(r => `<td class="matrix-total ${r.pass ? 'text-pass' : 'text-fail'}"><strong>${r.checksPassed}/${r.checksTotal}</strong></td>`)
      .join('');

    sections.push(`
      <section class="panel matrix-card">
        <div class="panel-head">
          <div class="panel-head-left">
            <h3>${escapeHtml(taskName)}</h3>
            <span class="pill ${passedRuns === taskRuns.length ? 'pill-pass' : passedRuns === 0 ? 'pill-fail' : 'pill-warn'}">${passedRuns}/${taskRuns.length} runs passed</span>
          </div>
          <span class="muted-note">Click any cell to inspect detail and open that run's Check Log</span>
        </div>
        <div class="matrix-scroll">
          <table class="matrix-table">
            <thead>
              <tr><th class="req-col">Req</th><th>Check ID</th>${headCols}</tr>
            </thead>
            <tbody>${bodyRows}</tbody>
            <tfoot>
              <tr><th colspan="2">Total Passed</th>${totalCols}</tr>
            </tfoot>
          </table>
        </div>
        <div class="matrix-detail-banner" id="matrix-detail-${escapeHtml(taskName.replace(/[^a-zA-Z0-9_-]/g, '_'))}" hidden></div>
      </section>
    `);
  }
  return sections.join('\n');
}

/**
 * Render a complete, self-contained single-file HTML report string from loaded A/B data.
 */
export function renderAbReportHtml(data) {
  const defaultRun =
    data.runs.find(r => r.arm === 'profiled')
    ?? data.runs.find(r => r.arm === 'p2-default-pack')
    ?? data.runs.find(r => r.arm === 't2-trigger')
    ?? data.runs.find(r => r.arm === 'rule-enabled')
    ?? data.runs[0]
    ?? null;

  const runButtonsHtml = data.runs.map(r => {
    const isActive = defaultRun && r.runId === defaultRun.runId;
    const score = r.checksTotal > 0 ? `${r.checksPassed}/${r.checksTotal}` : '';
    return `<button type="button" class="run-btn ${isActive ? 'active' : ''}" data-run-id="${escapeHtml(r.runId)}" aria-pressed="${isActive ? 'true' : 'false'}">
      <span class="dot ${r.pass ? 'dot-pass' : 'dot-fail'}"></span>
      <span class="run-btn-label">${escapeHtml(data.tasks.length > 1 ? r.runId : r.label)}</span>
      ${score ? `<span class="run-btn-score">${escapeHtml(score)}</span>` : ''}
    </button>`;
  }).join('\n');

  const embeddedData = safeJsonForScript({
    runs: data.runs,
    defaultRunId: defaultRun?.runId ?? null,
  });

  const modelLabel = data.models.length ? data.models.join(', ') : 'unknown';
  const isV2 = (data.engines ?? []).includes('v2') || data.studyKind !== 'v1-ab';
  const profileLabel = isV2
    ? `v2 (${data.stacks?.length ? `universal + ${data.stacks.join(', ')}` : 'universal'})`
    : (data.profiles.length ? data.profiles.join(', ') : 'none (vanilla only)');
  const profileMetaTitle = isV2 ? 'Engine / Packs' : 'Profile';
  const timestampUtc = `${data.generatedAt.slice(0, 19).replace('T', ' ')} UTC`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>@pathguided/modulator — A/B Proof Report</title>
<style>
  /* Editorial high-contrast light surface system.
     Strict geometry rule: NEVER combine border and border-radius > 0.
     - Bordered elements (panels, tables, controls, callouts, code blocks): border-radius: 0.
     - Rounded pills/badges/dots: border: 0 (borderless tinted fills). */
  :root {
    color-scheme: light;
    --canvas: #f6f7f9;
    --surface: #ffffff;
    --surface-subtle: #f1f3f6;
    --surface-hover: #f8fafc;
    --border: #d8dee6;
    --border-strong: #bcc6d4;
    --border-subtle: #e6ebf1;

    --ink: #111827;
    --ink-2: #1f2937;
    --muted: #374151;
    --faint: #4b5563;

    --pass-bg: #d1fae5;
    --pass-fg: #065f46;
    --pass-dot: #059669;

    --fail-bg: #ffe4e6;
    --fail-fg: #9f1239;
    --fail-dot: #e11d48;

    --mod-bg: #e0e7ff;
    --mod-soft: #f5f7ff;
    --mod-fg: #312e81;
    --mod-accent: #4338ca;
    --mod-border: #c7d2fe;

    --refusal-bg: #ffedd5;
    --refusal-soft: #fff7ed;
    --refusal-fg: #9a3412;
    --refusal-accent: #c2410c;
    --refusal-border: #fdba74;

    --warn-bg: #fef3c7;
    --warn-soft: #fffbeb;
    --warn-fg: #854d0e;
    --warn-accent: #b45309;
    --warn-border: #fcd34d;

    --info-bg: #dbeafe;
    --info-fg: #1e40af;

    --bytes-bg: #f3e8ff;
    --bytes-fg: #6b21a8;

    --neutral-bg: #e5e7eb;
    --neutral-fg: #1f2937;

    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
  }

  *, *::before, *::after { box-sizing: border-box; }

  html { scroll-behavior: smooth; }

  body {
    margin: 0;
    background: var(--canvas);
    color: var(--ink);
    font-family: var(--sans);
    font-size: 14.5px;
    line-height: 1.52;
    font-variant-numeric: tabular-nums;
    -webkit-font-smoothing: antialiased;
  }

  :is(a, button, input, summary):focus-visible {
    outline: 2px solid var(--mod-accent);
    outline-offset: 2px;
  }

  /* Top header bar (non-sticky so full-height timelines never overlap) */
  .topbar {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    border-radius: 0;
  }
  .topbar-inner {
    max-width: 1280px;
    margin: 0 auto;
    padding: 12px 28px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }
  .brand {
    display: flex;
    align-items: baseline;
    gap: 12px;
    flex-wrap: wrap;
  }
  .brand h1 {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--ink);
  }
  .brand-sub {
    font-size: 13.5px;
    color: var(--muted);
  }
  .nav-links {
    display: flex;
    align-items: center;
    gap: 18px;
    flex-wrap: wrap;
  }
  .nav-links a {
    color: var(--muted);
    text-decoration: none;
    font-size: 13.5px;
    font-weight: 600;
  }
  .nav-links a:hover {
    color: var(--ink);
    text-decoration: underline;
    text-underline-offset: 4px;
  }

  /* Main layout */
  .container {
    max-width: 1280px;
    margin: 0 auto;
    padding: 24px 28px 72px;
  }

  /* Metadata strip */
  .meta-strip {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 0;
    margin-bottom: 28px;
  }
  .meta-cell {
    padding: 12px 16px;
    border-right: 1px solid var(--border-subtle);
    border-radius: 0;
  }
  .meta-cell:last-child { border-right: 0; }
  .meta-label {
    font-size: 11.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--faint);
    margin-bottom: 3px;
  }
  .meta-value {
    font-family: var(--mono);
    font-size: 13.5px;
    font-weight: 600;
    color: var(--ink);
    word-break: break-word;
  }

  /* Section headings */
  .section-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    margin: 32px 0 12px;
    scroll-margin-top: 68px;
  }
  .section-head:first-of-type { margin-top: 0; }
  .section-head h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 700;
    letter-spacing: -0.015em;
    color: var(--ink);
  }
  .section-note {
    font-size: 13px;
    color: var(--muted);
  }

  /* Panels — crisp square hairline architecture */
  .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 0;
    margin-bottom: 18px;
  }
  .panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 14px 18px;
    border-bottom: 1px solid var(--border);
    border-radius: 0;
  }
  .panel-head-left {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .panel-head h3 {
    margin: 0;
    font-size: 15.5px;
    font-weight: 700;
    color: var(--ink);
    font-family: var(--mono);
  }
  .panel-body { padding: 16px 18px; }

  /* Borderless pills, badges, delta pills, dots (ZERO borders) */
  .pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border: 0;
    border-radius: 3px;
    font-size: 12px;
    font-weight: 700;
    line-height: 1.4;
    white-space: nowrap;
  }
  .pill-pass { background: var(--pass-bg); color: var(--pass-fg); }
  .pill-fail { background: var(--fail-bg); color: var(--fail-fg); }
  .pill-muted { background: var(--surface-subtle); color: var(--ink-2); font-weight: 600; }
  .pill-warn { background: var(--warn-bg); color: var(--warn-fg); }
  .pill-info { background: var(--info-bg); color: var(--info-fg); }
  .pill-mod { background: var(--mod-bg); color: var(--mod-fg); }
  .pill-bytes { background: var(--bytes-bg); color: var(--bytes-fg); font-family: var(--mono); }
  .pill-req { background: var(--neutral-bg); color: var(--ink); font-family: var(--mono); }
  .pill-arm { background: var(--neutral-bg); color: var(--ink-2); letter-spacing: 0.03em; }
  .pill-arm-vanilla, .pill-arm-p0-stock, .pill-arm-t0-none, .pill-arm-rule-disabled { background: var(--neutral-bg); color: var(--ink-2); letter-spacing: 0.03em; }
  .pill-arm-profiled, .pill-arm-p2-default-pack, .pill-arm-t2-trigger, .pill-arm-rule-enabled { background: var(--mod-bg); color: var(--mod-fg); letter-spacing: 0.03em; }
  .pill-arm-shadow, .pill-arm-t4-yoked-reminder, .pill-arm-rule-silent { background: var(--warn-bg); color: var(--warn-fg); letter-spacing: 0.03em; }
  .pill-arm-t1-upfront, .pill-arm-p1-rules-only { background: var(--info-bg); color: var(--info-fg); letter-spacing: 0.03em; }
  .pill-arm-t3-upfront-trigger, .pill-arm-t2-live-facts { background: var(--bytes-bg); color: var(--bytes-fg); letter-spacing: 0.03em; }
  .pill-arm-p3-frontier { background: var(--pass-bg); color: var(--pass-fg); letter-spacing: 0.03em; }

  .delta-pill {
    display: inline-flex;
    align-items: center;
    padding: 3px 9px;
    border: 0;
    border-radius: 3px;
    font-family: var(--mono);
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1.35;
    white-space: nowrap;
  }
  .delta-good { background: var(--pass-bg); color: var(--pass-fg); }
  .delta-bad { background: var(--fail-bg); color: var(--fail-fg); }
  .delta-info { background: var(--mod-bg); color: var(--mod-fg); }
  .delta-neutral { background: var(--surface-subtle); color: var(--muted); }

  .badge-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border: 0;
    border-radius: 3px;
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 600;
    line-height: 1.45;
  }
  .badge-mod { background: var(--mod-bg); color: var(--mod-fg); }
  .badge-refusal { background: var(--refusal-bg); color: var(--refusal-fg); }
  .badge-shadow { background: var(--warn-bg); color: var(--warn-fg); }
  .badge-artifact { background: var(--surface-subtle); color: var(--ink-2); }
  .pill-timeout { background: var(--refusal-bg); color: var(--refusal-fg); font-family: var(--mono); }
  .stage-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 10px;
  }
  .stage-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 9px;
    border: 1px solid var(--border);
    border-radius: 0;
    background: var(--surface-subtle);
    font-family: var(--mono);
    font-size: 12px;
    color: var(--ink-2);
  }
  .stage-chip-timeout {
    border-color: var(--refusal-border);
    background: var(--refusal-soft);
    color: var(--refusal-fg);
  }
  .stage-chip-skipped {
    border-style: dashed;
    color: var(--muted);
  }
  .mod-callout.mod-artifact {
    border-color: var(--border);
    border-left-color: var(--faint);
    background: var(--surface-hover);
  }

  .dot {
    width: 8px;
    height: 8px;
    border: 0;
    border-radius: 50%;
    display: inline-block;
    flex-shrink: 0;
  }
  .dot-pass { background: var(--pass-dot); }
  .dot-fail { background: var(--fail-dot); }

  .text-pass { color: var(--pass-fg); }
  .text-fail { color: var(--fail-fg); }
  .muted-note { color: var(--muted); font-size: 13px; }
  code, pre, .code-block, .diff-view, .tool-args-inline, .tool-detail-pre { font-variant-ligatures: none; }
  code { font-family: var(--mono); font-size: 13px; color: var(--ink); }

  /* Scoreboard Table */
  .table-scroll { overflow-x: auto; }
  .scoreboard-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 14px;
  }
  .scoreboard-table th,
  .scoreboard-table td {
    padding: 12px 18px;
    border-bottom: 1px solid var(--border-subtle);
    border-radius: 0;
    text-align: left;
    vertical-align: middle;
  }
  .scoreboard-table thead th {
    background: var(--surface-subtle);
    border-bottom: 1px solid var(--border);
    font-size: 12.5px;
    font-weight: 700;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    white-space: nowrap;
  }
  .scoreboard-table tbody tr:hover { background: var(--surface-hover); }
  .scoreboard-table tbody tr:last-child th,
  .scoreboard-table tbody tr:last-child td { border-bottom: 0; }
  .num-col { text-align: right !important; white-space: nowrap; }
  .mono-val { font-family: var(--mono); font-size: 14px; color: var(--ink); }
  .cell-sub { font-size: 12.5px; font-weight: 500; color: var(--muted); }
  .th-sub { font-weight: 500; text-transform: none; letter-spacing: 0; color: var(--faint); }
  .arm-col-head {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }
  .arm-col-runs {
    font-size: 12px;
    font-weight: 500;
    text-transform: none;
    letter-spacing: 0;
    color: var(--muted);
  }
  .metric-name { font-weight: 700; color: var(--ink); font-size: 14px; }
  .metric-hint { font-size: 12.5px; font-weight: 400; color: var(--muted); margin-top: 1px; }

  .activity-footer {
    border-top: 1px solid var(--border);
    border-radius: 0;
    padding: 14px 18px;
    background: var(--surface-hover);
  }
  .activity-title {
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--faint);
    margin-bottom: 10px;
  }
  .activity-list { display: grid; gap: 10px; }
  .activity-row {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
  }
  .activity-arm {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 190px;
  }
  .activity-meta {
    font-family: var(--mono);
    font-size: 12.5px;
    color: var(--muted);
  }
  .activity-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }

  /* Sticky Check Matrix */
  .matrix-scroll {
    overflow: auto;
    max-height: 540px;
  }
  .matrix-table,
  .data-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13.5px;
  }
  .matrix-table th,
  .matrix-table td,
  .data-table th,
  .data-table td {
    padding: 9px 14px;
    border-bottom: 1px solid var(--border-subtle);
    border-radius: 0;
    text-align: left;
    vertical-align: middle;
  }
  .matrix-table thead th,
  .data-table thead th {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--surface-subtle);
    border-bottom: 1px solid var(--border);
    font-size: 12.5px;
    font-weight: 700;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    white-space: nowrap;
  }
  .matrix-table tbody tr:hover,
  .data-table tbody tr:hover { background: var(--surface-hover); }
  .data-table tbody tr.row-fail { background: #fff8f8; }
  .matrix-table tfoot th,
  .matrix-table tfoot td {
    background: var(--surface-subtle);
    border-top: 1px solid var(--border);
    border-bottom: 0;
    font-family: var(--mono);
    font-size: 13.5px;
    padding: 11px 14px;
  }
  .req-col { width: 88px; white-space: nowrap; }
  .check-id-col { min-width: 220px; }
  .matrix-col-head,
  .matrix-cell,
  .matrix-total { text-align: center !important; }
  .matrix-btn {
    border: 0;
    border-radius: 3px;
    padding: 4px 12px;
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.02em;
    cursor: pointer;
    min-width: 68px;
    transition: filter 120ms ease;
  }
  .cell-pass .matrix-btn { background: var(--pass-bg); color: var(--pass-fg); }
  .cell-fail .matrix-btn { background: var(--fail-bg); color: var(--fail-fg); }
  .matrix-btn:hover { filter: brightness(0.93); }
  .cell-na { color: var(--faint); font-family: var(--mono); }

  .matrix-detail-banner {
    padding: 12px 18px;
    background: var(--surface-subtle);
    border-top: 1px solid var(--border);
    border-left: 3px solid var(--mod-accent);
    border-radius: 0;
    font-size: 13.5px;
    color: var(--ink);
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .matrix-detail-banner[hidden] { display: none; }

  /* Run Selector */
  .run-selector {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 14px;
  }
  .run-btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 9px 14px;
    border: 1px solid var(--border);
    border-radius: 0;
    background: var(--surface);
    color: var(--ink);
    font-family: var(--mono);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  .run-btn:hover {
    background: var(--surface-hover);
    border-color: var(--border-strong);
  }
  .run-btn.active {
    background: var(--ink);
    color: #ffffff;
    border-color: var(--ink);
  }
  .run-btn-score {
    font-size: 12px;
    font-weight: 500;
    color: var(--muted);
  }
  .run-btn.active .run-btn-score { color: #d1d5db; }

  /* Run Inspector Header */
  .run-meta-bar {
    padding: 16px 18px;
    border-bottom: 1px solid var(--border);
    border-radius: 0;
  }
  .run-meta-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
  }
  .run-meta-title {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .run-meta-name {
    font-family: var(--mono);
    font-size: 15px;
    font-weight: 700;
    color: var(--ink);
  }
  .run-meta-stats {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
    font-family: var(--mono);
    font-size: 13px;
    color: var(--ink);
  }
  .stat-k {
    font-family: var(--sans);
    font-size: 12.5px;
    color: var(--muted);
    margin-right: 3px;
  }

  /* Editorial Underline Subtabs */
  .subtabs {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 0 18px;
    border-bottom: 1px solid var(--border);
    border-radius: 0;
    background: var(--surface-hover);
  }
  .subtab-group {
    display: flex;
    align-items: stretch;
    gap: 4px;
  }
  .subtab {
    border: 0;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--muted);
    padding: 11px 14px;
    font-family: var(--sans);
    font-size: 13.5px;
    font-weight: 700;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-bottom: -1px;
  }
  .subtab:hover { color: var(--ink); }
  .subtab.active {
    color: var(--ink);
    border-bottom-color: var(--mod-accent);
  }
  .tab-count {
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 600;
    padding: 1px 6px;
    border: 0;
    border-radius: 3px;
    background: var(--surface-subtle);
    color: var(--muted);
  }
  .subtab.active .tab-count {
    background: var(--mod-bg);
    color: var(--mod-fg);
  }
  .timeline-controls {
    display: flex;
    align-items: center;
    gap: 16px;
    flex-wrap: wrap;
    padding: 8px 0;
  }
  .timeline-controls[hidden] { display: none; }
  .filter-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
    color: var(--muted);
    cursor: pointer;
    user-select: none;
  }
  .filter-toggle input {
    margin: 0;
    width: 15px;
    height: 15px;
    accent-color: var(--mod-accent);
    cursor: pointer;
  }
  .filter-toggle:hover { color: var(--ink); }

  .subtab-panel { display: none; }
  .subtab-panel.active { display: block; }
  .subtab-panel[data-panel="checks"],
  .subtab-panel[data-panel="patch"] { padding: 18px; }

  /* Turn Timeline — hairline-separated rows (no nested boxy frames) */
  .turn-list { display: block; }
  .turn-row {
    padding: 14px 18px;
    border-bottom: 1px solid var(--border-subtle);
    border-radius: 0;
    background: var(--surface);
  }
  .turn-row:last-child { border-bottom: 0; }
  .turn-row-mod {
    border-left: 3px solid var(--mod-accent);
    padding-left: 15px;
    background: var(--mod-soft);
  }
  .turn-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 10px;
  }
  .turn-title {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .turn-num {
    font-family: var(--mono);
    font-size: 13.5px;
    font-weight: 700;
    color: var(--ink);
  }
  .turn-usage {
    font-family: var(--mono);
    font-size: 12.5px;
    color: var(--muted);
  }

  /* Intervention Callout Cards */
  .mod-list {
    display: grid;
    gap: 8px;
    margin-bottom: 10px;
  }
  .mod-callout {
    padding: 10px 12px;
    border: 1px solid var(--mod-border);
    border-left: 3px solid var(--mod-accent);
    border-radius: 0;
    background: var(--surface);
  }
  .mod-callout.mod-refusal {
    border-color: var(--refusal-border);
    border-left-color: var(--refusal-accent);
    background: var(--refusal-soft);
  }
  .mod-callout.mod-shadow {
    border-color: var(--warn-border);
    border-left-color: var(--warn-accent);
    background: var(--warn-soft);
  }
  .mod-head {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .mod-target {
    font-size: 12.5px;
    color: var(--muted);
  }
  .mod-details { margin-top: 8px; }
  .mod-details summary {
    cursor: pointer;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--mod-fg);
  }
  .mod-callout.mod-refusal .mod-details summary { color: var(--refusal-fg); }

  /* Compact Scannable Tool Rows */
  .tool-list {
    list-style: none;
    margin: 0;
    padding: 0;
    border-top: 1px solid var(--border-subtle);
    border-radius: 0;
  }
  .tool-row {
    padding: 7px 0;
    border-bottom: 1px solid var(--border-subtle);
    border-radius: 0;
  }
  .tool-row:last-child { border-bottom: 0; padding-bottom: 0; }
  .tool-row-err {
    background: #fff5f5;
    padding: 7px 10px;
    margin-top: 4px;
    border-left: 3px solid var(--fail-dot);
  }
  .tool-row-main {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tool-disclosure { margin: 0; }
  .tool-summary {
    list-style: none;
    cursor: pointer;
    justify-content: space-between;
    align-items: center;
    flex-wrap: nowrap;
    gap: 12px;
  }
  .tool-summary::-webkit-details-marker { display: none; }
  .tool-summary:hover .tool-args-inline { color: var(--ink); }
  .tool-summary-left {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
    min-width: 0;
    flex: 1;
  }
  .tool-caret {
    flex-shrink: 0;
    font-family: var(--mono);
    font-size: 12px;
    color: var(--faint);
    padding-left: 6px;
  }
  .tool-caret::after { content: '+'; }
  .tool-disclosure[open] > .tool-summary .tool-caret::after { content: '−'; }
  .tool-name-tag {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border: 0;
    border-radius: 3px;
    background: var(--surface-subtle);
    color: var(--ink);
    font-family: var(--mono);
    font-size: 12.5px;
    font-weight: 700;
  }
  .tool-name-err {
    background: var(--fail-bg);
    color: var(--fail-fg);
  }
  .tool-args-inline {
    font-family: var(--mono);
    font-size: 13px;
    color: var(--ink-2);
    word-break: break-word;
  }
  .tool-detail-body {
    margin-top: 8px;
    padding: 8px 12px;
    background: var(--surface-subtle);
    border-left: 2px solid var(--border-strong);
    border-radius: 0;
  }
  .tool-detail-label {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--faint);
    margin: 6px 0 3px;
  }
  .tool-detail-label:first-child { margin-top: 0; }
  .tool-detail-pre {
    margin: 0;
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--ink);
    white-space: pre-wrap;
    word-break: break-word;
  }

  /* Light Editorial Code / Log Blocks */
  .section-sub {
    margin: 22px 0 8px;
    font-size: 12px;
    font-weight: 700;
    color: var(--faint);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .code-block {
    margin: 8px 0 0;
    padding: 12px 14px;
    background: var(--surface-subtle);
    color: var(--ink);
    border: 1px solid var(--border);
    border-radius: 0;
    font-family: var(--mono);
    font-size: 13px;
    line-height: 1.5;
    overflow-x: auto;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 460px;
  }

  /* Light Editorial Unified Diff Viewer */
  .diff-stats {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }
  .diff-view {
    border: 1px solid var(--border);
    border-radius: 0;
    overflow: auto;
    max-height: 620px;
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.5;
    background: var(--surface);
  }
  .diff-line { padding: 1px 12px; white-space: pre; }
  .diff-file {
    background: #e8edf3;
    color: var(--ink);
    font-weight: 700;
    padding: 6px 12px;
    border-top: 1px solid var(--border-strong);
    border-bottom: 1px solid var(--border);
    border-radius: 0;
    margin-top: 8px;
  }
  .diff-file:first-child { margin-top: 0; border-top: 0; }
  .diff-meta { background: var(--surface-hover); color: var(--muted); }
  .diff-hunk { background: #eff6ff; color: var(--info-fg); font-weight: 600; padding-top: 3px; padding-bottom: 3px; }
  .diff-add { background: #ecfdf5; color: var(--pass-fg); }
  .diff-del { background: #fff1f2; color: var(--fail-fg); }
  .diff-ctx { background: var(--surface); color: var(--ink-2); }

  .detail-cell {
    font-family: var(--mono);
    font-size: 12.5px;
    color: var(--ink-2);
    word-break: break-word;
  }
  .empty-state {
    padding: 24px 18px;
    text-align: center;
    color: var(--muted);
    background: var(--surface-hover);
    border: 1px dashed var(--border-strong);
    border-radius: 0;
    font-size: 13.5px;
  }

  @media (max-width: 760px) {
    .topbar-inner { padding: 12px 16px; }
    .container { padding: 18px 16px 56px; }
    .meta-cell { border-right: 0; border-bottom: 1px solid var(--border-subtle); }
    .meta-cell:last-child { border-bottom: 0; }
    .scoreboard-table th, .scoreboard-table td { padding: 10px 12px; }
    .run-meta-bar, .turn-row { padding: 12px 14px; }
    .subtabs { padding: 0 12px; }
  }
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <div class="brand">
      <h1>@pathguided/modulator</h1>
      <span class="brand-sub">A/B Behavioral Modulation Proof Report</span>
    </div>
    <nav class="nav-links" aria-label="Report sections">
      <a href="#scoreboard">Executive Summary</a>
      <a href="#matrix">Check Matrix</a>
      <a href="#inspector">Run Inspector</a>
    </nav>
  </div>
</header>

<main class="container">
  <section class="meta-strip" aria-label="Experiment metadata">
    <div class="meta-cell">
      <div class="meta-label">Model</div>
      <div class="meta-value">${escapeHtml(modelLabel)}</div>
    </div>
    <div class="meta-cell">
      <div class="meta-label">${escapeHtml(profileMetaTitle)}</div>
      <div class="meta-value">${escapeHtml(profileLabel)}</div>
    </div>
    <div class="meta-cell">
      <div class="meta-label">Coverage</div>
      <div class="meta-value">${data.tasks.length} task${data.tasks.length === 1 ? '' : 's'} · ${data.runs.length} run${data.runs.length === 1 ? '' : 's'}</div>
    </div>
    <div class="meta-cell">
      <div class="meta-label">Generated</div>
      <div class="meta-value">${escapeHtml(timestampUtc)}</div>
    </div>
  </section>

  <div class="section-head" id="scoreboard">
    <h2>Executive Summary</h2>
    <span class="section-note">Per-arm medians &amp; totals · green deltas indicate improvement</span>
  </div>
  ${renderScoreboardHtml(data)}
  ${renderStep5StudySummaryHtml(data)}

  <div class="section-head" id="matrix">
    <h2>Per-Requirement Check Matrix</h2>
    <span class="section-note">Sticky headers · pass/fail breakdown across every run</span>
  </div>
  ${renderCheckMatricesHtml(data)}

  <div class="section-head" id="inspector">
    <h2>Run Inspector &amp; Intervention Timeline</h2>
    <span class="section-note">Select a run to inspect turns, modulator injections, check logs, and unified diffs</span>
  </div>
  <div class="run-selector" id="run-selector">
    ${runButtonsHtml}
  </div>
  <section class="panel" id="run-inspector">
    ${renderRunInspectorInitialHtml(defaultRun)}
  </section>
</main>

<script id="ab-report-data" type="application/json">${embeddedData}</script>
<script>
(function () {
  var dataEl = document.getElementById('ab-report-data');
  if (!dataEl) return;
  var payload = JSON.parse(dataEl.textContent || '{}');
  var runs = Array.isArray(payload.runs) ? payload.runs : [];
  var byId = new Map(runs.map(function (r) { return [r.runId, r]; }));
  var state = {
    runId: payload.defaultRunId || (runs[0] ? runs[0].runId : null),
    subtab: 'timeline',
    interventionsOnly: false,
    expandTools: false
  };

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  function fmtDuration(ms) {
    var s = Math.round(Number(ms || 0) / 1000);
    if (s < 60) return s + 's';
    return Math.floor(s / 60) + 'm ' + (s % 60) + 's';
  }
  function fmtBytes(n) {
    var b = Number(n || 0);
    return b < 1024 ? b + ' B' : (b / 1024).toFixed(1) + ' KB';
  }
  function fmtNum(n) {
    return Number(n || 0).toLocaleString('en-US');
  }
  function fmtPct(share) {
    if (share == null || !isFinite(Number(share))) return '—';
    return (Number(share) * 100).toFixed(1) + '%';
  }
  function fmtStatusTag(run) {
    if (run.timedOut) {
      return 'TIMED OUT' + (run.cutoffStage ? ' (' + run.cutoffStage + ')' : '');
    }
    if (run.infraError) return 'INFRA';
    if (run.exitReason && run.exitReason !== 'completed') return String(run.exitReason).toUpperCase();
    return null;
  }
  function renderStages(phases) {
    if (!phases || typeof phases !== 'object') return '';
    var keys = ['build', 'review', 'repair'].filter(function (k) { return Boolean(phases[k]); });
    if (!keys.length) return '';
    return '<div class="stage-bar" aria-label="Per-stage timings">' + keys.map(function (k) {
      var p = phases[k];
      var label = k.charAt(0).toUpperCase() + k.slice(1);
      var cls = 'stage-chip';
      var detail;
      if (p.skipped) {
        cls = 'stage-chip stage-chip-skipped';
        detail = 'skipped (' + (p.skippedReason || 'n/a') + ')';
      } else if (p.timedOut) {
        cls = 'stage-chip stage-chip-timeout';
        detail = fmtDuration(p.wallMs) + ' · TIMEOUT';
      } else {
        detail = fmtDuration(p.wallMs) + ' · ' + p.turns + 't' + (p.costUsd ? ' · $' + Number(p.costUsd).toFixed(4) : '');
      }
      return '<span class="' + cls + '"><strong>' + esc(label) + '</strong> ' + esc(detail) + '</span>';
    }).join('') + '</div>';
  }
  function fmtCompactArg(argsPreview) {
    var s = String(argsPreview == null ? '' : argsPreview).trim();
    if (!s) return '';
    if (s.length <= 96) return s;
    return s.slice(0, 93) + '...';
  }
  function renderPatch(patchText) {
    if (!patchText || !patchText.trim()) {
      return '<div class="empty-state">No code diff captured for this run.</div>';
    }
    var lines = patchText.split('\\n');
    var added = 0, removed = 0, files = 0;
    var rows = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var cls = 'diff-ctx';
      if (line.indexOf('diff --git ') === 0) { cls = 'diff-file'; files++; }
      else if (line.indexOf('+++ ') === 0 || line.indexOf('--- ') === 0 || line.indexOf('index ') === 0 || line.indexOf('new file') === 0 || line.indexOf('deleted file') === 0) cls = 'diff-meta';
      else if (line.indexOf('@@ ') === 0) cls = 'diff-hunk';
      else if (line.indexOf('+') === 0) { cls = 'diff-add'; added++; }
      else if (line.indexOf('-') === 0) { cls = 'diff-del'; removed++; }
      rows.push('<div class="diff-line ' + cls + '">' + esc(line || ' ') + '</div>');
    }
    return '<div class="diff-stats">'
      + '<span class="pill pill-muted">' + (files || 1) + ' file' + (files === 1 ? '' : 's') + '</span>'
      + '<span class="pill pill-pass">+' + added + ' additions</span>'
      + '<span class="pill pill-fail">&minus;' + removed + ' deletions</span>'
      + '</div><div class="diff-view" role="region" aria-label="Candidate patch diff">' + rows.join('') + '</div>';
  }

  function renderRun(run) {
    var root = document.getElementById('run-inspector');
    if (!root) return;
    if (!run) {
      root.innerHTML = '<div class="empty-state">No runs available to inspect.</div>';
      return;
    }

    var actedKeys = Object.keys(run.acted || {}).sort();
    var artifactKeys = Object.keys(run.artifactRecords || {}).sort();
    var shadowKeys = Object.keys(run.wouldHaveFired || {}).sort();
    var badges = actedKeys.map(function (k) {
      return '<span class="badge badge-mod">' + esc(k) + ' &times;' + run.acted[k] + '</span>';
    }).concat(artifactKeys.map(function (k) {
      return '<span class="badge badge-artifact">' + esc(k) + ' &times;' + run.artifactRecords[k] + ' (artifact)</span>';
    })).concat(shadowKeys.map(function (k) {
      return '<span class="badge badge-shadow">' + esc(k) + ' &times;' + run.wouldHaveFired[k] + ' (shadow)</span>';
    })).join('');
    var statusTag = fmtStatusTag(run);
    var runInjected = run.injectedBytes != null ? run.injectedBytes : (run.timeline ? run.timeline.totalInjectedBytes : 0);
    var runStartInjected = run.startInjectedBytes != null ? run.startInjectedBytes : (run.timeline ? run.timeline.startInjectedBytes : 0);
    var runMidInjected = run.midSessionInjectedBytes != null ? run.midSessionInjectedBytes : (run.timeline ? run.timeline.midSessionInjectedBytes : 0);

    var turns = (run.timeline && run.timeline.turns) ? run.timeline.turns : [];
    var filteredTurns = state.interventionsOnly
      ? turns.filter(function (t) { return t.interventions && t.interventions.length > 0; })
      : turns;

    var turnsHtml = filteredTurns.length === 0
      ? '<div style="padding:18px"><div class="empty-state">' + (state.interventionsOnly ? 'No modulator interventions fired in this run.' : 'No JSONL events captured for this run.') + '</div></div>'
      : '<div class="turn-list">' + filteredTurns.map(function (t) {
          var hasMod = t.interventions && t.interventions.length > 0;
          var modHtml = !hasMod ? '' : '<div class="mod-list">' + t.interventions.map(function (iv) {
            var isRefusal = iv.action === 'block' || iv.action === 'refuse_completion';
            var cardCls = iv.shadow ? 'mod-shadow' : (iv.isArtifact ? 'mod-artifact' : (isRefusal ? 'mod-refusal' : 'mod-active'));
            var badgeCls = iv.shadow ? 'badge-shadow' : (iv.isArtifact ? 'badge-artifact' : (isRefusal ? 'badge-refusal' : 'badge-mod'));
            return '<div class="mod-callout ' + cardCls + '">'
              + '<div class="mod-head">'
              + '<span class="badge ' + badgeCls + '">' + esc(iv.ruleId) + '</span>'
              + '<span class="pill pill-muted">' + esc(iv.action) + '</span>'
              + (iv.isArtifact ? '<span class="pill pill-muted">artifact record</span>' : '<span class="pill pill-bytes">' + esc(fmtBytes(iv.bytes)) + ' injected</span>')
              + (iv.toolName ? '<span class="mod-target">on <code>' + esc(iv.toolName) + '</code></span>' : '')
              + '</div>'
              + (iv.text ? '<details class="mod-details"><summary>Inspect injected text (' + esc(fmtBytes(iv.bytes)) + ')</summary><pre class="code-block">' + esc(iv.text) + '</pre></details>' : '')
              + '</div>';
          }).join('') + '</div>';

          var callsHtml = !t.toolCalls || t.toolCalls.length === 0
            ? '<div class="muted-note">No tool calls in this turn.</div>'
            : '<ul class="tool-list">' + t.toolCalls.map(function (tc) {
                var compactArg = fmtCompactArg(tc.argsPreview);
                var longArgs = Boolean(tc.argsPreview && tc.argsPreview.length > 96);
                var needsDetails = Boolean(tc.resultPreview) || longArgs;
                var openAttr = (tc.isError || state.expandTools) ? ' open' : '';
                var mainHtml = '<span class="tool-name-tag' + (tc.isError ? ' tool-name-err' : '') + '">' + esc(tc.name) + '</span>'
                  + (tc.isError ? '<span class="pill pill-fail">error</span>' : '')
                  + (compactArg ? '<code class="tool-args-inline" title="' + esc(tc.argsPreview) + '">' + esc(compactArg) + '</code>' : '<span class="muted-note">(no args)</span>');
                if (!needsDetails) {
                  return '<li class="tool-row' + (tc.isError ? ' tool-row-err' : '') + '"><div class="tool-row-main">' + mainHtml + '</div></li>';
                }
                return '<li class="tool-row' + (tc.isError ? ' tool-row-err' : '') + '">'
                  + '<details class="tool-disclosure"' + openAttr + '>'
                  + '<summary class="tool-row-main tool-summary"><span class="tool-summary-left">' + mainHtml + '</span><span class="tool-caret" aria-hidden="true"></span></summary>'
                  + '<div class="tool-detail-body">'
                  + (longArgs ? '<div class="tool-detail-label">Arguments</div><pre class="tool-detail-pre">' + esc(tc.argsPreview) + '</pre>' : '')
                  + (tc.resultPreview ? '<div class="tool-detail-label">Result preview</div><pre class="tool-detail-pre">' + esc(tc.resultPreview) + '</pre>' : '')
                  + '</div></details></li>';
              }).join('') + '</ul>';

          return '<article class="turn-row' + (hasMod ? ' turn-row-mod' : '') + '">'
            + '<header class="turn-head">'
            + '<div class="turn-title"><span class="turn-num">Turn ' + t.turn + '</span>'
            + '<span class="pill pill-muted">' + t.toolCalls.length + ' tool call' + (t.toolCalls.length === 1 ? '' : 's') + '</span>'
            + (t.singleCall ? '<span class="pill pill-warn">single-call</span>' : (t.toolCalls.length >= 2 ? '<span class="pill pill-info">parallel</span>' : ''))
            + (hasMod ? '<span class="pill pill-mod">' + t.interventions.length + ' intervention' + (t.interventions.length === 1 ? '' : 's') + ' &middot; ' + esc(fmtBytes(t.injectedBytes)) + '</span>' : '')
            + '</div>'
            + '<div class="turn-usage">in ' + esc(fmtNum(t.usage.input)) + ' &middot; out ' + esc(fmtNum(t.usage.output)) + (t.usage.costUsd ? ' &middot; $' + Number(t.usage.costUsd).toFixed(4) : '') + '</div>'
            + '</header>'
            + modHtml + callsHtml + '</article>';
        }).join('') + '</div>';

    var checksHtml = !run.checks || run.checks.length === 0
      ? '<div class="empty-state">No structured check-report.json recorded for this run.</div>'
      : '<div class="table-scroll"><table class="data-table"><thead><tr><th>Req</th><th>Check ID</th><th>Status</th><th>Detail</th></tr></thead><tbody>'
        + run.checks.map(function (c) {
            return '<tr class="' + (c.ok ? '' : 'row-fail') + '"><td><span class="pill pill-req">' + esc(c.req) + '</span></td>'
              + '<td><code>' + esc(c.id) + '</code></td>'
              + '<td><span class="pill ' + (c.ok ? 'pill-pass' : 'pill-fail') + '">' + (c.ok ? 'PASS' : 'FAIL') + '</span></td>'
              + '<td class="detail-cell">' + esc(c.detail || '—') + '</td></tr>';
          }).join('')
        + '</tbody></table></div>';

    root.innerHTML = ''
      + '<div class="run-meta-bar">'
      + '<div class="run-meta-top">'
      + '<div class="run-meta-title">'
      + '<span class="pill ' + (run.pass ? 'pill-pass' : 'pill-fail') + '">' + (run.pass ? 'PASS' : 'FAIL') + '</span>'
      + (statusTag ? '<span class="pill pill-timeout">' + esc(statusTag) + '</span>' : '')
      + '<strong class="run-meta-name">' + esc(run.task) + ' / ' + esc(run.label) + '</strong>'
      + '<span class="pill pill-arm pill-arm-' + esc(run.arm) + '">' + esc(run.arm) + '</span>'
      + (run.checksTotal > 0 ? '<span class="pill pill-muted">' + run.checksPassed + '/' + run.checksTotal + ' checks</span>' : '')
      + '</div>'
      + '<div class="run-meta-stats">'
      + '<span><span class="stat-k">Wall</span> <strong>' + esc(fmtDuration(run.wallMs)) + '</strong></span>'
      + '<span><span class="stat-k">Turns</span> <strong>' + run.turns + '</strong></span>'
      + '<span><span class="stat-k">Tool Calls</span> <strong>' + run.toolCalls + '</strong></span>'
      + '<span><span class="stat-k">Cache Hit</span> <strong>' + esc(fmtPct(run.cacheHitShare)) + '</strong></span>'
      + '<span><span class="stat-k">Tokens</span> <strong>' + esc(fmtNum(run.inputTokens)) + ' in / ' + esc(fmtNum(run.cacheReadTokens)) + ' cr / ' + esc(fmtNum(run.outputTokens)) + ' out</strong></span>'
      + '<span><span class="stat-k">Cost</span> <strong>' + (run.costIncomplete ? 'Unavailable' : '$' + Number(run.costUsd || 0).toFixed(4)) + '</strong></span>'
      + '<span><span class="stat-k">Injected</span> <strong>' + esc(fmtBytes(runInjected)) + '</strong>' + (runInjected > 0 ? ' <span class="cell-sub">(' + esc(fmtBytes(runStartInjected)) + ' start &middot; ' + esc(fmtBytes(runMidInjected)) + ' mid)</span>' : '') + '</span>'
      + '</div>'
      + '</div>'
      + renderStages(run.phases)
      + (badges ? '<div class="badge-row">' + badges + '</div>' : '')
      + '</div>'
      + '<div class="subtabs" role="tablist" aria-label="Run inspector views">'
      + '<div class="subtab-group">'
      + '<button type="button" class="subtab' + (state.subtab === 'timeline' ? ' active' : '') + '" role="tab" aria-selected="' + (state.subtab === 'timeline' ? 'true' : 'false') + '" data-subtab="timeline">Timeline <span class="tab-count">' + turns.length + '</span></button>'
      + '<button type="button" class="subtab' + (state.subtab === 'checks' ? ' active' : '') + '" role="tab" aria-selected="' + (state.subtab === 'checks' ? 'true' : 'false') + '" data-subtab="checks">Check Log' + (run.checksTotal ? ' <span class="tab-count">' + run.checksPassed + '/' + run.checksTotal + '</span>' : '') + '</button>'
      + '<button type="button" class="subtab' + (state.subtab === 'patch' ? ' active' : '') + '" role="tab" aria-selected="' + (state.subtab === 'patch' ? 'true' : 'false') + '" data-subtab="patch">Diff Patch</button>'
      + '</div>'
      + '<div class="timeline-controls" id="timeline-controls"' + (state.subtab !== 'timeline' ? ' hidden' : '') + '>'
      + '<label class="filter-toggle"><input type="checkbox" id="filter-interventions-only"' + (state.interventionsOnly ? ' checked' : '') + ' /><span>Interventions only</span></label>'
      + '<label class="filter-toggle"><input type="checkbox" id="toggle-expand-tools"' + (state.expandTools ? ' checked' : '') + ' /><span>Expand tool details</span></label>'
      + '</div>'
      + '</div>'
      + '<div class="subtab-panel' + (state.subtab === 'timeline' ? ' active' : '') + '" data-panel="timeline">' + turnsHtml + '</div>'
      + '<div class="subtab-panel' + (state.subtab === 'checks' ? ' active' : '') + '" data-panel="checks">' + checksHtml + '<h4 class="section-sub">Raw check.log</h4><pre class="code-block">' + esc(run.checkLog || '(empty check.log)') + '</pre></div>'
      + '<div class="subtab-panel' + (state.subtab === 'patch' ? ' active' : '') + '" data-panel="patch">' + renderPatch(run.candidatePatch) + '</div>';

    bindInspectorControls();
  }

  function bindInspectorControls() {
    var root = document.getElementById('run-inspector');
    if (!root) return;
    root.querySelectorAll('.subtab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.subtab = btn.getAttribute('data-subtab') || 'timeline';
        renderRun(byId.get(state.runId));
      });
    });
    var toggle = root.querySelector('#filter-interventions-only');
    if (toggle) {
      toggle.addEventListener('change', function () {
        state.interventionsOnly = Boolean(toggle.checked);
        renderRun(byId.get(state.runId));
      });
    }
    var expandToggle = root.querySelector('#toggle-expand-tools');
    if (expandToggle) {
      expandToggle.addEventListener('change', function () {
        state.expandTools = Boolean(expandToggle.checked);
        renderRun(byId.get(state.runId));
      });
    }
  }

  function selectRun(runId, subtab) {
    if (!byId.has(runId)) return;
    state.runId = runId;
    if (subtab) state.subtab = subtab;
    document.querySelectorAll('#run-selector .run-btn').forEach(function (btn) {
      var active = btn.getAttribute('data-run-id') === runId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    renderRun(byId.get(runId));
  }

  document.querySelectorAll('#run-selector .run-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      selectRun(btn.getAttribute('data-run-id'));
    });
  });

  document.querySelectorAll('.matrix-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var runId = btn.getAttribute('data-run-id');
      var req = btn.getAttribute('data-check-req');
      var id = btn.getAttribute('data-check-id');
      var ok = btn.getAttribute('data-check-ok') === '1';
      var detail = btn.getAttribute('data-check-detail') || '(no extra detail)';
      var card = btn.closest('.matrix-card');
      var banner = card ? card.querySelector('.matrix-detail-banner') : null;
      if (banner) {
        banner.hidden = false;
        banner.innerHTML = '<span class="pill ' + (ok ? 'pill-pass' : 'pill-fail') + '">' + (ok ? 'PASS' : 'FAIL') + '</span> '
          + '<strong>' + esc(runId) + '</strong> &middot; <span class="pill pill-req">' + esc(req) + '</span> <code>' + esc(id) + '</code>: '
          + '<span>' + esc(detail) + '</span>';
      }
      selectRun(runId, 'checks');
    });
  });

  bindInspectorControls();
})();
</script>
</body>
</html>
`;
}

/**
 * Load an `ab.mjs` output directory and write a standalone HTML report to `outPath`.
 */
export function generateAbHtmlReport(outDir, outPath = join(resolve(outDir), 'report.html')) {
  const data = loadAbRunData(outDir);
  if (data.runs.length === 0) {
    throw new Error(`No result.json files under ${resolve(outDir)}`);
  }
  const html = renderAbReportHtml(data);
  const absOut = resolve(outPath);
  mkdirSync(dirname(absOut), { recursive: true });
  writeFileSync(absOut, html, 'utf8');
  return { outPath: absOut, data, html };
}

const VISUALIZE_USAGE = `Usage:
  node scripts/visualize-ab.mjs <out-dir> [--out <report.html>]

Options:
  --out PATH    Destination HTML file (default: <out-dir>/report.html)
  -h, --help    Show this help text`;

function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(VISUALIZE_USAGE);
    process.exit(0);
  }
  const inDir = positionals[0];
  if (!inDir) {
    console.error(`Missing <out-dir>.\n\n${VISUALIZE_USAGE}`);
    process.exit(1);
  }
  const absInDir = resolve(inDir);
  const outPath = values.out ? resolve(values.out) : join(absInDir, 'report.html');
  const { outPath: written, data } = generateAbHtmlReport(absInDir, outPath);
  console.log(`Wrote A/B HTML report (${data.runs.length} runs) to ${written}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  main();
}
