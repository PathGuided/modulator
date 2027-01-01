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

import { createHash } from 'node:crypto';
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

function readFileContentDigest(cwd, relPath) {
  if (!cwd || !relPath) return null;
  const src = readAuditSource(cwd, relPath);
  if (typeof src !== 'string') return null;
  return createHash('sha256').update(src).digest('hex');
}

function extractPathScopedDismissalReason(rawEntry, relPath, reasonText, { fromGeneralNotes = false } = {}) {
  if (rawEntry && typeof rawEntry === 'object' && typeof rawEntry.reason === 'string') {
    return sanitizeDismissalReason(rawEntry.reason);
  }
  const rawStr = typeof rawEntry === 'string' ? rawEntry.trim() : '';
  const inlineMatch = /^[^\s:]+(?::\d+)?\s*(?:—|--|-|:)\s*(.{6,})$/.exec(rawStr);
  if (inlineMatch) {
    return sanitizeDismissalReason(inlineMatch[1]);
  }
  const text = String(reasonText ?? '').trim();
  if (!text) return '';

  const base = posix.basename(relPath);
  const stem = base.replace(/\.[^.]+$/, '');
  const segments = text
    .split(/(?:\r?\n|;\s+)/)
    .map((s) => s.trim())
    .filter(Boolean);
  const pathMention = segments.find(
    (seg) =>
      seg.includes(relPath) ||
      (base.length >= 4 && seg.includes(base)) ||
      (stem.length >= 6 && new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(seg)),
  );
  if (pathMention) {
    return sanitizeDismissalReason(pathMention);
  }
  if (fromGeneralNotes) {
    // Do not clip general completion notes onto specific sibling paths when the note never mentions them.
    return '';
  }
  return sanitizeDismissalReason(text);
}

function citedSourceLines(cwd, relPath, text) {
  const cited = new Set();
  if (!cwd || !text.includes(':')) return cited;
  const src = readAuditSource(cwd, relPath);
  if (!src) return cited;
  const srcLines = src.split(/\r?\n/);
  for (const rawLine of text.split(/\r?\n/)) {
    for (const m of rawLine.matchAll(/([^\s:`"'()[\]]+):(\d{1,7})\s*:\s*([^\n]{8,})/g)) {
      const citedPath = m[1].replaceAll('\\', '/').replace(/^\.\//, '');
      if (citedPath !== relPath) continue;
      const lineNo = Number.parseInt(m[2], 10);
      if (!Number.isInteger(lineNo) || lineNo < 1 || lineNo > srcLines.length) continue;
      const snippet = m[3].trim().replace(/^["'`]|["'`]$/g, '').trim();
      if (snippet.length < 8) continue;
      const diskLine = srcLines[lineNo - 1].trim();
      if (diskLine.includes(snippet) || (diskLine.length >= 8 && snippet.includes(diskLine))) {
        cited.add(lineNo);
      }
    }
  }
  return cited;
}

const RE_SHELL_INSPECT_CMD =
  /\b(?:sed|nl|awk|head|tail|cat|bat|git\s+show|python3?|node|ruby|perl)\b|\b(?:rg|ripgrep|grep|egrep)\b[^\n|;]*\s-(?:[ABC]\s*\d+|\d+)\b/;

export function createSiblingSearchTracker() {
  const clusters = [];
  const editedByPath = new Map(); // relPath -> latest edit turn
  const readRangesByPath = new Map(); // relPath -> Array<{ turn, start, end, revision, fileDigest }>
  const historicalReadLinesByPath = new Map(); // relPath -> Set<line> previously inspected before a dependency/file change
  const dismissedByPath = new Map(); // relPath -> { dismissedLines, verifiedLines, priorInspectedLines, reason, consumerDigest, producerDigests }
  let activeRevision = null;
  let finishHoldsDelivered = 0;

  function reset() {
    clusters.length = 0;
    editedByPath.clear();
    readRangesByPath.clear();
    historicalReadLinesByPath.clear();
    activeRevision = null;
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
      fileDigest: readFileContentDigest(cwd, rel),
    });
    if (list.length > 24) list.shift();
    readRangesByPath.set(rel, list);
  }

  function observeShellInspection({ cwd, turn = 0, command = '', outputText = '' } = {}) {
    if (!clusters.length || !cwd || typeof command !== 'string' || !RE_SHELL_INSPECT_CMD.test(command)) return;
    const outTrim = String(outputText ?? '').trim();
    if (!outTrim) return;
    // A command can show only part of a file or pipe the result through another filter.
    // Match delivered source against observed hits and retain only the coordinates.
    const outputLines = new Set(outTrim.split(/\r?\n/).map(line => line.trim()));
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
      const hits = new Set(clusters.flatMap(cluster => cluster.hits.get(rel)?.lines ?? []));
      if (!hits.size) continue;
      const source = readAuditSource(cwd, rel);
      if (!source) continue;
      const lines = source.split(/\r?\n/);
      const trimmed = lines.map(line => line.trim());
      for (const line of hits) {
        const snippet = trimmed[line - 1];
        if (!snippet) continue;
        const raw = lines[line - 1].trimEnd();
        const numbered = outputLines.has(line + '\t' + raw) ||
          outputLines.has(line + ':' + raw) || outputLines.has(rel + ':' + line + ':' + raw);
        const unique = outputLines.has(snippet) && trimmed.indexOf(snippet) === trimmed.lastIndexOf(snippet);
        if (numbered || unique) observeRead({ cwd, turn, path: rel, startLine: line, endLine: line });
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

  function wasLineReadAfterSearch(relPath, hitLine, searchTurn, margin = 0) {
    return readRangesByPath.get(relPath)?.some(r =>
      r.turn >= searchTurn && hitLine >= r.start - margin && hitLine <= r.end + margin,
    ) ?? false;
  }

  function wasLinePreviouslyInspected(relPath, hitLine) {
    return historicalReadLinesByPath.get(relPath)?.has(hitLine) ?? false;
  }

  function snapshotClusterProducerDigests(cwd, consumerRelPath) {
    const digests = new Map();
    if (!cwd) return digests;
    for (const cluster of clusters) {
      if (!cluster.hits.has(consumerRelPath)) continue;
      for (const candidateRel of cluster.hits.keys()) {
        if (candidateRel === consumerRelPath) continue;
        if (editedByPath.has(candidateRel) && !digests.has(candidateRel)) {
          digests.set(candidateRel, readFileContentDigest(cwd, candidateRel));
        }
      }
    }
    return digests;
  }

  function areConsumerAndProducersUnchanged(cwd, consumerRelPath, dismissal) {
    if (!cwd || !dismissal?.consumerDigest) return false;
    const curConsumer = readFileContentDigest(cwd, consumerRelPath);
    if (!curConsumer || curConsumer !== dismissal.consumerDigest) return false;

    const currentProducers = snapshotClusterProducerDigests(cwd, consumerRelPath);
    const savedProducers = dismissal.producerDigests ?? new Map();
    if (currentProducers.size !== savedProducers.size) return false;
    for (const [prodRel, curDigest] of currentProducers.entries()) {
      const prevDigest = savedProducers.get(prodRel);
      if (!curDigest || !prevDigest || curDigest !== prevDigest) return false;
    }
    return true;
  }

  function rememberHistoricalReadsForPath(relPath, ranges = [], verifiedSet = null) {
    const hist = historicalReadLinesByPath.get(relPath) ?? new Set();
    if (verifiedSet) {
      for (const ln of verifiedSet) hist.add(ln);
    }
    for (const cluster of clusters) {
      for (const ln of cluster.hits.get(relPath)?.lines ?? []) {
        if (ranges.some((r) => r.turn >= cluster.turn && ln >= r.start && ln <= r.end)) {
          hist.add(ln);
        }
      }
    }
    if (hist.size > 0) historicalReadLinesByPath.set(relPath, hist);
  }

  // Bind new reads at finish, retaining bound evidence only when both the inspected
  // consumer file and all edited producer files in its cluster(s) remain unchanged on disk.
  function syncRevision(revision, cwd = null) {
    if (revision === activeRevision) {
      for (const [rel, ranges] of readRangesByPath) {
        for (const range of ranges) {
          if (range.revision === undefined) range.revision = revision;
          if (!range.fileDigest && cwd) range.fileDigest = readFileContentDigest(cwd, rel);
        }
      }
      return;
    }

    const hadPriorRevision = activeRevision !== null;
    activeRevision = revision;

    if (!hadPriorRevision) {
      for (const [rel, ranges] of readRangesByPath) {
        for (const range of ranges) {
          range.revision ??= revision;
          if (!range.fileDigest && cwd) range.fileDigest = readFileContentDigest(cwd, rel);
        }
      }
      return;
    }

    const retainedConsumers = new Set();
    for (const [rel, dismissal] of [...dismissedByPath.entries()]) {
      if (areConsumerAndProducersUnchanged(cwd, rel, dismissal)) {
        retainedConsumers.add(rel);
      } else {
        rememberHistoricalReadsForPath(rel, readRangesByPath.get(rel) ?? [], dismissal.verifiedLines);
        dismissedByPath.delete(rel);
      }
    }

    for (const [rel, ranges] of [...readRangesByPath.entries()]) {
      const fresh = [];
      const stale = [];
      const curConsumerDigest = cwd ? readFileContentDigest(cwd, rel) : null;
      const producerDigests = cwd ? snapshotClusterProducerDigests(cwd, rel) : null;
      const canRetainUnchanged =
        retainedConsumers.has(rel) ||
        Boolean(
          cwd &&
            curConsumerDigest &&
            producerDigests &&
            ranges.every((r) => r.fileDigest && r.fileDigest === curConsumerDigest) &&
            [...producerDigests.entries()].every(([pRel, pDig]) => {
              const pEditTurn = editedByPath.get(pRel) ?? 0;
              return Boolean(pDig) && ranges.some((r) => r.turn >= pEditTurn);
            }),
        );

      for (const range of ranges) {
        if (range.revision === undefined || range.revision === revision || canRetainUnchanged) {
          range.revision = revision;
          if (curConsumerDigest) range.fileDigest = curConsumerDigest;
          fresh.push(range);
        } else {
          stale.push(range);
        }
      }
      if (stale.length > 0) {
        rememberHistoricalReadsForPath(rel, stale);
      }
      if (fresh.length > 0) readRangesByPath.set(rel, fresh);
      else readRangesByPath.delete(rel);
    }
  }

  function recordRuledOutSiblings(
    cwd,
    paths = [],
    { reasonText = '', fromGeneralNotes = false, revision = activeRevision } = {},
  ) {
    syncRevision(revision, cwd);
    for (const rawEntry of Array.isArray(paths) ? paths : []) {
      const raw = typeof rawEntry === 'string' ? rawEntry : rawEntry?.path;
      if (typeof raw !== 'string' || !raw.trim()) continue;
      let rel = null;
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

      const cleanReason = extractPathScopedDismissalReason(rawEntry, rel, reasonText, { fromGeneralNotes });
      const prev = dismissedByPath.get(rel);
      const dismissedLines = new Set();
      const verifiedLines = new Set();
      const priorInspectedLines = new Set();
      const cited = citedSourceLines(cwd, rel, `${raw}\n${reasonText}`);
      for (const cluster of clusters) {
        for (const line of cluster.hits.get(rel)?.lines ?? []) {
          dismissedLines.add(line);
          if (prev?.verifiedLines.has(line) || cited.has(line) || wasLineReadAfterSearch(rel, line, cluster.turn)) {
            verifiedLines.add(line);
          } else if (prev?.priorInspectedLines?.has(line) || wasLinePreviouslyInspected(rel, line)) {
            priorInspectedLines.add(line);
          }
        }
      }
      if (dismissedLines.size) {
        dismissedByPath.set(rel, {
          dismissedLines,
          verifiedLines,
          priorInspectedLines,
          reason: cleanReason || prev?.reason || '',
          consumerDigest: readFileContentDigest(cwd, rel),
          producerDigests: snapshotClusterProducerDigests(cwd, rel),
        });
      }
    }
  }

  function evaluate({
    cwd = null,
    editedPaths = [],
    changedFiles = [],
    ruledOut = [],
    reasonText = '',
    fromGeneralNotes = false,
    revision = activeRevision,
  } = {}) {
    if (ruledOut?.length) {
      recordRuledOutSiblings(cwd, ruledOut, { reasonText, fromGeneralNotes, revision });
    } else {
      syncRevision(revision, cwd);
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
    const staleDismissalClusters = [];
    const uninspectedByPath = new Map();
    const uneditedSiblingByPath = new Map();
    const unverifiedDismissalByPath = new Map();
    const staleDismissalByPath = new Map();

    for (const cluster of clusters) {
      const editedInCluster = [];
      const uninspectedInCluster = [];
      const uneditedInCluster = [];
      const unreadDismissedInCluster = [];
      const staleDismissedInCluster = [];

      for (const [rel, info] of cluster.hits.entries()) {
        if (allEdited.has(rel)) {
          editedInCluster.push({ path: rel, firstLine: info.firstLine });
          continue;
        }

        const dismissal = dismissedByPath.get(rel);
        if (dismissal) {
          const neverRead = [];
          const staleAfterChange = [];
          for (const line of info.lines) {
            if (!dismissal.dismissedLines.has(line)) continue;
            if (wasLineReadAfterSearch(rel, line, cluster.turn)) {
              dismissal.verifiedLines.add(line);
              dismissal.priorInspectedLines?.delete(line);
              continue;
            }
            if (dismissal.verifiedLines.has(line)) continue;
            if (dismissal.priorInspectedLines?.has(line) || wasLinePreviouslyInspected(rel, line)) {
              staleAfterChange.push(line);
            } else {
              neverRead.push(line);
            }
          }
          if (neverRead.length) {
            const entry = { path: rel, firstLine: neverRead[0], lines: neverRead, reason: dismissal.reason, revision };
            unreadDismissedInCluster.push(entry);
            const prior = unverifiedDismissalByPath.get(rel);
            const lines = prior ? [...new Set([...prior.lines, ...neverRead])] : neverRead;
            unverifiedDismissalByPath.set(rel, { ...entry, firstLine: lines[0], lines });
          }
          if (staleAfterChange.length) {
            const entry = {
              path: rel,
              firstLine: staleAfterChange[0],
              lines: staleAfterChange,
              reason: dismissal.reason,
              revision,
              status: 'previously_inspected_dependency_changed',
            };
            staleDismissedInCluster.push(entry);
            const prior = staleDismissalByPath.get(rel);
            const lines = prior ? [...new Set([...prior.lines, ...staleAfterChange])] : staleAfterChange;
            staleDismissalByPath.set(rel, { ...entry, firstLine: lines[0], lines });
          }
        }

        const firstLine = info.lines.find(line => !dismissal?.dismissedLines.has(line));
        if (firstLine === undefined) continue;
        const inspected = wasLineReadAfterSearch(rel, firstLine, cluster.turn, 15);
        const item = { path: rel, firstLine, inspected };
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
      if (staleDismissedInCluster.length > 0) {
        staleDismissalClusters.push({
          id: cluster.id,
          turn: cluster.turn,
          editedFiles: editedInCluster,
          staleDismissals: staleDismissedInCluster,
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
      staleDismissalClusters,
      unverifiedDismissals: [...unverifiedDismissalByPath.values()],
      staleDismissals: [...staleDismissalByPath.values()],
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

  function getState(revision = activeRevision, cwd = null) {
    if (revision !== activeRevision && cwd) {
      syncRevision(revision, cwd);
    }
    const verifiedRuledOut = [];
    const unverifiedRuledOut = [];
    const staleRuledOut = [];
    for (const [rel, d] of dismissedByPath.entries()) {
      if (revision !== activeRevision) continue;
      if (d.verifiedLines.size < d.dismissedLines.size) {
        const hasUnread = [...d.dismissedLines].some(
          (ln) => !d.verifiedLines.has(ln) && !(d.priorInspectedLines?.has(ln) || wasLinePreviouslyInspected(rel, ln)),
        );
        if (hasUnread) unverifiedRuledOut.push(rel);
        else staleRuledOut.push(rel);
      } else if (clusters.every((c) => c.hits.get(rel)?.lines.every((line) => d.verifiedLines.has(line)) ?? true)) {
        verifiedRuledOut.push(rel);
      }
    }
    return {
      clusterCount: clusters.length,
      editedPaths: [...editedByPath.keys()],
      ruledOutPaths: verifiedRuledOut,
      unverifiedRuledOutPaths: unverifiedRuledOut,
      staleRuledOutPaths: staleRuledOut,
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
  const staleDismissed = Array.isArray(snapshot?.staleDismissalClusters)
    ? snapshot.staleDismissalClusters
    : [];
  if (unresolved.length === 0 && unreadDismissed.length === 0 && staleDismissed.length === 0) {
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
        .flatMap((d) => (d.lines ?? [d.firstLine]).map((line) => `${d.path}:${line}`))
        .slice(0, 6)
        .join(', ');
      const reason = c.unreadDismissals.find((d) => d.reason)?.reason;
      const reasonPart = reason ? ` (path rationale: "${reason}")` : '';
      lines.push(`- Builder edited [${edited}] and dismissed unread sibling hit(s): [${dismissed}]${reasonPart}`);
    }
    lines.push(
      'Follow the shared operation\'s return value to its next use in each unread dismissed caller: verify whether the caller consumes the filtered/updated output directly, or re-reads/appends/rebuilds from raw original inputs.',
    );
    sections.push(lines.join('\n'));
  }

  if (staleDismissed.length > 0) {
    const lines = [
      'Previously inspected sibling callers re-dismissed in `ruled_out_siblings` after an edited dependency changed without re-checking those lines:',
    ];
    for (const c of staleDismissed.slice(0, 4)) {
      const edited = c.editedFiles.slice(0, 3).map((e) => `${e.path}:${e.firstLine}`).join(', ');
      const dismissed = c.staleDismissals
        .flatMap((d) => (d.lines ?? [d.firstLine]).map((line) => `${d.path}:${line}`))
        .slice(0, 6)
        .join(', ');
      const reason = c.staleDismissals.find((d) => d.reason)?.reason;
      const reasonPart = reason ? ` (path rationale: "${reason}")` : '';
      lines.push(`- Edited dependency [${edited}] changed after prior inspection of [${dismissed}]${reasonPart}`);
    }
    sections.push(lines.join('\n'));
  }

  return sections.join('\n\n');
}
