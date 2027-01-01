// Discovered-Path vs Verified-Scope Verification Radar (`discovered-path-radar`).
//
// Directly addresses OPA Turn 148 & Study E (`discovered-path-verification-radar`, double `advance`
// `5/16 -> 15/16`, `0.48x` cost-per-pass, `0/4` clean-control regressions):
// 1. Tracks `editedProdFiles`, `discoveredProdFiles` (from `read`, `grep`, and `bash` search/list output),
//    and `$0` static sibling-symbol / file-stem matches across workspace packages.
// 2. Parses passing test commands (`node --test`, `go test`, `pytest`, `cargo test`, `vitest`, `jest`,
//    `mix test`, etc.) into package/file coverage AND name-selector coverage (`-run`, `-k`, `-t`,
//    `--test-name-pattern`, `--testNamePattern`, `--grep`, `--filter`).
// 3. Catches BOTH unverified sibling packages (`src/deps/` when only `test/cmd.test.mjs` ran) AND
//    same-package selector-excluded discovered files (`go test ./cmd -run 'TestBuild|TestCheck'` run 4x
//    excluding discovered `cmd/deps.go` -> `cmd/deps_test.go` / `TestDeps*`!).
//
// QuickJS / embedded-bundle safe: uses only `existsSync`, `lstatSync`, `readdirSync`, `readFileSync`.

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, posix, relative, sep } from 'node:path';
import { invokesTestRunner } from './verification-integrity.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';
import { classifyModuleVerificationScope, moduleCoveredByVerification } from './rothermel-verify.mjs';
import { isProductionCheckoutSourcePath, productionModuleStem } from './repair-repro-gate.mjs';

const MAX_WORKSPACE_FILES = 600;
const MAX_SOURCE_READ_BYTES = 96 * 1024;

const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'vendor', 'third_party', 'dist', 'build', 'target',
  '_build', 'coverage', '.venv', 'venv', '__pycache__', '.next', '.turbo',
]);

const CODE_EXTS = new Set([
  '.mjs', '.js', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx',
  '.py', '.go', '.rs', '.rb', '.ex', '.exs', '.java', '.kt', '.cs', '.php', '.c', '.cc', '.cpp',
]);

const RE_FILTER_ARG =
  /(?:^|\s)(?:-run|--run|-k|-t|--test-name-pattern|--testNamePattern|--grep|--filter)(?:=|\s+)(?:'([^']+)'|"([^"]+)"|(\S+))/g;

export function packageOfRepoPath(relPath) {
  const norm = String(relPath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
  const parts = norm.split('/').filter(Boolean);
  if (parts.length >= 3 && /^(?:src|pkg|internal|lib|app|packages|crates|v\d+)$/i.test(parts[0])) {
    return `${parts[0]}/${parts[1]}`;
  }
  if (parts.length >= 2) return parts[0];
  return '.';
}

function readBoundedUtf8(absPath) {
  try {
    const st = lstatSync(absPath, { throwIfNoEntry: false });
    if (!st || !st.isFile() || st.isSymbolicLink() || st.size > MAX_SOURCE_READ_BYTES) return null;
    const raw = readFileSync(absPath, 'utf8');
    return raw.includes('\u0000') ? null : raw;
  } catch {
    return null;
  }
}

function scanWorkspaceCodeInventory(cwd, focusRelPaths = []) {
  const srcSet = new Set();
  const testSet = new Set();
  if (!cwd || !existsSync(cwd)) return { srcFiles: [], testFiles: [] };

  const recordFile = (full) => {
    const rel = relative(cwd, full).split(sep).join('/');
    if (!rel || rel.startsWith('..')) return;
    if (isBaselineTestFilePath(rel)) testSet.add(rel);
    else if (isProductionCheckoutSourcePath(rel)) srcSet.add(rel);
  };

  const walk = (dir, depth = 0, budget = MAX_WORKSPACE_FILES) => {
    if (depth > 5 || srcSet.size + testSet.size >= budget) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (srcSet.size + testSet.size >= budget) break;
      if (ent.name.startsWith('.') || SKIP_DIRS.has(ent.name)) continue;
      if (ent.isSymbolicLink()) continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1, budget);
      } else if (ent.isFile() && CODE_EXTS.has(extname(ent.name).toLowerCase())) {
        recordFile(full);
      }
    }
  };

  // First index the immediate & parent/sibling directories of edited and discovered paths
  // so 20,000-file monorepos (`pkg/scheduler/...`, `crates/oxc_...`, `packages/core/...`) never
  // truncate alphabetically in unrelated top-level directories before reaching active packages!
  const priorityDirs = new Set();
  for (const rel of focusRelPaths) {
    const norm = String(rel ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
    if (!norm) continue;
    const dir = posix.dirname(norm);
    if (dir && dir !== '.') {
      priorityDirs.add(dir);
      const parent = posix.dirname(dir);
      if (parent && parent !== '.') priorityDirs.add(parent);
    }
  }
  for (const tDir of ['tests', 'test', '__tests__']) {
    if (existsSync(join(cwd, tDir))) priorityDirs.add(tDir);
  }
  for (const relDir of priorityDirs) {
    const absDir = join(cwd, relDir);
    if (existsSync(absDir)) walk(absDir, 0, Math.floor(MAX_WORKSPACE_FILES * 0.7));
  }

  // Then fill remaining budget from workspace root
  walk(cwd, 0, MAX_WORKSPACE_FILES);
  return { srcFiles: [...srcSet].sort(), testFiles: [...testSet].sort() };
}

function extractDefinedSymbols(sourceText) {
  const syms = new Set();
  if (!sourceText) return syms;
  for (const m of sourceText.matchAll(/\b(?:(?:export\s+)?(?:async\s+)?function|def|func(?:\s+\([^)]+\))?|pub\s+(?:async\s+)?fn)\s+([A-Za-z_][A-Za-z0-9_]{3,})\b/g)) {
    const name = m[1];
    if (!/^(?:main|init|new|default|setup|teardown|helper|run)$/i.test(name)) {
      syms.add(name);
    }
  }
  return syms;
}

function stemsEquivalent(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const ca = String(a).replace(/[-_]/g, '');
  const cb = String(b).replace(/[-_]/g, '');
  return ca.length >= 6 && ca === cb;
}

function goTargetCoversDir(target, dir) {
  const normDir = !dir || dir === '' ? '.' : dir;
  if (target === '...') return true;
  if (target === '.') return normDir === '.';
  if (target.endsWith('/...')) {
    const base = target.slice(0, -4);
    return normDir === base || normDir.startsWith(`${base}/`);
  }
  return normDir === target;
}

function extractGoTestTargets(cmd) {
  if (!/\bgo\s+test\b/.test(cmd)) return [];
  const cdMatch = /(?:^|&&|;)\s*cd\s+(['"]?)([A-Za-z0-9_./-]+)\1\s*&&\s*[^\n]*?\bgo\s+test\b/.exec(cmd);
  const cdPrefix = cdMatch ? cdMatch[2].replace(/^\.\//, '').replace(/\/+$/, '') : '';
  const targets = [];
  for (const rawArg of cmd.split(/\s+/)) {
    const arg = rawArg.replace(/^['"]|['";)&|]+$/g, '');
    if (arg === './...' || arg === '...') {
      targets.push(cdPrefix ? `${cdPrefix}/...` : '...');
    } else if (arg === '.' || arg === './') {
      targets.push(cdPrefix || '.');
    } else if (arg.startsWith('./')) {
      const clean = arg.slice(2).replace(/\/+$/, '');
      if (clean) targets.push(cdPrefix ? `${cdPrefix}/${clean}` : clean);
    }
  }
  return [...new Set(targets)];
}

export function resolveNpmScriptTestCommand(command, cwd = null) {
  const cmd = String(command ?? '').trim();
  if (!cwd) return cmd;
  // Bare `npm test`, `npm run test`, `pnpm test`, `pnpm run test`, `yarn test`, `yarn run test`
  if (!/^(?:npm|pnpm|yarn)\s+(?:run\s+)?test\s*$/i.test(cmd)) return cmd;
  const rawPkg = readBoundedUtf8(join(cwd, 'package.json'));
  if (!rawPkg) return cmd;
  try {
    const pkg = JSON.parse(rawPkg);
    const script = typeof pkg?.scripts?.test === 'string' ? pkg.scripts.test.trim() : '';
    if (script) return invokesTestRunner(script, cwd) ? script : null;
  } catch {
    // ignore malformed package.json
  }
  return cmd;
}

/**
 * Parse a test command into `{ isFullUnfiltered, filterPatterns, explicitTargets, cmd }`.
 */
export function parseTestCommandScope(command, allPackages = [], testFiles = [], cwd = null) {
  const rawCmd = String(command ?? '').trim();
  const cmd = resolveNpmScriptTestCommand(rawCmd, cwd);
  if (!cmd) return null;

  const filterPatterns = [];
  for (const m of cmd.matchAll(RE_FILTER_ARG)) {
    const pat = m[1] ?? m[2] ?? m[3] ?? '';
    if (pat) filterPatterns.push(pat);
  }
  // Cargo positional test filter: `cargo test my_filter_name`
  const cargoPositional = /\bcargo\s+test(?:\s+--[\w-]+(?:\s+\S+)?)*\s+([A-Za-z_][A-Za-z0-9_:]{2,})\b/.exec(cmd);
  if (cargoPositional && !cargoPositional[1].startsWith('-')) {
    filterPatterns.push(cargoPositional[1]);
  }

  // A path in --ignore or a sibling with the same basename is not a target.
  // Use the same resolved paths and per-directory exclusions as the finish gate.
  if (!filterPatterns.length && /\bpytest\b/.test(cmd)) {
    const scope = classifyModuleVerificationScope(cmd, cwd);
    if (scope.isTestRun && !scope.isFullSuite) {
      const verified = new Set([...scope.unfilteredTestPaths, ...scope.directories]);
      return {
        cmd: rawCmd,
        isFullUnfiltered: false,
        hasFilter: false,
        filterPatterns,
        explicitTestFiles: testFiles.filter(tf => moduleCoveredByVerification(tf, verified)),
        explicitPackages: [],
      };
    }
  }

  if (!invokesTestRunner(rawCmd, cwd)) return null;

  // A Go package target runs its own tests, unlike a single test file
  // whose path happens to contain the same package name, and running a Go
  // subpackage (`./pkg/scheduler/internal/queue`) does NOT run `./pkg/scheduler`.
  const isGoTest = /\bgo\s+test\b/.test(cmd);
  const hasGoRace = isGoTest && /(?:^|\s)--?race(?:\s|=|$)/.test(cmd);
  const goTargets = isGoTest ? extractGoTestTargets(cmd) : [];
  const isWildcardGoFull = isGoTest && goTargets.includes('...');
  const explicitTestFiles = [];
  for (const tf of testFiles) {
    const ranPackage =
      tf.endsWith('_test.go') &&
      goTargets.some((target) => goTargetCoversDir(target, posix.dirname(tf)));
    if (
      ranPackage ||
      (!isGoTest && (cmd.includes(tf) || (tf.includes('/') && cmd.includes(posix.basename(tf))))) ||
      (isGoTest && cmd.includes(tf))
    ) {
      explicitTestFiles.push(tf);
    }
  }

  const explicitPackages = [];
  for (const pkg of allPackages) {
    if (pkg === '.') continue;
    if (isGoTest && goTargets.length > 0) {
      if (!isWildcardGoFull && goTargets.some((target) => goTargetCoversDir(target, pkg))) {
        explicitPackages.push(pkg);
      }
      continue;
    }
    const shortPkg = pkg.split('/').pop();
    if (
      cmd.includes(pkg) ||
      new RegExp(`(?:^|[\\s'"/])\\.?/?${shortPkg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:/\\.\\.\\.|/|$|[\\s'"])`).test(cmd)
    ) {
      explicitPackages.push(pkg);
    }
  }

  const hasFilter = filterPatterns.length > 0;
  const hasPathRestriction =
    (!isWildcardGoFull &&
      (explicitTestFiles.length > 0 ||
        explicitPackages.length > 0 ||
        (isGoTest && goTargets.length > 0))) ||
    /\b(?:test|tests|__tests__|spec|specs)\/[A-Za-z0-9_./-]+/.test(cmd);

  return {
    cmd: rawCmd,
    isFullUnfiltered: !hasFilter && !hasPathRestriction,
    hasFilter,
    filterPatterns,
    explicitTestFiles: [...new Set(explicitTestFiles)],
    explicitPackages: [...new Set(explicitPackages)],
    isGoTest,
    hasGoRace,
    goTargets: isGoTest && goTargets.length === 0 && !cmd.includes('.go') ? ['.'] : goTargets,
  };
}

function selectorMatchesStem(filterPatterns, stem, testRelPaths = [], cwd = null) {
  if (!filterPatterns || filterPatterns.length === 0) return true;
  const normStem = String(stem ?? '').toLowerCase();
  if (!normStem) return true;

  for (const pat of filterPatterns) {
    let re = null;
    try {
      re = new RegExp(pat, 'i');
    } catch {
      re = null;
    }
    if ((re && re.test(normStem)) || pat.toLowerCase().includes(normStem)) {
      return true;
    }
    // Check if the selector matches any declared test function inside the stem's test file(s)
    if (cwd && re) {
      for (const tf of testRelPaths) {
        const txt = readBoundedUtf8(join(cwd, tf));
        if (!txt) continue;
        for (const tm of txt.matchAll(/\b(?:func\s+(Test[A-Za-z0-9_]+)|def\s+(test_[A-Za-z0-9_]+)|(?:test|it)\s*\(\s*['"`]([^'"`]+)['"`]|fn\s+([A-Za-z0-9_]+))\b/g)) {
          const tName = tm[1] || tm[2] || tm[3] || tm[4] || '';
          if (tName && re.test(tName)) return true;
        }
      }
    }
  }
  return false;
}

export function createDiscoveredPathRadar() {
  const editedProdFiles = new Set();
  const discoveredProdFiles = new Set(); // Discovered via grep / read / ls
  const verifiedPackagesUnfiltered = new Set();
  const verifiedTestFilesUnfiltered = new Set();
  const verifiedFilesBySelector = new Set();
  const verifiedGoDirsWithRace = new Set();
  const packageFilteredRuns = new Map(); // pkg -> Array<filterPatterns[]>
  const narrowCommandCounts = new Map(); // cmd -> count
  let fullSuiteRuns = 0;
  let fullSuiteGoRaceRuns = 0;
  let sawAnyGoRaceRun = false;
  let totalPassingTestRuns = 0;
  let midBuildRadarNotes = 0;
  let finishHoldsDelivered = 0;
  let cachedInventory = null;
  let cachedFocusKey = '';
  let cachedCwd = null;
  const fileTextCache = new Map();

  function reset() {
    editedProdFiles.clear();
    discoveredProdFiles.clear();
    verifiedPackagesUnfiltered.clear();
    verifiedTestFilesUnfiltered.clear();
    verifiedFilesBySelector.clear();
    verifiedGoDirsWithRace.clear();
    packageFilteredRuns.clear();
    narrowCommandCounts.clear();
    fullSuiteRuns = 0;
    fullSuiteGoRaceRuns = 0;
    sawAnyGoRaceRun = false;
    totalPassingTestRuns = 0;
    midBuildRadarNotes = 0;
    finishHoldsDelivered = 0;
    cachedInventory = null;
    cachedFocusKey = '';
    cachedCwd = null;
    fileTextCache.clear();
  }

  function readCachedText(cwd, relPath) {
    if (fileTextCache.has(relPath)) return fileTextCache.get(relPath);
    const txt = readBoundedUtf8(join(cwd, relPath));
    if (fileTextCache.size < 800) fileTextCache.set(relPath, txt);
    return txt;
  }

  function ensureInventory(cwd) {
    if (!cwd) return { srcFiles: [], testFiles: [], allPackages: [], testsByPkg: new Map(), testsBySourceFile: new Map() };
    const focusDirs = [...new Set([...editedProdFiles, ...discoveredProdFiles].map((p) => posix.dirname(p)))].sort().join('|');
    if (cachedInventory && cachedCwd === cwd && cachedFocusKey === focusDirs) return cachedInventory;

    const { srcFiles, testFiles } = scanWorkspaceCodeInventory(cwd, [...editedProdFiles, ...discoveredProdFiles]);
    const allPackages = [...new Set(srcFiles.map(packageOfRepoPath))].sort();
    const testsByPkg = new Map(allPackages.map((p) => [p, new Set()]));
    const testsBySourceFile = new Map();
    const stemCounts = new Map();
    for (const sf of srcFiles) {
      const st = productionModuleStem(sf);
      if (st) {
        const key = st.length >= 6 ? st.replace(/[-_]/g, '') : st;
        stemCounts.set(key, (stemCounts.get(key) ?? 0) + 1);
      }
    }

    for (const tf of testFiles) {
      const tStem = productionModuleStem(tf);
      const tfPkg = packageOfRepoPath(tf);
      if (testsByPkg.has(tfPkg)) {
        testsByPkg.get(tfPkg).add(tf);
      }
      const body = readCachedText(cwd, tf) ?? '';
      // A Python package name must be a whole identifier. For example,
      // "pass" in b/test_app.py does not reference sibling package "a".
      const names = tf.endsWith('.py') ? new Set(body.match(/\w+/g)) : null;
      const referencesPackage = pkg => (names && /^\w+$/.test(pkg)) ? names.has(pkg) : body.includes(pkg);
      for (const pkg of allPackages) {
        const shortPkg = pkg.split('/').pop().toLowerCase();
        if (
          (pkg !== '.' && referencesPackage(pkg)) ||
          (shortPkg.length >= 3 && (body.includes(`/${shortPkg}/`) || body.includes(`/${shortPkg}.`) || tStem === shortPkg))
        ) {
          testsByPkg.get(pkg).add(tf);
        }
      }
      for (const sf of srcFiles) {
        const sPkg = packageOfRepoPath(sf);
        const sShortPkg = sPkg.split('/').pop().toLowerCase();
        const sStem = productionModuleStem(sf);
        const sStemKey = sStem && sStem.length >= 6 ? sStem.replace(/[-_]/g, '') : sStem;
        const matchedStem = stemsEquivalent(tStem, sStem);
        const samePkgOrReferenced =
          body.includes(sf) ||
          tfPkg === sPkg ||
          sPkg === '.' ||
          referencesPackage(sPkg) ||
          (sShortPkg.length >= 3 && (body.includes(`/${sShortPkg}/`) || body.includes(`.${sShortPkg}.`) || tStem === sShortPkg)) ||
          (sStem && stemCounts.get(sStemKey) === 1 && matchedStem);
        if (
          samePkgOrReferenced &&
          (body.includes(sf) ||
            (sStem.length >= 3 &&
              (matchedStem ||
                body.includes(`/${posix.basename(sf)}`) ||
                body.includes(`/${sStem}'`) ||
                body.includes(`/${sStem}"`))))
        ) {
          if (!testsBySourceFile.has(sf)) testsBySourceFile.set(sf, new Set());
          testsBySourceFile.get(sf).add(tf);
        }
      }
    }

    cachedInventory = { srcFiles, testFiles, allPackages, testsByPkg, testsBySourceFile };
    cachedFocusKey = focusDirs;
    cachedCwd = cwd;
    return cachedInventory;
  }

  function observePathAccess({ cwd, pathVal, isEdit = false } = {}) {
    if (!cwd || !pathVal) return;
    const res = resolveInsideCheckout(cwd, String(pathVal));
    if (!res.ok || !res.relPath) return;
    const rel = res.relPath.replaceAll('\\', '/');
    if (isEdit) fileTextCache.delete(rel);
    if (!isProductionCheckoutSourcePath(rel)) return;
    discoveredProdFiles.add(rel);
    if (isEdit) {
      editedProdFiles.add(rel);
    }
  }

  function observeSearchOrListOutput({ cwd, outputText = '' } = {}) {
    if (!cwd || typeof outputText !== 'string' || !outputText.trim()) return;
    const inv = ensureInventory(cwd);
    if (inv.srcFiles.length === 0) return;
    const slice = outputText.slice(0, 16_000);
    for (const sf of inv.srcFiles) {
      if (slice.includes(sf)) {
        discoveredProdFiles.add(sf);
      }
    }
  }

  function observeTestCommand({ cwd, command = '', passed = false } = {}) {
    if (!cwd || !command || !passed) return;
    // The module classifier also understands pytest launchers with --directory.
    if (!/\bpytest\b/.test(command) && !invokesTestRunner(command, cwd)) return;
    const inv = ensureInventory(cwd);
    const scope = parseTestCommandScope(command, inv.allPackages, inv.testFiles, cwd);
    if (!scope) return;

    totalPassingTestRuns += 1;
    if (scope.isGoTest && scope.hasGoRace) {
      sawAnyGoRaceRun = true;
      if (scope.isFullUnfiltered) {
        fullSuiteGoRaceRuns += 1;
      } else if (!scope.hasFilter) {
        const allGoDirs = new Set(
          [...inv.srcFiles, ...inv.testFiles]
            .filter((f) => f.endsWith('.go'))
            .map((f) => posix.dirname(f)),
        );
        for (const goDir of allGoDirs) {
          if ((scope.goTargets ?? []).some((target) => goTargetCoversDir(target, goDir))) {
            verifiedGoDirsWithRace.add(goDir);
          }
        }
      }
    }
    if (scope.isFullUnfiltered) {
      fullSuiteRuns += 1;
      for (const pkg of inv.allPackages) verifiedPackagesUnfiltered.add(pkg);
      for (const tf of inv.testFiles) verifiedTestFilesUnfiltered.add(tf);
      return;
    }

    narrowCommandCounts.set(scope.cmd, (narrowCommandCounts.get(scope.cmd) ?? 0) + 1);

    if (!scope.hasFilter) {
      for (const tf of scope.explicitTestFiles) {
        verifiedTestFilesUnfiltered.add(tf);
        for (const [pkg, tset] of inv.testsByPkg.entries()) {
          if (tset.has(tf)) verifiedPackagesUnfiltered.add(pkg);
        }
      }
      for (const pkg of scope.explicitPackages) {
        verifiedPackagesUnfiltered.add(pkg);
      }
    } else {
      // Command had a restrictive `-run` / `-k` / `--test-name-pattern` selector!
      // Only credit stems/tests actually matched by that selector (OPA `-run 'TestBuild|TestCheck'` fix!).
      const targetPkgs = scope.explicitPackages.length > 0 ? scope.explicitPackages : inv.allPackages;
      for (const pkg of targetPkgs) {
        const list = packageFilteredRuns.get(pkg) ?? [];
        list.push(scope.filterPatterns);
        packageFilteredRuns.set(pkg, list);
      }
      for (const sf of inv.srcFiles) {
        const pkg = packageOfRepoPath(sf);
        if (!targetPkgs.includes(pkg)) continue;
        const stem = productionModuleStem(sf);
        const fileTests = [...(inv.testsBySourceFile.get(sf) ?? [])];
        if (selectorMatchesStem(scope.filterPatterns, stem, fileTests, cwd)) {
          verifiedFilesBySelector.add(sf);
        }
      }
    }
  }

  function collectMissingGoRaceTargets(inv, allEdited) {
    if (!sawAnyGoRaceRun || fullSuiteGoRaceRuns > 0) return [];
    const editedGoByDir = new Map();
    for (const ef of allEdited) {
      if (!ef.endsWith('.go')) continue;
      const goDir = posix.dirname(ef);
      const list = editedGoByDir.get(goDir) ?? [];
      list.push(ef);
      editedGoByDir.set(goDir, list);
    }
    const missing = [];
    for (const [goDir, files] of editedGoByDir.entries()) {
      if (verifiedGoDirsWithRace.has(goDir)) continue;
      const dirTests = inv.testFiles.filter(
        (tf) => tf.endsWith('_test.go') && posix.dirname(tf) === goDir,
      );
      if (dirTests.length === 0) continue;
      missing.push({
        pkg: goDir,
        kind: 'missing_go_race',
        missingRace: true,
        excludedByFilter: false,
        files: files.sort().slice(0, 4),
        tests: dirTests.sort().slice(0, 4),
      });
    }
    return missing;
  }

  function evaluate({ cwd = null, editedPaths = [], ruledOutPaths = [] } = {}) {
    if (!cwd) {
      return {
        fullSuiteRuns,
        totalPassingTestRuns,
        narrowCommandCounts: Object.fromEntries(narrowCommandCounts),
        unverifiedTargets: [],
      };
    }

    const inv = ensureInventory(cwd);
    const ruledOut = new Set(
      (ruledOutPaths || []).map((p) => String(p).replaceAll('\\', '/').replace(/^\.\//, '')),
    );
    const allEdited = new Set(editedProdFiles);
    for (const raw of editedPaths || []) {
      const res = resolveInsideCheckout(cwd, String(raw));
      if (res.ok && res.relPath && isProductionCheckoutSourcePath(res.relPath)) {
        allEdited.add(res.relPath.replaceAll('\\', '/'));
      }
    }

    if (allEdited.size === 0 || totalPassingTestRuns === 0) {
      return {
        fullSuiteRuns,
        totalPassingTestRuns,
        narrowCommandCounts: Object.fromEntries(narrowCommandCounts),
        unverifiedTargets: [],
      };
    }

    const missingGoRaceTargets = collectMissingGoRaceTargets(inv, allEdited);
    if (fullSuiteRuns > 0) {
      return {
        fullSuiteRuns,
        totalPassingTestRuns,
        narrowCommandCounts: Object.fromEntries(narrowCommandCounts),
        unverifiedTargets: missingGoRaceTargets,
      };
    }

    const editedPackages = new Set([...allEdited].map(packageOfRepoPath));
    const editedStems = new Set([...allEdited].map(productionModuleStem));
    const editedSymbols = new Set();
    for (const ef of allEdited) {
      const txt = readBoundedUtf8(join(cwd, ef));
      for (const sym of extractDefinedSymbols(txt)) editedSymbols.add(sym);
    }

    // Candidate production files requiring verification coverage:
    // (a) edited production files,
    // (b) discovered production files (read/grepped), and
    // (c) static sibling-symbol or file-stem matches in other packages!
    const candidateFiles = new Map(); // relPath -> reason ('edited' | 'discovered' | 'sibling_symbol')
    for (const ef of allEdited) candidateFiles.set(ef, 'edited');
    for (const df of discoveredProdFiles) {
      if (!candidateFiles.has(df) && !ruledOut.has(df)) candidateFiles.set(df, 'discovered');
    }
    for (const sf of inv.srcFiles) {
      if (candidateFiles.has(sf) || ruledOut.has(sf)) continue;
      const pkg = packageOfRepoPath(sf);
      if (editedPackages.has(pkg)) continue;
      const stemMatch = editedStems.has(productionModuleStem(sf));
      let symMatch = false;
      if (!stemMatch && editedSymbols.size > 0) {
        const syms = extractDefinedSymbols(readBoundedUtf8(join(cwd, sf)));
        for (const s of syms) {
          if (editedSymbols.has(s)) {
            symMatch = true;
            break;
          }
        }
      }
      if (stemMatch || symMatch) {
        candidateFiles.set(sf, 'sibling_symbol');
      }
    }

    const unverifiedByKey = new Map();
    for (const [sf, kind] of candidateFiles.entries()) {
      const pkg = packageOfRepoPath(sf);
      const stem = productionModuleStem(sf);
      const stemTests = [...(inv.testsBySourceFile.get(sf) ?? [])].sort();
      const pkgTests = [...(inv.testsByPkg.get(pkg) ?? [])].sort();
      const associatedTests = stemTests.length > 0 ? stemTests : pkgTests;
      if (associatedTests.length === 0) continue;

      const anyAssocTestRanUnfiltered = associatedTests.some((tf) => verifiedTestFilesUnfiltered.has(tf));
      const pkgRanUnfiltered = stemTests.length === 0 && verifiedPackagesUnfiltered.has(pkg);
      const selectorCovered = verifiedFilesBySelector.has(sf);

      // Same-package non-edited files only trigger when a filter actively excluded their dedicated stem test
      // OR when they were explicitly discovered via search/read!
      if (pkgRanUnfiltered || anyAssocTestRanUnfiltered || selectorCovered) continue;
      if (kind === 'discovered' && editedPackages.has(pkg) && stemTests.length === 0 && verifiedPackagesUnfiltered.has(pkg)) {
        continue;
      }

      const groupKey = stemTests.length > 0 && packageFilteredRuns.has(pkg) ? `${pkg}::${stem}` : pkg;
      if (!unverifiedByKey.has(groupKey)) {
        unverifiedByKey.set(groupKey, {
          pkg,
          kind,
          files: [],
          tests: new Set(),
          excludedByFilter: packageFilteredRuns.has(pkg),
        });
      }
      const entry = unverifiedByKey.get(groupKey);
      entry.files.push(sf);
      for (const t of associatedTests.slice(0, 4)) entry.tests.add(t);
    }

    const unverifiedTargets = [...unverifiedByKey.values()].map((e) => ({
      pkg: e.pkg,
      kind: e.kind,
      excludedByFilter: e.excludedByFilter,
      files: e.files.sort().slice(0, 4),
      tests: [...e.tests].sort().slice(0, 4),
    }));
    const coveredPkgs = new Set(unverifiedTargets.map((t) => t.pkg));
    for (const raceTarget of missingGoRaceTargets) {
      if (!coveredPkgs.has(raceTarget.pkg)) {
        unverifiedTargets.push(raceTarget);
      }
    }

    return {
      fullSuiteRuns,
      totalPassingTestRuns,
      narrowCommandCounts: Object.fromEntries(narrowCommandCounts),
      unverifiedTargets,
    };
  }

  function maybeBuildMidBuildRadarNote(snapshot) {
    if (midBuildRadarNotes >= 1 || !snapshot || !snapshot.unverifiedTargets?.length) return null;
    const repeated = Object.entries(snapshot.narrowCommandCounts ?? {}).filter(([, count]) => count >= 3);
    if (repeated.length === 0) return null;

    midBuildRadarNotes += 1;
    const cmdDesc = repeated
      .slice(0, 2)
      .map(([c, n]) => `\`${c}\` (${n}x)`)
      .join(', ');
    const targetDesc = snapshot.unverifiedTargets
      .slice(0, 3)
      .map((t) => `${t.files.join(', ')}${t.tests.length ? ` -> run ${t.tests.join(', ')}` : ''}`)
      .join('; ');
    return [
      `[discovered-path-radar] Narrow test command(s) ${cmdDesc} excluded discovered or sibling implementation path(s) that still have 0 test executions: ${targetDesc}.`,
      'Broaden your test run or execute those unrun sibling tests before concluding.',
    ].join('\n');
  }

  function peekFinishHold(snapshot) {
    if (finishHoldsDelivered >= 1 || !snapshot || !snapshot.unverifiedTargets?.length) return null;
    const lines = [
      '[discovered-path-radar] Relevant discovered or sibling implementation path(s) have 0 passing test executions (narrow test selectors or single-file runs excluded them):',
    ];
    const narrowEntries = Object.entries(snapshot.narrowCommandCounts ?? {});
    if (narrowEntries.length > 0) {
      lines.push(
        `- Narrow test command(s) executed so far: ${narrowEntries.slice(0, 3).map(([c, n]) => `\`${c}\` (${n}x)`).join(', ')}`,
      );
    }
    for (const t of snapshot.unverifiedTargets.slice(0, 4)) {
      if (t.missingRace) {
        const pkgArg = t.pkg === '.' ? '.' : `./${t.pkg}`;
        lines.push(
          `- Missing \`-race\` verification (${t.pkg}): ${t.files.map((x) => `\`${x}\``).join(', ')} ran without \`-race\` while other packages used \`-race\` — run \`go test -race ${pkgArg}\``,
        );
        continue;
      }
      const testHint = t.tests.length > 0 ? ` — unrun tests: ${t.tests.map((x) => `\`${x}\``).join(', ')}` : '';
      lines.push(`- Unverified path (${t.pkg}): ${t.files.map((x) => `\`${x}\``).join(', ')}${testHint}`);
    }
    lines.push(
      'Inspect the unverified file(s) above against the specification to confirm compliance, fix any shared defect, and run tests covering all affected paths before finishing.',
    );
    return lines.join('\n');
  }

  function markFinishHoldDelivered() {
    finishHoldsDelivered += 1;
  }

  function getState() {
    return {
      editedProdFiles: [...editedProdFiles].sort(),
      discoveredProdFiles: [...discoveredProdFiles].sort(),
      fullSuiteRuns,
      totalPassingTestRuns,
      narrowCommandCounts: Object.fromEntries(narrowCommandCounts),
      midBuildRadarNotes,
      finishHoldsDelivered,
    };
  }

  return {
    reset,
    observePathAccess,
    observeSearchOrListOutput,
    observeTestCommand,
    evaluate,
    maybeBuildMidBuildRadarNote,
    peekFinishHold,
    markFinishHoldDelivered,
    getState,
  };
}

/**
 * Privacy-safe audit block for isolated review (emits only repo-relative file paths, never raw shell commands).
 */
export function formatDiscoveredPathAuditBlock(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.unverifiedTargets) || snapshot.unverifiedTargets.length === 0) {
    return '';
  }
  const lines = [
    'Discovered or sibling implementation paths with 0 covering test executions during build (audit these files directly against <spec>):',
  ];
  for (const t of snapshot.unverifiedTargets.slice(0, 4)) {
    if (t.missingRace) {
      const tests = t.tests.length > 0 ? `; package tests: ${t.tests.join(', ')}` : '';
      lines.push(
        `- ${t.files.join(', ')} (modified Go package ${t.pkg} never ran with -race even though subpackages/peers used -race${tests})`,
      );
      continue;
    }
    const tests = t.tests.length > 0 ? ` (unrun tests: ${t.tests.join(', ')})` : '';
    lines.push(`- ${t.files.join(', ')}${tests}`);
  }
  return lines.join('\n');
}
