// Sibling search-to-resolution tracker (`sibling-search-tracker`).
//
// Tracks tight multi-file production search results (`grep` tool or `bash` grep/rg/git-grep)
// returning 2..10 production source files. When the builder subsequently edits at least one
// file from that cluster (proving the search uncovered an implementation pattern requiring
// modification — e.g. OPA Turn 148 `grep -R "ParsedModules("` returning `v1/bundle/store.go`
// alongside `./cmd/deps.go:145`), tracks whether every sibling location in that cluster was
// also repaired, inspected around the match, or explicitly ruled out.
//
// Reviewer handoff emits only repository-relative `file:line` coordinates (never raw shell
// command strings or file contents).

import { posix } from 'node:path';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const MIN_CLUSTER_FILES = 2;
const MAX_SINGLE_EDIT_CLUSTER_FILES = 10;
const MAX_MULTI_EDIT_CLUSTER_FILES = 24;
const MAX_TRACKED_CLUSTERS = 40;
const ENTRYPOINT_DIR_RE = /(?:^|\/)(?:cmd|cli|handlers?|routes?|tools?|endpoints?|commands?)\//i;

const NON_PROD_SOURCE_EXT =
  /\.(?:md|mdx|rst|txt|json|jsonc|json5|ya?ml|toml|ini|cfg|conf|lock|sum|mod|csv|tsv|svg|png|jpe?g|gif|webp|ico|pdf|html?|css|scss|less|snap|golden|d\.[cm]?ts)$/i;

const NON_PROD_DIR_SEGMENTS = new Set([
  'node_modules', 'vendor', 'third_party', 'dist', 'build', 'target', '_build',
  'coverage', '.git', 'docs', 'doc', 'examples', 'benchmarks', 'bench', 'testdata', 'fixtures',
]);

const RE_SHELL_SEARCH_CMD = /\b(?:git\s+grep|rg|ripgrep|egrep|fgrep|grep)\b/;
const RE_GREP_HIT_LINE = /^(?:\.\/)?([^\s:\0][^:\0]{1,220}?):(\d{1,7})(?::|$)/;

function isProductionSourceRelPath(relPath) {
  const norm = String(relPath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
  if (!norm || norm === '.' || norm.startsWith('..')) return false;
  if (isBaselineTestFilePath(norm)) return false;
  if (NON_PROD_SOURCE_EXT.test(norm)) return false;
  const parts = norm.split('/');
  if (parts.some((seg) => NON_PROD_DIR_SEGMENTS.has(seg.toLowerCase()))) return false;
  const base = parts.at(-1) ?? '';
  if (/^(?:makefile|dockerfile|license|readme|changelog|notice|cmakelists\.txt)$/i.test(base)) {
    return false;
  }
  return /\.[a-z0-9]{1,6}$/i.test(base);
}

export function parseProductionSearchHits(cwd, outputText) {
  if (!cwd || typeof outputText !== 'string' || !outputText.trim()) return new Map();
  const byFile = new Map();
  for (const rawLine of outputText.split(/\r?\n/)) {
    if (!rawLine || rawLine.length > 1000) continue;
    const m = RE_GREP_HIT_LINE.exec(rawLine.trim());
    if (!m) continue;
    const candidatePath = m[1].trim();
    const lineNum = Number.parseInt(m[2], 10);
    if (!Number.isInteger(lineNum) || lineNum < 1) continue;
    const resolved = resolveInsideCheckout(cwd, candidatePath);
    if (!resolved.ok || !resolved.relPath) continue;
    const rel = resolved.relPath.replaceAll('\\', '/');
    if (!isProductionSourceRelPath(rel)) continue;
    const existing = byFile.get(rel);
    if (!existing) {
      byFile.set(rel, { path: rel, firstLine: lineNum, lines: [lineNum] });
    } else if (existing.lines.length < 6 && !existing.lines.includes(lineNum)) {
      existing.lines.push(lineNum);
    }
  }
  return byFile;
}

export function isSearchToolInvocation(toolName, command = '') {
  if (toolName === 'grep') return true;
  if (toolName === 'bash' && typeof command === 'string') {
    return RE_SHELL_SEARCH_CMD.test(command);
  }
  return false;
}

export function createSiblingSearchTracker() {
  const clusters = [];
  const editedByPath = new Map(); // relPath -> latest edit turn
  const readRangesByPath = new Map(); // relPath -> Array<{ turn, start, end }>
  const ruledOutPaths = new Set();
  let finishHoldsDelivered = 0;

  function reset() {
    clusters.length = 0;
    editedByPath.clear();
    readRangesByPath.clear();
    ruledOutPaths.clear();
    finishHoldsDelivered = 0;
  }

  function observeSearch({ cwd, turn = 0, toolName, command = '', outputText = '' } = {}) {
    if (!cwd || !isSearchToolInvocation(toolName, command)) return null;
    const hits = parseProductionSearchHits(cwd, outputText);
    if (hits.size < MIN_CLUSTER_FILES || hits.size > MAX_MULTI_EDIT_CLUSTER_FILES) return null;

    const fileKey = [...hits.keys()].sort().join('|');
    const existing = clusters.find((c) => c.fileKey === fileKey);
    if (existing) {
      existing.turn = turn;
      for (const [rel, info] of hits.entries()) {
        if (!existing.hits.has(rel)) existing.hits.set(rel, info);
      }
      return existing;
    }

    if (clusters.length >= MAX_TRACKED_CLUSTERS) {
      clusters.shift();
    }
    const cluster = {
      id: `search-${clusters.length + 1}`,
      turn,
      fileKey,
      hits,
    };
    clusters.push(cluster);
    return cluster;
  }

  function observeRead({ cwd, turn = 0, path: rawPath, startLine = 1, endLine = 2000 } = {}) {
    if (!cwd || !rawPath) return;
    const resolved = resolveInsideCheckout(cwd, String(rawPath));
    if (!resolved.ok || !resolved.relPath) return;
    const rel = resolved.relPath.replaceAll('\\', '/');
    const list = readRangesByPath.get(rel) ?? [];
    list.push({
      turn,
      start: Math.max(1, Number(startLine) || 1),
      end: Math.max(1, Number(endLine) || 2000),
    });
    if (list.length > 24) list.shift();
    readRangesByPath.set(rel, list);
  }

  function observeEdit({ cwd, turn = 0, path: rawPath } = {}) {
    if (!cwd || !rawPath) return;
    const resolved = resolveInsideCheckout(cwd, String(rawPath));
    if (!resolved.ok || !resolved.relPath) return;
    const rel = resolved.relPath.replaceAll('\\', '/');
    if (!isProductionSourceRelPath(rel)) return;
    editedByPath.set(rel, turn);
  }

  function recordRuledOutSiblings(cwd, paths = []) {
    for (const raw of Array.isArray(paths) ? paths : []) {
      if (typeof raw !== 'string' || !raw.trim()) continue;
      if (cwd) {
        const res = resolveInsideCheckout(cwd, raw.trim());
        if (res.ok && res.relPath) {
          ruledOutPaths.add(res.relPath.replaceAll('\\', '/'));
          continue;
        }
      }
      const norm = posix.normalize(raw.trim().replaceAll('\\', '/')).replace(/^\.\//, '');
      if (norm && !norm.startsWith('..')) ruledOutPaths.add(norm);
    }
  }

  function wasLineReadAfterSearch(relPath, hitLine, searchTurn) {
    const reads = readRangesByPath.get(relPath);
    if (!reads || reads.length === 0) return false;
    return reads.some(
      (r) => r.turn >= searchTurn && hitLine >= Math.max(1, r.start - 15) && hitLine <= r.end + 15,
    );
  }

  function evaluate({
    cwd = null,
    editedPaths = [],
    changedFiles = [],
    ruledOut = [],
  } = {}) {
    if (ruledOut?.length) recordRuledOutSiblings(cwd, ruledOut);

    const allEdited = new Set(editedByPath.keys());
    for (const raw of [...(editedPaths || []), ...(changedFiles || [])]) {
      if (!raw) continue;
      if (cwd) {
        const res = resolveInsideCheckout(cwd, String(raw));
        if (res.ok && res.relPath && isProductionSourceRelPath(res.relPath)) {
          allEdited.add(res.relPath.replaceAll('\\', '/'));
        }
      } else {
        const norm = String(raw).replaceAll('\\', '/').replace(/^\.\//, '');
        if (isProductionSourceRelPath(norm)) allEdited.add(norm);
      }
    }

    const unresolvedClusters = [];
    const uninspectedByPath = new Map();
    const uneditedSiblingByPath = new Map();

    for (const cluster of clusters) {
      const editedInCluster = [];
      const uninspectedInCluster = [];
      const uneditedInCluster = [];

      for (const [rel, info] of cluster.hits.entries()) {
        if (allEdited.has(rel)) {
          editedInCluster.push({ path: rel, firstLine: info.firstLine });
          continue;
        }
        if (ruledOutPaths.has(rel)) continue;

        const editTurn = Math.max(
          cluster.turn,
          ...editedInCluster.map((e) => editedByPath.get(e.path) ?? cluster.turn),
        );
        void editTurn;
        const inspected = wasLineReadAfterSearch(rel, info.firstLine, cluster.turn);
        const item = { path: rel, firstLine: info.firstLine, inspected };
        uneditedInCluster.push(item);
        if (!inspected) {
          uninspectedInCluster.push(item);
          if (!uninspectedByPath.has(rel)) uninspectedByPath.set(rel, item);
        }
        if (cluster.hits.size <= 6 && !uneditedSiblingByPath.has(rel)) {
          uneditedSiblingByPath.set(rel, item);
        }
      }

      if (editedInCluster.length === 0) continue;
      // Single-edit clusters stay capped at 10 hits to avoid noisy broad greps; multi-edit clusters
      // (`editedInCluster.length >= 2`) represent active cross-module migrations up to 24 hits.
      if (editedInCluster.length < 2 && cluster.hits.size > MAX_SINGLE_EDIT_CLUSTER_FILES) continue;

      // Keep all unedited & unruled-out siblings actionable for tight <= 6-file clusters AND
      // multi-edit clusters (`editedInCluster.length >= 2`, up to 24 files — e.g. OPA T73's 10-file
      // `ParsedModules` cluster where 4 entrypoints were migrated and `cmd/deps.go:145` was read
      // without being migrated or ruled out). Single-edit 7..10-file clusters focus on unread hits.
      const keepReadSiblings = cluster.hits.size <= 6 || editedInCluster.length >= 2;
      const rawActionable = keepReadSiblings ? uneditedInCluster : uninspectedInCluster;

      if (rawActionable.length > 0) {
        // Rank entrypoint directories (`cmd/`, `cli/`, `handlers/`, `routes/`, `tools/`) ahead of
        // internal library helpers within each cluster, then unread before read.
        const actionable = [...rawActionable].sort((a, b) => {
          const aEntry = ENTRYPOINT_DIR_RE.test(a.path) ? 1 : 0;
          const bEntry = ENTRYPOINT_DIR_RE.test(b.path) ? 1 : 0;
          if (aEntry !== bEntry) return bEntry - aEntry;
          const aUnread = a.inspected ? 0 : 1;
          const bUnread = b.inspected ? 0 : 1;
          if (aUnread !== bUnread) return bUnread - aUnread;
          return 0;
        });
        const entrypointUneditedCount = actionable.filter((s) => ENTRYPOINT_DIR_RE.test(s.path)).length;
        unresolvedClusters.push({
          id: cluster.id,
          turn: cluster.turn,
          totalFiles: cluster.hits.size,
          editedFiles: editedInCluster,
          unaddressedSiblings: actionable,
          uninspectedCount: uninspectedInCluster.length,
          entrypointUneditedCount,
        });
      }
    }

    // Rank multi-edited representation/entrypoint clusters ahead of single-edit early exploration!
    unresolvedClusters.sort((a, b) => {
      if (b.editedFiles.length !== a.editedFiles.length) return b.editedFiles.length - a.editedFiles.length;
      if ((b.entrypointUneditedCount ?? 0) !== (a.entrypointUneditedCount ?? 0)) {
        return (b.entrypointUneditedCount ?? 0) - (a.entrypointUneditedCount ?? 0);
      }
      if (b.uninspectedCount !== a.uninspectedCount) return b.uninspectedCount - a.uninspectedCount;
      return b.turn - a.turn;
    });

    return {
      totalClusters: clusters.length,
      unresolvedClusters,
      uninspectedSiblings: [...uninspectedByPath.values()],
      uneditedTightSiblings: [...uneditedSiblingByPath.values()],
    };
  }

  function peekFinishHold(snapshot) {
    if (finishHoldsDelivered >= 1 || !snapshot) return null;
    const active = Array.isArray(snapshot.unresolvedClusters) ? snapshot.unresolvedClusters : [];
    // Only hold finish when at least one sibling search hit was never even inspected around the matched line,
    // or sits in a tight <= 6-file sibling pattern where another hit was edited!
    if (active.length === 0) return null;

    const lines = [
      '[sibling-search-tracker] Your earlier workspace search discovered parallel production matches alongside files you edited, leaving sibling call-sites unaddressed:',
    ];
    for (const c of active.slice(0, 3)) {
      const editedStr = c.editedFiles.slice(0, 3).map((e) => `${e.path}:${e.firstLine}`).join(', ');
      const missStr = c.unaddressedSiblings
        .slice(0, 5)
        .map((s) => `${s.path}:${s.firstLine}${s.inspected ? '' : ' (unread)'}`)
        .join(', ');
      lines.push(`- Edited [${editedStr}], while sibling search hit(s) remain unedited: [${missStr}]`);
    }
    lines.push(
      'Inspect every listed sibling location before finishing: update any alternate entry point, CLI command, or parallel module that shares the faulty assumption, or confirm from the source why that location is already safe.',
    );
    return lines.join('\n');
  }

  function markFinishHoldDelivered() {
    finishHoldsDelivered += 1;
  }

  function getState() {
    return {
      clusterCount: clusters.length,
      editedPaths: [...editedByPath.keys()],
      ruledOutPaths: [...ruledOutPaths],
      finishHoldsDelivered,
    };
  }

  return {
    reset,
    observeSearch,
    observeRead,
    observeEdit,
    recordRuledOutSiblings,
    evaluate,
    peekFinishHold,
    markFinishHoldDelivered,
    getState,
  };
}

/**
 * Privacy-safe audit block for isolated review: emits ONLY repository-relative `file:line`
 * coordinates from activated sibling search clusters (zero raw shell queries or log output).
 */
export function formatSiblingSearchAuditBlock(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.unresolvedClusters) || snapshot.unresolvedClusters.length === 0) {
    return '';
  }
  const lines = [
    'Unedited sibling production locations from the builder\'s own code searches (verify whether these alternate entry points or sibling callers require the same change as the edited files):',
  ];
  for (const c of snapshot.unresolvedClusters.slice(0, 4)) {
    const edited = c.editedFiles.slice(0, 3).map((e) => `${e.path}:${e.firstLine}`).join(', ');
    const siblings = c.unaddressedSiblings.slice(0, 5).map((s) => `${s.path}:${s.firstLine}`).join(', ');
    lines.push(`- Builder edited [${edited}]; unedited sibling search hits: [${siblings}]`);
  }
  return lines.join('\n');
}
