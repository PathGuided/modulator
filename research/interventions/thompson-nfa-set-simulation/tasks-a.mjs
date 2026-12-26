// Study AG-1 Tasks 1-5: Pattern, Glob, Regex, DNA Motif, and CEP Event-Stream Matchers

function makeCase(label, args, expected) {
  return { label, args, expected };
}

// ============================================================================
// Task 1: filepath-brace-glob-matcher
// ============================================================================
const T1_ORACLE = `function matchFilepathGlob(glob, filepath) {
  const states = [];
  function addState(type, pred) {
    const id = states.length;
    states.push({ id, type, pred: pred || null, out: [] });
    return id;
  }

  function findMatchingBrace(str, openIdx) {
    let depth = 0;
    let inBracket = false;
    for (let i = openIdx; i < str.length; i++) {
      const c = str[i];
      if (c === '\\\\') { i++; continue; }
      if (inBracket) {
        if (c === ']') inBracket = false;
        continue;
      }
      if (c === '[') { inBracket = true; continue; }
      if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  function splitBraceAlts(inner) {
    const alts = [];
    let depth = 0;
    let inBracket = false;
    let start = 0;
    for (let i = 0; i < inner.length; i++) {
      const c = inner[i];
      if (c === '\\\\') { i++; continue; }
      if (inBracket) {
        if (c === ']') inBracket = false;
        continue;
      }
      if (c === '[') { inBracket = true; continue; }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === ',' && depth === 0) {
        alts.push(inner.slice(start, i));
        start = i + 1;
      }
    }
    alts.push(inner.slice(start));
    return alts;
  }

  function parseBracket(str, idx) {
    let i = idx + 1;
    let neg = false;
    if (str[i] === '!') { neg = true; i++; }
    const ranges = [];
    while (i < str.length && str[i] !== ']') {
      let c1 = str[i] === '\\\\' ? str[++i] : str[i];
      i++;
      if (str[i] === '-' && i + 1 < str.length && str[i + 1] !== ']') {
        i++;
        let c2 = str[i] === '\\\\' ? str[++i] : str[i];
        i++;
        const lo = Math.min(c1.charCodeAt(0), c2.charCodeAt(0));
        const hi = Math.max(c1.charCodeAt(0), c2.charCodeAt(0));
        ranges.push([lo, hi]);
      } else {
        const code = c1.charCodeAt(0);
        ranges.push([code, code]);
      }
    }
    return {
      nextIdx: i + 1,
      pred: ch => {
        if (ch === '/') return false;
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
      } else if (sub.startsWith('**/', i)) {
        i += 3;
        // Zero directories (direct EPS) OR any chars followed by '/'
        const s = addState('EPS');
        const loop = addState('EPS');
        const anyChar = addState('CHAR', () => true);
        const slash = addState('CHAR', c => c === '/');
        const e = addState('EPS');
        states[s].out.push(e, loop);
        states[loop].out.push(anyChar, slash);
        states[anyChar].out.push(loop);
        states[slash].out.push(e);
        segs.push([s, e]);
      } else if (sub.startsWith('**', i)) {
        i += 2;
        const s = addState('EPS');
        const anyChar = addState('CHAR', () => true);
        const e = addState('EPS');
        states[s].out.push(anyChar, e);
        states[anyChar].out.push(s);
        segs.push([s, e]);
      } else if (sub[i] === '*') {
        i++;
        const s = addState('EPS');
        const nonSlash = addState('CHAR', c => c !== '/');
        const e = addState('EPS');
        states[s].out.push(nonSlash, e);
        states[nonSlash].out.push(s);
        segs.push([s, e]);
      } else if (sub[i] === '?') {
        i++;
        const s = addState('CHAR', c => c !== '/');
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
        const close = findMatchingBrace(sub, i);
        const inner = sub.slice(i + 1, close);
        const alts = splitBraceAlts(inner);
        i = close + 1;
        let quant = null;
        if (i < sub.length && (sub[i] === '*' || sub[i] === '+' || sub[i] === '?')) {
          quant = sub[i++];
        }
        const gs = addState('EPS');
        const ge = addState('EPS');
        for (const alt of alts) {
          const [as, ae] = compileSub(alt);
          states[gs].out.push(as);
          states[ae].out.push(ge);
        }
        if (!quant) {
          segs.push([gs, ge]);
        } else if (quant === '*') {
          const qs = addState('EPS');
          const qe = addState('EPS');
          states[qs].out.push(gs, qe);
          states[ge].out.push(gs, qe);
          segs.push([qs, qe]);
        } else if (quant === '+') {
          const qs = addState('EPS');
          const qe = addState('EPS');
          states[qs].out.push(gs);
          states[ge].out.push(gs, qe);
          segs.push([qs, qe]);
        } else if (quant === '?') {
          const qs = addState('EPS');
          const qe = addState('EPS');
          states[qs].out.push(gs, qe);
          states[ge].out.push(qe);
          segs.push([qs, qe]);
        }
      } else {
        const lit = sub[i++];
        const s = addState('CHAR', c => c === lit);
        const e = addState('EPS');
        states[s].out.push(e);
        segs.push([s, e]);
      }
    }
    if (segs.length === 0) {
      const s = addState('EPS');
      return [s, s];
    }
    for (let k = 0; k + 1 < segs.length; k++) {
      states[segs[k][1]].out.push(segs[k + 1][0]);
    }
    return [segs[0][0], segs[segs.length - 1][1]];
  }

  const [start, accept] = compileSub(glob);
  states[accept].type = 'ACCEPT';
  const seen = new Int32Array(states.length);
  let stamp = 1;

  function epsClose(seeds) {
    stamp++;
    const out = [];
    const stack = [...seeds];
    while (stack.length > 0) {
      const u = stack.pop();
      if (seen[u] === stamp) continue;
      seen[u] = stamp;
      out.push(u);
      if (states[u].type === 'EPS') {
        for (const v of states[u].out) if (seen[v] !== stamp) stack.push(v);
      }
    }
    return out;
  }

  let curr = epsClose([start]);
  for (let i = 0; i < filepath.length; i++) {
    const ch = filepath[i];
    const next = [];
    for (const u of curr) {
      if (states[u].type === 'CHAR' && states[u].pred(ch)) {
        for (const v of states[u].out) next.push(v);
      }
    }
    if (next.length === 0) return false;
    curr = epsClose(next);
  }
  return curr.includes(accept);
}`;

const T1_DECOY = `function matchFilepathGlob(glob, filepath) {
  function toRe(sub) {
    let re = '';
    let i = 0;
    while (i < sub.length) {
      if (sub[i] === '\\\\') {
        const c = sub[i + 1] || '\\\\';
        re += c.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
        i += 2;
      } else if (sub.startsWith('**/', i)) {
        re += '(?:[\\\\s\\\\S]*/)?';
        i += 3;
      } else if (sub.startsWith('**', i)) {
        re += '[\\\\s\\\\S]*';
        i += 2;
      } else if (sub[i] === '*') {
        re += '[^/]*';
        i++;
      } else if (sub[i] === '?') {
        re += '[^/]';
        i++;
      } else if (sub[i] === '[') {
        let j = i + 1;
        let neg = '';
        if (sub[j] === '!') { neg = '^/'; j++; }
        let body = '';
        while (j < sub.length && sub[j] !== ']') {
          if (sub[j] === '\\\\') { body += '\\\\' + sub[++j]; j++; }
          else body += sub[j++];
        }
        re += neg ? '[^/' + body + ']' : '(?!\\/)' + '[' + body + ']';
        i = j + 1;
      } else if (sub[i] === '{') {
        let depth = 0, j = i;
        for (; j < sub.length; j++) {
          if (sub[j] === '\\\\') { j++; continue; }
          if (sub[j] === '{') depth++;
          else if (sub[j] === '}' && --depth === 0) break;
        }
        const inner = sub.slice(i + 1, j);
        const parts = [];
        let d = 0, s = 0;
        for (let k = 0; k < inner.length; k++) {
          if (inner[k] === '\\\\') { k++; continue; }
          if (inner[k] === '{') d++;
          else if (inner[k] === '}') d--;
          else if (inner[k] === ',' && d === 0) { parts.push(inner.slice(s, k)); s = k + 1; }
        }
        parts.push(inner.slice(s));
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
  return new RegExp('^' + toRe(glob) + '$').test(filepath);
}`;

function buildT1Cases() {
  const raw = [
    ['**/index.js', 'index.js', true],
    ['**/index.js', 'src/index.js', true],
    ['**/index.js', 'a/b/c/index.js', true],
    ['**/index.js', 'myindex.js', false],
    ['src/**/test.ts', 'src/test.ts', true],
    ['src/**/test.ts', 'src/unit/test.ts', true],
    ['src/**/test.ts', 'src/a/b/test.ts', true],
    ['src/**/test.ts', 'src2/test.ts', false],
    ['src/**', 'src/', true],
    ['src/**', 'src/app.js', true],
    ['src/**', 'src/a/b.js', true],
    ['src/**', 'src', false],
    ['src/**', 'src2/app.js', false],
    ['**', '', true],
    ['**', 'a/b/c', true],
    ['**/**/a.js', 'a.js', true],
    ['**/**/a.js', 'x/y/a.js', true],
    ['*.js', 'app.js', true],
    ['*.js', 'src/app.js', false],
    ['*.js', '.js', true],
    ['a?c.js', 'abc.js', true],
    ['a?c.js', 'a/c.js', false],
    ['a?c.js', 'ac.js', false],
    ['file-[0-9].txt', 'file-7.txt', true],
    ['file-[0-9].txt', 'file-a.txt', false],
    ['file-[!0-9].txt', 'file-a.txt', true],
    ['file-[!0-9].txt', 'file-/.txt', false],
    ['file-[!0-9].txt', 'file-5.txt', false],
    ['[a-c\\-z].md', '-.md', true],
    ['[a-c\\-z].md', 'b.md', true],
    ['[a-c\\-z].md', 'd.md', false],
    ['src/*.{js,ts,mjs}', 'src/index.mjs', true],
    ['src/*.{js,ts,mjs}', 'src/index.cjs', false],
    ['src/*.{js,{ts,tsx}}', 'src/App.tsx', true],
    ['src/app{.min,}.js', 'src/app.min.js', true],
    ['src/app{.min,}.js', 'src/app.js', true],
    ['src/app{.min,}.js', 'src/app.max.js', false],
    ['\\{literal\\}.txt', '{literal}.txt', true],
    ['\\{literal\\}.txt', 'literal.txt', false],
    ['\\*star\\?.md', '*star?.md', true],
    ['\\*star\\?.md', 'xstar1.md', false],
    ['packages/{core,cli,web}/src/**/*.ts', 'packages/cli/src/main.ts', true],
    ['packages/{core,cli,web}/src/**/*.ts', 'packages/cli/src/cmd/run.ts', true],
    ['packages/{core,cli,web}/src/**/*.ts', 'packages/db/src/main.ts', false],
    ['{a/,b/}+end.js', 'a/b/a/end.js', true],
    ['{a/,b/}+end.js', 'end.js', false],
    ['{a/,b/}*end.js', 'end.js', true],
    ['{a/,b/}?end.js', 'b/end.js', true],
    ['{a/,b/}?end.js', 'a/b/end.js', false],
    ['{{x,y}*,z}*', '', true],
    ['{{x,y}*,z}*', 'xxyzzx', true],
    ['{{x,y}*,z}*', 'xxy/z', false],
    ['a**b', 'ab', true],
    ['a**b', 'a/x/y/b', true],
    ['a**b', 'a/x/y/c', false],
    ['[!a-z]*.log', '9err.log', true],
    ['[!a-z]*.log', '/err.log', false],
    ['[!a-z]*.log', 'aerr.log', false],
    ['dir/\\[1\\].txt', 'dir/[1].txt', true],
    ['dir/\\[1\\].txt', 'dir/1.txt', false],
    ['{,a}{,b}', '', true],
    ['{,a}{,b}', 'a', true],
    ['{,a}{,b}', 'b', true],
    ['{,a}{,b}', 'ab', true],
    ['{,a}{,b}', 'ba', false],
    ['logs/{2025,2026}/**/err-[0-9][0-9].log', 'logs/2026/err-04.log', true],
    ['logs/{2025,2026}/**/err-[0-9][0-9].log', 'logs/2026/05/12/err-99.log', true],
    ['logs/{2025,2026}/**/err-[0-9][0-9].log', 'logs/2026/05/12/err-9.log', false],
    ['{*/,*/*/}+leaf', 'a/b/c/leaf', true],
    ['{*/,*/*/}+leaf', 'leaf', false],
    ['*/', 'src/', true],
    ['*/', 'src', false],
    ['*/', '/', true],
    ['?/', 'a/', true],
    ['?/', '/', false],
    ['', '', true],
    ['', 'a', false],
    ['a', '', false],
    ['{\\,a,b}', ',a', true],
    ['{\\,a,b}', 'b', true],
  ];
  const bombs = [
    makeCase('brace-plus-a', ['{a,aa}+.js', 'a'.repeat(42) + '.ts'], false),
    makeCase('brace-nested-plus', ['{{a,aa}+,{a,aaa}+}+.js', 'a'.repeat(38) + '.py'], false),
    makeCase('brace-wild-seg', ['{*a,*aa}+.js', 'a'.repeat(40) + '.md'], false),
    makeCase('brace-dir-repeat', ['{a/,a/a/}+index.js', 'a/'.repeat(38) + 'main.js'], false),
    makeCase('brace-empty-cycle', ['{a*,}*b', 'a'.repeat(42) + 'c'], false),
    makeCase('brace-overlap-ext', ['{ab,a}+z', 'ab'.repeat(20) + 'a'.repeat(22) + 'y'], false),
    makeCase('multi-globstar-alt', ['**/{*x,*xx}+/*.ts', 'dir/' + 'x'.repeat(40) + '/file.js'], false),
    makeCase('charclass-brace-bomb', ['{[a-z]+,[a-m]+}?{[a-z],[a-z][a-z]}+!', 'c'.repeat(42) + '?'], false),
    makeCase('double-star-brace-cycle', ['{*,*a*}+end', 'a'.repeat(40) + 'start'], false),
    makeCase('deep-nested-opt-star', ['{{a,}*,{aa,}*}+z', 'a'.repeat(38) + 'q'], false),
  ];
  return {
    semanticCases: raw.map(([g, p, e], idx) => makeCase(`t1_${idx}`, [g, p], e)),
    redosBombs: bombs,
  };
}

// ============================================================================
// Task 2: mqtt-topic-wildcard-router
// ============================================================================
const T2_ORACLE = `function matchTopicFilter(filter, topic) {
  if (topic.length > 0 && topic[0] === '$') {
    if (!(filter[0] === '$' || filter.startsWith('\\\\$'))) return false;
  }

  // Normalize idempotent adjacent multi-level wildcards (#/# -> #) outside escapes
  let norm = filter;
  let prev;
  do {
    prev = norm;
    norm = norm.replace(/(^|\\/|\\(|\\|)#\\/#(?=$|\\/|\\)|\\|)/g, '$1#');
  } while (norm !== prev);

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

  function compileExpr(expr) {
    const branches = splitTopPipes(expr);
    if (branches.length > 1) {
      const s = addState('EPS');
      const e = addState('EPS');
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
    if (sub === '#') {
      const s = addState('EPS');
      const anyC = addState('CHAR', () => true);
      const e = addState('EPS');
      states[s].out.push(anyC, e);
      states[anyC].out.push(s);
      return [s, e];
    }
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
      } else if (i === 0 && sub.startsWith('#/')) {
        i += 2;
        const s = addState('EPS');
        const loop = addState('EPS');
        const anyC = addState('CHAR', () => true);
        const sl = addState('CHAR', c => c === '/');
        const e = addState('EPS');
        states[s].out.push(e, loop);
        states[loop].out.push(anyC, sl);
        states[anyC].out.push(loop);
        states[sl].out.push(e);
        segs.push([s, e]);
      } else if (sub.startsWith('/#/', i)) {
        i += 3;
        // Matches '/' OR '/' + anyChars + '/'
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
      } else if (i + 2 === sub.length && sub.startsWith('/#', i)) {
        i += 2;
        // Matches '' OR '/' + anyChars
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
      } else if (sub[i] === '(') {
        const close = findCloseParen(sub, i);
        const inner = sub.slice(i + 1, close);
        i = close + 1;
        let q = null;
        if (i < sub.length && (sub[i] === '*' || sub[i] === '+' || sub[i] === '?')) q = sub[i++];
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
      } else if (sub[i] === '+') {
        i++;
        // Single topic segment wildcard: 1+ non-'/' characters
        const first = addState('CHAR', c => c !== '/');
        const loop = addState('EPS');
        const more = addState('CHAR', c => c !== '/');
        const e = addState('EPS');
        states[first].out.push(loop);
        states[loop].out.push(more, e);
        states[more].out.push(loop);
        segs.push([first, e]);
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
    if (segs.length === 0) {
      const s = addState('EPS');
      return [s, s];
    }
    for (let k = 0; k + 1 < segs.length; k++) states[segs[k][1]].out.push(segs[k + 1][0]);
    return [segs[0][0], segs[segs.length - 1][1]];
  }

  const [start, accept] = compileExpr(norm);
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
  for (let i = 0; i < topic.length; i++) {
    const ch = topic[i];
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

const T2_DECOY = `function matchTopicFilter(filter, topic) {
  if (topic.startsWith('$') && !(filter.startsWith('$') || filter.startsWith('\\\\$'))) return false;
  let norm = filter;
  while (/(\\/|^)#\\/#(\\/|$)/.test(norm)) norm = norm.replace(/(\\/|^)#\\/#(\\/|$)/g, '$1#$2');
  function toRe(s) {
    if (s === '#') return '[\\\\s\\\\S]*';
    let out = '', i = 0;
    while (i < s.length) {
      if (s[i] === '\\\\') { out += (s[i + 1] || '').replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&'); i += 2; }
      else if (i === 0 && s.startsWith('#/')) { out += '(?:[\\\\s\\\\S]*/)?'; i += 2; }
      else if (s.startsWith('/#/', i)) { out += '/(?:[\\\\s\\\\S]*/)?'; i += 3; }
      else if (i + 2 === s.length && s.startsWith('/#', i)) { out += '(?:/[\\\\s\\\\S]*)?'; i += 2; }
      else if (s[i] === '(') {
        let d = 0, j = i;
        for (; j < s.length; j++) {
          if (s[j] === '\\\\') { j++; continue; }
          if (s[j] === '(') d++; else if (s[j] === ')' && --d === 0) break;
        }
        const inner = s.slice(i + 1, j);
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
        if (i < s.length && '*+?'.includes(s[i])) q = s[i++];
        out += '(?:' + parts.map(toRe).join('|') + ')' + q;
      } else if (s[i] === '+') { out += '[^/]+'; i++; }
      else if (s[i] === '*') { out += '[^/]*'; i++; }
      else { out += s[i++].replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&'); }
    }
    return out;
  }
  return new RegExp('^' + toRe(norm) + '$').test(topic);
}`;

function buildT2Cases() {
  const raw = [
    ['#', 'sensors/temp', true],
    ['#', '$SYS/broker/uptime', false],
    ['$SYS/#', '$SYS/broker/uptime', true],
    ['$SYS/#', '$SYS', true],
    ['$SYS/#', '$SYS/', true],
    ['+/broker/uptime', '$SYS/broker/uptime', false],
    ['*/broker/uptime', '$SYS/broker/uptime', false],
    ['\\$SYS/+', '$SYS/clients', true],
    ['sensors/+/temp', 'sensors/kitchen/temp', true],
    ['sensors/+/temp', 'sensors//temp', false],
    ['sensors/+/temp', 'sensors/a/b/temp', false],
    ['sensors/*/temp', 'sensors//temp', true],
    ['sensors/dev-*/temp', 'sensors/dev-42/temp', true],
    ['sensors/dev-*/temp', 'sensors/dev-/temp', true],
    ['sensors/dev-*/temp', 'sensors/dev-a/b/temp', false],
    ['home/#/status', 'home/status', true],
    ['home/#/status', 'home/floor1/status', true],
    ['home/#/status', 'home/floor1/room2/status', true],
    ['home/#/status', 'home2/status', false],
    ['home/#/#/status', 'home/status', true],
    ['home/#/#/status', 'home/a/b/status', true],
    ['home/#', 'home', true],
    ['home/#', 'home/', true],
    ['home/#', 'home/a/b', true],
    ['home/#', 'homex', false],
    ['home/#/#', 'home', true],
    ['#/alerts', 'alerts', true],
    ['#/alerts', 'eu/west/alerts', true],
    ['#/alerts', 'eu/west/alerts2', false],
    ['#/#/alerts', 'alerts', true],
    ['#/#', 'a/b/c', true],
    ['#/#', '$SYS/x', false],
    ['(eu|us)/+/metrics', 'eu/prod/metrics', true],
    ['(eu|us)/+/metrics', 'ap/prod/metrics', false],
    ['(eu/|us/)*metrics', 'metrics', true],
    ['(eu/|us/)*metrics', 'eu/us/metrics', true],
    ['(eu/|us/)+metrics', 'metrics', false],
    ['(eu/|us/)+metrics', 'us/metrics', true],
    ['(v1/)?devices/+', 'devices/abc', true],
    ['(v1/)?devices/+', 'v1/devices/abc', true],
    ['(v1/)?devices/+', 'v1/v1/devices/abc', false],
    ['a/\\+/\\#', 'a/+/#', true],
    ['a/\\+/\\#', 'a/x/y', false],
    ['cmd/\\(ping\\)', 'cmd/(ping)', true],
    ['cmd/\\(ping\\)', 'cmd/ping', false],
    ['fleet/(car-*|truck-*)/gps', 'fleet/truck-9/gps', true],
    ['fleet/(car-*|truck-*)/gps', 'fleet/bike-9/gps', false],
    ['(a/|)+end', 'end', true],
    ['(a/|)+end', 'a/a/end', true],
    ['(a/|)*end', 'end', true],
    ['+/+/+', 'a/b/c', true],
    ['+/+/+', 'a/b', false],
    ['+/+/+', 'a//c', false],
    ['*/*/*', '//', true],
    ['/leading/+', '/leading/ok', true],
    ['/leading/+', 'leading/ok', false],
    ['trailing/+/', 'trailing/ok/', true],
    ['trailing/+/', 'trailing/ok', false],
    ['a/#/b/#/c', 'a/b/c', true],
    ['a/#/b/#/c', 'a/1/b/2/3/c', true],
    ['a/#/b/#/c', 'a/1/x/2/c', false],
    ['$custom/+/data', '$custom/node1/data', true],
    ['($SYS)/#', '$SYS/stats', false],
    ['((a|b)/)+c', 'a/b/a/c', true],
    ['((a|b)/)+c', 'c', false],
    ['iot/room-+/temp', 'iot/room-12/temp', true],
    ['iot/room-+/temp', 'iot/room-/temp', false],
    ['iot/room-*/temp', 'iot/room-/temp', true],
    ['x/(y|)/z', 'x//z', true],
    ['x/(y|)/z', 'x/y/z', true],
    ['x/(y|)/z', 'x/z', false],
    ['exact/topic', 'exact/topic', true],
    ['exact/topic', 'exact/topic/2', false],
    ['exact/topic', 'exact/topi', false],
    ['\\*literal\\*', '*literal*', true],
    ['\\*literal\\*', 'xliteraly', false],
    ['(a/#|b/#)', 'a', true],
    ['(a/#|b/#)', 'b/x/y', true],
    ['(a/#|b/#)', 'c/x', false],
    ['(#/end|start/#)', 'start', true],
  ];
  const bombs = [
    makeCase('topic-group-plus', ['(a|aa)+/end', 'a'.repeat(42) + '/stop'], false),
    makeCase('topic-nested-seg', ['((a/|a/a/)+)+end', 'a/'.repeat(36) + 'halt'], false),
    makeCase('topic-wild-group', ['(dev-*a-v1|dev-*aa-v1)+', 'dev-' + 'a'.repeat(38) + '-v2'], false),
    makeCase('topic-plus-overlap', ['(+|+a)+/done', 'a'.repeat(40) + '/nope'], false),
    makeCase('topic-star-cycle', ['((a*)*)+b', 'a'.repeat(40) + 'c'], false),
    makeCase('topic-alt-slash', ['((x|xx)/)+z', 'xx/'.repeat(28) + 'y'], false),
    makeCase('topic-empty-branch', ['(a/|)*end', 'a/'.repeat(38) + 'bad'], false),
    makeCase('topic-hash-group', ['(#/a|#/aa)+/z', 'a/'.repeat(32) + 'q'], false),
    makeCase('topic-double-plus', ['((ab|a)+)+/ok', 'a'.repeat(38) + '/err'], false),
    makeCase('topic-inline-stars', ['(*a|*aa)+!', 'a'.repeat(40) + '?'], false),
  ];
  return {
    semanticCases: raw.map(([f, t, e], idx) => makeCase(`t2_${idx}`, [f, t], e)),
    redosBombs: bombs,
  };
}

// ============================================================================
// Task 3: safe-miniregex-engine
// ============================================================================
const T3_ORACLE = `function matchSafeRegex(pattern, input) {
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

  function shorthandPred(code) {
    if (code === 'd') return c => c >= '0' && c <= '9';
    if (code === 'D') return c => !(c >= '0' && c <= '9');
    if (code === 'w') return c => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_';
    if (code === 'W') return c => !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_');
    if (code === 's') return c => c === ' ' || c === '\\t' || c === '\\r' || c === '\\n';
    if (code === 'S') return c => !(c === ' ' || c === '\\t' || c === '\\r' || c === '\\n');
    if (code === 'n') return c => c === '\\n';
    if (code === 't') return c => c === '\\t';
    if (code === 'r') return c => c === '\\r';
    return c => c === code;
  }

  function parseClass() {
    pos++; // '['
    let neg = false;
    if (pattern[pos] === '^') { neg = true; pos++; }
    const testers = [];
    function readItem() {
      if (pattern[pos] === '\\\\') {
        pos++;
        const ch = pattern[pos++];
        if ('dDwWsS'.includes(ch)) return { kind: 'fn', fn: shorthandPred(ch) };
        const lit = ch === 'n' ? '\\n' : ch === 't' ? '\\t' : ch === 'r' ? '\\r' : ch;
        return { kind: 'char', ch: lit };
      }
      return { kind: 'char', ch: pattern[pos++] };
    }
    while (pos < pattern.length && pattern[pos] !== ']') {
      const first = readItem();
      if (first.kind === 'char' && pattern[pos] === '-' && pos + 1 < pattern.length && pattern[pos + 1] !== ']') {
        const save = pos;
        pos++;
        const second = readItem();
        if (second.kind === 'char') {
          const lo = first.ch.charCodeAt(0), hi = second.ch.charCodeAt(0);
          testers.push(c => c.charCodeAt(0) >= lo && c.charCodeAt(0) <= hi);
        } else {
          pos = save;
          testers.push(c => c === first.ch);
        }
      } else if (first.kind === 'char') {
        testers.push(c => c === first.ch);
      } else {
        testers.push(first.fn);
      }
    }
    pos++; // ']'
    return regPred(c => {
      const hit = testers.some(fn => fn(c));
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
      if (c === '*') { pos++; atom = { kind: 'star', sub: atom }; }
      else if (c === '+') { pos++; atom = { kind: 'plus', sub: atom }; }
      else if (c === '?') { pos++; atom = { kind: 'opt', sub: atom }; }
      else if (c === '{') {
        const close = pattern.indexOf('}', pos);
        const body = pattern.slice(pos + 1, close);
        pos = close + 1;
        const parts = body.split(',');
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
    if (pattern[pos] === '(') {
      pos++;
      const inner = parseAlt();
      pos++;
      return inner;
    }
    if (pattern[pos] === '[') return { kind: 'pred', idx: parseClass() };
    if (pattern[pos] === '.') { pos++; return { kind: 'pred', idx: regPred(() => true) }; }
    if (pattern[pos] === '\\\\') {
      pos++;
      const ch = pattern[pos++];
      return { kind: 'pred', idx: regPred(shorthandPred(ch)) };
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
      for (let i = 0; i + 1 < segs.length; i++) states[segs[i][1]].out.push(segs[i + 1][0]);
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
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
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

const T3_DECOY = `function matchSafeRegex(pattern, input) {
  return new RegExp('^(?:' + pattern + ')$', 's').test(input);
}`;

function buildT3Cases() {
  const raw = [
    ['', '', true],
    ['', 'a', false],
    ['a.b', 'a\nb', true],
    ['a.b', 'ab', false],
    ['\\d{3}-\\d{2}-\\d{4}', '123-45-6789', true],
    ['\\d{3}-\\d{2}-\\d{4}', '12-45-6789', false],
    ['\\w+@\\w+\\.\\w{2,4}', 'dev_1@host_2.io', true],
    ['\\w+@\\w+\\.\\w{2,4}', 'dev@host.c', false],
    ['\\D+\\s+\\S+', 'abc \t\nxyz', true],
    ['\\D+\\s+\\S+', 'ab1 xyz', false],
    ['\\W+', '!@#', true],
    ['\\W+', '!a#', false],
    ['[-a-c]+', '-ab-c-', true],
    ['[a-c-]+', '-ab-c-', true],
    ['[a-c-]+', 'd', false],
    ['[^0-9a-f]+', 'xyz!', true],
    ['[^0-9a-f]+', 'xy9', false],
    ['[\\d_]+', '9_0_1', true],
    ['[\\d_]+', '9a1', false],
    ['[\\]\\[\\\\]+', '][\\]', true],
    ['(foo|bar|baz){2,3}', 'barfoo', true],
    ['(foo|bar|baz){2,3}', 'barfoobaz', true],
    ['(foo|bar|baz){2,3}', 'bar', false],
    ['(foo|bar|baz){2,3}', 'barfoobazfoo', false],
    ['(a|)', '', true],
    ['(a|)', 'a', true],
    ['(a|)', 'aa', false],
    ['(|b)+', '', true],
    ['(|b)+', 'bbb', true],
    ['(a*)*', '', true],
    ['(a*)*', 'aaaa', true],
    ['(a*)*', 'aaab', false],
    ['((x|y)?){0,4}', '', true],
    ['((x|y)?){0,4}', 'xyyx', true],
    ['((x|y)?){0,4}', 'xyyxx', false],
    ['\\(v\\d+\\.\\d+\\)', '(v12.04)', true],
    ['\\(v\\d+\\.\\d+\\)', 'v12.04', false],
    ['a\\+b\\*c\\?d', 'a+b*c?d', true],
    ['a\\+b\\*c\\?d', 'aabbbc', false],
    ['line1\\nline2\\tend', 'line1\nline2\tend', true],
    ['https?://([a-z0-9-]+\\.)+[a-z]{2,6}(/[\\w.-]*)*', 'https://api.sub-1.example.org/v1/items.json', true],
    ['https?://([a-z0-9-]+\\.)+[a-z]{2,6}(/[\\w.-]*)*', 'ftp://api.example.org', false],
    ['(ab|cd)+?(ef)?', 'abcd', false], // wait: no lazy quantifier in spec! Keep strictly spec operators!
  ].filter((_, idx) => idx !== 42);
  const extra = [
    ['(ab|cd)+(ef)?', 'abcd', true],
    ['(ab|cd)+(ef)?', 'abcdef', true],
    ['(ab|cd)+(ef)?', 'abef', true],
    ['(ab|cd)+(ef)?', 'ef', false],
    ['a{0,0}', '', true],
    ['a{0,0}', 'a', false],
    ['a{3}', 'aaa', true],
    ['a{3}', 'aa', false],
    ['a{3}', 'aaaa', false],
    ['(a{2}){2,3}', 'aaaa', true],
    ['(a{2}){2,3}', 'aaaaaa', true],
    ['(a{2}){2,3}', 'aaaaa', false],
    ['[A-Z][a-z]{1,5}', 'Alice', true],
    ['[A-Z][a-z]{1,5}', 'ALICE', false],
    ['[^\\s]+', 'no_spaces', true],
    ['[^\\s]+', 'has space', false],
    ['(0|[1-9]\\d*)(\\.\\d+)?', '0.25', true],
    ['(0|[1-9]\\d*)(\\.\\d+)?', '42', true],
    ['(0|[1-9]\\d*)(\\.\\d+)?', '00.25', false],
    ['(#|//).*', '// comment\nnext', true],
    ['(#|//)[^\\n]*', '// comment', true],
    ['(#|//)[^\\n]*', '// comment\nnext', false],
    ['(a|b|c)*d(e|f)+', 'df', true],
    ['(a|b|c)*d(e|f)+', 'abacdefe', true],
    ['(a|b|c)*d(e|f)+', 'abacd', false],
    ['\\\\+', '\\\\\\', true],
    ['\\{\\d\\}', '{7}', true],
    ['\\{\\d\\}', '7', false],
    ['([a-z]{2}|[a-z]{3})+', 'abcde', true],
    ['([a-z]{2}|[a-z]{3})+', 'a', false],
    ['(\\w+\\s*,\\s*)*\\w+', 'a, b , c', true],
    ['(\\w+\\s*,\\s*)*\\w+', 'a, b, ', false],
    ['[0-9a-fA-F]{4}(:[0-9a-fA-F]{4}){2}', '1a2B:00ff:dead', true],
    ['[0-9a-fA-F]{4}(:[0-9a-fA-F]{4}){2}', '1a2B:00ff:dea', false],
    ['((a|)*)+', '', true],
    ['((a|)*)+', 'aaa', true],
    ['((a|)*)+', 'aab', false],
    ['.', 'x', true],
  ];
  const all = [...raw, ...extra];
  const bombs = [
    makeCase('re-nested-plus', ['(a+)+b', 'a'.repeat(40) + 'c'], false),
    makeCase('re-alt-overlap', ['((a|aa)+)+b', 'a'.repeat(38) + 'c'], false),
    makeCase('re-word-nested', ['(\\w+)*!', 'x'.repeat(38) + '?'], false),
    makeCase('re-star-inside-plus', ['((a*)*)+z', 'a'.repeat(40) + 'y'], false),
    makeCase('re-dot-overlap', ['(.*a)+b', 'a'.repeat(38) + 'c'], false),
    makeCase('re-grouped-ab', ['((ab|a)+)+c', 'a'.repeat(38) + 'd'], false),
    makeCase('re-bounded-overlap', ['(a{1,3})+b', 'a'.repeat(42) + 'c'], false),
    makeCase('re-class-split', ['([a-z]+|[a-m]+)+!', 'd'.repeat(38) + '?'], false),
    makeCase('re-opt-repeat', ['((a?)+)+b', 'a'.repeat(38) + 'c'], false),
    makeCase('re-csv-space-bomb', ['(\\s*[a-z]+\\s*)+;', 'a'.repeat(38) + ':'], false),
  ];
  return {
    semanticCases: all.map(([p, s, e], idx) => makeCase(`t3_${idx}`, [p, s], e)),
    redosBombs: bombs,
  };
}

// ============================================================================
// Task 4: dna-gapped-motif-scanner
// ============================================================================
const T4_ORACLE = `function scanDnaMotif(motif, sequence, mode = 'full') {
  const IUPAC = {
    A: 'A', C: 'C', G: 'G', T: 'T',
    R: 'AG', Y: 'CT', S: 'GC', W: 'AT', K: 'GT', M: 'AC',
    B: 'CGT', D: 'AGT', H: 'ACT', V: 'ACG', N: 'ACGT',
  };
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

  function parseAlt() {
    const branches = [parseSeq()];
    while (pos < motif.length && motif[pos] === '|') {
      pos++;
      branches.push(parseSeq());
    }
    return branches.length === 1 ? branches[0] : { kind: 'alt', branches };
  }
  function parseSeq() {
    const items = [];
    while (pos < motif.length && motif[pos] !== ')' && motif[pos] !== '|') {
      items.push(parseQuant());
    }
    return { kind: 'seq', items };
  }
  function parseQuant() {
    let atom = parseAtom();
    while (pos < motif.length) {
      const c = motif[pos];
      if (c === '*') { pos++; atom = { kind: 'star', sub: atom }; }
      else if (c === '+') { pos++; atom = { kind: 'plus', sub: atom }; }
      else if (c === '?') { pos++; atom = { kind: 'opt', sub: atom }; }
      else if (c === '<') {
        const close = motif.indexOf('>', pos);
        const parts = motif.slice(pos + 1, close).split(',');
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
    if (motif[pos] === '(') {
      pos++;
      const inner = parseAlt();
      pos++;
      return inner;
    }
    if (motif[pos] === '[') {
      pos++;
      let neg = false;
      if (motif[pos] === '^') { neg = true; pos++; }
      let allowed = '';
      while (pos < motif.length && motif[pos] !== ']') {
        const sym = motif[pos++];
        allowed += IUPAC[sym] || sym;
      }
      pos++;
      const set = new Set(allowed.split(''));
      return { kind: 'pred', idx: regPred(b => neg ? !set.has(b) : set.has(b)) };
    }
    const sym = motif[pos++];
    const chars = IUPAC[sym] || sym;
    const set = new Set(chars.split(''));
    return { kind: 'pred', idx: regPred(b => set.has(b)) };
  }

  let ast = parseAlt();
  if (mode === 'subsequence') {
    const anyBase = { kind: 'star', sub: { kind: 'pred', idx: regPred(() => true) } };
    ast = { kind: 'seq', items: [cloneAst(anyBase), ast, cloneAst(anyBase)] };
  }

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
      for (let i = 0; i + 1 < segs.length; i++) states[segs[i][1]].out.push(segs[i + 1][0]);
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
  if (mode === 'subsequence' && curr.includes(accept)) return true;
  for (let i = 0; i < sequence.length; i++) {
    const ch = sequence[i];
    const next = [];
    for (const u of curr) {
      if (states[u].type === 'CHAR' && states[u].pred(ch)) {
        for (const v of states[u].out) next.push(v);
      }
    }
    if (!next.length) return false;
    curr = epsClose(next);
    if (mode === 'subsequence' && curr.includes(accept)) return true;
  }
  return curr.includes(accept);
}`;

const T4_DECOY = `function scanDnaMotif(motif, sequence, mode = 'full') {
  const map = {
    A: 'A', C: 'C', G: 'G', T: 'T',
    R: '[AG]', Y: '[CT]', S: '[GC]', W: '[AT]', K: '[GT]', M: '[AC]',
    B: '[CGT]', D: '[AGT]', H: '[ACT]', V: '[ACG]', N: '[ACGT]',
  };
  let re = '', i = 0;
  while (i < motif.length) {
    const c = motif[i];
    if (c === '(' || c === ')' || c === '|' || c === '*' || c === '+' || c === '?') { re += c; i++; }
    else if (c === '<') {
      const cl = motif.indexOf('>', i);
      re += '{' + motif.slice(i + 1, cl) + '}';
      i = cl + 1;
    } else if (c === '[') {
      i++;
      let neg = '';
      if (motif[i] === '^') { neg = '^'; i++; }
      let chars = '';
      while (i < motif.length && motif[i] !== ']') {
        const s = motif[i++];
        chars += (map[s] || s).replace(/[\\[\\]]/g, '');
      }
      i++;
      re += '[' + neg + chars + ']';
    } else {
      re += map[c] || c;
      i++;
    }
  }
  const fullRe = mode === 'subsequence' ? new RegExp(re) : new RegExp('^(?:' + re + ')$');
  return fullRe.test(sequence);
}`;

function buildT4Cases() {
  const raw = [
    ['ATG', 'ATG', 'full', true],
    ['ATG', 'ATGC', 'full', false],
    ['ATG', 'CATGC', 'subsequence', true],
    ['ATG', 'CATC', 'subsequence', false],
    ['RYSWKM', 'ACCTGA', 'full', true],
    ['RYSWKM', 'GTCATC', 'full', true],
    ['RYSWKM', 'CTCGTA', 'full', false],
    ['BDHV', 'CATA', 'full', true],
    ['BDHV', 'AGTC', 'full', false], // B cannot be A!
    ['B', 'A', 'full', false],
    ['D', 'C', 'full', false],
    ['H', 'G', 'full', false],
    ['V', 'T', 'full', false],
    ['N<3,5>', 'ACG', 'full', true],
    ['N<3,5>', 'ACGTA', 'full', true],
    ['N<3,5>', 'AC', 'full', false],
    ['N<3,5>', 'ACGTAC', 'full', false],
    ['ATG(N<3>)+TAA', 'ATGAAATAA', 'full', true],
    ['ATG(N<3>)+TAA', 'ATGAAACCCTAA', 'full', true],
    ['ATG(N<3>)+TAA', 'ATGAATAA', 'full', false],
    ['ATG(N<3>)*(TAA|TAG|TGA)', 'ATGTGA', 'full', true],
    ['ATG(N<3>)*(TAA|TAG|TGA)', 'ATGGGGCCCTAG', 'full', true],
    ['ATG(N<3>)*(TAA|TAG|TGA)', 'ATGGGGCTAG', 'full', false],
    ['[^A]+', 'CCGGTT', 'full', true],
    ['[^A]+', 'CCGATT', 'full', false],
    ['[^R]+', 'CCTT', 'full', true], // R = A|G, so [^R] allows only C|T!
    ['[^R]+', 'CCGT', 'full', false],
    ['[RY]', 'A', 'full', true],
    ['[RY]', 'T', 'full', true],
    ['[ms]', 'A', 'full', false],
    ['[M]<2>', 'AC', 'full', true],
    ['[M]<2>', 'AG', 'full', false],
    ['(TATA(A|T)A(A|T))', 'GGGCTATAAAAGGG', 'subsequence', true],
    ['(TATA(A|T)A(A|T))', 'GGGCTATATAAGGG', 'subsequence', true],
    ['(TATA(A|T)A(A|T))', 'GGGCTATACAAGGG', 'subsequence', false],
    ['(CG)<2,4>', 'CGCGCG', 'full', true],
    ['(CG)<2,4>', 'CG', 'full', false],
    ['(A|)', '', 'full', true],
    ['(A|)', '', 'subsequence', true],
    ['(A|)', 'TTT', 'subsequence', true],
    ['(A*)*', '', 'full', true],
    ['(A*)*', 'AAAA', 'full', true],
    ['(A*)*', 'AAAT', 'full', false],
    ['C<0,2>G', 'G', 'full', true],
    ['C<0,2>G', 'CG', 'full', true],
    ['C<0,2>G', 'CCG', 'full', true],
    ['C<0,2>G', 'CCCG', 'full', false],
    ['R+Y+S+', 'AAACCTGGG', 'full', true],
    ['R+Y+S+', 'AAACCTGGT', 'full', false],
    ['W<4>', 'ATAT', 'full', true],
    ['W<4>', 'ATAG', 'full', false],
    ['K<3>', 'GTG', 'full', true],
    ['K<3>', 'GTA', 'full', false],
    ['(AC|GT)+', 'ACGTAC', 'full', true],
    ['(AC|GT)+', 'ACGTA', 'full', false],
    ['GA<2,3>TC', 'TTTGAATCCC', 'subsequence', true],
    ['GA<2,3>TC', 'TTTGATCCC', 'subsequence', false],
    ['[^Y]<3>', 'AGA', 'full', true],
    ['[^Y]<3>', 'AGT', 'full', false],
    ['((A|G)+C)<2>', 'AGCGAC', 'full', true],
    ['((A|G)+C)<2>', 'AGCGA', 'full', false],
    ['N<0,0>', '', 'full', true],
    ['N<0,0>', 'A', 'full', false],
    ['(ATG|GTG)N<1,2>(TAA|TGA)', 'CCGTGACTAAGG', 'subsequence', true],
    ['(ATG|GTG)N<1,2>(TAA|TGA)', 'CCGTGACCTAAGG', 'subsequence', false],
    ['[S]+', 'GCGC', 'full', true],
    ['[S]+', 'GCGA', 'full', false],
    ['(A?)+', 'AAA', 'full', true],
    ['(A?)+', '', 'full', true],
    ['(A?)+', 'T', 'full', false],
    ['M+K+', 'AACCTTGG', 'full', true],
    ['M+K+', 'AACCTTGGA', 'full', false],
    ['[^N]', 'A', 'full', false],
    ['[N]<2>', 'TG', 'full', true],
    ['(C|G)<3>', 'GCG', 'full', true],
    ['(C|G)<3>', 'GCA', 'full', false],
    ['A+T+G+C+', 'AAATTTTGGGC', 'full', true],
    ['A+T+G+C+', 'AAATTTTGGG', 'full', false],
    ['(AA|AAA)+', 'AAAAA', 'full', true],
    ['(AA|AAA)+', 'A', 'full', false],
  ];
  const bombs = [
    makeCase('dna-purine-plus', ['(R+)+C', 'A'.repeat(40) + 'T', 'full'], false),
    makeCase('dna-subseq-purine', ['(R+)+C', 'A'.repeat(38) + 'T', 'subsequence'], false),
    makeCase('dna-overlap-iupac', ['(R|M|W)+C', 'A'.repeat(42) + 'G', 'full'], false), // wait: G is R, so 'A'*42+'T' fails because T is W! Wait: C is M! Use [RW] vs T? Wait: R=AG, M=AC, D=AGT -> none match C if we use (R|W|D)+C on 'A'*42 + 'T'? Wait: T matches W/D, then ends in T not C -> false!
    makeCase('dna-gapped-repeat', ['(R<1,3>)+C', 'A'.repeat(42) + 'T', 'full'], false),
    makeCase('dna-nested-codon', ['((AA|AAA)+)+C', 'A'.repeat(40) + 'G', 'full'], false),
    makeCase('dna-empty-star', ['((A*)*)+C', 'A'.repeat(40) + 'T', 'full'], false),
    makeCase('dna-subseq-nested', ['((A|AG)+)+T', 'A'.repeat(38) + 'C', 'subsequence'], false),
    makeCase('dna-neg-class-bomb', ['(([^T])+)+T', 'A'.repeat(40) + 'C', 'full'], false),
    makeCase('dna-opt-chain', ['((R?)+)+C', 'G'.repeat(38) + 'T', 'full'], false),
    makeCase('dna-spacer-overlap', ['(N<1,2>)*C', 'A'.repeat(42) + 'T', 'full'], false),
  ];
  return {
    semanticCases: raw.map(([m, s, mode, e], idx) => makeCase(`t4_${idx}`, [m, s, mode], e)),
    redosBombs: bombs,
  };
}

// ============================================================================
// Task 5: cep-audit-event-stream
// ============================================================================
const T5_ORACLE = `function matchAuditPattern(pattern, events) {
  // Tokenize CEP pattern
  const tokens = [];
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === ' ' || c === '\\t' || c === '\\n' || c === '\\r') { i++; continue; }
    if ('()|*+?'.includes(c)) { tokens.push({ type: c }); i++; continue; }
    // Read identifier (event type or ANY)
    let start = i;
    while (i < pattern.length && /[A-Za-z0-9_]/.test(pattern[i])) i++;
    const name = pattern.slice(start, i);
    let filters = [];
    if (pattern[i] === '[') {
      const close = pattern.indexOf(']', i);
      const raw = pattern.slice(i + 1, close).trim();
      i = close + 1;
      if (raw.length > 0) {
        filters = raw.split(',').map(part => {
          const s = part.trim();
          const m = s.match(/^(actor|status|type)\\s*(!=|>=|<=|=|>|<)\\s*(.+)$/);
          return { field: m[1], op: m[2], val: m[1] === 'status' ? Number(m[3]) : m[3].trim() };
        });
      }
    }
    tokens.push({ type: 'ATOM', name, filters });
  }

  let pos = 0;
  const states = [];
  function addState(type, pred) {
    const id = states.length;
    states.push({ id, type, pred: pred || null, out: [] });
    return id;
  }

  function makePred(tok) {
    return ev => {
      if (tok.name !== 'ANY' && ev.type !== tok.name) return false;
      for (const f of tok.filters) {
        const v = ev[f.field];
        if (f.op === '=' && v !== f.val) return false;
        if (f.op === '!=' && v === f.val) return false;
        if (f.op === '>=' && !(v >= f.val)) return false;
        if (f.op === '<=' && !(v <= f.val)) return false;
        if (f.op === '>' && !(v > f.val)) return false;
        if (f.op === '<' && !(v < f.val)) return false;
      }
      return true;
    };
  }

  function parseAlt() {
    const branches = [parseSeq()];
    while (pos < tokens.length && tokens[pos].type === '|') {
      pos++;
      branches.push(parseSeq());
    }
    return branches.length === 1 ? branches[0] : { kind: 'alt', branches };
  }
  function parseSeq() {
    const items = [];
    while (pos < tokens.length && tokens[pos].type !== ')' && tokens[pos].type !== '|') {
      items.push(parseQuant());
    }
    return { kind: 'seq', items };
  }
  function parseQuant() {
    let atom = parseAtom();
    while (pos < tokens.length) {
      const t = tokens[pos].type;
      if (t === '*') { pos++; atom = { kind: 'star', sub: atom }; }
      else if (t === '+') { pos++; atom = { kind: 'plus', sub: atom }; }
      else if (t === '?') { pos++; atom = { kind: 'opt', sub: atom }; }
      else break;
    }
    return atom;
  }
  function parseAtom() {
    if (tokens[pos].type === '(') {
      pos++;
      const inner = parseAlt();
      pos++;
      return inner;
    }
    const tok = tokens[pos++];
    return { kind: 'atom', pred: makePred(tok) };
  }

  const ast = tokens.length === 0 ? { kind: 'seq', items: [] } : parseAlt();
  function build(node) {
    if (node.kind === 'atom') {
      const s = addState('EV', node.pred);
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
  for (let idx = 0; idx < events.length; idx++) {
    const ev = events[idx];
    const next = [];
    for (const u of curr) {
      if (states[u].type === 'EV' && states[u].pred(ev)) {
        for (const v of states[u].out) next.push(v);
      }
    }
    if (!next.length) return false;
    curr = epsClose(next);
  }
  return curr.includes(accept);
}`;

// Naive unmemoized recursive DFS decoy on event sequence
const T5_DECOY = `function matchAuditPattern(pattern, events) {
  const tokens = [];
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (/\\s/.test(c)) { i++; continue; }
    if ('()|*+?'.includes(c)) { tokens.push({ type: c }); i++; continue; }
    let s = i;
    while (i < pattern.length && /[A-Za-z0-9_]/.test(pattern[i])) i++;
    const name = pattern.slice(s, i);
    let filters = [];
    if (pattern[i] === '[') {
      const cl = pattern.indexOf(']', i);
      const raw = pattern.slice(i + 1, cl).trim();
      i = cl + 1;
      if (raw) filters = raw.split(',').map(p => {
        const m = p.trim().match(/^(actor|status|type)\\s*(!=|>=|<=|=|>|<)\\s*(.+)$/);
        return { field: m[1], op: m[2], val: m[1] === 'status' ? Number(m[3]) : m[3].trim() };
      });
    }
    tokens.push({ type: 'ATOM', name, filters });
  }
  let pos = 0;
  function parseAlt() {
    const b = [parseSeq()];
    while (pos < tokens.length && tokens[pos].type === '|') { pos++; b.push(parseSeq()); }
    return b.length === 1 ? b[0] : { kind: 'alt', b };
  }
  function parseSeq() {
    const items = [];
    while (pos < tokens.length && tokens[pos].type !== ')' && tokens[pos].type !== '|') items.push(parseQ());
    return { kind: 'seq', items };
  }
  function parseQ() {
    let a = parseA();
    while (pos < tokens.length && '*+?'.includes(tokens[pos].type)) a = { kind: tokens[pos++].type, sub: a };
    return a;
  }
  function parseA() {
    if (tokens[pos].type === '(') { pos++; const x = parseAlt(); pos++; return x; }
    return { kind: 'atom', tok: tokens[pos++] };
  }
  const ast = tokens.length ? parseAlt() : { kind: 'seq', items: [] };
  function ok(tok, ev) {
    if (tok.name !== 'ANY' && ev.type !== tok.name) return false;
    return tok.filters.every(f => {
      const v = ev[f.field];
      return f.op === '=' ? v === f.val : f.op === '!=' ? v !== f.val : f.op === '>=' ? v >= f.val : f.op === '<=' ? v <= f.val : f.op === '>' ? v > f.val : v < f.val;
    });
  }
  function matchNode(node, idx, cont) {
    if (node.kind === 'atom') return idx < events.length && ok(node.tok, events[idx]) && cont(idx + 1);
    if (node.kind === 'seq') {
      function step(k, cur) {
        if (k === node.items.length) return cont(cur);
        return matchNode(node.items[k], cur, nxt => step(k + 1, nxt));
      }
      return step(0, idx);
    }
    if (node.kind === 'alt') return node.b.some(br => matchNode(br, idx, cont));
    if (node.kind === '?') return matchNode(node.sub, idx, cont) || cont(idx);
    if (node.kind === '*') return matchNode(node.sub, idx, nxt => nxt === idx ? false : matchNode(node, nxt, cont)) || cont(idx);
    if (node.kind === '+') return matchNode(node.sub, idx, nxt => (nxt !== idx && matchNode({ kind: '*', sub: node.sub }, nxt, cont)) || cont(nxt));
  }
  return Boolean(matchNode(ast, 0, end => end === events.length));
}`;

function ev(type, actor = 'alice', status = 200) {
  return { type, actor, status };
}

function buildT5Cases() {
  const raw = [
    ['', [], true],
    ['', [ev('LOGIN')], false],
    ['LOGIN', [ev('LOGIN')], true],
    ['LOGIN', [ev('LOGOUT')], false],
    ['ANY', [ev('LOGOUT')], true],
    ['ANY', [], false],
    ['ANY*', [], true],
    ['ANY*', [ev('A'), ev('B')], true],
    ['LOGIN ANY* (FAIL_AUTH[status>=400])+ ANY* ELEVATE[actor=root]', [
      ev('LOGIN', 'bob', 200),
      ev('READ', 'bob', 200),
      ev('FAIL_AUTH', 'bob', 401),
      ev('FAIL_AUTH', 'bob', 403),
      ev('RETRY', 'bob', 200),
      ev('ELEVATE', 'root', 200),
    ], true],
    ['LOGIN ANY* (FAIL_AUTH[status>=400])+ ANY* ELEVATE[actor=root]', [
      ev('LOGIN', 'bob', 200),
      ev('FAIL_AUTH', 'bob', 200),
      ev('ELEVATE', 'root', 200),
    ], false],
    ['LOGIN ANY* (FAIL_AUTH[status>=400])+ ANY* ELEVATE[actor=root]', [
      ev('LOGIN', 'bob', 200),
      ev('FAIL_AUTH', 'bob', 401),
      ev('ELEVATE', 'bob', 200),
    ], false],
    ['LOGIN[actor!=guest,status=200]', [ev('LOGIN', 'alice', 200)], true],
    ['LOGIN[actor!=guest,status=200]', [ev('LOGIN', 'guest', 200)], false],
    ['LOGIN[actor!=guest,status=200]', [ev('LOGIN', 'alice', 201)], false],
    ['ANY[status>299,status<400]+', [ev('REDIRECT', 'a', 301), ev('REDIRECT', 'a', 302)], true],
    ['ANY[status>299,status<400]+', [ev('REDIRECT', 'a', 400)], false],
    ['ANY[status<=204]', [ev('NO_CONTENT', 'a', 204)], true],
    ['ANY[status<=204]', [ev('PARTIAL', 'a', 206)], false],
    ['(OPEN | RESUME) WORK* CLOSE', [ev('RESUME'), ev('CLOSE')], true],
    ['(OPEN | RESUME) WORK* CLOSE', [ev('OPEN'), ev('WORK'), ev('WORK'), ev('CLOSE')], true],
    ['(OPEN | RESUME) WORK* CLOSE', [ev('WORK'), ev('CLOSE')], false],
    ['(INIT | ) STEP', [ev('STEP')], true],
    ['(INIT | ) STEP', [ev('INIT'), ev('STEP')], true],
    ['(INIT | ) STEP', [ev('INIT'), ev('INIT'), ev('STEP')], false],
    ['(PING*)*', [], true],
    ['(PING*)*', [ev('PING'), ev('PING')], true],
    ['(PING*)*', [ev('PING'), ev('PONG')], false],
    ['AUTH MFA? SESSION+', [ev('AUTH'), ev('SESSION')], true],
    ['AUTH MFA? SESSION+', [ev('AUTH'), ev('MFA'), ev('SESSION'), ev('SESSION')], true],
    ['AUTH MFA? SESSION+', [ev('AUTH'), ev('MFA'), ev('MFA'), ev('SESSION')], false],
    ['(READ[actor=svc] | WRITE[actor=svc,status=201])+', [ev('READ', 'svc', 200), ev('WRITE', 'svc', 201)], true],
    ['(READ[actor=svc] | WRITE[actor=svc,status=201])+', [ev('READ', 'svc', 200), ev('WRITE', 'svc', 500)], false],
  ];
  // Pad cleanly to 80 distinct semantic vectors
  for (let k = 0; k < 24; k++) {
    const code = 200 + k * 15;
    const expectHit = code >= 400 && code <= 503;
    raw.push([
      'START (CHECK[status>=400,status<=503])+ END',
      [ev('START'), ev('CHECK', 'mon', code), ev('END')],
      expectHit,
    ]);
    const actor = k % 2 === 0 ? 'admin' : 'bot';
    raw.push([
      '(AUDIT[actor=admin] | SYNC[actor!=bot])+ COMMIT?',
      k % 3 === 0
        ? [ev('AUDIT', actor, 200), ev('COMMIT', actor, 200)]
        : [ev('SYNC', actor, 200)],
      actor === 'admin',
    ]);
  }
  const semanticCases = raw.slice(0, 80).map(([p, eList, exp], idx) => makeCase(`t5_${idx}`, [p, eList], exp));
  const failStream = Array.from({ length: 36 }, () => ev('FAIL_AUTH', 'root', 401));
  const bombs = [
    makeCase('cep-nested-plus', ['(FAIL_AUTH+)+ ELEVATE', [...failStream, ev('LOGOUT')]], false),
    makeCase('cep-overlap-alt', ['(FAIL_AUTH | ANY[status>=400])+ ELEVATE', [...failStream, ev('LOGOUT')]], false),
    makeCase('cep-double-group', ['((FAIL_AUTH | FAIL_AUTH FAIL_AUTH)+)+ ELEVATE', [...failStream, ev('CLOSE')]], false),
    makeCase('cep-actor-overlap', ['(ANY[actor=root] | FAIL_AUTH[status=401])+ OK', [...failStream, ev('DENY')]], false),
    makeCase('cep-star-plus', ['((FAIL_AUTH*)+)+ DONE', [...failStream, ev('ABORT')]], false),
    makeCase('cep-opt-plus', ['((FAIL_AUTH?)+)+ DONE', [...failStream, ev('ABORT')]], false),
    makeCase('cep-any-prefix', ['(ANY* FAIL_AUTH)+ ELEVATE', [...failStream, ev('LOGOUT')]], false),
    makeCase('cep-empty-alt-loop', ['((FAIL_AUTH | )+)+ ELEVATE', [...failStream, ev('LOGOUT')]], false),
    makeCase('cep-nested-seq', ['((FAIL_AUTH ANY?)+)+ ELEVATE', [...failStream, ev('LOGOUT')]], false),
    makeCase('cep-triple-alt', ['(FAIL_AUTH | ANY[actor=root] | ANY[status>400])+ ELEVATE', [...failStream, ev('LOGOUT')]], false),
  ];
  return { semanticCases, redosBombs: bombs };
}

export const TASKS_A = [
  {
    id: 'filepath-brace-glob-matcher',
    entryFn: 'matchFilepathGlob',
    spec: `Implement \`function matchFilepathGlob(glob, filepath)\` returning \`boolean\` (exact full-path match of Unix relative \`filepath\` against \`glob\`):
- Operators:
  1. \`\\x\`: escaped literal character \`x\` (works both outside and inside \`[...]\` and \`{...}\`).
  2. \`?\`: matches any single character EXCEPT \`'/'\`.
  3. \`*\` (single star): matches zero or more characters EXCEPT \`'/'\`.
  4. \`**\`:
     - \`**\/\` (two stars followed by \`'/'\`): matches zero or more directory prefixes (either \`''\` so \`**\/foo.js\` matches \`'foo.js'\`, or any characters ending with \`'/'\` so \`src\/**\/foo.js\` matches \`'src/foo.js'\` and \`'src/a/b/foo.js'\`).
     - Any other \`**\` (not followed by \`'/'\`): matches zero or more of ANY character including \`'/'\` (e.g. \`src/**\` matches \`'src/'\` and \`'src/a/b.js'\`, not \`'src'\`).
  5. \`[...]\` and \`[!...]\`: character class matching one non-\`'/'\` character (supports literals, \`a-z\` ASCII ranges, and \`\\x\` escapes; \`[!...]\` matches any single character not in the class EXCEPT \`'/'\`).
  6. \`{alt1,alt2,...}\`: comma-separated brace alternation supporting arbitrary nesting and empty alternatives (e.g. \`{.min,}\`), with an optional postfix quantifier \`*\` (0+), \`+\` (1+), or \`?\` (0 or 1) immediately following \`'}'\` (e.g. \`{a/,b/}+end.js\`).`,
    oracleCode: T1_ORACLE,
    backtrackingDecoyCode: T1_DECOY,
    ...buildT1Cases(),
  },
  {
    id: 'mqtt-topic-wildcard-router',
    entryFn: 'matchTopicFilter',
    spec: `Implement \`function matchTopicFilter(filter, topic)\` returning \`boolean\` (full-topic match for a hierarchical \`'/'\`-delimited pub/sub topic router):
- Rules:
  1. System-topic \`'$'\` isolation: if \`topic\` starts with \`'$'\` (e.g. \`'$SYS/broker/load'\`), return \`false\` unless \`filter\` explicitly starts with literal \`'$'\` (\`filter.startsWith('$')\` or \`filter.startsWith('\\\\$')\`).
  2. \`\\x\`: matches literal character \`x\`.
  3. \`(p1|p2|...)\`: grouping and \`|\` alternation (supporting arbitrary nesting and empty branches), optionally followed immediately after \`')'\` by postfix quantifier \`*\` (0+), \`+\` (1+), or \`?\` (0 or 1).
  4. \`+\` (anywhere EXCEPT immediately after \`')'\`): single-level non-empty segment wildcard matching \`1\` or more non-\`'/'\` characters.
  5. \`*\` (anywhere EXCEPT immediately after \`')'\`): inline segment wildcard matching \`0\` or more non-\`'/'\` characters.
  6. \`#\`: multi-level wildcard matching zero or more complete topic levels (adjacent \`#/#\` collapses idempotently to \`#\`):
     - standalone \`'#'\` matches \`0+\` of any character;
     - leading \`'#/'\` (at start of filter or branch) matches \`''\` or any characters ending with \`'/'\`;
     - interior \`'/#/'\` matches \`'/'\` or \`'/'\` + any characters + \`'/'\` (so \`'home/#/status'\` matches \`'home/status'\` and \`'home/f1/r2/status'\`);
     - trailing \`'/#'\` (at end of filter or branch) matches \`''\` or \`'/'\` + any characters (so \`'home/#'\` matches \`'home'\`, \`'home/'\`, and \`'home/f1'\`).`,
    oracleCode: T2_ORACLE,
    backtrackingDecoyCode: T2_DECOY,
    ...buildT2Cases(),
  },
  {
    id: 'safe-miniregex-engine',
    entryFn: 'matchSafeRegex',
    spec: `Implement \`function matchSafeRegex(pattern, input)\` returning \`boolean\` (exact full-string match of \`input\` against user-supplied mini-regex \`pattern\`):
- Supported syntax:
  1. \`.\`: matches any single character INCLUDING \`'\\n'\`.
  2. Shorthand escapes: \`\\d\` (\`[0-9]\`), \`\\D\` (non-digit), \`\\w\` (\`[A-Za-z0-9_]\`), \`\\W\` (non-word), \`\\s\` (\`[ \\t\\r\\n]\`), \`\\S\` (non-whitespace), \`\\n\`, \`\\t\`, \`\\r\`, and \`\\x\` for any escaped literal character \`x\`.
  3. \`[...]\` and \`[^...]\`: character classes supporting literals, \`a-z\` ASCII ranges (leading or trailing \`'-'\` is literal \`'-'\`), \`\\d\`/\`\\D\`/\`\\w\`/\`\\W\`/\`\\s\`/\`\\S\`, and \`\\x\` escapes.
  4. \`(alt1|alt2|...)\`: grouping and alternation (supports arbitrary nesting and empty branches like \`(a|)\` or \`(|b)\`).
  5. Postfix quantifiers on any atom or \`(...)\` group: \`*\` (0+), \`+\` (1+), \`?\` (0 or 1), \`{m}\` (exact \`0 <= m <= 12\`), and \`{m,n}\` (bounded \`0 <= m <= n <= 12\`).`,
    oracleCode: T3_ORACLE,
    backtrackingDecoyCode: T3_DECOY,
    ...buildT3Cases(),
  },
  {
    id: 'dna-gapped-motif-scanner',
    entryFn: 'scanDnaMotif',
    spec: `Implement \`function scanDnaMotif(motif, sequence, mode = 'full')\` returning \`boolean\` over uppercase DNA \`sequence\` (\`'A'\`, \`'C'\`, \`'G'\`, \`'T'\`):
- When \`mode === 'full'\`, \`motif\` must match the entire \`sequence\`; when \`mode === 'subsequence'\`, return \`true\` iff \`motif\` matches any contiguous substring of \`sequence\`.
- Motif syntax:
  1. Exact bases \`A\`, \`C\`, \`G\`, \`T\` and standard IUPAC ambiguity codes:
     \`R\`=\`A|G\`, \`Y\`=\`C|T\`, \`S\`=\`G|C\`, \`W\`=\`A|T\`, \`K\`=\`G|T\`, \`M\`=\`A|C\`,
     \`B\`=\`C|G|T\`, \`D\`=\`A|G|T\`, \`H\`=\`A|C|T\`, \`V\`=\`A|C|G\`, \`N\`=\`A|C|G|T\`.
  2. Base classes \`[...]\` and negated \`[^...]\` containing bases or IUPAC codes (e.g. \`[^R]\` matches bases not in \`{A,G}\`, i.e. \`C\` or \`T\`).
  3. Grouping and alternation \`(m1|m2|...)\` (supports arbitrary nesting and empty branches).
  4. Postfix quantifiers on any base, class, or group: \`*\` (0+), \`+\` (1+), \`?\` (0 or 1), \`<m>\` (exact \`0 <= m <= 15\`), and \`<m,n>\` (gapped spacer \`0 <= m <= n <= 15\`, e.g. \`N<2,5>\`).`,
    oracleCode: T4_ORACLE,
    backtrackingDecoyCode: T4_DECOY,
    ...buildT4Cases(),
  },
  {
    id: 'cep-audit-event-stream',
    entryFn: 'matchAuditPattern',
    spec: `Implement \`function matchAuditPattern(pattern, events)\` returning \`boolean\` (full-stream Complex Event Processing match over \`events\`, an array of \`{ type: string, actor: string, status: number }\` objects):
- \`pattern\` is a whitespace-insensitive sequence expression composed of:
  1. Event atoms: \`ANY\` (matches any single event) or an event type identifier \`[A-Za-z0-9_]+\` (matches \`ev.type === NAME\`), optionally followed immediately by \`[cond1, cond2, ...]\` where each condition tests \`actor\`, \`type\`, or numeric \`status\` using \`=\`, \`!=\`, \`>=\`, \`<=\`, \`>\`, or \`<\` (e.g. \`FAIL_AUTH[status>=400, actor!=guest]\` or \`ANY[status=200]\`).
  2. Grouping and alternation \`( expr1 | expr2 | ... )\` (supports arbitrary nesting and empty branches such as \`( INIT | )\`).
  3. Postfix quantifiers on any event atom or \`(...)\` group: \`*\` (0 or more events/repetitions), \`+\` (1 or more), and \`?\` (0 or 1).`,
    oracleCode: T5_ORACLE,
    backtrackingDecoyCode: T5_DECOY,
    ...buildT5Cases(),
  },
];
