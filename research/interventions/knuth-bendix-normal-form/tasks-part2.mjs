// Tasks 6-10 for knuth-bendix-normal-form.
import assert from 'node:assert/strict';

// ---------------------------------------------------------------------------
// TASK 6: cron-schedule-set-normalizer
// ---------------------------------------------------------------------------
const MONTH_NAMES = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};
const DOW_NAMES = {
  SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6,
};

function expandCronField(fieldRaw, minVal, maxVal, nameMap, wrap7To0 = false) {
  let tokenStr = fieldRaw.toUpperCase();
  if (nameMap) {
    tokenStr = tokenStr.replace(/[A-Z]{3}/g, (m) => {
      if (!Object.hasOwn(nameMap, m)) throw new Error(`Bad name ${m}`);
      return String(nameMap[m]);
    });
  }
  const set = new Set();
  for (const part of tokenStr.split(',')) {
    const [rangePart, stepPart] = part.split('/');
    const step = stepPart !== undefined ? Number.parseInt(stepPart, 10) : 1;
    if (!Number.isInteger(step) || step < 1) throw new Error(`Bad step ${part}`);
    let lo;
    let hi;
    if (rangePart === '*') {
      lo = minVal;
      hi = wrap7To0 ? 6 : maxVal;
    } else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-').map((x) => Number.parseInt(x, 10));
      lo = a;
      hi = b;
    } else {
      const v = Number.parseInt(rangePart, 10);
      if (stepPart !== undefined) {
        lo = v;
        hi = maxVal;
      } else {
        lo = v;
        hi = v;
      }
    }
    for (let x = lo; x <= hi; x += step) {
      const mapped = wrap7To0 && x === 7 ? 0 : x;
      set.add(mapped);
    }
  }
  return [...set].sort((a, b) => a - b);
}

class OracleCronScheduleCanonicalizer {
  canonicalKey(cronStr) {
    const parts = String(cronStr).trim().split(/\s+/);
    if (parts.length !== 5) throw new Error('Expected 5 cron fields');
    const mins = expandCronField(parts[0], 0, 59, null, false);
    const hrs = expandCronField(parts[1], 0, 23, null, false);
    const doms = expandCronField(parts[2], 1, 31, null, false);
    const mons = expandCronField(parts[3], 1, 12, MONTH_NAMES, false);
    const dows = expandCronField(parts[4], 0, 7, DOW_NAMES, true);
    return [mins, hrs, doms, mons, dows].map((arr) => arr.join(',')).join('|');
  }
  areEquivalent(a, b) {
    return this.canonicalKey(a) === this.canonicalKey(b);
  }
  deduplicate(list) {
    const seen = new Set();
    return list.filter((x) => {
      const k = this.canonicalKey(x);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
}

class UnderCronScheduleCanonicalizer extends OracleCronScheduleCanonicalizer {
  canonicalKey(cronStr) {
    return String(cronStr).trim().replace(/\s+/g, ' ').toUpperCase();
  }
}

class OverCronScheduleCanonicalizer extends OracleCronScheduleCanonicalizer {
  canonicalKey(cronStr) {
    // Ignores dayOfWeek field!
    const parts = String(cronStr).trim().split(/\s+/);
    const mins = expandCronField(parts[0], 0, 59, null, false);
    const hrs = expandCronField(parts[1], 0, 23, null, false);
    return `${mins.join(',')}|${hrs.join(',')}`;
  }
}

const TASK_6 = {
  id: 'cron-schedule-set-normalizer',
  className: 'CronScheduleCanonicalizer',
  spec: `Implement \`class CronScheduleCanonicalizer\` for canonicalizing 5-field cron schedule strings (\`minute hour dayOfMonth month dayOfWeek\`).

Field Domains & Aliases:
1. \`minute\`: \`0..59\`
2. \`hour\`: \`0..23\`
3. \`dayOfMonth\`: \`1..31\`
4. \`month\`: \`1..12\` (also accepts case-insensitive 3-letter names \`JAN=1 .. DEC=12\`)
5. \`dayOfWeek\`: \`0..6\` where \`0\` is Sunday (accepts \`0..7\` with **both \`0\` and \`7\` mapping to \`0\`** after expanding ranges/steps, plus case-insensitive \`SUN=0 .. SAT=6\`)

Field Item Syntax (comma-separated union of items within each field):
- \`*\` -> all values in the field's canonical domain (\`0..6\` for \`dayOfWeek\`)
- \`*/step\` -> \`min, min + step, ...\` up to domain max (\`6\` for \`*\` in \`dayOfWeek\`)
- \`a-b\` -> inclusive integers \`a .. b\` (in \`dayOfWeek\`, \`1-7\` expands \`1..7\` and maps \`7 -> 0\`, yielding \`{0,1,2,3,4,5,6}\`)
- \`a-b/step\` -> \`a, a + step, ... <= b\`
- \`a/step\` -> \`a, a + step, ...\` up to domain max (\`59\`, \`23\`, \`31\`, \`12\`, or \`6\` for \`dayOfWeek\` when \`a <= 6\`)
- \`a\` -> singleton \`{a}\`

Two 5-field cron strings are equivalent iff all 5 fields expand to the exact same 5 sets of integers.

Methods on \`new CronScheduleCanonicalizer()\`:
- \`canonicalKey(cronStr)\`, \`areEquivalent(a, b)\`, \`deduplicate(list)\`.`,
  OracleClass: OracleCronScheduleCanonicalizer,
  UnderNormalizingBugClass: UnderCronScheduleCanonicalizer,
  OverCoarseningBugClass: OverCronScheduleCanonicalizer,
  buildPayload() {
    const c1a = '0,15,30,45  9-11,10-12  1-31/1  jan,1,MAR  1-5,7';
    const c1b = '*/15 9-12 * 1,3 SUN-FRI';

    const c2a = '0-59/20 0,12 15/10 1-12 1-7';
    const c2b = '0,20,40 */12 15,25 JAN-DEC *';

    const d1 = '*/15 9-12 * 1,3 MON-FRI'; // missing Sunday!
    const d2 = '*/15 9-12 * 1,4 SUN-FRI'; // April instead of March!

    return {
      equivPairs: [[c1a, c1b], [c2a, c2b]],
      distinctPairs: [[c1a, d1], [c1a, d2]],
      dedupList: [c1a, c2a, c1b, d1, c2b],
      expectedDedupIndices: [0, 1, 3],
    };
  },
};

// ---------------------------------------------------------------------------
// TASK 7: semver-interval-union-normalizer
// ---------------------------------------------------------------------------
const MAX_PART = 9999;
const MAX_RANK = MAX_PART * 100000000 + MAX_PART * 10000 + MAX_PART;

function verRank(M, m, p) {
  return M * 100000000 + m * 10000 + p;
}

function parseSemverAtom(tok) {
  if (tok === '*') return [0, MAX_RANK];
  // Wildcards M.* / M.x or M.m.* / M.m.x
  let wm = /^(\d+)\.(?:\*|x|X)(?:\.(?:\*|x|X))?$/.exec(tok);
  if (wm) {
    const M = Number(wm[1]);
    return [verRank(M, 0, 0), M >= MAX_PART ? MAX_RANK : verRank(M + 1, 0, 0) - 1];
  }
  wm = /^(\d+)\.(\d+)\.(?:\*|x|X)$/.exec(tok);
  if (wm) {
    const M = Number(wm[1]);
    const m = Number(wm[2]);
    return [verRank(M, m, 0), verRank(M, m + 1, 0) - 1];
  }
  const m = /^(>=|<=|>|<|=|\^|~)?(\d+)\.(\d+)\.(\d+)$/.exec(tok);
  if (!m) throw new Error(`Invalid semver token: ${tok}`);
  const op = m[1] || '=';
  const M = Number(m[2]);
  const min = Number(m[3]);
  const p = Number(m[4]);
  const r = verRank(M, min, p);
  if (op === '=') return [r, r];
  if (op === '>=') return [r, MAX_RANK];
  if (op === '>') return [r + 1, MAX_RANK];
  if (op === '<=') return [0, r];
  if (op === '<') return [0, r - 1];
  if (op === '~') return [r, verRank(M, min + 1, 0) - 1];
  if (op === '^') {
    if (M > 0) return [r, verRank(M + 1, 0, 0) - 1];
    if (min > 0) return [r, verRank(0, min + 1, 0) - 1];
    return [r, r];
  }
  throw new Error(`Bad op ${op}`);
}

class OracleSemverRangeCanonicalizer {
  canonicalKey(rangeStr) {
    const clauses = String(rangeStr).split('||');
    const intervals = [];
    for (const cl of clauses) {
      const tokens = cl.trim().split(/\s+/).filter(Boolean);
      if (tokens.length === 0) continue;
      let lo = 0;
      let hi = MAX_RANK;
      for (const tok of tokens) {
        const [a, b] = parseSemverAtom(tok);
        lo = Math.max(lo, a);
        hi = Math.min(hi, b);
      }
      if (lo <= hi) intervals.push([lo, hi]);
    }
    if (intervals.length === 0) return 'EMPTY';
    intervals.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
    const merged = [intervals[0]];
    for (let i = 1; i < intervals.length; i++) {
      const prev = merged[merged.length - 1];
      const cur = intervals[i];
      if (cur[0] <= prev[1] + 1) {
        prev[1] = Math.max(prev[1], cur[1]);
      } else {
        merged.push(cur);
      }
    }
    return merged.map(([a, b]) => `[${a}..${b}]`).join('|');
  }
  areEquivalent(a, b) {
    return this.canonicalKey(a) === this.canonicalKey(b);
  }
  deduplicate(list) {
    const seen = new Set();
    return list.filter((x) => {
      const k = this.canonicalKey(x);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
}

class UnderSemverRangeCanonicalizer extends OracleSemverRangeCanonicalizer {
  canonicalKey(rangeStr) {
    return String(rangeStr).trim().replace(/\s+/g, ' ');
  }
}

class OverSemverRangeCanonicalizer extends OracleSemverRangeCanonicalizer {
  canonicalKey(rangeStr) {
    // Normalizes first, then coarsens minor/patch digits on both bounds!
    return super.canonicalKey(rangeStr).replace(/\d{4}(?=\.\.|\])/g, '****');
  }
}

const TASK_7 = {
  id: 'semver-interval-union-normalizer',
  className: 'SemverRangeCanonicalizer',
  spec: `Implement \`class SemverRangeCanonicalizer\` for canonical equivalence of compound SemVer version range constraints over discrete release triples \`(major, minor, patch)\` with \`0 <= major, minor, patch <= 9999\` (ordered lexicographically, with base-10000 rank \`major * 100000000 + minor * 10000 + patch\`).

Range Syntax:
- Disjunctions are separated by \`||\` (union of clauses).
- Each clause is whitespace-separated atomic comparators (conjunction / intersection of comparators):
  - Exact: \`M.m.p\` or \`=M.m.p\`
  - Inequalities: \`>=M.m.p\`, \`>M.m.p\`, \`<=M.m.p\`, \`<M.m.p\`
  - Tilde \`~M.m.p\`: \`>=M.m.p <M.(m+1).0\`
  - Caret \`^M.m.p\`:
    - when \`M > 0\`: \`>=M.m.p <(M+1).0.0\`
    - when \`M === 0 && m > 0\`: \`>=0.m.p <0.(m+1).0\`
    - when \`M === 0 && m === 0\`: \`=0.0.p\`
  - Wildcards: \`*\` (\`>=0.0.0 <=9999.9999.9999\`), \`M.*\` or \`M.x\` (\`>=M.0.0 <(M+1).0.0\`), \`M.m.*\` or \`M.m.x\` (\`>=M.m.0 <M.(m+1).0\`)

Two range strings are equivalent iff they match the exact same set of \`(major, minor, patch)\` triples in \`[0..9999]^3\` (including coalescing adjacent/overlapping ranges such as \`~1.2.0 || >=1.3.0 <2.0.0\` === \`^1.2.0\`, \`<=1.0.3 || >=1.0.4 <1.1.0\` === \`<1.1.0\`, and pruning unsatisfiable clauses like \`>=2.0.0 <1.5.0\`).

Methods on \`new SemverRangeCanonicalizer()\`:
- \`canonicalKey(rangeStr)\`, \`areEquivalent(a, b)\`, \`deduplicate(list)\`.`,
  OracleClass: OracleSemverRangeCanonicalizer,
  UnderNormalizingBugClass: UnderSemverRangeCanonicalizer,
  OverCoarseningBugClass: OverSemverRangeCanonicalizer,
  buildPayload() {
    // Pair 1: ~1.2.0 || >=1.3.0 <2.0.0 || >=3.0.0 <2.5.0 (empty!) === ^1.2.0
    const r1a = '~1.2.0 || >=1.3.0 <2.0.0 || >=3.0.0 <2.5.0';
    const r1b = '>=1.2.0 <=1.2.5 || >1.2.5 <2.0.0';

    // Pair 2: Zero-major caret ^0.0.3 || ^0.2.0 === 0.0.3 || 0.2.x
    const r2a = '^0.0.3 || ^0.2.0';
    const r2b = '0.2.* || =0.0.3';

    const d1 = '^1.2.1'; // misses 1.2.0!
    const d2 = '^0.0.4 || ^0.2.0';

    return {
      equivPairs: [[r1a, r1b], [r2a, r2b]],
      distinctPairs: [[r1a, d1], [r2a, d2], [r1a, r2a]],
      dedupList: [r1a, r2a, r1b, d1, r2b],
      expectedDedupIndices: [0, 1, 3],
    };
  },
};

// ---------------------------------------------------------------------------
// TASK 8: permission-scope-trie-normalizer
// ---------------------------------------------------------------------------
function scopeSubsumes(parentSegs, childSegs) {
  if (parentSegs[parentSegs.length - 1] === '**') {
    const prefixLen = parentSegs.length - 1;
    if (childSegs.length < parentSegs.length) {
      // Wait: prefix:** requires at least 1 segment matched by **, so child must have >= prefixLen + 1 = parentSegs.length segments!
      return false;
    }
    for (let i = 0; i < prefixLen; i++) {
      if (parentSegs[i] !== '*' && parentSegs[i] !== childSegs[i]) return false;
    }
    return true;
  }
  if (childSegs[childSegs.length - 1] === '**') return false;
  if (parentSegs.length !== childSegs.length) return false;
  for (let i = 0; i < parentSegs.length; i++) {
    if (parentSegs[i] !== '*' && parentSegs[i] !== childSegs[i]) return false;
  }
  return true;
}

class OracleScopeSetCanonicalizer {
  canonicalKey(scopes) {
    const uniq = [...new Set((scopes || []).map((s) => String(s).trim()).filter(Boolean))];
    const parsed = uniq.map((raw) => ({ raw, segs: raw.split(':') }));
    const kept = [];
    for (let i = 0; i < parsed.length; i++) {
      let covered = false;
      for (let j = 0; j < parsed.length; j++) {
        if (i === j) continue;
        if (scopeSubsumes(parsed[j].segs, parsed[i].segs)) {
          covered = true;
          break;
        }
      }
      if (!covered) kept.push(parsed[i].raw);
    }
    kept.sort();
    return JSON.stringify(kept);
  }
  areEquivalent(a, b) {
    return this.canonicalKey(a) === this.canonicalKey(b);
  }
  deduplicate(list) {
    const seen = new Set();
    return list.filter((x) => {
      const k = this.canonicalKey(x);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
}

class UnderScopeSetCanonicalizer extends OracleScopeSetCanonicalizer {
  canonicalKey(scopes) {
    return JSON.stringify([...new Set(scopes)].sort());
  }
}

class OverScopeSetCanonicalizer extends OracleScopeSetCanonicalizer {
  canonicalKey(scopes) {
    const norm = JSON.parse(super.canonicalKey(scopes));
    return JSON.stringify([...new Set(norm.map((s) => s.split(':')[0]))].sort());
  }
}

const TASK_8 = {
  id: 'permission-scope-trie-normalizer',
  className: 'ScopeSetCanonicalizer',
  spec: `Implement \`class ScopeSetCanonicalizer\` for canonicalizing sets (arrays) of hierarchical colon-delimited IAM permission scope patterns under wildcard subsumption.

Scope Pattern Semantics (\`seg_1:seg_2:...:seg_k\`):
- Literal segment: lowercase identifier like \`"org"\`, \`"billing"\`, \`"read"\`
- Single-segment wildcard \`"*"\`: matches any single segment at that exact depth (including \`"*"\`)
- Multi-segment tail wildcard \`"**"\` (appears only as the final segment, e.g. \`"org:**"\` or \`"**"\`): matches **1 or more** segments at that tail position (so \`"org:**"\` subsumes \`"org:read"\`, \`"org:*"\`, \`"org:team:write"\`, and \`"org:team:**"\`, while NEVER matching 1-segment \`"org"\`!)

Subsumption Rule:
- Pattern \`P\` subsumes pattern \`C\` iff every concrete colon-delimited resource string matched by \`C\` is also matched by \`P\`:
  - If \`P\` ends with \`"**"\` (with \`L - 1\` prefix segments before \`"**"\`), \`P\` subsumes \`C\` iff \`C\` has at least \`L\` segments and for each \`0 <= i < L - 1\`, \`P[i] === "*"\` or \`P[i] === C[i]\`.
  - Otherwise \`P\` (length \`L\`, not ending in \`"**"\`) subsumes \`C\` iff \`C\` also has length \`L\`, does not end in \`"**"\`, and for each \`0 <= i < L\`, \`P[i] === "*"\` or \`P[i] === C[i]\`.
- Two arrays of scope patterns are equivalent iff removing duplicates and removing every pattern subsumed by another pattern in the same array yields the exact same minimal sorted grant set.

Methods on \`new ScopeSetCanonicalizer()\`:
- \`canonicalKey(scopeArray)\`, \`areEquivalent(arrA, arrB)\`, \`deduplicate(listOfScopeArrays)\`.`,
  OracleClass: OracleScopeSetCanonicalizer,
  UnderNormalizingBugClass: UnderScopeSetCanonicalizer,
  OverCoarseningBugClass: OverScopeSetCanonicalizer,
  buildPayload() {
    const s1a = ['api:v1:users:read', 'api:*:users:*', 'api:v1:users:*', 'billing:invoices', 'billing:**', 'billing:*:pay', 'billing'];
    const s1b = ['billing', 'billing:**', 'api:*:users:*'];

    const s2a = ['repo:a:read', '**', 'org:**'];
    const s2b = ['**'];

    const d1 = ['billing:**', 'api:*:users:*']; // missing 1-segment 'billing' (not covered by 'billing:**'!)
    const d2 = ['billing', 'billing:*', 'api:*:users:*']; // 'billing:*' != 'billing:**'

    return {
      equivPairs: [[s1a, s1b], [s2a, s2b]],
      distinctPairs: [[s1a, d1], [s1a, d2]],
      dedupList: [s1a, s2a, s1b, d1, s2b],
      expectedDedupIndices: [0, 1, 3],
    };
  },
};

// ---------------------------------------------------------------------------
// TASK 9: json-override-patch-coalescer
// ---------------------------------------------------------------------------
function isPlainObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function pruneAndSortTree(node) {
  if (!isPlainObj(node)) return node;
  const out = {};
  for (const k of Object.keys(node).sort()) {
    const child = pruneAndSortTree(node[k]);
    if (isPlainObj(child) && Object.keys(child).length === 0) continue;
    out[k] = child;
  }
  return out;
}

function getAtPath(root, segs) {
  let cur = root;
  for (const s of segs) {
    if (!isPlainObj(cur) || !Object.hasOwn(cur, s)) return undefined;
    cur = cur[s];
  }
  return cur;
}

function setAtPath(root, segs, val) {
  let cur = root;
  for (let i = 0; i < segs.length - 1; i++) {
    const s = segs[i];
    if (!isPlainObj(cur[s])) cur[s] = {};
    cur = cur[s];
  }
  cur[segs[segs.length - 1]] = structuredClone(val);
}

function deleteAtPath(root, segs) {
  let cur = root;
  for (let i = 0; i < segs.length - 1; i++) {
    const s = segs[i];
    if (!isPlainObj(cur) || !Object.hasOwn(cur, s)) return;
    cur = cur[s];
  }
  if (isPlainObj(cur)) delete cur[segs[segs.length - 1]];
}

class OracleConfigOverrideCanonicalizer {
  canonicalKey(ops) {
    let root = {};
    for (const item of ops || []) {
      const segs = String(item.path).split('.').filter(Boolean);
      if (item.op === 'set') {
        if (segs.length === 0) root = structuredClone(item.value);
        else setAtPath(root, segs, item.value);
      } else if (item.op === 'delete') {
        if (segs.length === 0) root = {};
        else deleteAtPath(root, segs);
      } else if (item.op === 'incr') {
        const cur = getAtPath(root, segs);
        const base = typeof cur === 'number' ? cur : 0;
        setAtPath(root, segs, base + item.delta);
      } else if (item.op === 'toggleTag') {
        const cur = getAtPath(root, segs);
        const st = new Set(Array.isArray(cur) ? cur : []);
        if (st.has(item.tag)) st.delete(item.tag);
        else st.add(item.tag);
        if (st.size === 0) deleteAtPath(root, segs);
        else setAtPath(root, segs, [...st].sort());
      } else {
        throw new Error(`Unknown op ${item.op}`);
      }
    }
    return JSON.stringify(pruneAndSortTree(root));
  }
  areEquivalent(a, b) {
    return this.canonicalKey(a) === this.canonicalKey(b);
  }
  deduplicate(list) {
    const seen = new Set();
    return list.filter((x) => {
      const k = this.canonicalKey(x);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
}

class UnderConfigOverrideCanonicalizer extends OracleConfigOverrideCanonicalizer {
  canonicalKey(ops) {
    return JSON.stringify(ops);
  }
}

class OverConfigOverrideCanonicalizer extends OracleConfigOverrideCanonicalizer {
  canonicalKey(ops) {
    // Only serializes top-level keys of resulting tree
    const full = JSON.parse(super.canonicalKey(ops));
    return JSON.stringify(Object.keys(full));
  }
}

const TASK_9 = {
  id: 'json-override-patch-coalescer',
  className: 'ConfigOverrideCanonicalizer',
  spec: `Implement \`class ConfigOverrideCanonicalizer\` for canonicalizing sequences of hierarchical configuration override commands applied to an initially empty config object \`{}\`.

Command Operations (\`Array<Command>\`, where \`path\` is a dot-separated key path like \`"server.http.port"\`):
1. \`{ op: "set", path, value }\`: sets \`path\` to \`value\` (creating intermediate objects if missing, overwriting any previous scalar/object at \`path\` and superseding all prior nested keys under \`path.*\`).
2. \`{ op: "delete", path }\`: deletes \`path\` (and everything beneath \`path\`; no-op if absent).
3. \`{ op: "incr", path, delta: integer }\`: adds \`delta\` to the current value at \`path\` (treating missing or non-number values at \`path\` as \`0\`, so \`0 + delta\` is stored).
4. \`{ op: "toggleTag", path, tag: string }\`: toggles \`tag\` in a sorted unique string-set stored as an array at \`path\` (initializing a new set if \`path\` is not currently an array; if toggling removes the last remaining tag, **delete** \`path\`!).

Tree Pruning & Equivalence Rule:
- Recursively prune every empty plain object \`{}\` anywhere in the resulting config tree (so setting then deleting \`"a.b.c"\` leaves \`{}\`, NOT \`{ a: { b: {} } }\`), and sort all object keys lexicographically.
- Two command sequences are equivalent iff executing them from \`{}\` yields the exact same pruned canonical config tree.

Methods on \`new ConfigOverrideCanonicalizer()\`:
- \`canonicalKey(commands)\`, \`areEquivalent(seqA, seqB)\`, \`deduplicate(listOfSequences)\`.`,
  OracleClass: OracleConfigOverrideCanonicalizer,
  UnderNormalizingBugClass: UnderConfigOverrideCanonicalizer,
  OverCoarseningBugClass: OverConfigOverrideCanonicalizer,
  buildPayload() {
    const j1a = [
      { op: 'set', path: 'db.primary', value: { host: 'old', port: 5432 } },
      { op: 'incr', path: 'db.pool.max', delta: 10 },
      { op: 'set', path: 'db', value: { primary: { port: 5432, host: 'prod-db' } } }, // wipes db.pool.max!
      { op: 'incr', path: 'limits.rps', delta: 50 },
      { op: 'incr', path: 'limits.rps', delta: -20 },
      { op: 'toggleTag', path: 'features.flags', tag: 'canary' },
      { op: 'toggleTag', path: 'features.flags', tag: 'dark' },
      { op: 'toggleTag', path: 'features.flags', tag: 'canary' },
      { op: 'set', path: 'temp.scratch.x', value: 1 },
      { op: 'delete', path: 'temp.scratch.x' },
    ];
    const j1b = [
      { op: 'toggleTag', path: 'features.flags', tag: 'dark' },
      { op: 'set', path: 'limits.rps', value: 30 },
      { op: 'set', path: 'db.primary.host', value: 'prod-db' },
      { op: 'set', path: 'db.primary.port', value: 5432 },
    ];

    const j2a = [
      { op: 'toggleTag', path: 'a.b.tags', tag: 'x' },
      { op: 'toggleTag', path: 'a.b.tags', tag: 'x' },
    ];
    const j2b = [
      { op: 'set', path: 'k', value: {} },
    ];

    const d1 = [
      { op: 'toggleTag', path: 'features.flags', tag: 'dark' },
      { op: 'set', path: 'limits.rps', value: 40 }, // 40 != 30
      { op: 'set', path: 'db.primary.host', value: 'prod-db' },
      { op: 'set', path: 'db.primary.port', value: 5432 },
    ];

    return {
      equivPairs: [[j1a, j1b], [j2a, j2b]],
      distinctPairs: [[j1a, d1], [j1a, j2a]],
      dedupList: [j1a, j2a, j1b, d1, j2b],
      expectedDedupIndices: [0, 1, 3],
    };
  },
};

// ---------------------------------------------------------------------------
// TASK 10: charclass-regex-union-normalizer
// ---------------------------------------------------------------------------
const SIGMA_CODES = [9, 10, 13];
for (let c = 32; c <= 126; c++) SIGMA_CODES.push(c);
const SIGMA_SET = new Set(SIGMA_CODES);

function evalCharSet(node) {
  if (node.op === 'chars') {
    const out = new Set();
    for (const ch of String(node.chars)) {
      const cp = ch.charCodeAt(0);
      if (SIGMA_SET.has(cp)) out.add(cp);
    }
    return out;
  }
  if (node.op === 'range') {
    const a = String(node.from).charCodeAt(0);
    const b = String(node.to).charCodeAt(0);
    const out = new Set();
    for (let cp = a; cp <= b; cp++) {
      if (SIGMA_SET.has(cp)) out.add(cp);
    }
    return out;
  }
  if (node.op === 'shorthand') {
    const digits = new Set();
    for (let c = 48; c <= 57; c++) digits.add(c);
    const word = new Set(digits);
    for (let c = 65; c <= 90; c++) word.add(c);
    for (let c = 97; c <= 122; c++) word.add(c);
    word.add(95); // '_'
    const space = new Set([9, 10, 13, 32]);
    if (node.code === 'd') return digits;
    if (node.code === 'D') return new Set(SIGMA_CODES.filter((c) => !digits.has(c)));
    if (node.code === 'w') return word;
    if (node.code === 'W') return new Set(SIGMA_CODES.filter((c) => !word.has(c)));
    if (node.code === 's') return space;
    if (node.code === 'S') return new Set(SIGMA_CODES.filter((c) => !space.has(c)));
    if (node.code === 'any') return new Set(SIGMA_CODES);
    throw new Error(`Bad shorthand ${node.code}`);
  }
  if (node.op === 'complement') {
    const sub = evalCharSet(node.arg);
    return new Set(SIGMA_CODES.filter((c) => !sub.has(c)));
  }
  if (node.op === 'diff') {
    const l = evalCharSet(node.left);
    const r = evalCharSet(node.right);
    return new Set([...l].filter((c) => !r.has(c)));
  }
  if (node.op === 'union') {
    const out = new Set();
    for (const ch of node.args || []) {
      for (const c of evalCharSet(ch)) out.add(c);
    }
    return out;
  }
  if (node.op === 'intersect') {
    const list = (node.args || []).map(evalCharSet);
    if (list.length === 0) return new Set(SIGMA_CODES);
    let acc = list[0];
    for (let i = 1; i < list.length; i++) {
      acc = new Set([...acc].filter((c) => list[i].has(c)));
    }
    return acc;
  }
  throw new Error(`Unknown charclass op ${node.op}`);
}

class OracleCharClassUnionCanonicalizer {
  canonicalKey(expr) {
    const st = evalCharSet(expr);
    return [...st].sort((a, b) => a - b).join(',');
  }
  areEquivalent(a, b) {
    return this.canonicalKey(a) === this.canonicalKey(b);
  }
  deduplicate(list) {
    const seen = new Set();
    return list.filter((x) => {
      const k = this.canonicalKey(x);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
}

class UnderCharClassUnionCanonicalizer extends OracleCharClassUnionCanonicalizer {
  canonicalKey(expr) {
    return JSON.stringify(expr);
  }
}

class OverCharClassUnionCanonicalizer extends OracleCharClassUnionCanonicalizer {
  canonicalKey(expr) {
    // Only records cardinality of character set!
    return String(evalCharSet(expr).size);
  }
}

const TASK_10 = {
  id: 'charclass-regex-union-normalizer',
  className: 'CharClassUnionCanonicalizer',
  spec: `Implement \`class CharClassUnionCanonicalizer\` for canonicalizing regular-expression character-class set algebra ASTs over the 98-character ASCII alphabet $\\Sigma = \\{9 (\\text{\\tt\\textbackslash t}), 10 (\\text{\\tt\\textbackslash n}), 13 (\\text{\\tt\\textbackslash r})\\} \\cup \\{32..126\\}$.

AST Nodes:
- \`{ op: "chars", chars: string }\`: set of characters in \`chars\` belonging to $\\Sigma$
- \`{ op: "range", from: string, to: string }\`: inclusive ASCII code-point range \`[from.charCodeAt(0) .. to.charCodeAt(0)]\` intersected with $\\Sigma$ (empty if \`from > to\`)
- \`{ op: "shorthand", code: "d" | "D" | "w" | "W" | "s" | "S" | "any" }\`:
  - \`"d"\`: \`'0'..'9'\`; \`"D"\`: $\\Sigma \\setminus \\text{d}$
  - \`"w"\`: \`'A'..'Z' ∪ 'a'..'z' ∪ '0'..'9' ∪ {'_'}\`; \`"W"\`: $\\Sigma \\setminus \\text{w}$
  - \`"s"\`: \`{' ', '\\t', '\\n', '\\r'}\`; \`"S"\`: $\\Sigma \\setminus \\text{s}$
  - \`"any"\`: $\\Sigma$
- \`{ op: "complement", arg: Expr }\`: $\\Sigma \\setminus \\text{eval}(arg)$
- \`{ op: "diff", left: Expr, right: Expr }\`: $\\text{eval}(left) \\setminus \\text{eval}(right)$
- \`{ op: "union", args: Array<Expr> }\` (empty \`args: []\` is $\\emptyset$)
- \`{ op: "intersect", args: Array<Expr> }\` (empty \`args: []\` is $\\Sigma$)

Two character-class ASTs are equivalent iff they denote the exact same subset of $\\Sigma$.

Methods on \`new CharClassUnionCanonicalizer()\`:
- \`canonicalKey(expr)\`, \`areEquivalent(a, b)\`, \`deduplicate(list)\`.`,
  OracleClass: OracleCharClassUnionCanonicalizer,
  UnderNormalizingBugClass: UnderCharClassUnionCanonicalizer,
  OverCoarseningBugClass: OverCharClassUnionCanonicalizer,
  buildPayload() {
    const sh = (code) => ({ op: 'shorthand', code });
    const rg = (from, to) => ({ op: 'range', from, to });
    const ch = (chars) => ({ op: 'chars', chars });
    const comp = (arg) => ({ op: 'complement', arg });
    const diff = (left, right) => ({ op: 'diff', left, right });
    const uni = (...args) => ({ op: 'union', args });
    const inter = (...args) => ({ op: 'intersect', args });

    // Pair 1: (\w \cap \D) \ '_' === [a-m] \cup [k-z] \cup [A-Z]
    const e1a = diff(inter(sh('w'), sh('D')), ch('_'));
    const e1b = uni(rg('a', 'm'), rg('k', 'z'), rg('A', 'Z'));

    // Pair 2: De Morgan complement: ~( \W \cup \d ) === [A-Za-z_]
    const e2a = comp(uni(sh('W'), sh('d')));
    const e2b = uni(e1b, ch('_'));

    // Distinct same-cardinality set (52 chars, swapping 'Z' for '0'!)
    const d1 = uni(rg('a', 'z'), rg('A', 'Y'), ch('0'));

    return {
      equivPairs: [[e1a, e1b], [e2a, e2b]],
      distinctPairs: [[e1a, d1], [e1a, e2a]],
      dedupList: [e1a, e2a, e1b, d1, e2b],
      expectedDedupIndices: [0, 1, 3],
    };
  },
};

export const TASKS_PART2 = [TASK_6, TASK_7, TASK_8, TASK_9, TASK_10];
