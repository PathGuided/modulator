// Multi-file in-memory ESM workspace sandbox & $0-LLM Ukkonen/Broder shingle-window
// edit-mismatch recovery transform for Study BA-1 (fuzzy-anchor-edit-recovery).
// Maps directly onto PathGuided/modulator's `src/edit-ergonomics.mjs` (`createEditMismatchHelper`)
// and `src/detectors/universal-build.mjs` (`edit_did_not_match`, `path_not_found`).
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

export function extractShingles(str) {
  const norm = String(str ?? '').replace(/\s+/g, ' ').trim();
  const set = new Set();
  for (const tok of norm.matchAll(/[A-Za-z_$][\w$]{1,}|[0-9]+|[=!<>]=?=?|&&|\|\|/g)) {
    set.add('t:' + tok[0]);
  }
  for (let i = 0; i + 4 <= norm.length; i += 2) {
    set.add('q:' + norm.slice(i, i + 4));
  }
  return set;
}

export function findShingleAnchorWindow(filesMap, requestedPath, targetText) {
  const targetShingles = extractShingles(targetText);
  if (targetShingles.size === 0) return null;
  const targetLineCount = Math.max(1, String(targetText ?? '').replace(/\r\n?/g, '\n').trim().split('\n').length);
  const winSize = Math.max(16, Math.min(28, targetLineCount + 10));

  const reqNorm = normalizePosix(requestedPath);
  const reqBase = reqNorm.split('/').pop()?.replace(/\.m?js$/, '') ?? '';

  const scoreFile = (filePath, content) => {
    const lines = String(content).replace(/\r\n?/g, '\n').split('\n');
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    const effWin = Math.min(winSize, lines.length);
    let bestScore = -1;
    let bestStart = 0;
    for (let s = 0; s + effWin <= lines.length; s++) {
      const sliceText = lines.slice(s, s + effWin).join('\n');
      const winShingles = extractShingles(sliceText);
      let hit = 0;
      for (const sh of targetShingles) {
        if (winShingles.has(sh)) hit++;
      }
      const containment = hit / targetShingles.size;
      const jaccard = hit / (targetShingles.size + winShingles.size - hit || 1);
      let score = 0.72 * containment + 0.28 * jaccard;
      if (filePath === reqNorm) score += 0.08;
      else if (reqBase && filePath.includes(reqBase)) score += 0.04;
      if (score > bestScore) {
        bestScore = score;
        bestStart = s;
      }
    }
    return {
      path: filePath,
      score: bestScore,
      startLine: bestStart + 1,
      endLine: bestStart + effWin,
      excerpt: lines.slice(bestStart, bestStart + effWin).join('\n'),
    };
  };

  let best = null;
  if (filesMap.has(reqNorm)) {
    best = scoreFile(reqNorm, filesMap.get(reqNorm));
  }
  if (!best || best.score < 0.35) {
    for (const [p, c] of filesMap.entries()) {
      if (p.startsWith('test/')) continue;
      const cand = scoreFile(p, c);
      if (!best || cand.score > best.score) best = cand;
    }
  }
  return best;
}

export function formatEditMismatchFeedback(arm, filesMap, requestedPath, targetText, isMissingPath) {
  const p = normalizePosix(requestedPath);
  const baseErr = isMissingPath
    ? `Error: ENOENT: no such file '${p}'`
    : `Error: Target string not found in '${p}'.`;

  if (arm === 'bare-mismatch-error') {
    return baseErr;
  }
  if (arm === 'prose-reread-recovery-reminder') {
    const hint = isMissingPath
      ? `[Modulator] File path did not match. List or read the workspace directory before retrying edit_file rather than guessing paths.`
      : `[Modulator] Edit target did not match. Read the target lines around the symbol before retrying edit_file rather than guessing whitespace or overwriting the entire file.`;
    return `${baseErr}\n${hint}`;
  }
  if (arm === 'shingle-anchor-excerpt-recovery') {
    const win = findShingleAnchorWindow(filesMap, p, targetText);
    if (!win) return baseErr;
    const header = isMissingPath
      ? `[Modulator fuzzy-anchor recovery] Closest workspace match is '${win.path}' (lines ${win.startLine}-${win.endLine}, verbatim):`
      : `[Modulator fuzzy-anchor recovery] Exact current text in '${win.path}'${win.path !== p ? ` (matched in sibling '${win.path}')` : ''} lines ${win.startLine}-${win.endLine} (copy verbatim into <<<TARGET):`;
    return `${baseErr}\n${header}\n\`\`\`js\n${win.excerpt}\n\`\`\``;
  }
  throw new Error(`Unknown arm: ${arm}`);
}

export const MULTIFILE_ACTION_SPEC = `You are working in a multi-file JavaScript (ESM \`.mjs\`) repository.
Emit 1 to 3 \`<action>\` blocks per turn using ONLY these exact formats (never use JSON escaping):

1. List workspace files:
<action name="list_files" />

2. Read a file slice (up to 80 lines per read):
<action name="read_file" path="src/example.mjs" start="1" end="80" />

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

export function stepWorkspaceActions(filesMap, actionCalls, arm) {
  let finished = false;
  let editFailures = 0;
  let editSuccesses = 0;
  let readCalls = 0;
  const observations = [];

  for (const tc of actionCalls) {
    if (tc.name === 'list_files') {
      const listing = [...filesMap.keys()]
        .sort()
        .map((p) => `${p} (${filesMap.get(p).split('\n').length} lines)`)
        .join('\n');
      observations.push(`<observation name="list_files">\n${listing}\n</observation>`);
    } else if (tc.name === 'read_file') {
      readCalls++;
      const p = normalizePosix(tc.attrs.path || '');
      if (!filesMap.has(p)) {
        observations.push(`<observation name="read_file" path="${p}" error="true">ENOENT: no such file '${p}'</observation>`);
      } else {
        const allLines = filesMap.get(p).split('\n');
        const s = Math.max(1, Number.parseInt(tc.attrs.start || '1', 10) || 1);
        const e = Math.min(allLines.length, Math.min(s + 79, Number.parseInt(tc.attrs.end || String(s + 79), 10) || (s + 79)));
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
        editFailures++;
        observations.push(
          `<observation name="edit_file" path="${p}" error="true">Malformed edit_file body: wrap exact old and new lines in <<<TARGET ... === ... >>>.</observation>`,
        );
      } else if (!filesMap.has(p)) {
        editFailures++;
        const msg = formatEditMismatchFeedback(arm, filesMap, p, m[1], true);
        observations.push(`<observation name="edit_file" path="${p}" error="true">\n${msg}\n</observation>`);
      } else {
        const cur = filesMap.get(p);
        const firstIdx = cur.indexOf(m[1]);
        if (firstIdx < 0) {
          editFailures++;
          const msg = formatEditMismatchFeedback(arm, filesMap, p, m[1], false);
          observations.push(`<observation name="edit_file" path="${p}" error="true">\n${msg}\n</observation>`);
        } else if (cur.indexOf(m[1], firstIdx + 1) >= 0) {
          editFailures++;
          observations.push(
            `<observation name="edit_file" path="${p}" error="true">Error: Target string matched multiple locations in '${p}'. Include more surrounding context lines.</observation>`,
          );
        } else {
          filesMap.set(p, cur.slice(0, firstIdx) + m[2] + cur.slice(firstIdx + m[1].length));
          editSuccesses++;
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
        editSuccesses++;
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
      finished = true;
      observations.push(`<observation name="finish">Task finished.</observation>`);
      break;
    } else {
      observations.push(`<observation name="${tc.name}" error="true">Unknown action '${tc.name}'.</observation>`);
    }
  }

  return { observations, finished, editFailures, editSuccesses, readCalls };
}
