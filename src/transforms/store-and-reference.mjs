// Built-in output transformation: store_and_reference
// Pure, deterministic, zero I/O. Never writes inside the repository checkout;
// returns an explicit external-scratch storage descriptor for the adapter plus a
// concise bounded pointer text that preserves error lines and exit status.

import { createHash } from 'node:crypto';
import { compactOutput } from './compact-output.mjs';

const RE_SAFE_SEGMENT = /[^A-Za-z0-9._-]+/g;

function sanitizeSegment(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(RE_SAFE_SEGMENT, '_').replace(/^\.+/, '').slice(0, 64);
  return cleaned.length > 0 ? cleaned : fallback;
}

function normalizePosixPath(p) {
  const raw = String(p).replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  const isAbs = raw.startsWith('/');
  const parts = [];
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') {
        parts.pop();
      } else if (!isAbs) {
        parts.push('..');
      }
    } else {
      parts.push(seg);
    }
  }
  const joined = parts.join('/');
  return isAbs ? `/${joined}` : joined;
}

function isAbsolutePosixOrWinPath(p) {
  return p.startsWith('/') || /^[A-Za-z]:[/\\]/.test(p);
}

function isPathInsideOrEqual(candidate, root) {
  const normCandidate = normalizePosixPath(candidate);
  const normRoot = normalizePosixPath(root);
  if (!normCandidate || !normRoot) return false;
  return normCandidate === normRoot || normCandidate.startsWith(`${normRoot}/`);
}

function countLines(text) {
  if (!text) return 0;
  const normalized = text.replace(/\r\n/g, '\n');
  const parts = normalized.split('\n');
  if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  return parts.length;
}

/**
 * Prepare an external-scratch storage instruction and bounded pointer text for oversized output.
 * Pure: performs zero filesystem I/O and guarantees storage descriptors point outside repo checkout.
 *
 * @param {object} payload
 * @param {string} [payload.text]
 * @param {string} [payload.output]
 * @param {string} [payload.output_excerpt]
 * @param {boolean} [payload.is_error]
 * @param {number | null} [payload.exit_code]
 * @param {string} [payload.session_id]
 * @param {string} [payload.call_id]
 * @param {string} [payload.tool]
 * @param {{ preview_head_lines?: number, preview_tail_lines?: number, max_preview_bytes?: number, namespace?: string }} [params]
 * @param {{ externalArtifactDir?: string, repoRoot?: string, session_id?: string, call_id?: string }} [context]
 */
export function storeAndReference(payload = {}, params = {}, context = {}) {
  const rawText =
    typeof payload?.text === 'string'
      ? payload.text
      : typeof payload?.output === 'string'
        ? payload.output
        : typeof payload?.output_excerpt === 'string'
          ? payload.output_excerpt
          : '';
  const isError = Boolean(payload?.is_error);
  const exitCode = payload?.exit_code ?? null;

  const originalBytes = Buffer.byteLength(rawText, 'utf8');
  const originalLines = countLines(rawText);
  const contentHashHex = createHash('sha256').update(rawText, 'utf8').digest('hex');
  const contentSha256 = `sha256:${contentHashHex}`;

  const namespace = sanitizeSegment(params?.namespace ?? 'tool-outputs', 'tool-outputs');
  const sessionSeg = sanitizeSegment(payload?.session_id ?? context?.session_id ?? 'session', 'session');
  const callSeg = sanitizeSegment(payload?.call_id ?? context?.call_id ?? payload?.tool ?? 'output', 'output');
  const relativeArtifactPath = `${namespace}/${sessionSeg}/${callSeg}-${contentHashHex.slice(0, 12)}.txt`;

  let suggestedExternalPath = null;
  if (typeof context?.externalArtifactDir === 'string' && context.externalArtifactDir.trim().length > 0) {
    const rawExtDir = context.externalArtifactDir.trim();
    const repoRootLabel =
      typeof context?.repoRoot === 'string' && context.repoRoot.trim().length > 0
        ? ` outside repoRoot "${normalizePosixPath(context.repoRoot.trim())}"`
        : ' outside the repository checkout';
    if (!isAbsolutePosixOrWinPath(rawExtDir)) {
      throw new Error(
        `store_and_reference refused: externalArtifactDir "${rawExtDir}" must be an absolute path${repoRootLabel}`,
      );
    }
    const extDir = normalizePosixPath(rawExtDir);
    if (typeof context?.repoRoot === 'string' && context.repoRoot.trim().length > 0) {
      const repoRoot = normalizePosixPath(context.repoRoot.trim());
      if (isPathInsideOrEqual(extDir, repoRoot)) {
        throw new Error(
          `store_and_reference refused: externalArtifactDir "${extDir}" must be outside repoRoot "${repoRoot}"`,
        );
      }
    }
    suggestedExternalPath = `${extDir}/${relativeArtifactPath}`;
  }

  const headLines = Number.isSafeInteger(params?.preview_head_lines) ? params.preview_head_lines : 15;
  const tailLines = Number.isSafeInteger(params?.preview_tail_lines) ? params.preview_tail_lines : 25;
  const maxPreviewBytes = Number.isSafeInteger(params?.max_preview_bytes) ? params.max_preview_bytes : 4096;

  const preview = compactOutput(
    { text: rawText, is_error: isError, exit_code: exitCode },
    {
      max_lines: Math.max(10, headLines + tailLines + 10),
      max_bytes: Math.max(256, maxPreviewBytes - 320),
      head_lines: headLines,
      tail_lines: tailLines,
    },
  );

  const locationLabel = suggestedExternalPath ?? `<external-artifact-dir>/${relativeArtifactPath}`;
  const statusBits = [
    `lines=${originalLines}`,
    `bytes=${originalBytes}`,
    `sha256=${contentHashHex.slice(0, 12)}`,
  ];
  if (exitCode !== null && exitCode !== undefined) statusBits.push(`exit_code=${exitCode}`);
  if (isError) statusBits.push('is_error=true');

  const pointerHeader = `[output stored outside checkout at ${locationLabel} (${statusBits.join(', ')})]`;
  const pointerText = preview.text ? `${pointerHeader}\n${preview.text}` : pointerHeader;

  return {
    changed: true,
    target: 'output',
    transform: 'store_and_reference',
    text: pointerText,
    is_error: isError,
    exit_code: exitCode,
    original_bytes: originalBytes,
    original_lines: originalLines,
    output_bytes: Buffer.byteLength(pointerText, 'utf8'),
    output_lines: countLines(pointerText),
    preserved_error_lines: preview.preserved_error_lines,
    storage_instruction: {
      outside_repo_checkout: true,
      relative_artifact_path: relativeArtifactPath,
      suggested_external_path: suggestedExternalPath,
      content: rawText,
      content_sha256: contentSha256,
      content_bytes: originalBytes,
      content_lines: originalLines,
      media_type: 'text/plain; charset=utf-8',
    },
  };
}

export const STORE_AND_REFERENCE_TRANSFORM = Object.freeze({
  name: 'store_and_reference',
  description:
    'Returns an external-scratch storage descriptor (outside the repository checkout) and concise pointer text preserving errors and exit codes.',
  targets: ['output'],
  params: {
    preview_head_lines: { type: 'integer', min: 1, max: 200 },
    preview_tail_lines: { type: 'integer', min: 1, max: 200 },
    max_preview_bytes: { type: 'integer', min: 256, max: 32768 },
    namespace: { type: 'string', maxLength: 64 },
  },
  apply: storeAndReference,
});
