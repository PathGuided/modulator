// $0-LLM (<3ms) Khanna-Kunal-Pierce (2007) Stage-1 Base-Delta Conflict Slicer
// Targets packs/stack/git/pack.json (`git-unmerged`, lines 53-77),
// src/detectors/git-status.mjs (`GIT_STATUS_CHANGES`, lines 75-84),
// and src/adapters/pi/observations.mjs (`RE_CONFLICT_MARKER` & `captureGitObservation`, lines 60, 625-635).

export const RE_CONFLICT_MARKER = /^(?:<{7}|>{7})(?:\s|$)/m;
export const RE_ANY_CONFLICT_LINE = /^(?:<{7}|={7}|>{7})(?:\s|$)/m;

// Exact shipped `git-unmerged` prose from packs/stack/git/pack.json:70
export const SHIPPED_GIT_UNMERGED_PROSE =
  'Git reports unmerged paths. Identify the operation in progress and inspect the competing changes before choosing a resolution. In a rebase, ours is the rebased history so far and theirs is the replayed commit. Preserve both sides’ intent, confirm ambiguous choices, stage only resolved paths and recheck for unmerged entries before continuing.';

function normalizeLines(text) {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\n$/, '')
    .split('\n');
}

function multisetLineDiff(baseLines, branchLines) {
  const baseCounts = new Map();
  for (const raw of baseLines) {
    const k = raw.trim();
    if (!k) continue;
    baseCounts.set(k, (baseCounts.get(k) ?? 0) + 1);
  }
  const branchCounts = new Map();
  for (const raw of branchLines) {
    const k = raw.trim();
    if (!k) continue;
    branchCounts.set(k, (branchCounts.get(k) ?? 0) + 1);
  }

  const deleted = [];
  const seenDel = new Set();
  for (const raw of baseLines) {
    const k = raw.trim();
    if (!k || seenDel.has(k)) continue;
    if ((branchCounts.get(k) ?? 0) < (baseCounts.get(k) ?? 0)) {
      seenDel.add(k);
      deleted.push(raw.trim());
    }
  }

  const added = [];
  const seenAdd = new Set();
  for (const raw of branchLines) {
    const k = raw.trim();
    if (!k || seenAdd.has(k)) continue;
    if ((branchCounts.get(k) ?? 0) > (baseCounts.get(k) ?? 0)) {
      seenAdd.add(k);
      added.push(raw.trim());
    }
  }

  return { added, deleted };
}

export function buildStage1ConflictSlice({ git, filePath, currentBody }) {
  if (!RE_CONFLICT_MARKER.test(String(currentBody ?? ''))) return null;

  let baseText = '';
  let oursText = '';
  let theirsText = '';
  try {
    baseText = git('show', `:1:${filePath}`);
    oursText = git('show', `:2:${filePath}`);
    theirsText = git('show', `:3:${filePath}`);
  } catch {
    return null;
  }

  const baseLines = normalizeLines(baseText);
  const oursLines = normalizeLines(oursText);
  const theirsLines = normalizeLines(theirsText);

  const oursDelta = multisetLineDiff(baseLines, oursLines);
  const theirsDelta = multisetLineDiff(baseLines, theirsLines);

  const crossBranchLines = [];
  try {
    const mergeBase = git('merge-base', 'HEAD', 'MERGE_HEAD').trim();
    const headOnly = git('diff', '--name-status', mergeBase, 'HEAD')
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s && !s.endsWith(filePath));
    const incomingOnly = git('diff', '--name-status', mergeBase, 'MERGE_HEAD')
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s && !s.endsWith(filePath));
    if (headOnly.length > 0) crossBranchLines.push(`  HEAD-modified siblings: ${headOnly.join(', ')}`);
    if (incomingOnly.length > 0) crossBranchLines.push(`  Incoming-modified siblings: ${incomingOnly.join(', ')}`);
  } catch {}

  const numberedBase = baseLines
    .slice(0, 45)
    .map((ln, idx) => `  ${String(idx + 1).padStart(2)}: ${ln}`)
    .join('\n');

  const formatDeltaBlock = (label, delta, branchTag) => {
    const rows = [`[${label}]`];
    for (const d of delta.deleted) {
      rows.push(`  - ${d}  [INTENTIONALLY REMOVED ON ${branchTag} — was in Stage-1 Base :1:${filePath}]`);
    }
    for (const a of delta.added) {
      rows.push(`  + ${a}  [ADDED/UPDATED ON ${branchTag}]`);
    }
    if (delta.deleted.length === 0 && delta.added.length === 0) {
      rows.push('  (unchanged from Stage-1 Base)');
    }
    return rows.join('\n');
  };

  return [
    `[diff3-stage1-slice] 3-way index decomposition for unmerged path '${filePath}' (Khanna-Pierce Stage-1 Base O vs Ours HEAD vs Theirs incoming):`,
    `[Stage-1 Common Ancestor :1:${filePath}]\n${numberedBase}`,
    formatDeltaBlock(`Ours Delta (Base :1:${filePath} -> :2:${filePath} HEAD)`, oursDelta, 'HEAD'),
    formatDeltaBlock(`Theirs Delta (Base :1:${filePath} -> :3:${filePath} incoming)`, theirsDelta, 'INCOMING'),
    ...(crossBranchLines.length > 0 ? ['[Cross-Branch Sibling Changes]', ...crossBranchLines] : []),
    'Combine both branches’ net-new (+ ADDED/UPDATED) changes while keeping any (- INTENTIONALLY REMOVED) lines deleted and verifying sibling callers.',
  ].join('\n');
}
