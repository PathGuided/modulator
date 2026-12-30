// $0-LLM Multi-Hop Workspace Alias, Public Facade Method Scoring & Env-Failure Fallback Test Selector (Study 11).
//
// Directly resolves the MikroORM & Commander gaps observed in Microbenchmark 004 (`rothermel-verify.mjs`):
//   1. Multi-hop local workspace package propagation (`<= 3` hops, e.g. `@mikro-orm/core` -> `@mikro-orm/sql`
//      -> `@mikro-orm/sqlite`) resolved ONLY from verified local project config (`package.json` `workspaces`,
//      `packages/*/package.json` `name`/`dependencies`/`exports`/`main`/`source`, `tsconfig*.json` `paths`,
//      and static `vitest.config.*` / `jest.config.*` aliases). Zero npm noise!
//   2. Modified-method & 1-hop public facade-method scoring: when a diff adds a new internal helper
//      (e.g. `RollbackJournal`) wired into `UnitOfWork.ts`, public integration suites never import
//      `RollbackJournal` directly — they call public facade methods (`.rollback(`, `.transactional(`,
//      `.flush(`) on `EntityManager`. Extracting modified methods + 1-hop callers inside the modified
//      package ranks the 3 real `.rollback()`/`.transactional()` SQLite suites ahead of 43 unrelated
//      `*.sqlite.test.ts` files!
//   3. Environment-failure driver fallback retention: when a suite fails due to an external service
//      error (`MongoServerSelectionError`, `ECONNREFUSED`, `EHOSTUNREACH`), demotes ONLY that unavailable
//      driver bucket (`mongo`, `postgres`, `mysql`, `redis`) while retaining runnable local/SQLite/in-memory
//      peer driver suites in the shortlist.
//   4. Suffixed fixture directory exclusion: excludes `tests/fixtures-extensions/pm.js` (`fixtures-*`,
//      `helpers-*`, `mocks-*`, `testdata-*`) and non-test helper files inside `tests/`.
//
// QuickJS-bundle safe: uses only `existsSync`, `lstatSync`, `readdirSync`, `readFileSync`, `statSync`,
// and `execFileSync` (no V8/Node runtime hooks).

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, posix } from 'node:path';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', '_build', 'deps', 'dist', 'build', 'out',
  'target', '.next', '.nuxt', '.cache', 'vendor', 'coverage', 'tmp',
]);
const JS_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
const MAX_SCAN_FILES = 2400;
const MAX_FILE_BYTES = 256 * 1024;

// Strict fixture/helper exclusion (fixes Commander `tests/fixtures-extensions/pm.js`!)
const FIXTURE_DIR_SEGMENT_RE = /(?:^|[-_])(?:fixtures?|mocks?|stubs?|helpers?|testdata|__fixtures__|__mocks__)(?:[-_]|$)/i;
const EXPLICIT_TEST_FILE_RE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)test_[^/]+\.[cm]?[jt]sx?$|_test\.[cm]?[jt]sx?$)/i;

// Import/export specifiers (both relative AND bare workspace package specifiers!)
const ANY_IMPORT_RE =
  /^[ \t]*(?:import|export)\s+(?:type\s+)?(?:[\p{ID_Continue}$]+\s*,\s*)?(?:[\p{ID_Continue}$]+|\*(?:\s+as\s+[\p{ID_Continue}$]+)?|\{[^{}]*\})\s+from\s+['"]([^'"]+)['"]/gmu;
const DYNAMIC_OR_REQUIRE_RE = /\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const REL_ONLY_IMPORT_RE =
  /^[ \t]*(?:import|export)\s+(?:type\s+)?(?:[\p{ID_Continue}$]+\s*,\s*)?(?:[\p{ID_Continue}$]+|\*(?:\s+as\s+[\p{ID_Continue}$]+)?|\{[^{}]*\})\s+from\s+['"](\.[^'"]+)['"]/gmu;

const GENERIC_METHOD_NAMES = new Set([
  'constructor', 'toString', 'valueOf', 'toJSON', 'get', 'set', 'has', 'delete', 'clear',
  'map', 'filter', 'reduce', 'forEach', 'push', 'pop', 'slice', 'join', 'split', 'trim',
  'keys', 'values', 'entries', 'from', 'assign', 'create', 'init', 'setup', 'teardown',
  'describe', 'test', 'expect', 'assert', 'equal', 'deepEqual', 'before', 'after', 'log',
  'error', 'warn', 'info', 'debug', 'length', 'size', 'name', 'type', 'then', 'catch',
]);

const ENV_SERVICE_ERROR_RE =
  /\b(?:MongoServerSelectionError|MongoNetworkError|ECONNREFUSED|EHOSTUNREACH|ENOTFOUND|ETIMEDOUT|connection\s+refused|could\s+not\s+connect\s+to\s+server|dial\s+tcp\s+127\.0\.0\.1|Can't\s+connect\s+to\s+MySQL|Redis\s+connection\s+failed)\b/i;

const EXTERNAL_DB_DRIVER_RE = /(?:^|[./_-])(mongo|mongodb|postgres|postgresql|pg|mysql|mariadb|mssql|oracle|redis)(?:[./_-]|$)|\b(mongo|postgres|mysql|redis)(?=[A-Z])/i;
const LOCAL_DRIVER_RE = /(?:^|[./_-])(sqlite|better-sqlite|libsql|memory|inmemory|in-memory|unit)(?:[./_-]|$)/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function readSafe(cwd, rel) {
  try {
    const abs = join(cwd, rel);
    if (!existsSync(abs)) return null;
    const st = lstatSync(abs);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_FILE_BYTES) return null;
    const text = readFileSync(abs, 'utf8');
    return text.includes('\u0000') ? null : text;
  } catch {
    return null;
  }
}

function stripJsonComments(raw) {
  return String(raw ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/,\s*([}\]])/g, '$1');
}

function parseJsonSafe(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(stripJsonComments(raw));
  } catch {
    return null;
  }
}

export function isRunnableJsTestFileStrict(rel) {
  const norm = toPosix(rel);
  if (!JS_EXTS.has(extname(norm).toLowerCase())) return false;
  const dirParts = posix.dirname(norm).split('/').filter((s) => s && s !== '.');
  for (const seg of dirParts) {
    if (FIXTURE_DIR_SEGMENT_RE.test(seg)) return false;
  }
  return EXPLICIT_TEST_FILE_RE.test(norm);
}

export function listRepositoryJsFiles(cwd) {
  try {
    const out = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z', '--'], {
      cwd,
      encoding: 'utf8',
      timeout: 2000,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const tracked = out
      .split('\0')
      .map(toPosix)
      .filter((rel) => rel && JS_EXTS.has(extname(rel).toLowerCase()) && !rel.split('/').some((s) => SKIP_DIRS.has(s)));
    // Include untracked JS/TS files via git status -uall so newly added tests/helpers are visible
    const statusOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
      cwd,
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const merged = new Set(tracked);
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const rel = toPosix(line.slice(3).trim());
      if (rel && JS_EXTS.has(extname(rel).toLowerCase()) && !rel.split('/').some((s) => SKIP_DIRS.has(s)) && existsSync(join(cwd, rel))) {
        merged.add(rel);
      }
    }
    if (merged.size > 0) return [...merged].sort();
  } catch {
    /* non-git fallback */
  }

  const out = [];
  const stack = [''];
  while (stack.length > 0 && out.length < MAX_SCAN_FILES) {
    const relDir = stack.pop();
    const absDir = relDir ? join(cwd, relDir) : cwd;
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name) && !ent.name.startsWith('.')) stack.push(rel);
      } else if (ent.isFile() && JS_EXTS.has(extname(ent.name).toLowerCase())) {
        out.push(rel);
      }
    }
  }
  return out.sort();
}

function resolveFileCandidate(baseNoExt, fileSet) {
  const norm = toPosix(baseNoExt);
  if (fileSet.has(norm)) return norm;
  const stripped = norm.replace(/\.(?:[cm]?js|[cm]?ts|tsx|jsx)$/i, '');
  const tryOrder = [
    `${stripped}.ts`, `${stripped}.tsx`, `${stripped}.mts`, `${stripped}.mjs`, `${stripped}.js`, `${stripped}.cjs`,
    `${stripped}/index.ts`, `${stripped}/index.tsx`, `${stripped}/index.mjs`, `${stripped}/index.js`,
  ];
  for (const cand of tryOrder) {
    if (fileSet.has(cand)) return cand;
  }
  return null;
}

function resolveRelativeImport(fromFile, spec, fileSet) {
  const dir = posix.dirname(fromFile);
  const joined = posix.normalize(posix.join(dir, spec));
  if (joined.startsWith('..')) return null;
  return resolveFileCandidate(joined, fileSet);
}

/**
 * Load ONLY verified local workspace packages & aliases from:
 * - root `package.json` `workspaces` + `packages/<pkg>/package.json`
 * - `tsconfig.json` / `tsconfig.base.json` `compilerOptions.paths`
 * - static `vitest.config.*` / `jest.config.*` string aliases
 */
export function loadVerifiedWorkspaceAliases(cwd, fileSet) {
  const aliasToEntry = new Map(); // '@mikro-orm/core' -> 'packages/core/src/index.ts'
  const prefixAliases = [];       // { prefix: '@mikro-orm/core/', targetPrefix: 'packages/core/src/' }
  const pkgNameByDir = new Map(); // 'packages/core' -> '@mikro-orm/core'
  const pkgDirByName = new Map(); // '@mikro-orm/core' -> 'packages/core'
  const pkgLocalDeps = new Map(); // '@mikro-orm/sqlite' -> Set(['@mikro-orm/sql', '@mikro-orm/core'])

  const rootPkg = parseJsonSafe(readSafe(cwd, 'package.json'));
  const wsGlobs = Array.isArray(rootPkg?.workspaces)
    ? rootPkg.workspaces
    : Array.isArray(rootPkg?.workspaces?.packages)
      ? rootPkg.workspaces.packages
      : ['packages/*', 'libs/*'];

  const pkgDirs = new Set();
  for (const pattern of wsGlobs) {
    const clean = toPosix(String(pattern ?? '')).replace(/\/\*$/, '');
    if (!clean || clean.includes('*')) continue;
    const absParent = join(cwd, clean);
    if (!existsSync(absParent)) continue;
    try {
      for (const ent of readdirSync(absParent, { withFileTypes: true })) {
        if (ent.isDirectory() && !SKIP_DIRS.has(ent.name)) {
          const dirRel = `${clean}/${ent.name}`;
          if (existsSync(join(cwd, dirRel, 'package.json'))) pkgDirs.add(dirRel);
        }
      }
    } catch {
      /* ignore */
    }
  }

  // First pass: register workspace package names & entrypoints
  const pkgJsonMap = new Map();
  for (const dirRel of [...pkgDirs].sort()) {
    const pj = parseJsonSafe(readSafe(cwd, `${dirRel}/package.json`));
    if (!pj?.name || typeof pj.name !== 'string') continue;
    pkgJsonMap.set(dirRel, pj);
    pkgNameByDir.set(dirRel, pj.name);
    pkgDirByName.set(pj.name, dirRel);

    const entryCandidates = [
      pj.source,
      pj.exports?.['.']?.import,
      pj.exports?.['.']?.default,
      typeof pj.exports?.['.'] === 'string' ? pj.exports['.'] : null,
      pj.module,
      pj.main,
      'src/index.ts',
      'src/index.mjs',
      'src/index.js',
      'index.ts',
      'index.mjs',
      'index.js',
    ].filter(Boolean);

    for (const ec of entryCandidates) {
      const target = resolveFileCandidate(posix.normalize(posix.join(dirRel, String(ec))), fileSet);
      if (target) {
        aliasToEntry.set(pj.name, target);
        break;
      }
    }
    prefixAliases.push({ prefix: `${pj.name}/`, targetPrefix: `${dirRel}/src/` });
    prefixAliases.push({ prefix: `${pj.name}/`, targetPrefix: `${dirRel}/` });
  }

  // Second pass: capture local workspace dependency graph (`@pkg/sqlite` -> `@pkg/sql` -> `@pkg/core`)
  for (const [dirRel, pj] of pkgJsonMap.entries()) {
    const deps = new Set();
    for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies']) {
      if (!pj[field] || typeof pj[field] !== 'object') continue;
      for (const depName of Object.keys(pj[field])) {
        if (pkgDirByName.has(depName) && depName !== pj.name) deps.add(depName);
      }
    }
    pkgLocalDeps.set(pj.name, deps);
  }

  // Parse `tsconfig.json` / `tsconfig.base.json` `compilerOptions.paths`
  for (const tsCfg of ['tsconfig.json', 'tsconfig.base.json', 'jsconfig.json']) {
    const parsed = parseJsonSafe(readSafe(cwd, tsCfg));
    const paths = parsed?.compilerOptions?.paths;
    const baseUrl = toPosix(parsed?.compilerOptions?.baseUrl || '.');
    if (!paths || typeof paths !== 'object') continue;
    for (const [aliasKey, targets] of Object.entries(paths)) {
      if (!Array.isArray(targets) || targets.length === 0) continue;
      const firstTarget = toPosix(posix.join(baseUrl === '.' ? '' : baseUrl, String(targets[0])));
      if (aliasKey.endsWith('/*') && firstTarget.endsWith('/*')) {
        prefixAliases.push({
          prefix: aliasKey.slice(0, -1),
          targetPrefix: firstTarget.slice(0, -1),
        });
      } else {
        const resolved = resolveFileCandidate(firstTarget, fileSet);
        if (resolved && !aliasToEntry.has(aliasKey)) aliasToEntry.set(aliasKey, resolved);
      }
    }
  }

  // Parse static string `resolve.alias` pairs in `vitest.config.*` / `jest.config.*`
  for (const cfgFile of ['vitest.config.ts', 'vitest.config.mts', 'vitest.config.mjs', 'vitest.config.js', 'jest.config.js', 'jest.config.mjs']) {
    const txt = readSafe(cwd, cfgFile);
    if (!txt) continue;
    for (const m of txt.matchAll(/['"](@?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?)['"]\s*:\s*(?:path\.resolve\s*\([^,]+,\s*)?['"]([^'"]+)['"]/g)) {
      const target = resolveFileCandidate(toPosix(m[2]), fileSet);
      if (target && !aliasToEntry.has(m[1])) aliasToEntry.set(m[1], target);
    }
  }

  return { aliasToEntry, prefixAliases, pkgNameByDir, pkgDirByName, pkgLocalDeps };
}

function resolveImportSpecifier(fromFile, spec, fileSet, aliases) {
  const s = String(spec ?? '').trim();
  if (!s) return null;
  if (s.startsWith('.')) return resolveRelativeImport(fromFile, s, fileSet);
  if (aliases.aliasToEntry.has(s)) return aliases.aliasToEntry.get(s);
  for (const pa of aliases.prefixAliases) {
    if (s.startsWith(pa.prefix)) {
      const rest = s.slice(pa.prefix.length);
      const hit = resolveFileCandidate(`${pa.targetPrefix}${rest}`, fileSet);
      if (hit) return hit;
    }
  }
  return null;
}

function packageOfFile(rel, pkgNameByDir) {
  for (const [dirRel, pkgName] of pkgNameByDir.entries()) {
    if (rel === dirRel || rel.startsWith(`${dirRel}/`)) return pkgName;
  }
  return null;
}

/**
 * Extract:
 * - modified internal class/function symbols (`RollbackJournal`, `UnitOfWork`)
 * - modified method names inside touched files (`rollback`, `flush`, `commit`)
 * - 1-hop public caller facade methods inside the modified package (`EntityManager.rollback`, `.transactional`)
 *   that reference the modified internal symbols or modified methods!
 */
export function extractModifiedAndFacadeMethods({ cwd, seeds, allFiles, aliases }) {
  const modifiedSymbols = new Set();
  const modifiedMethods = new Set();
  const facadeMethods = new Set();

  // 1. Parse git diff hunks AND walk backward in each seed file from modified line numbers
  //    to find the ENCLOSING method/function declaration (essential because editing a method body
  //    leaves the `rollback() {` signature line unchanged, and git diff's `@@` header in JS/TS
  //    shows `export class UnitOfWork {` rather than the inner method name!).
  let diffText = '';
  try {
    diffText = execFileSync('git', ['-c', 'core.quotepath=false', 'diff', '-U0', 'HEAD', '--', ...seeds], {
      cwd,
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    /* ignore */
  }
  const METHOD_DECL_RE =
    /^\s*(?:export\s+)?(?:public\s+|private\s+|protected\s+|static\s+|async\s+)*(?:function\s+)?([a-z][A-Za-z0-9_]{3,})\s*(?:<[^>]+>)?\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/;
  const modifiedLinesByFile = new Map();
  let curDiffFile = null;
  let curNewLine = 0;

  for (const line of diffText.split(/\r?\n/)) {
    const fm = /^\+\+\+\s+b\/(.+)$/.exec(line);
    if (fm) {
      curDiffFile = toPosix(fm[1].trim());
      if (!modifiedLinesByFile.has(curDiffFile)) modifiedLinesByFile.set(curDiffFile, []);
      continue;
    }
    const hm = /^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,(\d+))?\s+@@(.*)$/.exec(line);
    if (hm) {
      curNewLine = Number(hm[1]);
      if (curDiffFile) modifiedLinesByFile.get(curDiffFile).push(curNewLine);
      for (const m of hm[3].matchAll(/\b(?:async\s+)?(?:function\s+)?([a-z][A-Za-z0-9_]{3,})\s*\(/g)) {
        if (!GENERIC_METHOD_NAMES.has(m[1])) modifiedMethods.add(m[1]);
      }
      continue;
    }
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const body = line.slice(1);
    if (curDiffFile) modifiedLinesByFile.get(curDiffFile).push(curNewLine);
    curNewLine += 1;
    for (const m of body.matchAll(/\b(?:export\s+)?class\s+([A-Z][A-Za-z0-9_]{3,})\b/g)) {
      modifiedSymbols.add(m[1]);
    }
    for (const m of body.matchAll(/\b(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
      if (!GENERIC_METHOD_NAMES.has(m[1])) {
        modifiedSymbols.add(m[1]);
        modifiedMethods.add(m[1]);
      }
    }
    const mm = METHOD_DECL_RE.exec(body);
    if (mm && !GENERIC_METHOD_NAMES.has(mm[1]) && !['if', 'for', 'while', 'switch', 'catch'].includes(mm[1])) {
      modifiedMethods.add(mm[1]);
    }
  }

  for (const [rel, lineNums] of modifiedLinesByFile.entries()) {
    const src = readSafe(cwd, rel);
    if (!src) continue;
    const fileLines = src.split(/\r?\n/);
    for (const ln of lineNums) {
      for (let i = Math.min(fileLines.length - 1, ln - 1); i >= Math.max(0, ln - 60); i -= 1) {
        const mm = METHOD_DECL_RE.exec(fileLines[i]);
        if (mm && !GENERIC_METHOD_NAMES.has(mm[1]) && !['if', 'for', 'while', 'switch', 'catch'].includes(mm[1])) {
          modifiedMethods.add(mm[1]);
          break;
        }
      }
    }
  }

  // Also grab top-level exported classes/functions from untracked or edited seed files
  for (const s of seeds) {
    const src = readSafe(cwd, s);
    if (!src) continue;
    for (const m of src.matchAll(/\bexport\s+(?:default\s+)?class\s+([A-Z][A-Za-z0-9_]{3,})\b/g)) {
      modifiedSymbols.add(m[1]);
    }
    for (const m of src.matchAll(/\bexport\s+(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
      if (!GENERIC_METHOD_NAMES.has(m[1])) modifiedMethods.add(m[1]);
    }
  }

  // 2. Find 1-hop public facade methods inside the same workspace package(s) that invoke
  //    any modified internal class/symbol OR modified method (e.g., `EntityManager.transactional`
  //    calling `uow.rollback()` or `new RollbackJournal()`).
  const seedPkgs = new Set(seeds.map((s) => packageOfFile(s, aliases.pkgNameByDir)).filter(Boolean));
  const internalNeedles = [...new Set([...modifiedSymbols, ...modifiedMethods])];
  if (internalNeedles.length > 0) {
    const samePkgProd = allFiles.filter(
      (f) => !isRunnableJsTestFileStrict(f) && !seeds.includes(f) && (seedPkgs.size === 0 || seedPkgs.has(packageOfFile(f, aliases.pkgNameByDir))),
    );
    for (const rel of samePkgProd.slice(0, 200)) {
      const src = readSafe(cwd, rel);
      if (!src) continue;
      if (!internalNeedles.some((tok) => src.includes(tok))) continue;
      // Split roughly by method/function headers and capture enclosing public method names whose body uses an internal needle
      const lines = src.split(/\r?\n/);
      let currentMethod = null;
      for (const line of lines) {
        const mm =
          /^\s*(?:export\s+)?(?:public\s+|async\s+)*(?:function\s+)?([a-z][A-Za-z0-9_]{3,})\s*(?:<[^>]+>)?\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/.exec(line);
        if (mm && !GENERIC_METHOD_NAMES.has(mm[1]) && !['if', 'for', 'while', 'switch', 'catch'].includes(mm[1])) {
          currentMethod = mm[1];
        }
        if (currentMethod && internalNeedles.some((tok) => line.includes(tok))) {
          facadeMethods.add(currentMethod);
        }
      }
    }
  }

  return {
    modifiedSymbols: [...modifiedSymbols].slice(0, 24),
    modifiedMethods: [...modifiedMethods].slice(0, 24),
    facadeMethods: [...new Set([...modifiedMethods, ...facadeMethods])].slice(0, 28),
  };
}

export function detectExternalServiceEnvFailure(outputText, command = '') {
  const txt = String(outputText ?? '');
  if (!ENV_SERVICE_ERROR_RE.test(txt)) return null;
  const dm = EXTERNAL_DB_DRIVER_RE.exec(`${command}\n${txt}`);
  const drv = dm?.[1] || dm?.[2];
  return drv ? drv.toLowerCase() : 'external-service';
}

function driverBucket(rel) {
  const extMatch = EXTERNAL_DB_DRIVER_RE.exec(rel);
  if (extMatch) return { kind: 'external', driver: (extMatch[1] ?? extMatch[2]).toLowerCase() };
  const locMatch = LOCAL_DRIVER_RE.exec(rel);
  if (locMatch) return { kind: 'local', driver: locMatch[1].toLowerCase() };
  return { kind: 'neutral', driver: 'default' };
}

function subsystemBucket(rel) {
  const parts = toPosix(rel).split('/');
  return parts.length >= 3 ? parts.slice(0, 3).join('/') : parts.slice(0, -1).join('/') || '.';
}

/**
 * Multi-Hop Workspace Alias + Public Facade Method Scoring + Env-Failure Fallback Selector (Study 11).
 */
export function selectAffectedWorkspaceTests({
  cwd,
  modifiedSources = [],
  verifiedTestFiles = new Set(),
  failedEnvDrivers = new Set(),
  maxResults = 8,
} = {}) {
  const seeds = modifiedSources.map(toPosix).filter((s) => s && !isRunnableJsTestFileStrict(s));
  if (!cwd || seeds.length === 0) {
    return { selected: [], candidates: [], aliasesLoaded: 0, affectedPackages: [], facadeMethods: [] };
  }

  const allFiles = listRepositoryJsFiles(cwd).slice(0, MAX_SCAN_FILES);
  const fileSet = new Set(allFiles);
  const aliases = loadVerifiedWorkspaceAliases(cwd, fileSet);

  // Build file-level reverse-import graph (relative + verified workspace aliases!)
  const reverseImporters = new Map();
  const testFiles = [];
  for (const rel of allFiles) {
    if (isRunnableJsTestFileStrict(rel)) testFiles.push(rel);
    const src = readSafe(cwd, rel);
    if (!src) continue;
    const stripped = src.replace(/\/\*[\s\S]*?\*\//g, '');
    const specs = new Set();
    for (const m of stripped.matchAll(ANY_IMPORT_RE)) specs.add(m[1]);
    for (const m of stripped.matchAll(DYNAMIC_OR_REQUIRE_RE)) specs.add(m[1]);
    for (const sp of specs) {
      const target = resolveImportSpecifier(rel, sp, fileSet, aliases);
      if (!target || target === rel) continue;
      if (!reverseImporters.has(target)) reverseImporters.set(target, new Set());
      reverseImporters.get(target).add(rel);
    }
  }

  // Propagate `<= 3` hops across verified local workspace packages (`@pkg/core` -> `@pkg/sql` -> `@pkg/sqlite`)!
  const reversePkgDependents = new Map(); // '@pkg/core' -> Set(['@pkg/sql'])
  for (const [pkg, deps] of aliases.pkgLocalDeps.entries()) {
    for (const dep of deps) {
      if (!reversePkgDependents.has(dep)) reversePkgDependents.set(dep, new Set());
      reversePkgDependents.get(dep).add(pkg);
    }
  }

  const affectedPackages = new Map(); // pkgName -> pkgHop (0..3)
  const pkgQueue = [];
  for (const s of seeds) {
    const p = packageOfFile(s, aliases.pkgNameByDir);
    if (p && !affectedPackages.has(p)) {
      affectedPackages.set(p, 0);
      pkgQueue.push(p);
    }
  }
  while (pkgQueue.length > 0) {
    const curPkg = pkgQueue.shift();
    const hop = affectedPackages.get(curPkg);
    if (hop >= 3) continue;
    for (const depPkg of reversePkgDependents.get(curPkg) || []) {
      if (!affectedPackages.has(depPkg)) {
        affectedPackages.set(depPkg, hop + 1);
        pkgQueue.push(depPkg);
      }
    }
  }

  // File-level BFS starting from seeds PLUS entrypoints of `<= 3`-hop affected workspace packages
  const fileDepth = new Map();
  const queue = [];
  for (const s of seeds) {
    fileDepth.set(s, 0);
    queue.push(s);
  }
  for (const [pkgName, pkgHop] of affectedPackages.entries()) {
    const entry = aliases.aliasToEntry.get(pkgName);
    if (entry && (!fileDepth.has(entry) || pkgHop < fileDepth.get(entry))) {
      fileDepth.set(entry, pkgHop);
      queue.push(entry);
    }
  }

  const testHitDepth = new Map();
  while (queue.length > 0) {
    const cur = queue.shift();
    const d = fileDepth.get(cur);
    if (isRunnableJsTestFileStrict(cur)) {
      if (!testHitDepth.has(cur) || d < testHitDepth.get(cur)) testHitDepth.set(cur, d);
    }
    if (d >= 4) continue;
    for (const imp of reverseImporters.get(cur) || []) {
      const nextD = d + 1;
      if (!fileDepth.has(imp) || nextD < fileDepth.get(imp)) {
        fileDepth.set(imp, nextD);
        queue.push(imp);
      }
    }
  }

  // Extract modified symbols + modified methods + 1-hop public facade methods (`.rollback(`, `.transactional(`, `.flush(`)
  const { modifiedSymbols, facadeMethods } = extractModifiedAndFacadeMethods({ cwd, seeds, allFiles, aliases });
  const seedSubsystems = new Set(
    seeds
      .flatMap((s) => toPosix(s).toLowerCase().split(/[/_.-]+/))
      .filter((w) => w.length >= 4 && !['packages', 'core', 'src', 'index', 'utils', 'common'].includes(w)),
  );

  // Score every affected test candidate!
  const candidates = [];
  for (const [testFile, depth] of testHitDepth.entries()) {
    if (verifiedTestFiles.has(testFile)) continue;
    const src = readSafe(cwd, testFile) || '';
    const drv = driverBucket(testFile);
    const envDemoted = drv.kind === 'external' && (failedEnvDrivers.has(drv.driver) || failedEnvDrivers.has('external-service'));

    let facadeCallHits = 0;
    const matchedMethods = [];
    for (const fm of facadeMethods) {
      if (new RegExp(`(?:\\.|\\b)${fm}\\s*\\(`).test(src)) {
        facadeCallHits += 1;
        matchedMethods.push(fm);
      }
    }
    let symbolHits = 0;
    for (const sym of modifiedSymbols) {
      if (src.includes(sym)) symbolHits += 1;
    }
    const lowerPath = testFile.toLowerCase();
    let dirOverlap = 0;
    for (const w of seedSubsystems) {
      if (lowerPath.includes(w)) dirOverlap += 1;
    }

    // Prefer local/sqlite/in-memory runnable suites when an external DB driver failed!
    const localBoost = failedEnvDrivers.size > 0 && drv.kind === 'local' ? 2 : 0;

    candidates.push({
      testFile,
      depth,
      envDemoted,
      driver: drv,
      facadeCallHits,
      matchedMethods: matchedMethods.slice(0, 5),
      symbolHits,
      dirOverlap,
      localBoost,
      bucket: subsystemBucket(testFile),
    });
  }

  candidates.sort((a, b) => {
    if (a.envDemoted !== b.envDemoted) return a.envDemoted ? 1 : -1;
    if (a.facadeCallHits !== b.facadeCallHits) return b.facadeCallHits - a.facadeCallHits;
    if (a.symbolHits !== b.symbolHits) return b.symbolHits - a.symbolHits;
    if (a.dirOverlap !== b.dirOverlap) return b.dirOverlap - a.dirOverlap;
    if (a.localBoost !== b.localBoost) return b.localBoost - a.localBoost;
    if (a.depth !== b.depth) return a.depth - b.depth;
    return a.testFile.localeCompare(b.testFile);
  });

  // Keep highest-signal facade-calling tests first, then round-robin across subsystem buckets
  const selected = [];
  const selectedSet = new Set();
  const strongFacade = candidates.filter((c) => !c.envDemoted && (c.facadeCallHits > 0 || c.symbolHits > 0));
  for (const c of strongFacade) {
    if (selected.length >= maxResults) break;
    selected.push(c.testFile);
    selectedSet.add(c.testFile);
  }
  if (selected.length < maxResults) {
    const rest = candidates.filter((c) => !selectedSet.has(c.testFile) && !c.envDemoted);
    const byBucket = new Map();
    for (const c of rest) {
      if (!byBucket.has(c.bucket)) byBucket.set(c.bucket, []);
      byBucket.get(c.bucket).push(c);
    }
    let round = 0;
    let progressed = true;
    while (selected.length < maxResults && progressed) {
      progressed = false;
      for (const list of byBucket.values()) {
        if (selected.length >= maxResults) break;
        if (round < list.length) {
          progressed = true;
          selected.push(list[round].testFile);
          selectedSet.add(list[round].testFile);
        }
      }
      round += 1;
    }
  }

  return {
    selected,
    candidates,
    aliasesLoaded: aliases.aliasToEntry.size,
    affectedPackages: [...affectedPackages.entries()],
    facadeMethods,
  };
}

/**
 * Baseline stock `c87cd045` dot-only relative selector (for clean A/B comparison in Study 11).
 */
export function selectStockDotOnlyTests({ cwd, modifiedSources = [], verifiedTestFiles = new Set(), maxResults = 8 } = {}) {
  const seeds = modifiedSources.map(toPosix);
  if (!cwd || seeds.length === 0) return { selected: [] };
  const allFiles = listRepositoryJsFiles(cwd).slice(0, 900);
  const fileSet = new Set(allFiles);
  const reverseImporters = new Map();

  for (const rel of allFiles) {
    const src = readSafe(cwd, rel);
    if (!src) continue;
    const stripped = src.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of stripped.matchAll(REL_ONLY_IMPORT_RE)) {
      const target = resolveRelativeImport(rel, m[1], fileSet);
      if (!target || target === rel) continue;
      if (!reverseImporters.has(target)) reverseImporters.set(target, new Set());
      reverseImporters.get(target).add(rel);
    }
  }

  const visited = new Set(seeds);
  const queue = [...seeds];
  const affected = [];
  while (queue.length > 0) {
    const cur = queue.shift();
    // Mirrors c87cd045 bug: `tests/fixtures-extensions/pm.js` passes `/(?:^|\/)tests\//` without suffixed-fixture exclusion!
    const isLegacyTest =
      /(?:^|\/)(?:test|tests)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(cur) &&
      !/(?:^|\/)(?:fixtures?|__fixtures__)\//i.test(cur);
    if (isLegacyTest && !verifiedTestFiles.has(cur)) affected.push(cur);
    for (const p of reverseImporters.get(cur) || []) {
      if (!visited.has(p)) {
        visited.add(p);
        queue.push(p);
      }
    }
  }

  return { selected: affected.sort().slice(0, maxResults) };
}
