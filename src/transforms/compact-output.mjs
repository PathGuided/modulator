// Built-in output transformation: compact_output
// Pure, deterministic, zero I/O. Preserves error/diagnostic lines and exit codes
// while bounding verbose middle sections with head/tail windows and byte/line metadata.

const RE_ERROR_LINE =
  /(?:^|\s)(?:error|err|fatal|fail|failed|panic|exception|traceback|assertionerror|typeerror|referenceerror|syntaxerror|rangeerror)\b|\bTS\d{4,5}\b|\bERR_[A-Z0-9_]+\b|\bENOENT\b|\bEACCES\b|\bECONNREFUSED\b|^\s+at\s+\S+.*:\d+:\d+|exit\s+code\s+[1-9]\d*|^\s*(?:not ok|✖|✗|FAIL\s)/i;

function splitLines(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const raw = normalized.split('\n');
  if (raw.length > 1 && raw[raw.length - 1] === '') raw.pop();
  return raw;
}

function truncateLineUtf8(line, maxBytes) {
  if (Buffer.byteLength(line, 'utf8') <= maxBytes) return line;
  const suffix = '…';
  const suffixBytes = Buffer.byteLength(suffix, 'utf8');
  if (maxBytes <= suffixBytes) return '';
  let end = Math.min(line.length, maxBytes - suffixBytes);
  while (end > 0 && Buffer.byteLength(line.slice(0, end), 'utf8') > maxBytes - suffixBytes) {
    end -= 1;
  }
  if (end > 0) {
    const code = line.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  }
  return line.slice(0, end) + suffix;
}

/**
 * Deterministically compact verbose tool output while preserving error/diagnostic lines and exit status.
 *
 * @param {object} payload
 * @param {string} [payload.text]
 * @param {string} [payload.output]
 * @param {string} [payload.output_excerpt]
 * @param {boolean} [payload.is_error]
 * @param {number | null} [payload.exit_code]
 * @param {{ max_lines?: number, max_bytes?: number, head_lines?: number, tail_lines?: number }} [params]
 */
export function compactOutput(payload = {}, params = {}) {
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

  const maxLines = Number.isSafeInteger(params?.max_lines) ? params.max_lines : 120;
  const maxBytes = Number.isSafeInteger(params?.max_bytes) ? params.max_bytes : 16384;
  const defaultHead = Math.max(1, Math.min(30, Math.floor(maxLines * 0.35)));
  const defaultTail = Math.max(1, Math.min(50, Math.floor(maxLines * 0.45)));
  const headLines = Number.isSafeInteger(params?.head_lines) ? Math.min(params.head_lines, maxLines) : defaultHead;
  const tailLines = Number.isSafeInteger(params?.tail_lines) ? Math.min(params.tail_lines, maxLines) : defaultTail;

  const lines = splitLines(rawText);
  const originalLines = lines.length;
  const originalBytes = Buffer.byteLength(rawText, 'utf8');

  if (originalLines <= maxLines && originalBytes <= maxBytes) {
    return {
      changed: false,
      target: 'output',
      transform: 'compact_output',
      text: rawText,
      is_error: isError,
      exit_code: exitCode,
      original_bytes: originalBytes,
      original_lines: originalLines,
      output_bytes: originalBytes,
      output_lines: originalLines,
      preserved_error_lines: 0,
      omitted_lines: 0,
      omitted_bytes: 0,
    };
  }

  const headCount = Math.min(headLines, originalLines);
  const tailStart = Math.max(headCount, originalLines - tailLines);
  const headIndices = new Set();
  const tailIndices = new Set();
  for (let i = 0; i < headCount; i++) headIndices.add(i);
  for (let i = tailStart; i < originalLines; i++) tailIndices.add(i);

  // Preserve diagnostic/error lines from the middle section up to the remaining line budget.
  const remainingLineBudget = Math.max(1, maxLines - headIndices.size - tailIndices.size - 2);
  const middleErrorIndices = [];
  for (let i = headCount; i < tailStart; i++) {
    if (RE_ERROR_LINE.test(lines[i])) {
      middleErrorIndices.push(i);
    }
  }

  // Keep error lines deterministically (if more errors than budget, preserve first and last error clusters)
  let keptMiddleErrors = middleErrorIndices;
  if (middleErrorIndices.length > remainingLineBudget) {
    const firstHalf = Math.ceil(remainingLineBudget / 2);
    const secondHalf = remainingLineBudget - firstHalf;
    keptMiddleErrors = [
      ...middleErrorIndices.slice(0, firstHalf),
      ...middleErrorIndices.slice(middleErrorIndices.length - secondHalf),
    ];
  }

  const keptSet = new Set([...headIndices, ...keptMiddleErrors, ...tailIndices]);
  const omittedIndices = [];
  for (let i = 0; i < originalLines; i++) {
    if (!keptSet.has(i)) omittedIndices.push(i);
  }
  const omittedLines = omittedIndices.length;
  const omittedBytes = omittedIndices.reduce((sum, idx) => sum + Buffer.byteLength(lines[idx], 'utf8') + 1, 0);

  const sections = [];
  for (let i = 0; i < headCount; i++) sections.push(lines[i]);

  if (omittedLines > 0 || keptMiddleErrors.length > 0) {
    const errorNote =
      keptMiddleErrors.length > 0 ? `; ${keptMiddleErrors.length} error/diagnostic line(s) preserved` : '';
    const exitNote = exitCode !== null && exitCode !== undefined ? `; exit_code=${exitCode}` : '';
    sections.push(`... [${omittedLines} lines / ${omittedBytes} bytes omitted${errorNote}${exitNote}] ...`);
    for (const idx of keptMiddleErrors) {
      sections.push(`[L${idx + 1}] ${lines[idx]}`);
    }
    if (keptMiddleErrors.length > 0 && tailStart < originalLines) {
      sections.push('... [tail] ...');
    }
  }

  for (let i = tailStart; i < originalLines; i++) sections.push(lines[i]);

  // Enforce max_bytes while never dropping preserved error lines or exit status line.
  let outText = sections.join('\n');
  if (Buffer.byteLength(outText, 'utf8') > maxBytes) {
    const prioritized = [];
    const headerMarker = `[compacted: ${originalLines} lines / ${originalBytes} bytes -> bounded to <= ${maxBytes} bytes${
      exitCode !== null && exitCode !== undefined ? `; exit_code=${exitCode}` : ''
    }${isError ? '; is_error=true' : ''}]`;
    prioritized.push(headerMarker);

    const allErrorLines = [];
    for (let i = 0; i < originalLines; i++) {
      if (RE_ERROR_LINE.test(lines[i])) {
        allErrorLines.push(`[L${i + 1}] ${lines[i]}`);
      }
    }

    let usedBytes = Buffer.byteLength(headerMarker, 'utf8') + 1;
    const errorReserve = Math.floor(maxBytes * 0.6);
    const keptErrs = [];
    for (const errLine of allErrorLines) {
      const bounded = truncateLineUtf8(errLine, Math.max(128, Math.floor(errorReserve / 2)));
      const b = Buffer.byteLength(bounded, 'utf8') + 1;
      if (usedBytes + b > Math.min(maxBytes, errorReserve + Buffer.byteLength(headerMarker, 'utf8') + 1)) break;
      keptErrs.push(bounded);
      usedBytes += b;
    }

    const tailKept = [];
    for (let i = originalLines - 1; i >= 0; i--) {
      const bounded = truncateLineUtf8(lines[i], Math.max(128, maxBytes - usedBytes - 1));
      if (!bounded) break;
      const b = Buffer.byteLength(bounded, 'utf8') + 1;
      if (usedBytes + b > maxBytes) break;
      tailKept.unshift(bounded);
      usedBytes += b;
    }

    if (keptErrs.length > 0) {
      prioritized.push(...keptErrs);
    }
    if (tailKept.length > 0) {
      prioritized.push(...tailKept);
    }
    outText = prioritized.join('\n');
  }

  const outputLines = splitLines(outText).length;
  const outputBytes = Buffer.byteLength(outText, 'utf8');

  return {
    changed: true,
    target: 'output',
    transform: 'compact_output',
    text: outText,
    is_error: isError,
    exit_code: exitCode,
    original_bytes: originalBytes,
    original_lines: originalLines,
    output_bytes: outputBytes,
    output_lines: outputLines,
    preserved_error_lines: keptMiddleErrors.length,
    omitted_lines: omittedLines,
    omitted_bytes: omittedBytes,
  };
}

export const COMPACT_OUTPUT_TRANSFORM = Object.freeze({
  name: 'compact_output',
  description: 'Compacts verbose output with bounded head/tail windows while preserving error lines and exit codes.',
  targets: ['output'],
  params: {
    max_lines: { type: 'integer', min: 10, max: 10000 },
    max_bytes: { type: 'integer', min: 512, max: 1048576 },
    head_lines: { type: 'integer', min: 1, max: 5000 },
    tail_lines: { type: 'integer', min: 1, max: 5000 },
  },
  apply: compactOutput,
});
