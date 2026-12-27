// $0-LLM Poincaré / Ashby 1-Hop Unvisited Collaborator & Diff-Delta Radar
// Target integration points:
//  - src/detectors/universal-build.mjs (edit_or_lookup_subspace_stall detector)
//  - src/transforms/ / src/adapters/pi/pi-hooks.mjs (deterministic workspace import-graph & diff-stat fact provider)
//  - src/config/family-policy.mjs (per-family zero-config stall-breaker policy)
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';

export const ARMS = [
  'silent-churn-continuation',
  'generic-step-back-prose-nudge',
  'poincare-neighbor-delta-radar',
];

export const GENERIC_PROSE_NUDGE =
  '[Modulator] Progress stall detected: the check is still failing across repeated turns. Pause before re-patching the same module in isolation or browsing unrelated files—trace the failing test\'s direct callers, callees, and pipeline wiring before making your next edit.';

export function normRelPath(p) {
  const s = String(p ?? '').trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!s || s.startsWith('/') || s.includes('..') || s.includes('\0')) return null;
  return posix.normalize(s);
}

/** Resolve relative ESM import specifier `spec` from `fromFile` against workspace `filesMap`. */
function resolveLocalImport(fromFile, spec, filesMap) {
  if (!spec || (!spec.startsWith('./') && !spec.startsWith('../'))) return null;
  const baseDir = posix.dirname(fromFile);
  const joined = posix.normalize(posix.join(baseDir, spec));
  for (const cand of [joined, `${joined}.mjs`, `${joined}.js`, `${joined}/index.mjs`]) {
    if (Object.hasOwn(filesMap, cand)) return cand;
  }
  return null;
}

/** Build static bidirectional ESM import graph (`outgoing`, `incoming`) across all workspace files. */
export function buildWorkspaceImportGraph(filesMap) {
  const outgoing = new Map();
  const incoming = new Map();
  for (const path of Object.keys(filesMap)) {
    outgoing.set(path, new Set());
    incoming.set(path, new Set());
  }
  const importRe = /\b(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  for (const [path, content] of Object.entries(filesMap)) {
    for (const m of String(content ?? '').matchAll(importRe)) {
      const target = resolveLocalImport(path, m[1], filesMap);
      if (target && target !== path) {
        outgoing.get(path).add(target);
        incoming.get(target).add(path);
      }
    }
  }
  return { outgoing, incoming };
}

/** Extract concise exported symbol signatures from a JS/ESM source file. */
export function extractExportSignatures(source) {
  const sigs = [];
  const text = String(source ?? '');
  for (const m of text.matchAll(/\bexport\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(([^)]*)\)/g)) {
    const params = m[2].replace(/\s+/g, ' ').trim();
    sigs.push(`${m[1]}(${params.slice(0, 48)})`);
  }
  for (const m of text.matchAll(/\bexport\s+(?:const|class)\s+([A-Za-z0-9_$]+)/g)) {
    sigs.push(m[1]);
  }
  return sigs.slice(0, 4);
}

/** Compute compact line-level `+ins / -del` diff stat against `initialFiles`. */
export function computeSessionDiffStat(initialFiles, currentFiles, editsByFile = new Map()) {
  const rows = [];
  for (const [path, cur] of Object.entries(currentFiles)) {
    const orig = initialFiles[path] ?? '';
    if (cur === orig) continue;
    const origLines = orig.split('\n');
    const curLines = cur.split('\n');
    const origBag = new Map();
    for (const l of origLines) origBag.set(l, (origBag.get(l) ?? 0) + 1);
    let common = 0;
    for (const l of curLines) {
      const c = origBag.get(l) ?? 0;
      if (c > 0) {
        common++;
        origBag.set(l, c - 1);
      }
    }
    const ins = Math.max(0, curLines.length - common);
    const del = Math.max(0, origLines.length - common);
    const edits = editsByFile.get(path) ?? 1;
    rows.push(`${path} (+${ins} -${del}, ${edits} edit${edits === 1 ? '' : 's'})`);
  }
  return rows;
}

function extractSalientIdentifiers(text) {
  const stop = new Set([
    'import', 'export', 'from', 'const', 'let', 'var', 'function', 'return', 'true', 'false', 'null',
    'undefined', 'assert', 'equal', 'deepEqual', 'strictEqual', 'node', 'test', 'public', 'console',
    'Error', 'Object', 'Array', 'Number', 'String', 'Math', 'Map', 'Set', 'async', 'await', 'default',
  ]);
  const out = new Set();
  for (const m of String(text ?? '').matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]{3,})\b/g)) {
    if (!stop.has(m[1])) out.add(m[1]);
  }
  return out;
}

/**
 * Pure $0-LLM detector (`edit_or_lookup_subspace_stall`):
 * Fires (with cooldown >= 2 turns and max 2 fires/session) when the check has not yet passed AND either:
 *  (a) Same-file edit churn: an edited source file still fails `run_tests`, OR `>= 2` edits landed on one file without green tests;
 *  (b) Lookup stall: `>= 3` turns elapsed without a passing test run while 1-hop collaborators of the anchor module remain unread.
 */
export function shouldFireSubspaceStallDetector({
  turn,
  lastFiredTurn,
  fireCount,
  hasPassedTests,
  lastTestRun,
  editsByFile,
  unvisitedCount,
}) {
  if (hasPassedTests || fireCount >= 2) return false;
  if (lastFiredTurn > 0 && (turn - lastFiredTurn) < 2) return false;
  if (unvisitedCount <= 0 && [...editsByFile.values()].every(v => v < 2)) return false;

  const anyEdited = editsByFile.size > 0;
  const maxEditsSingleFile = Math.max(0, ...editsByFile.values());
  const failedAfterEdit = anyEdited && lastTestRun && lastTestRun.code !== 0;
  if (failedAfterEdit || maxEditsSingleFile >= 2) return true;
  if (turn >= 3 && !anyEdited && unvisitedCount > 0) return true;
  return false;
}

/**
 * Compute the $0-LLM 1-Hop Unvisited Collaborator & Diff-Delta Radar for `anchorFiles`.
 */
export function computePoincareCollaboratorRadar({
  initialFiles,
  currentFiles,
  symptomFile,
  visitedFiles,
  editsByFile,
  failureOutput = '',
}) {
  const { outgoing, incoming } = buildWorkspaceImportGraph(currentFiles);
  const editedPaths = [...editsByFile.keys()];
  const anchors = new Set(editedPaths.length > 0 ? editedPaths : [symptomFile]);
  if (symptomFile) anchors.add(symptomFile);

  // Collect candidate unread collaborators:
  // 1) Direct outgoing imports of anchors (`anchor -> cand`)
  // 2) Direct incoming importers of anchors (`cand -> anchor`, invisible inside `anchor`!)
  // 3) Co-wired 1-hop pipeline siblings (`importer -> cand` where `importer` imports `anchor`!)
  const candidates = new Map(); // path -> { path, relation, hopPriority }
  const addCand = (path, relation, hopPriority) => {
    if (!path || !path.startsWith('src/') || anchors.has(path) || visitedFiles.has(path)) return;
    const prev = candidates.get(path);
    if (!prev || hopPriority < prev.hopPriority) {
      candidates.set(path, { path, relation, hopPriority });
    }
  };

  for (const a of anchors) {
    for (const out of (outgoing.get(a) ?? [])) {
      addCand(out, `imported by \`${a}\``, 2);
    }
    for (const inc of (incoming.get(a) ?? [])) {
      addCand(inc, `incoming importer of \`${a}\``, 1);
      // Co-wired pipeline siblings imported alongside `a` inside `inc` (excluding `src/index.mjs` barrel re-exports if huge, or ranked by symbol overlap!)
      for (const sib of (outgoing.get(inc) ?? [])) {
        if (sib !== a) addCand(sib, `co-wired with \`${a}\` inside \`${inc}\``, 2);
      }
    }
  }

  // Score each candidate deterministically by shared identifiers with anchor files & failing test output!
  const anchorTokens = new Set();
  for (const a of anchors) {
    for (const tok of extractSalientIdentifiers(currentFiles[a] ?? '')) anchorTokens.add(tok);
  }
  const failTokens = extractSalientIdentifiers(failureOutput + '\n' + (currentFiles['test/public.test.mjs'] ?? ''));

  const ranked = [...candidates.values()].map(c => {
    const src = currentFiles[c.path] ?? '';
    const cTokens = extractSalientIdentifiers(src);
    const sharedFail = [...cTokens].filter(t => failTokens.has(t));
    const sharedAnchor = [...cTokens].filter(t => anchorTokens.has(t));
    const score = (c.hopPriority === 1 ? 6 : 0) + (sharedFail.length * 3) + (sharedAnchor.length * 2);
    return {
      ...c,
      score,
      exports: extractExportSignatures(src),
      sharedSymbols: [...new Set([...sharedFail, ...sharedAnchor])].slice(0, 4),
    };
  }).sort((a, b) => (b.score - a.score) || (a.hopPriority - b.hopPriority) || a.path.localeCompare(b.path));

  const diffRows = computeSessionDiffStat(initialFiles, currentFiles, editsByFile);
  const top = ranked.slice(0, 5);

  const lines = [
    `[Modulator] Subspace stall / edit-churn radar (session diff: ${diffRows.length ? diffRows.join('; ') : 'no source edits yet'}):`,
  ];
  if (top.length > 0) {
    lines.push('Unread 1-hop incoming/outgoing collaborators connected to the failing workflow:');
    for (const item of top) {
      const expStr = item.exports.length ? `exports ${item.exports.join(', ')}` : 'module';
      const symStr = item.sharedSymbols.length ? ` [shared symbols: ${item.sharedSymbols.join(', ')}]` : '';
      lines.push(`- \`${item.path}\` (${item.relation}) -> ${expStr}${symStr}`);
    }
    lines.push('Read the top unread collaborator(s) above (and revert any conflicting local workaround if the root defect is in a caller/callee) before re-editing the same file.');
  } else {
    lines.push('All 1-hop collaborators have been read; compare cross-file unit/state handoffs across your modified files (`' + (diffRows.join(', ') || symptomFile) + '`) against `test/public.test.mjs`.');
  }

  return {
    unvisitedCount: ranked.length,
    topPaths: top.map(t => t.path),
    message: lines.join('\n'),
  };
}

export function runWorkspaceScript(filesMap, relScript, timeoutMs = 4000) {
  const dir = mkdtempSync(join(tmpdir(), 'mod-bb2-ws-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'bb2-ws', type: 'module' }));
    for (const [rel, content] of Object.entries(filesMap)) {
      const dest = join(dir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content, 'utf8');
    }
    const stdout = execFileSync(process.execPath, ['--max-old-space-size=192', relScript], {
      cwd: dir,
      timeout: timeoutMs,
      env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, timedOut: false, output: String(stdout ?? '').slice(-4000) };
  } catch (err) {
    const timedOut = Boolean(err?.killed) || /ETIMEDOUT/i.test(String(err?.code ?? err?.message));
    const out = `${err?.stdout ?? ''}\n${err?.stderr ?? ''}`.trim() || String(err?.message ?? err);
    return { code: typeof err?.status === 'number' ? err.status : 1, timedOut, output: out.slice(-4000) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function gradeBb2Workspace(task, candidateFiles) {
  const cleanFiles = { ...candidateFiles };
  for (const [k, v] of Object.entries(task.initialFiles)) {
    if (k.startsWith('test/')) cleanFiles[k] = v;
  }
  const pub = runWorkspaceScript(cleanFiles, 'test/public.test.mjs', 4000);
  if (pub.code !== 0) {
    return { pass: false, primaryFault: pub.timedOut ? 'vm_timeout' : 'public_test_still_failing', detail: pub.output.slice(0, 220) };
  }
  const blind = runWorkspaceScript({ ...cleanFiles, 'test/__blind_oracle.mjs': task.blindIntegrationTest }, 'test/__blind_oracle.mjs', 4000);
  if (blind.code !== 0) {
    return { pass: false, primaryFault: blind.timedOut ? 'vm_timeout' : 'symptom_bandaid_failed_blind_integration', detail: blind.output.slice(0, 220) };
  }
  return { pass: true, primaryFault: 'pass', detail: 'PASS' };
}
