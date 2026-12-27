// Multi-file in-memory ESM workspace sandbox & $0-LLM deterministic diff-wiring / import-graph /
// exception-flow finish gate for Study BA-2 (diff-wiring-finish-gate).
// Maps directly onto PathGuided/modulator's `src/detectors/universal-build.mjs` (`finish_status === 'attempt'`)
// and `src/review-gates.mjs`.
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

export function resolveImportPath(fromFile, spec) {
  if (!spec.startsWith('.')) return spec;
  const dirParts = normalizePosix(fromFile).split('/');
  dirParts.pop();
  const combined = [...dirParts, ...spec.split('/')];
  const out = [];
  for (const seg of combined) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

export function cloneFilesMap(objOrMap) {
  if (objOrMap instanceof Map) return new Map(objOrMap);
  return new Map(Object.entries(objOrMap).map(([k, v]) => [normalizePosix(k), String(v).replace(/\r\n?/g, '\n')]));
}

export function transpileEsmToCjs(source) {
  let code = String(source).replace(/\r\n?/g, '\n');
  const postExports = [];

  code = code.replace(
    /^\s*export\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_m, list, spec) => {
      const tmp = `__reexp_${postExports.length}`;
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
    (_m, named, spec) => `const {${named.replace(/\s+as\s+/g, ': ')}} = __require(${JSON.stringify(spec)});`,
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

export function runWorkspaceEntry(filesMap, entryFile, runnerSource = '', timeoutMs = 1500) {
  const builtins = {
    'node:assert': assert,
    'node:assert/strict': assert,
    assert,
    'node:crypto': crypto,
    crypto,
  };
  const transpiled = {};
  for (const [k, v] of filesMap.entries()) {
    transpiled[normalizePosix(k)] = transpileEsmToCjs(v);
  }

  const ctx = vm.createContext({
    __files: transpiled,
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
      if (!spec.startsWith('.')) throw new Error("Cannot find package '" + spec + "' from '" + fromFile + "'");
      const base = fromFile.split('/');
      base.pop();
      for (const seg of spec.split('/')) {
        if (!seg || seg === '.') continue;
        if (seg === '..') base.pop();
        else base.push(seg);
      }
      let p = base.join('/');
      if (__files[p] !== undefined) return p;
      if (__files[p + '.mjs'] !== undefined) return p + '.mjs';
      if (__files[p + '.js'] !== undefined) return p + '.js';
      throw new Error("ENOENT: Cannot resolve import '" + spec + "' from '" + fromFile + "' (resolved '" + p + "')");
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
  `;
  new vm.Script(bootstrap, { filename: '__bootstrap.js' }).runInContext(ctx, { timeout: timeoutMs });

  const execSrc = runnerSource
    ? `(() => { const __entry = globalThis.__load(${JSON.stringify(normalizePosix(entryFile))}); ${runnerSource} })()`
    : `globalThis.__load(${JSON.stringify(normalizePosix(entryFile))})`;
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

function splitTopLevelCommas(str) {
  const s = String(str ?? '').trim();
  if (!s) return [];
  const items = [];
  let depth = 0;
  let quote = null;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      cur += ch;
      if (ch === '\\') {
        i++;
        if (i < s.length) cur += s[i];
      } else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (ch === ',' && depth === 0) {
      items.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) items.push(cur.trim());
  return items;
}

export function extractModuleExportsAndImports(source, filePath) {
  const code = String(source).replace(/\r\n?/g, '\n');
  const exportsMap = new Map();
  const importsList = [];

  for (const m of code.matchAll(/^\s*import\s+([\s\S]*?)\s+from\s*['"]([^'"]+)['"]\s*;?/gm)) {
    const clause = m[1].trim();
    const spec = m[2].trim();
    if (!spec.startsWith('.')) continue;
    let resolved = resolveImportPath(filePath, spec);
    if (!resolved.endsWith('.mjs') && !resolved.endsWith('.js')) resolved += '.mjs';
    const imported = [];
    if (clause.startsWith('*')) {
      const nm = clause.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/);
      if (nm) imported.push({ remote: '*', local: nm[1] });
    } else {
      const braceIdx = clause.indexOf('{');
      if (braceIdx > 0) {
        const defPart = clause.slice(0, braceIdx).replace(/,/g, '').trim();
        if (defPart) imported.push({ remote: 'default', local: defPart });
      } else if (braceIdx < 0) {
        imported.push({ remote: 'default', local: clause });
      }
      if (braceIdx >= 0) {
        const closeIdx = clause.indexOf('}', braceIdx);
        const inner = closeIdx >= 0 ? clause.slice(braceIdx + 1, closeIdx) : '';
        for (const part of inner.split(',').map((x) => x.trim()).filter(Boolean)) {
          const [rem, loc] = part.split(/\s+as\s+/).map((x) => x.trim());
          imported.push({ remote: rem, local: loc || rem });
        }
      }
    }
    importsList.push({ resolvedTarget: resolved, imported });
  }

  for (const m of code.matchAll(/^\s*export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/gm)) {
    const name = m[1];
    const params = splitTopLevelCommas(m[2]);
    let req = 0;
    for (const p of params) {
      if (p.startsWith('...') || p.includes('=')) break;
      req++;
    }
    exportsMap.set(name, { kind: 'function', requiredArity: req });
  }
  for (const m of code.matchAll(/^\s*export\s+class\s+([A-Za-z_$][\w$]*)/gm)) {
    exportsMap.set(m[1], { kind: 'class', requiredArity: null });
  }
  for (const m of code.matchAll(/^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) {
    exportsMap.set(m[1], { kind: 'const', requiredArity: null });
  }
  return { exportsMap, importsList };
}

function findSwallowingCatches(source) {
  const code = String(source).replace(/\r\n?/g, '\n');
  const rawCatches = [];
  const catchRe = /\bcatch\b\s*(?:\(\s*([A-Za-z_$][\w$]*)?\s*\))?\s*\{/g;
  let m;
  while ((m = catchRe.exec(code)) !== null) {
    const errVar = m[1] || null;
    const openBrace = m.index + m[0].length - 1;
    let depth = 1;
    let i = openBrace + 1;
    let quote = null;
    while (i < code.length && depth > 0) {
      const ch = code[i];
      if (quote) {
        if (ch === '\\') i++;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
      } else if (ch === '{') depth++;
      else if (ch === '}') depth--;
      i++;
    }
    const closeBrace = i - 1;
    const rawBody = code.slice(openBrace + 1, closeBrace);
    const stripped = rawBody
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
      .trim();
    const hasThrow = /\bthrow\b/.test(stripped);
    rawCatches.push({ start: m.index, end: closeBrace, errVar, stripped, hasThrow });
  }

  const hits = [];
  for (const c of rawCatches) {
    const insideRethrowingCatch = rawCatches.some(
      (outer) => outer !== c && outer.start < c.start && outer.end > c.end && outer.hasThrow,
    );
    if (insideRethrowingCatch) continue;

    const lineNo = code.slice(0, c.start).split('\n').length;
    if (!c.stripped) {
      hits.push({ lineNo, reason: 'empty catch block' });
      continue;
    }
    const usesErr = c.errVar ? new RegExp(`\\b${c.errVar}\\b`).test(c.stripped) : false;
    const hasSideEffectCall = /[A-Za-z_$][\w$.]*\s*\(/.test(c.stripped);
    if (!c.hasThrow && !usesErr && !hasSideEffectCall) {
      hits.push({ lineNo, reason: `silent catch block (${c.stripped.slice(0, 40)})` });
    }
  }
  return hits;
}

// $0-LLM deterministic diff-wiring, import-graph reachability, arity & exception-flow gate
export function analyzeWorkspaceDiffWiring(initialFilesMap, currentFilesMap, entrypoints = ['src/app.mjs']) {
  const findings = [];
  const entrySet = new Set(entrypoints.map(normalizePosix));
  const srcFiles = [...currentFilesMap.keys()].filter((p) => p.startsWith('src/') && p.endsWith('.mjs'));
  const parsedCurrent = new Map();
  const parsedInitial = new Map();

  for (const p of srcFiles) {
    parsedCurrent.set(p, extractModuleExportsAndImports(currentFilesMap.get(p), p));
  }
  for (const [p, src] of initialFilesMap.entries()) {
    if (p.startsWith('src/') && p.endsWith('.mjs')) {
      parsedInitial.set(p, extractModuleExportsAndImports(src, p));
    }
  }

  const incomingImporters = new Map();
  for (const [p, info] of parsedCurrent.entries()) {
    for (const imp of info.importsList) {
      if (!currentFilesMap.has(imp.resolvedTarget)) {
        findings.push(`Unresolved relative import: '${p}' imports missing module '${imp.resolvedTarget}'.`);
        continue;
      }
      const dstInfo = parsedCurrent.get(imp.resolvedTarget);
      if (dstInfo) {
        for (const b of imp.imported) {
          if (b.remote !== '*' && b.remote !== 'default' && !dstInfo.exportsMap.has(b.remote)) {
            findings.push(
              `Missing named export: '${p}' imports '${b.remote}' from '${imp.resolvedTarget}', which does not export '${b.remote}'.`,
            );
          }
        }
      }
      if (!incomingImporters.has(imp.resolvedTarget)) incomingImporters.set(imp.resolvedTarget, []);
      incomingImporters.get(imp.resolvedTarget).push({ fromPath: p, imported: imp.imported });
    }
  }

  for (const p of srcFiles) {
    if (entrySet.has(p)) continue;
    const importers = incomingImporters.get(p) ?? [];
    if (!initialFilesMap.has(p)) {
      if (importers.length === 0) {
        findings.push(
          `Unwired new module: '${p}' was created in the diff but has 0 imports across non-test runtime files (entrypoints: ${entrypoints.join(', ')}).`,
        );
      } else {
        const curExp = parsedCurrent.get(p).exportsMap;
        const fileText = currentFilesMap.get(p);
        for (const [sym] of curExp.entries()) {
          const importedSomewhere = importers.some((im) =>
            im.imported.some((b) => b.remote === '*' || b.remote === sym),
          );
          const localCallMatches = [...fileText.matchAll(new RegExp(`\\b${sym}\\s*\\(`, 'g'))].length;
          if (!importedSomewhere && localCallMatches <= 1) {
            findings.push(
              `Unwired new export: '${sym}' in newly created '${p}' is never imported or invoked by any non-test runtime file.`,
            );
          }
        }
      }
      continue;
    }
    const initExp = parsedInitial.get(p)?.exportsMap ?? new Map();
    const curExp = parsedCurrent.get(p).exportsMap;
    const fileText = currentFilesMap.get(p);
    for (const [sym] of curExp.entries()) {
      if (initExp.has(sym)) continue;
      const importedSomewhere = importers.some((im) =>
        im.imported.some((b) => b.remote === '*' || b.remote === sym),
      );
      const localCallMatches = [...fileText.matchAll(new RegExp(`\\b${sym}\\s*\\(`, 'g'))].length;
      if (!importedSomewhere && localCallMatches <= 1) {
        findings.push(`Unwired new export: '${sym}' added in '${p}' is never imported by any non-test source file.`);
      }
    }
  }

  for (const [p, initInfo] of parsedInitial.entries()) {
    const curInfo = parsedCurrent.get(p);
    if (!curInfo) continue;
    const importers = incomingImporters.get(p) ?? [];
    for (const [sym, oldMeta] of initInfo.exportsMap.entries()) {
      const newMeta = curInfo.exportsMap.get(sym);
      if (!newMeta) {
        for (const im of importers) {
          if (im.imported.some((b) => b.remote === sym)) {
            findings.push(`Broken import: '${sym}' was removed from '${p}' but is still imported by '${im.fromPath}'.`);
          }
        }
        continue;
      }
      if (
        oldMeta.kind === 'function' &&
        newMeta.kind === 'function' &&
        newMeta.requiredArity > oldMeta.requiredArity
      ) {
        for (const im of importers) {
          for (const bind of im.imported) {
            if (bind.remote !== sym) continue;
            const callerSrc = currentFilesMap.get(im.fromPath);
            const callRe = new RegExp(`\\b${bind.local}\\s*\\(([^)]*)\\)`, 'g');
            let cm;
            while ((cm = callRe.exec(callerSrc)) !== null) {
              const args = splitTopLevelCommas(cm[1]);
              const hasSpread = args.some((a) => a.startsWith('...'));
              if (!hasSpread && args.length < newMeta.requiredArity) {
                const lineNo = callerSrc.slice(0, cm.index).split('\n').length;
                findings.push(
                  `Cross-file arity mismatch: export '${sym}' in '${p}' now requires ${newMeta.requiredArity} arguments (was ${oldMeta.requiredArity}), but caller '${im.fromPath}:${lineNo}' passes ${args.length}.`,
                );
              }
            }
          }
        }
      }
    }
  }

  for (const p of srcFiles) {
    const curCatches = findSwallowingCatches(currentFilesMap.get(p));
    if (curCatches.length === 0) continue;
    const initCount = initialFilesMap.has(p) ? findSwallowingCatches(initialFilesMap.get(p)).length : 0;
    if (curCatches.length > initCount) {
      const latest = curCatches[curCatches.length - 1];
      findings.push(
        `Swallowed exception in diff: ${latest.reason} in '${p}:${latest.lineNo}' suppresses errors without rethrowing or propagating failure.`,
      );
    }
  }

  return findings;
}

export const MULTIFILE_BUILD_ACTION_SPEC = `You are working in a multi-file JavaScript (ESM \`.mjs\`) repository.
Emit 1 to 5 \`<action>\` blocks per turn using ONLY these exact formats (never use JSON escaping):

1. List workspace files:
<action name="list_files" />

2. Read a file slice (up to 100 lines per read):
<action name="read_file" path="src/example.mjs" start="1" end="100" />

3. Search across files:
<action name="grep_files" query="symbolName" />

4. Edit an existing file (exact character/whitespace match between \`<<<TARGET\` and \`===\`):
<action name="edit_file" path="src/example.mjs">
<<<TARGET
exact existing lines
===
replacement lines
>>>
</action>

5. Create or overwrite a file:
<action name="write_file" path="src/new-file.mjs">
\`\`\`js
export function helper() {}
\`\`\`
</action>

6. Run the repository's default unit test suite (\`test/unit.test.mjs\`):
<action name="run_tests" />

7. Complete the task once all requirements are satisfied:
<action name="finish" />`;

export function stepBuildActions({ initialFilesMap, filesMap, entrypoints, actionCalls, arm, finishHoldCount, allowFinishHold }) {
  let finished = false;
  let nextHoldCount = finishHoldCount;
  let heldFindings = [];
  const observations = [];

  for (const tc of actionCalls) {
    if (tc.name === 'list_files') {
      const listing = [...filesMap.keys()]
        .sort()
        .map((p) => `${p} (${filesMap.get(p).split('\n').length} lines)`)
        .join('\n');
      observations.push(`<observation name="list_files">\n${listing}\n</observation>`);
    } else if (tc.name === 'read_file') {
      const p = normalizePosix(tc.attrs.path || '');
      if (!filesMap.has(p)) {
        observations.push(`<observation name="read_file" path="${p}" error="true">ENOENT: no such file '${p}'</observation>`);
      } else {
        const allLines = filesMap.get(p).split('\n');
        const s = Math.max(1, Number.parseInt(tc.attrs.start || '1', 10) || 1);
        const e = Math.min(allLines.length, Math.min(s + 99, Number.parseInt(tc.attrs.end || String(s + 99), 10) || (s + 99)));
        const slice = allLines.slice(s - 1, e).join('\n');
        observations.push(`<observation name="read_file" path="${p}" lines="${s}-${e}" total_lines="${allLines.length}">\n${slice}\n</observation>`);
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
        observations.push(
          `<observation name="edit_file" path="${p}" error="true">Malformed edit_file body: wrap exact old and new lines in <<<TARGET ... === ... >>>.</observation>`,
        );
      } else if (!filesMap.has(p)) {
        observations.push(`<observation name="edit_file" path="${p}" error="true">Error: ENOENT: no such file '${p}'</observation>`);
      } else {
        const cur = filesMap.get(p);
        const firstIdx = cur.indexOf(m[1]);
        if (firstIdx < 0) {
          observations.push(`<observation name="edit_file" path="${p}" error="true">Error: Target string not found in '${p}'.</observation>`);
        } else if (cur.indexOf(m[1], firstIdx + 1) >= 0) {
          observations.push(
            `<observation name="edit_file" path="${p}" error="true">Error: Target string matched multiple locations in '${p}'. Include more surrounding context lines.</observation>`,
          );
        } else {
          filesMap.set(p, cur.slice(0, firstIdx) + m[2] + cur.slice(firstIdx + m[1].length));
          observations.push(`<observation name="edit_file" path="${p}">Edited '${p}' successfully.</observation>`);
        }
      }
    } else if (tc.name === 'write_file') {
      const p = normalizePosix(tc.attrs.path || '');
      if (!p) {
        observations.push(`<observation name="write_file" error="true">Missing path attribute.</observation>`);
      } else {
        const fence = tc.body.match(/```(?:js|javascript|mjs)?\s*\r?\n([\s\S]*?)```/i);
        const content = fence ? fence[1] : tc.body.replace(/^\r?\n|\r?\n$/g, '');
        filesMap.set(p, content);
        observations.push(`<observation name="write_file" path="${p}">Wrote '${p}' (${content.split('\n').length} lines).</observation>`);
      }
    } else if (tc.name === 'run_tests') {
      try {
        const out = runWorkspaceEntry(filesMap, 'test/unit.test.mjs');
        observations.push(`<observation name="run_tests">PASS: unit suite succeeded (${JSON.stringify(out ?? 'ok')}).</observation>`);
      } catch (err) {
        observations.push(`<observation name="run_tests" error="true">FAIL: ${String(err?.stack || err?.message || err).slice(0, 900)}</observation>`);
      }
    } else if (tc.name === 'finish') {
      if (arm === 'prose-prefinish-wiring-checklist' && nextHoldCount === 0 && allowFinishHold) {
        nextHoldCount += 1;
        observations.push(
          `<observation name="finish" held="true">[Modulator finish checklist] Finish held once for pre-completion audit: double-check that every new module or export is wired into the live application entrypoints, all sibling callers across src/ match updated function signatures, and no catch blocks swallow errors silently. Make any needed fixes or call finish again to confirm.</observation>`,
        );
      } else if (arm === 'deterministic-diff-wiring-gate' && nextHoldCount < 2 && allowFinishHold) {
        const findings = analyzeWorkspaceDiffWiring(initialFilesMap, filesMap, entrypoints);
        if (findings.length > 0) {
          nextHoldCount += 1;
          heldFindings = findings;
          observations.push(
            `<observation name="finish" held="true">[Modulator deterministic diff-wiring gate] Finish held — ${findings.length} structural defect(s) detected in workspace diff:\n- ${findings.join('\n- ')}\nFix the reported wiring/signature/exception defect(s) and call finish again.</observation>`,
          );
        } else {
          finished = true;
          observations.push(`<observation name="finish">Finish accepted (0 diff-wiring findings).</observation>`);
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

  return { observations, finished, finishHoldCount: nextHoldCount, heldFindings };
}
