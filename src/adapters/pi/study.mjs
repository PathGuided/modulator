// Private, per-stage observations for the development A/B runner. The general
// record store intentionally omits message text and individual review usage.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, constants, copyFileSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { resolveQuietBuildDisabledRules } from '../../config/builtin-guards.mjs';
import { findingsToAnswer } from './isolated-review.mjs';
import { checkoutRoot, isPathOutsideCheckout } from './observations.mjs';

const F0_GIT_TIMEOUT_MS = 30_000;
const F0_GIT_MAX_BUFFER = 32 * 1024 * 1024;
const SAFE_SUMMARY_TOKEN_RE = /^[A-Za-z0-9_.:/-]{1,80}$/;

function sanitizeSummaryToken(value, fallback = null) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return SAFE_SUMMARY_TOKEN_RE.test(trimmed) ? trimmed : fallback;
}

function summarizeUnresolvedChecks(result) {
  const rawGaps = Array.isArray(result?.unresolvedChecks)
    ? result.unresolvedChecks
    : Array.isArray(result?.decision?.remaining_gaps)
      ? result.decision.remaining_gaps
      : [];
  const summarized = [];
  for (const gap of rawGaps) {
    if (!gap) continue;
    const rawBlocks = gap.blocksReview ?? gap.blocks_review;
    if (rawBlocks === false) continue;
    const ruleId = sanitizeSummaryToken(gap.ruleId ?? gap.rule_id);
    if (!ruleId) continue;
    summarized.push({
      rule_id: ruleId,
      reason: sanitizeSummaryToken(gap.reason, 'retry_limit_exhausted'),
      blocks_review: typeof rawBlocks === 'boolean' ? rawBlocks : null,
    });
  }
  return summarized;
}

/**
 * Path of the pack that the A/B runner compares, or null. The runner keeps it outside the working
 * copy. Delete the file after loading it: the model can print this variable.
 */
export function studyCandidatePack(env = process.env) {
  return (env.PI_MODULATOR_AB_STAGE && env.PI_MODULATOR_AB_CANDIDATE_PACK) || null;
}

/**
 * Export a unified binary patch (`f0.patch`) of the builder's working tree (including commits made
 * since `baseSha` and untracked non-ignored files) into `stateDir` without touching or locking the
 * checkout's own `.git/index`.
 */
export function captureStudyPreFinishPatch({ cwd, stateDir, baseSha = null, patchName = 'f0.patch' }) {
  if (!cwd || !stateDir || !isPathOutsideCheckout(stateDir, cwd)) {
    return { ok: false, error: 'State directory must be outside checkout' };
  }
  if (basename(patchName) !== patchName) return { ok: false, error: 'Expected a patch filename' };
  const cleanEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  Object.assign(cleanEnv, {
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
  });
  let tmpDir;
  const git = (dir, args, extraEnv = {}, binary = false) =>
    execFileSync('git', args, {
      cwd: dir,
      env: { ...cleanEnv, ...extraEnv },
      encoding: binary ? 'buffer' : 'utf8',
      timeout: F0_GIT_TIMEOUT_MS,
      maxBuffer: F0_GIT_MAX_BUFFER,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

  try {
    const root = git(cwd, ['rev-parse', '--show-toplevel']).replace(/\n$/, '');
    if (!isPathOutsideCheckout(stateDir, root)) {
      return { ok: false, error: 'State directory must be outside checkout' };
    }
    const base = (baseSha && baseSha.trim()) || git(root, ['rev-parse', 'HEAD']).trim();
    tmpDir = mkdtempSync(join(stateDir, '.f0-idx-'));
    const tmpIndex = join(tmpDir, 'index');
    const indexEnv = { GIT_INDEX_FILE: tmpIndex };
    // Start from the checkout's index so Git can skip unchanged files. Hashing every file can
    // exceed the time limit in a large repository.
    const indexPath = resolve(root, git(root, ['rev-parse', '--git-path', 'index']).replace(/\n$/, ''));
    const indexStat = statSync(indexPath, { throwIfNoEntry: false });
    if (indexStat) {
      copyFileSync(indexPath, tmpIndex);
      // Git re-reads files changed at or after the index's own timestamp. A newer copy would miss
      // same-size edits made in that second.
      const seconds = Math.floor(indexStat.mtimeMs / 1000);
      utimesSync(tmpIndex, seconds, seconds);
    }
    git(root, ['read-tree', '--reset', base], indexEnv);
    git(root, ['add', '-A', '--', '.', ':(exclude).modulator'], indexEnv);
    const patchBuf = git(
      root,
      ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--binary', base, '--'],
      indexEnv,
      true,
    );
    const destPath = join(stateDir, patchName);
    writeFileSync(destPath, patchBuf, { mode: 0o600, flag: 'wx' });
    const sha256 = createHash('sha256').update(patchBuf).digest('hex');
    return { ok: true, path: patchName, baseSha: base, bytes: patchBuf.length, sha256 };
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err).slice(0, 500) };
  } finally {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function piStudyOptions({ stateDir, cwd, env = process.env, preset = 'default' }) {
  const stage = env.PI_MODULATOR_AB_STAGE;
  if (!stage) return null;
  if (!['build', 'review', 'repair'].includes(stage) || !cwd || !isPathOutsideCheckout(stateDir, checkoutRoot(cwd))) {
    throw new Error('Invalid study stage or state directory');
  }
  const normalizedPreset = typeof preset === 'string' ? preset.trim().toLowerCase() : '';
  const presetRaw = !normalizedPreset || normalizedPreset === 'default' ? null : normalizedPreset;
  if (presetRaw && presetRaw !== 'quiet') {
    throw new Error(`Invalid study preset "${preset}". Expected "default" or "quiet".`);
  }
  const arm = env.PI_MODULATOR_TIMING_ARM;
  const silentRuleIds = env.PI_MODULATOR_SILENT_RULES?.split(',').filter(Boolean) ?? [];
  let queue = [];
  if (arm === 't4-yoked-reminder') {
    const schedule = JSON.parse(readFileSync(env.PI_MODULATOR_YOKED_SCHEDULE, 'utf8'));
    queue = schedule.queue;
    if (!Array.isArray(queue) || queue.some(m => !m.rule_id || !m.text || !Number.isSafeInteger(m.due_turn) || m.due_turn < 1)) {
      throw new Error('Invalid yoked reminder queue');
    }
  }
  let lastTurn = null;
  let lastSubmittedRevision = null;
  let lastFinishRecordKey = null;
  let lastAuditDecisionKey = null;
  let appliedPresetLog = null;
  let f0Captured = false;
  let pendingReviewAudit = null;
  function log(row) {
    appendFileSync(join(stateDir, 'ab-' + stage + '.jsonl'), JSON.stringify(row) + '\n', {
      mode: 0o600, flag: constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW,
    });
  }
  return {
    preset: presetRaw,
    applyPreset({ packs = [], disabledRules = [], allowReviewCalls = true } = {}) {
      if (presetRaw !== 'quiet' || stage !== 'build') {
        return { disabledRules, allowReviewCalls };
      }
      const nextDisabled = resolveQuietBuildDisabledRules(packs, disabledRules);
      appliedPresetLog = {
        type: 'preset',
        preset: 'quiet',
        allow_review_calls: false,
        disabled_rules_count: nextDisabled.length,
        disabled_rules: nextDisabled,
      };
      return { disabledRules: nextDisabled, allowReviewCalls: false };
    },
    engine: {
      silentRuleIds, timingStudy: arm ? { arm, queue } : null,
    },
    activated() {
      log({ type: 'activated', ...(presetRaw ? { preset: presetRaw } : {}) });
      if (appliedPresetLog) log(appliedPresetLog);
    },
    hooks: {
      onEvent(event) {
        lastTurn = event.turn;
        const evGit = event.observations?.git;
        const evRev = evGit?.review_sha256 ?? evGit?.diff_sha256 ?? null;
        if (event.type === 'finish' && event.role === 'build' && event.finish_status === 'attempt' && evRev) {
          lastSubmittedRevision = evRev;
        }
        if (event.review_result && event.review_result.reviewer_session_id !== event.session_id) {
          const { reviewer_session_id, usage, verdict, findings } = event.review_result;
          const rawFindingsCount = findings?.length ?? 0;
          // The verdict was validated before the event shed its private finding details.
          const actionableFindingsCount = verdict === 'needs-fix' ? findingsToAnswer(event.review_result).length : 0;
          const auditMeta = pendingReviewAudit;
          pendingReviewAudit = null;
          log({
            type: 'review',
            reviewer_session_id,
            usage,
            verdict,
            findings: rawFindingsCount,
            raw_findings: rawFindingsCount,
            actionable_findings: actionableFindingsCount,
            submitted_revision: lastSubmittedRevision,
            verdict_revision: evRev ?? lastSubmittedRevision,
            ...(auditMeta ? auditMeta : {}),
            at: event.timestamp,
          });
        }
      },
      onReviewAudit({ guards = [], bytes = 0 } = {}) {
        pendingReviewAudit = {
          ...(pendingReviewAudit ?? {}),
          audit_guards: Array.isArray(guards) ? [...guards] : [],
          audit_bytes: Number.isFinite(bytes) ? Math.max(0, Math.floor(bytes)) : 0,
        };
      },
      onReviewTelemetry({ prepacked_diff = null, parallel_merge = null } = {}) {
        if (!prepacked_diff && !parallel_merge) return;
        pendingReviewAudit = {
          ...(pendingReviewAudit ?? {}),
          ...(prepacked_diff ? { prepacked_diff } : {}),
          ...(parallel_merge ? { parallel_merge } : {}),
        };
      },
      onFirstFinishAttempt({ cwd: finishCwd = cwd, baseSha = null, turn = lastTurn, leafId = null } = {}) {
        if (stage !== 'build' || f0Captured) return;
        f0Captured = true;
        // Reloading the extension creates new hooks for the same build.
        const snapshotPath = join(stateDir, 'f0-snapshot.json');
        if (lstatSync(snapshotPath, { throwIfNoEntry: false })) return;
        const snap = captureStudyPreFinishPatch({ cwd: finishCwd, stateDir, baseSha });
        const record = {
          turn,
          leaf_id: leafId,
          ok: snap.ok,
          ...(snap.ok
            ? { patch: snap.path, base_sha: snap.baseSha, bytes: snap.bytes, sha256: snap.sha256 }
            : { error: snap.error }),
        };
        writeFileSync(snapshotPath, JSON.stringify(record, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      },
      // The cost of these checks is otherwise only part of the build's total.
      onExtraCheck(check, result) {
        log({
          type: 'extra_check', check, model: result?.model ?? null, usage: result?.usage ?? null,
          found: result?.found ?? (result?.picks ?? result?.witnesses)?.length ?? null, skipped: result?.skipped ?? null,
          ...(check === 'witness replay' && result?.witnesses ? { invalid: result.invalid ?? 0 } : {}),
          ...(result?.classification ? { classification: result.classification } : {}),
          ...(result?.postRepairOutcome ? { post_repair: result.postRepairOutcome } : {}),
          ...(result?.parseError ? { parse_error: result.parseError } : {}),
        });
      },
      onAuditDecision(decision) {
        if (!decision || typeof decision !== 'object') return;
        const dedupKey = JSON.stringify([
          decision.guard ?? null,
          decision.recipient ?? null,
          decision.mode ?? null,
          decision.paths ?? [],
          decision.revision ?? null,
          decision.delivery_count ?? 0,
          Boolean(decision.eligible),
          Boolean(decision.delivered),
          decision.suppression_reason ?? null,
        ]);
        if (dedupKey === lastAuditDecisionKey) return;
        lastAuditDecisionKey = dedupKey;
        log({
          type: 'audit_decision',
          guard: decision.guard ?? 'unknown',
          turn: decision.turn ?? lastTurn,
          ...(decision.round != null ? { round: decision.round } : {}),
          recipient: decision.recipient ?? null,
          ...(decision.revision ? { revision: decision.revision } : {}),
          mode: decision.mode ?? null,
          ...(Array.isArray(decision.paths) && decision.paths.length > 0 ? { paths: decision.paths } : {}),
          delivery_count: decision.delivery_count ?? 0,
          eligible: Boolean(decision.eligible),
          delivered: Boolean(decision.delivered),
          ...(decision.suppression_reason ? { suppression_reason: decision.suppression_reason } : {}),
          at: new Date().toISOString(),
        });
      },
      // Why a build ended without a review appears nowhere else when it settles without the completion tool.
      onFinishResult(result) {
        const finalRev =
          result.event?.observations?.git?.review_sha256 ??
          result.event?.observations?.git?.diff_sha256 ??
          lastSubmittedRevision ??
          null;
        const isTerminalFinish = Boolean(result.accepted || result.stopped);
        const unresolvedChecks = isTerminalFinish ? summarizeUnresolvedChecks(result) : [];
        const verificationComplete = isTerminalFinish ? unresolvedChecks.length === 0 : null;
        const dedupKey = JSON.stringify([
          lastTurn,
          finalRev,
          Boolean(result.accepted),
          Boolean(result.stopped),
          result.hold ?? null,
          result.openFindings ?? null,
          verificationComplete,
          unresolvedChecks,
        ]);
        if (dedupKey === lastFinishRecordKey) return;
        lastFinishRecordKey = dedupKey;
        log({
          type: 'finish', turn: lastTurn, accepted: result.accepted,
          ...(finalRev ? { revision: finalRev } : {}),
          ...(result.stopped ? { stopped: true } : {}),
          ...(isTerminalFinish ? { verification_complete: verificationComplete } : {}),
          ...(unresolvedChecks.length > 0 ? { unresolved_checks: unresolvedChecks } : {}),
          ...(Array.isArray(result.openFindings) && result.openFindings.length > 0
            ? { open_findings: result.openFindings }
            : {}),
          repair_after: result.enteredRepairPhase ? result.reviewResult?.reviewer_session_id ?? null : null,
          skip_reason: result.reviewSkipReason ?? null,
          blocked_reason: result.reviewBlocked ? result.reason : null,
          ...(result.hold ? { hold: result.hold } : {}),
          ...(Array.isArray(result.ruleIds) && result.ruleIds.length > 0 ? { rule_ids: result.ruleIds } : {}),
          ...(result.verifierOutcome ? { verifier_outcome: result.verifierOutcome } : {}),
        });
      },
      onDelivery(event, actions, outcomes) {
        if (!arm) return;
        for (const action of actions) {
          if (action.action_type !== 'tell') continue;
          const outcome = outcomes.find(o => o.record_id === action.record_id);
          log({
            type: 'tell', rule_id: action.rule_id, text: action.message,
            source_turn: event.turn, source_seq: event.seq, status: outcome?.status ?? 'failed',
            bytes: outcome?.injected_bytes ?? 0,
          });
        }
      },
    },
  };
}
