// $0-LLM (<1.5ms) Alias & Morphologically-Decompounded Stem Missing-Path Resolver
// Targets packs/universal/pack.json (missing-path lines 103-135),
// src/adapters/pi/observations.mjs (captureDirectoryListing(cwd, dirname(path)) lines 3195-3204),
// and src/habit-guards.mjs (selectNearbyCheckoutFiles lines 524-546).
import { posix } from 'node:path';

const TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec|unit)\.[A-Za-z0-9]+$/i;

export function listSingleDirEntries(workspaceFiles, dirRel) {
  const cleanDir = !dirRel || dirRel === '.' ? '' : dirRel.replace(/^\/+|\/+$/g, '');
  const prefix = cleanDir ? `${cleanDir}/` : '';
  const entries = new Set();
  let dirExists = cleanDir === '';

  for (const fp of Object.keys(workspaceFiles)) {
    if (!cleanDir) {
      const seg = fp.split('/')[0];
      entries.add(fp.includes('/') ? `${seg}/` : seg);
    } else if (fp.startsWith(prefix)) {
      dirExists = true;
      const rest = fp.slice(prefix.length);
      const seg = rest.split('/')[0];
      entries.add(rest.includes('/') ? `${seg}/` : seg);
    }
  }
  return dirExists ? [...entries].sort() : null;
}

// Exact copy of shipped selectNearbyCheckoutFiles from src/habit-guards.mjs:524-546
export function selectNearbyCheckoutFilesShipped(allFiles, rawTarget, maxNearby = 20) {
  if (!Array.isArray(allFiles) || allFiles.length === 0) return [];
  const targetStr = typeof rawTarget === 'string' ? rawTarget.trim().replace(/\\/g, '/') : '';
  const cleanRel = targetStr.replace(/^\.\/+|^\/+/, '');
  const targetDir = cleanRel ? (posix.dirname(cleanRel) === '.' ? '' : posix.dirname(cleanRel)) : '';
  const topSeg = cleanRel ? cleanRel.split('/')[0] : '';
  const rawBase = targetStr ? targetStr.split('/').filter(Boolean).pop() ?? '' : '';
  const stem = rawBase.replace(/\.(?:test|spec)\.[A-Za-z0-9]+$|\.[A-Za-z0-9]+$/, '').toLowerCase();

  const scored = allFiles.map((file) => {
    let score = 0;
    const fDir = posix.dirname(file) === '.' ? '' : posix.dirname(file);
    if (targetDir && fDir === targetDir) score += 100;
    else if (targetDir && (fDir.startsWith(`${targetDir}/`) || targetDir.startsWith(`${fDir}/`))) score += 60;
    if (topSeg && file.startsWith(`${topSeg}/`)) score += 30;
    if (stem && stem.length >= 3 && file.toLowerCase().includes(stem)) score += 40;
    return { file, score };
  });
  scored.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  return scored.slice(0, maxNearby).map((s) => s.file);
}

export function decompoundStemTokens(str) {
  const cleaned = String(str ?? '')
    .replace(/\.(?:mjs|cjs|js|ts|tsx|jsx|json)$/gi, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();

  const rawTokens = cleaned.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  const stop = new Set(['src', 'dist', 'build', 'lib', 'out', 'packages', 'index', 'mjs', 'js', 'ts']);
  const stems = new Set();
  for (const tok of rawTokens) {
    if (stop.has(tok)) continue;
    stems.add(tok);
    // Light morphological stem normalization (prorater -> prorat, converter -> convert, calculator -> calculat)
    const norm = tok.replace(/(?:er|or|ing|tion|s)$/, '');
    if (norm.length >= 3) stems.add(norm);
  }
  return [...stems];
}

function extractModuleExports(src) {
  const names = new Set();
  const text = String(src ?? '');
  for (const m of text.matchAll(/\bexport\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z0-9_$]+)/g)) {
    names.add(m[1]);
  }
  for (const m of text.matchAll(/\bexport\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) {
      const sm = part.trim().match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
      if (sm) names.add(sm[2] || sm[1]);
    }
  }
  return [...names];
}

function matchWildcardPattern(pattern, target, replacementTemplate) {
  const starIdx = pattern.indexOf('*');
  if (starIdx === -1) {
    return pattern === target ? replacementTemplate.replace(/^\.\//, '') : null;
  }
  const pre = pattern.slice(0, starIdx);
  const post = pattern.slice(starIdx + 1);
  if (!target.startsWith(pre) || !target.endsWith(post)) return null;
  const captured = target.slice(pre.length, target.length - post.length);
  return replacementTemplate.replace('*', captured).replace(/^\.\//, '');
}

function snapCandidateToExistingFile(candidateRel, allFilesSet, allFiles) {
  const clean = String(candidateRel ?? '').replace(/^\.\//, '');
  if (!clean) return [];
  if (allFilesSet.has(clean)) return [clean];
  const baseNoExt = clean.replace(/\.(?:js|mjs|cjs|ts|tsx)$/, '');
  const hits = [];
  for (const ext of ['.mjs', '.ts', '.js', '/index.mjs', '/index.ts']) {
    if (allFilesSet.has(baseNoExt + ext)) hits.push(baseNoExt + ext);
  }
  if (hits.length > 0) return hits;

  // Also check kebab/snake/camel variation within the same resolved package directory!
  const dir = posix.dirname(baseNoExt);
  const leafTokens = decompoundStemTokens(posix.basename(baseNoExt));
  if (dir && dir !== '.' && leafTokens.length > 0) {
    for (const f of allFiles) {
      if (!f.startsWith(`${dir}/`)) continue;
      const fToks = new Set(decompoundStemTokens(posix.basename(f)));
      if (leafTokens.some((t) => fToks.has(t))) hits.push(f);
    }
  }
  return hits;
}

export function resolveAliasAndStemCandidates(workspaceFiles, rawMissingPath, maxResults = 6) {
  const allFiles = Object.keys(workspaceFiles).sort();
  const allFilesSet = new Set(allFiles);
  const target = String(rawMissingPath ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '');

  const aliasMatches = new Map(); // filePath -> reason

  // 1. package.json#imports (#*)
  if (workspaceFiles['package.json']) {
    try {
      const pkg = JSON.parse(workspaceFiles['package.json']);
      for (const [pat, dest] of Object.entries(pkg.imports ?? {})) {
        const destStr = typeof dest === 'string' ? dest : dest?.default;
        if (typeof destStr !== 'string') continue;
        // Match `#foo` or `foo` if leading `#` was stripped
        for (const probe of [target, target.startsWith('#') ? target : `#${target}`]) {
          const mapped = matchWildcardPattern(pat, probe, destStr);
          if (mapped) {
            for (const f of snapCandidateToExistingFile(mapped, allFilesSet, allFiles)) {
              aliasMatches.set(f, `package.json#imports "${pat}"`);
            }
          }
        }
      }
    } catch {}
  }

  // 2. tsconfig.json#compilerOptions.paths (@*)
  if (workspaceFiles['tsconfig.json']) {
    try {
      const ts = JSON.parse(workspaceFiles['tsconfig.json']);
      const baseUrl = String(ts?.compilerOptions?.baseUrl ?? '.').replace(/^\.$|^\.\//, '');
      for (const [pat, targets] of Object.entries(ts?.compilerOptions?.paths ?? {})) {
        for (const dest of Array.isArray(targets) ? targets : []) {
          const mapped = matchWildcardPattern(pat, target, baseUrl ? `${baseUrl}/${dest}` : dest);
          if (mapped) {
            for (const f of snapCandidateToExistingFile(mapped, allFilesSet, allFiles)) {
              if (!aliasMatches.has(f)) aliasMatches.set(f, `tsconfig#paths "${pat}"`);
            }
          }
        }
      }
    } catch {}
  }

  // 3. Monorepo packages/*/package.json#name (@scope/pkg/subpath)
  for (const fp of allFiles) {
    if (!/^packages\/[^/]+\/package\.json$/.test(fp)) continue;
    try {
      const subPkg = JSON.parse(workspaceFiles[fp]);
      const pkgName = subPkg?.name;
      const pkgDir = posix.dirname(fp);
      if (pkgName && (target === pkgName || target.startsWith(`${pkgName}/`))) {
        const rest = target === pkgName ? 'index' : target.slice(pkgName.length + 1);
        for (const cand of [`${pkgDir}/src/${rest}`, `${pkgDir}/${rest}`]) {
          for (const f of snapCandidateToExistingFile(cand, allFilesSet, allFiles)) {
            if (!aliasMatches.has(f)) aliasMatches.set(f, `workspace package "${pkgName}"`);
          }
        }
      }
    } catch {}
  }

  // 4. Compiled dist/ | build/ | out/ -> src/ or packages/*/src/
  const distStripped = target.replace(/^(?:dist|build|out|lib)\//, '');
  if (distStripped !== target) {
    for (const f of snapCandidateToExistingFile(`src/${distStripped}`, allFilesSet, allFiles)) {
      if (!aliasMatches.has(f)) aliasMatches.set(f, 'dist->src mapping');
    }
    for (const fp of allFiles) {
      const m = /^(packages\/[^/]+\/src)\//.exec(fp);
      if (m) {
        for (const f of snapCandidateToExistingFile(`${m[1]}/${posix.basename(distStripped)}`, allFilesSet, allFiles)) {
          if (!aliasMatches.has(f)) aliasMatches.set(f, 'dist->package/src mapping');
        }
      }
    }
  }

  // 5. Morphological decompounded sub-token IDF + exported symbol scoring
  const queryTokens = decompoundStemTokens(target);
  const fileDocData = allFiles.map((file) => {
    const exports = file.endsWith('.mjs') ? extractModuleExports(workspaceFiles[file]) : [];
    const tokens = new Set([
      ...decompoundStemTokens(file),
      ...exports.flatMap((e) => decompoundStemTokens(e)),
    ]);
    return { file, exports, tokens };
  });

  const df = new Map();
  for (const qt of queryTokens) {
    let count = 0;
    for (const d of fileDocData) if (d.tokens.has(qt)) count++;
    df.set(qt, count);
  }

  const N = allFiles.length || 1;
  const ranked = fileDocData
    .map((d) => {
      let score = aliasMatches.has(d.file) ? 200 : 0;
      let matchedSubtokens = 0;
      for (const qt of queryTokens) {
        if (d.tokens.has(qt)) {
          matchedSubtokens++;
          score += 15 * Math.log(1 + N / (1 + (df.get(qt) ?? 0)));
        }
      }
      if (matchedSubtokens >= 2) score += 25;
      return {
        file: d.file,
        exports: d.exports,
        aliasReason: aliasMatches.get(d.file) ?? null,
        score,
      };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
    .slice(0, maxResults);

  // Nearest existing ancestor directory (eliminates observations.mjs 'directory_listing_failed'!)
  let anc = posix.dirname(target);
  let nearestAncestor = '.';
  while (anc && anc !== '.' && anc !== '/') {
    if (listSingleDirEntries(workspaceFiles, anc) !== null) {
      nearestAncestor = anc;
      break;
    }
    anc = posix.dirname(anc);
  }

  return { candidates: ranked, nearestAncestor };
}

export function buildMissingPathRecoveryNotice(workspaceFiles, rawMissingPath, arm) {
  const allFiles = Object.keys(workspaceFiles).sort();
  const cleanTarget = String(rawMissingPath ?? '').trim().replace(/^\.\//, '');

  if (arm === 'stock-dirname-missing-path') {
    const parent = posix.dirname(cleanTarget);
    const entries = listSingleDirEntries(workspaceFiles, parent);
    if (!entries) {
      // Exact observations.mjs:3196-3202 bug: dirname(path) ENOENT blanks facts.nearby & pushes 'directory_listing_failed'
      return { text: '', directoryListingFailed: true };
    }
    return {
      text: `That path does not exist. Nearby entries in ${parent}: ${entries.slice(0, 40).join(', ')}`,
      directoryListingFailed: false,
    };
  }

  if (arm === 'shipped-habit-nearby-inventory') {
    const testFiles = allFiles.filter((f) => TEST_FILE_RE.test(f));
    const nearbyFiles = selectNearbyCheckoutFilesShipped(allFiles, cleanTarget, 20);
    return {
      text: [
        '[path-inventory] Use checkout-relative paths ONLY:',
        `- Existing test files: ${testFiles.slice(0, 25).join(', ') || '(none yet)'}`,
        `- Existing checkout files near target: ${nearbyFiles.slice(0, 20).join(', ') || '(none)'}`,
        '- Rule: Only pass verified checkout-relative paths listed above (or returned by ls/find) to read/edit.',
      ].join('\n'),
      directoryListingFailed: false,
    };
  }

  if (arm === 'alias-and-decompounded-stem-path-resolver') {
    const { candidates, nearestAncestor } = resolveAliasAndStemCandidates(workspaceFiles, cleanTarget, 6);
    const lines = [
      `[Modulator: Resolved Checkout Candidates for '${rawMissingPath}' (nearest existing dir: '${nearestAncestor}')]`,
    ];
    if (candidates.length === 0) {
      const topEntries = listSingleDirEntries(workspaceFiles, nearestAncestor) ?? [];
      lines.push(`  Entries in '${nearestAncestor}': ${topEntries.join(', ')}`);
    } else {
      for (const c of candidates) {
        const tag = c.aliasReason ? ` [${c.aliasReason}]` : '';
        const exp = c.exports.length > 0 ? ` (exports: ${c.exports.slice(0, 3).join(', ')})` : '';
        lines.push(`  - ${c.file}${tag}${exp}`);
      }
    }
    return {
      text: lines.join('\n'),
      directoryListingFailed: false,
      topCandidate: candidates[0]?.file ?? null,
    };
  }

  return { text: '', directoryListingFailed: false };
}
