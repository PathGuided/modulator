// $0-LLM (<3ms) Reynolds Caller-Frame Ownership & Retained-Reference Witness Guard.
//
// Targets the cross-model "Pointer-Rebind Illusion of Rollback" where stateful objects,
// option parsers, or transaction scopes:
//   1. detach `DEFAULT_*` constants (`opts.items ?? [...DEFAULT_ITEMS]`) yet bind
//      caller-supplied arrays/collections/objects by direct reference (`opts.items`),
//   2. mutate the bound collection in place (`.push`, `.splice`, `.sort`, `.set`, `.add`, ...), and
//   3. implement `snapshot()` / `restore()` / `rollback()` / `reset()` by rebinding the
//      internal field pointer (`this.items = savedItems`), restoring internal state while
//      leaving the caller's externally owned collection permanently mutated.
//
// Provides two composable $0-LLM mechanisms:
//   - Post-edit source hazard slice (`evaluateCallerFrameEdit`) pinpointing the exact
//     uncloned external ingress line, in-place mutation line, and pointer-rebind restore line.
//   - Post-test / pre-finish retained-reference witness check (`evaluateCallerFrameTestRun`
//     & `evaluateCallerFrameFinishGate`) detecting test suites that check only internal
//     callee getters or `DEFAULT_*` identity without retaining an external caller reference
//     across the mutating/rollback operation and asserting its identity and contents afterward.

const SOURCE_FILE_RE = /^src\/.+\.[cm]?[jt]sx?$/i;
const TEST_FILE_RE = /^(?:tests?|__tests__)\/.+\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const OUT_PARAM_NAME_RE = /^(?:out|dest|sink|targetBuf|outputBuf|into)[A-Z_]|^(?:out|dest|sink)$/i;
const OUT_FN_NAME_RE = /\b(?:writeInto|appendTo|drainInto|copyInto|fillBuffer)\s*\(/;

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

const CONTROL_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'throw']);

function splitTopLevelValueBranches(rhsExpr) {
  const s = String(rhsExpr ?? '').trim().replace(/;$/, '').trim();
  if (!s) return [];
  // Strip balanced outer parentheses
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

  // Scan top-level `? :`, `??`, and `||`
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
 * Determine whether every value-producing branch of `rhsExpr` that yields `extExpr`
 * detaches it into a fresh container rather than passing the caller's live reference through.
 */
export function isExternalBranchDetached(rhsExpr, extExpr) {
  const branches = splitTopLevelValueBranches(rhsExpr);
  const extNorm = extExpr.replace(/\?\./g, '.');
  for (const br of branches) {
    const normBr = br.replace(/\?\./g, '.').trim();
    if (normBr === extNorm) {
      return false;
    }
  }
  return true;
}

/**
 * Scan a non-test JS/TS source file for uncloned external ingress bindings (or direct
 * caller parameters) that are subsequently mutated in place (and optionally pointer-rebound
 * during restore/rollback/reset).
 */
export function detectCallerFrameMutationHazards(filePath, content) {
  if (!SOURCE_FILE_RE.test(filePath)) return [];
  if (OUT_FN_NAME_RE.test(content)) return [];

  const lines = String(content ?? '').split(/\r?\n/);
  const cleanLines = lines.map(stripLineComment);

  // Collect function/method/constructor parameter names (excluding inline iteration callbacks and explicit `out`/`dest` sinks).
  const paramNames = new Set();
  const fnHeaderRe = /(?:^\s*(?:export\s+)?(?:async\s+)?function\s+[A-Za-z_$][\w$]*|^\s*(?:async\s+)?([A-Za-z_$][\w$]*))\s*\(([^)]*)\)\s*\{|(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*(?:async\s*)?\(([^)]*)\)\s*=>/gm;
  let fm;
  while ((fm = fnHeaderRe.exec(content)) !== null) {
    const methodName = fm[1];
    if (methodName && CONTROL_KEYWORDS.has(methodName)) continue;
    const rawParams = fm[2] ?? fm[3] ?? '';
    for (const part of rawParams.split(',')) {
      const cleaned = part.trim().replace(/^\.\.\./, '').split('=')[0].trim();
      if (!cleaned) continue;
      if (cleaned.startsWith('{')) {
        const inner = cleaned.replace(/^\{|\}$/g, '');
        for (const field of inner.split(',')) {
          const kv = field.trim().split(':');
          const local = (kv[1] ?? kv[0]).trim().split('=')[0].trim();
          if (/^[A-Za-z_$][\w$]*$/.test(local) && !OUT_PARAM_NAME_RE.test(local)) {
            paramNames.add(local);
          }
        }
      } else if (/^[A-Za-z_$][\w$]*$/.test(cleaned) && !OUT_PARAM_NAME_RE.test(cleaned)) {
        paramNames.add(cleaned);
      }
    }
  }
  if (paramNames.size === 0) return [];

  // Step 1: Locate uncloned ingress bindings `this.field = ...param...` or `const local = ...param...`
  const ingressBindings = [];
  for (let idx = 0; idx < cleanLines.length; idx += 1) {
    let stmt = cleanLines[idx].trim();
    if (!stmt) continue;

    // Join multi-line ternary / coalescing expressions (`? ... : ...`) spanning up to 4 lines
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

    const assignM = /^(?:((?:this|[A-Za-z_$][\w$]*)\.[A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*))\s*=\s*(.+?);?$/.exec(stmt);
    if (!assignM) continue;
    const target = assignM[1] ?? assignM[2];
    const rhs = assignM[3];

    const branches = splitTopLevelValueBranches(rhs);
    for (const p of paramNames) {
      const pEsc = escapeRe(p);
      const rawBranchRe = new RegExp(`^(${pEsc}(?:(?:\\?\\.|\\.)[A-Za-z_$][\\w$]*)?)$`);
      const leakedBranch = branches.find((br) => rawBranchRe.test(br.trim()));
      if (!leakedBranch) continue;
      const extExpr = leakedBranch.trim().replace(/\?\./g, '.');
      if (/\.(?:id|name|mode|kind|type|limit|max\w*|min\w*|timeout\w*|strict|enabled|flag|count|index|offset|ttl|separator|delimiter|table|role|step|depth|entityId|startStep|allowCredentials)$/i.test(extExpr)) {
        continue;
      }

      ingressBindings.push({
        target,
        extExpr,
        ingressLine: idx + 1,
        ingressCode: lines[idx].trim(),
      });
      break;
    }
  }

  const hazards = [];
  const recordedKeys = new Set();

  // Step 2: Check whether any bound `target` (or local alias `const arr = this.field`) is mutated in place,
  // and whether internal state is pointer-rebound during snapshot/restore/rollback/reset.
  for (const bind of ingressBindings) {
    const targets = new Set([bind.target]);
    const tEsc = escapeRe(bind.target);
    const aliasRe = new RegExp(`\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*${tEsc}\\b`);
    for (const ln of cleanLines) {
      const am = aliasRe.exec(ln);
      if (am) targets.add(am[1]);
    }

    let mutationLine = null;
    let mutationOp = null;
    let rebindLine = null;

    for (let idx = 0; idx < cleanLines.length; idx += 1) {
      if (idx + 1 === bind.ingressLine) continue;
      const ln = cleanLines[idx];
      for (const t of targets) {
        const te = escapeRe(t);
        const mutM = new RegExp(`\\b${te}(?:\\.[A-Za-z_$][\\w$]*)?\\s*\\.\\s*(${INPLACE_METHOD_RE_SRC})\\s*\\(`).exec(ln);
        const assignMutM = new RegExp(`\\bObject\\.assign\\s*\\(\\s*${te}\\b|\\b${te}\\s*\\[[^\\]]+\\]\\s*=[^=]`).exec(ln);
        if (!mutationLine && (mutM || assignMutM)) {
          mutationLine = idx + 1;
          mutationOp = mutM ? `.${mutM[1]}()` : 'in-place property/index write';
        }
      }
      if (
        !rebindLine &&
        bind.target.includes('.') &&
        idx + 1 > bind.ingressLine &&
        new RegExp(`^\\s*${tEsc}\\s*=\\s*[^=]`).test(ln)
      ) {
        rebindLine = idx + 1;
      }
    }

    if (mutationLine !== null) {
      const key = `${bind.target}:${bind.extExpr}`;
      if (!recordedKeys.has(key)) {
        recordedKeys.add(key);
        hazards.push({
          filePath,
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

  // Step 3: Also catch direct in-place mutation of caller parameters (`events.sort(...)`, `opts.items.push(...)`)
  for (let idx = 0; idx < cleanLines.length; idx += 1) {
    const ln = cleanLines[idx];
    for (const p of paramNames) {
      if (p === 'this' || p === 'state' || p === 'self') continue;
      const pe = escapeRe(p);
      const directMutM = new RegExp(`\\b(${pe}(?:\\.[A-Za-z_$][\\w$]*)?)\\s*\\.\\s*(${INPLACE_METHOD_RE_SRC})\\s*\\(`).exec(ln);
      if (directMutM) {
        const extExpr = directMutM[1];
        const key = `${extExpr}:${extExpr}`;
        if (!recordedKeys.has(key)) {
          recordedKeys.add(key);
          hazards.push({
            filePath,
            target: extExpr,
            extExpr,
            ingressLine: idx + 1,
            mutationLine: idx + 1,
            mutationOp: `.${directMutM[2]}()`,
            rebindLine: null,
          });
        }
      }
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
 * Check whether at least one non-baseline test in `workspaceFiles` retains an external
 * caller-owned collection/object variable across an SUT invocation and asserts on that
 * retained external variable afterward.
 */
export function hasRetainedCallerReferenceTest(workspaceFiles, protectedPaths = []) {
  const protectedSet = new Set(protectedPaths);
  const nonSutPrefixes = /^(?:assert(?:\.|$)|expect$|console(?:\.|$)|test$|it$|describe$|structuredClone$|Array\.|Object\.|JSON\.)/;

  for (const [filePath, content] of Object.entries(workspaceFiles ?? {})) {
    if (!TEST_FILE_RE.test(filePath) || protectedSet.has(filePath)) continue;
    const clean = String(content ?? '')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\r\n]*/g, ' ');

    const calls = extractBalancedCalls(clean);
    const declRe = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\[|\{|new\s+(?:Map|Set|Array)\s*\(|Array\.from\s*\()/g;
    let dm;
    while ((dm = declRe.exec(clean)) !== null) {
      const varName = dm[1];
      const declPos = dm.index;
      const vRe = new RegExp(`\\b${escapeRe(varName)}\\b`);

      // Also track 1-hop wrapper config objects (`const opts = { items: callerItems }`)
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

export function evaluateCallerFrameEdit({ path, content, workspaceFiles, arm, deliveredKeys }) {
  if (arm !== 'reynolds-caller-frame-advisory' && arm !== 'reynolds-caller-frame-witness-gate') {
    return { triggered: false, hazards: [], note: null };
  }
  // Scan the edited file first, plus any sibling `src/` module in the same domain folder
  // so cross-module snapshot helpers surface the paired ingress-aliasing hazard once.
  const dirPrefix = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
  const candidateEntries = [[path, content]];
  if (workspaceFiles && dirPrefix.startsWith('src/')) {
    for (const [p, c] of Object.entries(workspaceFiles)) {
      if (p !== path && p.startsWith(dirPrefix)) candidateEntries.push([p, c]);
    }
  }

  const hazards = candidateEntries.flatMap(([p, c]) => detectCallerFrameMutationHazards(p, c));
  const fresh = hazards.filter((h) => {
    const key = `${h.filePath}:${h.target}:${h.extExpr}`;
    if (deliveredKeys?.has(key)) return false;
    deliveredKeys?.add(key);
    return true;
  });
  if (fresh.length === 0) return { triggered: false, hazards: [], note: null };

  const lines = [
    '[modulator: caller-frame-ownership] Potential caller-owned reference aliasing across in-place mutation:',
    ...fresh.slice(0, 2).map((h) => {
      const rebindClause = h.rebindLine
        ? ` Line L${h.rebindLine} later rebinds \`${h.target}\` on restore/reset, which restores internal state while leaving the caller's \`${h.extExpr}\` reference mutated.`
        : '';
      return `- ${h.filePath}:L${h.ingressLine} binds external \`${h.extExpr}\` without detaching it, and L${h.mutationLine} mutates \`${h.target}\` via \`${h.mutationOp}\`.${rebindClause}`;
    }),
    'Detach externally supplied arrays/maps/sets/objects at ingress (or copy-on-write before mutating) so internal mutations and rollbacks never alter caller-held references.',
  ];
  return { triggered: true, hazards: fresh, note: lines.join('\n') };
}

export function evaluateCallerFrameTestRun({ exitCode, stdout, workspaceFiles, protectedPaths, arm, remindedState }) {
  if (arm !== 'reynolds-caller-frame-advisory' && arm !== 'reynolds-caller-frame-witness-gate') {
    return { triggered: false, note: null };
  }
  if (exitCode !== 0 || /(?:^|\n)\s*(?:✖|not ok\s+\d+|ℹ\s+fail\s+[1-9])/m.test(String(stdout ?? ''))) {
    return { triggered: false, note: null };
  }
  if (hasRetainedCallerReferenceTest(workspaceFiles, protectedPaths)) {
    return { triggered: false, note: null };
  }
  if (remindedState?.testReminded) {
    return { triggered: false, note: null };
  }
  if (remindedState) remindedState.testReminded = true;
  return {
    triggered: true,
    note:
      '[modulator: unverified-caller-reference] Passing tests verify internal state or defaults, but no test retains an external caller-owned collection/object reference across the operation/rollback and checks both its identity and contents afterward.',
  };
}

export function evaluateCallerFrameFinishGate({ workspaceFiles, protectedPaths, arm, gateState }) {
  if (arm !== 'reynolds-caller-frame-witness-gate') {
    return { hold: false, reason: null };
  }
  if (gateState?.heldOnce) {
    return { hold: false, reason: null };
  }
  const allHazards = Object.entries(workspaceFiles ?? {}).flatMap(([p, c]) =>
    detectCallerFrameMutationHazards(p, c),
  );
  const hasRetainedWitness = hasRetainedCallerReferenceTest(workspaceFiles, protectedPaths);
  if (hasRetainedWitness && allHazards.length === 0) {
    return { hold: false, reason: null };
  }
  if (gateState) gateState.heldOnce = true;

  const reasons = [];
  if (allHazards.length > 0) {
    const h = allHazards[0];
    reasons.push(
      `Source hazard remains at ${h.filePath}:L${h.ingressLine} (\`${h.extExpr}\` -> \`${h.target}\` mutated at L${h.mutationLine}${h.rebindLine ? `, pointer-rebound at L${h.rebindLine}` : ''}).`,
    );
  }
  if (!hasRetainedWitness) {
    reasons.push(
      'Add an executable test that retains an external caller-owned array/collection reference (`const callerRef = [...]`), exercises the mutating and rollback/reset path, and asserts `callerRef` keeps its original identity and unmutated contents, then re-run `node --test`.',
    );
  }
  return {
    hold: true,
    reason: `[modulator: caller-frame-witness-hold] Finish held once for caller-reference isolation verification:\n${reasons.map((r) => `- ${r}`).join('\n')}`,
  };
}
