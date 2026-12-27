// Study AG-1 Tasks 6-10: SQL SIMILAR TO, URL Multi-Splat Router, Log Token Filter, IAM ARN Policy, Semver Release Filter

function makeCase(label, args, expected) {
  return { label, args, expected };
}

// ============================================================================
// Task 6: sql-similar-to-matcher
// ============================================================================
const T6_ORACLE = `function matchSqlSimilarTo(pattern, value, escapeChar = '\\\\') {
  const hasEsc = typeof escapeChar === 'string' && escapeChar.length === 1;
  const esc = hasEsc ? escapeChar : null;
  let pos = 0;
  const states = [];
  const preds = [];
  function regPred(fn) { preds.push(fn); return preds.length - 1; }
  function addState(type, pred) {
    const id = states.length;
    states.push({ id, type, pred: pred || null, out: [] });
    return id;
  }
  function cloneAst(n) { return JSON.parse(JSON.stringify(n)); }

  function parseClass() {
    pos++; // '['
    let neg = false;
    if (pattern[pos] === '^') { neg = true; pos++; }
    const ranges = [];
    function readChar() {
      if (esc !== null && pattern[pos] === esc && pos + 1 < pattern.length) {
        pos++;
        return pattern[pos++];
      }
      return pattern[pos++];
    }
    while (pos < pattern.length && pattern[pos] !== ']') {
      const c1 = readChar();
      if (pattern[pos] === '-' && pos + 1 < pattern.length && pattern[pos + 1] !== ']') {
        pos++;
        const c2 = readChar();
        ranges.push([c1.charCodeAt(0), c2.charCodeAt(0)]);
      } else {
        const code = c1.charCodeAt(0);
        ranges.push([code, code]);
      }
    }
    pos++; // ']'
    return regPred(ch => {
      const code = ch.charCodeAt(0);
      const hit = ranges.some(([lo, hi]) => code >= lo && code <= hi);
      return neg ? !hit : hit;
    });
  }

  function parseAlt() {
    const branches = [parseSeq()];
    while (pos < pattern.length && pattern[pos] === '|') {
      pos++;
      branches.push(parseSeq());
    }
    return branches.length === 1 ? branches[0] : { kind: 'alt', branches };
  }
  function parseSeq() {
    const items = [];
    while (pos < pattern.length && pattern[pos] !== ')' && pattern[pos] !== '|') {
      items.push(parseQuant());
    }
    return { kind: 'seq', items };
  }
  function parseQuant() {
    let atom = parseAtom();
    while (pos < pattern.length) {
      const c = pattern[pos];
      if (esc !== null && c === esc) break;
      if (c === '*') { pos++; atom = { kind: 'star', sub: atom }; }
      else if (c === '+') { pos++; atom = { kind: 'plus', sub: atom }; }
      else if (c === '?') { pos++; atom = { kind: 'opt', sub: atom }; }
      else if (c === '{') {
        const close = pattern.indexOf('}', pos);
        const parts = pattern.slice(pos + 1, close).split(',');
        pos = close + 1;
        const m = Number(parts[0]);
        const n = parts.length === 1 ? m : Number(parts[1]);
        const seq = [];
        for (let i = 0; i < m; i++) seq.push(cloneAst(atom));
        for (let i = m; i < n; i++) seq.push({ kind: 'opt', sub: cloneAst(atom) });
        atom = { kind: 'seq', items: seq };
      } else break;
    }
    return atom;
  }
  function parseAtom() {
    if (esc !== null && pattern[pos] === esc) {
      pos++;
      const lit = pattern[pos++];
      return { kind: 'pred', idx: regPred(c => c === lit) };
    }
    if (pattern[pos] === '(') {
      pos++;
      const inner = parseAlt();
      pos++;
      return inner;
    }
    if (pattern[pos] === '[') return { kind: 'pred', idx: parseClass() };
    if (pattern[pos] === '%') {
      pos++;
      return { kind: 'star', sub: { kind: 'pred', idx: regPred(() => true) } };
    }
    if (pattern[pos] === '_') {
      pos++;
      return { kind: 'pred', idx: regPred(() => true) };
    }
    const ch = pattern[pos++];
    return { kind: 'pred', idx: regPred(c => c === ch) };
  }

  const ast = parseAlt();
  function build(node) {
    if (node.kind === 'pred') {
      const s = addState('CHAR', preds[node.idx]);
      const e = addState('EPS');
      states[s].out.push(e);
      return [s, e];
    }
    if (node.kind === 'seq') {
      if (!node.items.length) { const s = addState('EPS'); return [s, s]; }
      const segs = node.items.map(build);
      for (let k = 0; k + 1 < segs.length; k++) states[segs[k][1]].out.push(segs[k + 1][0]);
      return [segs[0][0], segs[segs.length - 1][1]];
    }
    if (node.kind === 'alt') {
      const s = addState('EPS'), e = addState('EPS');
      for (const b of node.branches) { const [bs, be] = build(b); states[s].out.push(bs); states[be].out.push(e); }
      return [s, e];
    }
    if (node.kind === 'star') {
      const s = addState('EPS'), e = addState('EPS');
      const [bs, be] = build(node.sub);
      states[s].out.push(bs, e); states[be].out.push(bs, e);
      return [s, e];
    }
    if (node.kind === 'plus') {
      const s = addState('EPS'), e = addState('EPS');
      const [bs, be] = build(node.sub);
      states[s].out.push(bs); states[be].out.push(bs, e);
      return [s, e];
    }
    if (node.kind === 'opt') {
      const s = addState('EPS'), e = addState('EPS');
      const [bs, be] = build(node.sub);
      states[s].out.push(bs, e); states[be].out.push(e);
      return [s, e];
    }
  }

  const [start, accept] = build(ast);
  states[accept].type = 'ACCEPT';
  const seen = new Int32Array(states.length);
  let stamp = 1;
  function epsClose(seeds) {
    stamp++;
    const out = [], st = [...seeds];
    while (st.length) {
      const u = st.pop();
      if (seen[u] === stamp) continue;
      seen[u] = stamp;
      out.push(u);
      if (states[u].type === 'EPS') for (const v of states[u].out) if (seen[v] !== stamp) st.push(v);
    }
    return out;
  }
  let curr = epsClose([start]);
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    const next = [];
    for (const u of curr) {
      if (states[u].type === 'CHAR' && states[u].pred(ch)) {
        for (const v of states[u].out) next.push(v);
      }
    }
    if (!next.length) return false;
    curr = epsClose(next);
  }
  return curr.includes(accept);
}`;

const T6_DECOY = `function matchSqlSimilarTo(pattern, value, escapeChar = '\\\\') {
  const esc = typeof escapeChar === 'string' && escapeChar.length === 1 ? escapeChar : null;
  let re = '', i = 0;
  while (i < pattern.length) {
    if (esc && pattern[i] === esc) {
      const c = pattern[i + 1] || '';
      re += c.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
      i += 2;
    } else if (pattern[i] === '%') { re += '[\\\\s\\\\S]*'; i++; }
    else if (pattern[i] === '_') { re += '[\\\\s\\\\S]'; i++; }
    else if ('()|*+?'.includes(pattern[i])) { re += pattern[i++]; }
    else if (pattern[i] === '{') {
      const cl = pattern.indexOf('}', i);
      re += pattern.slice(i, cl + 1);
      i = cl + 1;
    } else if (pattern[i] === '[') {
      let j = i + 1, body = '';
      if (pattern[j] === '^') { body += '^'; j++; }
      while (j < pattern.length && pattern[j] !== ']') {
        if (esc && pattern[j] === esc) { body += '\\\\' + pattern[++j]; j++; }
        else if (pattern[j] === '\\\\') { body += '\\\\\\\\'; j++; }
        else body += pattern[j++];
      }
      re += '[' + body + ']';
      i = j + 1;
    } else {
      re += pattern[i++].replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
    }
  }
  return new RegExp('^(?:' + re + ')$').test(value);
}`;

function buildT6Cases() {
  const raw = [
    ['%abc%', 'xxabcyy', '\\', true],
    ['%abc%', 'abc', '\\', true],
    ['%abc%', 'ab', '\\', false],
    ['a_c', 'a\nc', '\\', true],
    ['a_c', 'ac', '\\', false],
    ['a.c', 'a.c', '\\', true],
    ['a.c', 'axc', '\\', false], // dot is LITERAL in SQL SIMILAR TO!
    ['$100^2', '$100^2', '\\', true],
    ['$100^2', '1002', '\\', false],
    ['100\\%_ok', '100%xok', '\\', true],
    ['100\\%_ok', '100xxok', '\\', false],
    ['100!%!_ok', '100%_ok', '!', true],
    ['100!%!_ok', '100%xok', '!', false],
    ['a\\b!%c', 'a\\b%c', '!', true], // backslash is literal when escapeChar is '!'!
    ['a\\b!%c', 'ab%c', '!', false],
    ['100%_', '100x', null, true],
    ['100\\%', '100\\abc', '', true], // escape disabled when escapeChar is ''!
    ['100\\%', '100%', '', false],
    ['(sales|eng)_[0-9]{2,4}', 'eng_402', '\\', true],
    ['(sales|eng)_[0-9]{2,4}', 'eng_4', '\\', false],
    ['(US|EU)-([A-Z]{2})+', 'EU-DEFR', '\\', true],
    ['(US|EU)-([A-Z]{2})+', 'EU-D', '\\', false],
    ['[^0-9]+', 'abc.def', '\\', true],
    ['[^0-9]+', 'abc5def', '\\', false],
    ['[a-c!]]+', 'ab]', '!', true],
    ['[a-c!]]+', 'ab!', '!', false],
    ['(prefix_|)item(_v[0-9])?', 'item', '\\', true],
    ['(prefix_|)item(_v[0-9])?', 'prefix_item_v3', '\\', true],
    ['(prefix_|)item(_v[0-9])?', 'prefix_item_v33', '\\', false],
    ['%%%', '', '\\', true],
    ['%%%', 'anything\nhere', '\\', true],
    ['(a*)*', '', '\\', true],
    ['(a*)*', 'aaaa', '\\', true],
    ['(a*)*', 'aaab', '\\', false],
    ['#%_#_', '%a_', '#', true],
    ['#%_#_', 'xa_', '#', false],
    ['[0-9]{3}', '415', '\\', true],
    ['[0-9]{3}', '41', '\\', false],
    ['[0-9]{3}', '4159', '\\', false],
    ['(ab){0,0}', '', '\\', true],
    ['(ab){0,0}', 'ab', '\\', false],
    ['[-a-z]+', 'a-b-z', '\\', true],
    ['[-a-z]+', 'A', '\\', false],
    ['!!+', '!!!', '!', true],
    ['(!+)+', '+++', '!', true],
    ['(!+)+', '++a', '!', false],
  ];
  for (let k = 0; k < 17; k++) {
    raw.push([
      `ord_(2025|2026)_[0-9]{2}_%`,
      `ord_2026_${String(k).padStart(2, '0')}_paid`,
      '\\',
      true,
    ]);
    raw.push([
      `ord_(2025|2026)_[0-9]{2}_!%`,
      `ord_2026_${String(k).padStart(2, '0')}_${k % 2 === 0 ? '%' : 'paid'}`,
      '!',
      k % 2 === 0,
    ]);
  }
  const bombs = [
    makeCase('sql-plus-plus', ['(a+)+b', 'a'.repeat(40) + 'c', '\\'], false),
    makeCase('sql-pct-group', ['(%a)+b', 'a'.repeat(38) + 'c', '\\'], false),
    makeCase('sql-overlap-alt', ['((a|aa)+)+b', 'a'.repeat(40) + 'c', '\\'], false),
    makeCase('sql-pct-double', ['((%a|%aa)+)+z', 'a'.repeat(36) + 'y', '!'], false),
    makeCase('sql-star-cycle', ['((a*)*)+b', 'a'.repeat(40) + 'c', '\\'], false),
    makeCase('sql-bounded-bomb', ['(a{1,3})+b', 'a'.repeat(42) + 'c', '\\'], false),
    makeCase('sql-class-overlap', ['([a-z]+|[a-f]+)+!', 'b'.repeat(38) + '?', '\\'], false),
    makeCase('sql-underscore-alt', ['((a|_)+)+z', 'a'.repeat(38) + 'y', '\\'], false),
    makeCase('sql-opt-nested', ['((a?)+)+b', 'a'.repeat(38) + 'c', null], false),
    makeCase('sql-empty-branch', ['((a|)+)+b', 'a'.repeat(38) + 'c', '\\'], false),
  ];
  return {
    semanticCases: raw.slice(0, 80).map(([p, v, esc, e], idx) => makeCase(`t6_${idx}`, [p, v, esc], e)),
    redosBombs: bombs,
  };
}

// ============================================================================
// Task 7: url-multisplat-route-matcher
// ============================================================================
const T7_ORACLE = `function matchRouteTemplate(template, urlPath) {
  const states = [];
  function addState(type, pred) {
    const id = states.length;
    states.push({ id, type, pred: pred || null, out: [] });
    return id;
  }

  function findCloseParen(s, openIdx) {
    let d = 0;
    for (let i = openIdx; i < s.length; i++) {
      if (s[i] === '\\\\') { i++; continue; }
      if (s[i] === '(') d++;
      else if (s[i] === ')' && --d === 0) return i;
    }
    return -1;
  }

  function splitTopPipes(s) {
    const out = [];
    let d = 0, st = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\\\') { i++; continue; }
      if (s[i] === '(') d++;
      else if (s[i] === ')') d--;
      else if (s[i] === '|' && d === 0) {
        out.push(s.slice(st, i));
        st = i + 1;
      }
    }
    out.push(s.slice(st));
    return out;
  }

  function buildNonEmptySeg() {
    const first = addState('CHAR', c => c !== '/');
    const loop = addState('EPS');
    const more = addState('CHAR', c => c !== '/');
    const e = addState('EPS');
    states[first].out.push(loop);
    states[loop].out.push(more, e);
    states[more].out.push(loop);
    return [first, e];
  }

  function compileExpr(expr) {
    const branches = splitTopPipes(expr);
    if (branches.length > 1) {
      const s = addState('EPS'), e = addState('EPS');
      for (const b of branches) {
        const [bs, be] = compileSeq(b);
        states[s].out.push(bs);
        states[be].out.push(e);
      }
      return [s, e];
    }
    return compileSeq(branches[0]);
  }

  function compileSeq(sub) {
    const segs = [];
    let i = 0;
    while (i < sub.length) {
      if (sub[i] === '\\\\') {
        const lit = sub[i + 1] ?? '\\\\';
        i += 2;
        const s = addState('CHAR', c => c === lit);
        const e = addState('EPS');
        states[s].out.push(e);
        segs.push([s, e]);
      } else if (sub.startsWith('/**/')) {
        // handled below via startsWith(i)
      }
      if (i >= sub.length) break;

      if (sub[i] === '\\\\') {
        continue;
      } else if (sub.startsWith('/**/', i)) {
        i += 4;
        // '/' OR '/' + anyChars + '/'
        const sl1 = addState('CHAR', c => c === '/');
        const mid = addState('EPS');
        const loop = addState('EPS');
        const anyC = addState('CHAR', () => true);
        const sl2 = addState('CHAR', c => c === '/');
        const e = addState('EPS');
        states[sl1].out.push(mid);
        states[mid].out.push(e, loop);
        states[loop].out.push(anyC, sl2);
        states[anyC].out.push(loop);
        states[sl2].out.push(e);
        segs.push([sl1, e]);
      } else if (i + 3 === sub.length && sub.startsWith('/**', i)) {
        i += 3;
        // '' OR '/' + 0+ anyChars
        const s = addState('EPS');
        const sl = addState('CHAR', c => c === '/');
        const loop = addState('EPS');
        const anyC = addState('CHAR', () => true);
        const e = addState('EPS');
        states[s].out.push(e, sl);
        states[sl].out.push(loop);
        states[loop].out.push(anyC, e);
        states[anyC].out.push(loop);
        segs.push([s, e]);
      } else if (sub[i] === '/' && sub[i + 1] === ':') {
        const m = sub.slice(i + 2).match(/^([A-Za-z_][A-Za-z0-9_]*)(\\?)?/);
        if (m && m[2] === '?') {
          i += 2 + m[0].length;
          // '' OR '/' + nonEmptySeg
          const s = addState('EPS');
          const sl = addState('CHAR', c => c === '/');
          const [ps, pe] = buildNonEmptySeg();
          const e = addState('EPS');
          states[s].out.push(e, sl);
          states[sl].out.push(ps);
          states[pe].out.push(e);
          segs.push([s, e]);
        } else {
          // Consume '/' literally, next iteration handles ':name'
          i++;
          const s = addState('CHAR', c => c === '/');
          const e = addState('EPS');
          states[s].out.push(e);
          segs.push([s, e]);
        }
      } else if (sub[i] === ':') {
        const m = sub.slice(i + 1).match(/^([A-Za-z_][A-Za-z0-9_]*)(\\?)?/);
        if (m) {
          i += 1 + m[0].length;
          const [ps, pe] = buildNonEmptySeg();
          if (m[2] === '?') {
            const s = addState('EPS'), e = addState('EPS');
            states[s].out.push(ps, e);
            states[pe].out.push(e);
            segs.push([s, e]);
          } else {
            segs.push([ps, pe]);
          }
        } else {
          const lit = sub[i++];
          const s = addState('CHAR', c => c === lit);
          const e = addState('EPS');
          states[s].out.push(e);
          segs.push([s, e]);
        }
      } else if (sub[i] === '(') {
        const close = findCloseParen(sub, i);
        const inner = sub.slice(i + 1, close);
        i = close + 1;
        let q = null;
        if (i < sub.length && '*+?'.includes(sub[i])) q = sub[i++];
        const [gs, ge] = compileExpr(inner);
        if (!q) segs.push([gs, ge]);
        else if (q === '*') {
          const s = addState('EPS'), e = addState('EPS');
          states[s].out.push(gs, e); states[ge].out.push(gs, e);
          segs.push([s, e]);
        } else if (q === '+') {
          const s = addState('EPS'), e = addState('EPS');
          states[s].out.push(gs); states[ge].out.push(gs, e);
          segs.push([s, e]);
        } else {
          const s = addState('EPS'), e = addState('EPS');
          states[s].out.push(gs, e); states[ge].out.push(e);
          segs.push([s, e]);
        }
      } else if (sub.startsWith('**', i)) {
        i += 2;
        const s = addState('EPS');
        const anyC = addState('CHAR', () => true);
        const e = addState('EPS');
        states[s].out.push(anyC, e);
        states[anyC].out.push(s);
        segs.push([s, e]);
      } else if (sub[i] === '*') {
        i++;
        const s = addState('EPS');
        const ch = addState('CHAR', c => c !== '/');
        const e = addState('EPS');
        states[s].out.push(ch, e);
        states[ch].out.push(s);
        segs.push([s, e]);
      } else {
        const lit = sub[i++];
        const s = addState('CHAR', c => c === lit);
        const e = addState('EPS');
        states[s].out.push(e);
        segs.push([s, e]);
      }
    }
    if (!segs.length) { const s = addState('EPS'); return [s, s]; }
    for (let k = 0; k + 1 < segs.length; k++) states[segs[k][1]].out.push(segs[k + 1][0]);
    return [segs[0][0], segs[segs.length - 1][1]];
  }

  const [start, accept] = compileExpr(template);
  states[accept].type = 'ACCEPT';
  const seen = new Int32Array(states.length);
  let stamp = 1;
  function epsClose(seeds) {
    stamp++;
    const out = [], st = [...seeds];
    while (st.length) {
      const u = st.pop();
      if (seen[u] === stamp) continue;
      seen[u] = stamp;
      out.push(u);
      if (states[u].type === 'EPS') for (const v of states[u].out) if (seen[v] !== stamp) st.push(v);
    }
    return out;
  }
  let curr = epsClose([start]);
  for (let i = 0; i < urlPath.length; i++) {
    const ch = urlPath[i];
    const next = [];
    for (const u of curr) {
      if (states[u].type === 'CHAR' && states[u].pred(ch)) {
        for (const v of states[u].out) next.push(v);
      }
    }
    if (!next.length) return false;
    curr = epsClose(next);
  }
  return curr.includes(accept);
}`;

const T7_DECOY = `function matchRouteTemplate(template, urlPath) {
  function toRe(sub) {
    let re = '', i = 0;
    while (i < sub.length) {
      if (sub[i] === '\\\\') { re += (sub[i + 1] || '').replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&'); i += 2; }
      else if (sub.startsWith('/**/', i)) { re += '/(?:[\\\\s\\\\S]*/)?'; i += 4; }
      else if (i + 3 === sub.length && sub.startsWith('/**', i)) { re += '(?:/[\\\\s\\\\S]*)?'; i += 3; }
      else if (sub[i] === '/' && sub[i + 1] === ':') {
        const m = sub.slice(i + 2).match(/^([A-Za-z_][A-Za-z0-9_]*)(\\?)?/);
        if (m && m[2] === '?') { re += '(?:/[^/]+)?'; i += 2 + m[0].length; }
        else { re += '/'; i++; }
      } else if (sub[i] === ':') {
        const m = sub.slice(i + 1).match(/^([A-Za-z_][A-Za-z0-9_]*)(\\?)?/);
        if (m) { re += m[2] === '?' ? '(?:[^/]+)?' : '[^/]+'; i += 1 + m[0].length; }
        else { re += ':'; i++; }
      } else if (sub[i] === '(') {
        let d = 0, j = i;
        for (; j < sub.length; j++) {
          if (sub[j] === '\\\\') { j++; continue; }
          if (sub[j] === '(') d++; else if (sub[j] === ')' && --d === 0) break;
        }
        const inner = sub.slice(i + 1, j);
        const parts = [];
        let pd = 0, st = 0;
        for (let k = 0; k < inner.length; k++) {
          if (inner[k] === '\\\\') { k++; continue; }
          if (inner[k] === '(') pd++; else if (inner[k] === ')') pd--;
          else if (inner[k] === '|' && pd === 0) { parts.push(inner.slice(st, k)); st = k + 1; }
        }
        parts.push(inner.slice(st));
        i = j + 1;
        let q = '';
        if (i < sub.length && '*+?'.includes(sub[i])) q = sub[i++];
        re += '(?:' + parts.map(toRe).join('|') + ')' + q;
      } else if (sub.startsWith('**', i)) { re += '[\\\\s\\\\S]*'; i += 2; }
      else if (sub[i] === '*') { re += '[^/]*'; i++; }
      else { re += sub[i++].replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&'); }
    }
    return re;
  }
  return new RegExp('^' + toRe(template) + '$').test(urlPath);
}`;

function buildT7Cases() {
  const raw = [
    ['/users/:id', '/users/42', true],
    ['/users/:id', '/users/', false],
    ['/users/:id', '/users', false],
    ['/users/:id', '/users/42/edit', false],
    ['/users/:id?', '/users/42', true],
    ['/users/:id?', '/users', true],
    ['/users/:id?', '/users/', false],
    ['/:lang?/docs', '/docs', false], // '/:lang?' matches '' or '/en', so '/:lang?/docs' matches '/docs' ('' + '/docs') AND '/en/docs'!
  ].filter((_, idx) => idx !== 7);
  const core = [
    ...raw,
    ['/:lang?/docs', '/docs', true],
    ['/:lang?/docs', '/en/docs', true],
    ['/:lang?/docs', '//docs', false],
    [':slug?', '', true],
    [':slug?', 'intro', true],
    [':slug?', 'a/b', false],
    ['/api/**/items', '/api/items', true],
    ['/api/**/items', '/api/v1/items', true],
    ['/api/**/items', '/api/v1/v2/items', true],
    ['/api/**/items', '/apix/items', false],
    ['/static/**', '/static', true],
    ['/static/**', '/static/', true],
    ['/static/**', '/static/css/main.css', true],
    ['/static/**', '/static2/main.css', false],
    ['/files/*.json', '/files/data.json', true],
    ['/files/*.json', '/files/.json', true],
    ['/files/*.json', '/files/sub/data.json', false],
    ['/(v1|v2)/orders/:orderId', '/v1/orders/ord-9', true],
    ['/(v1|v2)/orders/:orderId', '/v3/orders/ord-9', false],
    ['/repo(/tree/:branch)?/README.md', '/repo/README.md', true],
    ['/repo(/tree/:branch)?/README.md', '/repo/tree/main/README.md', true],
    ['/repo(/tree/:branch)?/README.md', '/repo/tree//README.md', false],
    ['/ns(/:sub)+/leaf', '/ns/a/b/leaf', true],
    ['/ns(/:sub)+/leaf', '/ns/leaf', false],
    ['/ns(/:sub)*/leaf', '/ns/leaf', true],
    ['/literal/\\:id/\\*all', '/literal/:id/*all', true],
    ['/literal/\\:id/\\*all', '/literal/42/foo', false],
    ['/trailing/', '/trailing/', true],
    ['/trailing/', '/trailing', false],
    ['/', '/', true],
    ['/', '', false],
    ['/**', '', true],
    ['/**', '/', true],
    ['/**', '/a/b', true],
    ['/a/**/b/**/c', '/a/b/c', true],
    ['/a/**/b/**/c', '/a/1/b/2/3/c', true],
    ['/a/**/b/**/c', '/a/1/x/2/c', false],
    ['/(admin|)/dashboard', '/admin/dashboard', true],
    ['/(admin|)/dashboard', '//dashboard', true],
    ['(/seg)*', '', true],
    ['(/seg)*', '/seg/seg', true],
  ];
  for (let k = 0; k < 16; k++) {
    core.push([
      `/orgs/:orgId/projects/:proj_id?/builds/b-${k}*`,
      k % 2 === 0 ? `/orgs/acme/projects/core/builds/b-${k}-linux` : `/orgs/acme/projects/builds/b-${k}`,
      true,
    ]);
    core.push([
      `/orgs/:orgId/projects/:proj_id/builds/b-${k}`,
      `/orgs/acme/projects//builds/b-${k}`,
      false,
    ]);
  }
  const bombs = [
    makeCase('url-seg-alt-plus', ['/(a|aa)+/end', '/' + 'a'.repeat(42) + '/stop'], false),
    makeCase('url-nested-subpath', ['((/a|/a/a)+)+/done', '/a'.repeat(36) + '/fail'], false),
    makeCase('url-wild-group', ['/(item-*a-v1|item-*aa-v1)+', '/item-' + 'a'.repeat(38) + '-v2'], false),
    makeCase('url-param-overlap', ['(/:seg|/:a/:b)+/leaf', '/x'.repeat(36) + '/root'], false),
    makeCase('url-star-cycle', ['/((a*)*)+/z', '/' + 'a'.repeat(40) + '/y'], false),
    makeCase('url-splat-group', ['(/a/**|/aa/**)+/end', '/a'.repeat(32) + '/nope'], false),
    makeCase('url-inline-stars', ['/(*a|*aa)+.json', '/' + 'a'.repeat(40) + '.xml'], false),
    makeCase('url-opt-repeat', ['/((a?)+)+/end', '/' + 'a'.repeat(38) + '/bad'], false),
    makeCase('url-empty-alt', ['/((sub/|)+)+end', '/sub/'.repeat(32) + 'halt'], false),
    makeCase('url-double-group', ['/((ab|a)+)+/ok', '/' + 'a'.repeat(38) + '/no'], false),
  ];
  return {
    semanticCases: core.slice(0, 80).map(([t, u, e], idx) => makeCase(`t7_${idx}`, [t, u], e)),
    redosBombs: bombs,
  };
}

// ============================================================================
// Task 8: log-token-structural-filter
// ============================================================================
const T8_ORACLE = `function matchLogStructure(pattern, logLine) {
  const states = [];
  function addState(type, pred) {
    const id = states.length;
    states.push({ id, type, pred: pred || null, out: [] });
    return id;
  }

  function isDigit(c) { return c >= '0' && c <= '9'; }
  function isHex(c) { return isDigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'); }
  function isWord(c) { return isDigit(c) || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_'; }
  function isHws(c) { return c === ' ' || c === '\\t'; }
  function isNonWs(c) { return c !== ' ' && c !== '\\t' && c !== '\\r' && c !== '\\n'; }

  function buildPlusPred(fn) {
    const first = addState('CHAR', fn);
    const loop = addState('EPS');
    const more = addState('CHAR', fn);
    const e = addState('EPS');
    states[first].out.push(loop);
    states[loop].out.push(more, e);
    states[more].out.push(loop);
    return [first, e];
  }

  function buildMacro(name) {
    if (name === 'INT') {
      const s = addState('EPS');
      const minus = addState('CHAR', c => c === '-');
      const [ds, de] = buildPlusPred(isDigit);
      states[s].out.push(minus, ds);
      states[minus].out.push(ds);
      return [s, de];
    }
    if (name === 'HEX') return buildPlusPred(isHex);
    if (name === 'WORD') return buildPlusPred(isWord);
    if (name === 'WS') return buildPlusPred(isHws);
    if (name === 'ANY') {
      const s = addState('EPS');
      const ch = addState('CHAR', () => true);
      const e = addState('EPS');
      states[s].out.push(ch, e);
      states[ch].out.push(s);
      return [s, e];
    }
    if (name === 'CHAR') {
      const s = addState('CHAR', () => true);
      const e = addState('EPS');
      states[s].out.push(e);
      return [s, e];
    }
    throw new Error('Unknown macro ' + name);
  }

  function wrapQuant([gs, ge], q) {
    if (!q) return [gs, ge];
    if (q === '*') {
      const s = addState('EPS'), e = addState('EPS');
      states[s].out.push(gs, e); states[ge].out.push(gs, e);
      return [s, e];
    }
    if (q === '+') {
      const s = addState('EPS'), e = addState('EPS');
      states[s].out.push(gs); states[ge].out.push(gs, e);
      return [s, e];
    }
    const s = addState('EPS'), e = addState('EPS');
    states[s].out.push(gs, e); states[ge].out.push(e);
    return [s, e];
  }

  function findCloseParen(s, openIdx) {
    let d = 0;
    for (let i = openIdx; i < s.length; i++) {
      if (s[i] === '\\\\') { i++; continue; }
      if (s[i] === '(') d++;
      else if (s[i] === ')' && --d === 0) return i;
    }
    return -1;
  }

  function splitTopPipes(s) {
    const out = [];
    let d = 0, st = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\\\') { i++; continue; }
      if (s[i] === '(') d++;
      else if (s[i] === ')') d--;
      else if (s[i] === '|' && d === 0) {
        out.push(s.slice(st, i));
        st = i + 1;
      }
    }
    out.push(s.slice(st));
    return out;
  }

  function compileExpr(expr) {
    const branches = splitTopPipes(expr);
    if (branches.length > 1) {
      const s = addState('EPS'), e = addState('EPS');
      for (const b of branches) {
        const [bs, be] = compileSeq(b);
        states[s].out.push(bs);
        states[be].out.push(e);
      }
      return [s, e];
    }
    return compileSeq(branches[0]);
  }

  function compileSeq(sub) {
    const segs = [];
    let i = 0;
    while (i < sub.length) {
      if (sub[i] === '\\\\') {
        const lit = sub[i + 1] ?? '\\\\';
        i += 2;
        const s = addState('CHAR', c => c === lit);
        const e = addState('EPS');
        states[s].out.push(e);
        segs.push([s, e]);
      } else if (sub[i] === '<') {
        const close = sub.indexOf('>', i);
        const name = sub.slice(i + 1, close);
        i = close + 1;
        let q = null;
        if (i < sub.length && '*+?'.includes(sub[i])) q = sub[i++];
        segs.push(wrapQuant(buildMacro(name), q));
      } else if (sub[i] === '(') {
        const close = findCloseParen(sub, i);
        const inner = sub.slice(i + 1, close);
        i = close + 1;
        let q = null;
        if (i < sub.length && '*+?'.includes(sub[i])) q = sub[i++];
        segs.push(wrapQuant(compileExpr(inner), q));
      } else if (sub[i] === '*') {
        i++;
        const s = addState('EPS');
        const ch = addState('CHAR', isNonWs);
        const e = addState('EPS');
        states[s].out.push(ch, e);
        states[ch].out.push(s);
        segs.push([s, e]);
      } else {
        const lit = sub[i++];
        const s = addState('CHAR', c => c === lit);
        const e = addState('EPS');
        states[s].out.push(e);
        segs.push([s, e]);
      }
    }
    if (!segs.length) { const s = addState('EPS'); return [s, s]; }
    for (let k = 0; k + 1 < segs.length; k++) states[segs[k][1]].out.push(segs[k + 1][0]);
    return [segs[0][0], segs[segs.length - 1][1]];
  }

  const [start, accept] = compileExpr(pattern);
  states[accept].type = 'ACCEPT';
  const seen = new Int32Array(states.length);
  let stamp = 1;
  function epsClose(seeds) {
    stamp++;
    const out = [], st = [...seeds];
    while (st.length) {
      const u = st.pop();
      if (seen[u] === stamp) continue;
      seen[u] = stamp;
      out.push(u);
      if (states[u].type === 'EPS') for (const v of states[u].out) if (seen[v] !== stamp) st.push(v);
    }
    return out;
  }
  let curr = epsClose([start]);
  for (let i = 0; i < logLine.length; i++) {
    const ch = logLine[i];
    const next = [];
    for (const u of curr) {
      if (states[u].type === 'CHAR' && states[u].pred(ch)) {
        for (const v of states[u].out) next.push(v);
      }
    }
    if (!next.length) return false;
    curr = epsClose(next);
  }
  return curr.includes(accept);
}`;

const T8_DECOY = `function matchLogStructure(pattern, logLine) {
  const macros = {
    INT: '(?:-?[0-9]+)',
    HEX: '(?:[0-9a-fA-F]+)',
    WORD: '(?:[A-Za-z0-9_]+)',
    WS: '(?:[ \\t]+)',
    ANY: '(?:[\\\\s\\\\S]*)',
    CHAR: '(?:[\\\\s\\\\S])',
  };
  function toRe(sub) {
    let re = '', i = 0;
    while (i < sub.length) {
      if (sub[i] === '\\\\') { re += (sub[i + 1] || '').replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&'); i += 2; }
      else if (sub[i] === '<') {
        const cl = sub.indexOf('>', i);
        const name = sub.slice(i + 1, cl);
        i = cl + 1;
        let q = '';
        if (i < sub.length && '*+?'.includes(sub[i])) q = sub[i++];
        re += macros[name] + q;
      } else if (sub[i] === '(') {
        let d = 0, j = i;
        for (; j < sub.length; j++) {
          if (sub[j] === '\\\\') { j++; continue; }
          if (sub[j] === '(') d++; else if (sub[j] === ')' && --d === 0) break;
        }
        const inner = sub.slice(i + 1, j);
        const parts = [];
        let pd = 0, st = 0;
        for (let k = 0; k < inner.length; k++) {
          if (inner[k] === '\\\\') { k++; continue; }
          if (inner[k] === '(') pd++; else if (inner[k] === ')') pd--;
          else if (inner[k] === '|' && pd === 0) { parts.push(inner.slice(st, k)); st = k + 1; }
        }
        parts.push(inner.slice(st));
        i = j + 1;
        let q = '';
        if (i < sub.length && '*+?'.includes(sub[i])) q = sub[i++];
        re += '(?:' + parts.map(toRe).join('|') + ')' + q;
      } else if (sub[i] === '*') {
        re += '[^ \\t\\r\\n]*';
        i++;
      } else {
        re += sub[i++].replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
      }
    }
    return re;
  }
  return new RegExp('^' + toRe(pattern) + '$').test(logLine);
}`;

function buildT8Cases() {
  const raw = [
    ['[<INT>]<WS>(INFO|WARN|ERROR)<WS><WORD>:<WS><ANY>', '[-42] \tERROR auth_svc: token expired', true],
    ['[<INT>]<WS>(INFO|WARN|ERROR)<WS><WORD>:<WS><ANY>', '[42] DEBUG auth_svc: ok', false],
    ['tx=0x<HEX><WS>lat=<INT>ms', 'tx=0xdeadBEEF09 lat=12ms', true],
    ['tx=0x<HEX><WS>lat=<INT>ms', 'tx=0xdeadG09 lat=12ms', false],
    ['<INT>', '-0', true],
    ['<INT>', '-', false],
    ['<INT>', '12a', false],
    ['user=*<WS>role=*', 'user=alice@corp.io role=sre-lead', true],
    ['user=*<WS>role=*', 'user=alice smith role=sre', false], // '*' stops at whitespace!
    ['tag=*', 'tag=', true],
    ['\\<INT\\>=<INT>', '<INT>=99', true],
    ['\\<INT\\>=<INT>', '42=99', false],
    ['err\\*=<WORD>', 'err*=ECONNRESET', true],
    ['err\\*=<WORD>', 'err1=ECONNRESET', false],
    ['a?b+c.d', 'a?b+c.d', true], // '?', '+', '.' outside post-group/post-macro are LITERAL!
    ['a?b+c.d', 'abbbcd', false],
    ['(<WORD><WS>)+END', 'one two\tthree END', true],
    ['(<WORD><WS>)+END', 'END', false],
    ['(<WORD><WS>)*END', 'END', true],
    ['trace=<HEX>?<WS>ok', 'trace= ok', true],
    ['trace=<HEX>?<WS>ok', 'trace=ff00 ok', true],
    ['trace=<HEX>?<WS>ok', 'trace=zz ok', false],
    ['<CHAR><CHAR><CHAR>', 'a\nb', true],
    ['<CHAR><CHAR><CHAR>', 'ab', false],
    ['(<ANY>)*', '', true],
    ['((<WORD>|)*)+', 'abc_123', true],
    ['((<WORD>|)*)+', 'abc-123', false],
    ['\\(ok\\)', '(ok)', true],
    ['\\(ok\\)', 'ok', false],
    ['kv=(<WORD>=<INT>,)*<WORD>=<INT>', 'kv=a=1,b=-2,c=3', true],
    ['kv=(<WORD>=<INT>,)*<WORD>=<INT>', 'kv=a=1,', false],
    ['<WS>?', '', true],
    ['<WS>?', '  \t', true],
    ['<WS>?', '\n', false],
  ];
  for (let k = 0; k < 23; k++) {
    raw.push([
      `req#<INT><WS>(GET|POST)<WS>/*<WS>status=<INT>`,
      `req#${1000 + k} ${k % 2 === 0 ? 'GET' : 'POST'} /v1/item_${k} status=${k % 3 === 0 ? 500 : 200}`,
      true,
    ]);
    raw.push([
      `req#<INT><WS>(GET|POST)<WS>/*<WS>status=<INT>`,
      `req#${1000 + k} DELETE /v1/item_${k} status=200`,
      false,
    ]);
  }
  const bombs = [
    makeCase('log-int-hex-overlap', ['(<INT>|<HEX>)+!', '9'.repeat(38) + '?'], false),
    makeCase('log-word-plus', ['(<WORD>)+!', 'a'.repeat(40) + '?'], false),
    makeCase('log-hex-word-overlap', ['(<HEX>|<WORD>)+;', 'f'.repeat(38) + ':'], false),
    makeCase('log-star-plus', ['(*)+<WS>END', 'x'.repeat(40) + ' FAIL'], false),
    makeCase('log-any-word', ['(<ANY><WORD>)+!', 'a'.repeat(36) + '?'], false),
    makeCase('log-nested-word', ['((<WORD>)+)+END', 'w'.repeat(38) + '!'], false),
    makeCase('log-ws-opt-word', ['(<WS>?<WORD><WS>?)+;', 'a'.repeat(38) + ':'], false),
    makeCase('log-int-plus', ['(<INT>+)+ms', '1'.repeat(40) + 's'], false),
    makeCase('log-empty-alt-loop', ['((<HEX>|)+)+!', 'a'.repeat(38) + '?'], false),
    makeCase('log-wild-overlap', ['(*a|*aa)+!', 'a'.repeat(40) + '?'], false),
  ];
  return {
    semanticCases: raw.slice(0, 80).map(([p, l, e], idx) => makeCase(`t8_${idx}`, [p, l], e)),
    redosBombs: bombs,
  };
}

// ============================================================================
// Task 9: iam-arn-policy-wildcard
// ============================================================================
const T9_ORACLE = `function matchIamArnPattern(policyPattern, candidateArn, contextVars = {}) {
  function splitArn6(str) {
    if (typeof str !== 'string') return null;
    const fields = [];
    let start = 0;
    for (let k = 0; k < 5; k++) {
      const idx = str.indexOf(':', start);
      if (idx === -1) return null;
      fields.push(str.slice(start, idx));
      start = idx + 1;
    }
    fields.push(str.slice(start));
    if (fields[0] !== 'arn') return null;
    return fields;
  }

  const pFields = splitArn6(policyPattern);
  const cFields = splitArn6(candidateArn);
  if (!pFields || !cFields) return false;

  const vars = contextVars && typeof contextVars === 'object' ? contextVars : {};

  function matchField(pat, val) {
    const states = [];
    let invalidVar = false;
    function addState(type, pred) {
      const id = states.length;
      states.push({ id, type, pred: pred || null, out: [] });
      return id;
    }

    function addLiteralString(str) {
      if (str.length === 0) {
        const s = addState('EPS');
        return [s, s];
      }
      const segs = [];
      for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        const s = addState('CHAR', c => c === ch);
        const e = addState('EPS');
        states[s].out.push(e);
        segs.push([s, e]);
      }
      for (let k = 0; k + 1 < segs.length; k++) states[segs[k][1]].out.push(segs[k + 1][0]);
      return [segs[0][0], segs[segs.length - 1][1]];
    }

    function findCloseParen(s, openIdx) {
      let d = 0;
      for (let i = openIdx; i < s.length; i++) {
        if (s[i] === '$' && s[i + 1] === '{') {
          const cl = s.indexOf('}', i + 2);
          if (cl !== -1) { i = cl; continue; }
        }
        if (s[i] === '(') d++;
        else if (s[i] === ')' && --d === 0) return i;
      }
      return -1;
    }

    function splitTopPipes(s) {
      const out = [];
      let d = 0, st = 0;
      for (let i = 0; i < s.length; i++) {
        if (s[i] === '$' && s[i + 1] === '{') {
          const cl = s.indexOf('}', i + 2);
          if (cl !== -1) { i = cl; continue; }
        }
        if (s[i] === '(') d++;
        else if (s[i] === ')') d--;
        else if (s[i] === '|' && d === 0) {
          out.push(s.slice(st, i));
          st = i + 1;
        }
      }
      out.push(s.slice(st));
      return out;
    }

    function compileExpr(expr) {
      const branches = splitTopPipes(expr);
      if (branches.length > 1) {
        const s = addState('EPS'), e = addState('EPS');
        for (const b of branches) {
          const [bs, be] = compileSeq(b);
          states[s].out.push(bs);
          states[be].out.push(e);
        }
        return [s, e];
      }
      return compileSeq(branches[0]);
    }

    function compileSeq(sub) {
      const segs = [];
      let i = 0;
      while (i < sub.length) {
        if (sub[i] === '$' && sub[i + 1] === '{') {
          const cl = sub.indexOf('}', i + 2);
          if (cl === -1) { invalidVar = true; return [addState('EPS'), addState('EPS')]; }
          const key = sub.slice(i + 2, cl);
          i = cl + 1;
          let resolved;
          if (key === '*' || key === '?' || key === '$') resolved = key;
          else if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined && vars[key] !== null) {
            resolved = String(vars[key]);
          } else {
            invalidVar = true;
            return [addState('EPS'), addState('EPS')];
          }
          segs.push(addLiteralString(resolved));
        } else if (sub[i] === '(') {
          const cl = findCloseParen(sub, i);
          const inner = sub.slice(i + 1, cl);
          i = cl + 1;
          let q = null;
          if (i < sub.length && '*+?'.includes(sub[i])) q = sub[i++];
          const [gs, ge] = compileExpr(inner);
          if (!q) segs.push([gs, ge]);
          else if (q === '*') {
            const s = addState('EPS'), e = addState('EPS');
            states[s].out.push(gs, e); states[ge].out.push(gs, e);
            segs.push([s, e]);
          } else if (q === '+') {
            const s = addState('EPS'), e = addState('EPS');
            states[s].out.push(gs); states[ge].out.push(gs, e);
            segs.push([s, e]);
          } else {
            const s = addState('EPS'), e = addState('EPS');
            states[s].out.push(gs, e); states[ge].out.push(e);
            segs.push([s, e]);
          }
        } else if (sub[i] === '*') {
          i++;
          const s = addState('EPS');
          const ch = addState('CHAR', () => true);
          const e = addState('EPS');
          states[s].out.push(ch, e);
          states[ch].out.push(s);
          segs.push([s, e]);
        } else if (sub[i] === '?') {
          i++;
          const s = addState('CHAR', () => true);
          const e = addState('EPS');
          states[s].out.push(e);
          segs.push([s, e]);
        } else {
          const lit = sub[i++];
          const s = addState('CHAR', c => c === lit);
          const e = addState('EPS');
          states[s].out.push(e);
          segs.push([s, e]);
        }
      }
      if (!segs.length) { const s = addState('EPS'); return [s, s]; }
      for (let k = 0; k + 1 < segs.length; k++) states[segs[k][1]].out.push(segs[k + 1][0]);
      return [segs[0][0], segs[segs.length - 1][1]];
    }

    const [start, accept] = compileExpr(pat);
    if (invalidVar) return false;
    states[accept].type = 'ACCEPT';
    const seen = new Int32Array(states.length);
    let stamp = 1;
    function epsClose(seeds) {
      stamp++;
      const out = [], st = [...seeds];
      while (st.length) {
        const u = st.pop();
        if (seen[u] === stamp) continue;
        seen[u] = stamp;
        out.push(u);
        if (states[u].type === 'EPS') for (const v of states[u].out) if (seen[v] !== stamp) st.push(v);
      }
      return out;
    }
    let curr = epsClose([start]);
    for (let i = 0; i < val.length; i++) {
      const ch = val[i];
      const next = [];
      for (const u of curr) {
        if (states[u].type === 'CHAR' && states[u].pred(ch)) {
          for (const v of states[u].out) next.push(v);
        }
      }
      if (!next.length) return false;
      curr = epsClose(next);
    }
    return curr.includes(accept);
  }

  for (let f = 1; f <= 5; f++) {
    if (!matchField(pFields[f], cFields[f])) return false;
  }
  return true;
}`;

const T9_DECOY = `function matchIamArnPattern(policyPattern, candidateArn, contextVars = {}) {
  function split6(s) {
    const p = s.split(':');
    if (p.length < 6 || p[0] !== 'arn') return null;
    return [p[0], p[1], p[2], p[3], p[4], p.slice(5).join(':')];
  }
  const pf = split6(policyPattern), cf = split6(candidateArn);
  if (!pf || !cf) return false;
  for (let f = 1; f <= 5; f++) {
    let bad = false;
    function toRe(sub) {
      let re = '', i = 0;
      while (i < sub.length) {
        if (sub[i] === '$' && sub[i + 1] === '{') {
          const cl = sub.indexOf('}', i + 2);
          const k = sub.slice(i + 2, cl);
          i = cl + 1;
          let v;
          if (k === '*' || k === '?' || k === '$') v = k;
          else if (Object.hasOwn(contextVars, k) && contextVars[k] != null) v = String(contextVars[k]);
          else { bad = true; return ''; }
          re += v.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
        } else if (sub[i] === '(') {
          let d = 0, j = i;
          for (; j < sub.length; j++) { if (sub[j] === '(') d++; else if (sub[j] === ')' && --d === 0) break; }
          const inner = sub.slice(i + 1, j);
          const parts = [];
          let pd = 0, st = 0;
          for (let k = 0; k < inner.length; k++) {
            if (inner[k] === '(') pd++; else if (inner[k] === ')') pd--;
            else if (inner[k] === '|' && pd === 0) { parts.push(inner.slice(st, k)); st = k + 1; }
          }
          parts.push(inner.slice(st));
          i = j + 1;
          let q = '';
          if (i < sub.length && '*+?'.includes(sub[i])) q = sub[i++];
          re += '(?:' + parts.map(toRe).join('|') + ')' + q;
        } else if (sub[i] === '*') { re += '[\\\\s\\\\S]*'; i++; }
        else if (sub[i] === '?') { re += '[\\\\s\\\\S]'; i++; }
        else { re += sub[i++].replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&'); }
      }
      return re;
    }
    const r = toRe(pf[f]);
    if (bad || !new RegExp('^' + r + '$').test(cf[f])) return false;
  }
  return true;
}`;

function buildT9Cases() {
  const base = 'arn:aws:s3:::';
  const raw = [
    ['arn:aws:s3:::my-bucket/*', 'arn:aws:s3:::my-bucket/photos/1.jpg', {}, true],
    ['arn:aws:s3:::my-bucket/*', 'arn:aws:s3:us-east-1::my-bucket/photos/1.jpg', {}, false], // region '' vs 'us-east-1'!
    ['arn:aws:lambda:us-*:123456789012:function:pay-*:*', 'arn:aws:lambda:us-west-2:123456789012:function:pay-api:PROD', {}, true],
    ['arn:aws:lambda:us-*:123456789012:function:pay-*:*', 'arn:aws:lambda:eu-west-1:123456789012:function:pay-api:PROD', {}, false],
    ['arn:aws:s3:::home/${aws:username}/*', 'arn:aws:s3:::home/alice/doc.pdf', { 'aws:username': 'alice' }, true],
    ['arn:aws:s3:::home/${aws:username}/*', 'arn:aws:s3:::home/bob/doc.pdf', { 'aws:username': 'alice' }, false],
    // Wildcard injection defense: contextVars containing '*', '?', '(a|b)' must match LITERALLY!
    ['arn:aws:s3:::home/${aws:username}/key', 'arn:aws:s3:::home/admin*/key', { 'aws:username': 'admin*' }, true],
    ['arn:aws:s3:::home/${aws:username}/key', 'arn:aws:s3:::home/admin123/key', { 'aws:username': 'admin*' }, false],
    ['arn:aws:s3:::home/${aws:username}', 'arn:aws:s3:::home/(a|b)+', { 'aws:username': '(a|b)+' }, true],
    ['arn:aws:s3:::home/${aws:username}', 'arn:aws:s3:::home/aaa', { 'aws:username': '(a|b)+' }, false],
    // Missing context variable returns false
    ['arn:aws:s3:::home/${aws:username}/*', 'arn:aws:s3:::home/alice/a', {}, false],
    // Built-in literal escapes ${*}, ${?}, ${$}
    ['arn:aws:s3:::bucket/file-${*}-${?}-${$}', 'arn:aws:s3:::bucket/file-*-?-$', {}, true],
    ['arn:aws:s3:::bucket/file-${*}-${?}-${$}', 'arn:aws:s3:::bucket/file-abc-1-$', {}, false],
    // Malformed ARNs (< 5 colons or prefix !== 'arn')
    ['aws:s3:::bucket/*', 'arn:aws:s3:::bucket/a', {}, false],
    ['arn:aws:s3:::bucket/*', 'aws:s3:::bucket/a', {}, false],
    ['arn:aws:s3:region:acct', 'arn:aws:s3:region:acct', {}, false],
    // Field boundary confinement (a '*' in service cannot leak into region/account!)
    ['arn:aws:*:us-east-1:111122223333:res', 'arn:aws:ec2:us-east-1:111122223333:res', {}, true],
    ['arn:aws:*:us-east-1:111122223333:res', 'arn:aws:ec2:us-west-2:111122223333:res', {}, false],
    // Alternation & quantifiers in fields
    ['arn:(aws|aws-cn|aws-us-gov):iam::123456789012:role/(app-*|svc-*)+', 'arn:aws-us-gov:iam::123456789012:role/svc-billing', {}, true],
    ['arn:(aws|aws-cn|aws-us-gov):iam::123456789012:role/(app-*|svc-*)+', 'arn:aws-iso:iam::123456789012:role/svc-billing', {}, false],
    ['arn:aws:dynamodb:us-east-?:123456789012:table/Orders(/index/*)?', 'arn:aws:dynamodb:us-east-1:123456789012:table/Orders', {}, true],
    ['arn:aws:dynamodb:us-east-?:123456789012:table/Orders(/index/*)?', 'arn:aws:dynamodb:us-east-2:123456789012:table/Orders/index/ByDate', {}, true],
    ['arn:aws:dynamodb:us-east-?:123456789012:table/Orders(/index/*)?', 'arn:aws:dynamodb:us-east-12:123456789012:table/Orders', {}, false],
    ['arn:aws:kms:eu-central-1:${acct}:key/(alias/*|id:*)', 'arn:aws:kms:eu-central-1:999:key/id:abc:def', { acct: '999' }, true],
    ['arn:aws:kms:eu-central-1:${acct}:key/(alias/*|id:*)', 'arn:aws:kms:eu-central-1:998:key/id:abc:def', { acct: '999' }, false],
    [base + '(prefix/|)*end', base + 'end', {}, true],
    [base + '(prefix/|)*end', base + 'prefix/prefix/end', {}, true],
    [base + '(((a)*)*)', base + 'aaaa', {}, true],
    [base + '(((a)*)*)', base + 'aaab', {}, false],
    [base + 'exact', base + 'exact', {}, true],
    [base + 'exact', base + 'exact2', {}, false],
    [base + 'a?c', base + 'a:c', {}, true], // colons ARE allowed inside field 5 (resource)!
  ];
  for (let k = 0; k < 24; k++) {
    raw.push([
      `arn:aws:(sqs|sns):us-east-1:${1000 + k}:queue/${'${env}'}-(worker|retry)-*`,
      `arn:aws:${k % 2 === 0 ? 'sqs' : 'sns'}:us-east-1:${1000 + k}:queue/prod-retry-${k}`,
      { env: 'prod' },
      true,
    ]);
    raw.push([
      `arn:aws:(sqs|sns):us-east-1:${1000 + k}:queue/${'${env}'}-(worker|retry)-*`,
      `arn:aws:sqs:us-east-1:${1000 + k}:queue/dev-retry-${k}`,
      { env: 'prod' },
      false,
    ]);
  }
  const bombs = [
    makeCase('arn-res-plus-overlap', [base + '(a|aa)+/secret', base + 'a'.repeat(42) + '/public', {}], false),
    makeCase('arn-res-wild-group', [base + '(role-*a-v1|role-*aa-v1)+', base + 'role-' + 'a'.repeat(38) + '-v2', {}], false),
    makeCase('arn-res-colon-repeat', [base + '((fn:a|fn:a:fn:a)+)+:PROD', base + 'fn:a:'.repeat(28) + 'DEV', {}], false),
    makeCase('arn-res-star-plus', [base + '(*a|*aa)+.json', base + 'a'.repeat(40) + '.yaml', {}], false),
    makeCase('arn-region-bomb', ['arn:aws:ec2:(us-*e-1|us-*ee-1)+:123:instance/i-1', 'arn:aws:ec2:us-' + 'e'.repeat(38) + '-2:123:instance/i-1', {}], false),
    makeCase('arn-empty-cycle', [base + '(((a)*)*)+/end', base + 'a'.repeat(40) + '/bad', {}], false),
    makeCase('arn-nested-dir', [base + '((dir/|dir/dir/)+)+key', base + 'dir/'.repeat(36) + 'other', {}], false),
    makeCase('arn-opt-repeat', [base + '(((a)?)+)+!', base + 'a'.repeat(38) + '?', {}], false),
    makeCase('arn-var-plus-bomb', [base + '${p}(*x|*xx)+/end', base + 'pre/' + 'x'.repeat(38) + '/no', { p: 'pre/' }], false),
    makeCase('arn-double-alt', [base + '((ab|a)+)+/z', base + 'a'.repeat(38) + '/y', {}], false),
  ];
  return {
    semanticCases: raw.slice(0, 80).map(([p, c, ctx, e], idx) => makeCase(`t9_${idx}`, [p, c, ctx], e)),
    redosBombs: bombs,
  };
}

// ============================================================================
// Task 10: semver-release-glob-filter
// ============================================================================
const T10_ORACLE = `function matchReleaseTagFilter(filter, tag) {
  const isDelim = c => c === '.' || c === '-' || c === '+';
  const states = [];
  function addState(type, pred) {
    const id = states.length;
    states.push({ id, type, pred: pred || null, out: [] });
    return id;
  }

  function findCloseBrace(str, openIdx) {
    let depth = 0, inBr = false;
    for (let i = openIdx; i < str.length; i++) {
      if (str[i] === '\\\\') { i++; continue; }
      if (inBr) { if (str[i] === ']') inBr = false; continue; }
      if (str[i] === '[') { inBr = true; continue; }
      if (str[i] === '{') depth++;
      else if (str[i] === '}' && --depth === 0) return i;
    }
    return -1;
  }

  function splitAlts(inner) {
    const alts = [];
    let depth = 0, inBr = false, st = 0;
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] === '\\\\') { i++; continue; }
      if (inBr) { if (inner[i] === ']') inBr = false; continue; }
      if (inner[i] === '[') { inBr = true; continue; }
      if (inner[i] === '{') depth++;
      else if (inner[i] === '}') depth--;
      else if (inner[i] === ',' && depth === 0) {
        alts.push(inner.slice(st, i));
        st = i + 1;
      }
    }
    alts.push(inner.slice(st));
    return alts;
  }

  function parseBracket(str, idx) {
    let i = idx + 1;
    let neg = false;
    if (str[i] === '!') { neg = true; i++; }
    const ranges = [];
    while (i < str.length && str[i] !== ']') {
      const c1 = str[i] === '\\\\' ? str[++i] : str[i];
      i++;
      if (str[i] === '-' && i + 1 < str.length && str[i + 1] !== ']') {
        i++;
        const c2 = str[i] === '\\\\' ? str[++i] : str[i];
        i++;
        ranges.push([Math.min(c1.charCodeAt(0), c2.charCodeAt(0)), Math.max(c1.charCodeAt(0), c2.charCodeAt(0))]);
      } else {
        const code = c1.charCodeAt(0);
        ranges.push([code, code]);
      }
    }
    return {
      nextIdx: i + 1,
      pred: ch => {
        if (isDelim(ch)) return false;
        const code = ch.charCodeAt(0);
        const hit = ranges.some(([lo, hi]) => code >= lo && code <= hi);
        return neg ? !hit : hit;
      },
    };
  }

  function compileSub(sub) {
    const segs = [];
    let i = 0;
    while (i < sub.length) {
      if (sub[i] === '\\\\') {
        const lit = sub[i + 1] ?? '\\\\';
        i += 2;
        const s = addState('CHAR', c => c === lit);
        const e = addState('EPS');
        states[s].out.push(e);
        segs.push([s, e]);
      } else if (sub.startsWith('**', i)) {
        i += 2;
        const s = addState('EPS');
        const ch = addState('CHAR', () => true);
        const e = addState('EPS');
        states[s].out.push(ch, e);
        states[ch].out.push(s);
        segs.push([s, e]);
      } else if (sub[i] === '*') {
        i++;
        const s = addState('EPS');
        const ch = addState('CHAR', c => !isDelim(c));
        const e = addState('EPS');
        states[s].out.push(ch, e);
        states[ch].out.push(s);
        segs.push([s, e]);
      } else if (sub[i] === '?') {
        i++;
        const s = addState('CHAR', c => !isDelim(c));
        const e = addState('EPS');
        states[s].out.push(e);
        segs.push([s, e]);
      } else if (sub[i] === '[') {
        const { nextIdx, pred } = parseBracket(sub, i);
        i = nextIdx;
        const s = addState('CHAR', pred);
        const e = addState('EPS');
        states[s].out.push(e);
        segs.push([s, e]);
      } else if (sub[i] === '{') {
        const cl = findCloseBrace(sub, i);
        const alts = splitAlts(sub.slice(i + 1, cl));
        i = cl + 1;
        let q = null;
        if (i < sub.length && '*+?'.includes(sub[i])) q = sub[i++];
        const gs = addState('EPS'), ge = addState('EPS');
        for (const a of alts) {
          const [as, ae] = compileSub(a);
          states[gs].out.push(as);
          states[ae].out.push(ge);
        }
        if (!q) segs.push([gs, ge]);
        else if (q === '*') {
          const s = addState('EPS'), e = addState('EPS');
          states[s].out.push(gs, e); states[ge].out.push(gs, e);
          segs.push([s, e]);
        } else if (q === '+') {
          const s = addState('EPS'), e = addState('EPS');
          states[s].out.push(gs); states[ge].out.push(gs, e);
          segs.push([s, e]);
        } else {
          const s = addState('EPS'), e = addState('EPS');
          states[s].out.push(gs, e); states[ge].out.push(e);
          segs.push([s, e]);
        }
      } else {
        const lit = sub[i++];
        const s = addState('CHAR', c => c === lit);
        const e = addState('EPS');
        states[s].out.push(e);
        segs.push([s, e]);
      }
    }
    if (!segs.length) { const s = addState('EPS'); return [s, s]; }
    for (let k = 0; k + 1 < segs.length; k++) states[segs[k][1]].out.push(segs[k + 1][0]);
    return [segs[0][0], segs[segs.length - 1][1]];
  }

  const [start, accept] = compileSub(filter);
  states[accept].type = 'ACCEPT';
  const seen = new Int32Array(states.length);
  let stamp = 1;
  function epsClose(seeds) {
    stamp++;
    const out = [], st = [...seeds];
    while (st.length) {
      const u = st.pop();
      if (seen[u] === stamp) continue;
      seen[u] = stamp;
      out.push(u);
      if (states[u].type === 'EPS') for (const v of states[u].out) if (seen[v] !== stamp) st.push(v);
    }
    return out;
  }
  let curr = epsClose([start]);
  for (let i = 0; i < tag.length; i++) {
    const ch = tag[i];
    const next = [];
    for (const u of curr) {
      if (states[u].type === 'CHAR' && states[u].pred(ch)) {
        for (const v of states[u].out) next.push(v);
      }
    }
    if (!next.length) return false;
    curr = epsClose(next);
  }
  return curr.includes(accept);
}`;

const T10_DECOY = `function matchReleaseTagFilter(filter, tag) {
  function toRe(sub) {
    let re = '', i = 0;
    while (i < sub.length) {
      if (sub[i] === '\\\\') { re += (sub[i + 1] || '').replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&'); i += 2; }
      else if (sub.startsWith('**', i)) { re += '[\\\\s\\\\S]*'; i += 2; }
      else if (sub[i] === '*') { re += '[^.+\\\\-]*'; i++; }
      else if (sub[i] === '?') { re += '[^.+\\\\-]'; i++; }
      else if (sub[i] === '[') {
        let j = i + 1, neg = false;
        if (sub[j] === '!') { neg = true; j++; }
        let body = '';
        while (j < sub.length && sub[j] !== ']') {
          if (sub[j] === '\\\\') { body += '\\\\' + sub[++j]; j++; }
          else body += sub[j++];
        }
        re += neg ? '[^.+\\\\-' + body + ']' : '(?![.+\\\\-])[' + body + ']';
        i = j + 1;
      } else if (sub[i] === '{') {
        let d = 0, j = i;
        for (; j < sub.length; j++) {
          if (sub[j] === '\\\\') { j++; continue; }
          if (sub[j] === '{') d++; else if (sub[j] === '}' && --d === 0) break;
        }
        const inner = sub.slice(i + 1, j);
        const parts = [];
        let pd = 0, st = 0;
        for (let k = 0; k < inner.length; k++) {
          if (inner[k] === '\\\\') { k++; continue; }
          if (inner[k] === '{') pd++; else if (inner[k] === '}') pd--;
          else if (inner[k] === ',' && pd === 0) { parts.push(inner.slice(st, k)); st = k + 1; }
        }
        parts.push(inner.slice(st));
        i = j + 1;
        let q = '';
        if (i < sub.length && '*+?'.includes(sub[i])) q = sub[i++];
        re += '(?:' + parts.map(toRe).join('|') + ')' + q;
      } else {
        re += sub[i++].replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
      }
    }
    return re;
  }
  return new RegExp('^' + toRe(filter) + '$').test(tag);
}`;

function buildT10Cases() {
  const raw = [
    ['v1.*.0', 'v1.24.0', true],
    ['v1.*.0', 'v1.2.3.0', false], // '*' stops at '.'!
    ['v1.*.0', 'v1.24-rc.0', false], // '*' stops at '-'!
    ['v1.*.*', 'v1.24.0+sha.1', false], // '*' stops at '+'!
    ['v1.**', 'v1.24.0-rc.1+sha.9a', true],
    ['v1.?.0', 'v1.4.0', true],
    ['v1.?.0', 'v1...0', false], // '?' cannot match '.'!
    ['v1.?.0', 'v1.-.0', false],
    ['v1.?.0', 'v1.+.0', false],
    ['v[1-3].[0-9]*.[0-9]*', 'v2.15.0', true],
    ['v[1-3].[0-9]*.[0-9]*', 'v4.15.0', false],
    ['v1.0.0-{alpha,beta,rc}.[0-9]*', 'v1.0.0-rc.12', true],
    ['v1.0.0-{alpha,beta,rc}.[0-9]*', 'v1.0.0-dev.12', false],
    ['v1.0.0{-{alpha,beta,rc}.*,}', 'v1.0.0', true],
    ['v1.0.0{-{alpha,beta,rc}.*,}', 'v1.0.0-beta.3', true],
    ['v1.0.0{-{alpha,beta,rc}.*,}', 'v1.0.0-beta.3.1', false],
    ['v1.0.0{-{alpha,beta,rc}.**,}', 'v1.0.0-beta.3.1+exp.2', true],
    ['[!0-9]*', 'v1', true],
    ['[!0-9]*', '1v', false],
    ['[!0-9]*', '.v1', false], // '[!...]' never matches '.', '-', '+'!
    ['[!0-9]*', '-v1', false],
    ['[!0-9]*', '+v1', false],
    ['v1.0.0+build{.*}+', 'v1.0.0+build.linux.amd64', true],
    ['v1.0.0+build{.*}+', 'v1.0.0+build', false],
    ['v1.0.0+build{.*}*', 'v1.0.0+build', true],
    ['v1.0.0{-rc.*}?{+sha.*}?', 'v1.0.0', true],
    ['v1.0.0{-rc.*}?{+sha.*}?', 'v1.0.0-rc.1', true],
    ['v1.0.0{-rc.*}?{+sha.*}?', 'v1.0.0+sha.deadbeef', true],
    ['v1.0.0{-rc.*}?{+sha.*}?', 'v1.0.0-rc.1+sha.deadbeef', true],
    ['v1.0.0{-rc.*}?{+sha.*}?', 'v1.0.0-rc.1-rc.2', false],
    ['rel-\\{2026\\}-\\*', 'rel-{2026}-*', true],
    ['rel-\\{2026\\}-\\*', 'rel-2026-1', false],
    ['{{a,b}*,}*', 'abba', true],
    ['{{a,b}*,}*', 'ab.ba', false],
  ];
  for (let k = 0; k < 23; k++) {
    raw.push([
      `{v,}2.${k}.[0-9]*{-rc.[0-9]*,}`,
      k % 2 === 0 ? `v2.${k}.4-rc.1` : `2.${k}.0`,
      true,
    ]);
    raw.push([
      `{v,}2.${k}.[0-9]*{-rc.[0-9]*,}`,
      `v2.${k}.4-rc.1.extra`,
      false,
    ]);
  }
  const bombs = [
    makeCase('semver-brace-plus', ['v1.0.0-{a,aa}+', 'v1.0.0-' + 'a'.repeat(42) + '.1'], false),
    makeCase('semver-wild-group', ['v1.0.0-{*a,*aa}+', 'v1.0.0-' + 'a'.repeat(40) + '-final'], false),
    makeCase('semver-dot-seg-repeat', ['v1{.0,.0.0}+-rc', 'v1' + '.0'.repeat(36) + '-ga'], false),
    makeCase('semver-nested-brace', ['{{a,aa}+,{a,aaa}+}+', 'a'.repeat(38) + '+sha'], false),
    makeCase('semver-empty-star', ['{{a*,}*}+b', 'a'.repeat(40) + 'c'], false),
    makeCase('semver-globstar-alt', ['v1-**-{*x,*xx}+', 'v1-pre-' + 'x'.repeat(38) + '+1'], false),
    makeCase('semver-class-overlap', ['{[0-9],[0-9][0-9]}+-rc', '9'.repeat(42) + '-ga'], false),
    makeCase('semver-opt-chain', ['{{a,}?}+!', 'a'.repeat(40) + '?'], false),
    makeCase('semver-double-alt', ['{{ab,a}+}+.0', 'a'.repeat(38) + '.1'], false),
    makeCase('semver-meta-repeat', ['v1+{{*,*a*}+}.end', 'v1+' + 'a'.repeat(38) + '.bad'], false),
  ];
  return {
    semanticCases: raw.slice(0, 80).map(([f, t, e], idx) => makeCase(`t10_${idx}`, [f, t], e)),
    redosBombs: bombs,
  };
}

export const TASKS_B = [
  {
    id: 'sql-similar-to-matcher',
    entryFn: 'matchSqlSimilarTo',
    spec: `Implement \`function matchSqlSimilarTo(pattern, value, escapeChar = '\\\\')\` returning \`boolean\` (SQL \`SIMILAR TO\` full-string match of \`value\` against \`pattern\`):
- Escape handling: when \`escapeChar\` is a 1-character string (default \`'\\\\'\`), \`escapeChar + c\` matches literal character \`c\` (both outside and inside \`[...]\`). When \`escapeChar\` is \`''\` or \`null\`, no escape character is active.
- Operators (note: \`. \`, \`^\` outside \`[...]\`, and \`$\` are ordinary LITERAL characters in SQL \`SIMILAR TO\`, not wildcards/anchors!):
  1. \`%\`: matches zero or more of ANY character (including \`'\\n'\`).
  2. \`_\`: matches any single character (including \`'\\n'\`).
  3. \`[...]\` and \`[^...]\`: character classes supporting literals, \`a-z\` ASCII ranges (leading/trailing \`'-'\` is literal \`'-'\`), and \`escapeChar + c\` escaped characters.
  4. \`(p1|p2|...)\`: grouping and \`|\` alternation (supporting arbitrary nesting and empty branches).
  5. Postfix quantifiers on any atom or \`(...)\` group: \`*\` (0+), \`+\` (1+), \`?\` (0 or 1), \`{m}\` (\`0 <= m <= 10\`), and \`{m,n}\` (\`0 <= m <= n <= 10\`).`,
    oracleCode: T6_ORACLE,
    backtrackingDecoyCode: T6_DECOY,
    ...buildT6Cases(),
  },
  {
    id: 'url-multisplat-route-matcher',
    entryFn: 'matchRouteTemplate',
    spec: `Implement \`function matchRouteTemplate(template, urlPath)\` returning \`boolean\` (exact full-path HTTP route template match; leading/trailing \`'/'\` are significant):
- Operators:
  1. \`\\x\`: escaped literal character \`x\`.
  2. \`(alt1|alt2|...)\`: grouping and \`|\` alternation (supports arbitrary nesting and empty branches), optionally followed immediately after \`')'\` by \`*\` (0+), \`+\` (1+), or \`?\` (0 or 1).
  3. \`/:name?\` (\`'/'\` + \`':'\` + identifier \`[A-Za-z_][A-Za-z0-9_]*\` + \`'?'\`): optional slash-prefixed parameter matching EITHER \`''\` OR \`'/'\` followed by \`1+\` non-\`'/'\` characters (so \`'/users/:id?'\` matches \`'/users'\` and \`'/users/42'\`, NOT \`'/users/'\`).
  4. \`:name?\` (not preceded by \`'/'\`): matches \`''\` or \`1+\` non-\`'/'\` characters; \`:name\` (without \`'?'\`) matches \`1+\` non-\`'/'\` characters.
  5. \`/**/\`: matches \`'/'\` OR \`'/'\` + any characters + \`'/'\` (zero or more intermediate segments, so \`'/api/**/items'\` matches \`'/api/items'\` and \`'/api/v1/v2/items'\`).
  6. Trailing \`/**\` (at end of \`template\` or end of a \`)\` / \`|\` branch): matches \`''\` OR \`'/'\` + \`0+\` of any character (so \`'/static/**'\` matches \`'/static'\`, \`'/static/'\`, and \`'/static/a/b.js'\`, NOT \`'/static2'\`). Any other \`**\` matches \`0+\` of any character including \`'/'\`.
  7. \`*\` (single star, not immediately after \`')'\`): inline segment wildcard matching \`0+\` non-\`'/'\` characters.`,
    oracleCode: T7_ORACLE,
    backtrackingDecoyCode: T7_DECOY,
    ...buildT7Cases(),
  },
  {
    id: 'log-token-structural-filter',
    entryFn: 'matchLogStructure',
    spec: `Implement \`function matchLogStructure(pattern, logLine)\` returning \`boolean\` (exact full-string match of \`logLine\` against structural log pattern \`pattern\`):
- Operators:
  1. \`\\x\`: escaped literal character \`x\` (e.g. \`\\<\`, \`\\>\`, \`\\*\`, \`\\(\`, \`\\\\\`).
  2. Angle-bracket typed macros:
     - \`<INT>\`: optional \`'-'\` followed by \`1+\` ASCII digits \`0-9\`
     - \`<HEX>\`: \`1+\` hex digits \`[0-9a-fA-F]\`
     - \`<WORD>\`: \`1+\` ASCII word characters \`[A-Za-z0-9_]\`
     - \`<WS>\`: \`1+\` horizontal whitespace characters (\`' '\` or \`'\\t'\`)
     - \`<ANY>\`: \`0+\` of any character (including \`'\\n'\`)
     - \`<CHAR>\`: any single character
  3. \`(alt1|alt2|...)\`: grouping and \`|\` alternation (supports arbitrary nesting and empty branches).
  4. Postfix quantifiers \`*\` (0+), \`+\` (1+), and \`?\` (0 or 1) apply ONLY immediately after \`')'\` or \`'>'\` (quantifying a \`(...)\` group or \`<MACRO>\`).
  5. Standalone \`*\` (anywhere EXCEPT immediately after \`')'\` or \`'>'\`): inline non-whitespace wildcard matching \`0+\` characters other than \`' '\`, \`'\\t'\`, \`'\\r'\`, \`'\\n'\`.
  6. All other characters (including \`. \`, \`?\`, \`+\` when not after \`')'\` or \`'>'\`) match literally.`,
    oracleCode: T8_ORACLE,
    backtrackingDecoyCode: T8_DECOY,
    ...buildT8Cases(),
  },
  {
    id: 'iam-arn-policy-wildcard',
    entryFn: 'matchIamArnPattern',
    spec: `Implement \`function matchIamArnPattern(policyPattern, candidateArn, contextVars = {})\` returning \`boolean\`:
- ARN structure & field confinement:
  1. Split BOTH \`policyPattern\` and \`candidateArn\` on the first 5 colons \`':'\` into 6 fields: \`[prefix, partition, service, region, account, resource]\` (where field 5 \`resource\` retains everything after the 5th colon, including any \`':'\` or \`'/'\`). If either string has fewer than 5 colons or \`prefix !== 'arn'\`, return \`false\`.
  2. Each field \`1..5\` of \`policyPattern\` must match the corresponding field \`1..5\` of \`candidateArn\` in full (wildcards in fields \`1..4\` cannot cross field boundaries).
- Field pattern syntax:
  1. Policy variables \`\${key}\`:
     - \`\${*}\`, \`\${?}\`, and \`\${$}\` expand to literal characters \`'*'\`, \`'?'\`, and \`'$'\`.
     - Any other \`\${key}\` looks up \`Object.hasOwn(contextVars, key)\` (failing with \`false\` if missing or \`null\`/\`undefined\`) and matches \`String(contextVars[key])\` **strictly as literal characters** (any \`*\`, \`?\`, \`(\`, \`)\`, \`|\`, \`+\`, \`$\` inside \`contextVars[key]\` must NOT act as wildcards/operators).
  2. \`(alt1|alt2|...)\`: grouping and \`|\` alternation (supports arbitrary nesting and empty branches), optionally followed immediately after \`')'\` by \`*\` (0+), \`+\` (1+), or \`?\` (0 or 1).
  3. \`*\` (not after \`')'\`): \`0+\` of any character within that field; \`?\` (not after \`')'\`): \`1\` character within that field.`,
    oracleCode: T9_ORACLE,
    backtrackingDecoyCode: T9_DECOY,
    ...buildT9Cases(),
  },
  {
    id: 'semver-release-glob-filter',
    entryFn: 'matchReleaseTagFilter',
    spec: `Implement \`function matchReleaseTagFilter(filter, tag)\` returning \`boolean\` (exact full-string release tag filter where \`'.'\`, \`'-'\`, and \`'+'\` are structural release delimiters):
- Operators:
  1. \`\\x\`: escaped literal character \`x\` (works outside and inside \`[...]\` and \`{...}\`).
  2. \`?\` (not immediately after \`'}'\`): matches any single character EXCEPT \`'.'\`, \`'-'\`, \`'+'\`.
  3. \`*\` (single star, not immediately after \`'}'\`): matches \`0+\` characters EXCEPT \`'.'\`, \`'-'\`, \`'+'\`.
  4. \`**\`: matches \`0+\` of ANY character INCLUDING \`'.'\`, \`'-'\`, \`'+'\`.
  5. \`[...]\` and \`[!...]\`: character class matching one non-delimiter character (supports literals, \`a-z\`/\`0-9\` ranges, and \`\\x\` escapes; \`[!...]\` never matches \`'.'\`, \`'-'\`, or \`'+'\`).
  6. \`{alt1,alt2,...}\`: comma-separated brace alternation (supports arbitrary nesting and empty branches like \`{-rc.*,}\`), optionally followed immediately after \`'}'\` by postfix quantifier \`*\` (0+), \`+\` (1+), or \`?\` (0 or 1).`,
    oracleCode: T10_ORACLE,
    backtrackingDecoyCode: T10_DECOY,
    ...buildT10Cases(),
  },
];
