// Local-only JSONL record store, retention pruning, explicit opt-in export with redaction,
// and data-flow disclosure (local storage vs model-provider inference) for Pi Modulator v2.
// Implements RecordSinkInterface (`write`, `readAll`) from `src/contracts/`.
// Pure Node >=22.19 ESM, zero external dependencies.

import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { validateEvent, validateRecord } from '../contracts/index.mjs';
import { canonicalizeRepoPath, defaultStateDir } from './trust-store.mjs';

const RE_URL_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

/**
 * Default local retention policy bounds (explicit pruning only).
 */
export const DEFAULT_RETENTION_POLICY = Object.freeze({
  maxAgeDays: 30,
  maxRecords: 10000,
});

/**
 * Built-in secret and credential redaction patterns applied during minimization/export.
 */
export const DEFAULT_REDACTION_PATTERNS = Object.freeze([
  Object.freeze({
    label: 'pem_private_key',
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  }),
  Object.freeze({
    label: 'openai_or_anthropic_api_key',
    regex: /\bsk-(?:ant-|proj-|or-v1-)?[A-Za-z0-9_-]{16,}\b/g,
  }),
  Object.freeze({
    label: 'github_token',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  }),
  Object.freeze({
    label: 'gitlab_token',
    regex: /\bglpat-[A-Za-z0-9_-]{16,}\b/g,
  }),
  Object.freeze({
    label: 'aws_access_key',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  }),
  Object.freeze({
    label: 'google_api_key',
    regex: /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  }),
  Object.freeze({
    label: 'slack_token',
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
  }),
  Object.freeze({
    label: 'jwt_token',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  }),
  Object.freeze({
    label: 'auth_header_token',
    regex: /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,
  }),
  Object.freeze({
    label: 'url_credentials',
    regex: /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/g,
    replacement: '$1[REDACTED_CREDENTIALS]@',
  }),
  Object.freeze({
    label: 'secret_assignment',
    regex: /(\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)\s*[:=]\s*["']?)([^\s"',;}{]{6,})(["']?)/gi,
    replacement: '$1[REDACTED]$3',
  }),
]);

/**
 * Default JSONL records directory inside the out-of-repo state directory.
 */
export function defaultRecordsDir(stateDir = defaultStateDir()) {
  return join(resolve(stateDir), 'records');
}

/**
 * Check whether `candidatePath` is equal to or nested inside `parentDir`.
 */
export function isPathInsideDir(candidatePath, parentDir) {
  const canonParent = canonicalizeRepoPath(parentDir);
  const canonCandidate = canonicalizeRepoPath(candidatePath);
  const rel = relative(canonParent, canonCandidate);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function compileExtraPatterns(extraPatterns = []) {
  const compiled = [];
  for (let i = 0; i < extraPatterns.length; i++) {
    const p = extraPatterns[i];
    if (p instanceof RegExp) {
      const flags = p.flags.includes('g') ? p.flags : `${p.flags}g`;
      compiled.push({ label: `custom_${i}`, regex: new RegExp(p.source, flags) });
    } else if (typeof p === 'string' && p.length > 0) {
      compiled.push({ label: `custom_${i}`, regex: new RegExp(p, 'g') });
    }
  }
  return compiled;
}

/**
 * Redact secrets and user-configured sensitive patterns from a text string.
 *
 * @param {string} text
 * @param {{ extraPatterns?: Array<string | RegExp>, replacement?: string }} [options]
 * @returns {{ text: string, redacted: boolean, matchCount: number, matchedLabels: string[] }}
 */
export function redactText(text, options = {}) {
  if (typeof text !== 'string') {
    return { text: '', redacted: false, matchCount: 0, matchedLabels: [] };
  }
  const replacement = typeof options.replacement === 'string' ? options.replacement : '[REDACTED]';
  const patterns = [...DEFAULT_REDACTION_PATTERNS, ...compileExtraPatterns(options.extraPatterns ?? [])];

  let out = text;
  let matchCount = 0;
  const matchedLabels = new Set();

  for (const pat of patterns) {
    pat.regex.lastIndex = 0;
    let foundInPattern = false;
    out = out.replace(pat.regex, (...args) => {
      matchCount++;
      foundInPattern = true;
      if (typeof pat.replacement === 'string') {
        // Support simple capture group templates ($1, $3)
        return pat.replacement.replace(/\$(\d+)/g, (_, idx) => args[Number(idx)] ?? '');
      }
      return replacement;
    });
    if (foundInPattern) matchedLabels.add(pat.label);
  }

  return {
    text: out,
    redacted: matchCount > 0,
    matchCount,
    matchedLabels: [...matchedLabels],
  };
}

function redactUnknownValue(value, options) {
  if (typeof value === 'string') {
    const res = redactText(value, options);
    return { value: res.text, changed: res.redacted, labels: res.matchedLabels };
  }
  if (Array.isArray(value)) {
    let changed = false;
    const labels = new Set();
    const mapped = value.map((item) => {
      const r = redactUnknownValue(item, options);
      if (r.changed) changed = true;
      r.labels.forEach((l) => labels.add(l));
      return r.value;
    });
    return { value: mapped, changed, labels: [...labels] };
  }
  if (value && typeof value === 'object') {
    let changed = false;
    const labels = new Set();
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const r = redactUnknownValue(v, options);
      if (r.changed) changed = true;
      r.labels.forEach((l) => labels.add(l));
      out[k] = r.value;
    }
    return { value: out, changed, labels: [...labels] };
  }
  return { value, changed: false, labels: [] };
}

/**
 * Redact and minimize an InterventionRecord for privacy-safe export or storage.
 * Whenever redaction or content stripping prevents exact replay, explicitly marks:
 *   `trace.redacted = true` and `trace.replayable = false`.
 *
 * @param {import('../contracts/types.mjs').InterventionRecord} record
 * @param {{
 *   stripFileExcerpts?: boolean,
 *   minimize?: boolean,
 *   extraPatterns?: Array<string | RegExp>,
 *   forceRedactedMarker?: boolean,
 * }} [options]
 * @returns {{ record: import('../contracts/types.mjs').InterventionRecord, redacted: boolean, fieldsModified: string[], matchedLabels: string[] }}
 */
export function redactRecord(record, options = {}) {
  const clone = structuredClone(record);
  const stripFileExcerpts = options.stripFileExcerpts !== false;
  const minimize = options.minimize !== false;
  const fieldsModified = [];
  const matchedLabels = new Set();

  if (typeof clone.delivery?.failure_reason === 'string') {
    const r = redactText(clone.delivery.failure_reason, options);
    if (r.redacted) {
      clone.delivery.failure_reason = r.text.trim().length > 0 ? r.text : '[REDACTED]';
      fieldsModified.push('delivery.failure_reason');
      r.matchedLabels.forEach((l) => matchedLabels.add(l));
    }
  }

  if (typeof clone.delivery?.stored_artifact_path === 'string') {
    if (stripFileExcerpts || minimize) {
      clone.delivery.stored_artifact_path = null;
      fieldsModified.push('delivery.stored_artifact_path');
      matchedLabels.add('artifact_path_minimized');
    } else {
      const r = redactText(clone.delivery.stored_artifact_path, options);
      if (r.redacted) {
        clone.delivery.stored_artifact_path = r.text;
        fieldsModified.push('delivery.stored_artifact_path');
        r.matchedLabels.forEach((l) => matchedLabels.add(l));
      }
    }
  }

  if (clone.delivery?.input_rewrite && typeof clone.delivery.input_rewrite.summary === 'string') {
    if (stripFileExcerpts && /excerpt|content|secret|token|key/i.test(clone.delivery.input_rewrite.summary)) {
      clone.delivery.input_rewrite.summary = '[REDACTED_INPUT_REWRITE]';
      fieldsModified.push('delivery.input_rewrite.summary');
      matchedLabels.add('input_rewrite_minimized');
    } else {
      const r = redactText(clone.delivery.input_rewrite.summary, options);
      if (r.redacted) {
        clone.delivery.input_rewrite.summary = r.text.trim().length > 0 ? r.text : '[REDACTED]';
        fieldsModified.push('delivery.input_rewrite.summary');
        r.matchedLabels.forEach((l) => matchedLabels.add(l));
      }
    }
  }

  if (typeof clone.response?.detail === 'string') {
    const r = redactText(clone.response.detail, options);
    if (r.redacted) {
      clone.response.detail = r.text;
      fieldsModified.push('response.detail');
      r.matchedLabels.forEach((l) => matchedLabels.add(l));
    }
  }

  const wasRedacted =
    fieldsModified.length > 0 || options.forceRedactedMarker === true || clone.trace?.redacted === true;

  if (wasRedacted) {
    clone.trace.redacted = true;
    clone.trace.replayable = false;
    if (clone.trace.incomplete === true) {
      const reasons = new Set(clone.trace.incomplete_reasons ?? []);
      reasons.add('redacted');
      clone.trace.incomplete_reasons = [...reasons];
    }
  }

  const check = validateRecord(clone);
  if (!check.ok) {
    throw new Error(`Redacted record failed schema validation: ${check.errors.join('; ')}`);
  }

  return {
    record: clone,
    redacted: wasRedacted,
    fieldsModified,
    matchedLabels: [...matchedLabels],
  };
}

/**
 * Redact and minimize a ModulatorEvent (stripping secrets, raw file excerpts, and
 * tool inputs/outputs) and explicitly mark `event.redacted = true` when exact replay is prevented.
 */
export function redactEvent(event, options = {}) {
  const clone = structuredClone(event);
  const stripFileExcerpts = options.stripFileExcerpts !== false;
  const fieldsModified = [];
  const matchedLabels = new Set();

  if (typeof clone.output_excerpt === 'string') {
    if (stripFileExcerpts) {
      clone.output_excerpt = '[REDACTED_OUTPUT_EXCERPT]';
      fieldsModified.push('output_excerpt');
      matchedLabels.add('output_excerpt_stripped');
    } else {
      const r = redactText(clone.output_excerpt, options);
      if (r.redacted) {
        clone.output_excerpt = r.text;
        fieldsModified.push('output_excerpt');
        r.matchedLabels.forEach((l) => matchedLabels.add(l));
      }
    }
  }

  for (const field of ['command', 'reason']) {
    if (typeof clone[field] === 'string') {
      const r = redactText(clone[field], options);
      if (r.redacted) {
        clone[field] = r.text;
        fieldsModified.push(field);
        r.matchedLabels.forEach((l) => matchedLabels.add(l));
      }
    }
  }

  if (clone.input && typeof clone.input === 'object') {
    const r = redactUnknownValue(clone.input, options);
    if (r.changed) {
      clone.input = r.value;
      fieldsModified.push('input');
      r.labels.forEach((l) => matchedLabels.add(l));
    }
  }

  if (clone.observations && typeof clone.observations === 'object') {
    if (Array.isArray(clone.observations.file_excerpts)) {
      clone.observations.file_excerpts = clone.observations.file_excerpts.map((ex, idx) => {
        if (stripFileExcerpts && typeof ex.content === 'string') {
          fieldsModified.push(`observations.file_excerpts[${idx}].content`);
          matchedLabels.add('file_excerpt_stripped');
          return { ...ex, content: '[REDACTED_FILE_EXCERPT]', truncated: true };
        }
        const r = redactText(ex.content ?? '', options);
        if (r.redacted) {
          fieldsModified.push(`observations.file_excerpts[${idx}].content`);
          r.matchedLabels.forEach((l) => matchedLabels.add(l));
          return { ...ex, content: r.text };
        }
        return ex;
      });
    }

    if (clone.observations.facts && typeof clone.observations.facts === 'object') {
      const r = redactUnknownValue(clone.observations.facts, options);
      if (r.changed) {
        clone.observations.facts = r.value;
        fieldsModified.push('observations.facts');
        r.labels.forEach((l) => matchedLabels.add(l));
      }
    }

    if (Array.isArray(clone.observations.git?.problems)) {
      const r = redactUnknownValue(clone.observations.git.problems, options);
      if (r.changed) {
        clone.observations.git.problems = r.value;
        fieldsModified.push('observations.git.problems');
        r.labels.forEach((l) => matchedLabels.add(l));
      }
    }
  }

  if (clone.review_result && typeof clone.review_result === 'object') {
    if (typeof clone.review_result.summary === 'string') {
      const r = redactText(clone.review_result.summary, options);
      if (r.redacted) {
        clone.review_result.summary = r.text;
        fieldsModified.push('review_result.summary');
        r.matchedLabels.forEach((l) => matchedLabels.add(l));
      }
    }
    if (Array.isArray(clone.review_result.findings)) {
      clone.review_result.findings = clone.review_result.findings.map((f, idx) => {
        if (typeof f.summary !== 'string') return f;
        const r = redactText(f.summary, options);
        if (r.redacted) {
          fieldsModified.push(`review_result.findings[${idx}].summary`);
          r.matchedLabels.forEach((l) => matchedLabels.add(l));
          return { ...f, summary: r.text };
        }
        return f;
      });
    }
  }

  const wasRedacted = fieldsModified.length > 0 || clone.redacted === true;
  if (wasRedacted) {
    clone.redacted = true;
    if (!clone.incomplete_reason) {
      clone.incomplete_reason = 'redacted: sensitive content stripped; exact replay unavailable';
    }
  }

  const check = validateEvent(clone);
  if (!check.ok) {
    throw new Error(`Redacted event failed schema validation: ${check.errors.join('; ')}`);
  }

  return {
    event: clone,
    redacted: wasRedacted,
    replayable: !wasRedacted,
    fieldsModified,
    matchedLabels: [...matchedLabels],
  };
}

/**
 * Explicitly distinguish local record storage from model-provider inference disclosure
 * (Step 3 privacy boundary).
 */
export function describeDataFlow({
  localOnly = false,
  provider = null,
  model = null,
  mode = 'active',
  stateDir = defaultStateDir(),
  recordsDir = defaultRecordsDir(stateDir),
  includeFileExcerpts = true,
  includeReviewInputs = true,
  exportOptIn = false,
} = {}) {
  const remoteInferencePossible = !localOnly && mode === 'active';
  const disclosedItems = [];
  if (mode === 'active') {
    disclosedItems.push('selected rule messages (tell/refuse)');
    if (includeFileExcerpts) disclosedItems.push('bounded interpolated file excerpts & error snippets');
    if (includeReviewInputs) disclosedItems.push('isolated review subsession prompts and diff inputs');
  }

  return {
    local_only: Boolean(localOnly),
    mode,
    local_storage: {
      state_dir: resolve(stateDir),
      records_dir: resolve(recordsDir),
      outside_repo_checkout: true,
      format: 'jsonl',
      network_telemetry: false,
      automatic_upload: false,
      export_policy: exportOptIn ? 'explicit_opt_in_enabled' : 'disabled_until_explicit_opt_in',
    },
    model_provider_inference: {
      distinct_from_local_storage: true,
      provider: provider ?? (localOnly ? 'local-only (no external provider)' : 'configured-model-provider'),
      model: model ?? null,
      sends_to_configured_provider: remoteInferencePossible,
      content_reaching_provider: mode === 'active' ? disclosedItems : [],
      note: localOnly
        ? 'Local-only mode is enabled: records remain on disk and external provider/network export is disabled.'
        : mode === 'active'
          ? 'Local records stay on disk, but during active inference selected messages, bounded file excerpts, and review inputs can reach the configured model provider.'
          : `Mode "${mode}" injects zero bytes into model prompts; records are stored locally only.`,
    },
    redaction_and_replay: {
      sets_trace_redacted: true,
      sets_trace_replayable_false: true,
      disclosure:
        'Redacting secrets or stripping file excerpts sets trace.redacted = true and trace.replayable = false because exact deterministic replay is no longer possible.',
    },
  };
}

function safeSessionFileName(sessionId) {
  const sanitized = String(sessionId).replace(/[^A-Za-z0-9._:-]/g, '_');
  return `${sanitized}.jsonl`;
}

function writeFileAtomic(filePath, content) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(tmpPath, 0o600);
  } catch {
    // Best-effort
  }
  renameSync(tmpPath, filePath);
}

function parseRecordTimestampMs(record, fallbackMs) {
  const ts = record?.trace?.timestamp;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallbackMs;
}

/**
 * Create a local-only JSONL record store outside the repository checkout.
 * Implements `RecordSinkInterface` (`write`, `readAll`), plus explicit retention pruning,
 * explicit opt-in export with redaction/minimization, `localOnly` mode, and `describeDataFlow()`.
 *
 * @param {{
 *   stateDir?: string,
 *   recordsDir?: string,
 *   repoPath?: string | null,
 *   allowInsideRepo?: boolean,
 *   localOnly?: boolean,
 *   provider?: string | null,
 *   model?: string | null,
 *   mode?: 'active' | 'silent' | 'off',
 *   now?: () => Date,
 * }} [options]
 */
export function createRecordStore(options = {}) {
  const stateDir = resolve(options.stateDir ?? defaultStateDir());
  const recordsDir = resolve(options.recordsDir ?? defaultRecordsDir(stateDir));
  const localOnly = Boolean(options.localOnly);
  const nowFn = typeof options.now === 'function' ? options.now : () => new Date();

  if (options.repoPath && options.allowInsideRepo !== true) {
    if (isPathInsideDir(recordsDir, options.repoPath)) {
      throw new Error(
        `Refused to place local record store (${recordsDir}) inside repository checkout (${canonicalizeRepoPath(options.repoPath)}). Store records outside the repository checkout.`,
      );
    }
  }

  function ensureDir() {
    mkdirSync(recordsDir, { recursive: true, mode: 0o700 });
  }

  function listSessionFiles() {
    if (!existsSync(recordsDir)) return [];
    return readdirSync(recordsDir)
      .filter((f) => f.endsWith('.jsonl'))
      .sort()
      .map((f) => join(recordsDir, f));
  }

  function readEntriesWithMeta(sessionId = null) {
    const files = sessionId
      ? [join(recordsDir, safeSessionFileName(sessionId))].filter((p) => existsSync(p))
      : listSessionFiles();

    // Deduplicate by record_id (last write wins, supporting RecordSinkInterface snapshot replacement)
    const byId = new Map();
    let seqOrder = 0;

    for (const file of files) {
      let mtimeMs = 0;
      try {
        mtimeMs = statSync(file).mtimeMs;
      } catch {
        mtimeMs = nowFn().getTime();
      }
      const raw = readFileSync(file, 'utf8');
      for (const line of raw.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const parsed = JSON.parse(trimmed);
        byId.set(parsed.record_id, {
          record: parsed,
          file,
          timestampMs: parseRecordTimestampMs(parsed, mtimeMs),
          order: ++seqOrder,
        });
      }
    }

    return [...byId.values()];
  }

  return {
    stateDir,
    recordsDir,
    localOnly,

    /**
     * Validate and append an InterventionRecord snapshot to local JSONL storage.
     * Implements `RecordSinkInterface.write`.
     */
    write(record) {
      const check = validateRecord(record);
      if (!check.ok) {
        throw new Error(`Refused invalid record:\n- ${check.errors.join('\n- ')}`);
      }
      ensureDir();
      const targetFile = join(recordsDir, safeSessionFileName(record.session_id));
      const line = `${JSON.stringify(record)}\n`;
      appendFileSync(targetFile, line, { encoding: 'utf8', mode: 0o600 });
    },

    /**
     * Read all stored InterventionRecords (latest snapshot per record_id).
     * Implements `RecordSinkInterface.readAll`.
     */
    readAll(filter = {}) {
      const sessionId = typeof filter?.sessionId === 'string' ? filter.sessionId : null;
      return readEntriesWithMeta(sessionId).map((e) => structuredClone(e.record));
    },

    /**
     * Read records for a single session.
     */
    readSession(sessionId) {
      if (typeof sessionId !== 'string' || !sessionId) {
        throw new TypeError('sessionId must be a non-empty string');
      }
      return readEntriesWithMeta(sessionId).map((e) => structuredClone(e.record));
    },

    /**
     * List stored session IDs.
     */
    listSessions() {
      const ids = new Set();
      for (const entry of readEntriesWithMeta()) {
        ids.add(entry.record.session_id);
      }
      return [...ids].sort();
    },

    /**
     * Explicitly prune stored JSONL records by age (`maxAgeDays`) and/or total count (`maxRecords`).
     */
    prune({
      maxAgeDays = null,
      maxRecords = null,
      now = nowFn,
    } = {}) {
      if (maxAgeDays === null && maxRecords === null) {
        throw new Error('Explicit retention pruning requires maxAgeDays and/or maxRecords');
      }
      if (maxAgeDays !== null && (typeof maxAgeDays !== 'number' || !Number.isFinite(maxAgeDays) || maxAgeDays < 0)) {
        throw new RangeError('maxAgeDays must be a non-negative finite number');
      }
      if (maxRecords !== null && (!Number.isSafeInteger(maxRecords) || maxRecords < 0)) {
        throw new RangeError('maxRecords must be a non-negative integer');
      }

      const currentMs = (typeof now === 'function' ? now() : now).getTime();
      const cutoffMs = maxAgeDays !== null ? currentMs - maxAgeDays * 86_400_000 : null;
      const entries = readEntriesWithMeta();

      const removedIds = [];
      let surviving = [];

      for (const entry of entries) {
        if (cutoffMs !== null && entry.timestampMs < cutoffMs) {
          removedIds.push(entry.record.record_id);
        } else {
          surviving.push(entry);
        }
      }

      if (maxRecords !== null && surviving.length > maxRecords) {
        // Keep newest records by timestampMs (tie-break by latest insertion order)
        surviving.sort((a, b) => {
          const tDiff = b.timestampMs - a.timestampMs;
          if (tDiff !== 0) return tDiff;
          return b.order - a.order;
        });
        const kept = surviving.slice(0, maxRecords);
        const dropped = surviving.slice(maxRecords);
        for (const d of dropped) {
          removedIds.push(d.record.record_id);
        }
        // Restore deterministic chronological / insertion order
        surviving = kept.sort((a, b) => a.order - b.order);
      }

      // Rewrite affected session files atomically and remove emptied files
      const byFile = new Map();
      for (const existingFile of listSessionFiles()) {
        byFile.set(existingFile, []);
      }
      for (const entry of surviving) {
        const list = byFile.get(entry.file) ?? [];
        list.push(entry.record);
        byFile.set(entry.file, list);
      }

      for (const [file, recs] of byFile.entries()) {
        if (recs.length === 0) {
          if (existsSync(file)) unlinkSync(file);
        } else {
          const content = recs.map((r) => JSON.stringify(r)).join('\n') + '\n';
          writeFileAtomic(file, content);
        }
      }

      return {
        removed_count: removedIds.length,
        retained_count: surviving.length,
        removed_record_ids: removedIds,
        cutoff_timestamp: cutoffMs !== null ? new Date(cutoffMs).toISOString() : null,
      };
    },

    /**
     * Explicitly opt-in to exporting records to a local file (or returning minimized export data)
     * with secret redaction and content minimization.
     *
     * Fails closed unless `optIn === true`. Never performs network uploads.
     * Explicitly sets `trace.redacted = true` and `trace.replayable = false` when redaction
     * prevents exact replay.
     */
    exportRecords({
      optIn = false,
      outputPath = null,
      sessionId = null,
      redact = true,
      stripFileExcerpts = true,
      minimize = true,
      extraPatterns = [],
      format = 'jsonl',
    } = {}) {
      if (optIn !== true) {
        throw new Error(
          'Record export requires explicit opt-in (`optIn: true`). Records remain local-only by default.',
        );
      }

      if (outputPath !== null) {
        if (typeof outputPath !== 'string' || !outputPath.trim()) {
          throw new TypeError('outputPath must be a non-empty local file path');
        }
        if (RE_URL_SCHEME.test(outputPath.trim())) {
          throw new Error('Remote URL exports are forbidden; exportRecords writes to local files only.');
        }
      }

      const rawRecords = readEntriesWithMeta(sessionId).map((e) => e.record);
      const exported = [];
      let redactedCount = 0;
      const allLabels = new Set();

      for (const rec of rawRecords) {
        if (redact) {
          const res = redactRecord(rec, {
            stripFileExcerpts,
            minimize,
            extraPatterns,
            forceRedactedMarker: true,
          });
          if (res.redacted) redactedCount++;
          res.matchedLabels.forEach((l) => allLabels.add(l));
          exported.push(res.record);
        } else {
          exported.push(structuredClone(rec));
        }
      }

      const anyNonReplayable = exported.some((r) => r.trace.replayable === false);
      const manifest = {
        exported_at: nowFn().toISOString(),
        local_only: localOnly,
        opt_in: true,
        redacted: Boolean(redact),
        redacted_record_count: redactedCount,
        record_count: exported.length,
        replayable: !anyNonReplayable,
        replay_disclosure: anyNonReplayable
          ? 'Redaction/minimization prevented exact deterministic replay (trace.redacted = true, trace.replayable = false).'
          : 'Unredacted local export; exact replay requires matching captured event observations.',
        matched_redaction_labels: [...allLabels].sort(),
        output_path: outputPath ? resolve(outputPath) : null,
      };

      if (outputPath) {
        const absOut = resolve(outputPath);
        if (format === 'json') {
          writeFileAtomic(absOut, `${JSON.stringify({ manifest, records: exported }, null, 2)}\n`);
        } else {
          const body = exported.map((r) => JSON.stringify(r)).join('\n') + (exported.length ? '\n' : '');
          writeFileAtomic(absOut, body);
        }
      }

      return {
        manifest,
        records: exported,
      };
    },

    /**
     * Describe the privacy/data-flow boundary for this store, explicitly separating
     * local storage from model-provider inference disclosure.
     */
    describeDataFlow(overrides = {}) {
      return describeDataFlow({
        localOnly,
        provider: options.provider ?? null,
        model: options.model ?? null,
        mode: options.mode ?? 'active',
        stateDir,
        recordsDir,
        ...overrides,
      });
    },
  };
}
