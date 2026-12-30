// $0-LLM Single-Polarity / Overlapping-Concurrency Detector & Public Package-Root Export Detector (Study 4).
//
// Directly addresses:
// 1. Django T65 (`[503, 503]`): Blanket-rejection or sequential-only tests fail to catch shared
//    global state bleeding across concurrent overlapping requests (needs mixed-polarity `[200, 503]`
//    or `[true, false]` under concurrent execution).
// 2. OXC `TextEditError`: New error/type symbol defined in internal module & tested via internal
//    import path, but omitted from package root (`src/index.mjs`, `__init__.py`, or Rust `src/lib.rs`).
//
// QuickJS-bundle safe: uses only `existsSync`, `readFileSync`, `execFileSync` (no V8 hooks).

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const CONCURRENCY_SPEC_RE = /\b(?:concurren(?:t(?:ly)?|cy)|overlapping|ASGI|isolation|isolat(?:ed|e)|per-request|per-tenant)\b/i;
const PUBLIC_API_SPEC_RE = /\b(?:public\s+(?:API|export|surface|package)|re-?export(?:ed|s)?|package\s+root|external\s+consumers?|top-level\s+import)\b/i;

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function listChangedFiles(cwd) {
  try {
    const out = execFileSync('git', ['status', '--porcelain'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => toPosix(line.slice(3).trim()))
      .filter((rel) => rel && existsSync(join(cwd, rel)));
  } catch {
    return [];
  }
}

function readSafe(cwd, rel) {
  try {
    return readFileSync(join(cwd, rel), 'utf8');
  } catch {
    return '';
  }
}

/**
 * Detector A (`$0`): Single-Polarity / Blanket-Rejection & Overlapping-Concurrency Test Detector.
 * Inspects edited/added test files when `SPEC.md` requires concurrent/per-request/per-tenant isolation.
 */
export function detectSinglePolarityConcurrencyGap({ cwd, specText = '', testFiles = null }) {
  if (!CONCURRENCY_SPEC_RE.test(specText.replace(/\bnon[- ]overlapping\b/gi, ''))) {
    return { triggered: false, reason: 'spec_not_concurrent' };
  }
  const files = testFiles ?? listChangedFiles(cwd).filter((f) => /(?:^|\/)(?:test|tests)\/|\.(?:test|spec)\.[a-z]+$|_test\.[a-z]+$/i.test(f));
  // Approximate test boundaries so a sequential case cannot supply the missing polarity.
  const launch = /\b(?:Promise\.all|Promise\.allSettled|asyncio\.gather|create_task|threading\.Thread|ThreadPoolExecutor|wg\.Add|tokio::join)\b/;
  const concurrentTests = files
    .flatMap((f) => (typeof f === 'string' ? readSafe(cwd, f) : String(f.text ?? ''))
      .split(/\b(?:test|it)\s*\(|^\s*(?:async\s+)?(?:def|fn|func)\s+(?:test|Test)/m))
    .filter((body) => launch.test(body));
  if (!concurrentTests.length) {
    return {
      triggered: true,
      kind: 'missing_overlapping_concurrency_test',
      message: 'Spec requires concurrent isolation, but edited tests contain no overlapping parallel execution (e.g., `Promise.all` / `asyncio.gather`) verifying one caller succeeds while a concurrent sibling hits its limit.',
    };
  }

  let blanket = false;
  for (const body of concurrentTests) {
    const evidence = body.slice(body.search(launch));
    const uniform = /\[\s*(200|201|503|429|403|500|false|true)\s*,\s*\1\s*\]/i.test(evidence);
    if (uniform) {
      blanket = true;
      continue;
    }
    const success = /\b(?:200|201)\b|(?:allowed\s*:|===?|equal\([^,\n]+,)\s*true\b/i.test(evidence);
    const rejection = /\b(?:503|429|403)\b|(?:allowed\s*:|===?|equal\([^,\n]+,)\s*false\b/i.test(evidence);
    const mixedBooleans = /\[\s*(?:true\s*,\s*false|false\s*,\s*true)\s*\]/.test(evidence);
    const counts = new Set([...evidence.matchAll(/equal\([^,\n]+,\s*["']?([123])["']?\s*\)/gi)].map((m) => m[1]));
    if (mixedBooleans || (success && rejection) || counts.size >= 2) {
      return { triggered: false, reason: 'mixed_polarity_concurrent_verified' };
    }
  }
  if (blanket) {
    return {
      triggered: true,
      kind: 'single_polarity_blanket_assertion',
      message: 'Concurrent test asserts uniform outcomes (e.g. `[503, 503]` / `[false, false]`) without mixed-polarity proof (one concurrent request succeeding `200`/`true` while an overlapping sibling hits its limit `503`/`429`/`false`).',
    };
  }

  return {
    triggered: true,
    kind: 'missing_mixed_polarity_assertion',
    message: 'Concurrent test does not assert mixed-polarity outcomes across overlapping callers (e.g. caller A succeeds `200`/`allowed:true` while overlapping caller B is rejected `503`/`429`/`allowed:false`).',
  };
}

/**
 * Extract newly added exported Error/Class/Type symbols from `git diff` or newly created source files
 * across JS/TS (`export class Foo`), Python (`class Foo`), and Rust (`pub struct Foo` / `pub enum Foo`).
 */
export function extractAddedPublicSymbols({ cwd, diffText = null }) {
  let diff = diffText;
  if (diff === null) {
    try {
      const tracked = execFileSync('git', ['diff', 'HEAD', '--', 'src/', 'pkg/', 'crates/'], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const untrackedFiles = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '--', 'src/', 'pkg/', 'crates/'], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
        .split(/\r?\n/)
        .filter(Boolean)
        .map((rel) => readSafe(cwd, rel).split(/\r?\n/).map((l) => `+${l}`).join('\n'))
        .join('\n');
      diff = `${tracked}\n${untrackedFiles}`;
    } catch {
      diff = '';
    }
  }

  const symbols = new Set();
  for (const line of String(diff).split(/\r?\n/)) {
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const jsClass = line.match(/^\+\s*export\s+(?:class|function|const)\s+([A-Z][A-Za-z0-9_]*(?:Error|Exception|Result|Conflict|Budget|Guard|Policy))\b/);
    if (jsClass) symbols.add(jsClass[1]);
    const pyClass = line.match(/^\+\s*class\s+([A-Z][A-Za-z0-9_]*(?:Error|Exception|Result|Conflict))\b/);
    if (pyClass) symbols.add(pyClass[1]);
    const rsType = line.match(/^\+\s*pub\s+(?:struct|enum)\s+([A-Z][A-Za-z0-9_]*(?:Error|Diagnostic|Edit|Result))\b/);
    if (rsType) symbols.add(rsType[1]);
  }
  return [...symbols].sort();
}

/**
 * Resolve the public package root file for JS/TS (`package.json` `exports`/`main` or `src/index.mjs`),
 * Python (`<pkg>/__init__.py`), or Rust (`src/lib.rs`).
 */
export function resolvePackageRootFile(cwd) {
  const pkgPath = join(cwd, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      const exp = typeof pkg.exports === 'string'
        ? pkg.exports
        : (pkg.exports?.['.']?.import ?? pkg.exports?.['.']?.default ?? pkg.exports?.['.'] ?? pkg.main);
      if (typeof exp === 'string') {
        const rel = toPosix(exp);
        if (existsSync(join(cwd, rel))) return { lang: 'js', rootFile: rel };
      }
    } catch { /* fall through */ }
    if (existsSync(join(cwd, 'src/index.mjs'))) return { lang: 'js', rootFile: 'src/index.mjs' };
    if (existsSync(join(cwd, 'src/index.js'))) return { lang: 'js', rootFile: 'src/index.js' };
  }
  if (existsSync(join(cwd, 'src/lib.rs'))) return { lang: 'rust', rootFile: 'src/lib.rs' };
  if (existsSync(join(cwd, 'pkg/__init__.py'))) return { lang: 'python', rootFile: 'pkg/__init__.py' };
  return null;
}

/**
 * Detector B (`$0`): Public Package-Root Export & External-Consumer Import Detector.
 */
export function detectPublicBoundaryExportGap({ cwd, specText = '', diffText = null, testFiles = null }) {
  const rootInfo = resolvePackageRootFile(cwd);
  if (!rootInfo) return { triggered: false, reason: 'no_package_root' };

  const addedSymbols = extractAddedPublicSymbols({ cwd, diffText });
  // Also scan spec for explicitly named public symbols (`FooError`) when spec mentions public API/exports
  const specNamedSymbols = new Set(addedSymbols);
  if (PUBLIC_API_SPEC_RE.test(specText)) {
    for (const m of specText.matchAll(/`([A-Z][A-Za-z0-9_]*(?:Error|Exception|Conflict|Result))`/g)) {
      specNamedSymbols.add(m[1]);
    }
  }
  if (specNamedSymbols.size === 0) return { triggered: false, reason: 'no_added_public_symbols' };

  const rootSrc = readSafe(cwd, rootInfo.rootFile);
  const missingFromRoot = [];
  for (const sym of specNamedSymbols) {
    const exported = rootInfo.lang === 'rust'
      ? new RegExp(`pub\\s+use\\s+[^;]*\\b${sym}\\b|pub\\s+(?:struct|enum)\\s+${sym}\\b`).test(rootSrc)
      : rootInfo.lang === 'python'
        ? new RegExp(`\\b${sym}\\b`).test(rootSrc)
        : new RegExp(`export\\s+(?:\\{[^}]*\\b${sym}\\b[^}]*\\}|(?:class|function|const)\\s+${sym}\\b|\\*\\s+from)`).test(rootSrc);
    if (!exported) missingFromRoot.push(sym);
  }

  if (missingFromRoot.length > 0) {
    return {
      triggered: true,
      kind: 'missing_package_root_export',
      rootFile: rootInfo.rootFile,
      missingSymbols: missingFromRoot,
      message: `Public symbol(s) ${missingFromRoot.map((s) => `\`${s}\``).join(', ')} are NOT re-exported from package root \`${rootInfo.rootFile}\`. Re-export them from \`${rootInfo.rootFile}\` and import them via \`${rootInfo.rootFile}\` in tests.`,
    };
  }

  // Even if exported, check if edited tests ONLY imported from internal paths and never via the root!
  const files = testFiles ?? listChangedFiles(cwd).filter((f) => /(?:^|\/)(?:test|tests)\/|\.(?:test|spec)\.[a-z]+$|_test\.[a-z]+$/i.test(f));
  if (files.length > 0 && rootInfo.lang === 'js') {
    const combinedTests = files.map((f) => (typeof f === 'string' ? readSafe(cwd, f) : String(f.text ?? ''))).join('\n');
    const usesRootImport = /from\s+["'][^"']*index\.m?js["']/.test(combinedTests);
    if (!usesRootImport && PUBLIC_API_SPEC_RE.test(specText)) {
      return {
        triggered: true,
        kind: 'internal_only_test_import',
        rootFile: rootInfo.rootFile,
        missingSymbols: [],
        message: `Tests only import from internal submodules instead of verifying external consumer imports through package root \`${rootInfo.rootFile}\`.`,
      };
    }
  }

  return { triggered: false, reason: 'root_export_and_import_verified' };
}

/**
 * Combined deterministic audit returning <= 2 concise bullets (usable for EITHER Arm A 0-hold note
 * OR Arm B unified pre-review arbiter hold!).
 */
export function runPolarityAndBoundaryAudit({ cwd, specText = '' }) {
  const bullets = [];
  const polarity = detectSinglePolarityConcurrencyGap({ cwd, specText });
  if (polarity.triggered) bullets.push(polarity.message);
  const boundary = detectPublicBoundaryExportGap({ cwd, specText });
  if (boundary.triggered) bullets.push(boundary.message);
  return {
    triggered: bullets.length > 0,
    bullets: bullets.slice(0, 2),
    polarity,
    boundary,
  };
}
