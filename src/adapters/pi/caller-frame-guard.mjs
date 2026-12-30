// Deterministic $0-LLM (<3ms) Reynolds Caller-Frame Ownership & Retained-Reference Guard.
// Backed by the 120-episode prospective trial in `research/interventions/caller-frame-mutation-isolation/`
// (PR #900: eliminated caller_frame_mutated escapes 17/30 -> 0/60; lifted Ember 1.1 2/10 -> 10/10,
// HY4.1 Flash 3/10 -> 7/10 advisory, and Official DeepSeek Flash 2/10 -> 6/10 advisory).
// Composes with `workbench-compaction-bridge` (PR #905) by recognizing retained-reference probes
// authored inside the external `$WORKBENCH` directory as well as repository test files.

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { isTestFilePath } from '../../habit-guards.mjs';
import { hangupStopsRun } from '../../hangup.mjs';
import { readSmallFileInsideCheckout } from './observations.mjs';

const JS_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.tsx', '.jsx']);
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.next', 'vendor', 'tmp']);
const MAX_TEST_FILES = 64;
const MAX_SCAN_BYTES = 160 * 1024;

const OUT_PARAM_NAME_RE = /^(?:out|dest|sink|targetBuf|outputBuf|into)[A-Z_]|^(?:out|dest|sink)$/i;
const OUT_FN_NAME_RE = /\b(?:writeInto|appendTo|drainInto|copyInto|fillBuffer)\s*\(/;
const CONTROL_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'throw']);

const INPLACE_MUTATION_METHODS = [
  'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin',
  'set', 'add', 'delete', 'clear',
];
const INPLACE_METHOD_RE_SRC = `(?:${INPLACE_MUTATION_METHODS.join('|')})`;

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripLineComment(line) {
  const idx = line.indexOf('//');
  return idx === -1 ? line : line.slice(0, idx);
}

function normalizeRel(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

function isJsSourcePath(relPath) {
  const rel = normalizeRel(relPath);
  return Boolean(rel) && JS_EXTS.has(extname(rel).toLowerCase()) && !isTestFilePath(rel);
}

function splitTopLevelValueBranches(rhsExpr) {
  const s = String(rhsExpr ?? '').trim().replace(/;$/, '').trim();
  if (!s) return [];
  if (s.startsWith('(') && s.endsWith(')')) {
    let d = 0;
    let wrapped = true;
    for (let i = 0; i < s.length; i += 1) {
      if (s[i] === '(') d += 1;
      else if (s[i] === ')') d -= 1;
      if (d === 0 && i < s.length - 1) {
        wrapped = false;
        break;
      }
    }
    if (wrapped) return splitTopLevelValueBranches(s.slice(1, -1));
  }

  let depth = 0;
  let quote = null;
  let qIdx = -1;
  let colonIdx = -1;
  const coalescingSplits = [];

  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    else if (depth === 0) {
      if (ch === '?' && s[i + 1] !== '?' && s[i + 1] !== '.' && qIdx === -1) {
        qIdx = i;
      } else if (ch === ':' && qIdx !== -1 && colonIdx === -1) {
        colonIdx = i;
      } else if (qIdx === -1 && ((ch === '?' && s[i + 1] === '?') || (ch === '|' && s[i + 1] === '|'))) {
        coalescingSplits.push(i);
        i += 1;
      }
    }
  }

  if (qIdx !== -1 && colonIdx !== -1) {
    return [
      ...splitTopLevelValueBranches(s.slice(qIdx + 1, colonIdx)),
      ...splitTopLevelValueBranches(s.slice(colonIdx + 1)),
    ];
  }

  if (coalescingSplits.length > 0) {
    const parts = [];
    let prev = 0;
    for (const idx of coalescingSplits) {
      parts.push(...splitTopLevelValueBranches(s.slice(prev, idx)));
      prev = idx + 2;
    }
    parts.push(...splitTopLevelValueBranches(s.slice(prev)));
    return parts;
  }

  return [s];
}

/**
 * Scan a non-test JS/TS source file for uncloned external ingress bindings (or direct
 * caller parameters) that are subsequently mutated in place (and optionally pointer-rebound
 * during restore/rollback/reset).
 */
export function detectCallerFrameMutationHazards(filePath, content) {
  const rel = normalizeRel(filePath);
  if (!isJsSourcePath(rel)) return [];
  const raw = String(content ?? '');
  if (!raw || OUT_FN_NAME_RE.test(raw)) return [];

  const lines = raw.split(/\r?\n/);
  const cleanLines = lines.map(stripLineComment);

  const fnScopes = [];
  const fnHeaderRe =
    /(?:^\s*(?:export\s+)?(?:async\s+)?function\s+[A-Za-z_$][\w$]*|^\s*(?:async\s+)?([A-Za-z_$][\w$]*))\s*(?:<[^>{]*>)?\s*\(([^)]*)\)\s*(?::\s*[^{]+)?\{|(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*(?:async\s*)?\(([^)]*)\)\s*(?::\s*[^=;{}]+)?=>/gm;
  let fm;
  while ((fm = fnHeaderRe.exec(raw)) !== null) {
    const methodName = fm[1];
    if (methodName && CONTROL_KEYWORDS.has(methodName)) continue;
    const rawParams = fm[2] ?? fm[3] ?? '';
    const scopeParams = new Set();
    for (const part of rawParams.split(',')) {
      const cleaned = part.trim().replace(/^\.\.\./, '').split('=')[0].split(':')[0].trim();
      if (!cleaned) continue;
      if (cleaned.startsWith('{')) {
        const inner = cleaned.replace(/^\{|\}$/g, '');
        for (const field of inner.split(',')) {
          const kv = field.trim().split(':');
          const local = (kv[1] ?? kv[0]).trim().split('=')[0].trim();
          if (/^[A-Za-z_$][\w$]*$/.test(local) && !OUT_PARAM_NAME_RE.test(local)) {
            scopeParams.add(local);
          }
        }
      } else if (/^[A-Za-z_$][\w$]*$/.test(cleaned) && !OUT_PARAM_NAME_RE.test(cleaned)) {
        scopeParams.add(cleaned);
      }
    }
    if (scopeParams.size === 0) continue;

    const startLine = raw.slice(0, fm.index).split(/\r?\n/).length - 1;
    const headerEnd = fm.index + fm[0].length;
    let endLine = lines.length - 1;
    if (fm[0].endsWith('{')) {
      let depth = 1;
      let quote = null;
      let pos = headerEnd;
      while (pos < raw.length && depth > 0) {
        const ch = raw[pos];
        if (quote) {
          if (ch === '\\') pos += 1;
          else if (ch === quote) quote = null;
        } else if (ch === '/' && raw[pos + 1] === '/') {
          const nl = raw.indexOf('\n', pos + 2);
          pos = nl === -1 ? raw.length : nl;
          continue;
        } else if (ch === '/' && raw[pos + 1] === '*') {
          const close = raw.indexOf('*/', pos + 2);
          pos = close === -1 ? raw.length : close + 1;
        } else if (ch === '"' || ch === "'" || ch === '`') {
          quote = ch;
        } else if (ch === '{') {
          depth += 1;
        } else if (ch === '}') {
          depth -= 1;
        }
        pos += 1;
      }
      endLine = raw.slice(0, pos).split(/\r?\n/).length - 1;
    } else {
      // Arrow function: either `=> { ... }` on same/next line or concise expression body.
      const rest = raw.slice(headerEnd);
      const braceLead = /^\s*\{/.exec(rest);
      if (braceLead) {
        let depth = 1;
        let quote = null;
        let pos = headerEnd + braceLead[0].length;
        while (pos < raw.length && depth > 0) {
          const ch = raw[pos];
          if (quote) {
            if (ch === '\\') pos += 1;
            else if (ch === quote) quote = null;
          } else if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
          } else if (ch === '{') {
            depth += 1;
          } else if (ch === '}') {
            depth -= 1;
          }
          pos += 1;
        }
        endLine = raw.slice(0, pos).split(/\r?\n/).length - 1;
      } else {
        const nl = rest.indexOf('\n');
        endLine = nl === -1 ? lines.length - 1 : raw.slice(0, headerEnd + nl).split(/\r?\n/).length - 1;
      }
    }
    fnScopes.push({ startLine, endLine, paramNames: scopeParams });
  }
  if (fnScopes.length === 0) return [];

  const paramsInScopeAt = (lineIdx) => {
    const active = new Set();
    for (const sc of fnScopes) {
      if (lineIdx >= sc.startLine && lineIdx <= sc.endLine) {
        for (const p of sc.paramNames) active.add(p);
      }
    }
    return active;
  };

  const ingressBindings = [];
  for (let idx = 0; idx < cleanLines.length; idx += 1) {
    const scopedParams = paramsInScopeAt(idx);
    if (scopedParams.size === 0) continue;
    let stmt = cleanLines[idx].trim();
    if (!stmt) continue;

    let lookahead = idx;
    while (
      lookahead + 1 < cleanLines.length &&
      lookahead - idx < 4 &&
      !stmt.endsWith(';') &&
      !stmt.endsWith('{') &&
      !stmt.endsWith('}') &&
      /^(?:\?|:|\?\?|\|\|)/.test(cleanLines[lookahead + 1].trim())
    ) {
      lookahead += 1;
      stmt = `${stmt} ${cleanLines[lookahead].trim()}`;
    }

    const assignM =
      /^(?:((?:this|[A-Za-z_$][\w$]*)\.[A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*))\s*=\s*(.+?);?$/.exec(
        stmt,
      );
    if (!assignM) continue;
    const target = assignM[1] ?? assignM[2];
    const rhs = assignM[3];

    const branches = splitTopLevelValueBranches(rhs);
    for (const p of scopedParams) {
      const pEsc = escapeRe(p);
      const rawBranchRe = new RegExp(`^(${pEsc}(?:(?:\\?\\.|\\.)[A-Za-z_$][\\w$]*)?)$`);
      const leakedBranch = branches.find((br) => rawBranchRe.test(br.trim()));
      if (!leakedBranch) continue;
      const extExpr = leakedBranch.trim().replace(/\?\./g, '.');
      if (
        /\.(?:id|name|mode|kind|type|limit|max\w*|min\w*|timeout\w*|strict|enabled|flag|count|index|offset|ttl|separator|delimiter|table|role|step|depth|entityId|startStep|allowCredentials)$/i.test(
          extExpr,
        )
      ) {
        continue;
      }

      let enclosingScope = null;
      for (const sc of fnScopes) {
        if (idx >= sc.startLine && idx <= sc.endLine && sc.paramNames.has(p)) {
          if (!enclosingScope || sc.endLine - sc.startLine < enclosingScope.endLine - enclosingScope.startLine) {
            enclosingScope = sc;
          }
        }
      }

      ingressBindings.push({
        target,
        extExpr,
        ingressLine: idx + 1,
        scopeStart: enclosingScope ? enclosingScope.startLine : 0,
        scopeEnd: enclosingScope ? enclosingScope.endLine : cleanLines.length - 1,
      });
      break;
    }
  }

  const hazards = [];
  const recordedKeys = new Set();

  for (const bind of ingressBindings) {
    const isPropertyTarget = bind.target.includes('.');
    const scanStart = isPropertyTarget ? 0 : bind.scopeStart;
    const scanEnd = isPropertyTarget ? cleanLines.length - 1 : bind.scopeEnd;
    const targets = new Set([bind.target]);
    const tEsc = escapeRe(bind.target);
    const aliasRe = new RegExp(`\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*${tEsc}(?=\\s*(?:[;,}]|$))`);
    for (let idx = scanStart; idx <= scanEnd && idx < cleanLines.length; idx += 1) {
      const am = aliasRe.exec(cleanLines[idx]);
      if (am) targets.add(am[1]);
    }

    let mutationLine = null;
    let mutationOp = null;
    let rebindLine = null;

    for (let idx = scanStart; idx <= scanEnd && idx < cleanLines.length; idx += 1) {
      if (idx + 1 === bind.ingressLine) continue;
      const ln = cleanLines[idx];
      for (const t of targets) {
        const te = escapeRe(t);
        const mutM = new RegExp(
          `\\b${te}(?:\\.[A-Za-z_$][\\w$]*)?\\s*\\.\\s*(${INPLACE_METHOD_RE_SRC})\\s*\\(`,
        ).exec(ln);
        const assignMutM = new RegExp(
          `\\bObject\\.assign\\s*\\(\\s*${te}\\b|\\b${te}\\s*\\[[^\\]]+\\]\\s*=[^=]`,
        ).exec(ln);
        if (!mutationLine && (mutM || assignMutM)) {
          mutationLine = idx + 1;
          mutationOp = mutM ? `.${mutM[1]}()` : 'in-place property/index write';
        }
      }
      if (
        !rebindLine &&
        isPropertyTarget &&
        idx + 1 > bind.ingressLine &&
        new RegExp(`^\\s*${tEsc}\\s*=\\s*[^=]`).test(ln)
      ) {
        rebindLine = idx + 1;
      }
    }

    if (mutationLine !== null) {
      const key = `${bind.target}:${bind.extExpr}:${bind.scopeStart}`;
      if (!recordedKeys.has(key)) {
        recordedKeys.add(key);
        hazards.push({
          filePath: rel,
          target: bind.target,
          extExpr: bind.extExpr,
          ingressLine: bind.ingressLine,
          mutationLine,
          mutationOp,
          rebindLine,
        });
      }
    }
  }

  // Match the receiver from its root so this.items.push() cannot match a parameter named items.
  const directMutation = new RegExp(
    `(?<![\\w$.])([A-Za-z_$][\\w$]*)(\\.[A-Za-z_$][\\w$]*)?\\s*\\.\\s*(${INPLACE_METHOD_RE_SRC})\\s*\\(`,
    'g',
  );
  for (const [idx, ln] of cleanLines.entries()) {
    const scopedParams = paramsInScopeAt(idx);
    if (scopedParams.size === 0) continue;
    for (const [, root, field, method] of ln.matchAll(directMutation)) {
      if (!scopedParams.has(root) || root === 'this' || root === 'state' || root === 'self') continue;
      const extExpr = root + (field ?? '');
      const key = `${extExpr}:${extExpr}:${idx}`;
      if (recordedKeys.has(key)) continue;
      recordedKeys.add(key);
      hazards.push({
        filePath: rel,
        target: extExpr,
        extExpr,
        ingressLine: idx + 1,
        mutationLine: idx + 1,
        mutationOp: `.${method}()`,
        rebindLine: null,
      });
    }
  }

  return hazards;
}

function extractBalancedCalls(text) {
  const calls = [];
  const headRe = /\b(?:new\s+)?([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)?)\s*\(/g;
  let m;
  while ((m = headRe.exec(text)) !== null) {
    const callee = m[1].replace(/\s+/g, '');
    const openIdx = m.index + m[0].length - 1;
    let depth = 1;
    let i = openIdx + 1;
    let quote = null;
    while (i < text.length && depth > 0) {
      const ch = text[i];
      if (quote) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
      } else if (ch === '(') {
        depth += 1;
      } else if (ch === ')') {
        depth -= 1;
      }
      i += 1;
    }
    if (depth === 0) {
      calls.push({
        callee,
        start: m.index,
        end: i,
        argsText: text.slice(openIdx + 1, i - 1),
      });
    }
  }
  return calls;
}

/**
 * Check whether at least one test or workbench probe script retains an external
 * caller-owned collection/object variable across an SUT invocation and asserts on that
 * retained external variable afterward.
 */
export function hasRetainedCallerReferenceTest(testTexts = []) {
  const nonSutPrefixes =
    /^(?:assert(?:\.|$)|expect$|console(?:\.|$)|test$|it$|describe$|structuredClone$|Array\.|Object\.|JSON\.)/;

  for (const content of testTexts) {
    const clean = String(content ?? '')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\r\n]*/g, ' ');

    const calls = extractBalancedCalls(clean);
    const declRe =
      /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\[|\{|new\s+(?:Map|Set|Array)\s*\(|Array\.from\s*\()/g;
    let dm;
    while ((dm = declRe.exec(clean)) !== null) {
      const varName = dm[1];
      const declPos = dm.index;
      const vRe = new RegExp(`\\b${escapeRe(varName)}\\b`);

      const carrierNames = new Set([varName]);
      const wrapperRe = new RegExp(
        `\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*\\{[^}]*\\b${escapeRe(varName)}\\b[^}]*\\}`,
        'g',
      );
      let wm;
      while ((wm = wrapperRe.exec(clean)) !== null) {
        if (wm.index > declPos) carrierNames.add(wm[1]);
      }
      const carrierRes = [...carrierNames].map((n) => new RegExp(`\\b${escapeRe(n)}\\b`));

      const sutCall = calls.find(
        (c) =>
          c.start > declPos &&
          !nonSutPrefixes.test(c.callee) &&
          carrierRes.some((re) => re.test(c.argsText)),
      );
      if (!sutCall) continue;

      const postAssert = calls.some(
        (c) =>
          c.start > sutCall.end &&
          /^(?:assert(?:\.(?:deepEqual|deepStrictEqual|equal|strictEqual|notEqual|notStrictEqual|ok))?|expect)$/.test(
            c.callee,
          ) &&
          vRe.test(c.argsText),
      );
      if (postAssert) return true;
    }
  }
  return false;
}

/** Only the edited module has a before image for distinguishing new hazards from existing ones. */
export function buildCallerFrameMutationNote(cwd, editedRelPath, beforeText, afterText) {
  if (!cwd || !editedRelPath || afterText == null) return null;
  const rel = normalizeRel(editedRelPath);
  if (!isJsSourcePath(rel)) return null;

  const beforeKeys = new Set(
    detectCallerFrameMutationHazards(rel, beforeText ?? '').map(
      (h) => `${h.filePath}:${h.target}:${h.extExpr}:${h.mutationOp}`,
    ),
  );
  const fresh = detectCallerFrameMutationHazards(rel, afterText).filter(
    (h) => !beforeKeys.has(`${h.filePath}:${h.target}:${h.extExpr}:${h.mutationOp}`),
  );
  if (fresh.length === 0) return null;

  const key = fresh.map((h) => `${h.filePath}:${h.target}:${h.extExpr}`).sort().join('|');
  const lines = [
    '[Caller-frame ownership] Potential caller-owned reference aliasing across in-place mutation:',
    ...fresh.slice(0, 2).map((h) => {
      const rebindClause = h.rebindLine
        ? ` Line L${h.rebindLine} later rebinds \`${h.target}\` on restore/reset, restoring internal state while leaving the caller's \`${h.extExpr}\` reference mutated.`
        : '';
      return `  - ${h.filePath}:L${h.ingressLine} binds external \`${h.extExpr}\` without detaching it, and L${h.mutationLine} mutates \`${h.target}\` via \`${h.mutationOp}\`.${rebindClause}`;
    }),
    'Detach externally supplied arrays/maps/sets/objects at ingress (or copy-on-write before mutating) so internal mutations and rollbacks never alter caller-held references.',
  ];
  return { key, text: lines.join('\n') };
}

function collectTestAndWorkbenchTexts(cwd, workbenchDir) {
  const texts = [];
  const stack = [''];
  while (stack.length > 0 && texts.length < MAX_TEST_FILES) {
    const relDir = stack.pop();
    const absDir = relDir ? join(cwd, relDir) : cwd;
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name) && !ent.name.startsWith('.')) stack.push(rel);
        continue;
      }
      if (!ent.isFile() || !JS_EXTS.has(extname(ent.name).toLowerCase())) continue;
      if (!isTestFilePath(rel)) continue;
      try {
        const abs = join(cwd, rel);
        if (lstatSync(abs).size <= MAX_SCAN_BYTES) texts.push(readFileSync(abs, 'utf8'));
      } catch {
        continue;
      }
      if (texts.length >= MAX_TEST_FILES) break;
    }
  }

  // Synergy with `workbench-compaction-bridge` (PR #905): count executable probes inside `$WORKBENCH`.
  if (workbenchDir && typeof workbenchDir === 'string' && existsSync(workbenchDir)) {
    try {
      for (const ent of readdirSync(workbenchDir, { withFileTypes: true }).slice(0, 24)) {
        if (!ent.isFile() || ent.isSymbolicLink()) continue;
        if (!JS_EXTS.has(extname(ent.name).toLowerCase())) continue;
        const abs = join(workbenchDir, ent.name);
        if (lstatSync(abs).size <= MAX_SCAN_BYTES) texts.push(readFileSync(abs, 'utf8'));
      }
    } catch {
      // Ignore unreadable workbench directory.
    }
  }
  return texts;
}

function resolveModifiedJsSources(cwd, editedSources = []) {
  const out = new Set(editedSources.map(normalizeRel).filter(isJsSourcePath));
  if (out.size > 0) return [...out];
  try {
    const diffOut = execFileSync('git', ['diff', '--no-ext-diff', '--name-only', 'HEAD', '--'], {
      cwd,
      encoding: 'utf8',
      timeout: 2000,
      detached: !hangupStopsRun,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const untrackedOut = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
      cwd,
      encoding: 'utf8',
      timeout: 2000,
      detached: !hangupStopsRun,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    for (const line of `${diffOut}\n${untrackedOut}`.split('\n')) {
      if (isJsSourcePath(line)) out.add(normalizeRel(line));
    }
  } catch {
    // Non-git workspace.
  }
  return [...out];
}

const SNAPSHOT_OR_ROLLBACK_RE =
  /\b(?:snapshot|restore|rollback|revert|reset|withScoped|checkpoint|undo)\w*\s*\(/i;

/**
 * Post-green-test check surfacing missing retained-caller-reference verification when
 * edited modules exhibit either an active caller-frame mutation hazard or a snapshot/rollback
 * + in-place collection mutation pattern, and neither workspace tests nor `$WORKBENCH` probes
 * verify an external caller-owned reference after the operation.
 */
export function buildUnverifiedCallerReferenceTestNote({ cwd, editedSources = [], workbenchDir = null } = {}) {
  if (!cwd) return null;
  const sources = resolveModifiedJsSources(cwd, editedSources);
  if (sources.length === 0) return null;

  const flaggedFiles = [];
  const activeHazards = [];
  for (const rel of sources.slice(0, 20)) {
    const text = readSmallFileInsideCheckout(cwd, rel, MAX_SCAN_BYTES)?.text;
    if (!text) continue;
    const hazards = detectCallerFrameMutationHazards(rel, text);
    if (hazards.length > 0) {
      flaggedFiles.push(rel);
      activeHazards.push(...hazards);
      continue;
    }
    const hasMutatingMethod = new RegExp(`\\.(?:${INPLACE_METHOD_RE_SRC})\\s*\\(`).test(text);
    if (hasMutatingMethod && SNAPSHOT_OR_ROLLBACK_RE.test(text)) {
      flaggedFiles.push(rel);
    }
  }
  if (flaggedFiles.length === 0) return null;

  const verificationTexts = collectTestAndWorkbenchTexts(cwd, workbenchDir);
  if (hasRetainedCallerReferenceTest(verificationTexts)) return null;

  const whereHint = workbenchDir
    ? `in your test suite or a standalone probe in \`${workbenchDir}\``
    : 'in your test suite';
  const hazardLine =
    activeHazards.length > 0
      ? ` Active source hazard: ${activeHazards[0].filePath}:L${activeHazards[0].ingressLine} (\`${activeHazards[0].extExpr}\` -> \`${activeHazards[0].target}\` mutated at L${activeHazards[0].mutationLine}).`
      : '';

  return {
    key: `caller-ref:${flaggedFiles.sort().join(',')}`,
    text: `[Caller-frame reference check] Passing tests exercise ${flaggedFiles.slice(0, 3).join(', ')}, but no test retains an external caller-owned array/collection/object reference across the operation or rollback and verifies both its identity and contents afterward.${hazardLine} Add a check ${whereHint} holding \`const callerRef = [...]\` across the call/rollback and asserting \`assert.deepStrictEqual(callerRef, expectedOriginal)\`.`,
  };
}
