// Deterministic $0-LLM MESI partial-read state coherence radar for Pi builds.
// Tracks 1-indexed read windows per file and, when an `edit` modifies state fields or
// shared symbols in a partially read non-test file (>= 80 lines, >= 30% unread), surfaces
// unread peer methods/functions in the same file that share that state.

import { lstatSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { countBraceDelta } from './fisheye-read.mjs';
import { closingIndex, indexLangDecls, langTokens } from '../lang-decls.mjs';
import { resolveInsideCheckout } from './observations.mjs';
import { isTestFilePath } from '../../habit-guards.mjs';

export const MIN_UNREAD_LINES = 80;
export const MIN_UNREAD_RATIO = 0.30;
const MAX_SNAPSHOT_BYTES = 512 * 1024;

const STOPWORDS = new Set([
  'src', 'lib', 'app', 'mjs', 'cjs', 'tsx', 'jsx', 'test', 'tests', 'spec',
  'export', 'import', 'from', 'default', 'function', 'async', 'await', 'const', 'let', 'var',
  'class', 'struct', 'enum', 'trait', 'type', 'interface', 'impl', 'def', 'defp', 'defmodule',
  'func', 'pub', 'fn', 'return', 'throw', 'raise', 'true', 'false', 'null', 'nil', 'none',
  'undefined', 'this', 'self', 'super', 'new', 'void', 'end', 'do', 'when', 'with', 'case',
  'cond', 'else', 'elif', 'then', 'for', 'while', 'switch', 'break', 'continue', 'try', 'catch',
  'get', 'set', 'calc', 'compute', 'build', 'make', 'create', 'handle', 'process', 'check',
  'verify', 'validate', 'format', 'render', 'parse', 'resolve', 'update', 'value', 'data',
  'item', 'items', 'list', 'map', 'index', 'error', 'result', 'state', 'opts', 'options',
  'params', 'args', 'config', 'ctx', 'context', 'req', 'res', 'conn', 'socket', 'assigns',
]);

const RE_JS_METHOD_OR_FN =
  /^\s*(?:export\s+)?(?:async\s+)?(?:function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^)]*)\)|([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^)]*)\)\s*\{)/;
const RE_EX_FN = /^\s*(defp?)\s+([a-z_][A-Za-z0-9_?!]*)\s*(\([^)]*\))?/;
const RE_PY_FN = /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/;
const CONTROL_KW = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'else', 'return', 'new']);

function splitLines(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const raw = text.replace(/\r\n/g, '\n').split('\n');
  if (raw.length > 1 && raw.at(-1) === '') raw.pop();
  return raw;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function readBoundedCheckoutText(cwd, targetPath, maxBytes = MAX_SNAPSHOT_BYTES) {
  const res = resolveInsideCheckout(cwd, targetPath);
  if (!res.ok) return null;
  try {
    const stat = lstatSync(res.absPath, { throwIfNoEntry: false });
    if (!stat || !stat.isFile() || stat.size > maxBytes) return null;
    return readFileSync(res.absPath, 'utf8');
  } catch {
    return null;
  }
}

export function recordReadWindow(readDirectory, relPath, startLine, endLine) {
  if (!relPath || !Number.isFinite(startLine) || !Number.isFinite(endLine) || endLine < startLine) return;
  if (!readDirectory.has(relPath)) readDirectory.set(relPath, []);
  readDirectory.get(relPath).push([Math.max(1, Math.floor(startLine)), Math.floor(endLine)]);
}

// Pi appends pagination instructions outside the requested range. A stored
// preview can then retain disjoint source lines within that range.
export function recordDeliveredRead(readDirectory, storedReads, {
  cwd, path, startLine, limit, rawText, truncation, result,
}) {
  const lines = splitLines(rawText);
  let count = Math.min(lines.length, Number.isInteger(limit) ? limit : Infinity,
    truncation?.outputLines ?? Infinity);
  if (count <= 0) return 0;

  const origin = storedReads.get(path);
  if (origin) {
    // A saved read can outlive its checkout revision. Credit a reread only
    // where the original source still matches the retrieved slice.
    count = Math.min(count, origin.count - startLine + 1);
    if (count <= 0) return 0;
    path = origin.path;
    startLine += origin.startLine - 1;
    const current = splitLines(readBoundedCheckoutText(cwd, path));
    if (lines.slice(0, count).some((line, i) => line !== current[startLine + i - 1])) return 0;
  } else if (result?.storedArtifactPath) {
    storedReads.set(result.storedArtifactPath, { path, startLine, count });
  }
  if (result?.retainedReadLines) {
    for (const line of result.retainedReadLines) {
      if (line > count) continue;
      const at = startLine + line - 1;
      recordReadWindow(readDirectory, path, at, at);
    }
  } else {
    recordReadWindow(readDirectory, path, startLine, startLine + count - 1);
  }
  return count;
}

export function adjustReadWindowsAfterEdit(readDirectory, relPath, prevContent, nextContent) {
  const intervals = readDirectory.get(relPath);
  if (!intervals || intervals.length === 0) return;
  const a = splitLines(prevContent);
  const b = splitLines(nextContent);
  const delta = b.length - a.length;
  if (delta === 0) return;
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix += 1;
  const editStartLine = prefix + 1;
  const adjusted = intervals.map(([lo, hi]) => {
    if (hi < editStartLine) return [lo, hi];
    if (lo > editStartLine) return [Math.max(1, lo + delta), Math.max(1, hi + delta)];
    return [lo, Math.max(lo, hi + delta)];
  });
  readDirectory.set(relPath, adjusted);
}

export function computeUnreadCoverage(totalLines, readIntervals = []) {
  if (totalLines <= 0) return { unreadRanges: [], unreadCount: 0, unreadRatio: 0, readMask: new Uint8Array(1) };
  const readMask = new Uint8Array(totalLines + 1);
  for (const [lo, hi] of readIntervals) {
    const s = Math.max(1, lo);
    const e = Math.min(totalLines, hi);
    for (let i = s; i <= e; i += 1) readMask[i] = 1;
  }
  const unreadRanges = [];
  let unreadCount = 0;
  let curStart = null;
  for (let i = 1; i <= totalLines; i += 1) {
    if (!readMask[i]) {
      unreadCount += 1;
      if (curStart === null) curStart = i;
    } else if (curStart !== null) {
      unreadRanges.push([curStart, i - 1]);
      curStart = null;
    }
  }
  if (curStart !== null) unreadRanges.push([curStart, totalLines]);
  return { unreadRanges, unreadCount, unreadRatio: unreadCount / totalLines, readMask };
}

function extractModifiedTokens(relPath, prevContent, nextContent) {
  const oldLines = splitLines(prevContent);
  const newLines = splitLines(nextContent);
  const oldSet = new Set(oldLines.map((l) => l.trim()));
  const changedNew = newLines.filter((l) => !oldSet.has(l.trim()));
  if (changedNew.length === 0) return { stateProps: [], sharedTokens: [] };

  const ext = extname(relPath).toLowerCase();
  const isPy = ext === '.py';
  const isEx = ext === '.ex';

  const stateProps = [];
  const stateRe = isPy
    ? /\bself\.(_?[A-Za-z][A-Za-z0-9_]*)\b(?!\s*\()/g
    : /\bthis\.(_?[A-Za-z][A-Za-z0-9_$]*)\b(?!\s*\()/g;
  const seenState = new Set();
  for (const ln of changedNew) {
    for (const m of ln.matchAll(stateRe)) {
      const tok = `${isPy ? 'self' : 'this'}.${m[1]}`;
      if (!seenState.has(tok)) {
        seenState.add(tok);
        stateProps.push(tok);
      }
    }
  }

  const sharedTokens = [];
  const seenTok = new Set();
  if (isEx) {
    for (const ln of changedNew) {
      for (const m of ln.matchAll(/@([a-z_][a-z0-9_]{3,})\b|\b([a-z][a-z0-9_]{4,})\s*\(/g)) {
        const tok = m[1] ? `@${m[1]}` : m[2];
        if (!STOPWORDS.has(tok) && !seenTok.has(tok)) {
          seenTok.add(tok);
          sharedTokens.push(tok);
        }
      }
    }
  } else if (stateProps.length === 0) {
    const moduleDecls = new Set();
    for (const ln of newLines) {
      const dm = /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]{3,})\b/.exec(ln);
      if (dm && !STOPWORDS.has(dm[1].toLowerCase())) moduleDecls.add(dm[1]);
    }
    for (const ln of changedNew) {
      for (const m of ln.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]{3,})\b/g)) {
        if (moduleDecls.has(m[1]) && !seenTok.has(m[1])) {
          seenTok.add(m[1]);
          sharedTokens.push(m[1]);
        }
      }
    }
  }

  return { stateProps: stateProps.slice(0, 6), sharedTokens: sharedTokens.slice(0, 8) };
}

// Do not attribute the next method's mutations to its neighbors. Bound the
// search even for an incomplete declaration in the middle of a repair.
function peerBody(lines, start, ext) {
  const limit = Math.min(lines.length, start + 128);
  const indent = lines[start].search(/\S/);
  if (ext === '.py' || ext === '.ex') {
    for (let i = start + 1; i < limit; i++) {
      const column = lines[i].search(/\S/);
      if (column < 0 || column > indent || lines[i][column] === '#') continue;
      if (ext === '.py' || /^\s*(?:end\b|def\w*\s|@)/.test(lines[i])) return lines.slice(start, i);
    }
    return lines.slice(start, limit);
  }
  if (/^\.[cm]?[jt]sx?$/.test(ext)) {
    let depth = 0;
    let opened = false;
    for (let i = start; i < limit; i++) {
      const line = i === start ? lines[i].slice(lines[i].indexOf(')') + 1) : lines[i];
      if (line.includes('{')) opened = true;
      depth += countBraceDelta(line);
      // A brace in a regex can throw off the count. Also require a closing
      // brace at the end of the declaration or on its outer indentation.
      if (opened && depth <= 0 && (i === start || line.search(/\S/) <= indent) &&
          /}\s*(?:[,;]\s*)?(?:\/\/.*)?$/.test(line)) {
        return lines.slice(start, i + 1);
      }
    }
  }
  return lines.slice(start, start + 32);
}

function scanUnreadPeers(relPath, nextContent, readMask, stateProps, sharedTokens) {
  const lines = splitLines(nextContent);
  const ext = extname(relPath).toLowerCase();
  const isEx = ext === '.ex';
  const isPy = ext === '.py';
  const peers = [];
  const seenNames = new Set();

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    if (readMask[lineNo]) continue;

    let name = null;
    let sig = null;
    if (isEx) {
      const m = RE_EX_FN.exec(lines[i]);
      if (!m) continue;
      name = m[2];
      sig = `${m[1]} ${m[2]}${m[3] || ''}`;
    } else if (isPy) {
      const m = RE_PY_FN.exec(lines[i]);
      if (!m) continue;
      name = m[1];
      sig = `${m[1]}(${m[2].trim()})`;
    } else {
      const m = RE_JS_METHOD_OR_FN.exec(lines[i]);
      if (!m) continue;
      name = m[1] || m[3];
      if (!name || CONTROL_KW.has(name)) continue;
      const params = (m[2] ?? m[4] ?? '').trim();
      sig = `${name}(${params.slice(0, 48)})`;
    }
    if (!name || seenNames.has(name)) continue;

    const bodyLines = peerBody(lines, i, ext);
    const bodyText = bodyLines.join('\n');

    if (stateProps.length > 0) {
      const mutates = new Set();
      const reads = new Set();
      const stateRe = isPy
        ? /\bself\.(_?[A-Za-z][A-Za-z0-9_]*)\b(?!\s*\()/g
        : /\bthis\.(_?[A-Za-z][A-Za-z0-9_$]*)\b(?!\s*\()/g;
      for (const bl of bodyLines) {
        for (const pm of bl.matchAll(stateRe)) {
          const tok = `${isPy ? 'self' : 'this'}.${pm[1]}`;
          const after = bl.slice(pm.index + pm[0].length);
          if (/^\s*(?:=(?!=)|[+-]=|\.(?:clear|delete|set|add|reset|push|splice)\s*\()/.test(after)) {
            mutates.add(tok);
          } else {
            reads.add(tok);
          }
        }
      }
      const total = new Set([...mutates, ...reads]);
      const touchesEdited = stateProps.some((p) => total.has(p));
      if (touchesEdited || total.size >= 2 || mutates.size >= 1) {
        seenNames.add(name);
        const parts = [];
        if (mutates.size) parts.push(`mutates: ${[...mutates].slice(0, 4).join(', ')}`);
        const readOnly = [...reads].filter((r) => !mutates.has(r));
        if (readOnly.length) parts.push(`reads: ${readOnly.slice(0, 4).join(', ')}`);
        peers.push({ lineNo, sig, detail: parts.join(' | '), priority: touchesEdited ? 2 : 1 });
      }
    } else if (sharedTokens.length > 0) {
      const matched = sharedTokens.filter((tok) => {
        if (tok.startsWith('@')) return bodyText.includes(tok);
        return new RegExp(`\\b${escapeRegExp(tok)}\\b`).test(bodyText);
      });
      if (matched.length > 0) {
        seenNames.add(name);
        peers.push({
          lineNo,
          sig,
          detail: `references: ${matched.slice(0, 4).join(', ')}`,
          priority: matched.length,
        });
      }
    }
  }

  peers.sort((a, b) => b.priority - a.priority || a.lineNo - b.lineNo);
  return peers.slice(0, 5);
}

// Go is held to a stricter rule than the text scan above: a peer is a method on the same
// receiver type that shares a field which the edit or the peer writes.
const GO_RECEIVER = /^func\s*\(\s*(?:([\p{L}_][\p{L}\p{N}_]*)\s+)?\*?\s*([\p{L}_][\p{L}\p{N}_]*)/u;
const GO_FIELD_LINE = /^\s*([\p{L}_][\p{L}\p{N}_]*(?:\s*,\s*[\p{L}_][\p{L}\p{N}_]*)*)[ \t]+(?!\/\/)[^\s=]/u;
// Calls on a field that change it.
const GO_MUTATORS = new Set(('push insert remove clear extend put add set pop drain take replace ' +
  'Push Insert Remove Clear Put Add Set Pop Delete Store Swap CompareAndSwap LoadOrStore LoadAndDelete').split(' '));

function scanGoState(prevContent, nextContent, readMask) {
  const prev = splitLines(prevContent);
  const lines = splitLines(nextContent);
  // Changed lines are those the edit added or rewrote, not ones that only moved within its span.
  let head = 0;
  while (head < prev.length && head < lines.length && prev[head] === lines[head]) head += 1;
  let tail = 0;
  while (tail < prev.length - head && tail < lines.length - head && prev.at(-1 - tail) === lines.at(-1 - tail)) tail += 1;
  const old = new Map();
  for (const line of prev.slice(head, prev.length - tail)) old.set(line.trim(), (old.get(line.trim()) ?? 0) + 1);
  const changed = new Set();
  for (let i = head; i < lines.length - tail; i += 1) {
    const left = old.get(lines[i].trim());
    if (left) old.set(lines[i].trim(), left - 1);
    else changed.add(i + 1);
  }

  const allTokens = langTokens('.go', lines);
  const methods = [];
  const fieldDecls = new Map(); // `Type.field` -> { line, time }
  for (const decl of indexLangDecls('.go', lines, allTokens)) {
    const receiver = GO_RECEIVER.exec(decl.sig);
    if (receiver) {
      methods.push({ ...decl, receiver: receiver[1], type: receiver[2], key: `${receiver[2]}.${decl.name}` });
    } else if (/\bstruct\b/.test(decl.sig)) {
      for (let line = decl.startLine + 1; line < decl.endLine; line += 1) {
        const field = GO_FIELD_LINE.exec(lines[line - 1]);
        const time = /\btime\.Time\b/.test(lines[line - 1]);
        for (const name of field?.[1].split(',') ?? []) fieldDecls.set(`${decl.name}.${name.trim()}`, { line, time });
      }
    }
  }
  const methodKeys = new Set(methods.map((method) => method.key));
  const first = [];
  const past = [];
  allTokens.forEach(({ line }, i) => {
    first[line] ??= i;
    past[line] = i + 1;
  });
  // Each `receiver.field` in one method, and whether the code around it writes it.
  const usesOf = (method) => {
    const { receiver, type } = method;
    const tokens = allTokens.slice(first[method.startLine], past[method.endLine]);
    const at = (i) => tokens[i]?.t ?? '';
    const uses = [];
    for (let i = 0; i < tokens.length; i += 1) {
      if (at(i) !== receiver || at(i - 1) === '.' || at(i + 1) !== '.') continue;
      const field = at(i + 2);
      const key = `${type}.${field}`;
      // Not a field: a type assertion, a call or a method value such as `r.handle`.
      if (!/^[\p{L}_]/u.test(field) || at(i + 3) === '(' || methodKeys.has(key)) continue;
      // Step over `[k]`, `.g` and further assignment targets (`r.a, err =`) to what acts on the field.
      let k = i + 3;
      let listed = false;
      for (;;) {
        if (at(k) === '[') k = closingIndex(tokens, k, '[', ']') + 1;
        else if (at(k) === '.' && at(k + 2) !== '(') k += 2;
        else if (at(k) === ',') {
          k += at(k + 1) === '*' ? 3 : 2;
          listed = true;
        } else break;
      }
      const called = !listed && at(k) === '.' ? at(k + 1) : '';
      const operator = at(k) + at(k + 1);
      const write =
        (at(i - 1) === '(' && /^(?:delete|clear)$/.test(at(i - 2))) ||
        // The address is handed out, unless only to be compared.
        (at(i - 1) === '&' && /^(?:[(,=:{[]|return)$/.test(at(i - 2)) && !/^[!=]=$/.test(at(k))) ||
        (called
          // `time.Time.Add` returns a new value.
          ? GO_MUTATORS.has(called) && !(called === 'Add' && fieldDecls.get(key)?.time)
          : at(k) === '=' || /^(?:(?:[-+*/%&|^]|<<|>>)=|\+\+|--)$/.test(operator) || operator + at(k + 2) === '&^=');
      uses.push({ field, key, line: tokens[i + 2].line, write });
      i += 2;
    }
    return uses;
  };

  const edited = new Map(); // `Type.field` -> { write, name }
  const editedMethods = new Set();
  for (const method of methods) {
    if (![...changed].some((line) => line >= method.startLine && line <= method.endLine)) continue;
    editedMethods.add(method);
    for (const use of usesOf(method)) {
      if (!changed.has(use.line)) continue;
      edited.set(use.key, { write: use.write || edited.get(use.key)?.write, name: `${method.receiver}.${use.field}` });
    }
  }
  // Outside methods only a changed field declaration counts.
  for (const [key, { line }] of fieldDecls) if (changed.has(line) && !edited.has(key)) edited.set(key, {});

  const peers = [];
  for (const method of methods) {
    if (editedMethods.has(method) || readMask[method.startLine]) continue;
    const uses = usesOf(method).filter((use) => edited.has(use.key));
    const written = new Set(uses.filter((use) => use.write).map((use) => use.field));
    // Two readers of a field that nothing here writes are not coupled.
    const coupled = uses.filter((use) => written.has(use.field) || edited.get(use.key).write);
    if (!coupled.some((use) => !readMask[use.line])) continue;
    const shared = [...new Set(coupled.map((use) => use.field))];
    const label = (field) => `${method.receiver}.${field}`;
    peers.push({
      lineNo: method.startLine,
      sig: method.sig.replace(/\($/, '(…)'),
      detail: [['mutates', shared.filter((f) => written.has(f))], ['reads', shared.filter((f) => !written.has(f))]]
        .filter(([, fields]) => fields.length)
        .map(([verb, fields]) => `${verb}: ${fields.slice(0, 4).map(label).join(', ')}`)
        .join(' | '),
      writes: written.size > 0,
      count: shared.length,
      touched: shared.map((field) => edited.get(`${method.type}.${field}`).name ?? label(field)),
    });
  }
  peers.sort((a, b) => b.writes - a.writes || b.count - a.count || a.lineNo - b.lineNo);
  const top = peers.slice(0, 5);
  return { touched: [...new Set(top.flatMap((peer) => peer.touched))], peers: top };
}

export function buildUnreadCoherenceNote(relPath, prevContent, nextContent, readDirectory) {
  if (!relPath || isTestFilePath(relPath) || typeof prevContent !== 'string' || typeof nextContent !== 'string') {
    return null;
  }
  const ext = extname(relPath).toLowerCase();
  // Only these have a scan: Go below, and a text scan that would take any other language for JavaScript.
  if (!/^\.(?:go|ex|py|[cm]?[jt]s|[jt]sx|vue|svelte)$/.test(ext)) return null;
  const totalLines = splitLines(nextContent).length;
  if (totalLines < MIN_UNREAD_LINES) return null;

  const cov = computeUnreadCoverage(totalLines, readDirectory.get(relPath) ?? []);
  if (cov.unreadRatio < MIN_UNREAD_RATIO) return null;

  let touched;
  let peers;
  if (ext === '.go') {
    ({ touched, peers } = scanGoState(prevContent, nextContent, cov.readMask));
  } else {
    const { stateProps, sharedTokens } = extractModifiedTokens(relPath, prevContent, nextContent);
    if (stateProps.length === 0 && sharedTokens.length === 0) return null;
    peers = scanUnreadPeers(relPath, nextContent, cov.readMask, stateProps, sharedTokens);
    touched = stateProps.length ? stateProps : sharedTokens;
  }
  if (peers.length === 0) return null;

  const pct = Math.round(cov.unreadRatio * 100);
  const rangeTxt = cov.unreadRanges.slice(0, 4).map(([a, b]) => `${a}-${b}`).join(', ');
  const touchedTxt = touched.slice(0, 3).join(', ');
  const bullets = peers.map((p) => `  - L${p.lineNo}: ${p.sig} — ${p.detail}`);
  const jumpOffset = Math.max(1, peers[0].lineNo - 3);

  return {
    key: `${relPath}:${peers.map((p) => p.lineNo).join(',')}`,
    text: [
      `State coherence radar — you edited (${touchedTxt}) in ${relPath} while lines ${rangeTxt} (${pct}% of ${totalLines} lines) remain unread. Unread peer methods/functions:`,
      ...bullets,
      `Read ${relPath} around offset ${jumpOffset} if these peer functions must stay coherent with your change.`,
    ].join('\n'),
  };
}
