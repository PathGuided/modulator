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
import { readAuditSource } from './audit-source.mjs';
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

function sanitizeDismissalReason(rawText) {
  const cleaned = String(rawText ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length <= 220 ? cleaned : `${cleaned.slice(0, 217)}...`;
}

function hasValidSourceCitationForPath(cwd, relPath, text) {
  if (!cwd || !relPath || typeof text !== 'string' || !text.trim()) return false;
  const src = readAuditSource(cwd, relPath);
  if (typeof src !== 'string' || !src) return false;
  const srcLines = src.split(/\r?\n/);
  const baseName = posix.basename(relPath);
  for (const rawLine of text.split(/\r?\n/)) {
    for (const m of rawLine.matchAll(/([^\s:`"'()[\]]+):(\d{1,7})\s*:\s*([^\n]{8,})/g)) {
      const citedPath = m[1].replaceAll('\\', '/').replace(/^\.\//, '');
      if (citedPath !== relPath && citedPath !== baseName && !relPath.endsWith(`/${citedPath}`)) continue;
      const lineNo = Number.parseInt(m[2], 10);
      if (!Number.isInteger(lineNo) || lineNo < 1 || lineNo > srcLines.length) continue;
      const snippet = m[3].trim().replace(/^["'`]|["'`]$/g, '').trim();
      if (snippet.length < 8) continue;
      const diskLine = srcLines[lineNo - 1].trim();
      if (diskLine.includes(snippet) || (diskLine.length >= 8 && snippet.includes(diskLine))) {
        return true;
      }
    }
  }
  return false;
}

const RE_SHELL_INSPECT_CMD =
  /\b(?:sed|nl|awk|head|tail|cat|bat|git\s+show|python3?|node|ruby|perl)\b|\b(?:rg|ripgrep|grep|egrep)\b[^\n|;]*\s-(?:[ABC]\s*\d+|\d+)\b/;

export function createSiblingSearchTracker() {
  const clusters = [];
  const editedByPath = new Map(); // relPath -> latest edit turn
  const readRangesByPath = new Map(); // relPath -> Array<{ turn, start, end }>
  const shellInspectedTurnsByPath = new Map(); // relPath -> latest shell inspection turn
  // relPath -> { dismissedLines: Set<number>, hasBoundLines: boolean, revision: string|null, turn: number, verified: boolean, reason: string }
  const dismissedByPath = new Map();
  let finishHoldsDelivered = 0;

  function reset() {
    clusters.length = 0;
    editedByPath.clear();
    readRangesByPath.clear();
    shellInspectedTurnsByPath.clear();
    dismissedByPath.clear();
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
        const cur = existing.hits.get(rel);
        if (!cur) {
          existing.hits.set(rel, info);
        } else {
          for (const ln of info.lines) {
            if (cur.lines.length < 12 && !cur.lines.includes(ln)) cur.lines.push(ln);
          }
          // If a later search hits a line not covered by an earlier dismissal, point `firstLine` at the uncovered hit.
          const dism = dismissedByPath.get(rel);
          const uncovered = cur.lines.find((ln) => !dism?.dismissedLines?.has(ln));
          if (uncovered !== undefined) cur.firstLine = uncovered;
        }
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

  function observeShellInspection({ cwd, turn = 0, command = '', outputText = '' } = {}) {
    if (!cwd || typeof command !== 'string' || !RE_SHELL_INSPECT_CMD.test(command)) return;
    const outTrim = String(outputText ?? '').trim();
    if (!outTrim) return;
    const sedRange = /\bsed\s+-n\s+['"]?(\d+)\s*,\s*(\d+)p['"]?/.exec(command);
    const tokens = command
      .replace(/["'`;|&()<>]/g, ' ')
      .split(/\s+/)
      .filter((tok) => tok && !tok.startsWith('-') && /[/.]/.test(tok));
    for (const tok of tokens) {
      const cleanTok = tok.replace(/:\d+.*$/, '');
      const res = resolveInsideCheckout(cwd, cleanTok);
      if (!res.ok || !res.relPath) continue;
      const rel = res.relPath.replaceAll('\\', '/');
      if (!isProductionSourceRelPath(rel)) continue;
      if (sedRange) {
        observeRead({
          cwd,
          turn,
          path: rel,
          startLine: Number(sedRange[1]),
          endLine: Number(sedRange[2]),
        });
      } else if (outTrim.split(/\r?\n/).length >= 2 || outTrim.length >= 24) {
        shellInspectedTurnsByPath.set(rel, Math.max(turn, shellInspectedTurnsByPath.get(rel) ?? 0));
      }
    }
  }

  function observeEdit({ cwd, turn = 0, path: rawPath } = {}) {
    if (!cwd || !rawPath) return;
    const resolved = resolveInsideCheckout(cwd, String(rawPath));
    if (!resolved.ok || !resolved.relPath) return;
    const rel = resolved.relPath.replaceAll('\\', '/');
    if (!isProductionSourceRelPath(rel)) return;
    editedByPath.set(rel, turn);
    dismissedByPath.delete(rel);
  }

  function wasLineReadAfterSearch(relPath, hitLine, searchTurn) {
    const reads = readRangesByPath.get(relPath);
    if (reads && reads.some((r) => r.turn >= searchTurn && hitLine >= Math.max(1, r.start - 15) && hitLine <= r.end + 15)) {
      return true;
    }
    const shellTurn = shellInspectedTurnsByPath.get(relPath);
    return shellTurn !== undefined && shellTurn >= searchTurn;
  }

  function recordRuledOutSiblings(
    cwd,
    paths = [],
    { reasonText = '', revision = null, turn = 0 } = {},
  ) {
    const cleanReason = sanitizeDismissalReason(reasonText);
    for (const raw of Array.isArray(paths) ? paths : []) {
      if (typeof raw !== 'string' || !raw.trim()) continue;
      let rel = null;
      let inlineEvidence = raw;
      const colonPath = /^([^\s:]+?)(?::\d+.*)?$/.exec(raw.trim())?.[1] ?? raw.trim();
      if (cwd) {
        const res = resolveInsideCheckout(cwd, colonPath);
        if (res.ok && res.relPath) rel = res.relPath.replaceAll('\\', '/');
      }
      if (!rel) {
        const norm = posix.normalize(colonPath.replaceAll('\\', '/')).replace(/^\.\//, '');
        if (norm && !norm.startsWith('..')) rel = norm;
      }
      if (!rel) continue;

      const boundLines = new Set();
      let matchingClusterCount = 0;
      let allClusterHitsRead = true;
      for (const cluster of clusters) {
        const info = cluster.hits.get(rel);
        if (!info) continue;
        matchingClusterCount += 1;
        for (const ln of info.lines) {
          boundLines.add(ln);
          if (!wasLineReadAfterSearch(rel, ln, cluster.turn)) {
            allClusterHitsRead = false;
          }
        }
      }

      const combinedEvidenceText = [inlineEvidence, reasonText].filter(Boolean).join('\n');
      const cited = hasValidSourceCitationForPath(cwd, rel, combinedEvidenceText);
      const anyPriorRead =
        (readRangesByPath.get(rel)?.length ?? 0) > 0 || shellInspectedTurnsByPath.has(rel);
      const verified =
        cited || (matchingClusterCount > 0 ? allClusterHitsRead : anyPriorRead);

      const prev = dismissedByPath.get(rel);
      if (prev) {
        for (const ln of prev.dismissedLines) boundLines.add(ln);
      }
      dismissedByPath.set(rel, {
        dismissedLines: boundLines,
        hasBoundLines: boundLines.size > 0,
        revision: revision ?? prev?.revision ?? null,
        turn: turn || prev?.turn || 0,
        verified: Boolean(verified || prev?.verified),
        reason: cleanReason || prev?.reason || '',
      });
    }
  }

  function evaluate({
    cwd = null,
    editedPaths = [],
    changedFiles = [],
    ruledOut = [],
    reasonText = '',
    revision = null,
    turn = 0,
  } = {}) {
    if (ruledOut?.length) {
      recordRuledOutSiblings(cwd, ruledOut, { reasonText, revision, turn });
    }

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
    const unverifiedDismissalClusters = [];
    const uninspectedByPath = new Map();
    const uneditedSiblingByPath = new Map();
    const unverifiedDismissalByPath = new Map();

    for (const cluster of clusters) {
      const editedInCluster = [];
      const uninspectedInCluster = [];
      const uneditedInCluster = [];
      const unreadDismissedInCluster = [];

      for (const [rel, info] of cluster.hits.entries()) {
        if (allEdited.has(rel)) {
          editedInCluster.push({ path: rel, firstLine: info.firstLine });
          continue;
        }

        const dismissal = dismissedByPath.get(rel);
        if (dismissal) {
          const allHitLinesDismissed =
            dismissal.hasBoundLines && info.lines.every((ln) => dismissal.dismissedLines.has(ln));
          if (allHitLinesDismissed) {
            const readSinceSearch = info.lines.every((ln) => wasLineReadAfterSearch(rel, ln, cluster.turn));
            if (readSinceSearch && !dismissal.verified) {
              dismissal.verified = true;
            }
            if (!dismissal.verified) {
              const entry = {
                path: rel,
                firstLine: info.firstLine,
                lines: [...info.lines],
                reason: dismissal.reason,
                revision: dismissal.revision,
              };
              unreadDismissedInCluster.push(entry);
              if (!unverifiedDismissalByPath.has(rel)) {
                unverifiedDismissalByPath.set(rel, entry);
              }
            }
            continue;
          }
        }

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

      if (unreadDismissedInCluster.length > 0) {
        unverifiedDismissalClusters.push({
          id: cluster.id,
          turn: cluster.turn,
          editedFiles: editedInCluster,
          unreadDismissals: unreadDismissedInCluster,
        });
      }

      // Keep all unedited & unruled-out siblings actionable for tight <= 6-file clusters AND
      // multi-edit clusters (`editedInCluster.length >= 2`, up to 24 files). Single-edit 7..10-file clusters focus on unread hits.
      const keepReadSiblings = cluster.hits.size <= 6 || editedInCluster.length >= 2;
      const rawActionable = keepReadSiblings ? uneditedInCluster : uninspectedInCluster;

      if (rawActionable.length > 0) {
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
      unverifiedDismissalClusters,
      unverifiedDismissals: [...unverifiedDismissalByPath.values()],
      uninspectedSiblings: [...uninspectedByPath.values()],
      uneditedTightSiblings: [...uneditedSiblingByPath.values()],
    };
  }

  function peekFinishHold(snapshot) {
    if (finishHoldsDelivered >= 1 || !snapshot) return null;
    const active = Array.isArray(snapshot.unresolvedClusters) ? snapshot.unresolvedClusters : [];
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
    const verifiedRuledOut = [];
    const unverifiedRuledOut = [];
    for (const [rel, d] of dismissedByPath.entries()) {
      if (d.verified) verifiedRuledOut.push(rel);
      else unverifiedRuledOut.push(rel);
    }
    return {
      clusterCount: clusters.length,
      editedPaths: [...editedByPath.keys()],
      ruledOutPaths: verifiedRuledOut,
      unverifiedRuledOutPaths: unverifiedRuledOut,
      finishHoldsDelivered,
    };
  }

  return {
    reset,
    observeSearch,
    observeRead,
    observeShellInspection,
    observeEdit,
    recordRuledOutSiblings,
    evaluate,
    peekFinishHold,
    markFinishHoldDelivered,
    getState,
  };
}

/**
 * Privacy-safe audit block for isolated review: emits repository-relative `file:line`
 * coordinates from unresolved sibling search clusters AND unread dismissed sibling callers
 * alongside the builder's unverified dismissal rationale.
 */
export function formatSiblingSearchAuditBlock(snapshot) {
  const unresolved = Array.isArray(snapshot?.unresolvedClusters) ? snapshot.unresolvedClusters : [];
  const unreadDismissed = Array.isArray(snapshot?.unverifiedDismissalClusters)
    ? snapshot.unverifiedDismissalClusters
    : [];
  if (unresolved.length === 0 && unreadDismissed.length === 0) {
    return '';
  }

  const sections = [];
  if (unresolved.length > 0) {
    const lines = [
      'Unedited sibling production locations from the builder\'s own code searches (verify whether these alternate entry points or sibling callers require the same change as the edited files):',
    ];
    for (const c of unresolved.slice(0, 4)) {
      const edited = c.editedFiles.slice(0, 3).map((e) => `${e.path}:${e.firstLine}`).join(', ');
      const siblings = c.unaddressedSiblings.slice(0, 5).map((s) => `${s.path}:${s.firstLine}`).join(', ');
      lines.push(`- Builder edited [${edited}]; unedited sibling search hits: [${siblings}]`);
    }
    sections.push(lines.join('\n'));
  }

  if (unreadDismissed.length > 0) {
    const lines = [
      'Unread sibling callers dismissed in `ruled_out_siblings` without inspecting those matched lines or citing source (verify downstream use of the shared result):',
    ];
    for (const c of unreadDismissed.slice(0, 4)) {
      const edited = c.editedFiles.slice(0, 3).map((e) => `${e.path}:${e.firstLine}`).join(', ');
      const dismissed = c.unreadDismissals
        .slice(0, 6)
        .map((d) => `${d.path}:${d.firstLine}`)
        .join(', ');
      const reason = c.unreadDismissals.find((d) => d.reason)?.reason;
      const reasonPart = reason ? ` (builder rationale: "${reason}")` : '';
      lines.push(`- Builder edited [${edited}] and dismissed unread sibling hit(s): [${dismissed}]${reasonPart}`);
    }
    lines.push(
      'Follow the shared operation\'s return value to its next use in each unread dismissed caller: verify whether the caller consumes the filtered/updated output directly, or re-reads/appends/rebuilds from raw original inputs.',
    );
    sections.push(lines.join('\n'));
  }

  return sections.join('\n\n');
}
