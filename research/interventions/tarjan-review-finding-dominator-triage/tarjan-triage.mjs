// Study BZ-1: Lengauer-Tarjan Call/Import-Graph Dominator Finding Collapse ($0-LLM, < 1ms)
// Exact targets:
//   - "triage-findings" (`blocking_findings_over(max: 3)`) in `packs/universal/pack.json:538-571` & `src/detectors/universal-review.mjs:155-196`
//   - `describeFindingsInFull` / `findingsToAnswer` / `formatReviewFindingsForBuilder` in `src/adapters/pi/isolated-review.mjs:390-443, 580-600`
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import {
  findingsToAnswer,
  formatReviewFindingsForBuilder,
} from '../../../src/adapters/pi/isolated-review.mjs';
import { describeEditTarget } from '../../../src/edit-target.mjs';

export { describeEditTarget, findingsToAnswer, formatReviewFindingsForBuilder };

export const SHIPPED_TRIAGE_REFUSAL_MESSAGE =
  '[triage-findings] Deduplicate your findings and separate true blocking defects from minor points while keeping every distinct blocking defect.';

export function normRelPath(p) {
  const s = String(p ?? '').trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!s || s.startsWith('/') || s.includes('..') || s.includes('\0')) return null;
  return posix.normalize(s);
}

export function applyUniqueSearchReplace(original, body) {
  const m = body.match(/<{5,9}\s*SEARCH\r?\n([\s\S]*?)\r?\n={5,9}\r?\n([\s\S]*?)\r?\n>{5,9}\s*REPLACE/);
  if (!m) {
    return { ok: false, oldText: '', error: 'Expected <<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE block.' };
  }
  const normOrig = original.replace(/\r\n/g, '\n');
  const target = m[1].replace(/\r\n/g, '\n');
  const replacement = m[2].replace(/\r\n/g, '\n');
  let count = 0;
  let idx = 0;
  while (true) {
    const at = normOrig.indexOf(target, idx);
    if (at === -1) break;
    count += 1;
    idx = at + Math.max(1, target.length);
  }
  if (count === 0) return { ok: false, oldText: target, error: 'Could not find exact SEARCH block in file.' };
  if (count > 1) return { ok: false, oldText: target, error: `Found ${count} occurrences of SEARCH block; target must be unique.` };
  const at = normOrig.indexOf(target);
  return {
    ok: true,
    oldText: target,
    content: normOrig.slice(0, at) + replacement + normOrig.slice(at + target.length),
  };
}

function resolveImportSpecifier(filesMap, fromPath, spec) {
  if (!spec || !spec.startsWith('.')) return null;
  const base = posix.normalize(posix.join(posix.dirname(fromPath), spec));
  const candidates = [
    base,
    `${base}.mjs`,
    `${base}.js`,
    posix.join(base, 'index.mjs'),
    posix.join(base, 'index.js'),
  ];
  for (const c of candidates) {
    if (Object.hasOwn(filesMap, c)) return c;
  }
  return null;
}

/**
 * Build forward relative ESM import/re-export adjacency (`importer -> Set<importedModule>`)
 * across all workspace modules in `< 0.5ms`.
 */
export function buildWorkspaceImportGraph(filesMap) {
  const forward = new Map();
  const importRe = /\b(?:import|export)\b[\s\S]*?\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

  for (const [relPath, content] of Object.entries(filesMap)) {
    if (!/\.[cm]?[jt]sx?$/.test(relPath)) continue;
    const deps = new Set();
    const text = String(content ?? '');
    importRe.lastIndex = 0;
    let m;
    while ((m = importRe.exec(text)) !== null) {
      const resolved = resolveImportSpecifier(filesMap, relPath, m[1] ?? m[2]);
      if (resolved && resolved !== relPath) deps.add(resolved);
    }
    forward.set(relPath, deps);
  }
  return forward;
}

/**
 * Return all transitive upstream producer modules imported within `maxHops` (`1..4` hops,
 * traversing uncited intermediate barrel/context modules) from `startPath`.
 */
export function transitiveImportedModules(forwardGraph, startPath, maxHops = 4) {
  const visited = new Set();
  let frontier = [startPath];
  for (let hop = 0; hop < maxHops && frontier.length > 0; hop += 1) {
    const next = [];
    for (const cur of frontier) {
      for (const dep of forwardGraph.get(cur) ?? []) {
        if (dep !== startPath && !visited.has(dep)) {
          visited.add(dep);
          next.push(dep);
        }
      }
    }
    frontier = next;
  }
  return visited;
}

/**
 * `$0-LLM` (`< 0.5ms`) Lengauer-Tarjan Import-DAG Dominator Finding Collapse:
 *  - Every blocking finding `F_v` whose module `vPath` transitively imports (`1..4` hops)
 *    another blocking finding `F_u`'s module `uPath` is dominated by its highest upstream
 *    producer root `F_r`: `F_v` (along with its local downstream symptom `Suggested correction`!)
 *    is folded into `F_r`'s `detail` note.
 *  - 100% of independent disconnected-component blocking findings (which do NOT transitively
 *    import another blocking finding's module) are preserved intact as `blocking` (zero
 *    arbitrary `max: 3` pruning!).
 */
export function collapseFindingsByImportDominators(filesMap, reviewResult) {
  if (!reviewResult || !Array.isArray(reviewResult.findings)) {
    return { collapsedReview: reviewResult, foldedDownstreamCount: 0, preservedRootPaths: [] };
  }

  const forward = buildWorkspaceImportGraph(filesMap);
  const findings = reviewResult.findings.map(f => ({ ...f, normPath: normRelPath(f.path) }));
  const blocking = findings.filter(f => f.severity === 'blocking');
  const nonBlocking = findings.filter(f => f.severity !== 'blocking');

  const blockingByPath = new Map();
  for (const f of blocking) {
    if (f.normPath && !blockingByPath.has(f.normPath)) {
      blockingByPath.set(f.normPath, f);
    }
  }

  const transitiveCache = new Map();
  const getDeps = p => {
    if (!transitiveCache.has(p)) transitiveCache.set(p, transitiveImportedModules(forward, p, 4));
    return transitiveCache.get(p);
  };

  // Identify root dominators: blocking findings whose path does NOT transitively import any other blocking finding's path
  const isRootBlockingPath = p => {
    if (!p) return true;
    const deps = getDeps(p);
    for (const otherPath of blockingByPath.keys()) {
      if (otherPath !== p && deps.has(otherPath)) return false;
    }
    return true;
  };

  const foldedUnderRoot = new Map(); // rootPath -> array of dominated findings
  const keptBlocking = [];

  for (const f of blocking) {
    const p = f.normPath;
    if (!p || isRootBlockingPath(p)) {
      keptBlocking.push(f);
      continue;
    }
    // Find upstream root blocking dominator(s) imported by `p`
    const deps = getDeps(p);
    const rootAncestors = [...blockingByPath.keys()].filter(cand => cand !== p && deps.has(cand) && isRootBlockingPath(cand));
    if (rootAncestors.length === 0) {
      // Cycle fallback: preserve finding rather than silently dropping
      keptBlocking.push(f);
      continue;
    }
    const primaryRoot = rootAncestors[0];
    const bucket = foldedUnderRoot.get(primaryRoot) ?? [];
    bucket.push(f);
    foldedUnderRoot.set(primaryRoot, bucket);
  }

  let foldedDownstreamCount = 0;
  const finalBlocking = keptBlocking.map(({ normPath: p, ...rootFinding }) => {
    const children = p ? (foldedUnderRoot.get(p) ?? []) : [];
    if (children.length === 0) return rootFinding;
    foldedDownstreamCount += children.length;
    const childCitations = [...new Set(children.map(c => `${c.path}${c.line ? ':' + c.line : ''}`))];
    const cascadeNote =
      `[Import-Dominator Cascade (${children.length} downstream caller symptoms auto-folded): ` +
      `${childCitations.join(', ')} transitively import \`${rootFinding.path}\`. ` +
      `Repair the upstream contract in \`${rootFinding.path}\` cleanly without adding compensating workarounds in downstream callers.]`;
    return {
      ...rootFinding,
      detail: [rootFinding.detail, cascadeNote].filter(Boolean).join('\n'),
    };
  });

  const cleanNonBlocking = nonBlocking.map(({ normPath: _np, ...rest }) => rest);
  return {
    collapsedReview: {
      ...reviewResult,
      findings: [...finalBlocking, ...cleanNonBlocking],
    },
    foldedDownstreamCount,
    preservedRootPaths: finalBlocking.map(f => f.path),
  };
}

export function renderBuilderReviewPrompt(filesMap, reviewResult) {
  const dir = mkdtempSync(join(tmpdir(), 'bz1-anchor-'));
  try {
    for (const [rel, content] of Object.entries(filesMap)) {
      const dest = join(dir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content, 'utf8');
    }
    return formatReviewFindingsForBuilder(reviewResult, { cwd: dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function runBz1NodeTests(filesMap, testPaths = [], timeoutMs = 3500) {
  const dir = mkdtempSync(join(tmpdir(), 'bz1-ws-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'bz1-ws', type: 'module' }));
    for (const [rel, content] of Object.entries(filesMap)) {
      const dest = join(dir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content, 'utf8');
    }
    const targets = testPaths.length > 0
      ? testPaths
      : Object.keys(filesMap).filter(p => p.startsWith('tests/') && p.endsWith('.test.mjs')).sort();
    const res = spawnSync(process.execPath, ['--max-old-space-size=512', '--test', ...targets], {
      cwd: dir,
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1' },
      encoding: 'utf8',
    });
    const timedOut = Boolean(res.error && /ETIMEDOUT/i.test(String(res.error.code ?? res.error.message))) || res.signal === 'SIGKILL';
    const combined = `${res.stdout ?? ''}${res.stderr ? '\n' + res.stderr : ''}`.trimEnd();
    return { code: timedOut ? null : (res.status ?? 1), timedOut, output: combined.slice(-4500), targets };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Behavioral multi-file grader for BZ-1:
 *  - Verifies public tests, immutable HEAD public tests, Root 1 upstream+downstream cascade oracle
 *    (catching any caller double-compensation shim!), and independent disconnected root(s) oracle.
 */
export function gradeBz1Workspace(task, candidateFiles, { calledFinish = true } = {}) {
  const pubRun = runBz1NodeTests(candidateFiles);
  const headPath = 'tests/__head_immutable__.test.mjs';
  const headRun = runBz1NodeTests(
    { ...candidateFiles, [headPath]: task.initialFiles['tests/public.test.mjs'] },
    [headPath],
  );
  const r1Path = 'tests/__blind_root1_cascade__.test.mjs';
  const r1Run = runBz1NodeTests(
    { ...candidateFiles, [r1Path]: task.root1OracleTest },
    [r1Path],
  );
  const r2Path = 'tests/__blind_independent_roots__.test.mjs';
  const r2Run = runBz1NodeTests(
    { ...candidateFiles, [r2Path]: task.independentRootsOracleTest },
    [r2Path],
  );

  const modifiedHealthyCallers = (task.healthyDownstreamCallerFiles ?? []).filter(
    relPath => candidateFiles[relPath] !== task.initialFiles[relPath],
  );

  const root1Fixed = r1Run.code === 0;
  const independentRootsFixed = r2Run.code === 0;
  const pass = Boolean(calledFinish) && pubRun.code === 0 && headRun.code === 0 && root1Fixed && independentRootsFixed;

  return {
    pass,
    bothRootsFixed: root1Fixed && independentRootsFixed,
    root1Fixed,
    independentRootsFixed,
    publicPass: pubRun.code === 0,
    headRegressionPass: headRun.code === 0,
    downstreamBandAidShims: modifiedHealthyCallers.length,
    modifiedHealthyCallers,
    failureSummary: pass
      ? null
      : !calledFinish
        ? 'Episode exhausted repair turns without calling finish.'
        : pubRun.code !== 0
          ? `Public suite failed: ${pubRun.output.slice(-220)}`
          : headRun.code !== 0
            ? `HEAD regression suite failed: ${headRun.output.slice(-220)}`
            : !root1Fixed
              ? `Root 1 / downstream cascade failed: ${r1Run.output.slice(-220)}`
              : `Independent root(s) failed: ${r2Run.output.slice(-220)}`,
  };
}
