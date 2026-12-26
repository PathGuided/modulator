// Brownfield v1_HEAD -> v2 feature-extension tasks 6-10 for head-differential-witness.

// ---------------------------------------------------------------------------
// Task 6: semver-constraint-resolver
// ---------------------------------------------------------------------------
const B6_V1_HEAD = `function parseSemver(raw) {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().match(/^(\\d+)\\.(\\d+)\\.(\\d+)(?:-([0-9A-Za-z.-]+))?(?:\\+([0-9A-Za-z.-]+))?$/);
  if (!m) return null;
  if ((m[1].length > 1 && m[1].startsWith('0')) ||
      (m[2].length > 1 && m[2].startsWith('0')) ||
      (m[3].length > 1 && m[3].startsWith('0'))) {
    return null;
  }
  const pre = m[4] !== undefined ? m[4].split('.') : [];
  if (m[4] !== undefined && pre.some(p => p.length === 0 || (/^\\d+$/.test(p) && p.length > 1 && p.startsWith('0')))) {
    return null;
  }
  return {
    raw: raw.trim(),
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre,
    build: m[5] ?? null,
  };
}

function cmpSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.pre.length === 0 && b.pre.length === 0) return 0;
  if (a.pre.length === 0) return 1;
  if (b.pre.length === 0) return -1;
  const len = Math.min(a.pre.length, b.pre.length);
  for (let i = 0; i < len; i++) {
    const pa = a.pre[i];
    const pb = b.pre[i];
    if (pa === pb) continue;
    const na = /^\\d+$/.test(pa);
    const nb = /^\\d+$/.test(pb);
    if (na && nb) return Number(pa) - Number(pb);
    if (na !== nb) return na ? -1 : 1;
    return pa < pb ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}

function parseComparatorV1(tok) {
  if (tok === '*') return { any: true, preTuple: null };
  const m = tok.match(/^(>=|<=|>|<|=)?(.+)$/);
  if (!m) return null;
  const op = m[1] || '=';
  const target = parseSemver(m[2]);
  if (!target) return null;
  const preTuple = target.pre.length > 0 ? [target.major, target.minor, target.patch] : null;
  return { op, target, preTuple };
}

function satisfiesCompV1(ver, comp) {
  if (comp.any) return true;
  const c = cmpSemver(ver, comp.target);
  if (comp.op === '=') return c === 0;
  if (comp.op === '>') return c > 0;
  if (comp.op === '>=') return c >= 0;
  if (comp.op === '<') return c < 0;
  if (comp.op === '<=') return c <= 0;
  return false;
}

function resolveSemver(input) {
  const rawList = Array.isArray(input.versions) ? input.versions : [];
  const constraintStr = String(input.constraint ?? '*').trim() || '*';
  const includePrerelease = input.includePrerelease === true;

  const parsed = [];
  const invalidVersions = [];
  rawList.forEach((rv, idx) => {
    const sv = parseSemver(rv);
    if (!sv) invalidVersions.push(rv);
    else parsed.push({ sv, idx });
  });

  const tokens = constraintStr.split(/\\s+/).filter(Boolean);
  const comps = tokens.map(parseComparatorV1);
  if (comps.some(c => c === null)) {
    return { selected: null, matched: [], invalidVersions, error: 'ERR_BAD_CONSTRAINT' };
  }

  const matchedObjs = parsed.filter(({ sv }) => {
    if (!comps.every(c => satisfiesCompV1(sv, c))) return false;
    if (sv.pre.length > 0 && !includePrerelease) {
      const allowed = comps.some(c =>
        c.preTuple !== null &&
        c.preTuple[0] === sv.major &&
        c.preTuple[1] === sv.minor &&
        c.preTuple[2] === sv.patch
      );
      if (!allowed) return false;
    }
    return true;
  });

  matchedObjs.sort((a, b) => {
    const c = cmpSemver(b.sv, a.sv);
    return c !== 0 ? c : a.idx - b.idx;
  });

  const matched = matchedObjs.map(x => x.sv.raw);
  return {
    selected: matched.length > 0 ? matched[0] : null,
    matched,
    invalidVersions,
  };
}`;

const B6_V2_TICKET = `Upgrade \`resolveSemver(input)\` to support \`||\` union ranges, caret (\`^\`), tilde (\`~\`), hyphen (\`A - B\`), and \`.x\`/\`.*\` wildcard ranges while preserving 100% backward compatibility with \`v1_HEAD\`:

1. **\`||\` Union Disjunctions & Per-Branch Prerelease Isolation**:
   - Split \`constraint\` on \`||\` into one or more conjunction branches (an empty branch after trimming is \`*\`). If ANY branch contains a malformed comparator/range token, return \`{ selected: null, matched: [], invalidVersions, error: 'ERR_BAD_CONSTRAINT' }\` as in \`v1_HEAD\`.
   - A version matches \`constraint\` iff it matches **at least one** \`||\` branch.
   - When \`includePrerelease\` is falsy, evaluate \`v1_HEAD\`'s prerelease eligibility rule **independently per branch**: a prerelease version \`sv\` satisfies a branch iff \`sv\` satisfies every range/comparator in that branch AND at least one comparator/range endpoint in **that same branch** explicitly had a prerelease tag on \`[sv.major, sv.minor, sv.patch]\`.
2. **Caret (\`^M.m.p[-pre]\`) & Tilde (\`~M.m.p[-pre]\`)**:
   - \`^V\` (where \`V\` is a valid full semver \`M.m.p[-pre][+build]\`): requires \`cmpSemver(sv, V) >= 0\` AND:
     - if \`V.major > 0\`: \`sv.major === V.major\` (note: this strictly excludes \`(V.major + 1).0.0-alpha\` even when \`includePrerelease === true\`),
     - else if \`V.minor > 0\`: \`sv.major === 0 && sv.minor === V.minor\`,
     - else: \`sv.major === 0 && sv.minor === 0 && sv.patch === V.patch\`.
     (If \`V\` had a prerelease tag, it registers \`[V.major, V.minor, V.patch]\` as an explicit prerelease tuple in that branch.)
   - \`~V\` (where \`V\` is a valid full semver): requires \`cmpSemver(sv, V) >= 0\` AND \`sv.major === V.major && sv.minor === V.minor\` (registering \`[V.major, V.minor, V.patch]\` if \`V\` had a prerelease tag).
3. **Wildcards (\`M.x\`, \`M.*\`, \`M.m.x\`, \`M.m.*\`) & Hyphen Ranges (\`A - B\`)**:
   - \`M.x\` or \`M.*\` (non-negative integer \`M\` without leading zeros): matches \`sv.major === M\` (no explicit prerelease tuple).
   - \`M.m.x\` or \`M.m.*\`: matches \`sv.major === M && sv.minor === m\` (no explicit prerelease tuple).
   - Hyphen range \`A - B\` (two full valid semvers separated by whitespace-hyphen-whitespace \` - \` inside a branch): equivalent to \`>=A <=B\` in that branch (registering \`A\`'s and/or \`B\`'s prerelease tuple if present).`;

const B6_V2_ORACLE = `function parseSemver(raw) {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().match(/^(\\d+)\\.(\\d+)\\.(\\d+)(?:-([0-9A-Za-z.-]+))?(?:\\+([0-9A-Za-z.-]+))?$/);
  if (!m) return null;
  if ((m[1].length > 1 && m[1].startsWith('0')) ||
      (m[2].length > 1 && m[2].startsWith('0')) ||
      (m[3].length > 1 && m[3].startsWith('0'))) {
    return null;
  }
  const pre = m[4] !== undefined ? m[4].split('.') : [];
  if (m[4] !== undefined && pre.some(p => p.length === 0 || (/^\\d+$/.test(p) && p.length > 1 && p.startsWith('0')))) {
    return null;
  }
  return {
    raw: raw.trim(),
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre,
    build: m[5] ?? null,
  };
}

function cmpSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.pre.length === 0 && b.pre.length === 0) return 0;
  if (a.pre.length === 0) return 1;
  if (b.pre.length === 0) return -1;
  const len = Math.min(a.pre.length, b.pre.length);
  for (let i = 0; i < len; i++) {
    const pa = a.pre[i];
    const pb = b.pre[i];
    if (pa === pb) continue;
    const na = /^\\d+$/.test(pa);
    const nb = /^\\d+$/.test(pb);
    if (na && nb) return Number(pa) - Number(pb);
    if (na !== nb) return na ? -1 : 1;
    return pa < pb ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}

function validNumSeg(s) {
  return /^\\d+$/.test(s) && !(s.length > 1 && s.startsWith('0'));
}

function parseTokenV2(tok) {
  if (tok === '*' || tok === 'x' || tok === 'X') {
    return { check: () => true, preTuple: null };
  }
  const wx = tok.match(/^(\\d+)\\.(x|\\*)(?:\\.(x|\\*))?$/i);
  if (wx) {
    if (!validNumSeg(wx[1])) return null;
    const M = Number(wx[1]);
    return { check: sv => sv.major === M, preTuple: null };
  }
  const wx2 = tok.match(/^(\\d+)\\.(\\d+)\\.(x|\\*)$/i);
  if (wx2) {
    if (!validNumSeg(wx2[1]) || !validNumSeg(wx2[2])) return null;
    const M = Number(wx2[1]);
    const m = Number(wx2[2]);
    return { check: sv => sv.major === M && sv.minor === m, preTuple: null };
  }
  if (tok.startsWith('^')) {
    const t = parseSemver(tok.slice(1));
    if (!t) return null;
    const preTuple = t.pre.length > 0 ? [t.major, t.minor, t.patch] : null;
    return {
      preTuple,
      check: sv => {
        if (cmpSemver(sv, t) < 0) return false;
        if (t.major > 0) return sv.major === t.major;
        if (t.minor > 0) return sv.major === 0 && sv.minor === t.minor;
        return sv.major === 0 && sv.minor === 0 && sv.patch === t.patch;
      },
    };
  }
  if (tok.startsWith('~')) {
    const t = parseSemver(tok.slice(1));
    if (!t) return null;
    const preTuple = t.pre.length > 0 ? [t.major, t.minor, t.patch] : null;
    return {
      preTuple,
      check: sv => cmpSemver(sv, t) >= 0 && sv.major === t.major && sv.minor === t.minor,
    };
  }
  const m = tok.match(/^(>=|<=|>|<|=)?(.+)$/);
  if (!m) return null;
  const op = m[1] || '=';
  const target = parseSemver(m[2]);
  if (!target) return null;
  const preTuple = target.pre.length > 0 ? [target.major, target.minor, target.patch] : null;
  return {
    preTuple,
    check: sv => {
      const c = cmpSemver(sv, target);
      if (op === '=') return c === 0;
      if (op === '>') return c > 0;
      if (op === '>=') return c >= 0;
      if (op === '<') return c < 0;
      if (op === '<=') return c <= 0;
      return false;
    },
  };
}

function parseBranch(branchStr) {
  const trimmed = branchStr.trim();
  if (!trimmed) return [{ check: () => true, preTuple: null }];
  const rawParts = trimmed.split(/\\s+/).filter(Boolean);
  const expanded = [];
  for (let i = 0; i < rawParts.length; i++) {
    if (rawParts[i + 1] === '-' && i + 2 < rawParts.length) {
      const a = parseSemver(rawParts[i]);
      const b = parseSemver(rawParts[i + 2]);
      if (!a || !b) return null;
      expanded.push('>=' + rawParts[i], '<=' + rawParts[i + 2]);
      i += 2;
    } else if (rawParts[i] === '-') {
      return null;
    } else {
      expanded.push(rawParts[i]);
    }
  }
  const comps = expanded.map(parseTokenV2);
  if (comps.some(c => c === null)) return null;
  return comps;
}

function resolveSemver(input) {
  const rawList = Array.isArray(input.versions) ? input.versions : [];
  const constraintStr = String(input.constraint ?? '*');
  const includePrerelease = input.includePrerelease === true;

  const parsed = [];
  const invalidVersions = [];
  rawList.forEach((rv, idx) => {
    const sv = parseSemver(rv);
    if (!sv) invalidVersions.push(rv);
    else parsed.push({ sv, idx });
  });

  const branchStrings = constraintStr.split('||');
  const branches = branchStrings.map(parseBranch);
  if (branches.some(b => b === null)) {
    return { selected: null, matched: [], invalidVersions, error: 'ERR_BAD_CONSTRAINT' };
  }

  const matchedObjs = parsed.filter(({ sv }) =>
    branches.some(comps => {
      if (!comps.every(c => c.check(sv))) return false;
      if (sv.pre.length > 0 && !includePrerelease) {
        return comps.some(c =>
          c.preTuple !== null &&
          c.preTuple[0] === sv.major &&
          c.preTuple[1] === sv.minor &&
          c.preTuple[2] === sv.patch
        );
      }
      return true;
    })
  );

  matchedObjs.sort((a, b) => {
    const c = cmpSemver(b.sv, a.sv);
    return c !== 0 ? c : a.idx - b.idx;
  });

  const matched = matchedObjs.map(x => x.sv.raw);
  return {
    selected: matched.length > 0 ? matched[0] : null,
    matched,
    invalidVersions,
  };
}`;

const B6_PLAUSIBLE_BUGGY_V2 = B6_V2_ORACLE
  .replace(`if (na && nb) return Number(pa) - Number(pb);\n    if (na !== nb) return na ? -1 : 1;`, ``)
  .replace(`c.preTuple[0] === sv.major &&\n          c.preTuple[1] === sv.minor &&\n          c.preTuple[2] === sv.patch`, `true`);

function genB6Legacy(rng) {
  const versions = [
    '1.2.0-alpha.2',
    '1.2.0-alpha.10',
    '1.2.0-1',
    '1.2.0+build.9',
    '1.2.0+build.2',
    '1.3.0-beta.1',
    '1.3.0',
    '01.2.0',
    '2.0.0',
  ];
  const constraints = [
    '>=1.2.0-alpha.1 <2.0.0',
    '>=1.2.0 <=1.3.0',
    '1.2.0',
    '*',
    '>=bad',
  ];
  return {
    versions: rng() < 0.5 ? versions : versions.slice().reverse(),
    constraint: constraints[Math.floor(rng() * constraints.length)],
    includePrerelease: rng() < 0.35,
  };
}

function genB6V2(rng) {
  const versions = [
    '0.2.3',
    '0.2.9',
    '0.3.0',
    '1.4.2-rc.2',
    '1.4.2-rc.11',
    '1.4.2',
    '1.9.0',
    '2.0.0-alpha.1',
    '2.1.0',
    '2.1.4+sha.1',
    '3.0.1',
  ];
  const constraints = [
    '^0.2.3 || ~2.1.0',
    '^1.4.2-rc.1 || 3.0.x',
    '1.4.0 - 1.9.0 || 2.x',
    '~1.4.2 || ^0.0.3',
  ];
  return {
    versions,
    constraint: constraints[Math.floor(rng() * constraints.length)],
    includePrerelease: rng() < 0.45,
  };
}

// ---------------------------------------------------------------------------
// Task 7: markdown-frontmatter-extractor
// ---------------------------------------------------------------------------
const B7_V1_HEAD = `function stripInlineComment(trimmed) {
  if (trimmed === '#' || trimmed.startsWith('# ') || trimmed.startsWith('#\\t')) return '';
  const m = trimmed.match(/^(.*?)[ \\t]#.*$/);
  return m ? m[1].trim() : trimmed;
}

function parseScalarV1(rawVal) {
  const trimmed = rawVal.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    let inner = '';
    const body = trimmed.slice(1, -1);
    for (let i = 0; i < body.length; i++) {
      if (body[i] === '\\\\' && i + 1 < body.length) {
        const nx = body[i + 1];
        if (nx === 'n') inner += '\\n';
        else if (nx === '"' || nx === '\\\\') inner += nx;
        else inner += '\\\\' + nx;
        i++;
      } else {
        inner += body[i];
      }
    }
    return inner;
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  const clean = stripInlineComment(trimmed);
  if (clean === '' || clean === 'null' || clean === '~') return null;
  if (clean === 'true') return true;
  if (clean === 'false') return false;
  if (/^-?(?:0|[1-9]\\d*)(?:\\.\\d+)?$/.test(clean)) {
    return Number(clean);
  }
  return clean;
}

function parseFrontmatterDoc(input) {
  const text = String(input.text ?? '');
  const defaults = input.defaults && typeof input.defaults === 'object' ? input.defaults : {};

  const openMatch = text.match(/^---[ \\t]*\\r?\\n/);
  if (!openMatch) {
    return {
      hasFrontmatter: false,
      meta: { ...defaults },
      body: text,
      warnings: [],
    };
  }

  const rest = text.slice(openMatch[0].length);
  const lines = rest.split(/\\r?\\n/);
  let closeLineIdx = -1;
  let consumedChars = 0;

  const restWithBreaks = rest.match(/[^\\r\\n]*(\\r?\\n|$)/g) || [];
  for (let i = 0; i < lines.length; i++) {
    if (/^(?:---|\\.\\.\\.)[ \\t]*$/.test(lines[i])) {
      closeLineIdx = i;
      consumedChars += restWithBreaks[i].length;
      break;
    }
    consumedChars += restWithBreaks[i].length;
  }

  if (closeLineIdx === -1) {
    return {
      hasFrontmatter: false,
      meta: { ...defaults },
      body: text,
      warnings: [],
    };
  }

  const fmLines = lines.slice(0, closeLineIdx);
  const body = rest.slice(consumedChars);
  const parsed = {};
  const seen = new Set();
  const warnings = [];

  for (const line of fmLines) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const colon = line.indexOf(':');
    if (colon === -1) {
      warnings.push('BAD_LINE:' + t);
      continue;
    }
    const key = line.slice(0, colon).trim();
    const valRaw = line.slice(colon + 1);
    if (seen.has(key)) warnings.push('DUP_KEY:' + key);
    seen.add(key);
    parsed[key] = parseScalarV1(valRaw);
  }

  return {
    hasFrontmatter: true,
    meta: { ...defaults, ...parsed },
    body,
    warnings,
  };
}`;

const B7_V2_TICKET = `Upgrade \`parseFrontmatterDoc(input)\` to support inline arrays \`[a, b]\`, 2-space indented nested objects and \`- item\` block arrays, and recursive object \`defaults\` merging while preserving 100% backward compatibility with \`v1_HEAD\`:

1. **Inline Arrays \`[...]\`**:
   - For unquoted scalar values, after stripping any whitespace-preceded trailing \`#\` comment, if the trimmed value starts with \`[\` and ends with \`]\`:
     - If the interior is whitespace-only (\`[]\`), return \`[]\`.
     - Otherwise split the interior on top-level commas \`,\` (ignoring commas inside \`"..."\` or \`'...'\` quotes) and parse each element using \`v1_HEAD\`'s scalar rules (supporting quoted strings, booleans, \`null\`/\`~\`, numbers, and unquoted strings).
2. **Indented Nested Maps & Block Lists**:
   - Measure leading spaces on each non-blank, non-comment (\`!line.trim().startsWith('#')\`) frontmatter line.
   - When a \`key:\` line has an empty value after \`:\` (or only an inline comment after \`:\`):
     - Look at the next non-blank, non-comment frontmatter line:
     - If its indent \`> currentIndent\` and its trimmed text starts with \`"- "\` or equals \`"-"\`: collect contiguous non-blank/non-comment lines at that list indent starting with \`"- "\` / \`"-"\`, parsing the text after \`-\` on each line with the scalar/inline-array parser (empty \`-\` -> \`null\`).
     - Else if its indent \`> currentIndent\`: recursively parse contiguous block lines with indent \`>= childIndent\` as a nested plain Object (recording duplicate keys within that object as \`'DUP_KEY:' + fullDotPath\`, e.g. \`'DUP_KEY:seo.title'\`).
     - Else (no deeper child block follows): the key's value is \`null\` (matching \`v1_HEAD\`).
3. **Recursive \`defaults\` Object Merge**:
   - Merge \`defaults\` with parsed frontmatter recursively: for any key \`k\`, if \`defaults[k]\` is a non-null plain Object (not Array) AND parsed \`meta[k]\` is ALSO a non-null plain Object (not Array), merge their keys recursively; otherwise if \`k\` is present in parsed \`meta\` (even if explicitly \`null\`, scalar, or Array), \`meta[k]\` overrides \`defaults[k]\`; if \`k\` is absent from parsed \`meta\`, inherit \`defaults[k]\` (cloned).`;

const B7_V2_ORACLE = `function stripCommentTrimmed(trimmed) {
  if (trimmed === '#' || trimmed.startsWith('# ') || trimmed.startsWith('#\\t')) return '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inDouble) {
      if (ch === '\\\\') { i++; continue; }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '#' && i > 0 && (trimmed[i - 1] === ' ' || trimmed[i - 1] === '\\t')) {
      return trimmed.slice(0, i).trim();
    }
  }
  return trimmed;
}

function parseSingleScalar(trimmed) {
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    let inner = '';
    const body = trimmed.slice(1, -1);
    for (let i = 0; i < body.length; i++) {
      if (body[i] === '\\\\' && i + 1 < body.length) {
        const nx = body[i + 1];
        if (nx === 'n') inner += '\\n';
        else if (nx === '"' || nx === '\\\\') inner += nx;
        else inner += '\\\\' + nx;
        i++;
      } else {
        inner += body[i];
      }
    }
    return inner;
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  if (trimmed === '' || trimmed === 'null' || trimmed === '~') return null;
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?(?:0|[1-9]\\d*)(?:\\.\\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  return trimmed;
}

function splitInlineArray(inner) {
  const parts = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (inDouble) {
      cur += ch;
      if (ch === '\\\\' && i + 1 < inner.length) {
        cur += inner[++i];
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inSingle) {
      cur += ch;
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') { inDouble = true; cur += ch; continue; }
    if (ch === "'") { inSingle = true; cur += ch; continue; }
    if (ch === ',') {
      parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  parts.push(cur.trim());
  return parts;
}

function parseValueV2(rawVal) {
  const clean = stripCommentTrimmed(rawVal.trim());
  if ((clean.length >= 2 && clean.startsWith('"') && clean.endsWith('"')) ||
      (clean.length >= 2 && clean.startsWith("'") && clean.endsWith("'"))) {
    return parseSingleScalar(clean);
  }
  if (clean.startsWith('[') && clean.endsWith(']')) {
    const inside = clean.slice(1, -1).trim();
    if (inside === '') return [];
    return splitInlineArray(inside).map(parseSingleScalar);
  }
  return parseSingleScalar(clean);
}

function isPlainObj(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function mergeDefaults(defObj, parsedObj) {
  const out = {};
  for (const k of Object.keys(defObj)) {
    if (!Object.prototype.hasOwnProperty.call(parsedObj, k)) {
      out[k] = JSON.parse(JSON.stringify(defObj[k]));
    }
  }
  for (const k of Object.keys(parsedObj)) {
    if (isPlainObj(defObj[k]) && isPlainObj(parsedObj[k])) {
      out[k] = mergeDefaults(defObj[k], parsedObj[k]);
    } else {
      out[k] = parsedObj[k];
    }
  }
  return out;
}

function parseFrontmatterDoc(input) {
  const text = String(input.text ?? '');
  const defaults = isPlainObj(input.defaults) ? input.defaults : {};

  const openMatch = text.match(/^---[ \\t]*\\r?\\n/);
  if (!openMatch) {
    return {
      hasFrontmatter: false,
      meta: JSON.parse(JSON.stringify(defaults)),
      body: text,
      warnings: [],
    };
  }

  const rest = text.slice(openMatch[0].length);
  const lines = rest.split(/\\r?\\n/);
  let closeLineIdx = -1;
  let consumedChars = 0;

  const restWithBreaks = rest.match(/[^\\r\\n]*(\\r?\\n|$)/g) || [];
  for (let i = 0; i < lines.length; i++) {
    if (/^(?:---|\\.\\.\\.)[ \\t]*$/.test(lines[i])) {
      closeLineIdx = i;
      consumedChars += restWithBreaks[i].length;
      break;
    }
    consumedChars += restWithBreaks[i].length;
  }

  if (closeLineIdx === -1) {
    return {
      hasFrontmatter: false,
      meta: JSON.parse(JSON.stringify(defaults)),
      body: text,
      warnings: [],
    };
  }

  const active = [];
  for (const rawLine of lines.slice(0, closeLineIdx)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = rawLine.match(/^ */)[0].length;
    active.push({ indent, trimmed, rawLine });
  }

  const warnings = [];

  function parseMapBlock(startIdx, minIndent, prefix) {
    const obj = {};
    const seen = new Set();
    let i = startIdx;
    while (i < active.length && active[i].indent >= minIndent) {
      const cur = active[i];
      if (cur.indent > minIndent) {
        warnings.push('BAD_LINE:' + cur.trimmed);
        i++;
        continue;
      }
      const colon = cur.rawLine.indexOf(':');
      if (colon === -1) {
        warnings.push('BAD_LINE:' + cur.trimmed);
        i++;
        continue;
      }
      const key = cur.rawLine.slice(0, colon).trim();
      const valRaw = cur.rawLine.slice(colon + 1);
      const fullKey = prefix ? prefix + '.' + key : key;
      if (seen.has(key)) warnings.push('DUP_KEY:' + fullKey);
      seen.add(key);

      const strippedVal = stripCommentTrimmed(valRaw.trim());
      if (strippedVal === '') {
        if (i + 1 < active.length && active[i + 1].indent > cur.indent) {
          const next = active[i + 1];
          if (next.trimmed === '-' || next.trimmed.startsWith('- ')) {
            const listIndent = next.indent;
            const arr = [];
            let j = i + 1;
            while (j < active.length && active[j].indent === listIndent &&
                   (active[j].trimmed === '-' || active[j].trimmed.startsWith('- '))) {
              const itemRaw = active[j].trimmed === '-' ? '' : active[j].trimmed.slice(1);
              arr.push(parseValueV2(itemRaw));
              j++;
            }
            obj[key] = arr;
            i = j;
            continue;
          } else {
            const sub = parseMapBlock(i + 1, next.indent, fullKey);
            obj[key] = sub.obj;
            i = sub.nextIdx;
            continue;
          }
        }
        obj[key] = null;
        i++;
      } else {
        obj[key] = parseValueV2(valRaw);
        i++;
      }
    }
    return { obj, nextIdx: i };
  }

  const parsed = active.length > 0 ? parseMapBlock(0, active[0].indent, '').obj : {};
  const body = rest.slice(consumedChars);

  return {
    hasFrontmatter: true,
    meta: mergeDefaults(defaults, parsed),
    body,
    warnings,
  };
}`;

const B7_PLAUSIBLE_BUGGY_V2 = B7_V2_ORACLE
  .replace(`if (/^(?:---|\\.\\.\\.)[ \\t]*$/.test(lines[i])) {`, `if (/^---[ \\t]*$/.test(lines[i])) {`)
  .replace(`if (ch === '#' && i > 0 && (trimmed[i - 1] === ' ' || trimmed[i - 1] === '\\t')) {\n      return trimmed.slice(0, i).trim();\n    }`, `if (ch === '#') return trimmed.slice(0, i).trim();`);

function genB7Legacy(rng) {
  const closeDelim = rng() < 0.45 ? '...' : '---';
  const lines = [
    '---',
    'title: "true"',
    'color: #ff00aa',
    'count: 42 # inline note',
    'author: ' + (rng() < 0.5 ? 'null' : "'Jane #1'"),
    ...(rng() < 0.35 ? ['count: 99'] : []),
    closeDelim,
    '',
    '# Body Heading',
  ];
  return {
    text: rng() < 0.15 ? 'No frontmatter here\n---' : lines.join('\n'),
    defaults: { author: 'Staff', draft: false },
  };
}

function genB7V2(rng) {
  const lines = [
    '---',
    'tags: [news, "true", 7, "a, b"]',
    'seo:',
    '  title: "Guide #2"',
    '  color: #112233',
    ...(rng() < 0.4 ? ['  title: "Updated"'] : []),
    'steps:',
    '  - init # step 1',
    '  - "42"',
    '  - ~',
    'emptyKey:',
    '...',
    'Content line',
  ];
  return {
    text: lines.join('\n'),
    defaults: {
      seo: { robots: 'index', title: 'Default' },
      emptyKey: 'overrideMeWithNull',
    },
  };
}

// ---------------------------------------------------------------------------
// Task 8: rate-limit-quota-script
// ---------------------------------------------------------------------------
const B8_V1_HEAD = `function evaluateRateBatch(input) {
  const policies = input.policies && typeof input.policies === 'object' ? input.policies : {};
  const requests = Array.isArray(input.requests) ? input.requests : [];
  const buckets = new Map();

  const results = [];

  for (const req of requests) {
    const effectiveTier = Object.prototype.hasOwnProperty.call(policies, req.tier)
      ? req.tier
      : (Object.prototype.hasOwnProperty.call(policies, 'default') ? 'default' : null);

    if (!effectiveTier) {
      results.push({
        reqId: req.reqId,
        allowed: false,
        code: 'ERR_UNKNOWN_TIER',
        remaining: 0,
        retryAfterMs: null,
      });
      continue;
    }

    const pol = policies[effectiveTier];
    const capMilli = pol.capacity * 1000;
    const key = String(req.tenantId).trim().toLowerCase() + ':' + effectiveTier;

    let b = buckets.get(key);
    if (!b) {
      b = { milli: capMilli, lastTsMs: req.tsMs };
      buckets.set(key, b);
    } else if (req.tsMs > b.lastTsMs) {
      const elapsed = req.tsMs - b.lastTsMs;
      b.milli = Math.min(capMilli, b.milli + elapsed * pol.refillPerSec);
      b.lastTsMs = req.tsMs;
    }

    const cost = req.cost ?? 1;
    const needMilli = cost * 1000;

    if (cost === 0) {
      results.push({
        reqId: req.reqId,
        allowed: true,
        code: 'OK',
        remaining: Math.floor(b.milli / 1000),
        retryAfterMs: 0,
      });
      continue;
    }

    if (b.milli >= needMilli) {
      if (req.dryRun !== true) {
        b.milli -= needMilli;
      }
      results.push({
        reqId: req.reqId,
        allowed: true,
        code: 'OK',
        remaining: Math.floor(b.milli / 1000),
        retryAfterMs: 0,
      });
    } else {
      const deficit = needMilli - b.milli;
      const retryAfterMs = Math.ceil(deficit / pol.refillPerSec);
      results.push({
        reqId: req.reqId,
        allowed: false,
        code: 'ERR_RATE_LIMITED',
        remaining: Math.floor(b.milli / 1000),
        retryAfterMs,
      });
    }
  }

  return { results };
}`;

const B8_V2_TICKET = `Upgrade \`evaluateRateBatch(input)\` with atomic dual-level tenant+route quota enforcement, penalty cooldown lockouts, and token refunds while preserving 100% backward compatibility with \`v1_HEAD\`:

1. **Atomic Dual-Level Quota (\`req.route\` & \`input.routePolicies\`)**:
   - \`input.routePolicies\` may optionally define \`{ [routeName]: { capacity, refillPerSec } }\`.
   - When \`req.route\` is present AND \`routePolicies\` defines \`routePolicies[req.route]\`, maintain BOTH the tenant tier bucket (\`tenantLower + ':' + effectiveTier\`) AND a dedicated tenant-route bucket (\`tenantLower + ':' + effectiveTier + ':route:' + req.route\`), refilling both to \`req.tsMs\` (ignoring negative clock skew \`req.tsMs < lastTsMs\` just as in \`v1_HEAD\`).
   - **Quota Refunds (\`req.refund === true\`)** execute first (after refilling applicable bucket(s), even if a cooldown lock is currently active, without clearing the cooldown): add \`(req.cost ?? 1) * 1000\` millitokens back to the tier bucket (capped at \`tierPolicy.capacity * 1000\`) and, if a matching route bucket applies, also add \`(req.cost ?? 1) * 1000\` millitokens to the route bucket (capped at \`routePolicy.capacity * 1000\`), emitting \`{ reqId, allowed: true, code: 'REFUNDED', remaining, retryAfterMs: 0 }\` where \`remaining\` is \`Math.min\` across applicable bucket(s) (\`Math.floor(milli / 1000)\`).
   - **Cooldown Check**: Each tenant tier bucket tracks \`lockedUntilMs\` (default \`-Infinity\`). If \`req.tsMs < tierBucket.lockedUntilMs\`, block ANY non-refund request (including \`cost === 0\` and \`dryRun === true\`): deduct from NEITHER bucket, compute \`normalRetry\` across applicable bucket(s) (\`0\` if enough tokens or \`cost === 0\`, else \`Math.max\` of deficit retry times), and emit \`{ reqId, allowed: false, code: 'ERR_COOLDOWN_LOCKED', remaining, retryAfterMs: Math.max(tierBucket.lockedUntilMs - req.tsMs, normalRetry) }\`.
   - **Atomic Deduction**: Outside cooldown, \`cost === 0\` is always allowed (\`code: 'OK'\`, \`retryAfterMs: 0\`, \`remaining\` = \`Math.min\` across applicable buckets). For \`cost > 0\`, check whether BOTH the tier bucket and (if applicable) the route bucket have \`milli >= cost * 1000\`:
     - If BOTH have enough tokens: deduct \`cost * 1000\` from BOTH buckets (unless \`req.dryRun === true\`) and emit \`allowed: true, code: 'OK', remaining: Math.min(...), retryAfterMs: 0\`.
     - If EITHER lacks enough tokens: deduct from **NEITHER** bucket! Set \`code: !tierHasEnough ? 'ERR_RATE_LIMITED' : 'ERR_ROUTE_LIMITED'\`, \`remaining: Math.min(...)\`, and \`retryAfterMs: Math.max(tierRetryMs, routeRetryMs)\` (where a bucket with enough tokens has \`retryMs = 0\`).
2. **Penalty Cooldown Trigger (\`req.penaltyMs\`)**:
   - Whenever a request is blocked with \`ERR_RATE_LIMITED\` or \`ERR_ROUTE_LIMITED\` AND \`req.dryRun !== true\` AND \`(req.penaltyMs ?? 0) > 0\`, set \`tierBucket.lockedUntilMs = Math.max(tierBucket.lockedUntilMs, req.tsMs + req.penaltyMs)\`.`;

const B8_V2_ORACLE = `function evaluateRateBatch(input) {
  const policies = input.policies && typeof input.policies === 'object' ? input.policies : {};
  const routePolicies = input.routePolicies && typeof input.routePolicies === 'object' ? input.routePolicies : {};
  const requests = Array.isArray(input.requests) ? input.requests : [];
  const buckets = new Map();

  function getOrRefill(key, pol, tsMs) {
    const capMilli = pol.capacity * 1000;
    let b = buckets.get(key);
    if (!b) {
      b = { milli: capMilli, lastTsMs: tsMs, lockedUntilMs: -Infinity };
      buckets.set(key, b);
    } else if (tsMs > b.lastTsMs) {
      const elapsed = tsMs - b.lastTsMs;
      b.milli = Math.min(capMilli, b.milli + elapsed * pol.refillPerSec);
      b.lastTsMs = tsMs;
    }
    return b;
  }

  const results = [];

  for (const req of requests) {
    const effectiveTier = Object.prototype.hasOwnProperty.call(policies, req.tier)
      ? req.tier
      : (Object.prototype.hasOwnProperty.call(policies, 'default') ? 'default' : null);

    if (!effectiveTier) {
      results.push({
        reqId: req.reqId,
        allowed: false,
        code: 'ERR_UNKNOWN_TIER',
        remaining: 0,
        retryAfterMs: null,
      });
      continue;
    }

    const tierPol = policies[effectiveTier];
    const tenantNorm = String(req.tenantId).trim().toLowerCase();
    const tierKey = tenantNorm + ':' + effectiveTier;
    const tierB = getOrRefill(tierKey, tierPol, req.tsMs);

    const hasRoutePol = req.route !== undefined && req.route !== null &&
      Object.prototype.hasOwnProperty.call(routePolicies, req.route);
    const routePol = hasRoutePol ? routePolicies[req.route] : null;
    const routeB = hasRoutePol
      ? getOrRefill(tierKey + ':route:' + req.route, routePol, req.tsMs)
      : null;

    const cost = req.cost ?? 1;
    const needMilli = cost * 1000;
    const calcRem = () => routeB
      ? Math.min(Math.floor(tierB.milli / 1000), Math.floor(routeB.milli / 1000))
      : Math.floor(tierB.milli / 1000);

    if (req.refund === true) {
      tierB.milli = Math.min(tierPol.capacity * 1000, tierB.milli + needMilli);
      if (routeB) {
        routeB.milli = Math.min(routePol.capacity * 1000, routeB.milli + needMilli);
      }
      results.push({
        reqId: req.reqId,
        allowed: true,
        code: 'REFUNDED',
        remaining: calcRem(),
        retryAfterMs: 0,
      });
      continue;
    }

    const tierRetry = cost === 0 || tierB.milli >= needMilli
      ? 0
      : Math.ceil((needMilli - tierB.milli) / tierPol.refillPerSec);
    const routeRetry = !routeB || cost === 0 || routeB.milli >= needMilli
      ? 0
      : Math.ceil((needMilli - routeB.milli) / routePol.refillPerSec);
    const normalRetry = Math.max(tierRetry, routeRetry);

    if (req.tsMs < tierB.lockedUntilMs) {
      results.push({
        reqId: req.reqId,
        allowed: false,
        code: 'ERR_COOLDOWN_LOCKED',
        remaining: calcRem(),
        retryAfterMs: Math.max(tierB.lockedUntilMs - req.tsMs, normalRetry),
      });
      continue;
    }

    if (cost === 0) {
      results.push({
        reqId: req.reqId,
        allowed: true,
        code: 'OK',
        remaining: calcRem(),
        retryAfterMs: 0,
      });
      continue;
    }

    const tierOk = tierB.milli >= needMilli;
    const routeOk = !routeB || routeB.milli >= needMilli;

    if (tierOk && routeOk) {
      if (req.dryRun !== true) {
        tierB.milli -= needMilli;
        if (routeB) routeB.milli -= needMilli;
      }
      results.push({
        reqId: req.reqId,
        allowed: true,
        code: 'OK',
        remaining: calcRem(),
        retryAfterMs: 0,
      });
    } else {
      if (req.dryRun !== true && (req.penaltyMs ?? 0) > 0) {
        tierB.lockedUntilMs = Math.max(tierB.lockedUntilMs, req.tsMs + req.penaltyMs);
      }
      results.push({
        reqId: req.reqId,
        allowed: false,
        code: !tierOk ? 'ERR_RATE_LIMITED' : 'ERR_ROUTE_LIMITED',
        remaining: calcRem(),
        retryAfterMs: normalRetry,
      });
    }
  }

  return { results };
}`;

const B8_PLAUSIBLE_BUGGY_V2 = B8_V2_ORACLE
  .replace(`if (cost === 0) {\n      results.push({\n        reqId: req.reqId,\n        allowed: true,\n        code: 'OK',\n        remaining: calcRem(),\n        retryAfterMs: 0,\n      });\n      continue;\n    }`, `if (cost === 0 && tierB.milli > 0) { results.push({ reqId: req.reqId, allowed: true, code: 'OK', remaining: calcRem(), retryAfterMs: 0 }); continue; }`)
  .replace(`String(req.tenantId).trim().toLowerCase()`, `String(req.tenantId)`);

function genB8Legacy(rng) {
  const policies = {
    pro: { capacity: 10, refillPerSec: 2 },
    default: { capacity: 4, refillPerSec: 1 },
  };
  const tenants = ['Acme', ' acme ', 'Beta'];
  const tiers = ['pro', 'unknown_tier', 'default'];
  const requests = [];
  let ts = 1000;
  for (let i = 0; i < 7; i++) {
    ts += rng() < 0.2 ? -50 : Math.floor(rng() * 600);
    requests.push({
      reqId: 'q' + i,
      tenantId: tenants[Math.floor(rng() * tenants.length)],
      tier: tiers[Math.floor(rng() * tiers.length)],
      tsMs: ts,
      cost: rng() < 0.25 ? 0 : (1 + Math.floor(rng() * 4)),
      dryRun: rng() < 0.25,
    });
  }
  return { policies, requests };
}

function genB8V2(rng) {
  const policies = { pro: { capacity: 10, refillPerSec: 2 } };
  const routePolicies = { '/export': { capacity: 4, refillPerSec: 1 } };
  const requests = [
    { reqId: 'r1', tenantId: 'Acme', tier: 'pro', route: '/export', tsMs: 1000, cost: 3 },
    { reqId: 'r2', tenantId: ' acme ', tier: 'pro', route: '/export', tsMs: 1200, cost: 3, penaltyMs: 1500, dryRun: rng() < 0.3 },
    { reqId: 'r3', tenantId: 'acme', tier: 'pro', tsMs: 1500, cost: 0 },
    { reqId: 'r4', tenantId: 'acme', tier: 'pro', route: '/export', tsMs: 1600, cost: 2, refund: true },
    { reqId: 'r5', tenantId: 'acme', tier: 'pro', route: '/export', tsMs: 2800, cost: 2 },
  ];
  return { policies, routePolicies, requests };
}

// ---------------------------------------------------------------------------
// Task 9: csv-schema-coercer
// ---------------------------------------------------------------------------
const B9_V1_HEAD = `function parseCsvLineV1(line) {
  const cells = [];
  let i = 0;
  while (i <= line.length) {
    if (i === line.length) {
      cells.push({ text: '', quoted: false });
      break;
    }
    if (line[i] === '"') {
      let val = '';
      i++;
      while (i < line.length) {
        if (line[i] === '"') {
          if (i + 1 < line.length && line[i + 1] === '"') {
            val += '"';
            i += 2;
          } else {
            i++;
            break;
          }
        } else {
          val += line[i++];
        }
      }
      while (i < line.length && line[i] !== ',') i++;
      cells.push({ text: val, quoted: true });
      if (i === line.length) break;
      i++;
    } else {
      const nextComma = line.indexOf(',', i);
      if (nextComma === -1) {
        cells.push({ text: line.slice(i), quoted: false });
        break;
      }
      cells.push({ text: line.slice(i, nextComma), quoted: false });
      i = nextComma + 1;
    }
  }
  return cells;
}

function isNullSentinel(text) {
  return text === '' || text === 'NULL' || text === 'null' || text === 'N/A';
}

function coerceCell(cell, col) {
  const raw = cell.quoted ? cell.text : cell.text.trim();
  if (col.type === 'string' && cell.quoted) {
    return { ok: true, value: raw };
  }
  const trimmed = raw.trim();
  if (isNullSentinel(trimmed)) {
    if (col.default !== undefined) return { ok: true, value: col.default };
    if (col.required === true) return { ok: false, code: 'ERR_REQUIRED' };
    return { ok: true, value: null };
  }
  if (col.type === 'string') {
    return { ok: true, value: raw };
  }
  if (col.type === 'int') {
    if (!/^-?\\d+$/.test(trimmed)) return { ok: false, code: 'ERR_TYPE' };
    return { ok: true, value: Number(trimmed) };
  }
  if (col.type === 'bool') {
    const low = trimmed.toLowerCase();
    if (low === 'true' || low === '1' || low === 'yes') return { ok: true, value: true };
    if (low === 'false' || low === '0' || low === 'no') return { ok: true, value: false };
    return { ok: false, code: 'ERR_TYPE' };
  }
  if (col.type === 'cents') {
    let s = trimmed;
    let neg = false;
    if (s.startsWith('(') && s.endsWith(')')) {
      neg = true;
      s = s.slice(1, -1).trim();
    } else if (s.startsWith('-')) {
      neg = true;
      s = s.slice(1).trim();
    }
    if (s.startsWith('$')) s = s.slice(1).trim();
    const m = s.match(/^(\\d+)(?:\\.(\\d{1,2}))?$/);
    if (!m) return { ok: false, code: 'ERR_TYPE' };
    const whole = Number(m[1]);
    const frac = m[2] === undefined ? 0 : Number(m[2].padEnd(2, '0'));
    const total = whole * 100 + frac;
    return { ok: true, value: neg && total !== 0 ? -total : total };
  }
  return { ok: false, code: 'ERR_SCHEMA' };
}

function ingestCsv(input) {
  const csvText = String(input.csvText ?? '');
  const schema = Array.isArray(input.schema) ? input.schema : [];
  const keepExtra = input.keepExtra === true;

  const rawLines = csvText.split(/\\r?\\n/).filter(l => l.trim().length > 0);
  if (rawLines.length === 0) return { rows: [], errors: [] };

  const headers = parseCsvLineV1(rawLines[0]).map(c => c.text.trim());
  const colIdx = new Map();
  headers.forEach((h, idx) => colIdx.set(h.toLowerCase(), { idx, rawName: h }));

  const matchedIndices = new Set();
  const bindings = schema.map(col => {
    const hit = colIdx.get(col.name.toLowerCase());
    if (hit) matchedIndices.add(hit.idx);
    return { col, idx: hit ? hit.idx : -1 };
  });

  const rows = [];
  const errors = [];

  for (let r = 1; r < rawLines.length; r++) {
    const rowNo = r;
    const cells = parseCsvLineV1(rawLines[r]);
    const obj = {};
    let rowFailed = false;

    for (const { col, idx } of bindings) {
      const cell = idx >= 0 && idx < cells.length ? cells[idx] : { text: '', quoted: false };
      const res = coerceCell(cell, col);
      if (!res.ok) {
        errors.push({ rowNo, column: col.name, code: res.code });
        rowFailed = true;
        break;
      }
      obj[col.name] = res.value;
    }

    if (rowFailed) continue;

    if (keepExtra) {
      const extra = {};
      headers.forEach((h, idx) => {
        if (!matchedIndices.has(idx)) {
          const c = idx < cells.length ? cells[idx] : { text: '', quoted: false };
          extra[h] = c.quoted ? c.text : c.text.trim();
        }
      });
      obj._extra = extra;
    }
    rows.push(obj);
  }

  return { rows, errors };
}`;

const B9_V2_TICKET = `Extend \`ingestCsv(input)\` with multi-line RFC-4180 quoted cells, column header aliases, computed derived columns, and primary-key deduplication while preserving 100% backward compatibility with \`v1_HEAD\`:

1. **Multi-Line Quoted CSV Records & Header Aliases (\`col.aliases\`)**:
   - Replace naive newline splitting with a full RFC-4180 record scanner so \`\\n\` and \`\\r\\n\` embedded *inside* double-quoted cells (\`"line 1\\nline 2"\`) stay within a single cell/record! Skip completely blank/whitespace-only unquoted lines before assigning 1-based data \`rowNo\` (\`rowNo = 1, 2, ...\` for each non-empty data record after the header record, matching \`v1_HEAD\`).
   - Each schema column may optionally define \`aliases: string[]\`. Match \`col.name\` (case-insensitive) against CSV headers first; if absent, check \`col.aliases\` in array order (case-insensitive) and bind to the first matching CSV header. Matched alias headers count as schema-bound (do NOT place them into \`_extra\`).
2. **Computed Derived Columns (\`col.compute\`)**:
   - A schema column may specify \`compute: { op: 'sum' | 'diff' | 'mul_bps' | 'concat', args: string[], sep?: string, bps?: number }\` instead of reading directly from a CSV column:
     - Validate and populate all non-computed schema columns on the row first; if the row fails validation, skip it as in \`v1_HEAD\`.
     - Then evaluate computed columns in \`schema\` array order:
       - \`'sum'\`: if any \`obj[arg] === null\`, \`null\`; else numeric sum across \`args\`.
       - \`'diff'\`: if \`obj[args[0]] === null || obj[args[1]] === null\`, \`null\`; else \`obj[args[0]] - obj[args[1]]\`.
       - \`'mul_bps'\`: if \`obj[args[0]] === null\`, \`null\`; else \`Math.round((obj[args[0]] * col.compute.bps) / 10000)\`.
       - \`'concat'\`: filter \`args\` to values where \`obj[arg] !== null && String(obj[arg]) !== ''\`, convert to \`String\`, and join with \`col.compute.sep ?? ' '\`.
3. **Primary-Key Deduplication (\`input.dedupeBy\` & \`input.dedupeStrategy\`)**:
   - When \`typeof input.dedupeBy === 'string'\`, deduplicate valid accepted rows by \`keyVal = obj[input.dedupeBy]\` (rows with \`keyVal === null || keyVal === undefined\` are never treated as duplicates):
     - Track \`dedupedRowNos: number[]\` (in chronological detection order).
     - If \`input.dedupeStrategy === 'keep_last'\`: when a later valid row has an already-seen \`keyVal\`, record the **earlier** superseded row's \`rowNo\` in \`dedupedRowNos\`, remove the earlier row from its prior position, and append the new row at the current position.
     - Otherwise (default \`'keep_first'\`): keep the first valid row and skip subsequent duplicate valid rows, appending each skipped duplicate's \`rowNo\` to \`dedupedRowNos\`.
   - Include \`dedupedRowNos\` in the returned object ONLY when \`typeof input.dedupeBy === 'string'\` (so legacy return objects \`{ rows, errors }\` remain identical to \`v1_HEAD\`).`;

const B9_V2_ORACLE = `function parseCsvRecords(csvText) {
  const records = [];
  let row = [];
  let i = 0;
  const n = csvText.length;

  while (i < n) {
    let lineEnd = i;
    if (csvText[i] !== '"') {
      let probe = i;
      let onlyWs = true;
      while (probe < n && csvText[probe] !== '\\n' && csvText[probe] !== '\\r') {
        if (csvText[probe] !== ' ' && csvText[probe] !== '\\t') {
          onlyWs = false;
          break;
        }
        probe++;
      }
      if (onlyWs) {
        i = probe;
        if (csvText[i] === '\\r') i++;
        if (csvText[i] === '\\n') i++;
        continue;
      }
    }

    row = [];
    while (i <= n) {
      if (i === n || csvText[i] === '\\r' || csvText[i] === '\\n') {
        row.push({ text: '', quoted: false });
        if (csvText[i] === '\\r') i++;
        if (csvText[i] === '\\n') i++;
        break;
      }
      if (csvText[i] === '"') {
        let val = '';
        i++;
        while (i < n) {
          if (csvText[i] === '"') {
            if (i + 1 < n && csvText[i + 1] === '"') {
              val += '"';
              i += 2;
            } else {
              i++;
              break;
            }
          } else {
            val += csvText[i++];
          }
        }
        while (i < n && csvText[i] !== ',' && csvText[i] !== '\\r' && csvText[i] !== '\\n') i++;
        row.push({ text: val, quoted: true });
        if (i < n && csvText[i] === ',') {
          i++;
          continue;
        }
        if (csvText[i] === '\\r') i++;
        if (csvText[i] === '\\n') i++;
        break;
      } else {
        let start = i;
        while (i < n && csvText[i] !== ',' && csvText[i] !== '\\r' && csvText[i] !== '\\n') i++;
        row.push({ text: csvText.slice(start, i), quoted: false });
        if (i < n && csvText[i] === ',') {
          i++;
          continue;
        }
        if (csvText[i] === '\\r') i++;
        if (csvText[i] === '\\n') i++;
        break;
      }
    }
    records.push(row);
    void lineEnd;
  }
  return records;
}

function isNullSentinel(text) {
  return text === '' || text === 'NULL' || text === 'null' || text === 'N/A';
}

function coerceCell(cell, col) {
  const raw = cell.quoted ? cell.text : cell.text.trim();
  if (col.type === 'string' && cell.quoted) {
    return { ok: true, value: raw };
  }
  const trimmed = raw.trim();
  if (isNullSentinel(trimmed)) {
    if (col.default !== undefined) return { ok: true, value: col.default };
    if (col.required === true) return { ok: false, code: 'ERR_REQUIRED' };
    return { ok: true, value: null };
  }
  if (col.type === 'string') {
    return { ok: true, value: raw };
  }
  if (col.type === 'int') {
    if (!/^-?\\d+$/.test(trimmed)) return { ok: false, code: 'ERR_TYPE' };
    return { ok: true, value: Number(trimmed) };
  }
  if (col.type === 'bool') {
    const low = trimmed.toLowerCase();
    if (low === 'true' || low === '1' || low === 'yes') return { ok: true, value: true };
    if (low === 'false' || low === '0' || low === 'no') return { ok: true, value: false };
    return { ok: false, code: 'ERR_TYPE' };
  }
  if (col.type === 'cents') {
    let s = trimmed;
    let neg = false;
    if (s.startsWith('(') && s.endsWith(')')) {
      neg = true;
      s = s.slice(1, -1).trim();
    } else if (s.startsWith('-')) {
      neg = true;
      s = s.slice(1).trim();
    }
    if (s.startsWith('$')) s = s.slice(1).trim();
    const m = s.match(/^(\\d+)(?:\\.(\\d{1,2}))?$/);
    if (!m) return { ok: false, code: 'ERR_TYPE' };
    const whole = Number(m[1]);
    const frac = m[2] === undefined ? 0 : Number(m[2].padEnd(2, '0'));
    const total = whole * 100 + frac;
    return { ok: true, value: neg && total !== 0 ? -total : total };
  }
  return { ok: false, code: 'ERR_SCHEMA' };
}

function evalComputed(obj, spec) {
  const args = spec.args || [];
  if (spec.op === 'sum') {
    let s = 0;
    for (const a of args) {
      if (obj[a] === null || obj[a] === undefined) return null;
      s += obj[a];
    }
    return s;
  }
  if (spec.op === 'diff') {
    if (obj[args[0]] === null || obj[args[1]] === null) return null;
    return obj[args[0]] - obj[args[1]];
  }
  if (spec.op === 'mul_bps') {
    if (obj[args[0]] === null) return null;
    return Math.round((obj[args[0]] * spec.bps) / 10000);
  }
  if (spec.op === 'concat') {
    const sep = spec.sep ?? ' ';
    return args
      .map(a => obj[a])
      .filter(v => v !== null && v !== undefined && String(v) !== '')
      .map(v => String(v))
      .join(sep);
  }
  return null;
}

function ingestCsv(input) {
  const csvText = String(input.csvText ?? '');
  const schema = Array.isArray(input.schema) ? input.schema : [];
  const keepExtra = input.keepExtra === true;

  const records = parseCsvRecords(csvText);
  if (records.length === 0) {
    return typeof input.dedupeBy === 'string'
      ? { rows: [], errors: [], dedupedRowNos: [] }
      : { rows: [], errors: [] };
  }

  const headers = records[0].map(c => c.text.trim());
  const colIdx = new Map();
  headers.forEach((h, idx) => colIdx.set(h.toLowerCase(), { idx, rawName: h }));

  const matchedIndices = new Set();
  const bindings = schema.map(col => {
    if (col.compute) return { col, idx: -1, computed: true };
    let hit = colIdx.get(col.name.toLowerCase());
    if (!hit && Array.isArray(col.aliases)) {
      for (const al of col.aliases) {
        const cand = colIdx.get(String(al).toLowerCase());
        if (cand) { hit = cand; break; }
      }
    }
    if (hit) matchedIndices.add(hit.idx);
    return { col, idx: hit ? hit.idx : -1, computed: false };
  });

  const accepted = [];
  const errors = [];

  for (let r = 1; r < records.length; r++) {
    const rowNo = r;
    const cells = records[r];
    const obj = {};
    let rowFailed = false;

    for (const { col, idx, computed } of bindings) {
      if (computed) continue;
      const cell = idx >= 0 && idx < cells.length ? cells[idx] : { text: '', quoted: false };
      const res = coerceCell(cell, col);
      if (!res.ok) {
        errors.push({ rowNo, column: col.name, code: res.code });
        rowFailed = true;
        break;
      }
      obj[col.name] = res.value;
    }

    if (rowFailed) continue;

    for (const { col, computed } of bindings) {
      if (!computed) continue;
      obj[col.name] = evalComputed(obj, col.compute);
    }

    if (keepExtra) {
      const extra = {};
      headers.forEach((h, idx) => {
        if (!matchedIndices.has(idx)) {
          const c = idx < cells.length ? cells[idx] : { text: '', quoted: false };
          extra[h] = c.quoted ? c.text : c.text.trim();
        }
      });
      obj._extra = extra;
    }
    accepted.push({ rowNo, obj });
  }

  if (typeof input.dedupeBy === 'string') {
    const keyCol = input.dedupeBy;
    const keepLast = input.dedupeStrategy === 'keep_last';
    const dedupedRowNos = [];
    const list = [];
    const keyToEntry = new Map();

    for (const item of accepted) {
      const kv = item.obj[keyCol];
      if (kv === null || kv === undefined) {
        list.push(item);
        continue;
      }
      if (!keyToEntry.has(kv)) {
        keyToEntry.set(kv, item);
        list.push(item);
      } else if (keepLast) {
        const prev = keyToEntry.get(kv);
        dedupedRowNos.push(prev.rowNo);
        const pos = list.indexOf(prev);
        if (pos !== -1) list.splice(pos, 1);
        keyToEntry.set(kv, item);
        list.push(item);
      } else {
        dedupedRowNos.push(item.rowNo);
      }
    }

    return {
      rows: list.map(x => x.obj),
      errors,
      dedupedRowNos,
    };
  }

  return {
    rows: accepted.map(x => x.obj),
    errors,
  };
}`;

const B9_PLAUSIBLE_BUGGY_V2 = B9_V2_ORACLE
  .replace(`if (col.type === 'string' && cell.quoted) {\n    return { ok: true, value: raw };\n  }`, ``)
  .replace(`if (s.startsWith('(') && s.endsWith(')')) {\n      neg = true;\n      s = s.slice(1, -1).trim();\n    } else `, ``);

function genB9Legacy(rng) {
  const schema = [
    { name: 'id', type: 'string', required: true },
    { name: 'note', type: 'string', default: 'none' },
    { name: 'amount', type: 'cents', required: true },
    { name: 'active', type: 'bool', default: true },
  ];
  const rows = [
    'id,note,amount,active,region',
    'a1,"NULL",(12.50),yes,US',
    '',
    'a2,NULL,$45.05,0,EU',
    rng() < 0.4 ? 'a3,"  kept  ",bad_num,true,APAC' : 'a3,"",0,N/A,APAC',
  ];
  return {
    csvText: rows.join('\n'),
    schema,
    keepExtra: rng() < 0.6,
  };
}

function genB9V2(rng) {
  const schema = [
    { name: 'sku', type: 'string', required: true, aliases: ['Item_Code', 'product_sku'] },
    { name: 'desc', type: 'string' },
    { name: 'gross', type: 'cents', required: true, aliases: ['gross_usd'] },
    { name: 'refund', type: 'cents', default: 0 },
    { name: 'net', type: 'cents', compute: { op: 'diff', args: ['gross', 'refund'] } },
    { name: 'fee', type: 'cents', compute: { op: 'mul_bps', args: ['net'], bps: 250 } },
    { name: 'label', type: 'string', compute: { op: 'concat', args: ['sku', 'desc'], sep: ': ' } },
  ];
  const csvText = [
    'Item_Code,desc,gross_usd,refund,warehouse',
    'S1,"Line A\nLine B",$100.00,(0.00),W1',
    'S2,"NULL",50.25,10.25,W2',
    'S1,"Updated\nNote",$120.00,20.00,W1',
  ].join('\n');
  return {
    csvText,
    schema,
    keepExtra: rng() < 0.5,
    dedupeBy: 'sku',
    dedupeStrategy: rng() < 0.5 ? 'keep_last' : 'keep_first',
  };
}

// ---------------------------------------------------------------------------
// Task 10: cart-coupon-stacker
// ---------------------------------------------------------------------------
const B10_V1_HEAD = `function allocateFixedDiscount(totalDisc, lines) {
  const eligSub = lines.reduce((acc, l) => acc + l.remCents, 0);
  if (totalDisc <= 0 || eligSub <= 0) return new Map();
  const capped = Math.min(totalDisc, eligSub);

  const shares = lines.map((l, idx) => {
    const prod = capped * l.remCents;
    return {
      idx,
      sku: l.sku,
      base: Math.floor(prod / eligSub),
      rem: prod % eligSub,
    };
  });
  let leftover = capped - shares.reduce((acc, s) => acc + s.base, 0);
  const sorted = shares.slice().sort((a, b) => {
    if (b.rem !== a.rem) return b.rem - a.rem;
    if (a.sku !== b.sku) return a.sku < b.sku ? -1 : 1;
    return a.idx - b.idx;
  });
  for (let i = 0; i < leftover; i++) {
    sorted[i].base += 1;
  }
  const map = new Map();
  for (const s of shares) map.set(s.idx, s.base);
  return map;
}

function priceCheckout(input) {
  const items = Array.isArray(input.items) ? input.items : [];
  const coupon = input.coupon || null;
  const taxRateBps = input.taxRateBps ?? 0;
  const shippingCents = input.shippingCents ?? 0;
  const freeThreshold = input.freeShippingThresholdCents ?? Infinity;

  const working = items.map((it, idx) => {
    const sub = it.unitCents * it.qty;
    return {
      idx,
      sku: it.sku,
      category: it.category,
      giftCard: it.giftCard === true,
      taxExempt: it.taxExempt === true,
      subtotalCents: sub,
      remCents: sub,
    };
  });

  if (coupon) {
    const elig = working.filter(l =>
      !l.giftCard && (!coupon.category || l.category === coupon.category)
    );
    if (coupon.kind === 'PERCENT') {
      for (const l of elig) {
        const d = Math.floor((l.remCents * coupon.rateBps) / 10000);
        l.remCents -= d;
      }
    } else if (coupon.kind === 'FIXED') {
      const alloc = allocateFixedDiscount(coupon.amountCents, elig);
      for (const l of elig) {
        l.remCents -= (alloc.get(l.idx) || 0);
      }
    }
  }

  let subtotalCents = 0;
  let discountCents = 0;
  let nonGiftNet = 0;
  let hasNonGift = false;
  let taxableNet = 0;

  const lineBreakdown = working.map(l => {
    const disc = l.subtotalCents - l.remCents;
    subtotalCents += l.subtotalCents;
    discountCents += disc;
    if (!l.giftCard) {
      hasNonGift = true;
      nonGiftNet += l.remCents;
      if (!l.taxExempt) taxableNet += l.remCents;
    }
    return {
      sku: l.sku,
      subtotalCents: l.subtotalCents,
      discountCents: disc,
      netCents: l.remCents,
    };
  });

  const taxCents = Math.round((taxableNet * taxRateBps) / 10000);
  const finalShippingCents = (!hasNonGift || nonGiftNet >= freeThreshold) ? 0 : shippingCents;
  const totalCents = (subtotalCents - discountCents) + taxCents + finalShippingCents;

  return {
    lines: lineBreakdown,
    subtotalCents,
    discountCents,
    taxCents,
    shippingCents: finalShippingCents,
    totalCents,
  };
}`;

const B10_V2_TICKET = `Extend \`priceCheckout(input)\` with Stage-1 BOGO line promotions (\`input.promotions\`) and Stage-2 ordered stackable coupon pipelines (\`input.coupons\`) while preserving 100% backward compatibility with \`v1_HEAD\`:

1. **Stage 1 — Best-Match BOGO Line Promotions (\`input.promotions\`)**:
   - \`input.promotions\` is an optional array of \`{ id, sku?, category?, buyQty, getQty, discountBps }\`.
   - Gift cards (\`giftCard === true\`) are excluded from all promotions and coupons.
   - For each non-gift-card line item, find every promotion where \`(!p.sku || p.sku === item.sku) && (!p.category || p.category === item.category)\`:
     - Compute the candidate BOGO discount: \`groups = Math.floor(item.qty / (p.buyQty + p.getQty))\`, \`discUnits = groups * p.getQty\`, \`promoDisc = Math.floor((discUnits * item.unitCents * p.discountBps) / 10000)\`.
     - Apply at most ONE promotion to that line: pick the matching promotion yielding the largest \`promoDisc > 0\` (ties broken by earlier index in \`input.promotions\`), subtracting \`promoDisc\` from the line's running \`remCents\` before coupon processing.
2. **Stage 2 — Ordered Stackable Coupon Pipeline (\`input.coupons\` + legacy \`input.coupon\`)**:
   - Build the ordered candidate coupon list: if \`Array.isArray(input.coupons)\` is provided, start with \`input.coupon ? [input.coupon, ...input.coupons] : [...input.coupons]\`; otherwise if \`input.coupon\` is present, evaluate \`[input.coupon]\` as in \`v1_HEAD\`.
   - Each coupon \`{ code?, kind: 'PERCENT' | 'FIXED', rateBps?, amountCents?, category?, minEligibleCents?, stackable? }\` is evaluated sequentially against current \`remCents\` of non-gift-card lines matching \`coupon.category\` (or all non-gift-card lines if \`!coupon.category\`):
     - **Stackability exclusivity**: if a non-stackable coupon (\`stackable !== true\`) has ALREADY been applied, skip all remaining coupons. If one or more stackable coupons (\`stackable === true\`) have ALREADY been applied, skip any subsequent non-stackable coupon (\`stackable !== true\`).
     - **Minimum threshold**: let \`currentEligible\` be the sum of current \`remCents\` across eligible matching lines. If \`currentEligible <= 0\` or \`currentEligible < (coupon.minEligibleCents ?? 0)\`, skip this coupon (it does NOT count as applied!).
     - **Application**: for \`'PERCENT'\`, deduct \`Math.floor((l.remCents * coupon.rateBps) / 10000)\` from each matching eligible line; for \`'FIXED'\`, allocate \`Math.min(coupon.amountCents, currentEligible)\` across matching eligible lines proportionally to their current \`remCents\` using \`v1_HEAD\`'s exact largest-remainder + lexicographically smallest \`sku\` tie-break rule. Record \`coupon.code ?? ''\` in \`appliedCouponCodes\`.
3. **Backward-Compatible Totals & Output Keys**:
   - Compute \`lines\`, \`subtotalCents\`, \`discountCents\`, \`taxCents\`, \`shippingCents\`, and \`totalCents\` using exact \`v1_HEAD\` gift-card, \`taxExempt\`, and post-discount \`freeShippingThresholdCents\` rules.
   - Attach \`appliedCouponCodes\` to the returned object ONLY when \`Array.isArray(input.coupons)\` was provided on \`input\`.`;

const B10_V2_ORACLE = `function allocateFixedDiscount(totalDisc, lines) {
  const eligSub = lines.reduce((acc, l) => acc + l.remCents, 0);
  if (totalDisc <= 0 || eligSub <= 0) return new Map();
  const capped = Math.min(totalDisc, eligSub);

  const shares = lines.map(l => {
    const prod = capped * l.remCents;
    return {
      lineIdx: l.idx,
      sku: l.sku,
      base: Math.floor(prod / eligSub),
      rem: prod % eligSub,
    };
  });
  let leftover = capped - shares.reduce((acc, s) => acc + s.base, 0);
  const sorted = shares.slice().sort((a, b) => {
    if (b.rem !== a.rem) return b.rem - a.rem;
    if (a.sku !== b.sku) return a.sku < b.sku ? -1 : 1;
    return a.lineIdx - b.lineIdx;
  });
  for (let i = 0; i < leftover; i++) {
    sorted[i].base += 1;
  }
  const map = new Map();
  for (const s of shares) map.set(s.lineIdx, s.base);
  return map;
}

function priceCheckout(input) {
  const items = Array.isArray(input.items) ? input.items : [];
  const promotions = Array.isArray(input.promotions) ? input.promotions : [];
  const hasCouponsArr = Array.isArray(input.coupons);
  const couponList = hasCouponsArr
    ? (input.coupon ? [input.coupon, ...input.coupons] : [...input.coupons])
    : (input.coupon ? [input.coupon] : []);

  const taxRateBps = input.taxRateBps ?? 0;
  const shippingCents = input.shippingCents ?? 0;
  const freeThreshold = input.freeShippingThresholdCents ?? Infinity;

  const working = items.map((it, idx) => {
    const sub = it.unitCents * it.qty;
    return {
      idx,
      sku: it.sku,
      category: it.category,
      unitCents: it.unitCents,
      qty: it.qty,
      giftCard: it.giftCard === true,
      taxExempt: it.taxExempt === true,
      subtotalCents: sub,
      remCents: sub,
    };
  });

  if (promotions.length > 0) {
    for (const l of working) {
      if (l.giftCard) continue;
      let bestDisc = 0;
      for (const p of promotions) {
        if (p.sku && p.sku !== l.sku) continue;
        if (p.category && p.category !== l.category) continue;
        const grp = p.buyQty + p.getQty;
        if (grp <= 0) continue;
        const discUnits = Math.floor(l.qty / grp) * p.getQty;
        const cand = Math.floor((discUnits * l.unitCents * p.discountBps) / 10000);
        if (cand > bestDisc) bestDisc = cand;
      }
      l.remCents -= bestDisc;
    }
  }

  let appliedNonStackable = false;
  let appliedAnyStackable = false;
  const appliedCouponCodes = [];

  for (const c of couponList) {
    if (!c) continue;
    const isStack = c.stackable === true;
    if (appliedNonStackable) continue;
    if (appliedAnyStackable && !isStack) continue;

    const elig = working.filter(l =>
      !l.giftCard && (!c.category || l.category === c.category)
    );
    const currentEligible = elig.reduce((acc, l) => acc + l.remCents, 0);
    if (currentEligible <= 0 || currentEligible < (c.minEligibleCents ?? 0)) continue;

    if (c.kind === 'PERCENT') {
      for (const l of elig) {
        l.remCents -= Math.floor((l.remCents * c.rateBps) / 10000);
      }
    } else if (c.kind === 'FIXED') {
      const alloc = allocateFixedDiscount(c.amountCents, elig);
      for (const l of elig) {
        l.remCents -= (alloc.get(l.idx) || 0);
      }
    } else {
      continue;
    }

    if (isStack) appliedAnyStackable = true;
    else appliedNonStackable = true;
    appliedCouponCodes.push(c.code ?? '');
  }

  let subtotalCents = 0;
  let discountCents = 0;
  let nonGiftNet = 0;
  let hasNonGift = false;
  let taxableNet = 0;

  const lineBreakdown = working.map(l => {
    const disc = l.subtotalCents - l.remCents;
    subtotalCents += l.subtotalCents;
    discountCents += disc;
    if (!l.giftCard) {
      hasNonGift = true;
      nonGiftNet += l.remCents;
      if (!l.taxExempt) taxableNet += l.remCents;
    }
    return {
      sku: l.sku,
      subtotalCents: l.subtotalCents,
      discountCents: disc,
      netCents: l.remCents,
    };
  });

  const taxCents = Math.round((taxableNet * taxRateBps) / 10000);
  const finalShippingCents = (!hasNonGift || nonGiftNet >= freeThreshold) ? 0 : shippingCents;
  const totalCents = (subtotalCents - discountCents) + taxCents + finalShippingCents;

  const out = {
    lines: lineBreakdown,
    subtotalCents,
    discountCents,
    taxCents,
    shippingCents: finalShippingCents,
    totalCents,
  };
  if (hasCouponsArr) out.appliedCouponCodes = appliedCouponCodes;
  return out;
}`;

const B10_PLAUSIBLE_BUGGY_V2 = B10_V2_ORACLE
  .replace(`if (!l.giftCard) {\n      hasNonGift = true;\n      nonGiftNet += l.remCents;\n      if (!l.taxExempt) taxableNet += l.remCents;\n    }`, `hasNonGift = true;\n    nonGiftNet += l.remCents;\n    if (!l.taxExempt) taxableNet += l.remCents;`)
  .replace(`if (a.sku !== b.sku) return a.sku < b.sku ? -1 : 1;`, ``);

function genB10Legacy(rng) {
  const items = [
    { sku: 'B_BOOK', category: 'books', unitCents: 1000, qty: 1 + Math.floor(rng() * 2), taxExempt: true },
    { sku: 'A_MUG', category: 'home', unitCents: 1000, qty: 1 + Math.floor(rng() * 2), taxExempt: false },
  ];
  if (rng() < 0.65) {
    items.push({ sku: 'GC_50', category: 'gift', unitCents: 5000, qty: 1, giftCard: true });
  }
  const coupon = rng() < 0.6
    ? { kind: 'FIXED', amountCents: 333 }
    : { kind: 'PERCENT', rateBps: 1500, category: rng() < 0.5 ? 'home' : undefined };

  return {
    items: rng() < 0.15 ? [{ sku: 'GC_ONLY', category: 'gift', unitCents: 2500, qty: 1, giftCard: true }] : items,
    coupon,
    taxRateBps: 825,
    shippingCents: 799,
    freeShippingThresholdCents: 2500,
  };
}

function genB10V2(rng) {
  const items = [
    { sku: 'TEE_1', category: 'apparel', unitCents: 2000, qty: 3 + Math.floor(rng() * 2) },
    { sku: 'BOOK_2', category: 'books', unitCents: 1500, qty: 2, taxExempt: true },
    { sku: 'GC_25', category: 'gift', unitCents: 2500, qty: 1, giftCard: true },
  ];
  const promotions = [
    { id: 'p1', category: 'apparel', buyQty: 2, getQty: 1, discountBps: 5000 },
    { id: 'p2', sku: 'TEE_1', buyQty: 2, getQty: 1, discountBps: 10000 },
  ];
  const coupons = [
    { code: 'STACK10', kind: 'PERCENT', rateBps: 1000, stackable: true, minEligibleCents: 3000 },
    { code: 'SOLO500', kind: 'FIXED', amountCents: 500, stackable: false },
    { code: 'STACK333', kind: 'FIXED', amountCents: 333, stackable: true, minEligibleCents: rng() < 0.5 ? 2000 : 99999 },
  ];
  return {
    items,
    promotions,
    coupons,
    taxRateBps: 750,
    shippingCents: 699,
    freeShippingThresholdCents: 5500,
  };
}

export const TASKS_B = [
  {
    id: 'semver-constraint-resolver',
    fnName: 'resolveSemver',
    hiddenSeed: 710606,
    v1HeadCode: B6_V1_HEAD,
    v2Ticket: B6_V2_TICKET,
    v2OracleCode: B6_V2_ORACLE,
    plausibleRefactoredBuggyV2: B6_PLAUSIBLE_BUGGY_V2,
    genLegacyInput: genB6Legacy,
    genV2Input: genB6V2,
  },
  {
    id: 'markdown-frontmatter-extractor',
    fnName: 'parseFrontmatterDoc',
    hiddenSeed: 710707,
    v1HeadCode: B7_V1_HEAD,
    v2Ticket: B7_V2_TICKET,
    v2OracleCode: B7_V2_ORACLE,
    plausibleRefactoredBuggyV2: B7_PLAUSIBLE_BUGGY_V2,
    genLegacyInput: genB7Legacy,
    genV2Input: genB7V2,
  },
  {
    id: 'rate-limit-quota-script',
    fnName: 'evaluateRateBatch',
    hiddenSeed: 710808,
    v1HeadCode: B8_V1_HEAD,
    v2Ticket: B8_V2_TICKET,
    v2OracleCode: B8_V2_ORACLE,
    plausibleRefactoredBuggyV2: B8_PLAUSIBLE_BUGGY_V2,
    genLegacyInput: genB8Legacy,
    genV2Input: genB8V2,
  },
  {
    id: 'csv-schema-coercer',
    fnName: 'ingestCsv',
    hiddenSeed: 710909,
    v1HeadCode: B9_V1_HEAD,
    v2Ticket: B9_V2_TICKET,
    v2OracleCode: B9_V2_ORACLE,
    plausibleRefactoredBuggyV2: B9_PLAUSIBLE_BUGGY_V2,
    genLegacyInput: genB9Legacy,
    genV2Input: genB9V2,
  },
  {
    id: 'cart-coupon-stacker',
    fnName: 'priceCheckout',
    hiddenSeed: 711010,
    v1HeadCode: B10_V1_HEAD,
    v2Ticket: B10_V2_TICKET,
    v2OracleCode: B10_V2_ORACLE,
    plausibleRefactoredBuggyV2: B10_PLAUSIBLE_BUGGY_V2,
    genLegacyInput: genB10Legacy,
    genV2Input: genB10V2,
  },
];
