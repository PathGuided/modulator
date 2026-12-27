// $0-LLM B-Tree Sparse Fence-Key Block Directory transform for src/transforms/store-and-reference.mjs
// Scientific source: Rudolf Bayer & Edward M. McCreight (1972, Acta Informatica 1(3):173-189,
// Organization and Maintenance of Large Ordered Indices — sparse fence-key block directories for O(1) external seeks).

import { compactOutput } from '../../../src/transforms/compact-output.mjs';
import { storeAndReference } from '../../../src/transforms/store-and-reference.mjs';

const RE_STRUCTURAL_FENCE =
  /^(?:#{1,4}\s+\S.*|={3,}\s+\S.*|diff --git\s+\S+\s+\S+|#\s*Subtest:\s+\S.*|▶\s+\S.*|\[SECTION\b.*|SUITE\s+\S.*)/;

const RE_TRUE_DISCREPANCY =
  /(?:^\s*(?:not ok\b|✖|✗|FAIL\b)|^@@\s+-\d+|\b(?:AssertionError|TypeError|RangeError|ReferenceError|SyntaxError|SPEC_MISMATCH|CONTRACT_MISMATCH|SNAPSHOT_DIVERGENCE|VIOLATION|MISMATCH|DIVERGENCE)\b)/;

function splitLines(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const raw = normalized.split('\n');
  if (raw.length > 1 && raw[raw.length - 1] === '') raw.pop();
  return raw;
}

function cleanFenceLabel(line, maxChars = 46) {
  const trimmed = String(line ?? '').trim().replace(/\s+/g, ' ');
  return trimmed.length <= maxChars ? trimmed : `${trimmed.slice(0, maxChars - 1)}…`;
}

/**
 * Extract up to `maxEntries` sparse B-tree fence-key entries across an oversized stored output.
 * Pure, deterministic, $0-LLM, <1ms on 2,000-line tool outputs.
 */
export function buildSparseFenceToc(rawText, { maxEntries = 14, minBlockGap = 25 } = {}) {
  const lines = splitLines(rawText);
  const totalLines = lines.length;
  if (totalLines < 60) return [];

  const candidateStarts = [];
  for (let i = 0; i < totalLines; i++) {
    // Skip top/bottom banner lines (`=== ... RUNNER ... ===` / `=== ... SUMMARY ... ===`) at index 0 or totalLines - 1
    if ((i === 0 || i === totalLines - 1) && /^={3,}/.test(lines[i])) continue;
    if (RE_STRUCTURAL_FENCE.test(lines[i])) {
      if (
        candidateStarts.length === 0 ||
        i - candidateStarts[candidateStarts.length - 1] >= minBlockGap
      ) {
        candidateStarts.push(i);
      }
    }
  }

  // Repo-agnostic fixed-stride B-tree page fallback when output lacks explicit section headers
  if (candidateStarts.length < 4) {
    candidateStarts.length = 0;
    const stride = Math.max(minBlockGap, Math.ceil(totalLines / Math.min(12, maxEntries)));
    for (let i = 0; i < totalLines; i += stride) {
      candidateStarts.push(i);
    }
  }

  // Build block descriptors [startIdx .. endIdx]
  const rawBlocks = candidateStarts.map((startIdx, idx) => {
    const endIdx =
      idx + 1 < candidateStarts.length ? candidateStarts[idx + 1] - 1 : totalLines - 1;
    let flagCount = 0;
    let firstFlagLine = null;
    for (let j = startIdx + 1; j <= endIdx; j++) {
      if (RE_TRUE_DISCREPANCY.test(lines[j])) {
        flagCount++;
        if (firstFlagLine === null) firstFlagLine = j + 1; // 1-indexed
      }
    }
    return {
      startLine: startIdx + 1,
      endLine: endIdx + 1,
      label: cleanFenceLabel(lines[startIdx]),
      flagCount,
      firstFlagLine,
    };
  });

  // Downsample uniformly to maxEntries while always preserving blocks with flagCount > 0
  let selected = rawBlocks;
  if (rawBlocks.length > maxEntries) {
    const flagged = rawBlocks.filter((b) => b.flagCount > 0);
    const unflagged = rawBlocks.filter((b) => b.flagCount === 0);
    const keepUnflagged = Math.max(0, maxEntries - flagged.length);
    const picked = new Set(flagged);
    if (keepUnflagged > 0 && unflagged.length > 0) {
      for (let k = 0; k < keepUnflagged; k++) {
        const idx = Math.min(
          unflagged.length - 1,
          Math.floor((k * unflagged.length) / keepUnflagged),
        );
        picked.add(unflagged[idx]);
      }
    }
    selected = rawBlocks.filter((b) => picked.has(b)).slice(0, maxEntries);
  }

  return selected.map((b) => {
    const lineTag = `L${String(b.startLine).padStart(4, '0')}`;
    const flagSuffix =
      b.firstFlagLine !== null
        ? ` [flags=${b.flagCount}, first=L${b.firstFlagLine}]`
        : '';
    return `  ${lineTag}..L${String(b.endLine).padStart(4, '0')} | ${b.label}${flagSuffix}`;
  });
}

/**
 * Apply one of the 3 registered arms for store-reference-landmark-toc.
 * All 3 arms enforce max_preview_bytes <= 4096 and store identical external content.
 */
export function applyStoreReferenceArm(payload, arm, context = {}) {
  const maxPreviewBytes = 4096;

  if (arm === 'stock-head-tail-pointer') {
    return storeAndReference(
      payload,
      { preview_head_lines: 15, preview_tail_lines: 25, max_preview_bytes: maxPreviewBytes },
      context,
    );
  }

  if (arm === 'byte-matched-wider-preview') {
    return storeAndReference(
      payload,
      { preview_head_lines: 30, preview_tail_lines: 35, max_preview_bytes: maxPreviewBytes },
      context,
    );
  }

  if (arm === 'b-tree-fence-landmark-toc') {
    const base = storeAndReference(
      payload,
      { preview_head_lines: 8, preview_tail_lines: 10, max_preview_bytes: maxPreviewBytes },
      context,
    );
    const rawText = base.storage_instruction.content;
    const tocLines = buildSparseFenceToc(rawText, { maxEntries: 14, minBlockGap: 25 });
    if (tocLines.length === 0) return base;

    const locationLabel =
      base.storage_instruction.suggested_external_path ??
      base.storage_instruction.relative_artifact_path;
    const statusBits = [
      `lines=${base.original_lines}`,
      `bytes=${base.original_bytes}`,
      `sha256=${base.storage_instruction.content_sha256.slice('sha256:'.length, 'sha256:'.length + 12)}`,
    ];
    if (base.exit_code !== null && base.exit_code !== undefined) {
      statusBits.push(`exit_code=${base.exit_code}`);
    }
    if (base.is_error) statusBits.push('is_error=true');

    const action = base.storage_instruction.suggested_external_path
      ? 'output stored outside checkout at'
      : 'external storage requested for';
    const pointerHeader = `[${action} ${locationLabel} (${statusBits.join(', ')})]`;
    const extractNote =
      '\n[This is an extract. Jump directly to stored line ranges with read_file(path, offset, limit) using the Landmark TOC below.]';
    const tocBlock = `\n[Landmark TOC — sparse block fence index]\n${tocLines.join('\n')}`;

    const prefix = pointerHeader + extractNote + tocBlock;
    const remainingBytes = Math.max(256, maxPreviewBytes - Buffer.byteLength(prefix, 'utf8') - 2);

    const compactPreview = compactOutput(
      { text: rawText, is_error: base.is_error, exit_code: base.exit_code },
      {
        max_lines: 22,
        max_bytes: remainingBytes,
        head_lines: 7,
        tail_lines: 9,
      },
    );

    const pointerText = compactPreview.text ? `${prefix}\n${compactPreview.text}` : prefix;
    return {
      ...base,
      text: pointerText,
      output_bytes: Buffer.byteLength(pointerText, 'utf8'),
      output_lines: splitLines(pointerText).length,
      preserved_error_lines: compactPreview.preserved_error_lines,
      toc_entries: tocLines.length,
    };
  }

  throw new Error(`Unknown store-reference arm: ${arm}`);
}
