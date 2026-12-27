// Multi-file in-memory ESM workspace sandbox & $0-LLM Furnas (1986) Generalized Fisheye
// block-snapped `read_file` transform for Study BF-1 (`furnas-fisheye-block-read`).
// Maps directly onto PathGuided/modulator's `src/transforms/normalize-tool-input.mjs`
// (`widenSmallRead`, lines 189-256), extending partial reads on >250-line files.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import vm from 'node:vm';

export const SMALL_FILE_MAX_LINES = 250; // matches `widenSmallRead` default `max_file_lines = 250`
export const LARGE_FILE_RAW_READ_LIMIT = 65;
export const EXTRA_LINE_BUDGET = 35; // identical +35 source-line budget for symmetric-padding & fisheye-snap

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
    ? `(() => { const __require = globalThis.__load; const __entry = globalThis.__load(${JSON.stringify(normalizePosix(entryFile))}); ${runnerSource} })()`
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

function countBraceDelta(line) {
  let delta = 0;
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && line[i + 1] === '/') break;
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') delta++;
    else if (ch === '}') delta--;
  }
  return delta;
}

/**
 * Extracts top-level declarations (`function`, `export function`, `class`, `export class`,
 * `export const`) with 1-indexed `[startLine, endLine]` and compact 1-line header signatures.
 */
export function indexTopLevelDeclarations(lines) {
  const decls = [];
  let headerEndLine = 0;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (
      !trimmed ||
      trimmed.startsWith('//') ||
      trimmed.startsWith('/*') ||
      trimmed.startsWith('*') ||
      trimmed.startsWith('import ') ||
      /^(?:export\s+)?const\s+[A-Z0-9_]+\s*=/.test(trimmed)
    ) {
      headerEndLine = i + 1;
      continue;
    }
    break;
  }

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fnMatch = line.match(
      /^(export\s+)?(async\s+)?(function|class)\s+([A-Za-z_$][\w$]*)\s*(\([^)]*\))?/,
    );
    if (fnMatch) {
      const startLine = i + 1;
      let sig = line.replace(/\s*\{\s*$/, '').trim();
      if (sig.length > 96) sig = `${sig.slice(0, 93)}...`;
      let depth = 0;
      let seenBrace = false;
      let j = i;
      for (; j < lines.length; j++) {
        const d = countBraceDelta(lines[j]);
        if (lines[j].includes('{')) seenBrace = true;
        depth += d;
        if (seenBrace && depth <= 0) break;
      }
      const endLine = Math.min(lines.length, j + 1);
      decls.push({
        name: fnMatch[4],
        exported: Boolean(fnMatch[1]),
        kind: fnMatch[3],
        startLine,
        endLine,
        signature: sig,
      });
      i = j + 1;
      continue;
    }
    i++;
  }

  return { headerEndLine, decls };
}

/**
 * Formats a `read_file` response according to the active arm:
 * - Files <= 250 lines: widened to full file (`1..totalLines`) in all arms, matching Modulator's `widenSmallRead`.
 * - Files > 250 lines:
 *   - `stock-raw-line-window`: exact raw `[reqStart .. reqEnd]` (`<= 50` lines).
 *   - `symmetric-raw-line-padding`: expands raw window by `+35` lines symmetrically (`<= 85` lines, no snapping, no outline).
 *   - `furnas-fisheye-block-read`: snaps `[reqStart .. reqEnd]` to enclosing top-level declaration boundaries within the exact same `+35`-line budget (`<= 85` lines) + appends a `<= 12`-line out-of-window Fisheye top-level declaration skeleton.
 */
export function formatReadObservation(arm, filePath, content, rawStart, rawLimit) {
  const lines = String(content).replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  const total = lines.length;

  if (total <= SMALL_FILE_MAX_LINES) {
    const body = lines.join('\n');
    return {
      startLine: 1,
      endLine: total,
      totalLines: total,
      text: `<observation name="read_file" path="${filePath}" lines="1-${total}" total_lines="${total}">\n${body}\n</observation>`,
    };
  }

  const reqStart = Math.max(1, Math.min(total, Number.isFinite(rawStart) && rawStart >= 1 ? Math.floor(rawStart) : 1));
  const reqLen = Math.max(
    1,
    Math.min(LARGE_FILE_RAW_READ_LIMIT, Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.floor(rawLimit) : LARGE_FILE_RAW_READ_LIMIT),
  );
  const reqEnd = Math.min(total, reqStart + reqLen - 1);
  const rawCount = reqEnd - reqStart + 1;
  const maxAllowedLines = Math.min(total, rawCount + EXTRA_LINE_BUDGET);

  if (arm === 'stock-raw-line-window') {
    const slice = lines.slice(reqStart - 1, reqEnd).join('\n');
    return {
      startLine: reqStart,
      endLine: reqEnd,
      totalLines: total,
      text: `<observation name="read_file" path="${filePath}" lines="${reqStart}-${reqEnd}" total_lines="${total}">\n${slice}\n</observation>`,
    };
  }

  if (arm === 'symmetric-raw-line-padding') {
    const padBefore = Math.floor(EXTRA_LINE_BUDGET / 2); // 17 or 18
    const padAfter = EXTRA_LINE_BUDGET - padBefore;
    let s = Math.max(1, reqStart - padAfter); // -18
    let e = Math.min(total, reqEnd + padBefore); // +17
    const curLen = e - s + 1;
    if (curLen < maxAllowedLines) {
      const rem = maxAllowedLines - curLen;
      if (s === 1) e = Math.min(total, e + rem);
      else if (e === total) s = Math.max(1, s - rem);
    }
    const slice = lines.slice(s - 1, e).join('\n');
    return {
      startLine: s,
      endLine: e,
      totalLines: total,
      text: `<observation name="read_file" path="${filePath}" lines="${s}-${e}" total_lines="${total}">\n${slice}\n</observation>`,
    };
  }

  if (arm === 'furnas-fisheye-block-read') {
    const { headerEndLine, decls } = indexTopLevelDeclarations(lines);
    const mid = (reqStart + reqEnd) / 2;

    let focusDecl = null;
    let bestOverlap = -1;
    for (const d of decls) {
      const ovStart = Math.max(reqStart, d.startLine);
      const ovEnd = Math.min(reqEnd, d.endLine);
      const ov = ovEnd - ovStart + 1;
      if (ov > 0) {
        const containsMid = mid >= d.startLine && mid <= d.endLine ? 1000 : 0;
        if (ov + containsMid > bestOverlap) {
          bestOverlap = ov + containsMid;
          focusDecl = d;
        }
      }
    }

    let s = reqStart;
    let e = reqEnd;
    if (focusDecl) {
      let budget = EXTRA_LINE_BUDGET;
      const needUp = Math.max(0, s - focusDecl.startLine);
      const takeUp = Math.min(needUp, budget);
      s -= takeUp;
      budget -= takeUp;

      const needDown = Math.max(0, focusDecl.endLine - e);
      const takeDown = Math.min(needDown, budget);
      e += takeDown;
      budget -= takeDown;

      if (budget > 0) {
        const extraUp = Math.min(s - 1, Math.floor(budget / 2));
        s -= extraUp;
        e = Math.min(total, e + (budget - extraUp));
      }
    } else {
      s = Math.max(1, reqStart - 18);
      e = Math.min(total, s + maxAllowedLines - 1);
    }

    const slice = lines.slice(s - 1, e).join('\n');
    const outlineItems = [];
    if (headerEndLine >= 1 && (headerEndLine < s || 1 > e)) {
      outlineItems.push(`  L1-${Math.min(headerEndLine, s - 1 > 0 ? s - 1 : headerEndLine)}: imports & module constants`);
    }
    for (const d of decls) {
      if (d.endLine < s || d.startLine > e) {
        outlineItems.push(`  L${d.startLine}-${d.endLine}: ${d.signature}`);
      }
    }
    let cappedOutline = outlineItems;
    if (outlineItems.length > 12) {
      // Furnas DOI compression: preserve top 5 declarations, middle summary, and bottom 6 declarations (<= 12 lines)
      const head = outlineItems.slice(0, 5);
      const tail = outlineItems.slice(-6);
      const omitted = outlineItems.length - 11;
      cappedOutline = [...head, `  ... (${omitted} intermediate top-level declarations omitted) ...`, ...tail];
    }
    const fisheyeFooter =
      cappedOutline.length > 0
        ? `\n[Fisheye declaration outline outside L${s}-${e} of ${total}:\n${cappedOutline.join('\n')}\n]`
        : '';

    return {
      startLine: s,
      endLine: e,
      totalLines: total,
      snappedDecl: focusDecl?.name ?? null,
      outlineCount: cappedOutline.length,
      text: `<observation name="read_file" path="${filePath}" lines="${s}-${e}" total_lines="${total}">\n${slice}${fisheyeFooter}\n</observation>`,
    };
  }

  throw new Error(`Unknown arm: ${arm}`);
}

export const FISHEYE_ACTION_SPEC = `You are working in an 11-file JavaScript (ESM \`.mjs\`) repository.
Emit 1 to 5 \`<action>\` blocks per turn using ONLY these exact formats (never use JSON escaping):

1. List workspace files:
<action name="list_files" />

2. Read a file window (files <= 250 lines return in full; files > 250 lines take \`start\` and \`limit\` up to 65 lines):
<action name="read_file" path="src/example.mjs" start="1" limit="65" />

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

5. Run the repository's unit test suite (\`test/unit.test.mjs\`):
<action name="run_tests" />

6. Complete the task once all repository workflows are satisfied:
<action name="finish" />`;

export function stepFisheyeActions(filesMap, actionCalls, arm) {
  let finished = false;
  let readCalls = 0;
  let largeFileReads = 0;
  let editFailures = 0;
  let editSuccesses = 0;
  const observations = [];

  for (const tc of actionCalls.slice(0, 5)) {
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
        const content = filesMap.get(p);
        if (content.split('\n').length > SMALL_FILE_MAX_LINES) largeFileReads++;
        const rawStart = Number.parseInt(tc.attrs.start || tc.attrs.offset || '1', 10) || 1;
        const rawEndAttr = Number.parseInt(tc.attrs.end || '0', 10);
        const rawLimitAttr = Number.parseInt(tc.attrs.limit || '0', 10);
        const rawLimit =
          rawLimitAttr > 0
            ? rawLimitAttr
            : rawEndAttr >= rawStart
              ? rawEndAttr - rawStart + 1
              : LARGE_FILE_RAW_READ_LIMIT;
        const obs = formatReadObservation(arm, p, content, rawStart, rawLimit);
        observations.push(obs.text);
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
              if (hits.length >= 16) break;
            }
          }
          if (hits.length >= 16) break;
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
        observations.push(`<observation name="edit_file" path="${p}" error="true">Error: ENOENT: no such file '${p}'</observation>`);
      } else {
        const cur = filesMap.get(p);
        const firstIdx = cur.indexOf(m[1]);
        if (firstIdx < 0) {
          editFailures++;
          observations.push(`<observation name="edit_file" path="${p}" error="true">Error: Target string not found in '${p}'.</observation>`);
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

  return { observations, finished, readCalls, largeFileReads, editFailures, editSuccesses };
}
