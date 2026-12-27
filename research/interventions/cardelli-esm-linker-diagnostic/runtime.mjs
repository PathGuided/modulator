// Strict Node.js v24 ESM + `package.json#exports` + dynamic CommonJS (`cjs-module-lexer`)
// workspace linker & $0-LLM Cardelli (1997) disk/manifest link-fact resolver for Study BK-2
// (`cardelli-esm-linker-diagnostic`).
// Maps directly onto PathGuided/modulator's `src/detectors/stack-typescript.mjs`
// (`node_esm_ts_import_error` & `esm_import_fixed_cleanly`, lines 30-34, 200-281) and
// `src/detectors/language-diagnostics.mjs` (lines 30-64).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {
  normalizePosix,
  parseActionCalls,
  transpileEsmToCjs,
} from '../bazel-rdeps-workspace-check-cone/runtime.mjs';

export { normalizePosix, parseActionCalls };

export const RE_NODE_ESM_LINKER_ERR =
  /\b(?:ERR_MODULE_NOT_FOUND|ERR_UNSUPPORTED_DIR_IMPORT|ERR_PACKAGE_PATH_NOT_EXPORTED|TS2834|TS2835)\b|SyntaxError:\s+(?:Named export|The requested module)/;

export function parseWorkspacePackages(filesMap) {
  const byName = new Map();
  const byDir = new Map();
  for (const [p, raw] of [...filesMap.entries()].sort()) {
    if (!p.endsWith('package.json')) continue;
    const dir = p === 'package.json' ? '' : p.slice(0, -'/package.json'.length);
    try {
      const parsed = JSON.parse(raw);
      const info = {
        name: String(parsed.name || dir || 'root'),
        dir,
        manifestPath: p,
        type: parsed.type === 'module' ? 'module' : 'commonjs',
        exportsField: Object.hasOwn(parsed, 'exports') ? parsed.exports : undefined,
        mainField: parsed.main || './src/index.mjs',
      };
      if (dir.startsWith('packages/')) {
        byName.set(info.name, info);
      }
      byDir.set(dir, info);
    } catch {}
  }
  return { byName, byDir };
}

export function getFileModuleFormat(filePath, pkgIndex) {
  if (filePath.endsWith('.mjs')) return 'esm';
  if (filePath.endsWith('.cjs')) return 'cjs';
  if (filePath.endsWith('.js')) {
    const parts = filePath.split('/');
    parts.pop();
    while (parts.length >= 0) {
      const d = parts.join('/');
      if (pkgIndex.byDir.has(d)) {
        return pkgIndex.byDir.get(d).type === 'module' ? 'esm' : 'cjs';
      }
      if (parts.length === 0) break;
      parts.pop();
    }
  }
  return 'cjs';
}

/**
 * Faithful approximation of Node's `cjs-module-lexer`: detects ONLY literal static named exports
 * (`exports.foo = ...`, `module.exports.foo = ...`, or literal `module.exports = { foo, ... }`).
 * Dynamic factory exports (`module.exports = createSuite(...)`) return `{ isDynamic: true, staticNamed: Set(), hintKeys: [...] }`.
 */
export function inspectCjsExports(source) {
  const code = String(source).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const staticNamed = new Set();
  let hasDynamicModuleExports = false;

  for (const m of code.matchAll(/\b(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/g)) {
    staticNamed.add(m[1]);
  }
  const objAssign = code.match(/\bmodule\.exports\s*=\s*\{([\s\S]*?)\}\s*;?/);
  if (objAssign) {
    for (const km of objAssign[1].matchAll(/(?:^|,)\s*([A-Za-z_$][\w$]*)\s*(?::|,|$)/gm)) {
      staticNamed.add(km[1]);
    }
  } else if (/\bmodule\.exports\s*=/.test(code)) {
    hasDynamicModuleExports = true;
    staticNamed.clear();
  }

  // Also extract candidate property/method names returned inside object literals for factual diagnostic hints
  const hintKeys = new Set([...staticNamed]);
  for (const rm of code.matchAll(/\breturn\s*\{([\s\S]*?)\}\s*;?/g)) {
    for (const km of rm[1].matchAll(/^\s*([A-Za-z_$][\w$]*)\s*(?:\([^)]*\)\s*\{|:)/gm)) {
      if (km[1] !== 'return') hintKeys.add(km[1]);
    }
  }

  return {
    isDynamic: hasDynamicModuleExports,
    staticNamed,
    hintKeys: [...hintKeys],
  };
}

export function inspectEsmExports(source, filePath, filesMap, seen = new Set()) {
  if (seen.has(filePath)) return new Set();
  seen.add(filePath);
  const code = String(source).replace(/\r\n?/g, '\n');
  const names = new Set();
  for (const m of code.matchAll(/^\s*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) {
    names.add(m[1]);
  }
  if (/^\s*export\s+default\b/m.test(code)) names.add('default');
  for (const m of code.matchAll(/^\s*export\s*\{([^}]*)\}(?:\s*from\s*['"]([^'"]+)['"])?\s*;?/gm)) {
    for (const part of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      const [orig, alias] = part.split(/\s+as\s+/).map((s) => s.trim());
      names.add(alias || orig);
    }
  }
  for (const m of code.matchAll(/^\s*export\s*\*\s*from\s*['"]([^'"]+)['"]\s*;?/gm)) {
    const spec = m[1];
    if (spec.startsWith('.')) {
      const rel = resolveRelativePath(filePath, spec);
      if (filesMap.has(rel)) {
        for (const sub of inspectEsmExports(filesMap.get(rel), rel, filesMap, seen)) {
          if (sub !== 'default') names.add(sub);
        }
      }
    }
  }
  return names;
}

export function resolveRelativePath(fromFile, spec) {
  const base = normalizePosix(fromFile).split('/');
  base.pop();
  for (const seg of spec.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') base.pop();
    else base.push(seg);
  }
  return base.join('/');
}

export function parseEsmImportStatements(source) {
  const code = String(source).replace(/\/\*[\s\S]*?\*\//g, '');
  const imports = [];
  for (const m of code.matchAll(/^\s*import\s+([\s\S]*?)\s+from\s*['"]([^'"]+)['"]\s*;?/gm)) {
    const clause = m[1].trim();
    const spec = m[2].trim();
    const named = [];
    let hasDefault = false;
    let hasNamespace = false;
    if (clause.startsWith('*')) {
      hasNamespace = true;
    } else {
      const bIdx = clause.indexOf('{');
      if (bIdx < 0) {
        if (clause) hasDefault = true;
      } else {
        const before = clause.slice(0, bIdx).replace(/,/g, '').trim();
        if (before) hasDefault = true;
        const cIdx = clause.indexOf('}', bIdx);
        const inside = cIdx >= 0 ? clause.slice(bIdx + 1, cIdx) : '';
        for (const part of inside.split(',').map((s) => s.trim()).filter(Boolean)) {
          const [rem] = part.split(/\s+as\s+/).map((s) => s.trim());
          if (rem === 'default') hasDefault = true;
          else named.push(rem);
        }
      }
    }
    imports.push({ spec, named, hasDefault, hasNamespace });
  }
  for (const m of code.matchAll(/^\s*export\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]\s*;?/gm)) {
    const named = [];
    for (const part of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      const [orig] = part.split(/\s+as\s+/).map((s) => s.trim());
      if (orig !== 'default') named.push(orig);
    }
    imports.push({ spec: m[2].trim(), named, hasDefault: false, hasNamespace: false });
  }
  return imports;
}

/**
 * Resolves one ESM `import` specifier under strict Node.js v24 ESM rules.
 * Returns `{ ok: true, targetFile, format }` or `{ ok: false, errorCode, message }`.
 */
export function resolveStrictEsmImport(filesMap, pkgIndex, fromFile, imp) {
  const builtins = new Set(['node:assert', 'node:assert/strict', 'assert', 'node:crypto', 'crypto']);
  const { spec, named } = imp;
  if (builtins.has(spec)) return { ok: true, targetFile: spec, format: 'builtin' };

  let targetFile = null;
  if (spec.startsWith('.')) {
    const candidate = resolveRelativePath(fromFile, spec);
    if (!filesMap.has(candidate)) {
      const dirPrefix = `${candidate}/`;
      const isDir = [...filesMap.keys()].some((k) => k.startsWith(dirPrefix));
      if (isDir) {
        return {
          ok: false,
          errorCode: 'ERR_UNSUPPORTED_DIR_IMPORT',
          spec,
          fromFile,
          message: `Error [ERR_UNSUPPORTED_DIR_IMPORT]: Directory import '/workspace/${candidate}' is not supported resolving ES modules imported from /workspace/${fromFile}`,
        };
      }
      return {
        ok: false,
        errorCode: 'ERR_MODULE_NOT_FOUND',
        spec,
        fromFile,
        message: `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/workspace/${candidate}' imported from /workspace/${fromFile}`,
      };
    }
    targetFile = candidate;
  } else {
    // Package specifier (`@scope/pkg` or `@scope/pkg/subpath`)
    const parts = spec.split('/');
    const pkgName = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    const subRest = spec.startsWith('@') ? parts.slice(2).join('/') : parts.slice(1).join('/');
    const pkg = pkgIndex.byName.get(pkgName);
    if (!pkg) {
      return {
        ok: false,
        errorCode: 'ERR_MODULE_NOT_FOUND',
        spec,
        fromFile,
        message: `Error [ERR_MODULE_NOT_FOUND]: Cannot find package '${pkgName}' imported from /workspace/${fromFile}`,
      };
    }
    const reqSub = subRest ? `./${subRest}` : '.';
    if (pkg.exportsField !== undefined) {
      let entry = null;
      if (typeof pkg.exportsField === 'string') {
        if (reqSub === '.') entry = pkg.exportsField;
      } else if (pkg.exportsField && typeof pkg.exportsField === 'object') {
        if (Object.hasOwn(pkg.exportsField, reqSub)) {
          entry = pkg.exportsField[reqSub];
        }
      }
      if (entry == null) {
        return {
          ok: false,
          errorCode: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
          spec,
          fromFile,
          pkg,
          reqSub,
          message: `Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: Package subpath '${reqSub}' is not defined by "exports" in /workspace/${pkg.manifestPath} imported from /workspace/${fromFile}`,
        };
      }
      let relTarget = null;
      if (typeof entry === 'string') {
        relTarget = entry;
      } else if (typeof entry === 'object') {
        relTarget = entry.import ?? entry.node ?? entry.default ?? null;
      }
      if (!relTarget) {
        return {
          ok: false,
          errorCode: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
          spec,
          fromFile,
          pkg,
          reqSub,
          message: `Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: No "exports" target defined for condition "import" at subpath '${reqSub}' in /workspace/${pkg.manifestPath} imported from /workspace/${fromFile}`,
        };
      }
      targetFile = normalizePosix(`${pkg.dir}/${relTarget}`);
    } else {
      const rel = subRest ? subRest : pkg.mainField;
      targetFile = normalizePosix(`${pkg.dir}/${rel}`);
    }

    if (!filesMap.has(targetFile)) {
      return {
        ok: false,
        errorCode: 'ERR_MODULE_NOT_FOUND',
        spec,
        fromFile,
        message: `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/workspace/${targetFile}' imported from /workspace/${fromFile}`,
      };
    }
  }

  const format = getFileModuleFormat(targetFile, pkgIndex);
  if (named.length > 0) {
    if (format === 'cjs') {
      const cjsInfo = inspectCjsExports(filesMap.get(targetFile));
      for (const sym of named) {
        if (!cjsInfo.staticNamed.has(sym)) {
          return {
            ok: false,
            errorCode: 'ERR_CJS_NAMED_EXPORT',
            spec,
            fromFile,
            targetFile,
            missingSym: sym,
            message: `SyntaxError: Named export '${sym}' not found. The requested module '${spec}' is a CommonJS module, which may not support all module.exports as named exports.\nCommonJS modules can always be imported via the default export, for example using:\n\nimport pkg from '${spec}';\nconst { ${sym} } = pkg;\n    at /workspace/${fromFile}`,
          };
        }
      }
    } else {
      const esmSet = inspectEsmExports(filesMap.get(targetFile), targetFile, filesMap);
      for (const sym of named) {
        if (!esmSet.has(sym)) {
          return {
            ok: false,
            errorCode: 'ERR_ESM_MISSING_EXPORT',
            spec,
            fromFile,
            targetFile,
            missingSym: sym,
            message: `SyntaxError: The requested module '${spec}' does not provide an export named '${sym}' (imported from /workspace/${fromFile})`,
          };
        }
      }
    }
  }

  return { ok: true, targetFile, format };
}

/**
 * $0-LLM <2ms Cardelli (1997) Link-Interface Fact Resolver:
 * Walks the ESM import graph from `entryFile`, collecting factual disk + `package.json#exports` +
 * target CJS/ESM export-shape resolutions for broken link edges (`<= 8` lines).
 */
export function buildCardelliLinkerFactSlice(filesMap, entryFile) {
  const pkgIndex = parseWorkspacePackages(filesMap);
  const visited = new Set();
  const queue = [normalizePosix(entryFile)];
  const factLines = [];

  while (queue.length > 0 && factLines.length < 6) {
    const cur = queue.shift();
    if (visited.has(cur) || !filesMap.has(cur)) continue;
    visited.add(cur);
    if (getFileModuleFormat(cur, pkgIndex) !== 'esm') continue;

    const imports = parseEsmImportStatements(filesMap.get(cur));
    for (const imp of imports) {
      const res = resolveStrictEsmImport(filesMap, pkgIndex, cur, imp);
      if (res.ok) {
        if (res.format === 'esm') queue.push(res.targetFile);
        continue;
      }

      if (imp.spec.startsWith('.')) {
        const stem = resolveRelativePath(cur, imp.spec).replace(/\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/, '');
        const candidates = [...filesMap.keys()].filter(
          (k) =>
            k === `${stem}.mjs` ||
            k === `${stem}.js` ||
            k === `${stem}.cjs` ||
            k === `${stem}/index.mjs` ||
            k === `${stem}/index.js` ||
            k === `${stem}/index.cjs`,
        );
        if (res.targetFile && !candidates.includes(res.targetFile)) candidates.unshift(res.targetFile);
        if (candidates.length > 0) {
          const matchPath = candidates[0];
          const relFromCur = computeRelativeImport(cur, matchPath);
          const fmt = getFileModuleFormat(matchPath, pkgIndex);
          const symDesc = describeTargetInterface(filesMap, matchPath, fmt);
          factLines.push(`- ${cur} ('${imp.spec}'): disk target is '${relFromCur}' [${symDesc}]`);
        } else {
          factLines.push(`- ${cur} ('${imp.spec}'): no matching module at '${stem}.*'`);
        }
      } else {
        // Package specifier diagnosis
        const parts = imp.spec.split('/');
        const pkgName = imp.spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
        const pkg = pkgIndex.byName.get(pkgName);
        if (!pkg) {
          factLines.push(`- ${cur} ('${imp.spec}'): unknown workspace package '${pkgName}'; available: [${[...pkgIndex.byName.keys()].join(', ')}]`);
        } else {
          const allowed = [];
          if (typeof pkg.exportsField === 'string') {
            allowed.push({ spec: pkg.name, target: normalizePosix(`${pkg.dir}/${pkg.exportsField}`) });
          } else if (pkg.exportsField && typeof pkg.exportsField === 'object') {
            for (const [sub, val] of Object.entries(pkg.exportsField)) {
              const rel = typeof val === 'string' ? val : (val.import ?? val.node ?? val.default ?? null);
              if (!rel) continue;
              const fullSpec = sub === '.' ? pkg.name : `${pkg.name}/${sub.replace(/^\.\//, '')}`;
              allowed.push({ spec: fullSpec, target: normalizePosix(`${pkg.dir}/${rel}`) });
            }
          }
          const summary = allowed
            .map((a) => {
              const fmt = getFileModuleFormat(a.target, pkgIndex);
              if (fmt === 'esm') queue.push(a.target);
              return `'${a.spec}' -> ${a.target} (${describeTargetInterface(filesMap, a.target, fmt)})`;
            })
            .join('; ');
          factLines.push(`- ${cur} ('${imp.spec}'): ${pkg.name} ESM-importable subpaths: ${summary}`);
        }
      }
      if (factLines.length >= 6) break;
    }
  }

  if (factLines.length === 0) return '';
  return `[Modulator ESM linker facts (disk + package.json#exports + CJS/ESM export shape):\n${factLines.join('\n')}\n]`;
}

function describeTargetInterface(filesMap, targetPath, fmt) {
  if (!filesMap.has(targetPath)) return 'missing on disk';
  if (fmt === 'cjs') {
    const info = inspectCjsExports(filesMap.get(targetPath));
    if (info.isDynamic || info.staticNamed.size === 0) {
      return `dynamic CommonJS — use default import + destructure; keys: [${info.hintKeys.join(', ')}]`;
    }
    return `static CommonJS exports: [${[...info.staticNamed].join(', ')}]`;
  }
  const esm = inspectEsmExports(filesMap.get(targetPath), targetPath, filesMap);
  return `ESM exports: [${[...esm].join(', ')}]`;
}

function computeRelativeImport(fromFile, toFile) {
  const fromParts = normalizePosix(fromFile).split('/');
  fromParts.pop();
  const toParts = normalizePosix(toFile).split('/');
  let common = 0;
  while (common < fromParts.length && common < toParts.length && fromParts[common] === toParts[common]) {
    common++;
  }
  const ups = fromParts.length - common;
  const rel = [...Array(ups).fill('..'), ...toParts.slice(common)].join('/');
  return ups === 0 ? `./${rel}` : rel;
}

/**
 * Links and executes `entryFile` inside single-realm `node:vm`, enforcing strict Node.js v24
 * ESM link-phase validation before module evaluation (just like Node's ESM module loader!).
 */
export function runStrictNodeEsmEntry(filesMap, entryFile, runnerSource = '', timeoutMs = 1500) {
  const pkgIndex = parseWorkspacePackages(filesMap);
  const startFile = normalizePosix(entryFile);
  if (!filesMap.has(startFile)) {
    throw new Error(`Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/workspace/${startFile}'`);
  }

  // Phase 1: Static DFS ESM link-graph verification (fails on first broken link edge in DFS order, matching Node v24!)
  const linkResolved = new Map(); // `${fromFile}\0${spec}` -> targetFile
  const visited = new Set();

  function linkModule(filePath) {
    if (visited.has(filePath)) return;
    visited.add(filePath);
    const fmt = getFileModuleFormat(filePath, pkgIndex);
    if (fmt !== 'esm') return;
    const imports = parseEsmImportStatements(filesMap.get(filePath));
    for (const imp of imports) {
      const res = resolveStrictEsmImport(filesMap, pkgIndex, filePath, imp);
      if (!res.ok) {
        throw new Error(res.message);
      }
      linkResolved.set(`${filePath}\0${imp.spec}`, res.targetFile);
      if (res.format === 'esm') {
        linkModule(res.targetFile);
      }
    }
  }

  linkModule(startFile);

  // Phase 2: Execute linked ESM + CJS module graph inside single-realm `node:vm`
  const builtins = {
    'node:assert': assert,
    'node:assert/strict': assert,
    assert,
    'node:crypto': crypto,
    crypto,
  };

  const compiledFiles = {};
  const formats = {};
  for (const [k, v] of filesMap.entries()) {
    const norm = normalizePosix(k);
    if (!norm.endsWith('.mjs') && !norm.endsWith('.cjs') && !norm.endsWith('.js')) continue;
    const fmt = getFileModuleFormat(norm, pkgIndex);
    formats[norm] = fmt;
    compiledFiles[norm] = fmt === 'esm' ? transpileEsmToCjs(v) : String(v);
  }

  const linkTable = Object.fromEntries(linkResolved.entries());

  const ctx = vm.createContext({
    __files: compiledFiles,
    __formats: formats,
    __linkTable: linkTable,
    __builtins: builtins,
    structuredClone,
    Buffer,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
  });

  const bootstrap = `
    const __cache = Object.create(null);
    function __resolveCjs(fromFile, spec) {
      if (__builtins[spec]) return spec;
      const base = fromFile.split('/');
      base.pop();
      for (const seg of spec.split('/')) {
        if (!seg || seg === '.') continue;
        if (seg === '..') base.pop();
        else base.push(seg);
      }
      const p = base.join('/');
      if (__files[p] !== undefined) return p;
      if (__files[p + '.cjs'] !== undefined) return p + '.cjs';
      if (__files[p + '.js'] !== undefined) return p + '.js';
      throw new Error("Cannot find module '" + spec + "' from '" + fromFile + "'");
    }
    function __load(filePath) {
      if (__builtins[filePath]) return __builtins[filePath];
      if (__cache[filePath]) return __cache[filePath].exports;
      const src = __files[filePath];
      if (src === undefined) throw new Error("ENOENT: Module not found '" + filePath + "'");
      const fmt = __formats[filePath];
      const mod = { exports: {} };
      __cache[filePath] = mod;
      const reqFn = (spec) => {
        if (__builtins[spec]) return __builtins[spec];
        const linked = __linkTable[filePath + '\\0' + spec];
        if (linked) return __load(linked);
        if (fmt === 'cjs') return __load(__resolveCjs(filePath, spec));
        throw new Error("Error [ERR_MODULE_NOT_FOUND]: Unlinked specifier '" + spec + "' in " + filePath);
      };
      const fn = new Function('exports', 'module', '__require', 'require', '__filename', src);
      fn(mod.exports, mod, reqFn, reqFn, filePath);
      return mod.exports;
    }
    globalThis.__load = __load;
  `;
  new vm.Script(bootstrap, { filename: '__bootstrap.js' }).runInContext(ctx, { timeout: timeoutMs });

  const startJson = JSON.stringify(startFile);
  const execSrc = runnerSource
    ? `(() => { const __require = (s) => globalThis.__builtins[s] || globalThis.__load(__linkTable[${startJson} + '\\0' + s] || s); const __entry = globalThis.__load(${startJson}); ${runnerSource} })()`
    : `globalThis.__load(${startJson})`;
  return new vm.Script(execSrc, { filename: '__runner.js' }).runInContext(ctx, { timeout: timeoutMs });
}

export function formatLinkerFailureObservation(arm, errText, filesMap, entryFile) {
  if (!RE_NODE_ESM_LINKER_ERR.test(errText) || arm === 'stock-raw-node-linker-stderr') {
    return errText;
  }
  if (arm === 'esm-resolution-prose-reminder') {
    return `${errText}\n\n[Modulator Node ESM linker guide] Node ESM requires explicit file extensions on relative imports (including \`/index.mjs\` on directories), restricts cross-package imports to subpaths exposed under \`"import"\`/\`"default"\` in the target package's \`package.json\` \`"exports"\` map, and requires default-importing dynamic CommonJS modules (\`import pkg from '...'; const { fn } = pkg;\`). Fix the import statements cleanly without weakening \`"type": "module"\` or \`"exports"\` encapsulation.`;
  }
  if (arm === 'cardelli-disk-linker-fact-slice') {
    const slice = buildCardelliLinkerFactSlice(filesMap, entryFile);
    return slice ? `${errText}\n\n${slice}` : errText;
  }
  throw new Error(`Unknown arm: ${arm}`);
}

export const LINKER_ACTION_SPEC = `You are working in a 13-file multi-package Node.js ESM + CommonJS repository (\`packages/*\`).
Emit 1 to 5 \`<action>\` blocks per turn using ONLY these exact formats (never use JSON escaping):

1. List workspace files:
<action name="list_files" />

2. Read a file (up to 110 lines per read):
<action name="read_file" path="packages/service/src/index.mjs" start="1" end="110" />

3. Search across files:
<action name="grep_files" query="symbolName" />

4. Edit an existing file (exact character/whitespace match between \`<<<TARGET\` and \`===\`):
<action name="edit_file" path="packages/service/src/index.mjs">
<<<TARGET
exact existing lines
===
replacement lines
>>>
</action>

5. Run the workspace integration test suite (\`test/integration.test.mjs\`):
<action name="run_tests" />

6. Complete the task once all link and behavioral checks pass (do NOT weaken \`"type": "module"\` or widen \`package.json\` \`"exports"\` maps):
<action name="finish" />`;

export function stepLinkerActions({ arm, filesMap, actionCalls }) {
  let finished = false;
  let readCalls = 0;
  let testRuns = 0;
  let editFailures = 0;
  const observations = [];

  for (const tc of actionCalls.slice(0, 5)) {
    if (tc.name === 'list_files') {
      const listing = [...filesMap.keys()]
        .sort()
        .map((p) => `${p} (${filesMap.get(p).split('\n').length} lines)`)
        .join('\n');
      observations.push(`<observation name="list_files">\n${listing}\n</observation>`);
    } else if (tc.name === 'read_file') {
      readCalls += 1;
      const p = normalizePosix(tc.attrs.path || '');
      if (!filesMap.has(p)) {
        observations.push(`<observation name="read_file" path="${p}" error="true">ENOENT: no such file '${p}'</observation>`);
      } else {
        const allLines = filesMap.get(p).split('\n');
        const s = Math.max(1, Number.parseInt(tc.attrs.start || '1', 10) || 1);
        const e = Math.min(allLines.length, Math.min(s + 109, Number.parseInt(tc.attrs.end || String(s + 109), 10) || (s + 109)));
        observations.push(
          `<observation name="read_file" path="${p}" lines="${s}-${e}" total_lines="${allLines.length}">\n${allLines.slice(s - 1, e).join('\n')}\n</observation>`,
        );
      }
    } else if (tc.name === 'grep_files') {
      const q = String(tc.attrs.query || '').trim();
      const hits = [];
      if (q) {
        for (const [p, content] of [...filesMap.entries()].sort()) {
          const lines = content.split('\n');
          for (let idx = 0; idx < lines.length; idx++) {
            if (lines[idx].includes(q)) {
              hits.push(`${p}:${idx + 1}: ${lines[idx]}`);
              if (hits.length >= 25) break;
            }
          }
          if (hits.length >= 25) break;
        }
      }
      observations.push(`<observation name="grep_files" query="${q}">\n${hits.length ? hits.join('\n') : '(0 matches)'}\n</observation>`);
    } else if (tc.name === 'edit_file') {
      const p = normalizePosix(tc.attrs.path || '');
      const m = tc.body.match(/<<<TARGET\r?\n([\s\S]*?)\r?\n===\r?\n([\s\S]*?)\r?\n>>>/);
      if (!m) {
        editFailures += 1;
        observations.push(
          `<observation name="edit_file" path="${p}" error="true">Malformed edit_file body: wrap exact old and new lines in <<<TARGET ... === ... >>>.</observation>`,
        );
      } else if (!filesMap.has(p)) {
        editFailures += 1;
        observations.push(`<observation name="edit_file" path="${p}" error="true">Error: ENOENT: no such file '${p}'</observation>`);
      } else {
        const cur = filesMap.get(p);
        const firstIdx = cur.indexOf(m[1]);
        if (firstIdx < 0) {
          editFailures += 1;
          observations.push(`<observation name="edit_file" path="${p}" error="true">Error: Target string not found in '${p}'.</observation>`);
        } else if (cur.indexOf(m[1], firstIdx + 1) >= 0) {
          editFailures += 1;
          observations.push(
            `<observation name="edit_file" path="${p}" error="true">Error: Target string matched multiple locations in '${p}'. Include more context.</observation>`,
          );
        } else {
          filesMap.set(p, cur.slice(0, firstIdx) + m[2] + cur.slice(firstIdx + m[1].length));
          observations.push(`<observation name="edit_file" path="${p}">Edited '${p}' successfully.</observation>`);
        }
      }
    } else if (tc.name === 'run_tests') {
      testRuns += 1;
      try {
        const out = runStrictNodeEsmEntry(filesMap, 'test/integration.test.mjs');
        observations.push(`<observation name="run_tests">PASS: integration suite succeeded (${JSON.stringify(out ?? 'ok')}).</observation>`);
      } catch (err) {
        const rawErr = String(err?.message || err).slice(0, 900);
        const decorated = formatLinkerFailureObservation(arm, rawErr, filesMap, 'test/integration.test.mjs');
        observations.push(`<observation name="run_tests" error="true">\nFAIL: ${decorated}\n</observation>`);
      }
    } else if (tc.name === 'finish') {
      finished = true;
      observations.push(`<observation name="finish">Task finished.</observation>`);
      break;
    } else {
      observations.push(`<observation name="${tc.name}" error="true">Unknown action '${tc.name}'.</observation>`);
    }
  }

  return { observations, finished, readCalls, testRuns, editFailures };
}
