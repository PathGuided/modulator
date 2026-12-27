// $0-LLM (<4ms) Turn-1 Lynch Wayfinding & Hub-Centrality Topology Sheet for src/env-fact-sheet.mjs
// Scientific source: Kevin Lynch (1960, The Image of the City, MIT Press — districts, nodes/hubs, paths)
// & Linton C. Freeman (1978, Social Networks 1(3):215-239 — In-Degree Centrality).

import { ENV_FACT_SHEET_MAX_CHARS, formatEnvFactSheet } from '../../../src/env-fact-sheet.mjs';

export const TOPOLOGY_MAX_CHARS = 420;
if (TOPOLOGY_MAX_CHARS > ENV_FACT_SHEET_MAX_CHARS) {
  throw new Error('TOPOLOGY_MAX_CHARS must fit within shipped ENV_FACT_SHEET_MAX_CHARS (480)');
}

const DEFAULT_BASE_FACTS = Object.freeze({
  os: 'darwin',
  arch: 'arm64',
  node: 'v24.9.0',
  tmpdir: '/tmp',
  tmpdirRealpath: '/private/tmp',
  markers: ['node'],
  git: { head: 'e15a9f05', dirtyCount: 0 },
});

const RE_REL_IMPORT =
  /(?:^\s*import\s+(?:[^'"]+?\s+from\s+)?|^\s*export\s+\{[^}]*\}\s+from\s+)['"](\.[^'"]+)['"]/gm;
const RE_EXPORT_DECL =
  /^\s*export\s+(?:async\s+function|function|class|const|let|var)\s+([A-Za-z0-9_$]+)/gm;

function resolveRelativePath(rel, fromFile) {
  const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '.';
  const out = [];
  for (const seg of `${dir}/${rel}`.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

/**
 * Deterministically compute package.json scripts, 2-level directory districts,
 * and static ES-module in-degree hub centrality in <4ms ($0-LLM).
 */
export function analyzeWorkspaceTopology(files) {
  const allPaths = Object.keys(files).sort();

  // 1. Runnable scripts from package.json
  let scripts = [];
  if (typeof files['package.json'] === 'string') {
    try {
      const pkg = JSON.parse(files['package.json']);
      if (pkg?.scripts && typeof pkg.scripts === 'object') {
        scripts = Object.keys(pkg.scripts);
      }
    } catch {
      scripts = [];
    }
  }

  // 2. Two-level directory districts (Lynch 1960 districts)
  const districtCounts = new Map();
  for (const p of allPaths) {
    if (!p.includes('/')) continue;
    const segs = p.split('/');
    const district = segs.length >= 3 ? `${segs[0]}/${segs[1]}` : segs[0];
    districtCounts.set(district, (districtCounts.get(district) ?? 0) + 1);
  }
  const districts = [...districtCounts.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([dir, cnt]) => `${dir}(${cnt})`);

  // 3. Static ES-module import fan-in (Freeman 1978 in-degree centrality) + exported symbols
  const codePaths = allPaths.filter((p) => /\.(?:mjs|js|ts|tsx)$/.test(p));
  const codeSet = new Set(codePaths);
  const inDegree = new Map(codePaths.map((p) => [p, 0]));
  const exportsByFile = new Map();

  for (const p of codePaths) {
    const src = String(files[p] ?? '');
    const seenTargets = new Set();
    for (const m of src.matchAll(RE_REL_IMPORT)) {
      const resolved = resolveRelativePath(m[1], p);
      const candidate = codeSet.has(resolved)
        ? resolved
        : codeSet.has(`${resolved}.mjs`)
          ? `${resolved}.mjs`
          : null;
      if (candidate && candidate !== p && !seenTargets.has(candidate)) {
        seenTargets.add(candidate);
        inDegree.set(candidate, (inDegree.get(candidate) ?? 0) + 1);
      }
    }
    const syms = [];
    for (const em of src.matchAll(RE_EXPORT_DECL)) {
      if (!syms.includes(em[1])) syms.push(em[1]);
    }
    exportsByFile.set(p, syms);
  }

  const hubs = codePaths
    .map((p) => ({
      path: p,
      inDegree: inDegree.get(p) ?? 0,
      exports: exportsByFile.get(p) ?? [],
    }))
    .filter((h) => h.inDegree >= 2)
    .sort((a, b) => b.inDegree - a.inDegree || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  return { scripts, districts, hubs, allPaths };
}

function fitLinesToBudget(lines, maxChars) {
  const out = [];
  let used = 0;
  for (const line of lines) {
    const sep = out.length === 0 ? 0 : 1;
    if (used + sep + line.length <= maxChars) {
      out.push(line);
      used += sep + line.length;
    } else {
      const avail = maxChars - used - sep;
      if (avail >= 16) {
        out.push(`${line.slice(0, avail - 1)}…`);
      }
      break;
    }
  }
  return out.join('\n');
}

/**
 * Render the Turn-1 environment/topology fact sheet for one of the 3 registered arms.
 * All 3 arms are strictly <= TOPOLOGY_MAX_CHARS (420 chars), within shipped ENV_FACT_SHEET_MAX_CHARS (480).
 */
export function buildTopologyFactSheet(files, arm, baseFacts = DEFAULT_BASE_FACTS) {
  if (arm === 'stock-env-fact-sheet') {
    return formatEnvFactSheet(baseFacts, { maxChars: TOPOLOGY_MAX_CHARS });
  }

  const compactHost = `host: ${baseFacts.os}/${baseFacts.arch} node=${baseFacts.node} git=${baseFacts.git.head} clean`;

  if (arm === 'char-matched-flat-filelist') {
    const allPaths = Object.keys(files).sort();
    const header = `[environment fact sheet]\n${compactHost}\nfiles: `;
    const budget = TOPOLOGY_MAX_CHARS - header.length;
    const picked = [];
    let len = 0;
    for (const p of allPaths) {
      const piece = picked.length === 0 ? p : `, ${p}`;
      if (len + piece.length <= budget) {
        picked.push(p);
        len += piece.length;
      } else {
        const rem = allPaths.length - picked.length;
        const suffix = ` (+${rem} more)`;
        while (picked.length > 0 && picked.join(', ').length + suffix.length > budget) {
          picked.pop();
        }
        return `${header}${picked.join(', ')}${suffix}`;
      }
    }
    return `${header}${picked.join(', ')}`;
  }

  if (arm === 'lynch-hub-topology-sheet') {
    const flatRef = buildTopologyFactSheet(files, 'char-matched-flat-filelist', baseFacts);
    const effectiveCap = Math.min(TOPOLOGY_MAX_CHARS, flatRef.length);
    const topo = analyzeWorkspaceTopology(files);

    const lines = [
      '[environment fact sheet]',
      compactHost,
    ];
    if (topo.scripts.length > 0) {
      lines.push(`scripts: ${topo.scripts.slice(0, 4).join(', ')}`);
    }
    if (topo.districts.length > 0) {
      lines.push(`districts: ${topo.districts.join(', ')}`);
    }
    if (topo.hubs.length > 0) {
      const hubEntries = topo.hubs.slice(0, 4).map((h) => {
        const symPart = h.exports.length > 0 ? `{${h.exports.slice(0, 2).join(',')}}` : '';
        return `${h.path}[in=${h.inDegree}]${symPart}`;
      });
      lines.push(`hubs: ${hubEntries.join('; ')}`);
    }

    return fitLinesToBudget(lines, effectiveCap);
  }

  throw new Error(`Unknown topology fact-sheet arm: ${arm}`);
}
