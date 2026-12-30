// Language-Agnostic & Python $0 Downstream Regression Selector with Provenance Diagnostics,
// Full Source Import Scan, Diff-Symbol Caller Boost, and Subsystem-Diverse Batching (Study 1).
//
// QuickJS-bundle safe: uses only `existsSync`, `lstatSync`, `readdirSync`, `readFileSync`,
// `statSync`, and `execFileSync` (no V8/Node runtime hooks).

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, posix, relative } from 'node:path';

const SKIP_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv', 'dist', 'build', '.pytest_cache']);
const GENERIC_PY_SEGMENTS = new Set(['src', 'lib', 'pkg', 'internal', 'core', 'common', 'utils', 'util', 'helpers', 'test', 'tests', 'unittests']);
const GENERIC_PY_STEMS = new Set(['__init__', 'utils', 'helpers', 'common', 'types', 'base', 'core', 'main', 'index', 'config']);
const STOCK_SCAN_CAP = 450;
const STOCK_TOP_K = 5;

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function readBounded(cwd, rel, maxBytes = 24_576) {
  const abs = join(cwd, rel);
  if (!existsSync(abs)) return null;
  try {
    const st = statSync(abs);
    if (!st.isFile()) return null;
    const raw = readFileSync(abs, 'utf8');
    return raw.length > maxBytes ? raw.slice(0, maxBytes) : raw;
  } catch {
    return null;
  }
}

export function isTestFilePath(rel) {
  const p = toPosix(rel);
  return /(?:^|\/)(?:test|tests|unittests|__tests__)\/|_(?:test)\.py$|(?:^|\/)test_[^/]+\.py$/i.test(p);
}

export function isRunnablePythonTestFile(rel) {
  const p = toPosix(rel);
  if (!p.endsWith('.py')) return false;
  const base = posix.basename(p).toLowerCase();
  if (base === '__init__.py' || base === 'conftest.py') return false;
  return base.startsWith('test_') || base.endsWith('_test.py') || base.endsWith('_tests.py');
}

export function isSlowPyIntegrationPath(rel) {
  return /(?:^|\/)(?:integration|functional|e2e|end_to_end|system|performance|benchmarks?)\//i.test(toPosix(rel));
}

export function listRepositoryPythonFiles(cwd) {
  const out = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(ent.name)) continue;
      const abs = join(dir, ent.name);
      try {
        const lst = lstatSync(abs);
        if (lst.isSymbolicLink()) continue;
        if (lst.isDirectory()) walk(abs);
        else if (extname(ent.name).toLowerCase() === '.py') out.push(toPosix(relative(cwd, abs)));
      } catch {
        // skip unreadable entries
      }
    }
  };
  walk(cwd);
  return out.sort();
}

function pythonModuleKeysForFile(rel) {
  const clean = toPosix(rel).replace(/\.py$/, '');
  const parts = clean.split('/').filter(Boolean);
  if (parts.at(-1) === '__init__') parts.pop();
  if (parts.length === 0) return [];
  const keys = [parts.join('.')];
  if (parts[0] === 'src' && parts.length > 1) keys.push(parts.slice(1).join('.'));
  return keys;
}

export function extractPythonImports(source, importerRel, dottedToPath) {
  const targets = new Set();
  const lines = String(source ?? '').replace(/\r\n/g, '\n').replace(/\\\n/g, ' ');
  const importerDirParts = posix.dirname(importerRel).split('/').filter((p) => p && p !== '.');
  const effectiveDirParts = importerDirParts[0] === 'src' ? importerDirParts.slice(1) : importerDirParts;

  const resolveDotted = (modName, importedNames = []) => {
    const cleanMod = modName.trim();
    if (cleanMod && dottedToPath.has(cleanMod)) targets.add(dottedToPath.get(cleanMod));
    for (const sym of importedNames) {
      const candidate = cleanMod ? `${cleanMod}.${sym}` : sym;
      if (dottedToPath.has(candidate)) targets.add(dottedToPath.get(candidate));
    }
  };

  for (const m of lines.matchAll(/^[ \t]*from[ \t]+(\.*[A-Za-z_][\w.]*|\.+)[ \t]+import[ \t]+(?:\(([^)]*)\)|([^\n#]+))/gm)) {
    const rawMod = m[1];
    const namesRaw = (m[2] ?? m[3] ?? '')
      .split(',')
      .map((part) => part.trim().split(/\s+as\s+/)[0].trim())
      .filter((n) => /^[A-Za-z_]\w*$/.test(n));
    const dotMatch = /^(\.+)(.*)$/.exec(rawMod);
    if (dotMatch) {
      const up = dotMatch[1].length - 1;
      const suffix = dotMatch[2];
      if (up <= effectiveDirParts.length) {
        const baseParts = effectiveDirParts.slice(0, effectiveDirParts.length - up);
        const fullDotted = [...baseParts, ...(suffix ? suffix.split('.') : [])].join('.');
        resolveDotted(fullDotted, namesRaw);
      }
    } else {
      resolveDotted(rawMod, namesRaw);
    }
  }

  for (const m of lines.matchAll(/^[ \t]*import[ \t]+([^\n#]+)/gm)) {
    for (const clause of m[1].split(',')) {
      const mod = clause.trim().split(/\s+as\s+/)[0].trim();
      if (/^[A-Za-z_][\w.]*$/.test(mod)) resolveDotted(mod);
    }
  }

  targets.delete(importerRel);
  return targets;
}

/**
 * Derive modified Python source files directly from Git working tree (never edit/write calls alone).
 */
export function listModifiedPythonSourcesFromGit(cwd) {
  try {
    const out = execFileSync('git', ['status', '--porcelain'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const edited = [];
    for (const line of out.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const rel = toPosix(line.slice(3).trim());
      if (rel.endsWith('.py') && !isTestFilePath(rel)) edited.push(rel);
    }
    return [...new Set(edited)].sort();
  } catch {
    return [];
  }
}

/**
 * Extract modified Python class/function/attribute identifiers from `git diff HEAD -- *.py`.
 */
export function extractModifiedPythonSymbols(cwd) {
  let diff = '';
  try {
    diff = execFileSync('git', ['diff', '-U5', 'HEAD', '--', '*.py'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    diff = '';
  }
  const syms = new Set();
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    for (const m of line.matchAll(/\b(?:class|def)\s+([A-Za-z_][A-Za-z0-9_]{3,})\b/g)) {
      if (!/^__/.test(m[1])) syms.add(m[1]);
    }
    if (line.startsWith('+')) {
      for (const m of line.matchAll(/getattr\s*\([^,]+,\s*['"]([A-Za-z_][A-Za-z0-9_]{3,})['"]/g)) {
        syms.add(m[1]);
      }
      for (const m of line.matchAll(/\b([A-Z][A-Za-z0-9_]{4,})\b/g)) {
        if (!/^(?:True|False|None|Error|ValueError|TypeError|KeyError|AttributeError)$/.test(m[1])) {
          syms.add(m[1]);
        }
      }
    }
  }
  return [...syms].sort();
}

function subsystemKeyForTest(testRel) {
  const dir = toPosix(dirname(testRel));
  const parts = dir.split('/').filter(Boolean);
  // Strip leading `test`/`tests`/`unittests` prefixes to identify consumer subsystem (e.g., `tools/cmake`, `model`, `graph`)
  const stripped = parts.filter((p) => !/^(?:test|tests|unittests|unit|integration)$/.test(p.toLowerCase()));
  if (stripped.length >= 2) return `${stripped[0]}/${stripped[1]}`;
  if (stripped.length === 1) return stripped[0];
  return dir || '.';
}

/**
 * Faithful replica of stock `rothermel-verify.mjs` `collectPythonAffectedTests` WITH full
 * structured provenance diagnostics explaining why any test was dropped or evicted.
 */
export function selectStockPythonTestsWithDiagnostics({ cwd, seeds, verifiedTestFiles = new Set() }) {
  const allPy = listRepositoryPythonFiles(cwd);
  const pyTests = [];
  const pySources = [];
  for (const rel of allPy) {
    if (isRunnablePythonTestFile(rel)) pyTests.push(rel);
    else if (!isTestFilePath(rel)) pySources.push(rel);
  }
  const candidateScores = new Map();
  const hopPaths = new Map();
  const recordHit = (testRel, score, pathDesc) => {
    const prev = candidateScores.get(testRel);
    if (prev === undefined || score < prev) {
      candidateScores.set(testRel, score);
      hopPaths.set(testRel, pathDesc);
    }
  };

  for (const seed of seeds) {
    const stem = posix.basename(seed, '.py').toLowerCase();
    const dirSegments = posix.dirname(seed).split('/').filter((s) => s && s !== '.');
    const domainSegments = dirSegments.slice(1).filter((s) => !GENERIC_PY_SEGMENTS.has(s.toLowerCase()));
    const parentSeg = dirSegments.at(-1)?.toLowerCase() ?? '';
    const specificStem = !GENERIC_PY_STEMS.has(stem) && stem.length >= 4;

    for (const testRel of pyTests) {
      const testBase = posix.basename(testRel).toLowerCase();
      const testDirLower = posix.dirname(testRel).toLowerCase();
      const matchesStemName =
        testBase === `test_${stem}.py` ||
        testBase === `${stem}_test.py` ||
        testBase === `${stem}_tests.py` ||
        testBase === `${stem}tests.py` ||
        testBase === `test${stem}.py`;
      if (matchesStemName && (specificStem || (parentSeg && !GENERIC_PY_SEGMENTS.has(parentSeg) && testDirLower.split('/').includes(parentSeg)))) {
        recordHit(testRel, 0, `name:${seed}`);
        continue;
      }
      if (domainSegments.length >= 2) {
        const subSuffix = domainSegments.slice(0, 2).join('/').toLowerCase();
        if (testDirLower.endsWith(`/${subSuffix}`) || testDirLower.includes(`/${subSuffix}/`)) {
          recordHit(testRel, 1, `dir:${seed}`);
        }
      }
    }
  }

  const dottedToPath = new Map();
  for (const srcRel of [...pySources, ...seeds]) {
    for (const key of pythonModuleKeysForFile(srcRel)) {
      if (!dottedToPath.has(key)) dottedToPath.set(key, srcRel);
    }
  }

  const seedTopPkgs = new Set(seeds.map((s) => s.split('/')[0]).filter(Boolean));
  const prioritizedSources = pySources.filter((s) => seedTopPkgs.has(s.split('/')[0]));
  const orderedTests = [...pyTests].sort((a, b) => Number(isSlowPyIntegrationPath(a)) - Number(isSlowPyIntegrationPath(b)));
  const fullScanCandidates = [...new Set([...seeds, ...orderedTests, ...prioritizedSources])];
  const scanList = fullScanCandidates.slice(0, STOCK_SCAN_CAP);
  const droppedFromScanCap = fullScanCandidates.slice(STOCK_SCAN_CAP);
  const droppedSourcesCount = droppedFromScanCap.filter((f) => !isTestFilePath(f)).length;
  const droppedTestsCount = droppedFromScanCap.filter((f) => isTestFilePath(f)).length;

  const reverseImporters = new Map();
  for (const rel of scanList) {
    const src = readBounded(cwd, rel);
    if (!src) continue;
    for (const target of extractPythonImports(src, rel, dottedToPath)) {
      if (!reverseImporters.has(target)) reverseImporters.set(target, new Set());
      reverseImporters.get(target).add(rel);
    }
  }

  const pyTestSet = new Set(pyTests);
  const visited = new Map(seeds.map((s) => [s, { depth: 0, chain: [s] }]));
  const queue = [...seeds];
  while (queue.length > 0) {
    const cur = queue.shift();
    const { depth, chain } = visited.get(cur);
    if (depth >= 2) continue;
    const importers = reverseImporters.get(cur);
    if (!importers) continue;
    for (const imp of importers) {
      const nextDepth = depth + 1;
      const nextChain = [...chain, imp];
      if (pyTestSet.has(imp)) recordHit(imp, nextDepth, nextChain.join(' -> '));
      if (!visited.has(imp) && !pyTestSet.has(imp)) {
        visited.set(imp, { depth: nextDepth, chain: nextChain });
        queue.push(imp);
      }
    }
  }

  const ranked = [...candidateScores.entries()]
    .filter(([t]) => !verifiedTestFiles.has(t))
    .sort(([a, sa], [b, sb]) => {
      const slowDiff = Number(isSlowPyIntegrationPath(a)) - Number(isSlowPyIntegrationPath(b));
      if (slowDiff !== 0) return slowDiff;
      if (sa !== sb) return sa - sb;
      return a.localeCompare(b);
    });

  const selected = ranked.slice(0, STOCK_TOP_K).map(([t]) => t);
  const evictedByTopK = ranked.slice(STOCK_TOP_K).map(([t, score]) => ({
    test: t,
    score,
    hopPath: hopPaths.get(t),
  }));

  return {
    selected,
    diagnostics: {
      totalPySources: pySources.length,
      totalPyTests: pyTests.length,
      scanCap: STOCK_SCAN_CAP,
      droppedFromScanCapCount: droppedFromScanCap.length,
      droppedSourcesCount,
      droppedTestsCount,
      candidatesWithHopPaths: ranked.map(([t, score]) => ({ test: t, score, hopPath: hopPaths.get(t) })),
      evictedByTopK,
    },
  };
}

/**
 * Upgraded `$0` Python selector:
 * 1. Scans import headers across ALL repo `.py` sources & fast tests (no 450 source starvation).
 * 2. Depth-3 reverse-import BFS for fast unit tests (depth-2 for slow integration tests).
 * 3. Diff-symbol caller & Mock-fixture boost (`ConanFileDependencies`, `from_node`, `local_aliases`, `Mock`).
 * 4. Subsystem-diverse round-robin selection across distinct consumer directories, batched up to
 *    `maxBatchSize` (default 12) fast unit tests into ONE single command.
 */
export function selectDiverseBatchedPythonTests({
  cwd,
  seeds,
  verifiedTestFiles = new Set(),
  maxBatchSize = 12,
}) {
  const allPy = listRepositoryPythonFiles(cwd);
  const pyTests = [];
  const pySources = [];
  for (const rel of allPy) {
    if (isRunnablePythonTestFile(rel)) pyTests.push(rel);
    else if (!isTestFilePath(rel)) pySources.push(rel);
  }
  if (seeds.length === 0 || pyTests.length === 0) {
    return { selected: [], diagnostics: { totalPySources: pySources.length, totalPyTests: pyTests.length, modifiedSymbols: [], candidatesWithHopPaths: [], evictedByTopK: [] } };
  }

  const candidateInfo = new Map();
  const recordHit = (testRel, score, hopPath, boost = 0) => {
    const prev = candidateInfo.get(testRel);
    const effScore = score - boost;
    if (!prev || effScore < prev.effScore) {
      candidateInfo.set(testRel, {
        test: testRel,
        baseScore: score,
        boost,
        effScore,
        hopPath,
        subsystem: subsystemKeyForTest(testRel),
        isSlow: isSlowPyIntegrationPath(testRel),
      });
    }
  };

  // Name/directory seed matching
  for (const seed of seeds) {
    const stem = posix.basename(seed, '.py').toLowerCase();
    const dirSegments = posix.dirname(seed).split('/').filter((s) => s && s !== '.');
    const domainSegments = dirSegments.slice(1).filter((s) => !GENERIC_PY_SEGMENTS.has(s.toLowerCase()));
    const parentSeg = dirSegments.at(-1)?.toLowerCase() ?? '';
    const specificStem = !GENERIC_PY_STEMS.has(stem) && stem.length >= 4;
    for (const testRel of pyTests) {
      const testBase = posix.basename(testRel).toLowerCase();
      const testDirLower = posix.dirname(testRel).toLowerCase();
      const matchesStemName =
        testBase === `test_${stem}.py` || testBase === `${stem}_test.py` || testBase === `${stem}_tests.py`;
      if (matchesStemName && (specificStem || (parentSeg && !GENERIC_PY_SEGMENTS.has(parentSeg) && testDirLower.split('/').includes(parentSeg)))) {
        recordHit(testRel, 0, `name:${seed}`, 0);
        continue;
      }
      if (domainSegments.length >= 2) {
        const subSuffix = domainSegments.slice(0, 2).join('/').toLowerCase();
        if (testDirLower.endsWith(`/${subSuffix}`) || testDirLower.includes(`/${subSuffix}/`)) {
          recordHit(testRel, 1, `dir:${seed}`, 0);
        }
      }
    }
  }

  // Full source + fast-test import graph (NEVER drop prioritizedSources!)
  const dottedToPath = new Map();
  for (const srcRel of [...pySources, ...seeds]) {
    for (const key of pythonModuleKeysForFile(srcRel)) {
      if (!dottedToPath.has(key)) dottedToPath.set(key, srcRel);
    }
  }

  const reverseImporters = new Map();
  const modifiedSymbols = extractModifiedPythonSymbols(cwd);
  const symbolRegexes = modifiedSymbols.map((s) => ({ sym: s, re: new RegExp(`\\b${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`) }));
  const testBodies = new Map();

  for (const rel of [...new Set([...seeds, ...pySources, ...pyTests])]) {
    const src = readBounded(cwd, rel, 16_384);
    if (!src) continue;
    if (isRunnablePythonTestFile(rel)) testBodies.set(rel, src);
    for (const target of extractPythonImports(src, rel, dottedToPath)) {
      if (!reverseImporters.has(target)) reverseImporters.set(target, new Set());
      reverseImporters.get(target).add(rel);
    }
  }

  // Depth-3 BFS for fast unit tests, depth-2 for slow integration tests
  const pyTestSet = new Set(pyTests);
  const visited = new Map(seeds.map((s) => [s, { depth: 0, chain: [s] }]));
  const queue = [...seeds];
  while (queue.length > 0) {
    const cur = queue.shift();
    const { depth, chain } = visited.get(cur);
    if (depth >= 3) continue;
    const importers = reverseImporters.get(cur);
    if (!importers) continue;
    for (const imp of importers) {
      const nextDepth = depth + 1;
      const nextChain = [...chain, imp];
      if (pyTestSet.has(imp)) {
        const isSlow = isSlowPyIntegrationPath(imp);
        if (nextDepth <= (isSlow ? 2 : 3)) {
          const body = testBodies.get(imp) ?? '';
          const symHits = symbolRegexes.filter(({ re }) => re.test(body)).length;
          const hasMock = /\b(?:Mock|MagicMock|SimpleNamespace)\b/.test(body);
          const boost = (symHits > 0 ? 0.4 : 0) + (hasMock && nextDepth >= 2 ? 0.3 : 0);
          recordHit(imp, nextDepth, nextChain.join(' -> '), boost);
        }
      } else if (!visited.has(imp)) {
        visited.set(imp, { depth: nextDepth, chain: nextChain });
        queue.push(imp);
      }
    }
  }

  // Direct diff-symbol reference sweep across fast unit tests (catches dynamic/mock callers even if indirect)
  if (symbolRegexes.length > 0) {
    for (const testRel of pyTests) {
      if (isSlowPyIntegrationPath(testRel)) continue;
      const body = testBodies.get(testRel) ?? '';
      const hit = symbolRegexes.find(({ re }) => re.test(body));
      if (hit && !candidateInfo.has(testRel)) {
        recordHit(testRel, 2.5, `symbol:${hit.sym}`, 0.3);
      }
    }
  }

  const allCandidates = [...candidateInfo.values()].filter((c) => !verifiedTestFiles.has(c.test));
  allCandidates.sort((a, b) => {
    if (a.isSlow !== b.isSlow) return Number(a.isSlow) - Number(b.isSlow);
    if (a.effScore !== b.effScore) return a.effScore - b.effScore;
    return a.test.localeCompare(b.test);
  });

  // Subsystem-diverse round-robin selection across distinct consumer directories!
  const bySubsystem = new Map();
  for (const cand of allCandidates) {
    const key = `${cand.isSlow ? 'slow:' : 'fast:'}${cand.subsystem}`;
    if (!bySubsystem.has(key)) bySubsystem.set(key, []);
    bySubsystem.get(key).push(cand);
  }
  const buckets = [...bySubsystem.values()].sort((a, b) => {
    if (a[0].isSlow !== b[0].isSlow) return Number(a[0].isSlow) - Number(b[0].isSlow);
    if (a[0].effScore !== b[0].effScore) return a[0].effScore - b[0].effScore;
    return a[0].subsystem.localeCompare(b[0].subsystem);
  });

  const selected = [];
  const pickedSet = new Set();
  let round = 0;
  while (selected.length < maxBatchSize) {
    let added = false;
    for (const bucket of buckets) {
      if (round < bucket.length && selected.length < maxBatchSize) {
        const item = bucket[round];
        if (!pickedSet.has(item.test)) {
          pickedSet.add(item.test);
          selected.push(item.test);
          added = true;
        }
      }
    }
    if (!added) break;
    round += 1;
  }

  const evictedByTopK = allCandidates.filter((c) => !pickedSet.has(c.test));
  return {
    selected,
    diagnostics: {
      totalPySources: pySources.length,
      totalPyTests: pyTests.length,
      droppedFromScanCapCount: 0,
      modifiedSymbols,
      subsystemsCovered: [...new Set(selected.map(subsystemKeyForTest))].sort(),
      candidatesWithHopPaths: allCandidates.map((c) => ({ test: c.test, score: c.effScore, hopPath: c.hopPath, subsystem: c.subsystem })),
      evictedByTopK: evictedByTopK.map((c) => ({ test: c.test, score: c.effScore, hopPath: c.hopPath })),
    },
  };
}

export function formatBatchedPythonSelectorHold(selectedTests) {
  if (!selectedTests || selectedTests.length === 0) return null;
  return [
    '[modulator: downstream-regression-selector] Affected downstream unit test(s) across consumer subsystems have not been executed since your edits.',
    `Run them in a single batch command: \`python3 -m unittest ${selectedTests.join(' ')}\``,
    'Fix any regression uncovered in production code (without weakening existing tests) and re-run until green.',
  ].join('\n');
}
