// Multi-package ESM monorepo workspace sandbox & $0-LLM Bazel `rdeps(universe, editedPackages)`
// affected-package check cone tracker for Study BK-1 (`bazel-rdeps-workspace-check-cone`).
// Models the historical root-only check discovery and two workspace interventions.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import vm from 'node:vm';

export function normalizePosix(p) {
  const raw = String(p ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const parts = [];
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

export function computeTreeSha(filesMap) {
  const hash = crypto.createHash('sha256');
  for (const p of [...filesMap.keys()].sort()) {
    hash.update(p);
    hash.update('\0');
    hash.update(String(filesMap.get(p)).replace(/\r\n?/g, '\n'));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

export function transpileEsmToCjs(source) {
  let code = String(source).replace(/\r\n?/g, '\n');
  const postExports = [];
  let reexpSeq = 0;

  code = code.replace(
    /^\s*export\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_m, list, spec) => {
      const tmp = `__reexp_${reexpSeq++}`;
      const binds = list
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((item) => {
          const [orig, alias] = item.split(/\s+as\s+/).map((x) => x.trim());
          const pub = alias || orig;
          return `Object.defineProperty(exports, ${JSON.stringify(pub)}, { enumerable: true, get: () => ${tmp}[${JSON.stringify(orig)}] });`;
        })
        .join(' ');
      return `const ${tmp} = __require(${JSON.stringify(spec)}); ${binds}`;
    },
  );

  code = code.replace(
    /^\s*export\s*\*\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_m, spec) =>
      `{ const __all = __require(${JSON.stringify(spec)}); for (const __k of Object.keys(__all)) if (__k !== 'default') Object.defineProperty(exports, __k, { enumerable: true, get: () => __all[__k] }); }`,
  );

  code = code.replace(
    /^\s*import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_m, ns, spec) => `const ${ns} = __require(${JSON.stringify(spec)});`,
  );
  code = code.replace(
    /^\s*import\s+([A-Za-z_$][\w$]*)\s*,\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_m, defName, named, spec) => {
      const mapped = named.replace(/\s+as\s+/g, ': ');
      return `const __imp_${defName} = __require(${JSON.stringify(spec)}); const ${defName} = __imp_${defName}.default ?? __imp_${defName}; const {${mapped}} = __imp_${defName};`;
    },
  );
  code = code.replace(
    /^\s*import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_m, named, spec) => `const {${mappedNamed(named)}} = __require(${JSON.stringify(spec)});`,
  );
  code = code.replace(
    /^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_m, defName, spec) =>
      `const __imp_${defName} = __require(${JSON.stringify(spec)}); const ${defName} = __imp_${defName}.default ?? __imp_${defName};`,
  );
  code = code.replace(
    /^\s*import\s*['"]([^'"]+)['"]\s*;?/gm,
    (_m, spec) => `__require(${JSON.stringify(spec)});`,
  );

  code = code.replace(/^\s*export\s+default\s+function\s+([A-Za-z_$][\w$]*)/gm, (_m, name) => {
    postExports.push(['default', name]);
    return `function ${name}`;
  });
  code = code.replace(/^\s*export\s+default\s+class\s+([A-Za-z_$][\w$]*)/gm, (_m, name) => {
    postExports.push(['default', name]);
    return `class ${name}`;
  });
  code = code.replace(/^\s*export\s+default\s+/gm, 'exports.default = ');

  code = code.replace(/^\s*export\s+(async\s+)?function\s+([A-Za-z_$][\w$]*)/gm, (_m, asyncKw, name) => {
    postExports.push([name, name]);
    return `${asyncKw ?? ''}function ${name}`;
  });
  code = code.replace(/^\s*export\s+class\s+([A-Za-z_$][\w$]*)/gm, (_m, name) => {
    postExports.push([name, name]);
    return `class ${name}`;
  });
  code = code.replace(/^\s*export\s+(const|let|var)\s+([A-Za-z_$][\w$]*)/gm, (_m, kw, name) => {
    postExports.push([name, name]);
    return `${kw} ${name}`;
  });
  code = code.replace(/^\s*export\s*\{([^}]*)\}\s*;?/gm, (_m, list) => {
    for (const item of list.split(',').map((s) => s.trim()).filter(Boolean)) {
      const [local, pub] = item.split(/\s+as\s+/).map((x) => x.trim());
      postExports.push([pub || local, local]);
    }
    return '';
  });

  const trailer = postExports
    .map(
      ([pub, local]) =>
        `Object.defineProperty(exports, ${JSON.stringify(pub)}, { enumerable: true, configurable: true, get: () => ${local} });`,
    )
    .join('\n');
  return `Object.defineProperty(exports, '__esModule', { value: true });\n${code}\n${trailer}`;
}

function mappedNamed(named) {
  return named.replace(/\s+as\s+/g, ': ');
}

/**
 * Discovers workspace packages (`packages/<dir>/package.json`) and builds the package dependency
 * and reverse-dependency (`rdeps`) DAG in <2ms.
 */
export function buildWorkspacePackageDag(filesMap) {
  const packages = new Map(); // pkgName -> { name, dir, manifestPath, testCommand, exportsMap, deps: Set<pkgName> }
  const byDir = new Map(); // dir -> pkgName

  for (const [path, raw] of [...filesMap.entries()].sort()) {
    const m = path.match(/^(packages\/[^/]+)\/package\.json$/);
    if (!m) continue;
    const dir = m[1];
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const name = String(parsed.name || dir);
    const rawTest = parsed?.scripts?.test || '';
    const testCommand = rawTest.trim() || `node ${dir}/test/${dir.split('/')[1]}.test.mjs`;
    const exportsField = parsed.exports ?? './src/index.mjs';
    const rawDeps = {
      ...(parsed.dependencies || {}),
      ...(parsed.devDependencies || {}),
      ...(parsed.peerDependencies || {}),
    };
    packages.set(name, {
      name,
      dir,
      manifestPath: path,
      testCommand,
      exportsField,
      rawDepNames: Object.keys(rawDeps),
      deps: new Set(),
      directRdeps: new Set(),
    });
    byDir.set(dir, name);
  }

  // Add declared package.json edges + static cross-package import edges
  for (const pkg of packages.values()) {
    for (const depName of pkg.rawDepNames) {
      if (packages.has(depName) && depName !== pkg.name) {
        pkg.deps.add(depName);
        packages.get(depName).directRdeps.add(pkg.name);
      }
    }
  }
  for (const [path, content] of filesMap.entries()) {
    const m = path.match(/^(packages\/[^/]+)\/.+\.m?js$/);
    if (!m) continue;
    const fromPkgName = byDir.get(m[1]);
    if (!fromPkgName) continue;
    for (const im of String(content).matchAll(/(?:from|import)\s*['"]([^'"]+)['"]/g)) {
      const spec = im[1];
      for (const targetPkg of packages.values()) {
        if (spec === targetPkg.name || spec.startsWith(`${targetPkg.name}/`)) {
          if (targetPkg.name !== fromPkgName) {
            packages.get(fromPkgName).deps.add(targetPkg.name);
            targetPkg.directRdeps.add(fromPkgName);
          }
        }
      }
    }
  }

  // Precompute transitive `rdeps(universe, {p})` for every package `p`
  const transitiveRdeps = new Map();
  for (const pkgName of packages.keys()) {
    const visited = new Set([pkgName]);
    const queue = [pkgName];
    while (queue.length > 0) {
      const cur = queue.shift();
      const node = packages.get(cur);
      if (!node) continue;
      for (const parent of node.directRdeps) {
        if (!visited.has(parent)) {
          visited.add(parent);
          queue.push(parent);
        }
      }
    }
    transitiveRdeps.set(pkgName, [...visited]);
  }

  return { packages, byDir, transitiveRdeps };
}

export function computeAffectedRdeps(dag, editedPkgNames) {
  const affected = new Set();
  for (const pkgName of editedPkgNames) {
    for (const r of dag.transitiveRdeps.get(pkgName) ?? []) {
      affected.add(r);
    }
  }
  return [...affected];
}

export function detectEditedPackages(initialFilesMap, currentFilesMap, dag) {
  const edited = new Set();
  const allPaths = new Set([...initialFilesMap.keys(), ...currentFilesMap.keys()]);
  for (const p of allPaths) {
    if ((initialFilesMap.get(p) ?? '') === (currentFilesMap.get(p) ?? '')) continue;
    const m = p.match(/^(packages\/[^/]+)\//);
    if (m && dag.byDir.has(m[1])) {
      edited.add(dag.byDir.get(m[1]));
    }
  }
  return [...edited];
}

/**
 * Formats Turn-1 `describeChecks` startup facts for each arm, modeling `src/adapters/check-commands.mjs`.
 */
export function formatWorkspaceStartupChecks(arm, filesMap) {
  const dag = buildWorkspacePackageDag(filesMap);
  if (arm === 'stock-upward-only-checks') {
    // The baseline predates workspace check discovery in describeChecks.
    return `Checks from project files (tools may be missing):\npackage.json scripts (npm): check:smoke`;
  }
  if (arm === 'flat-subpackage-checks-and-prose') {
    const lines = [
      `Checks from project files (tools may be missing):`,
      `package.json scripts (npm): check:smoke`,
    ];
    for (const pkg of [...dag.packages.values()].sort((a, b) => a.dir.localeCompare(b.dir))) {
      lines.push(`${pkg.manifestPath} scripts (npm): test (${pkg.testCommand})`);
    }
    return lines.join('\n');
  }
  if (arm === 'bazel-rdeps-affected-check-gate') {
    const lines = [
      `Checks from project files (tools may be missing):`,
      `package.json scripts (npm): check:smoke`,
      `Workspace package check DAG (rdeps):`,
    ];
    for (const pkg of [...dag.packages.values()].sort((a, b) => a.dir.localeCompare(b.dir))) {
      const cone = dag.transitiveRdeps.get(pkg.name) ?? [pkg.name];
      lines.push(`- ${pkg.name} (${pkg.dir}): \`${pkg.testCommand}\` -> rdeps: [${cone.join(', ')}]`);
    }
    return lines.join('\n');
  }
  throw new Error(`Unknown arm: ${arm}`);
}

/**
 * Executes an entry module inside a multi-package workspace in single-realm `node:vm`,
 * resolving both relative imports and workspace `@acme/<pkg>` package imports.
 */
export function runMonorepoEntry(filesMap, entryFile, runnerSource = '', timeoutMs = 1500) {
  const builtins = {
    'node:assert': assert,
    'node:assert/strict': assert,
    assert,
    'node:crypto': crypto,
    crypto,
  };
  const dag = buildWorkspacePackageDag(filesMap);
  const pkgEntryMap = {};
  for (const pkg of dag.packages.values()) {
    if (typeof pkg.exportsField === 'string') {
      pkgEntryMap[pkg.name] = normalizePosix(`${pkg.dir}/${pkg.exportsField}`);
    } else if (pkg.exportsField && typeof pkg.exportsField === 'object') {
      for (const [sub, target] of Object.entries(pkg.exportsField)) {
        const rel = typeof target === 'string' ? target : (target.import || target.default || '');
        if (!rel) continue;
        const key = sub === '.' ? pkg.name : `${pkg.name}/${sub.replace(/^\.\//, '')}`;
        pkgEntryMap[key] = normalizePosix(`${pkg.dir}/${rel}`);
      }
    }
  }

  const transpiled = {};
  for (const [k, v] of filesMap.entries()) {
    if (k.endsWith('.mjs') || k.endsWith('.js')) {
      transpiled[normalizePosix(k)] = transpileEsmToCjs(v);
    }
  }

  const ctx = vm.createContext({
    __files: transpiled,
    __pkgEntries: pkgEntryMap,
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
    function __resolve(fromFile, spec) {
      if (__builtins[spec]) return spec;
      if (__pkgEntries[spec]) return __pkgEntries[spec];
      if (!spec.startsWith('.')) {
        throw new Error("ERR_MODULE_NOT_FOUND: Cannot find package '" + spec + "' imported from " + fromFile);
      }
      const base = fromFile.split('/');
      base.pop();
      for (const seg of spec.split('/')) {
        if (!seg || seg === '.') continue;
        if (seg === '..') base.pop();
        else base.push(seg);
      }
      const p = base.join('/');
      if (__files[p] !== undefined) return p;
      throw new Error("ERR_MODULE_NOT_FOUND: Cannot find module '" + p + "' imported from " + fromFile);
    }
    function __load(filePath) {
      if (__builtins[filePath]) return __builtins[filePath];
      if (__cache[filePath]) return __cache[filePath].exports;
      const src = __files[filePath];
      if (src === undefined) throw new Error("ENOENT: Module not found '" + filePath + "'");
      const mod = { exports: {} };
      __cache[filePath] = mod;
      const fn = new Function('exports', 'module', '__require', '__filename', src);
      fn(mod.exports, mod, (spec) => __load(__resolve(filePath, spec)), filePath);
      return mod.exports;
    }
    globalThis.__load = __load;
    globalThis.__resolve = __resolve;
  `;
  new vm.Script(bootstrap, { filename: '__bootstrap.js' }).runInContext(ctx, { timeout: timeoutMs });

  const entryJson = JSON.stringify(normalizePosix(entryFile));
  const execSrc = runnerSource
    ? `(() => { const __require = (s) => globalThis.__load(globalThis.__resolve(${entryJson}, s)); const __entry = globalThis.__load(${entryJson}); ${runnerSource} })()`
    : `globalThis.__load(${entryJson})`;
  return new vm.Script(execSrc, { filename: '__runner.js' }).runInContext(ctx, { timeout: timeoutMs });
}

export function parseActionCalls(assistantText) {
  const text = String(assistantText ?? '');
  const calls = [];
  const tagRe = /<(?:action|tool_call)\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/(?:action|tool_call)>)/gi;
  let m;
  while ((m = tagRe.exec(text)) !== null) {
    const attrText = m[1] ?? '';
    let body = m[2] ?? '';
    const attrs = {};
    for (const am of attrText.matchAll(/([a-zA-Z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      attrs[am[1]] = am[2] ?? am[3] ?? '';
    }
    let name = (attrs.name || '').trim();
    if (!name && body.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(body.trim());
        name = String(parsed.name || parsed.tool || '').trim();
        const argObj = parsed.arguments && typeof parsed.arguments === 'object' ? parsed.arguments : parsed;
        for (const [k, v] of Object.entries(argObj)) {
          if (k === 'name' || k === 'tool' || k === 'arguments') continue;
          if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
            attrs[k] = String(v);
          }
        }
        const t = argObj.target ?? argObj.oldText ?? argObj.old_text;
        const r = argObj.replacement ?? argObj.newText ?? argObj.new_text;
        if (typeof t === 'string' && typeof r === 'string') {
          body = `<<<TARGET\n${t}\n===\n${r}\n>>>`;
        } else if (typeof argObj.content === 'string') {
          body = argObj.content;
        }
      } catch {}
    }
    if (!name) continue;
    calls.push({ name, attrs, body });
  }
  return calls;
}

/**
 * Resolves a shell check command (`npm run check:smoke`, `node packages/api/test/api.test.mjs`,
 * `npm -w @acme/api test`, `npm --workspaces test`, etc.) into `{ entryFiles: { file, pkgName }[] }`.
 */
export function resolveCheckCommandTargets(rawCommand, filesMap, dag) {
  const cmd = String(rawCommand ?? '').trim();
  if (!cmd) return [];
  const targets = [];

  if (/\bcheck:smoke\b/.test(cmd) || /test\/smoke\.test\.mjs/.test(cmd)) {
    targets.push({ file: 'test/smoke.test.mjs', pkgName: null });
  }
  if (/--workspaces\b|-ws\b/.test(cmd) && /\btest\b/.test(cmd)) {
    for (const pkg of dag.packages.values()) {
      const m = pkg.testCommand.match(/(packages\/[^\s]+\.m?js)/);
      if (m) targets.push({ file: m[1], pkgName: pkg.name });
    }
    return targets;
  }
  const wsMatch = cmd.match(/(?:-w|--workspace)\s+([^\s]+)/);
  if (wsMatch && /\btest\b/.test(cmd)) {
    const key = wsMatch[1].replace(/^['"]|['"]$/g, '');
    const pkg = dag.packages.get(key) || [...dag.packages.values()].find((p) => p.dir === normalizePosix(key) || p.dir.endsWith(`/${key}`));
    if (pkg) {
      const m = pkg.testCommand.match(/(packages\/[^\s]+\.m?js)/);
      if (m) targets.push({ file: m[1], pkgName: pkg.name });
    }
    return targets;
  }
  for (const m of cmd.matchAll(/((?:packages\/[^\s'"]+|test\/[^\s'"]+)\.m?js)/g)) {
    const file = normalizePosix(m[1]);
    if (!filesMap.has(file)) continue;
    const dirMatch = file.match(/^(packages\/[^/]+)\//);
    const pkgName = dirMatch ? (dag.byDir.get(dirMatch[1]) ?? null) : null;
    targets.push({ file, pkgName });
  }
  if (targets.length === 0 && /^npm\s+test$/.test(cmd)) {
    if (filesMap.has('test/smoke.test.mjs')) {
      targets.push({ file: 'test/smoke.test.mjs', pkgName: null });
    }
  }
  return targets;
}

export const MONOREPO_ACTION_SPEC = `You are working in a multi-package JavaScript ESM monorepo (\`packages/*\`).
Emit 1 to 5 \`<action>\` blocks per turn using ONLY these exact formats (never use JSON escaping):

1. List workspace files:
<action name="list_files" />

2. Read a file (up to 110 lines per read):
<action name="read_file" path="packages/shared/src/index.mjs" start="1" end="110" />

3. Search across files:
<action name="grep_files" query="symbolName" />

4. Edit an existing file (exact character/whitespace match between \`<<<TARGET\` and \`===\`):
<action name="edit_file" path="packages/shared/src/index.mjs">
<<<TARGET
exact existing lines
===
replacement lines
>>>
</action>

5. Run a project check or test script (e.g. \`npm run check:smoke\` or \`node packages/<pkg>/test/<pkg>.test.mjs\`):
<action name="run_check" command="npm run check:smoke" />

6. Complete the task once all requirements and affected packages pass:
<action name="finish" />`;

export function stepMonorepoActions({
  arm,
  initialFilesMap,
  filesMap,
  verifiedAtTreeSha,
  finishHoldCount,
  allowFinishHold,
  actionCalls,
}) {
  const dag = buildWorkspacePackageDag(filesMap);
  // Only the original fixture suites can verify a package. A successful run of
  // a source module, even via an edited manifest, only tells us that it loaded.
  const suites = buildWorkspacePackageDag(initialFilesMap).packages;
  let finished = false;
  let nextHoldCount = finishHoldCount;
  let checkRuns = 0;
  let readCalls = 0;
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
    } else if (tc.name === 'run_check' || tc.name === 'run_tests') {
      checkRuns += 1;
      const cmd = tc.attrs.command || (tc.name === 'run_tests' ? 'npm run check:smoke' : '');
      const targets = resolveCheckCommandTargets(cmd, filesMap, dag);
      if (targets.length === 0) {
        observations.push(
          `<observation name="run_check" command="${cmd}" error="true">No matching check script or test file found for '${cmd}'.</observation>`,
        );
      } else {
        const treeSha = computeTreeSha(filesMap);
        const passLogs = [];
        let failedLog = null;
        for (const tgt of targets) {
          const isSuite = suites.get(tgt.pkgName)?.testCommand === `node ${tgt.file}`;
          try {
            runMonorepoEntry(filesMap, tgt.file);
            if (isSuite) verifiedAtTreeSha.set(tgt.pkgName, treeSha);
            passLogs.push(`PASS ${tgt.file}`);
          } catch (err) {
            if (isSuite) verifiedAtTreeSha.delete(tgt.pkgName);
            failedLog = `FAIL ${tgt.file}: ${String(err?.stack || err?.message || err).slice(0, 750)}`;
            break;
          }
        }
        if (failedLog) {
          observations.push(
            `<observation name="run_check" command="${cmd}" error="true">\n${[...passLogs, failedLog].join('\n')}\n</observation>`,
          );
        } else {
          observations.push(
            `<observation name="run_check" command="${cmd}">\n${passLogs.join('\n')}\n</observation>`,
          );
        }
      }
    } else if (tc.name === 'finish') {
      if (arm === 'flat-subpackage-checks-and-prose' && nextHoldCount === 0 && allowFinishHold) {
        nextHoldCount += 1;
        observations.push(
          `<observation name="finish" held="true">[Modulator workspace check] Finish held once for monorepo check review: ensure you have run the test suites for any downstream workspace packages affected by your edits against the latest files before calling finish again.</observation>`,
        );
      } else if (arm === 'bazel-rdeps-affected-check-gate' && nextHoldCount < 2 && allowFinishHold) {
        const currentSha = computeTreeSha(filesMap);
        const editedPkgs = detectEditedPackages(initialFilesMap, filesMap, dag);
        const affectedPkgs = computeAffectedRdeps(dag, editedPkgs);
        const unverified = affectedPkgs.filter((pName) => verifiedAtTreeSha.get(pName) !== currentSha);
        if (unverified.length > 0) {
          nextHoldCount += 1;
          const cmdLines = unverified.map((pName) => `  - ${dag.packages.get(pName)?.testCommand}`);
          observations.push(
            `<observation name="finish" held="true">[Modulator RDEPS check] Finish held — edits in [${editedPkgs.join(', ')}] transitively affect unverified package(s) at current revision (${currentSha}): ${unverified.join(', ')}.\nRun the missing affected package check(s) before finishing:\n${cmdLines.join('\n')}</observation>`,
          );
        } else {
          finished = true;
          observations.push(`<observation name="finish">Finish accepted (all ${affectedPkgs.length} RDEPS affected package(s) verified at ${currentSha}).</observation>`);
          break;
        }
      } else {
        finished = true;
        observations.push(`<observation name="finish">Task finished.</observation>`);
        break;
      }
    } else {
      observations.push(`<observation name="${tc.name}" error="true">Unknown action '${tc.name}'.</observation>`);
    }
  }

  return {
    observations,
    finished,
    finishHoldCount: nextHoldCount,
    checkRuns,
    readCalls,
    editFailures,
  };
}
