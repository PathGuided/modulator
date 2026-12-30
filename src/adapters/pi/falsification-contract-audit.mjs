// Discriminating Falsification & Public Package-Root Contract Audit
// (`falsification-contract-audit` & `falsification-contract-gate`).
//
// Targets three recurring F0 failure classes observed in Microbenchmark 002 (`run-2026-12-30`):
// 1. Single-Polarity / Blanket-Rejection Tests (`Django T65` `[503, 503]` vs `[200, 200, 503]`):
//    Isolation, budget, quota, rate-limit, and permission tests that assert ONLY rejection outcomes
//    (`503`/`429`/`403`/`Err`/`throws`/`False`) pass even when a bug rejects EVERY request. Requires
//    mixed-polarity `[allow, deny]` outcomes + surviving committed-state checks, and overlapping
//    concurrent execution (`asyncio.gather` / `Promise.all` / `WaitGroup` / `tokio`) on async/ASGI scopes.
// 2. Missing Public Package-Root Re-Exports & Internal-Only Contract Tests (`OXC T22/T79/T89/T144` `TextEditError`):
//    New spec-named public API types/errors/functions defined in internal submodules (`src/edit.rs`,
//    `pkg/sub.py`, `src/sub.ts`) and tested only via private internal imports (`super::*`, `crate::...`),
//    leaving external consumers unable to import from the public crate/package root (`lib.rs` `pub use`,
//    `__init__.py`, package root barrel).
// 3. Consumer-Visible Generated Artifact Readback (`Conan` generated filenames & target names):
//    Generator tasks verified only on in-memory model dicts without asserting emitted filenames/contents.
//
// QuickJS / embedded-bundle safe: uses only `existsSync`, `lstatSync`, `readFileSync`, `execFileSync`, `node:path`.

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { extname, join, posix } from 'node:path';
import { inlineRustTests } from '../lang-decls.mjs';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const MAX_READ_BYTES = 160 * 1024;

const BUILTIN_OR_GENERIC_SYMBOLS = new Set([
  'Error', 'TypeError', 'RangeError', 'ValueError', 'RuntimeError', 'KeyError', 'IndexError',
  'SyntaxError', 'AssertionError', 'Exception', 'Object', 'Array', 'String', 'Number', 'Boolean',
  'Promise', 'Map', 'Set', 'WeakMap', 'WeakSet', 'RegExp', 'Date', 'Buffer', 'Option', 'Result',
  'Vec', 'Box', 'Arc', 'Mutex', 'RwLock', 'HashMap', 'HashSet', 'BTreeMap', 'BTreeSet', 'Cow',
  'Context', 'Request', 'Response', 'Router', 'Handler', 'Middleware', 'Client', 'Server',
  'True', 'False', 'None', 'Null', 'Undefined', 'JSON', 'YAML', 'TOML', 'HTTP', 'ASGI', 'WSGI',
]);

const RE_ISOLATION_OR_GATE_SCOPE =
  /\b(?:isolat(?:e|ed|ion)|concurren(?:t|tly|cy)|budget\w*|quota\w*|rate[-_]?limit\w*|throttle\w*|policy[-_]?deni\w*|allow[-_]?deny|503|429|403)\b/i;

const RE_CONCURRENCY_SCOPE =
  /\b(?:concurren(?:t|tly|cy)|asgi|asyncio|contextvar\w*|goroutine\w*|waitgroup|errgroup|tokio|thread[-_]?safe|parallel\s+requests?|overlapping\s+requests?|race\s+detector)\b/i;

const RE_GENERATED_ARTIFACT_SCOPE =
  /\b(?:generated\s+(?:file\w*|filename\w*|target\w*|cmake\w*|manifest\w*)|emitted\s+file\w*|cmaketoolchain|cmakedeps|pkg_config)\b/i;

const RE_REJECTION_ASSERTION =
  /(?:\b(?:503|429|403|401)\b|\b(?:throws|rejects|assertRaises|pytest\.raises|expect_err|\.is_err\(\)|should_panic|BudgetExceeded|PolicyDenied|RateLimit|PermissionDenied)\b|(?:status(?:_code|Code)?|code)\s*(?:===?|==)\s*(?:503|429|403|401)|(?:allowed|ok|permitted)\s*(?:===?|==|:)\s*false\b)/i;

const RE_ALLOW_OR_SURVIVAL_ASSERTION =
  /(?:(?:status(?:_code|Code)?|code)\s*(?:===?|==)\s*(?:200|201|204)|\bassert\w*[^\n]*(?:\b200\b|\b201\b|status_code\s*,\s*200|,\s*200\s*\))|\.is_ok\(\)|(?:allowed|ok|permitted)\s*(?:===?|==|:)\s*true\b|\.(?:count|objects\.count)\s*\(\s*\)\s*(?:===?|==|>|>=)\s*[1-9])/i;

const RE_CONCURRENT_EXECUTION_IN_TEST =
  /\b(?:asyncio\.gather|asyncio\.create_task|ThreadPoolExecutor|threading\.Thread|Promise\.all|Promise\.allSettled|sync\.WaitGroup|errgroup\.|go\s+func\s*\(|tokio::(?:spawn|join!)|std::thread::spawn)\b/;

function readBoundedUtf8(absPath) {
  try {
    const st = lstatSync(absPath, { throwIfNoEntry: false });
    if (!st || !st.isFile() || st.isSymbolicLink() || st.size > MAX_READ_BYTES) return null;
    const raw = readFileSync(absPath, 'utf8');
    return raw.includes('\u0000') ? null : raw;
  } catch {
    return null;
  }
}

/**
 * Extract backticked public API type/error/function/class symbols named in `<spec>` or `matrixRows`.
 */
export function extractSpecFalsificationObligations({ specText = '', matrixRows = [] } = {}) {
  const matrixText = (Array.isArray(matrixRows) ? matrixRows : [])
    .map((r) => `${r?.clause ?? ''} ${(Array.isArray(r?.edge_or_fault_cases) ? r.edge_or_fault_cases : []).join(' ')}`)
    .join('\n');
  const combined = `${specText ?? ''}\n${matrixText}`;

  const publicSymbols = new Set();
  const requestedExports = new Set();
  const symbolQualifiers = new Map();
  const publicSubmodules = new Set();
  const addQualifier = (sym, qual) => {
    if (!qual) return;
    if (!symbolQualifiers.has(sym)) symbolQualifiers.set(sym, new Set());
    symbolQualifiers.get(sym).add(qual.replace(/\s+/g, ''));
  };

  // Detect explicit public submodule directives (`pub mod policy`, `public policy module`)
  for (const m of combined.matchAll(/\b(?:pub\s+mod\s+`?([a-z_][a-z0-9_]*)`?|public\s+`?([a-z_][a-z0-9_]*)`?\s+(?:sub)?module)\b/gi)) {
    const modName = (m[1] ?? m[2] ?? '').toLowerCase();
    if (modName) publicSubmodules.add(modName);
  }

  // 1. Backticked PascalCase types / errors / structs / enums / classes (`TextEditError`, `oxc_semantic::policy::PolicyConfig`)
  for (const m of combined.matchAll(/`((?:[A-Za-z0-9_]+(?:::\s*|\.))*)([A-Z][A-Za-z0-9]{3,48})`/g)) {
    const rawQual = (m[1] ?? '').replace(/(?:::\s*|\.)$/, '');
    const sym = m[2];
    if (!BUILTIN_OR_GENERIC_SYMBOLS.has(sym) && !/^[A-Z0-9_]+$/.test(sym)) {
      publicSymbols.add(sym);
      if (rawQual) addQualifier(sym, rawQual);
    }
  }
  // 2. Match qualified export phrases first so negation applies to the whole phrase.
  // Bare `export` requires a declaration or a backticked symbol so wording like "CSV export path" is skipped.
  const qualifiedExport = String.raw`(?:public(?:ly)?\s+(?:re-?export\w*|export\w*|expos\w*)|re-?export\w*|pub\s+use)`;
  const declaration = String.raw`(?:(?:async\s+)?function|class|interface|type|enum|const|let)\s+`;
  const symbol = '[A-Za-z_][A-Za-z0-9_]{3,48}';
  const explicitExport = new RegExp(
    `\\b(?:${qualifiedExport}\\s+(?:${declaration})?\`?(${symbol})\`?|export\\s+(?:${declaration}\`?(${symbol})\`?|\`(${symbol})\`))`,
    'gi',
  );
  for (const m of combined.matchAll(explicitExport)) {
    const sym = m[1] ?? m[2] ?? m[3];
    if (!BUILTIN_OR_GENERIC_SYMBOLS.has(sym) && !/^(?:from|crate|root|module|package|types|errors)$/i.test(sym)) {
      const prefix = combined.slice(Math.max(0, m.index - 16), m.index);
      if (/\b(?:not|never|don't)\s+$/i.test(prefix)) continue;
      publicSymbols.add(sym);
      requestedExports.add(sym);
    }
  }

  const needsMixedPolarityGate = RE_ISOLATION_OR_GATE_SCOPE.test(combined);
  const needsMixedPolarityConcurrency =
    needsMixedPolarityGate && RE_CONCURRENCY_SCOPE.test(combined);
  const needsGeneratedConsumerReadback = RE_GENERATED_ARTIFACT_SCOPE.test(combined);

  return {
    publicSymbols: [...publicSymbols].slice(0, 24),
    requestedExports: [...requestedExports],
    symbolQualifiers: Object.fromEntries([...symbolQualifiers.entries()].map(([k, v]) => [k, [...v]])),
    publicSubmodules: [...publicSubmodules],
    needsMixedPolarityGate,
    needsMixedPolarityConcurrency,
    needsGeneratedConsumerReadback,
  };
}

/**
 * `$0`, `0`-turn F0 design guidance appended when `modulator_artifact(matrix)` is accepted.
 */
export function formatF0FalsificationDesignGuidance({ specText = '', matrixRows = [] } = {}) {
  const ob = extractSpecFalsificationObligations({ specText, matrixRows });
  const parts = [];

  if (ob.publicSymbols.length > 0) {
    parts.push(
      `Public API boundary check: ensure required symbols [${ob.publicSymbols.slice(0, 6).join(', ')}] are re-exported at the public package/crate entrypoint (e.g. \`lib.rs\` \`pub use\`, \`__init__.py\`, or package root barrel) and imported from outside their defining submodule in tests.`,
    );
  }
  if (ob.needsMixedPolarityConcurrency) {
    parts.push(
      'Concurrent mixed-polarity falsification check: test overlapping concurrent execution with mixed outcomes (at least one allowed request/call succeeding + committed state preserved alongside one over-budget/denied request failing) — never test `[deny, deny]` alone, which a blanket-rejection bug passes.',
    );
  } else if (ob.needsMixedPolarityGate) {
    parts.push(
      'Mixed-polarity falsification check: pair every budget/policy/isolation rejection assertion with a co-occurring allowed case and state-preservation check so blanket-rejection bugs cannot pass.',
    );
  }
  if (ob.needsGeneratedConsumerReadback) {
    parts.push(
      'Generated artifact consumer check: verify the actual emitted filenames and rendered file contents on disk from a downstream consumer perspective rather than internal data structures alone.',
    );
  }

  return parts.join('\n');
}

function checkRustCrateRootExport(files, relSourcePath, { symbol, isPublic }, obligations = null) {
  // Match `crates/<crate>/src/<subpath>.rs` or `src/<subpath>.rs`
  const norm = relSourcePath.replaceAll('\\', '/');
  let crateSrcDir = null;
  let crateName = null;
  const crateMatch = /^((?:crates|packages)\/([^/]+)\/src)\/(.+)\.rs$/.exec(norm);
  if (crateMatch) {
    crateSrcDir = crateMatch[1];
    crateName = crateMatch[2].replaceAll('-', '_');
    if (crateMatch[3] === 'lib' || crateMatch[3] === 'main') return { exportedAtRoot: true, rootFile: norm };
  } else {
    const rootMatch = /^(src)\/(.+)\.rs$/.exec(norm);
    if (rootMatch) {
      crateSrcDir = 'src';
      if (rootMatch[2] === 'lib' || rootMatch[2] === 'main') return { exportedAtRoot: true, rootFile: norm };
    }
  }
  if (!crateSrcDir) return { exportedAtRoot: true, rootFile: null };

  const libRel = `${crateSrcDir}/lib.rs`;
  const libText = files.read(libRel);
  if (libText === null) return { exportedAtRoot: true, rootFile: null };

  // Check if `lib.rs` defines or publicly re-exports `symbol` (`pub use ... Symbol` or `pub use ...::*` on the defining module)
  const escapedSym = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const directPubExport = new RegExp(
    `\\bpub\\s+(?!\\(crate\\)|\\(super\\))(?:use\\b[^;]*\\b${escapedSym}\\b|(?:struct|enum|type|trait|fn|const)\\s+${escapedSym}\\b)`,
  ).test(libText);
  if (directPubExport) return { exportedAtRoot: true, rootFile: libRel };

  const subStem = posix.basename(norm, '.rs');
  const escapedStem = subStem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const globReExport =
    subStem !== 'mod' &&
    new RegExp(`\\bpub\\s+(?!\\(crate\\)|\\(super\\))use\\s+(?:crate::|self::)?${escapedStem}::\\*`).test(libText);
  if (globReExport) return { exportedAtRoot: true, rootFile: libRel };

  // Respect crate & public-submodule scoping from `<spec>`:
  // 1. If `<spec>` qualifies `symbol` under a submodule (`policy::PolicyConfig` / `oxc_semantic::policy::PolicyConfig`)
  //    or calls for a public submodule (`pub mod policy`) AND `lib.rs` exposes `pub mod <subStem>;`, external callers
  //    already reach `<crate>::<subStem>::<symbol>` without crate-root bloat.
  // 2. If `<spec>` only qualifies `symbol` under a DIFFERENT crate (`oxc_diagnostics::Symbol`), skip `<crateName>`.
  const quals = obligations?.symbolQualifiers?.[symbol] ?? [];
  const pubMods = new Set(obligations?.publicSubmodules ?? []);
  const requestedAtRoot = Boolean(obligations?.requestedExports?.includes(symbol));
  const explicitlyAtThisCrateRoot =
    crateName && quals.some((q) => q.replaceAll('-', '_') === crateName);
  const qualifiedUnderSubmodule = quals.some((q) => {
    const parts = q.split('::').map((s) => s.replaceAll('-', '_'));
    return parts.includes(subStem) && (!crateName || parts.length === 1 || parts[0] === crateName);
  });
  const qualifiedOnlyUnderOtherCrate =
    crateName &&
    quals.length > 0 &&
    !explicitlyAtThisCrateRoot &&
    !qualifiedUnderSubmodule &&
    quals.every((q) => {
      const head = q.split('::')[0]?.replaceAll('-', '_');
      return Boolean(head) && head !== crateName && head !== subStem && head !== 'crate' && head !== 'self';
    });
  if (qualifiedOnlyUnderOtherCrate) {
    return { exportedAtRoot: true, rootFile: libRel };
  }

  const hasPublicSubmoduleDecl =
    subStem !== 'mod' &&
    new RegExp(`\\bpub\\s+(?!\\(crate\\)|\\(super\\))mod\\s+${escapedStem}\\s*;`).test(libText);
  if (
    isPublic &&
    hasPublicSubmoduleDecl &&
    !requestedAtRoot &&
    !explicitlyAtThisCrateRoot &&
    (qualifiedUnderSubmodule || pubMods.has(subStem.toLowerCase()))
  ) {
    return { exportedAtRoot: true, rootFile: libRel };
  }

  return { exportedAtRoot: false, rootFile: libRel };
}

function checkJsTsBarrelExport(files, relSourcePath, symbol, typeOnly) {
  const norm = relSourcePath.replaceAll('\\', '/');
  let pkgRoot = '';
  let subRel = norm;
  const monoMatch = /^(packages\/[^/]+)\/(.+)$/.exec(norm);
  if (monoMatch) {
    pkgRoot = monoMatch[1];
    subRel = monoMatch[2];
  }
  // Prefer a concrete package root over a conventional barrel. Compiled
  // output may be absent in a source checkout, so retain the source fallback.
  let explicitRoot = null;
  const manifest = files.resolve(posix.join(pkgRoot, 'package.json'));
  const raw = manifest && files.read(manifest);
  if (raw) {
    try {
      const { exports, types, typings } = JSON.parse(raw);
      const entry = exports?.['.'] ?? exports;
      // Interfaces and type aliases can be public without appearing in JavaScript.
      const declaration = typeOnly ? entry?.types ?? types ?? typings : null;
      const targets = [];
      if (typeof declaration === 'string' && /\.[cm]?tsx?$/i.test(declaration)) targets.push(declaration);
      if (typeof entry === 'string' && entry.startsWith('./') && /\.[cm]?[jt]sx?$/i.test(entry)) targets.push(entry);
      for (const target of targets) {
        if (/^\/|[\\:]/.test(target) || target.split('/').includes('..')) continue;
        explicitRoot = files.resolve(posix.join(pkgRoot, target));
        if (explicitRoot) break;
      }
    } catch {
      // An incomplete manifest may still have a conventional source barrel.
    }
  }
  if (!explicitRoot && /^(?:src\/)?index\.[cm]?[jt]sx?$/i.test(subRel)) {
    return { exportedAtRoot: true, rootFile: norm };
  }
  const barrelCandidates = [
    pkgRoot ? `${pkgRoot}/src/index.ts` : 'src/index.ts',
    pkgRoot ? `${pkgRoot}/src/index.mjs` : 'src/index.mjs',
    pkgRoot ? `${pkgRoot}/src/index.js` : 'src/index.js',
    pkgRoot ? `${pkgRoot}/index.ts` : 'index.ts',
    pkgRoot ? `${pkgRoot}/index.mjs` : 'index.mjs',
    pkgRoot ? `${pkgRoot}/index.js` : 'index.js',
  ];
  const existingBarrel = explicitRoot ?? barrelCandidates.find((rel) => files.read(rel) !== null);
  if (!existingBarrel) return { exportedAtRoot: true, rootFile: null };

  const barrelText = files.read(existingBarrel) ?? '';
  const escapedSym = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const subStem = posix.basename(norm).replace(typeOnly ? /(?:\.d)?\.[cm]?tsx?$/i : /\.[cm]?[jt]sx?$/i, '');
  if (
    new RegExp(`\\bexport\\b[^;\\n]*\\b${escapedSym}\\b`).test(barrelText) ||
    new RegExp(`\\bexport\\s+\\*\\s+from\\s+['"][^'"]*\\b${subStem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.[cm]?[jt]sx?)?['"]`).test(barrelText)
  ) {
    return { exportedAtRoot: true, rootFile: existingBarrel };
  }
  return { exportedAtRoot: false, rootFile: existingBarrel };
}

function checkPythonInitExport(files, relSourcePath, symbol) {
  const norm = relSourcePath.replaceAll('\\', '/');
  if (posix.basename(norm) === '__init__.py') return { exportedAtRoot: true, rootFile: norm };
  const dir = posix.dirname(norm);
  if (!dir || dir === '.') return { exportedAtRoot: true, rootFile: null };
  const initRel = `${dir}/__init__.py`;
  const initText = files.read(initRel);
  // Only enforce `__init__.py` re-export when `__init__.py` already acts as a non-empty public facade (`__all__` or `from . import`)
  if (!initText?.trim() || (!/\b__all__\b/.test(initText) && !/^[ \t]*from\s+\./m.test(initText))) {
    return { exportedAtRoot: true, rootFile: null };
  }
  const escapedSym = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`\\b${escapedSym}\\b`).test(initText)) {
    return { exportedAtRoot: true, rootFile: initRel };
  }
  return { exportedAtRoot: false, rootFile: initRel };
}

function checkRootExport(files, path, definition, obligations = null) {
  const { symbol, typeOnly } = definition;
  const ext = extname(path).toLowerCase();
  if (ext === '.rs') return checkRustCrateRootExport(files, path, definition, obligations);
  if (ext === '.py') return checkPythonInitExport(files, path, symbol);
  return checkJsTsBarrelExport(files, path, symbol, typeOnly);
}

function readBaseFile(cwd, baseRef, relPath) {
  try {
    return execFileSync('git', ['show', '--no-textconv', '--end-of-options', `${baseRef || 'HEAD'}:./${relPath}`], {
      cwd, encoding: 'utf8', timeout: 1200, maxBuffer: 2 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
    });
  } catch {
    return null; // The file or revision is unavailable.
  }
}

function extractDefinedSymbolsInSource(relPath, sourceText, targetPublicSymbols) {
  if (!sourceText || targetPublicSymbols.length === 0) return [];
  const ext = extname(relPath).toLowerCase();
  const found = [];
  for (const sym of targetPublicSymbols) {
    if (!sourceText.includes(sym)) continue;
    const esc = sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let isDefined = false;
    let typeOnly = false;
    let isPublic = false;
    if (ext === '.rs') {
      const declaration = `\\b(?:struct|enum|type|trait|fn|const)\\s+${esc}\\b`;
      isDefined = new RegExp(declaration).test(sourceText);
      isPublic = isDefined && new RegExp(`\\bpub\\s+${declaration}`).test(sourceText);
    } else if (ext === '.py') {
      isDefined = new RegExp(`^[ \\t]*(?:class|(?:async\\s+)?def)\\s+${esc}\\b`, 'm').test(sourceText);
    } else if (/\.[cm]?[jt]sx?$/.test(ext)) {
      isDefined = new RegExp(`\\b(?:class|function|const|let|enum)\\s+${esc}\\b`).test(sourceText);
      typeOnly = !isDefined && new RegExp(`\\b(?:type|interface)\\s+${esc}\\b`).test(sourceText);
    }
    if (isDefined || typeOnly) found.push({ symbol: sym, typeOnly, isPublic });
  }
  return found;
}

/**
 * Inspect modified production & test files for:
 *  - single-polarity `[deny, deny]` isolation/budget tests lacking co-occurring allow + state checks;
 *  - missing concurrent overlapping mixed-outcome tests when `<spec>` requires concurrent/ASGI isolation;
 *  - spec-named public API symbols defined in submodules without public package/crate root re-export.
 */
export function analyzeFalsificationAndPublicContracts({
  cwd = null,
  specText = '',
  matrixRows = [],
  editedPaths = [],
  changedFiles = [],
  untrackedFiles = [],
  baseRef = 'HEAD',
} = {}) {
  const obligations = extractSpecFalsificationObligations({ specText, matrixRows });
  const empty = {
    obligations,
    unexportedPublicSymbols: [],
    internalOnlyTestedSymbols: [],
    singlePolarityTests: [],
    hasMixedPolarityGateTest: false,
    hasConcurrentMixedTest: false,
    missingConcurrentMixedTest: false,
    allGateTestsSinglePolarity: false,
  };
  if (!cwd) return empty;

  const candidatePaths = new Set([
    ...(editedPaths || []),
    ...(changedFiles || []),
    ...(untrackedFiles || []),
  ]);

  const prodSources = [];
  const testBlocks = [];
  const dedicatedTestTexts = [];

  for (const rawPath of candidatePaths) {
    if (!rawPath) continue;
    const res = resolveInsideCheckout(cwd, String(rawPath));
    if (!res.ok || !res.relPath) continue;
    const rel = res.relPath.replaceAll('\\', '/');
    const text = readBoundedUtf8(res.absPath);
    if (!text) continue;

    if (isBaselineTestFilePath(rel)) {
      dedicatedTestTexts.push({ file: rel, text });
      for (const blk of splitIntoTestBlocks(text, rel)) {
        testBlocks.push({ file: rel, name: blk.name, body: blk.body, inlineInternal: false });
      }
    } else if (rel.endsWith('.rs')) {
      const inlineTests = inlineRustTests(text);
      const inlineSpans = inlineTests.map((t) => t.text).join('\n');
      // Strip inline test module text when scanning production symbol definitions
      const prodOnly = inlineTests.length > 0 ? text.replace(inlineTests[0].text, '') : text;
      prodSources.push({ file: rel, text: prodOnly });
      for (const it of inlineTests) {
        for (const blk of splitIntoTestBlocks(it.text, rel)) {
          testBlocks.push({ file: rel, name: blk.name, body: blk.body, inlineInternal: true });
        }
      }
      void inlineSpans;
    } else {
      prodSources.push({ file: rel, text });
    }
  }

  // 1. Public API package/crate root reachability & external consumer test check
  const unexportedPublicSymbols = [];
  const internalOnlyTestedSymbols = [];
  const seenSymbols = new Set();
  const currentFiles = {
    read(relPath) {
      const path = join(cwd, relPath);
      return existsSync(path) ? (readBoundedUtf8(path) ?? '') : null;
    },
    resolve(relPath) {
      const path = resolveInsideCheckout(cwd, relPath, { literal: true });
      return path.ok && existsSync(path.absPath) ? path.relPath : null;
    },
  };
  const baseContents = new Map();
  const baseFiles = {
    read(relPath) {
      if (!baseContents.has(relPath)) baseContents.set(relPath, readBaseFile(cwd, baseRef, relPath));
      return baseContents.get(relPath);
    },
    resolve(relPath) {
      return this.read(relPath) !== null ? relPath : null;
    },
  };

  for (const ps of prodSources) {
    const ext = extname(ps.file).toLowerCase();
    const defs = extractDefinedSymbolsInSource(ps.file, ps.text, obligations.publicSymbols);
    let baseSymbols = null;
    for (const definition of defs) {
      const { symbol: sym } = definition;
      if (seenSymbols.has(`${ps.file}::${sym}`)) continue;
      seenSymbols.add(`${ps.file}::${sym}`);

      const rootCheck = checkRootExport(currentFiles, ps.file, definition, obligations);

      // A symbol that was already internal stays internal unless the specification asks to export it.
      if (!rootCheck.exportedAtRoot && !obligations.requestedExports.includes(sym)) {
        if (!baseSymbols) {
          let baseSource = baseFiles.read(ps.file);
          if (ext === '.rs' && baseSource) {
            const [inlineTest] = inlineRustTests(baseSource);
            if (inlineTest) baseSource = baseSource.replace(inlineTest.text, '');
          }
          baseSymbols = new Map(extractDefinedSymbolsInSource(ps.file, baseSource, obligations.publicSymbols)
            .map(item => [item.symbol, item]));
        }
        const baseDefinition = baseSymbols.get(sym);
        if (baseDefinition && !checkRootExport(baseFiles, ps.file, baseDefinition, obligations).exportedAtRoot) continue;
      }

      if (!rootCheck.exportedAtRoot && rootCheck.rootFile) {
        unexportedPublicSymbols.push({
          symbol: sym,
          definedIn: ps.file,
          missingFromRoot: rootCheck.rootFile,
        });
      }

      // Check if only tested inside inline private `super::*` Rust module with 0 external test imports
      if (ext === '.rs') {
        const testedExternally = dedicatedTestTexts.some((dt) => dt.text.includes(sym));
        const testedInternally = testBlocks.some((tb) => tb.inlineInternal && tb.file === ps.file && tb.body.includes(sym));
        if (testedInternally && !testedExternally && !rootCheck.exportedAtRoot) {
          internalOnlyTestedSymbols.push({
            symbol: sym,
            definedIn: ps.file,
            rootFile: rootCheck.rootFile,
          });
        }
      }
    }
  }

  // 2. Mixed-polarity `[allow, deny]` vs single-polarity `[deny, deny]` blanket-rejection check
  let gateTestCount = 0;
  let hasMixedPolarityGateTest = false;
  let hasConcurrentMixedTest = false;
  const singlePolarityCandidates = [];

  for (const blk of testBlocks) {
    const headerAndBody = `${blk.name}\n${blk.body}`;
    if (!RE_ISOLATION_OR_GATE_SCOPE.test(headerAndBody)) continue;
    const hasReject = RE_REJECTION_ASSERTION.test(blk.body);
    const hasAllow = RE_ALLOW_OR_SURVIVAL_ASSERTION.test(blk.body);
    const hasConcurrency = RE_CONCURRENT_EXECUTION_IN_TEST.test(blk.body);

    if (hasReject || hasAllow) {
      gateTestCount += 1;
      if (hasReject && hasAllow) {
        hasMixedPolarityGateTest = true;
        if (hasConcurrency) hasConcurrentMixedTest = true;
      } else if (hasReject && !hasAllow) {
        singlePolarityCandidates.push({
          file: blk.file,
          testName: blk.name,
          hasConcurrency,
        });
      }
    }
  }

  // Only flag single-polarity rejection tests on concurrent/multi-request isolation tasks
  // (Django T65 `[503, 503]` pattern), avoiding false alarms on synchronous parser/ORM `budget` unit tests
  // where positive and negative `assert.throws` cases legitimately sit in separate test functions.
  const allGateTestsSinglePolarity =
    obligations.needsMixedPolarityConcurrency &&
    gateTestCount > 0 &&
    !hasMixedPolarityGateTest &&
    singlePolarityCandidates.length > 0;

  const missingConcurrentMixedTest =
    obligations.needsMixedPolarityConcurrency &&
    prodSources.length > 0 &&
    testBlocks.length >= 2 &&
    !hasConcurrentMixedTest;

  return {
    obligations,
    unexportedPublicSymbols,
    internalOnlyTestedSymbols,
    singlePolarityTests: allGateTestsSinglePolarity ? singlePolarityCandidates.slice(0, 4) : [],
    hasMixedPolarityGateTest,
    hasConcurrentMixedTest,
    missingConcurrentMixedTest,
    allGateTestsSinglePolarity,
  };
}

export function createFalsificationContractTracker() {
  let holdsDelivered = 0;
  let firstGreenNotesDelivered = 0;

  function reset() {
    holdsDelivered = 0;
    firstGreenNotesDelivered = 0;
  }

  function buildGapBullets(analysis) {
    if (!analysis) return [];
    const hasExportGap = (analysis.unexportedPublicSymbols?.length ?? 0) > 0;
    const hasPolarityGap = analysis.allGateTestsSinglePolarity || analysis.missingConcurrentMixedTest;
    if (!hasExportGap && !hasPolarityGap) return [];

    const bullets = [];
    if (hasExportGap) {
      const desc = analysis.unexportedPublicSymbols
        .slice(0, 3)
        .map((u) => `\`${u.symbol}\` (defined in \`${u.definedIn}\`, missing public re-export in \`${u.missingFromRoot}\`)`)
        .join(', ');
      bullets.push(`- Missing public package/crate root export: ${desc}. Expose it at the public root and import it from outside the defining submodule in a test.`);
    }
    if (analysis.missingConcurrentMixedTest) {
      bullets.push(
        '- Missing concurrent mixed-outcome isolation test: exercise overlapping concurrent requests/operations where at least one allowed operation succeeds (and its committed state survives) alongside one denied/over-budget operation failing.',
      );
    } else if (analysis.allGateTestsSinglePolarity) {
      const sample = analysis.singlePolarityTests[0];
      bullets.push(
        `- Single-polarity rejection test (\`${sample.file} :: ${sample.testName}\`): asserts only rejection outcomes, which a blanket-rejection bug passes. Add a mixed-outcome test asserting both an allowed call (` + '`200`/success + surviving state) and a denied call (`503`/error).',
      );
    }
    return bullets.slice(0, 2);
  }

  function peekFirstGreenBullets(analysis) {
    if (firstGreenNotesDelivered >= 1) return [];
    return buildGapBullets(analysis);
  }

  function markFirstGreenNoteDelivered() {
    firstGreenNotesDelivered += 1;
  }

  // Zero-hold 1-shot first-green `tool_result` guidance (PR #950 Study 4 Arm A: fixes missing root
  // exports and `[503, 503]` single-polarity concurrency tests BEFORE F0 without a finish refusal).
  function maybeBuildFirstGreenNote(analysis) {
    const bullets = peekFirstGreenBullets(analysis);
    if (bullets.length === 0) return null;
    markFirstGreenNoteDelivered();
    return [
      '[falsification-contract-audit] Before wrapping up verification, address remaining public contract or concurrent falsification coverage:',
      ...bullets,
    ].join('\n');
  }

  function peekFinishHold(analysis) {
    if (holdsDelivered >= 1) return null;
    const bullets = buildGapBullets(analysis);
    if (bullets.length === 0) return null;
    return [
      '[falsification-contract-gate] Public contract or falsification gap detected before review:',
      ...bullets,
    ].join('\n');
  }

  function markFinishHoldDelivered() {
    holdsDelivered += 1;
  }

  function getState() {
    return { holdsDelivered, firstGreenNotesDelivered };
  }

  return {
    reset,
    peekFirstGreenBullets,
    markFirstGreenNoteDelivered,
    maybeBuildFirstGreenNote,
    peekFinishHold,
    markFinishHoldDelivered,
    getState,
  };
}

/**
 * `$0`, `0`-builder-turn reviewer audit block surfacing missing public root re-exports and
 * single-polarity `[deny, deny]` / non-concurrent isolation tests to isolated review.
 */
export function formatFalsificationContractAuditBlock(analysis) {
  if (!analysis) return '';
  const lines = [];
  if (analysis.unexportedPublicSymbols?.length > 0) {
    const desc = analysis.unexportedPublicSymbols
      .slice(0, 4)
      .map((u) => `\`${u.symbol}\` defined in \`${u.definedIn}\` is not publicly re-exported from \`${u.missingFromRoot}\``)
      .join('; ');
    lines.push(
      `Public API boundary warning: ${desc}. Check <spec> to confirm whether external consumers import this symbol from the package/crate root.`,
    );
  }
  if (analysis.missingConcurrentMixedTest) {
    lines.push(
      'Concurrent isolation falsification gap: <spec> requires concurrent/ASGI isolation, but no builder test exercises overlapping concurrent execution with mixed outcomes (one allowed operation succeeding + committed state preserved alongside one over-budget/denied operation failing). Audit shared connection/tracker state for cross-request leakage or blanket rejection.',
    );
  } else if (analysis.allGateTestsSinglePolarity && analysis.singlePolarityTests?.length > 0) {
    const sample = analysis.singlePolarityTests
      .slice(0, 3)
      .map((s) => `${s.file} :: ${s.testName}`)
      .join(', ');
    lines.push(
      `Single-polarity rejection test warning (${sample}): isolation/budget tests assert only rejection outcomes without co-occurring allowed outcomes; verify the implementation does not over-reject valid calls.`,
    );
  }
  return lines.join('\n');
}
