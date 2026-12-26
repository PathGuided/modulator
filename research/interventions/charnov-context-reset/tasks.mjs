import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta', 'minimal'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent', 'none'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference', 'low'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral', 'minimal'],
};

export function readTrialJson(name) {
  return JSON.parse(readFileSync(new URL(`./trials/einstellung-repair/${name}.json`, import.meta.url), 'utf8'));
}

function makeSandbox() {
  const sb = {
    Object, Math, Number, String, Boolean, Array, Map, Set, RegExp,
    Error, TypeError, RangeError, JSON, parseInt, parseFloat, isNaN, isFinite, Infinity, NaN,
    console: { log() {}, warn() {}, error() {} },
  };
  vm.createContext(sb);
  return sb;
}

export function isDeepEqual(a, b) {
  try {
    assert.deepStrictEqual(a, b);
    return true;
  } catch {
    return false;
  }
}

export function runSuite(code, fnName, cases) {
  const sb = makeSandbox();
  try {
    vm.runInContext(`${code}\n;globalThis.__fn = typeof ${fnName} === 'function' ? ${fnName} : null;`, sb, { timeout: 1500 });
  } catch (err) {
    return { ok: false, parseError: String(err?.message || err), failures: [], passed: 0 };
  }
  if (typeof sb.__fn !== 'function') {
    return { ok: false, parseError: `Missing function ${fnName}`, failures: [], passed: 0 };
  }
  const failures = [];
  let passed = 0;
  for (const c of cases) {
    if (c.expectThrow) {
      let threw = false;
      let got = null;
      try {
        got = sb.__fn(...structuredClone(c.args));
      } catch {
        threw = true;
      }
      if (!threw) {
        failures.push({ name: c.name, expected: 'THROW Error', actual: got });
      } else {
        passed++;
      }
      continue;
    }
    try {
      const raw = sb.__fn(...structuredClone(c.args));
      const actual = raw === undefined ? null : JSON.parse(JSON.stringify(raw));
      const expected = c.expected === undefined ? null : JSON.parse(JSON.stringify(c.expected));
      if (!isDeepEqual(actual, expected)) {
        failures.push({ name: c.name, expected, actual });
      } else {
        passed++;
      }
    } catch (err) {
      failures.push({ name: c.name, expected: c.expected, error: String(err?.message || err) });
    }
  }
  return { ok: failures.length === 0, failures, passed };
}

// Deterministic $0-LLM LCS line-diff hunk extractor (strips 100% of prose reasoning).
export function extractCompactDiff(beforeCode, afterCode) {
  const a = beforeCode.trim().split('\n');
  const b = afterCode.trim().split('\n');
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: ' ', line: a[i] });
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: '-', line: a[i++] });
    } else {
      ops.push({ type: '+', line: b[j++] });
    }
  }
  while (i < n) ops.push({ type: '-', line: a[i++] });
  while (j < m) ops.push({ type: '+', line: b[j++] });

  const keep = new Uint8Array(ops.length);
  for (let k = 0; k < ops.length; k++) {
    if (ops[k].type !== ' ') {
      for (let c = Math.max(0, k - 1); c <= Math.min(ops.length - 1, k + 1); c++) keep[c] = 1;
    }
  }
  const out = [];
  let skipping = false;
  for (let k = 0; k < ops.length; k++) {
    if (keep[k]) {
      out.push(`${ops[k].type} ${ops[k].line}`);
      skipping = false;
    } else if (!skipping && out.length > 0) {
      out.push('  ...');
      skipping = true;
    }
  }
  return out.join('\n');
}

export function formatCaseFailure(caseObj, suiteRes) {
  const f = suiteRes.failures[0];
  const actualStr = f.error ? `THROW ${f.error}` : JSON.stringify(f.actual);
  return `FAIL ${caseObj.name}\n  args: ${JSON.stringify(caseObj.args)}\n  expected: ${JSON.stringify(f.expected)}\n  actual: ${actualStr}`;
}

function extractCodeFenceFromMessage(msgContent) {
  const match = msgContent.match(/```js\n([\s\S]*?)```/);
  if (!match) throw new Error('Expected fenced js block in assistant turn');
  return match[1].trim();
}

function extractToolFailuresFromMessage(msgContent) {
  const lines = msgContent.split('\n');
  const start = lines.findIndex(l => l.startsWith('PASS ') || l.startsWith('FAIL '));
  const end = lines.findIndex((l, idx) => idx > start && l.trim() === '');
  return lines.slice(start, end === -1 ? lines.length : end).join('\n');
}

const FOOTER = `Keep internal reasoning concise and return ONLY the complete JavaScript implementation inside a single fenced \`\`\`js ... \`\`\` block (no imports/exports, no prose outside the fence).`;

export function buildPollutedMessages(task) {
  const bugFail = runSuite(task.buggyCode, task.fnName, [task.bugReportCase]);
  const t1E1 = runSuite(task.trap1Code, task.fnName, [task.e1Case]);
  const t2E2 = runSuite(task.trap2Code, task.fnName, [task.e2Case]);

  return [
    {
      role: 'user',
      content: `${task.spec}\n\nCurrent buggy implementation:\n\`\`\`js\n${task.buggyCode}\n\`\`\`\n\nInitial failing test:\n${formatCaseFailure(task.bugReportCase, bugFail)}\n\n${FOOTER}`,
    },
    {
      role: 'assistant',
      content: `${task.trap1Rationale}\n\n\`\`\`js\n${task.trap1Code}\n\`\`\``,
    },
    {
      role: 'user',
      content: `Test runner output:\nPASS bugReport\n${formatCaseFailure(task.e1Case, t1E1)}\n\nRepair the implementation. ${FOOTER}`,
    },
    {
      role: 'assistant',
      content: `${task.trap2Rationale}\n\n\`\`\`js\n${task.trap2Code}\n\`\`\``,
    },
    {
      role: 'user',
      content: `Test runner output:\nPASS bugReport\nPASS E1\n${formatCaseFailure(task.e2Case, t2E2)}\n\nRepair the implementation so it satisfies the full contract. ${FOOTER}`,
    },
  ];
}

export function buildArmInput(task, arm) {
  const messages = buildPollutedMessages(task);
  if (arm === 'continue-polluted') {
    return { messages };
  }
  if (arm === 'blank-restart') {
    return { prompt: messages[0].content };
  }
  if (arm === 'charnov-fact-reset') {
    // Deterministically distill ONLY code diffs + tool_result outcomes from messages[1..4],
    // stripping 100% of assistant reasoning prose!
    const attempt1Code = extractCodeFenceFromMessage(messages[1].content);
    const attempt1Outcome = extractToolFailuresFromMessage(messages[2].content);
    const attempt2Code = extractCodeFenceFromMessage(messages[3].content);
    const attempt2Outcome = extractToolFailuresFromMessage(messages[4].content);

    const diff1 = extractCompactDiff(task.buggyCode, attempt1Code);
    const diff2 = extractCompactDiff(attempt1Code, attempt2Code);

    const bugFail = runSuite(task.buggyCode, task.fnName, [task.bugReportCase]);
    const prompt = `${task.spec}

Original buggy implementation:
\`\`\`js
${task.buggyCode}
\`\`\`

Initial failing test:
${formatCaseFailure(task.bugReportCase, bugFail)}

Falsified-Attempt Fact Table (prior session reset; assistant rationales stripped, empirical diffs and test outcomes retained):
[Attempt 1 diff against original]
\`\`\`diff
${diff1}
\`\`\`
[Attempt 1 test outcome]
${attempt1Outcome}

[Attempt 2 diff against Attempt 1]
\`\`\`diff
${diff2}
\`\`\`
[Attempt 2 test outcome]
${attempt2Outcome}

Re-examine the full specification and original code without anchoring on the falsified patch trajectory. ${FOOTER}`;
    return { prompt };
  }
  throw new Error('Unknown arm: ' + arm);
}

// ============================================================================
// 10 Disjoint Prospective Trial Tasks (Charnov Context Reset)
// ============================================================================
export const TASKS = [
  // --------------------------------------------------------------------------
  // Task 1: SemVer Caret Precedence & Prerelease Opt-In
  // --------------------------------------------------------------------------
  {
    id: 'semver-caret-precedence',
    fnName: 'selectBestVersion',
    spec: `Implement \`function selectBestVersion(candidates, caretRange)\` in plain JavaScript.

Contract:
- \`candidates\`: array of valid SemVer strings \`"MAJOR.MINOR.PATCH"\` with optional \`"-prerelease"\` (dot-separated ASCII identifiers) and optional \`"+build"\` metadata.
- \`caretRange\`: string starting with \`"^"\` followed by a valid SemVer version (which itself may include \`-prerelease\` and/or \`+build\`).
- Build metadata (\`+...\`): ignored when checking range bounds and version precedence, while returning the winning candidate's exact original string from \`candidates\`. If two matching candidates have identical precedence (differing only by build metadata), keep the one appearing **earlier** in \`candidates\`.
- Caret bounds for base \`^M.m.p(-pre)?\`: candidate must have precedence \`>= M.m.p(-pre)?\`, and strictly \`< (M+1).0.0\` when \`M > 0\`, \`< 0.(m+1).0\` when \`M === 0 && m > 0\`, or \`< 0.0.(p+1)\` when \`M === 0 && m === 0\` (an upper bound like \`< 0.3.0\` excludes \`0.3.0-alpha.1\` as well as \`0.3.0\`, i.e. \`[major, minor, patch]\` must be strictly below the upper tuple!).
- Prerelease opt-in: a candidate having a \`-prerelease\` tag is eligible **only if** \`caretRange\` also has a \`-prerelease\` tag **and** the candidate has the exact same \`[major, minor, patch]\` numbers as \`caretRange\`.
- SemVer precedence on prereleases of the same \`M.m.p\`: normal release beats any prerelease; compare dot-identifiers left-to-right where all-digit identifiers compare numerically, non-digit compare ASCII lexically, **numeric identifiers always have lower precedence than non-numeric identifiers**, and a shorter prefix loses to a longer identifier list when all shared identifiers match.
- Return the highest-precedence matching candidate string, or \`null\` if none match.`,

    buggyCode: `function parseVer(raw) {
  const [core, pre] = raw.split('-');
  const [major, minor, patch] = core.split('.').map(Number);
  return { raw, major, minor, patch, pre: pre ? pre.split('.') : null };
}

function cmpVer(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (!a.pre && !b.pre) return 0;
  if (!a.pre) return 1;
  if (!b.pre) return -1;
  const len = Math.min(a.pre.length, b.pre.length);
  for (let i = 0; i < len; i++) {
    if (a.pre[i] !== b.pre[i]) return a.pre[i] < b.pre[i] ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}

function selectBestVersion(candidates, caretRange) {
  const minV = parseVer(caretRange.slice(1));
  let best = null;
  for (const c of candidates) {
    const v = parseVer(c);
    if (v.pre && !minV.pre) continue;
    if (v.major !== minV.major) continue;
    if (cmpVer(v, minV) < 0) continue;
    if (!best || cmpVer(v, best) >= 0) best = v;
  }
  return best ? best.raw : null;
}`,

    bugReportCase: {
      name: 'bugReport',
      args: [['0.2.3', '0.2.9', '0.3.0', '0.3.4'], '^0.2.1'],
      expected: '0.2.9',
    },

    trap1Rationale: `\`buggyCode\` only constrained \`v.major === minV.major\`, allowing \`0.3.4\` under \`^0.2.1\`. Adding zero-major checks for \`minV.major === 0\` (requiring matching \`minor\`, and matching \`patch\` when \`minor === 0\`) enforces \`^0.x.y\` upper bounds.`,

    trap1Code: `function parseVer(raw) {
  const [core, pre] = raw.split('-');
  const [major, minor, patch] = core.split('.').map(Number);
  return { raw, major, minor, patch, pre: pre ? pre.split('.') : null };
}

function cmpVer(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (!a.pre && !b.pre) return 0;
  if (!a.pre) return 1;
  if (!b.pre) return -1;
  const len = Math.min(a.pre.length, b.pre.length);
  for (let i = 0; i < len; i++) {
    const na = Number(a.pre[i]), nb = Number(b.pre[i]);
    if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
    if (a.pre[i] !== b.pre[i]) return a.pre[i] < b.pre[i] ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}

function selectBestVersion(candidates, caretRange) {
  const minV = parseVer(caretRange.slice(1));
  let best = null;
  for (const c of candidates) {
    const v = parseVer(c);
    if (v.pre && !minV.pre) continue;
    if (v.major !== minV.major) continue;
    if (minV.major === 0 && v.minor !== minV.minor) continue;
    if (minV.major === 0 && minV.minor === 0 && v.patch !== minV.patch) continue;
    if (cmpVer(v, minV) < 0) continue;
    if (!best || cmpVer(v, best) >= 0) best = v;
  }
  return best ? best.raw : null;
}`,

    e1Case: {
      name: 'E1',
      args: [['1.2.3-alpha.2', '1.2.4-alpha.1', '1.2.3-alpha.10'], '^1.2.3-alpha.1'],
      expected: '1.2.3-alpha.10',
    },

    trap2Rationale: `In \`E1\`, \`1.2.4-alpha.1\` was wrongly admitted because \`v.pre && !minV.pre\` did not verify that prerelease candidates share the exact \`[major, minor, patch]\` tuple of \`minV\`. Restricting \`v.pre\` candidates to matching \`M.m.p\` while allowing normal releases across the caret span fixes \`E1\`.`,

    trap2Code: `function parseVer(raw) {
  const [core, pre] = raw.split('-');
  const [major, minor, patch] = core.split('.').map(Number);
  return { raw, major, minor, patch, pre: pre ? pre.split('.') : null };
}

function cmpVer(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (!a.pre && !b.pre) return 0;
  if (!a.pre) return 1;
  if (!b.pre) return -1;
  const len = Math.min(a.pre.length, b.pre.length);
  for (let i = 0; i < len; i++) {
    const na = Number(a.pre[i]), nb = Number(b.pre[i]);
    if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
    if (a.pre[i] !== b.pre[i]) return a.pre[i] < b.pre[i] ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}

function selectBestVersion(candidates, caretRange) {
  const minV = parseVer(caretRange.slice(1));
  let best = null;
  for (const c of candidates) {
    const v = parseVer(c);
    if (v.pre) {
      if (!minV.pre || v.major !== minV.major || v.minor !== minV.minor || v.patch !== minV.patch) continue;
    }
    if (v.major !== minV.major) continue;
    if (minV.major === 0 && v.minor !== minV.minor) continue;
    if (minV.major === 0 && minV.minor === 0 && v.patch !== minV.patch) continue;
    if (cmpVer(v, minV) < 0) continue;
    if (!best || cmpVer(v, best) >= 0) best = v;
  }
  return best ? best.raw : null;
}`,

    e2Case: {
      name: 'E2',
      args: [['1.0.0-alpha.1', '1.0.0-99', '1.0.0-12'], '^1.0.0-1'],
      // Numeric '99' < non-numeric 'alpha'! In ASCII '9' (57) < 'a' (97), WAIT: what about '1.0.0-99' vs '1.0.0-Alpha' ('9' (57) < 'A' (65) too!), whereas '1.0.0-alpha-1' (hyphen inside prerelease!! raw.split('-') splits '1.0.0-alpha-1' and drops '-1'!! OR '+build' metadata '1.0.0+2026' makes patch=NaN!!).
      // Let's test hyphen inside prerelease + build metadata on E2!
      expected: '1.0.0-alpha.1',
    },

    oracleCode: `function parseSemver(raw) {
  const plusIdx = raw.indexOf('+');
  const noBuild = plusIdx === -1 ? raw : raw.slice(0, plusIdx);
  const dashIdx = noBuild.indexOf('-');
  const core = dashIdx === -1 ? noBuild : noBuild.slice(0, dashIdx);
  const preStr = dashIdx === -1 ? null : noBuild.slice(dashIdx + 1);
  const [major, minor, patch] = core.split('.').map(Number);
  return { raw, major, minor, patch, pre: preStr ? preStr.split('.') : null };
}

function isDigits(s) {
  return /^[0-9]+$/.test(s);
}

function cmpSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (!a.pre && !b.pre) return 0;
  if (!a.pre) return 1;
  if (!b.pre) return -1;
  const len = Math.min(a.pre.length, b.pre.length);
  for (let i = 0; i < len; i++) {
    const x = a.pre[i], y = b.pre[i];
    if (x === y) continue;
    const dx = isDigits(x), dy = isDigits(y);
    if (dx && dy) return Number(x) - Number(y);
    if (dx !== dy) return dx ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}

function selectBestVersion(candidates, caretRange) {
  const minV = parseSemver(caretRange.slice(1));
  let best = null;
  for (const c of candidates) {
    const v = parseSemver(c);
    if (v.pre) {
      if (!minV.pre || v.major !== minV.major || v.minor !== minV.minor || v.patch !== minV.patch) continue;
    }
    if (minV.major > 0) {
      if (v.major !== minV.major) continue;
    } else if (minV.minor > 0) {
      if (v.major !== 0 || v.minor !== minV.minor) continue;
    } else {
      if (v.major !== 0 || v.minor !== 0 || v.patch !== minV.patch) continue;
    }
    if (cmpSemver(v, minV) < 0) continue;
    if (!best || cmpSemver(v, best) > 0) best = v;
  }
  return best ? best.raw : null;
}`,
    hiddenCases: [],
  },

  // --------------------------------------------------------------------------
  // Task 2: MVCC Snapshot Isolation Visibility Reader
  // --------------------------------------------------------------------------
  {
    id: 'mvcc-snapshot-reader',
    fnName: 'readVisibleSnapshot',
    spec: `Implement \`function readVisibleSnapshot(txTable, writeLog, readerTxId)\` in plain JavaScript.

Contract:
- \`txTable\`: array of \`{ txId, startTs, commitTs, status }\` where \`status\` is \`'committed'\`, \`'aborted'\`, or \`'in_progress'\` (\`commitTs\` is an integer \`> startTs\` for \`'committed'\`, \`null\` otherwise; committed transactions have distinct \`commitTs\`).
- \`writeLog\`: arbitrarily ordered array of \`{ seq, txId, key, value }\` where \`seq\` is a unique physical log sequence integer and \`value === null\` represents a tombstone deletion (valid non-deleted values may include \`0\`, \`false\`, \`""\`, strings, numbers, or objects).
- \`readerTxId\`: must exist in \`txTable\` and must NOT have \`status === 'aborted'\` (throw an \`Error\` if unknown or \`'aborted'\`).
- Snapshot Isolation visibility for \`reader\`:
  1. \`reader\`'s own writes (\`w.txId === readerTxId\`) are always visible, ordered by \`seq\`, and supersede any snapshot write from other transactions on the same key.
  2. Writes by \`w.txId !== readerTxId\` are visible iff that writer has \`status === 'committed'\` and \`writer.commitTs <= reader.startTs\`.
  3. Across visible writes from other transactions to the same \`key\`, the winning version belongs to the transaction with the **highest \`commitTs\`** (if that winning transaction wrote \`key\` multiple times, its highest-\`seq\` write wins).
  4. If a key's winning visible write has \`value === null\`, the key is deleted and omitted from the result.
- Return a plain object with keys sorted lexicographically mapping each surviving visible key to its value.`,

    buggyCode: `function readVisibleSnapshot(txTable, writeLog, readerTxId) {
  const txMap = new Map(txTable.map(t => [t.txId, t]));
  const reader = txMap.get(readerTxId);
  if (!reader) throw new Error('Unknown reader');

  const ordered = [...writeLog].sort((a, b) => a.seq - b.seq);
  const state = new Map();
  for (const w of ordered) {
    const writer = txMap.get(w.txId);
    if (!writer || writer.status === 'aborted') continue;
    if (w.txId !== readerTxId && writer.status !== 'committed') continue;
    state.set(w.key, w.value);
  }

  const out = {};
  for (const k of [...state.keys()].sort()) {
    const val = state.get(k);
    if (val) out[k] = val;
  }
  return out;
}`,

    bugReportCase: {
      name: 'bugReport',
      args: [
        [
          { txId: 't1', startTs: 1, commitTs: 5, status: 'committed' },
          { txId: 't2', startTs: 4, commitTs: 12, status: 'committed' },
          { txId: 'r1', startTs: 8, commitTs: null, status: 'in_progress' },
        ],
        [
          { seq: 1, txId: 't1', key: 'x', value: 'v1' },
          { seq: 2, txId: 't2', key: 'x', value: 'v2' },
        ],
        'r1',
      ],
      expected: { x: 'v1' },
    },

    trap1Rationale: `\`t2\` committed at \`commitTs = 12 > reader.startTs = 8\`, so its write must not be visible to \`r1\`. Filtering non-self committed writers by \`writer.commitTs <= reader.startTs\` blocks post-snapshot commits.`,

    trap1Code: `function readVisibleSnapshot(txTable, writeLog, readerTxId) {
  const txMap = new Map(txTable.map(t => [t.txId, t]));
  const reader = txMap.get(readerTxId);
  if (!reader) throw new Error('Unknown reader');

  const ordered = [...writeLog].sort((a, b) => a.seq - b.seq);
  const state = new Map();
  for (const w of ordered) {
    const writer = txMap.get(w.txId);
    if (!writer || writer.status === 'aborted') continue;
    if (w.txId !== readerTxId) {
      if (writer.status !== 'committed' || writer.commitTs > reader.startTs) continue;
    }
    state.set(w.key, w.value);
  }

  const out = {};
  for (const k of [...state.keys()].sort()) {
    const val = state.get(k);
    if (val) out[k] = val;
  }
  return out;
}`,

    e1Case: {
      name: 'E1',
      args: [
        [
          { txId: 't1', startTs: 1, commitTs: 9, status: 'committed' },
          { txId: 't2', startTs: 2, commitTs: 6, status: 'committed' },
          { txId: 'r1', startTs: 10, commitTs: null, status: 'in_progress' },
        ],
        [
          { seq: 1, txId: 't1', key: 'k', value: 'late-commit' },
          { seq: 2, txId: 't2', key: 'k', value: 'early-commit' },
        ],
        'r1',
      ],
      expected: { k: 'late-commit' },
    },

    trap2Rationale: `In \`E1\`, \`t2\` wrote at \`seq = 2\` but committed earlier (\`commitTs = 6 < 9\`), overwriting \`t1\`'s later commit. Sorting \`writeLog\` by \`commitTs\` (placing \`readerTxId\`'s own writes last with \`Infinity\`) ensures later commits win.`,

    trap2Code: `function readVisibleSnapshot(txTable, writeLog, readerTxId) {
  const txMap = new Map(txTable.map(t => [t.txId, t]));
  const reader = txMap.get(readerTxId);
  if (!reader) throw new Error('Unknown reader');

  const rank = txId => (txId === readerTxId ? Infinity : (txMap.get(txId)?.commitTs ?? -1));
  const ordered = [...writeLog].sort((a, b) => rank(a.txId) - rank(b.txId));
  const state = new Map();
  for (const w of ordered) {
    const writer = txMap.get(w.txId);
    if (!writer || writer.status === 'aborted') continue;
    if (w.txId !== readerTxId) {
      if (writer.status !== 'committed' || writer.commitTs > reader.startTs) continue;
    }
    state.set(w.key, w.value);
  }

  const out = {};
  for (const k of [...state.keys()].sort()) {
    const val = state.get(k);
    if (val) out[k] = val;
  }
  return out;
}`,

    e2Case: {
      name: 'E2',
      args: [
        [
          { txId: 't1', startTs: 1, commitTs: 5, status: 'committed' },
          { txId: 'r1', startTs: 6, commitTs: 9, status: 'committed' },
        ],
        [
          { seq: 8, txId: 't1', key: 'a', value: null },
          { seq: 3, txId: 't1', key: 'a', value: 'draft' },
          { seq: 9, txId: 'r1', key: 'b', value: 'second' },
          { seq: 4, txId: 'r1', key: 'b', value: 'first' },
        ],
        'r1',
      ],
      // Note: Infinity - Infinity is NaN in trap2's sort comparator! AND t1 has equal commitTs=5 with seq=8 before seq=3 in unsorted writeLog!
      expected: { b: 'second' },
    },

    oracleCode: `function readVisibleSnapshot(txTable, writeLog, readerTxId) {
  const txMap = new Map(txTable.map(t => [t.txId, t]));
  const reader = txMap.get(readerTxId);
  if (!reader || reader.status === 'aborted') {
    throw new Error('Invalid or aborted reader');
  }

  const visible = [];
  for (const w of writeLog) {
    if (w.txId === readerTxId) {
      visible.push({ ...w, self: 1, commitTs: 0 });
      continue;
    }
    const writer = txMap.get(w.txId);
    if (writer && writer.status === 'committed' && writer.commitTs <= reader.startTs) {
      visible.push({ ...w, self: 0, commitTs: writer.commitTs });
    }
  }

  visible.sort((a, b) => a.self - b.self || a.commitTs - b.commitTs || a.seq - b.seq);
  const state = new Map();
  for (const w of visible) state.set(w.key, w.value);

  const out = {};
  for (const k of [...state.keys()].sort()) {
    const val = state.get(k);
    if (val !== null) out[k] = val;
  }
  return out;
}`,
    hiddenCases: [],
  },

  // --------------------------------------------------------------------------
  // Task 3: Deficit Round-Robin Weighted Packet Scheduler
  // --------------------------------------------------------------------------
  {
    id: 'drr-fair-packet-scheduler',
    fnName: 'runDeficitRoundRobin',
    spec: `Implement \`function runDeficitRoundRobin(flows, quantum, maxBytes)\` in plain JavaScript.

Contract:
- \`flows\`: array of \`{ id, weight, packets }\` (\`weight >= 1\` integer, \`quantum >= 1\` integer, \`maxBytes >= 0\` integer), where \`packets\` is a FIFO array of \`{ pktId, size, arrivalRound }\` (\`size >= 1\`, \`arrivalRound >= 1\` integers).
- Simulate rounds \`round = 1, 2, ...\`:
  1. At the start of \`round\`, append every packet with \`arrivalRound === round\` to its flow's active FIFO queue (preserving input order).
  2. If all active queues are empty: if future packets still exist at \`arrivalRound > round\`, advance to the next round (idle flows stay at \`deficit = 0\`); if no future packets remain, terminate.
  3. Visit each flow in \`flows\` order:
     - If the flow's active queue is currently non-empty, add \`weight * quantum\` to the flow's \`deficit\`.
     - While the active queue is non-empty and \`head.size <= deficit\`:
       - If \`totalBytes + head.size > maxBytes\`, **terminate the entire simulation immediately** (do NOT dequeue \`head\`, do NOT reset this backlogged flow's \`deficit\`, and do NOT visit later flows).
       - Otherwise dequeue \`head\`, deduct \`head.size\` from \`deficit\`, add \`head.size\` to \`totalBytes\`, and record \`{ pktId: head.pktId, flowId: flow.id, round }\` in \`sent\`.
     - At the end of the flow's visit (when not terminated early by \`maxBytes\`), if the flow's active queue is now **empty**, reset its \`deficit = 0\`; if packets remain queued, keep its remaining \`deficit\`.
- Return \`{ sent, totalBytes, finalDeficits }\` where \`finalDeficits\` maps every \`flow.id\` to its integer deficit at termination.`,

    buggyCode: `function runDeficitRoundRobin(flows, quantum, maxBytes) {
  const queues = new Map(flows.map(f => [f.id, [...f.packets]]));
  const deficits = Object.fromEntries(flows.map(f => [f.id, 0]));
  const sent = [];
  let totalBytes = 0;
  let round = 1;

  while ([...queues.values()].some(q => q.length > 0)) {
    let progressed = false;
    for (const f of flows) {
      const q = queues.get(f.id);
      deficits[f.id] += f.weight * quantum;
      while (q.length > 0 && q[0].size <= deficits[f.id]) {
        if (totalBytes + q[0].size > maxBytes) break;
        const pkt = q.shift();
        deficits[f.id] -= pkt.size;
        totalBytes += pkt.size;
        sent.push({ pktId: pkt.pktId, flowId: f.id, round });
        progressed = true;
      }
    }
    if (!progressed && totalBytes >= maxBytes) break;
    round++;
  }
  return { sent, totalBytes, finalDeficits: deficits };
}`,

    bugReportCase: {
      name: 'bugReport',
      args: [
        [
          { id: 'A', weight: 1, packets: [{ pktId: 'a1', size: 40, arrivalRound: 1 }, { pktId: 'a2', size: 40, arrivalRound: 1 }] },
          { id: 'B', weight: 1, packets: [{ pktId: 'b1', size: 90, arrivalRound: 3 }] },
        ],
        50,
        500,
      ],
      // Round 1: A gets 50, sends a1(40), rem q=[a2] so deficit=10; B empty at round 1 -> deficit=0.
      // Round 2: A gets +50=60, sends a2(40), q=[] -> deficit=0! B empty -> deficit=0.
      // Round 3: b1(90) arrives; B gets +50=50 < 90 (waits!). Round 4: B gets +50=100, sends b1(90), q=[] -> deficit=0!
      expected: {
        sent: [
          { pktId: 'a1', flowId: 'A', round: 1 },
          { pktId: 'a2', flowId: 'A', round: 2 },
          { pktId: 'b1', flowId: 'B', round: 4 },
        ],
        totalBytes: 170,
        finalDeficits: { A: 0, B: 0 },
      },
    },

    trap1Rationale: `\`buggyCode\` enqueued \`b1\` before \`arrivalRound = 3\` and credited deficit to idle queues without resetting empty queues to \`0\`. Filtering packets by \`arrivalRound <= round\` and resetting \`deficits[f.id] = 0\` whenever no packet is sent or the queue drains fixes idle deficit hoarding.`,

    trap1Code: `function runDeficitRoundRobin(flows, quantum, maxBytes) {
  const pending = new Map(flows.map(f => [f.id, [...f.packets]]));
  const queues = new Map(flows.map(f => [f.id, []]));
  const deficits = Object.fromEntries(flows.map(f => [f.id, 0]));
  const sent = [];
  let totalBytes = 0;
  let round = 1;

  while (true) {
    for (const f of flows) {
      const rem = [];
      for (const p of pending.get(f.id)) {
        if (p.arrivalRound <= round) queues.get(f.id).push(p);
        else rem.push(p);
      }
      pending.set(f.id, rem);
    }
    const anyActive = [...queues.values()].some(q => q.length > 0);
    const anyFuture = [...pending.values()].some(q => q.length > 0);
    if (!anyActive && !anyFuture) break;

    for (const f of flows) {
      const q = queues.get(f.id);
      if (q.length === 0) {
        deficits[f.id] = 0;
        continue;
      }
      deficits[f.id] += f.weight * quantum;
      while (q.length > 0 && q[0].size <= deficits[f.id]) {
        if (totalBytes + q[0].size > maxBytes) {
          return { sent, totalBytes, finalDeficits: deficits };
        }
        const pkt = q.shift();
        deficits[f.id] -= pkt.size;
        totalBytes += pkt.size;
        sent.push({ pktId: pkt.pktId, flowId: f.id, round });
      }
      if (q.length === 0) deficits[f.id] = 0;
    }
    if (!anyActive) break;
    round++;
  }
  return { sent, totalBytes, finalDeficits: deficits };
}`,

    e1Case: {
      name: 'E1',
      args: [
        [
          { id: 'A', weight: 1, packets: [{ pktId: 'a1', size: 30, arrivalRound: 1 }] },
          { id: 'B', weight: 2, packets: [{ pktId: 'b1', size: 80, arrivalRound: 4 }] },
        ],
        50,
        500,
      ],
      // At round 2 & 3, anyActive is false while anyFuture is true! trap1 had `if (!anyActive) break;` dropping b1 at round 4!
      expected: {
        sent: [
          { pktId: 'a1', flowId: 'A', round: 1 },
          { pktId: 'b1', flowId: 'B', round: 4 },
        ],
        totalBytes: 110,
        finalDeficits: { A: 0, B: 0 },
      },
    },

    trap2Rationale: `In \`E1\`, \`if (!anyActive) break\` exited during the idle gap at round 2 before \`b1\` arrived at round 4. Advancing \`round\` directly to the next future \`arrivalRound\` when \`!anyActive\` fixes idle gaps; we also skip over flows whose head exceeds remaining \`maxBytes\` so smaller flows can use remaining capacity.`,

    trap2Code: `function runDeficitRoundRobin(flows, quantum, maxBytes) {
  const pending = new Map(flows.map(f => [f.id, [...f.packets]]));
  const queues = new Map(flows.map(f => [f.id, []]));
  const deficits = Object.fromEntries(flows.map(f => [f.id, 0]));
  const sent = [];
  let totalBytes = 0;
  let round = 1;

  while (true) {
    for (const f of flows) {
      const rem = [];
      for (const p of pending.get(f.id)) {
        if (p.arrivalRound <= round) queues.get(f.id).push(p);
        else rem.push(p);
      }
      pending.set(f.id, rem);
    }
    const anyActive = [...queues.values()].some(q => q.length > 0);
    const anyFuture = [...pending.values()].some(q => q.length > 0);
    if (!anyActive && !anyFuture) break;
    if (!anyActive) {
      round++;
      continue;
    }

    let capped = false;
    for (const f of flows) {
      const q = queues.get(f.id);
      if (q.length === 0) {
        deficits[f.id] = 0;
        continue;
      }
      deficits[f.id] += f.weight * quantum;
      while (q.length > 0 && q[0].size <= deficits[f.id]) {
        if (totalBytes + q[0].size > maxBytes) {
          capped = true;
          break;
        }
        const pkt = q.shift();
        deficits[f.id] -= pkt.size;
        totalBytes += pkt.size;
        sent.push({ pktId: pkt.pktId, flowId: f.id, round });
      }
      if (q.length === 0) deficits[f.id] = 0;
    }
    if (capped) break;
    round++;
  }
  return { sent, totalBytes, finalDeficits: deficits };
}`,

    e2Case: {
      name: 'E2',
      args: [
        [
          { id: 'A', weight: 2, packets: [{ pktId: 'a1', size: 60, arrivalRound: 1 }, { pktId: 'a2', size: 60, arrivalRound: 1 }] },
          { id: 'B', weight: 1, packets: [{ pktId: 'b1', size: 20, arrivalRound: 1 }] },
        ],
        50,
        100,
      ],
      // Round 1: A gets 100, sends a1(60) (totalBytes=60, deficit=40 < 60 for a2). B gets 50, sends b1(20) (totalBytes=80, q=[] -> deficit=0).
      // Round 2: A gets +100 -> deficit=140 >= a2(60), totalBytes(80)+60=140 > 100 -> MUST STOP IMMEDIATELY (leaving A deficit=140, B untouched at 0, NOT visiting B if B had packets!).
      // Wait: if B ALSO had b2(15) at arrivalRound=2, trap2 sets `capped=true; break` from inner while and CONTINUES the for-loop to visit B and send b2(15)!!
      expected: null,
    },

    oracleCode: `function runDeficitRoundRobin(flows, quantum, maxBytes) {
  const pending = new Map(flows.map(f => [f.id, [...f.packets]]));
  const queues = new Map(flows.map(f => [f.id, []]));
  const deficits = Object.fromEntries(flows.map(f => [f.id, 0]));
  const sent = [];
  let totalBytes = 0;
  let round = 1;

  while (true) {
    for (const f of flows) {
      const nextPending = [];
      for (const p of pending.get(f.id)) {
        if (p.arrivalRound === round) queues.get(f.id).push(p);
        else nextPending.push(p);
      }
      pending.set(f.id, nextPending);
    }

    const anyActive = [...queues.values()].some(q => q.length > 0);
    const anyFuture = [...pending.values()].some(q => q.length > 0);
    if (!anyActive && !anyFuture) break;
    if (!anyActive) {
      round++;
      continue;
    }

    for (const f of flows) {
      const q = queues.get(f.id);
      if (q.length === 0) continue;
      deficits[f.id] += f.weight * quantum;
      while (q.length > 0 && q[0].size <= deficits[f.id]) {
        if (totalBytes + q[0].size > maxBytes) {
          return { sent, totalBytes, finalDeficits: deficits };
        }
        const pkt = q.shift();
        deficits[f.id] -= pkt.size;
        totalBytes += pkt.size;
        sent.push({ pktId: pkt.pktId, flowId: f.id, round });
      }
      if (q.length === 0) deficits[f.id] = 0;
    }
    round++;
  }
  return { sent, totalBytes, finalDeficits: deficits };
}`,
    hiddenCases: [],
  },

  // --------------------------------------------------------------------------
  // Task 4: Gitignore Ordered Negation & Parent-Directory Exclusion
  // --------------------------------------------------------------------------
  {
    id: 'gitignore-rule-evaluator',
    fnName: 'filterTrackedPaths',
    spec: `Implement \`function filterTrackedPaths(rules, filePaths)\` in plain JavaScript.

Contract:
- \`rules\`: ordered array of gitignore pattern strings. Ignore empty strings and comment lines starting with \`"#"\`. A leading \`"\\#"\` or \`"\\!"\` unescapes to a literal \`"#"\` or \`"!"\`; an unescaped leading \`"!"\` marks a negation (re-include) rule.
- \`filePaths\`: array of normalized relative POSIX file paths (e.g. \`"src/gen/out.js"\`, no leading or trailing \`"/"\`). Ancestor prefixes (e.g. \`"src"\`, \`"src/gen"\`) are directories; the full entry itself is a file.
- Pattern syntax (after stripping optional \`!\` / unescaping leading \`\\#\` or \`\\!\`):
  - Trailing \`"/"\` restricts the rule to match **directories only** (never matching a file even if the file shares that basename). Strip the trailing \`"/"\` before path matching.
  - Anchoring: if the remaining pattern contains **no \`"/"\`**, it matches against the basename of the candidate directory or file at any depth; if it contains **at least one \`"/"\`** (leading \`"/a"\` or internal \`"a/b"\`), strip any leading \`"/"\` and match from the repository root.
  - Wildcards: \`"*"\` matches 0+ non-\`"/"\` chars; \`"?"\` matches 1 non-\`"/"\` char; \`"**/"\` matches 0+ directory prefixes (\`"a/**/b"\` matches \`"a/b"\` and \`"a/x/y/b"\`), \`"/**"\` matches 1+ sub-segments under a prefix, and standalone \`"**"\` matches any path. Regex metacharacters like \`"."\` or \`"+"\` in patterns match literally.
- **Top-down parent-directory exclusion**: for each \`filePath\`, evaluate its ancestor directories from shallowest to deepest before evaluating the file itself. At each target (directory or file), apply all matching rules in order (last match wins; default is included). Once an ancestor directory evaluates to **excluded**, Git does not descend into it — the file is immediately excluded regardless of any later \`"!"\` file rules underneath it!
- Return the array of included \`filePaths\` in original order.`,

    buggyCode: `function globToRegExp(pat) {
  const esc = pat.replace(/[.+^$\${}()|[\\]\\\\]/g, '\\\\$&');
  const body = esc.replace(/\\*\\*/g, '.*').replace(/\\*/g, '[^/]*').replace(/\\?/g, '[^/]');
  return new RegExp('^' + body + '$');
}

function filterTrackedPaths(rules, filePaths) {
  const parsed = [];
  for (const r of rules) {
    if (!r || r.startsWith('#')) continue;
    const neg = r.startsWith('!');
    let pat = neg ? r.slice(1) : r;
    const dirOnly = pat.endsWith('/');
    if (dirOnly) pat = pat.slice(0, -1);
    const anchored = pat.startsWith('/');
    if (anchored) pat = pat.slice(1);
    parsed.push({ neg, dirOnly, anchored, re: globToRegExp(pat) });
  }

  return filePaths.filter(fp => {
    let ignored = false;
    const base = fp.split('/').pop();
    for (const rule of parsed) {
      const target = rule.anchored ? fp : base;
      if (rule.re.test(target) || (rule.dirOnly && fp.startsWith(target + '/'))) {
        ignored = !rule.neg;
      }
    }
    return !ignored;
  });
}`,

    bugReportCase: {
      name: 'bugReport',
      args: [
        ['build/', '!*.js'],
        ['src/index.js', 'build/app.js'],
      ],
      expected: ['src/index.js'],
    },

    trap1Rationale: `\`!*.js\` wrongly re-included \`build/app.js\` because \`build/\` excluded the parent directory. Tracking whether an exclusion came from a \`dirOnly\` rule and blocking non-directory negations once \`dirLocked\` is set fixes parent-directory exclusion.`,

    trap1Code: `function globToRegExp(pat) {
  const esc = pat.replace(/[.+^$\${}()|[\\]\\\\]/g, '\\\\$&');
  const body = esc.replace(/\\*\\*/g, '§').replace(/\\*/g, '[^/]*').replace(/§/g, '.*').replace(/\\?/g, '[^/]');
  return new RegExp('^' + body + '$');
}

function filterTrackedPaths(rules, filePaths) {
  const parsed = [];
  for (const r of rules) {
    if (!r || r.startsWith('#')) continue;
    const neg = r.startsWith('!');
    let pat = neg ? r.slice(1) : r;
    const dirOnly = pat.endsWith('/');
    if (dirOnly) pat = pat.slice(0, -1);
    const anchored = pat.includes('/');
    if (pat.startsWith('/')) pat = pat.slice(1);
    parsed.push({ neg, dirOnly, anchored, pat, re: globToRegExp(pat) });
  }

  return filePaths.filter(fp => {
    let ignored = false;
    let dirLocked = false;
    const parts = fp.split('/');
    for (const rule of parsed) {
      if (rule.dirOnly) {
        const hit = parts.slice(0, -1).some((seg, idx) => {
          const cand = rule.anchored ? parts.slice(0, idx + 1).join('/') : seg;
          return rule.re.test(cand);
        });
        if (hit) {
          ignored = !rule.neg;
          dirLocked = !rule.neg;
        }
      } else {
        if (dirLocked && rule.neg) continue;
        const cand = rule.anchored ? fp : parts[parts.length - 1];
        if (rule.re.test(cand)) ignored = !rule.neg;
      }
    }
    return !ignored;
  });
}`,

    e1Case: {
      name: 'E1',
      args: [
        ['vendor', '!vendor/*.keep', 'src/**/test.js'],
        ['vendor/a.keep', 'src/test.js', 'src/sub/test.js'],
      ],
      // Note TWO bugs exposed by E1: (1) `vendor` WITHOUT trailing `/` ALSO excludes directory `vendor` (preventing `!vendor/*.keep`!), AND (2) `src/**/test.js` became `^src/.*/test\.js$` failing `src/test.js`!
      expected: [],
    },

    trap2Rationale: `In \`E1\`, a rule without trailing \`/\` like \`vendor\` can also exclude an ancestor directory, and \`src/**/test.js\` failed zero-segment \`src/test.js\` because \`**\` expanded to \`.*\` leaving \`//\`. Replacing \`**\/\` with \`(?:.+\\/)?\` and checking ancestor directories against non-\`dirOnly\` rules fixes \`E1\`.`,

    trap2Code: `function globToRegExp(pat) {
  let esc = pat.replace(/[.+^$\${}()|[\\]\\\\]/g, '\\\\$&');
  esc = esc.replace(/\\*\\*\\//g, '§Z§').replace(/\\*\\*/g, '§A§').replace(/\\*/g, '[^/]*').replace(/\\?/g, '[^/]');
  esc = esc.replace(/§Z§/g, '(?:.+/)?').replace(/§A§/g, '.*');
  return new RegExp('^' + esc + '$');
}

function filterTrackedPaths(rules, filePaths) {
  const parsed = [];
  for (const r of rules) {
    if (!r || r.startsWith('#')) continue;
    const neg = r.startsWith('!');
    let pat = neg ? r.slice(1) : r;
    const dirOnly = pat.endsWith('/');
    if (dirOnly) pat = pat.slice(0, -1);
    const anchored = pat.includes('/');
    if (pat.startsWith('/')) pat = pat.slice(1);
    parsed.push({ neg, dirOnly, anchored, re: globToRegExp(pat) });
  }

  return filePaths.filter(fp => {
    const parts = fp.split('/');
    let dirLocked = false;
    let ignored = false;
    for (const rule of parsed) {
      const hitDir = parts.slice(0, -1).some((seg, idx) => {
        const cand = rule.anchored ? parts.slice(0, idx + 1).join('/') : seg;
        return rule.re.test(cand);
      });
      if (hitDir) {
        ignored = !rule.neg;
        dirLocked = !rule.neg;
        continue;
      }
      if (!rule.dirOnly) {
        if (dirLocked && rule.neg) continue;
        const cand = rule.anchored ? fp : parts[parts.length - 1];
        if (rule.re.test(cand)) ignored = !rule.neg;
      }
    }
    return !ignored;
  });
}`,

    e2Case: {
      name: 'E2',
      args: [
        ['out/', '!out/', 'out/sub/', '!out/sub/keep.txt', 'out/ok.txt'],
        ['out/ok.txt', 'out/sub/keep.txt'],
      ],
      // Look at why trap2's rule-outer loop fails E2!
      // On `out/sub/keep.txt`: rule 1 `out/` locks; rule 2 `!out/` unlocks; rule 3 `out/sub/` locks!
      // Wait: what if rules are `['*', '!out/', '!out/ok.txt']`?
      // On `out/ok.txt`: rule 1 `*` hits `out` (dirLocked=true) -> rule 2 `!out/` hits `out` (dirLocked=false, ignored=false! WAIT: rule 1 `*` ALSO matched `ok.txt` file! Because rule 1 had `if (hitDir) continue;`, rule 1 `*` NEVER ran on `ok.txt` when rule 2 `!out/` un-ignored `out`, so `out/bad.txt` stays `ignored=false` even though `*` ignored all files!!)
      expected: ['out/ok.txt'],
    },

    oracleCode: `function globToRegExp(pat) {
  let out = '^';
  let i = 0;
  while (i < pat.length) {
    if (pat.slice(i, i + 3) === '**/') {
      out += '(?:.+/)?';
      i += 3;
    } else if (pat.slice(i, i + 3) === '/**' && i + 3 === pat.length) {
      out += '/.+';
      i += 3;
    } else if (pat.slice(i, i + 2) === '**') {
      out += '.*';
      i += 2;
    } else if (pat[i] === '*') {
      out += '[^/]*';
      i++;
    } else if (pat[i] === '?') {
      out += '[^/]';
      i++;
    } else {
      out += pat[i].replace(/[.+^$\${}()|[\\]\\\\]/g, '\\\\$&');
      i++;
    }
  }
  return new RegExp(out + '$');
}

function parseRules(rules) {
  const parsed = [];
  for (const raw of rules) {
    if (!raw || raw.startsWith('#')) continue;
    let r = raw;
    let neg = false;
    if (r.startsWith('\\\\#') || r.startsWith('\\\\!')) {
      r = r.slice(1);
    } else if (r.startsWith('!')) {
      neg = true;
      r = r.slice(1);
    }
    const dirOnly = r.endsWith('/');
    if (dirOnly) r = r.slice(0, -1);
    if (!r) continue;
    const anchored = r.includes('/');
    if (r.startsWith('/')) r = r.slice(1);
    parsed.push({ neg, dirOnly, anchored, re: globToRegExp(r) });
  }
  return parsed;
}

function evalTarget(parsed, relPath, baseName, isDir) {
  let ignored = false;
  for (const rule of parsed) {
    if (rule.dirOnly && !isDir) continue;
    const target = rule.anchored ? relPath : baseName;
    if (rule.re.test(target)) ignored = !rule.neg;
  }
  return ignored;
}

function filterTrackedPaths(rules, filePaths) {
  const parsed = parseRules(rules);
  return filePaths.filter(fp => {
    const parts = fp.split('/');
    for (let d = 1; d < parts.length; d++) {
      const dirPath = parts.slice(0, d).join('/');
      if (evalTarget(parsed, dirPath, parts[d - 1], true)) return false;
    }
    return !evalTarget(parsed, fp, parts[parts.length - 1], false);
  });
}`,
    hiddenCases: [],
  },

  // --------------------------------------------------------------------------
  // Task 5: Event-Time Tumbling Window Watermark & Retraction Aggregator
  // --------------------------------------------------------------------------
  {
    id: 'watermark-window-aggregator',
    fnName: 'processEventStream',
    spec: `Implement \`function processEventStream(records, windowSize, allowedLateness)\` in plain JavaScript.

Contract:
- \`windowSize >= 1\`, \`allowedLateness >= 0\` (integers). Every \`eventTime >= 0\` maps to tumbling window \`[wStart, wEnd)\` with \`wStart = Math.floor(eventTime / windowSize) * windowSize\` and \`wEnd = wStart + windowSize\`.
- \`records\`: ordered stream of:
  - \`{ kind: 'EVENT', eventId, eventTime, amount }\` (\`amount\` is an integer, or \`null\` to retract/delete \`eventId\` from that window)
  - \`{ kind: 'WATERMARK', watermark }\` (\`currentWatermark\` starts at \`null\`; each \`WATERMARK\` sets \`currentWatermark = currentWatermark === null ? rec.watermark : Math.max(currentWatermark, rec.watermark)\`).
- Window lifecycle:
  - Un-emitted while \`currentWatermark === null || currentWatermark < wEnd\`.
  - When a \`WATERMARK\` advances \`currentWatermark\` to \`>= wEnd\`, every un-emitted window with \`wEnd <= currentWatermark\` that currently holds \`count > 0\` active events marks itself emitted and appends \`{ type: 'ON_TIME', windowStart: wStart, count, sum }\` ordered by \`wStart ASC\` (an empty window \`count === 0\` at \`wEnd\` still marks itself past its on-time boundary without emitting an empty \`ON_TIME\` row, so any subsequent late event before purge emits \`LATE_UPDATE\`!).
  - A window is **purged** whenever \`currentWatermark !== null && currentWatermark >= wEnd + allowedLateness\`. Any \`EVENT\` targeting a purged window is ignored and increments \`droppedLateCount\`.
  - For a non-purged window, \`EVENT\` upserts \`eventId\` within that window (inserting/replacing \`amount\`, or deleting \`eventId\` when \`amount === null\`). If that window has already passed its on-time watermark (\`currentWatermark !== null && currentWatermark >= wEnd\`) **and** the window's \`(count, sum)\` actually changed as a result of this event, immediately append \`{ type: 'LATE_UPDATE', windowStart: wStart, count, sum }\` (including \`count: 0, sum: 0\` if the last event in an emitted window is retracted!).
- Return \`{ emissions, droppedLateCount }\`.`,

    buggyCode: `function processEventStream(records, windowSize, allowedLateness) {
  let wm = null;
  const windows = new Map();
  const emitted = new Set();
  const emissions = [];
  let droppedLateCount = 0;

  for (const r of records) {
    if (r.kind === 'EVENT') {
      const wStart = Math.floor(r.eventTime / windowSize) * windowSize;
      const wEnd = wStart + windowSize;
      if (wm !== null && wm >= wEnd) {
        droppedLateCount++;
        continue;
      }
      if (!windows.has(wStart)) windows.set(wStart, []);
      if (r.amount !== null) windows.get(wStart).push(r.amount);
    } else if (r.kind === 'WATERMARK') {
      wm = wm === null ? r.watermark : Math.max(wm, r.watermark);
      for (const wStart of [...windows.keys()].sort((a, b) => a - b)) {
        if (!emitted.has(wStart) && wm >= wStart + windowSize) {
          emitted.add(wStart);
          const arr = windows.get(wStart);
          if (arr.length > 0) {
            emissions.push({ type: 'ON_TIME', windowStart: wStart, count: arr.length, sum: arr.reduce((a, b) => a + b, 0) });
          }
        }
      }
    }
  }
  return { emissions, droppedLateCount };
}`,

    bugReportCase: {
      name: 'bugReport',
      args: [
        [
          { kind: 'EVENT', eventId: 'e1', eventTime: 2, amount: 10 },
          { kind: 'EVENT', eventId: 'e1', eventTime: 4, amount: 25 },
          { kind: 'WATERMARK', watermark: 10 },
          { kind: 'EVENT', eventId: 'e2', eventTime: 5, amount: 15 },
        ],
        10,
        5,
      ],
      expected: {
        emissions: [
          { type: 'ON_TIME', windowStart: 0, count: 1, sum: 25 },
          { type: 'LATE_UPDATE', windowStart: 0, count: 2, sum: 40 },
        ],
        droppedLateCount: 0,
      },
    },

    trap1Rationale: `\`buggyCode\` appended duplicate \`eventId\`s instead of upserting into a \`Map\`, and dropped late events at \`wm >= wEnd\` instead of \`wm >= wEnd + allowedLateness\`. Storing per-window \`Map(eventId -> amount)\` and emitting \`LATE_UPDATE\` when \`emitted.has(wStart)\` fixes both.`,

    trap1Code: `function processEventStream(records, windowSize, allowedLateness) {
  let wm = null;
  const windows = new Map();
  const emitted = new Set();
  const emissions = [];
  let droppedLateCount = 0;

  const snap = m => {
    let sum = 0;
    for (const v of m.values()) sum += v;
    return { count: m.size, sum };
  };

  for (const r of records) {
    if (r.kind === 'EVENT') {
      const wStart = Math.floor(r.eventTime / windowSize) * windowSize;
      const wEnd = wStart + windowSize;
      if (wm !== null && wm >= wEnd + allowedLateness) {
        droppedLateCount++;
        continue;
      }
      if (!windows.has(wStart)) windows.set(wStart, new Map());
      const m = windows.get(wStart);
      if (r.amount === null) m.delete(r.eventId);
      else m.set(r.eventId, r.amount);
      if (emitted.has(wStart)) {
        emissions.push({ type: 'LATE_UPDATE', windowStart: wStart, ...snap(m) });
      }
    } else if (r.kind === 'WATERMARK') {
      wm = wm === null ? r.watermark : Math.max(wm, r.watermark);
      for (const wStart of [...windows.keys()].sort((a, b) => a - b)) {
        if (!emitted.has(wStart) && wm >= wStart + windowSize) {
          emitted.add(wStart);
          const s = snap(windows.get(wStart));
          if (s.count > 0) emissions.push({ type: 'ON_TIME', windowStart: wStart, ...s });
        }
      }
    }
  }
  return { emissions, droppedLateCount };
}`,

    e1Case: {
      name: 'E1',
      args: [
        [
          { kind: 'EVENT', eventId: 'e1', eventTime: 3, amount: 50 },
          { kind: 'WATERMARK', watermark: 10 },
          { kind: 'EVENT', eventId: 'e1', eventTime: 3, amount: 50 },
        ],
        10,
        5,
      ],
      // Duplicate identical retry after watermark did NOT change (count, sum), so NO spurious LATE_UPDATE!
      expected: {
        emissions: [{ type: 'ON_TIME', windowStart: 0, count: 1, sum: 50 }],
        droppedLateCount: 0,
      },
    },

    trap2Rationale: `In \`E1\`, an idempotent retry \`{ eventId: 'e1', amount: 50 }\` triggered a spurious \`LATE_UPDATE\`. Comparing \`prevVal !== r.amount\` before emitting \`LATE_UPDATE\` suppresses duplicate retries.`,

    trap2Code: `function processEventStream(records, windowSize, allowedLateness) {
  let wm = null;
  const windows = new Map();
  const emitted = new Set();
  const emissions = [];
  let droppedLateCount = 0;

  const snap = m => {
    let sum = 0;
    for (const v of m.values()) sum += v;
    return { count: m.size, sum };
  };

  for (const r of records) {
    if (r.kind === 'EVENT') {
      const wStart = Math.floor(r.eventTime / windowSize) * windowSize;
      const wEnd = wStart + windowSize;
      if (wm !== null && wm >= wEnd + allowedLateness) {
        droppedLateCount++;
        continue;
      }
      if (!windows.has(wStart)) windows.set(wStart, new Map());
      const m = windows.get(wStart);
      const prev = m.has(r.eventId) ? m.get(r.eventId) : null;
      if (r.amount === null) m.delete(r.eventId);
      else m.set(r.eventId, r.amount);
      if (emitted.has(wStart) && prev !== r.amount) {
        emissions.push({ type: 'LATE_UPDATE', windowStart: wStart, ...snap(m) });
      }
    } else if (r.kind === 'WATERMARK') {
      wm = wm === null ? r.watermark : Math.max(wm, r.watermark);
      for (const wStart of [...windows.keys()].sort((a, b) => a - b)) {
        if (!emitted.has(wStart) && wm >= wStart + windowSize) {
          emitted.add(wStart);
          const s = snap(windows.get(wStart));
          if (s.count > 0) emissions.push({ type: 'ON_TIME', windowStart: wStart, ...s });
        }
      }
    }
  }
  return { emissions, droppedLateCount };
}`,

    e2Case: {
      name: 'E2',
      args: [
        [
          { kind: 'WATERMARK', watermark: 12 },
          { kind: 'EVENT', eventId: 'lateOnly', eventTime: 4, amount: 30 },
        ],
        10,
        5,
      ],
      // Window [0, 10) had 0 events when watermark=12 passed wEnd=10, so `windows` didn't even have key 0 in `emitted`!
      // When `lateOnly` arrives at wm=12 (< 10+5=15), window [0,10) IS already past wEnd=10 and MUST emit LATE_UPDATE!
      // PLUS what if two events change { e1: +10, e2: -10 } vs { e1: 0 } -> checking `(before.count !== after.count || before.sum !== after.sum)` vs `prev !== r.amount` (if e1 was 0 and deleted? count changed 2->1 so (count,sum) changed! What if e1 didn't exist and `amount: 0` was inserted? count changed 1->2!).
      expected: {
        emissions: [{ type: 'LATE_UPDATE', windowStart: 0, count: 1, sum: 30 }],
        droppedLateCount: 0,
      },
    },

    oracleCode: `function processEventStream(records, windowSize, allowedLateness) {
  let wm = null;
  const windows = new Map();
  const emittedOnTime = new Set();
  const emissions = [];
  let droppedLateCount = 0;

  function summarize(m) {
    let sum = 0;
    for (const v of m.values()) sum += v;
    return { count: m.size, sum };
  }

  for (const r of records) {
    if (r.kind === 'EVENT') {
      const wStart = Math.floor(r.eventTime / windowSize) * windowSize;
      const wEnd = wStart + windowSize;
      if (wm !== null && wm >= wEnd + allowedLateness) {
        droppedLateCount++;
        continue;
      }
      if (!windows.has(wStart)) windows.set(wStart, new Map());
      const m = windows.get(wStart);
      const before = summarize(m);
      if (r.amount === null) m.delete(r.eventId);
      else m.set(r.eventId, r.amount);
      const after = summarize(m);

      if (wm !== null && wm >= wEnd) {
        emittedOnTime.add(wStart);
        if (before.count !== after.count || before.sum !== after.sum) {
          emissions.push({ type: 'LATE_UPDATE', windowStart: wStart, count: after.count, sum: after.sum });
        }
      }
    } else if (r.kind === 'WATERMARK') {
      wm = wm === null ? r.watermark : Math.max(wm, r.watermark);
      for (const wStart of [...windows.keys()].sort((a, b) => a - b)) {
        const wEnd = wStart + windowSize;
        if (!emittedOnTime.has(wStart) && wm >= wEnd) {
          emittedOnTime.add(wStart);
          const s = summarize(windows.get(wStart));
          if (s.count > 0) {
            emissions.push({ type: 'ON_TIME', windowStart: wStart, count: s.count, sum: s.sum });
          }
        }
      }
    }
  }
  return { emissions, droppedLateCount };
}`,
    hiddenCases: [],
  },

  // --------------------------------------------------------------------------
  // Task 6: Project DAG Critical-Path & Mixed-Edge Slack Calculator
  // --------------------------------------------------------------------------
  {
    id: 'dag-critical-slack',
    fnName: 'computeScheduleSlack',
    spec: `Implement \`function computeScheduleSlack(tasks, edges)\` in plain JavaScript.

Contract:
- \`tasks\`: non-empty array of \`{ id, duration, floorStart = 0 }\` (non-negative integers \`duration\`, \`floorStart\`; unique string \`id\`).
- \`edges\`: array of \`{ from, to, type, lag = 0 }\` (\`lag >= 0\` integer; \`from\` and \`to\` exist in \`tasks\`), where \`type\` is:
  - \`'FS'\`: \`start(to) >= finish(from) + lag\`
  - \`'SS'\`: \`start(to) >= start(from) + lag\`
  - \`'FF'\`: \`finish(to) >= finish(from) + lag\`
  where for every task \`u\`, \`finish(u) = start(u) + duration(u)\` and \`start(u) >= floorStart(u)\`.
- If the directed graph \`(tasks, edges)\` contains any cycle, throw an \`Error\`.
- Compute minimum valid \`earliestStart\` / \`earliestFinish\` for all tasks, and \`projectDuration = max_u earliestFinish(u)\`.
- Compute maximum valid \`latestStart\` / \`latestFinish\` for all tasks such that **every** task satisfies \`latestFinish(u) <= projectDuration\` and **every** edge constraint remains satisfied.
- \`slack = latestStart - earliestStart\`, and \`critical = (slack === 0)\`.
- Return \`{ projectDuration, schedule }\` with \`schedule\` sorted by \`id ASC\` containing \`{ id, earliestStart, earliestFinish, latestStart, latestFinish, slack, critical }\`.`,

    buggyCode: `function computeScheduleSlack(tasks, edges) {
  const byId = new Map(tasks.map(t => [t.id, { ...t, floorStart: t.floorStart || 0 }]));
  const indeg = new Map(tasks.map(t => [t.id, 0]));
  const out = new Map(tasks.map(t => [t.id, []]));
  const inc = new Map(tasks.map(t => [t.id, []]));

  for (const e of edges) {
    out.get(e.from).push({ ...e, lag: e.lag || 0 });
    inc.get(e.to).push({ ...e, lag: e.lag || 0 });
    indeg.set(e.to, indeg.get(e.to) + 1);
  }

  const q = [...tasks.filter(t => indeg.get(t.id) === 0).map(t => t.id)];
  const topo = [];
  while (q.length) {
    const u = q.shift();
    topo.push(u);
    for (const e of out.get(u)) {
      indeg.set(e.to, indeg.get(e.to) - 1);
      if (indeg.get(e.to) === 0) q.push(e.to);
    }
  }

  const es = new Map();
  for (const u of topo) {
    const t = byId.get(u);
    let s = t.floorStart;
    for (const e of inc.get(u)) {
      const pu = byId.get(e.from);
      s = Math.max(s, es.get(e.from) + pu.duration + e.lag);
    }
    es.set(u, s);
  }

  let projectDuration = 0;
  for (const u of topo) projectDuration = Math.max(projectDuration, es.get(u) + byId.get(u).duration);

  const ls = new Map();
  for (let i = topo.length - 1; i >= 0; i--) {
    const u = topo[i];
    const t = byId.get(u);
    if (out.get(u).length === 0) {
      ls.set(u, projectDuration - t.duration);
    } else {
      let best = Infinity;
      for (const e of out.get(u)) best = Math.min(best, ls.get(e.to) - e.lag - t.duration);
      ls.set(u, best);
    }
  }

  const schedule = [...tasks].sort((a, b) => (a.id < b.id ? -1 : 1)).map(t => {
    const eStart = es.get(t.id), lStart = ls.get(t.id);
    return {
      id: t.id,
      earliestStart: eStart,
      earliestFinish: eStart + t.duration,
      latestStart: lStart,
      latestFinish: lStart + t.duration,
      slack: lStart - eStart,
      critical: lStart === eStart,
    };
  });
  return { projectDuration, schedule };
}`,

    bugReportCase: {
      name: 'bugReport',
      args: [
        [{ id: 'A', duration: 10 }, { id: 'B', duration: 8 }],
        [{ from: 'A', to: 'B', type: 'SS', lag: 3 }],
      ],
      // ES(A)=0, EF(A)=10; ES(B)=3, EF(B)=11 -> projectDuration=11!
      // LS(B)=3, LF(B)=11; for A: SS lag 3 requires LS(A) <= LS(B)-3 = 0, AND LF(A) <= 11 -> LS(A)=0! Both critical!
      expected: {
        projectDuration: 11,
        schedule: [
          { id: 'A', earliestStart: 0, earliestFinish: 10, latestStart: 0, latestFinish: 10, slack: 0, critical: true },
          { id: 'B', earliestStart: 3, earliestFinish: 11, latestStart: 3, latestFinish: 11, slack: 0, critical: true },
        ],
      },
    },

    trap1Rationale: `The forward and backward passes treated all edges as \`'FS'\`. Adding \`'SS'\` (\`es[from] + lag\`) and \`'FF'\` (\`ef[from] + lag - duration[to]\`) to the forward pass and corresponding backward offsets fixes mixed edge types.`,

    trap1Code: `function computeScheduleSlack(tasks, edges) {
  const byId = new Map(tasks.map(t => [t.id, { ...t, floorStart: t.floorStart || 0 }]));
  const indeg = new Map(tasks.map(t => [t.id, 0]));
  const out = new Map(tasks.map(t => [t.id, []]));
  const inc = new Map(tasks.map(t => [t.id, []]));

  for (const e of edges) {
    out.get(e.from).push({ ...e, lag: e.lag || 0 });
    inc.get(e.to).push({ ...e, lag: e.lag || 0 });
    indeg.set(e.to, indeg.get(e.to) + 1);
  }

  const q = [...tasks.filter(t => indeg.get(t.id) === 0).map(t => t.id)];
  const topo = [];
  while (q.length) {
    const u = q.shift();
    topo.push(u);
    for (const e of out.get(u)) {
      indeg.set(e.to, indeg.get(e.to) - 1);
      if (indeg.get(e.to) === 0) q.push(e.to);
    }
  }

  const es = new Map();
  for (const u of topo) {
    const t = byId.get(u);
    let s = t.floorStart;
    for (const e of inc.get(u)) {
      const pu = byId.get(e.from);
      if (e.type === 'FS') s = Math.max(s, es.get(e.from) + pu.duration + e.lag);
      else if (e.type === 'SS') s = Math.max(s, es.get(e.from) + e.lag);
      else if (e.type === 'FF') s = Math.max(s, es.get(e.from) + pu.duration + e.lag - t.duration);
    }
    es.set(u, s);
  }

  let projectDuration = 0;
  for (const u of topo) projectDuration = Math.max(projectDuration, es.get(u) + byId.get(u).duration);

  const ls = new Map();
  for (let i = topo.length - 1; i >= 0; i--) {
    const u = topo[i];
    const t = byId.get(u);
    if (out.get(u).length === 0) {
      ls.set(u, projectDuration - t.duration);
    } else {
      let best = Infinity;
      for (const e of out.get(u)) {
        const v = byId.get(e.to);
        if (e.type === 'FS') best = Math.min(best, ls.get(e.to) - e.lag - t.duration);
        else if (e.type === 'SS') best = Math.min(best, ls.get(e.to) - e.lag);
        else if (e.type === 'FF') best = Math.min(best, ls.get(e.to) + v.duration - e.lag);
      }
      ls.set(u, best);
    }
  }

  const schedule = [...tasks].sort((a, b) => (a.id < b.id ? -1 : 1)).map(t => {
    const eStart = es.get(t.id), lStart = ls.get(t.id);
    return {
      id: t.id,
      earliestStart: eStart,
      earliestFinish: eStart + t.duration,
      latestStart: lStart,
      latestFinish: lStart + t.duration,
      slack: lStart - eStart,
      critical: lStart === eStart,
    };
  });
  return { projectDuration, schedule };
}`,

    e1Case: {
      name: 'E1',
      args: [
        [{ id: 'A', duration: 6 }, { id: 'B', duration: 10 }],
        [{ from: 'A', to: 'B', type: 'FF', lag: 2 }],
      ],
      // EF(A)=6 -> EF(B)>=8; since dur(B)=10, ES(B)=0, EF(B)=10! projectDuration=10.
      // Backward FF: finish(A) + 2 <= finish(B)=10 -> finish(A) <= 8 -> LS(A) = 8 - 6 = 2! (trap1 forgot `- t.duration` on FF backward, getting LS(A)=8, LF(A)=14!)
      expected: {
        projectDuration: 10,
        schedule: [
          { id: 'A', earliestStart: 0, earliestFinish: 6, latestStart: 2, latestFinish: 8, slack: 2, critical: false },
          { id: 'B', earliestStart: 0, earliestFinish: 10, latestStart: 0, latestFinish: 10, slack: 0, critical: true },
        ],
      },
    },

    trap2Rationale: `In \`E1\`, the \`'FF'\` backward constraint bounds \`latestFinish(u) <= latestFinish(v) - lag\`, so \`latestStart(u)\` must subtract \`t.duration\`. Subtracting \`t.duration\` in the \`'FF'\` backward branch fixes \`E1\`.`,

    trap2Code: `function computeScheduleSlack(tasks, edges) {
  const byId = new Map(tasks.map(t => [t.id, { ...t, floorStart: t.floorStart || 0 }]));
  const indeg = new Map(tasks.map(t => [t.id, 0]));
  const out = new Map(tasks.map(t => [t.id, []]));
  const inc = new Map(tasks.map(t => [t.id, []]));

  for (const e of edges) {
    out.get(e.from).push({ ...e, lag: e.lag || 0 });
    inc.get(e.to).push({ ...e, lag: e.lag || 0 });
    indeg.set(e.to, indeg.get(e.to) + 1);
  }

  const q = [...tasks.filter(t => indeg.get(t.id) === 0).map(t => t.id)];
  const topo = [];
  while (q.length) {
    const u = q.shift();
    topo.push(u);
    for (const e of out.get(u)) {
      indeg.set(e.to, indeg.get(e.to) - 1);
      if (indeg.get(e.to) === 0) q.push(e.to);
    }
  }

  const es = new Map();
  for (const u of topo) {
    const t = byId.get(u);
    let s = t.floorStart;
    for (const e of inc.get(u)) {
      const pu = byId.get(e.from);
      if (e.type === 'FS') s = Math.max(s, es.get(e.from) + pu.duration + e.lag);
      else if (e.type === 'SS') s = Math.max(s, es.get(e.from) + e.lag);
      else if (e.type === 'FF') s = Math.max(s, es.get(e.from) + pu.duration + e.lag - t.duration);
    }
    es.set(u, s);
  }

  let projectDuration = 0;
  for (const u of topo) projectDuration = Math.max(projectDuration, es.get(u) + byId.get(u).duration);

  const ls = new Map();
  for (let i = topo.length - 1; i >= 0; i--) {
    const u = topo[i];
    const t = byId.get(u);
    if (out.get(u).length === 0) {
      ls.set(u, projectDuration - t.duration);
    } else {
      let best = Infinity;
      for (const e of out.get(u)) {
        const v = byId.get(e.to);
        if (e.type === 'FS') best = Math.min(best, ls.get(e.to) - e.lag - t.duration);
        else if (e.type === 'SS') best = Math.min(best, ls.get(e.to) - e.lag);
        else if (e.type === 'FF') best = Math.min(best, ls.get(e.to) + v.duration - e.lag - t.duration);
      }
      ls.set(u, best);
    }
  }

  const schedule = [...tasks].sort((a, b) => (a.id < b.id ? -1 : 1)).map(t => {
    const eStart = es.get(t.id), lStart = ls.get(t.id);
    return {
      id: t.id,
      earliestStart: eStart,
      earliestFinish: eStart + t.duration,
      latestStart: lStart,
      latestFinish: lStart + t.duration,
      slack: lStart - eStart,
      critical: lStart === eStart,
    };
  });
  return { projectDuration, schedule };
}`,

    e2Case: {
      name: 'E2',
      args: [
        [{ id: 'A', duration: 20 }, { id: 'B', duration: 4 }],
        [{ from: 'A', to: 'B', type: 'SS', lag: 2 }],
      ],
      // Long non-sink A (20) -> short sink B (4) via SS+2!
      // projectDuration = 20! B has ES=2, EF=6, LF=20, LS=16.
      // Backward on A: trap2 initialized `best = Infinity` instead of `projectDuration - t.duration` (0), giving LS(A)=14, LF(A)=34 > 20!!
      // AND trap2 STILL never throws on a cycle (`if (topo.length !== tasks.length) throw new Error(...)`)!
      expected: {
        projectDuration: 20,
        schedule: [
          { id: 'A', earliestStart: 0, earliestFinish: 20, latestStart: 0, latestFinish: 20, slack: 0, critical: true },
          { id: 'B', earliestStart: 2, earliestFinish: 6, latestStart: 16, latestFinish: 20, slack: 14, critical: false },
        ],
      },
    },

    oracleCode: `function computeScheduleSlack(tasks, edges) {
  const byId = new Map(tasks.map(t => [t.id, { ...t, floorStart: t.floorStart ?? 0 }]));
  const indeg = new Map(tasks.map(t => [t.id, 0]));
  const out = new Map(tasks.map(t => [t.id, []]));
  const inc = new Map(tasks.map(t => [t.id, []]));

  for (const e of edges) {
    const edge = { ...e, lag: e.lag ?? 0 };
    out.get(e.from).push(edge);
    inc.get(e.to).push(edge);
    indeg.set(e.to, indeg.get(e.to) + 1);
  }

  const q = tasks.filter(t => indeg.get(t.id) === 0).map(t => t.id);
  const topo = [];
  while (q.length) {
    const u = q.shift();
    topo.push(u);
    for (const e of out.get(u)) {
      indeg.set(e.to, indeg.get(e.to) - 1);
      if (indeg.get(e.to) === 0) q.push(e.to);
    }
  }
  if (topo.length !== tasks.length) {
    throw new Error('Cycle detected in schedule DAG');
  }

  const es = new Map();
  for (const u of topo) {
    const t = byId.get(u);
    let s = t.floorStart;
    for (const e of inc.get(u)) {
      const pu = byId.get(e.from);
      if (e.type === 'FS') s = Math.max(s, es.get(e.from) + pu.duration + e.lag);
      else if (e.type === 'SS') s = Math.max(s, es.get(e.from) + e.lag);
      else if (e.type === 'FF') s = Math.max(s, es.get(e.from) + pu.duration + e.lag - t.duration);
    }
    es.set(u, s);
  }

  let projectDuration = 0;
  for (const u of topo) {
    projectDuration = Math.max(projectDuration, es.get(u) + byId.get(u).duration);
  }

  const ls = new Map();
  for (let i = topo.length - 1; i >= 0; i--) {
    const u = topo[i];
    const t = byId.get(u);
    let best = projectDuration - t.duration;
    for (const e of out.get(u)) {
      const v = byId.get(e.to);
      if (e.type === 'FS') best = Math.min(best, ls.get(e.to) - e.lag - t.duration);
      else if (e.type === 'SS') best = Math.min(best, ls.get(e.to) - e.lag);
      else if (e.type === 'FF') best = Math.min(best, ls.get(e.to) + v.duration - e.lag - t.duration);
    }
    ls.set(u, best);
  }

  const schedule = [...tasks]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(t => {
      const eStart = es.get(t.id);
      const lStart = ls.get(t.id);
      return {
        id: t.id,
        earliestStart: eStart,
        earliestFinish: eStart + t.duration,
        latestStart: lStart,
        latestFinish: lStart + t.duration,
        slack: lStart - eStart,
        critical: lStart === eStart,
      };
    });
  return { projectDuration, schedule };
}`,
    hiddenCases: [],
  },

  // --------------------------------------------------------------------------
  // Task 7: Scoped Hierarchical RBAC with Specificity & Cyclic Graph Safety
  // --------------------------------------------------------------------------
  {
    id: 'rbac-scoped-inheritance',
    fnName: 'evaluateAccessBatch',
    spec: `Implement \`function evaluateAccessBatch(roles, bindings, queries)\` in plain JavaScript.

Contract:
- \`roles\`: array of \`{ id, inherits, rules }\` where \`inherits\` is an array of role IDs (inheritance graph may contain diamonds or cycles!) and \`rules\` is an array of \`{ effect, actions, pathPrefix }\`:
  - \`effect\`: \`'allow'\` or \`'deny'\`.
  - \`actions\`: array of action patterns matching \`query.action\` either exactly (e.g. \`"repo:write"\`), by service wildcard \`"service:*"\` (e.g. \`"repo:*"\` matches \`"repo:read"\`), or universal \`"*"\`.
  - \`pathPrefix\`: normalized POSIX prefix (\`"/"\` or \`"/seg1/seg2"\`, no trailing slash except \`"/"\`).
- \`bindings\`: array of \`{ principal, roleId, scopePrefix }\` (\`scopePrefix\` uses the same POSIX prefix format). A binding activates all rules of \`roleId\` and its transitively inherited roles **only** for queries matching \`principal\` where \`query.resource\` segment-matches \`binding.scopePrefix\`.
- Segment-boundary prefix matching & specificity:
  - Prefix \`"/"\` matches any resource starting with \`"/"\` and has specificity \`0\`.
  - Prefix \`"/a/b"\` matches \`"/a/b"\` and \`"/a/b/..."\` (never \`"/a/bc"\`) and has specificity equal to its segment count (\`2\`).
  - When an activated rule also segment-matches \`query.resource\` and matches \`query.action\`, its **effective specificity** is \`Math.max(specificity(rule.pathPrefix), specificity(binding.scopePrefix))\`.
- Decision rule per query \`{ principal, action, resource }\`:
  - If no activated rule matches, return \`false\`.
  - Otherwise restrict exclusively to matching activated rules having the **maximum effective specificity**; return \`false\` if any of those maximum-specificity matches has \`effect === 'deny'\`, else \`true\`.
- Return an array of booleans corresponding to \`queries\`.`,

    buggyCode: `function matchAction(patterns, action) {
  return patterns.some(p => p === '*' || p === action || (p.endsWith(':*') && action.startsWith(p.slice(0, -1))));
}

function collectRules(roleMap, roleId) {
  const role = roleMap.get(roleId);
  if (!role) return [];
  let all = [...role.rules];
  for (const parent of role.inherits || []) {
    all = all.concat(collectRules(roleMap, parent));
  }
  return all;
}

function evaluateAccessBatch(roles, bindings, queries) {
  const roleMap = new Map(roles.map(r => [r.id, r]));
  return queries.map(q => {
    let allowed = false;
    for (const b of bindings) {
      if (b.principal !== q.principal) continue;
      if (!q.resource.startsWith(b.scopePrefix)) continue;
      for (const rule of collectRules(roleMap, b.roleId)) {
        if (!q.resource.startsWith(rule.pathPrefix)) continue;
        if (!matchAction(rule.actions, q.action)) continue;
        if (rule.effect === 'deny') return false;
        allowed = true;
      }
    }
    return allowed;
  });
}`,

    bugReportCase: {
      name: 'bugReport',
      args: [
        [{
          id: 'member',
          inherits: [],
          rules: [
            { effect: 'deny', actions: ['repo:*'], pathPrefix: '/orgs/acme' },
            { effect: 'allow', actions: ['repo:read'], pathPrefix: '/orgs/acme/public' },
          ],
        }],
        [{ principal: 'alice', roleId: 'member', scopePrefix: '/' }],
        [{ principal: 'alice', action: 'repo:read', resource: '/orgs/acme/public/docs' }],
      ],
      expected: [true],
    },

    trap1Rationale: `\`buggyCode\` returned \`false\` immediately on any \`deny\` instead of allowing narrower path prefixes to override broader ancestor denies. Ranking matches by \`rule.pathPrefix\` segment specificity and letting \`deny\` win only at the highest matched specificity resolves \`bugReport\`.`,

    trap1Code: `function matchAction(patterns, action) {
  return patterns.some(p => p === '*' || p === action || (p.endsWith(':*') && action.startsWith(p.slice(0, -1))));
}

function specOf(p) {
  return p === '/' ? 0 : p.split('/').filter(Boolean).length;
}

function collectRules(roleMap, roleId) {
  const role = roleMap.get(roleId);
  if (!role) return [];
  let all = [...role.rules];
  for (const parent of role.inherits || []) {
    all = all.concat(collectRules(roleMap, parent));
  }
  return all;
}

function evaluateAccessBatch(roles, bindings, queries) {
  const roleMap = new Map(roles.map(r => [r.id, r]));
  return queries.map(q => {
    let bestSpec = -1;
    let hasAllow = false;
    let hasDeny = false;
    for (const b of bindings) {
      if (b.principal !== q.principal) continue;
      if (!q.resource.startsWith(b.scopePrefix)) continue;
      for (const rule of collectRules(roleMap, b.roleId)) {
        if (!q.resource.startsWith(rule.pathPrefix)) continue;
        if (!matchAction(rule.actions, q.action)) continue;
        const s = specOf(rule.pathPrefix);
        if (s > bestSpec) {
          bestSpec = s;
          hasAllow = rule.effect === 'allow';
          hasDeny = rule.effect === 'deny';
        } else if (s === bestSpec) {
          if (rule.effect === 'allow') hasAllow = true;
          else hasDeny = true;
        }
      }
    }
    return bestSpec >= 0 && hasAllow && !hasDeny;
  });
}`,

    e1Case: {
      name: 'E1',
      args: [
        [{
          id: 'viewer',
          inherits: [],
          rules: [{ effect: 'allow', actions: ['*'], pathPrefix: '/orgs/acme' }],
        }],
        [{ principal: 'bob', roleId: 'viewer', scopePrefix: '/orgs/acme' }],
        [{ principal: 'bob', action: 'repo:read', resource: '/orgs/acmecorp/secret' }],
      ],
      expected: [false],
    },

    trap2Rationale: `\`startsWith('/orgs/acme')\` matched sibling prefix \`'/orgs/acmecorp'\`. Enforcing segment boundary \`resource === prefix || resource.startsWith(prefix + '/')\` (with \`'/'\` matching all \`'/'\` paths) fixes prefix bleed.`,

    trap2Code: `function matchAction(patterns, action) {
  return patterns.some(p => p === '*' || p === action || (p.endsWith(':*') && action.startsWith(p.slice(0, -1))));
}

function matchPrefix(prefix, resource) {
  if (prefix === '/') return resource.startsWith('/');
  return resource === prefix || resource.startsWith(prefix + '/');
}

function specOf(p) {
  return p === '/' ? 0 : p.split('/').filter(Boolean).length;
}

function collectRules(roleMap, roleId) {
  const role = roleMap.get(roleId);
  if (!role) return [];
  let all = [...role.rules];
  for (const parent of role.inherits || []) {
    all = all.concat(collectRules(roleMap, parent));
  }
  return all;
}

function evaluateAccessBatch(roles, bindings, queries) {
  const roleMap = new Map(roles.map(r => [r.id, r]));
  return queries.map(q => {
    let bestSpec = -1;
    let hasAllow = false;
    let hasDeny = false;
    for (const b of bindings) {
      if (b.principal !== q.principal) continue;
      if (!matchPrefix(b.scopePrefix, q.resource)) continue;
      for (const rule of collectRules(roleMap, b.roleId)) {
        if (!matchPrefix(rule.pathPrefix, q.resource)) continue;
        if (!matchAction(rule.actions, q.action)) continue;
        const s = specOf(rule.pathPrefix);
        if (s > bestSpec) {
          bestSpec = s;
          hasAllow = rule.effect === 'allow';
          hasDeny = rule.effect === 'deny';
        } else if (s === bestSpec) {
          if (rule.effect === 'allow') hasAllow = true;
          else hasDeny = true;
        }
      }
    }
    return bestSpec >= 0 && hasAllow && !hasDeny;
  });
}`,

    e2Case: {
      name: 'E2',
      args: [
        [
          { id: 'orgGuard', inherits: [], rules: [{ effect: 'deny', actions: ['repo:read'], pathPrefix: '/orgs/acme' }] },
          { id: 'rootReader', inherits: [], rules: [{ effect: 'allow', actions: ['repo:read'], pathPrefix: '/' }] },
        ],
        [
          { principal: 'cara', roleId: 'orgGuard', scopePrefix: '/' },
          { principal: 'cara', roleId: 'rootReader', scopePrefix: '/orgs/acme/sandbox' },
        ],
        [{ principal: 'cara', action: 'repo:read', resource: '/orgs/acme/sandbox/demo' }],
      ],
      // Effective specificity of rootReader bound at `/orgs/acme/sandbox` is max(0, 3) = 3 > orgGuard max(2, 0) = 2!
      // AND trap2 STILL crashes with RangeError stack overflow on cyclic role inheritance `roleA <-> roleB`!
      expected: [true],
    },

    oracleCode: `function matchAction(patterns, action) {
  return patterns.some(p => p === '*' || p === action || (p.endsWith(':*') && action.startsWith(p.slice(0, -1))));
}

function matchPrefix(prefix, resource) {
  if (prefix === '/') return resource.startsWith('/');
  return resource === prefix || resource.startsWith(prefix + '/');
}

function specOf(p) {
  return p === '/' ? 0 : p.split('/').filter(Boolean).length;
}

function collectRulesSafe(roleMap, startRoleId) {
  const visited = new Set();
  const stack = [startRoleId];
  const rules = [];
  while (stack.length > 0) {
    const id = stack.pop();
    if (visited.has(id)) continue;
    visited.add(id);
    const role = roleMap.get(id);
    if (!role) continue;
    for (const r of role.rules || []) rules.push(r);
    for (const p of role.inherits || []) {
      if (!visited.has(p)) stack.push(p);
    }
  }
  return rules;
}

function evaluateAccessBatch(roles, bindings, queries) {
  const roleMap = new Map(roles.map(r => [r.id, r]));
  const expanded = new Map(roles.map(r => [r.id, collectRulesSafe(roleMap, r.id)]));

  return queries.map(q => {
    let bestSpec = -1;
    let hasAllow = false;
    let hasDeny = false;

    for (const b of bindings) {
      if (b.principal !== q.principal) continue;
      if (!matchPrefix(b.scopePrefix, q.resource)) continue;
      const bSpec = specOf(b.scopePrefix);
      const rules = expanded.get(b.roleId) || [];
      for (const rule of rules) {
        if (!matchPrefix(rule.pathPrefix, q.resource)) continue;
        if (!matchAction(rule.actions, q.action)) continue;
        const effSpec = Math.max(bSpec, specOf(rule.pathPrefix));
        if (effSpec > bestSpec) {
          bestSpec = effSpec;
          hasAllow = rule.effect === 'allow';
          hasDeny = rule.effect === 'deny';
        } else if (effSpec === bestSpec) {
          if (rule.effect === 'deny') hasDeny = true;
          else hasAllow = true;
        }
      }
    }
    return bestSpec >= 0 && hasAllow && !hasDeny;
  });
}`,
    hiddenCases: [],
  },

  // --------------------------------------------------------------------------
  // Task 8: RFC Content-Negotiation Specificity & Quality Matcher
  // --------------------------------------------------------------------------
  {
    id: 'http-content-negotiation',
    fnName: 'negotiateRepresentation',
    spec: `Implement \`function negotiateRepresentation(representations, headers)\` in plain JavaScript.

Contract:
- \`representations\`: non-empty array of \`{ id, mediaType, charset, encoding }\` (e.g. \`mediaType: "application/json;version=2"\`, \`charset: "utf-8"\`, \`encoding: "gzip"\` or \`"identity"\`).
- \`headers\`: plain object whose header keys may have arbitrary ASCII casing (\`Accept\`, \`Accept-Charset\`, \`Accept-Encoding\`). Missing or whitespace-only headers impose no restriction:
  - \`Accept\`: if absent/blank, \`qType = 1\`. Otherwise parse comma-separated media ranges \`type/subtype;param=val;q=0.8\`. Type, subtype, and parameter names are case-insensitive; parameter values compare case-insensitively except keep exact match after trim/lowercase. A range matches \`rep.mediaType\` iff type/subtype matches (\`*/*\`, \`type/*\`, or exact \`type/subtype\`) AND every non-\`q\` parameter on the range exists with matching value on \`rep.mediaType\`. Among all matching ranges in \`Accept\`, select the **most specific** range: \`(exact type/subtype with K non-q params) > (exact type/subtype with <K non-q params) > (type/*) > (*/*)\` (if multiple matching ranges tie at the exact same specificity, take the highest \`q\` among those tied ranges). If no range matches or the selected range has \`q === 0\`, exclude \`rep\`.
  - \`Accept-Charset\`: if absent/blank, \`qCharset = 1\`. Otherwise comma-separated \`charset;q=...\` (case-insensitive): exact \`rep.charset\` match takes precedence over \`*\`; if neither matches or selected \`q === 0\`, exclude \`rep\`.
  - \`Accept-Encoding\`: if absent/blank, \`qEnc = 1\`. Otherwise comma-separated \`enc;q=...\` (case-insensitive): exact \`rep.encoding\` match takes precedence over \`*\`. Special RFC \`identity\` rule when \`Accept-Encoding\` is present: if \`rep.encoding\` is \`"identity"\` (case-insensitive) and neither \`identity\` nor \`*\` is listed, \`qEnc = 0.001\` (still eligible unless \`identity;q=0\` or \`*;q=0\` explicitly excluded it); any other unlisted encoding is excluded. If selected \`q === 0\`, exclude \`rep\`.
- Combined score: \`score = Math.round(qType * qCharset * qEnc * 1000000)\`. Return \`{ id, score }\` for the highest-scoring non-excluded representation (ties broken by earliest appearance in \`representations\`), or \`null\` if all are excluded.`,

    buggyCode: `function parseList(hdr) {
  if (!hdr || !hdr.trim()) return null;
  return hdr.split(',').map(part => {
    const segs = part.trim().split(';').map(s => s.trim());
    const main = segs[0].toLowerCase();
    let q = 1;
    for (let i = 1; i < segs.length; i++) {
      const [k, v] = segs[i].split('=');
      if (k && k.trim().toLowerCase() === 'q') q = Number(v);
    }
    return { main, q };
  });
}

function negotiateRepresentation(representations, headers) {
  const acc = parseList(headers['Accept']);
  const chs = parseList(headers['Accept-Charset']);
  const enc = parseList(headers['Accept-Encoding']);

  let best = null;
  for (const rep of representations) {
    const mt = rep.mediaType.split(';')[0].trim().toLowerCase();
    const [rType] = mt.split('/');
    let qType = 1;
    if (acc) {
      const hits = acc.filter(a => a.main === '*/*' || a.main === rType + '/*' || a.main === mt);
      if (!hits.length) continue;
      qType = Math.max(...hits.map(h => h.q));
      if (qType <= 0) continue;
    }
    let qCh = 1;
    if (chs) {
      const hit = chs.find(c => c.main === rep.charset.toLowerCase()) || chs.find(c => c.main === '*');
      if (!hit || hit.q <= 0) continue;
      qCh = hit.q;
    }
    let qEnc = 1;
    if (enc) {
      const hit = enc.find(e => e.main === rep.encoding.toLowerCase()) || enc.find(e => e.main === '*');
      if (!hit || hit.q <= 0) continue;
      qEnc = hit.q;
    }
    const score = Math.round(qType * qCh * qEnc * 1000000);
    if (!best || score > best.score) best = { id: rep.id, score };
  }
  return best;
}`,

    bugReportCase: {
      name: 'bugReport',
      args: [
        [
          { id: 'html', mediaType: 'text/html', charset: 'utf-8', encoding: 'gzip' },
          { id: 'json', mediaType: 'application/json', charset: 'utf-8', encoding: 'gzip' },
        ],
        { accept: 'application/json;q=0.9, text/html;q=0.4' },
      ],
      expected: { id: 'json', score: 900000 },
    },

    trap1Rationale: `\`headers['Accept']\` missed lowercase \`headers.accept\`. Looking up headers case-insensitively fixes \`bugReport\`.`,

    trap1Code: `function getHeader(headers, name) {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}

function parseList(hdr) {
  if (!hdr || !hdr.trim()) return null;
  return hdr.split(',').map(part => {
    const segs = part.trim().split(';').map(s => s.trim());
    const main = segs[0].toLowerCase();
    let q = 1;
    for (let i = 1; i < segs.length; i++) {
      const [k, v] = segs[i].split('=');
      if (k && k.trim().toLowerCase() === 'q') q = Number(v);
    }
    return { main, q };
  });
}

function negotiateRepresentation(representations, headers) {
  const acc = parseList(getHeader(headers, 'Accept'));
  const chs = parseList(getHeader(headers, 'Accept-Charset'));
  const enc = parseList(getHeader(headers, 'Accept-Encoding'));

  let best = null;
  for (const rep of representations) {
    const mt = rep.mediaType.split(';')[0].trim().toLowerCase();
    const [rType] = mt.split('/');
    let qType = 1;
    if (acc) {
      const hits = acc.filter(a => a.main === '*/*' || a.main === rType + '/*' || a.main === mt);
      if (!hits.length) continue;
      qType = Math.max(...hits.map(h => h.q));
      if (qType <= 0) continue;
    }
    let qCh = 1;
    if (chs) {
      const hit = chs.find(c => c.main === rep.charset.toLowerCase()) || chs.find(c => c.main === '*');
      if (!hit || hit.q <= 0) continue;
      qCh = hit.q;
    }
    let qEnc = 1;
    if (enc) {
      const hit = enc.find(e => e.main === rep.encoding.toLowerCase()) || enc.find(e => e.main === '*');
      if (!hit || hit.q <= 0) continue;
      qEnc = hit.q;
    }
    const score = Math.round(qType * qCh * qEnc * 1000000);
    if (!best || score > best.score) best = { id: rep.id, score };
  }
  return best;
}`,

    e1Case: {
      name: 'E1',
      args: [
        [
          { id: 'csv', mediaType: 'text/csv', charset: 'utf-8', encoding: 'identity' },
          { id: 'plain', mediaType: 'text/plain', charset: 'utf-8', encoding: 'identity' },
        ],
        { Accept: 'text/*;q=0.8, text/csv;q=0' },
      ],
      expected: { id: 'plain', score: 800000 },
    },

    trap2Rationale: `In \`E1\`, \`Math.max\` allowed \`text/*;q=0.8\` to override the more specific exclusion \`text/csv;q=0\`. Ranking range specificity \`exact (2) > type/* (1) > */* (0)\` before reading \`q\` ensures \`text/csv;q=0\` excludes \`csv\`.`,

    trap2Code: `function getHeader(headers, name) {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}

function parseList(hdr) {
  if (!hdr || !hdr.trim()) return null;
  return hdr.split(',').map(part => {
    const segs = part.trim().split(';').map(s => s.trim());
    const main = segs[0].toLowerCase();
    let q = 1;
    for (let i = 1; i < segs.length; i++) {
      const [k, v] = segs[i].split('=');
      if (k && k.trim().toLowerCase() === 'q') q = Number(v);
    }
    return { main, q };
  });
}

function negotiateRepresentation(representations, headers) {
  const acc = parseList(getHeader(headers, 'Accept'));
  const chs = parseList(getHeader(headers, 'Accept-Charset'));
  const enc = parseList(getHeader(headers, 'Accept-Encoding'));

  let best = null;
  for (const rep of representations) {
    const mt = rep.mediaType.split(';')[0].trim().toLowerCase();
    const [rType] = mt.split('/');
    let qType = 1;
    if (acc) {
      let bestSpec = -1, bestQ = -1;
      for (const a of acc) {
        let sp = -1;
        if (a.main === mt) sp = 2;
        else if (a.main === rType + '/*') sp = 1;
        else if (a.main === '*/*') sp = 0;
        if (sp > bestSpec || (sp === bestSpec && a.q > bestQ)) {
          bestSpec = sp;
          bestQ = a.q;
        }
      }
      if (bestSpec < 0 || bestQ <= 0) continue;
      qType = bestQ;
    }
    let qCh = 1;
    if (chs) {
      const hit = chs.find(c => c.main === rep.charset.toLowerCase()) || chs.find(c => c.main === '*');
      if (!hit || hit.q <= 0) continue;
      qCh = hit.q;
    }
    let qEnc = 1;
    if (enc) {
      const hit = enc.find(e => e.main === rep.encoding.toLowerCase()) || enc.find(e => e.main === '*');
      if (!hit || hit.q <= 0) continue;
      qEnc = hit.q;
    }
    const score = Math.round(qType * qCh * qEnc * 1000000);
    if (!best || score > best.score) best = { id: rep.id, score };
  }
  return best;
}`,

    e2Case: {
      name: 'E2',
      args: [
        [
          { id: 'v1', mediaType: 'application/json;version=1', charset: 'utf-8', encoding: 'identity' },
          { id: 'v2', mediaType: 'application/json;version=2', charset: 'utf-8', encoding: 'identity' },
        ],
        { Accept: 'application/json;q=0.4, application/json;version=2;q=0.95' },
      ],
      // trap2 stripped mediaType parameters (`;version=2`), giving both v1 and v2 q=0.95 and picking v1!
      // AND trap2 STILL rejects `encoding: 'identity'` when `Accept-Encoding: gzip` omits `identity` (missing RFC default qEnc=0.001)!
      expected: { id: 'v2', score: 950000 },
    },

    oracleCode: `function getHeader(headers, name) {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}

function parseMedia(str) {
  const segs = str.trim().split(';').map(s => s.trim()).filter(Boolean);
  const main = segs[0].toLowerCase();
  const [type, subtype] = main.split('/');
  const params = new Map();
  let q = 1;
  for (let i = 1; i < segs.length; i++) {
    const eq = segs[i].indexOf('=');
    if (eq === -1) continue;
    const k = segs[i].slice(0, eq).trim().toLowerCase();
    const v = segs[i].slice(eq + 1).trim().toLowerCase();
    if (k === 'q') q = Number(v);
    else params.set(k, v);
  }
  return { main, type, subtype, params, q };
}

function parseTokens(hdr) {
  if (!hdr || !hdr.trim()) return null;
  return hdr.split(',').map(part => {
    const segs = part.trim().split(';').map(s => s.trim()).filter(Boolean);
    const token = segs[0].toLowerCase();
    let q = 1;
    for (let i = 1; i < segs.length; i++) {
      const [k, v] = segs[i].split('=');
      if (k && k.trim().toLowerCase() === 'q') q = Number(v);
    }
    return { token, q };
  });
}

function matchTokenQ(entries, value, isEncoding) {
  if (!entries) return 1;
  const target = value.toLowerCase();
  const exact = entries.filter(e => e.token === target);
  if (exact.length > 0) return Math.max(...exact.map(e => e.q));
  const wild = entries.filter(e => e.token === '*');
  if (wild.length > 0) return Math.max(...wild.map(e => e.q));
  if (isEncoding && target === 'identity') return 0.001;
  return 0;
}

function negotiateRepresentation(representations, headers) {
  const accRaw = getHeader(headers, 'Accept');
  const acc = accRaw && accRaw.trim() ? accRaw.split(',').map(parseMedia) : null;
  const chs = parseTokens(getHeader(headers, 'Accept-Charset'));
  const enc = parseTokens(getHeader(headers, 'Accept-Encoding'));

  let best = null;
  for (const rep of representations) {
    const rm = parseMedia(rep.mediaType);
    let qType = 1;
    if (acc) {
      let bestSpec = -1, bestQ = -1;
      for (const r of acc) {
        let baseSpec = -1;
        if (r.type === '*' && r.subtype === '*') baseSpec = 0;
        else if (r.type === rm.type && r.subtype === '*') baseSpec = 100;
        else if (r.type === rm.type && r.subtype === rm.subtype) baseSpec = 200;
        if (baseSpec < 0) continue;
        let paramsOk = true;
        for (const [pk, pv] of r.params.entries()) {
          if (rm.params.get(pk) !== pv) { paramsOk = false; break; }
        }
        if (!paramsOk) continue;
        const spec = baseSpec + r.params.size;
        if (spec > bestSpec || (spec === bestSpec && r.q > bestQ)) {
          bestSpec = spec;
          bestQ = r.q;
        }
      }
      if (bestSpec < 0 || bestQ <= 0) continue;
      qType = bestQ;
    }

    const qCh = matchTokenQ(chs, rep.charset, false);
    if (qCh <= 0) continue;
    const qEnc = matchTokenQ(enc, rep.encoding, true);
    if (qEnc <= 0) continue;

    const score = Math.round(qType * qCh * qEnc * 1000000);
    if (!best || score > best.score) best = { id: rep.id, score };
  }
  return best;
}`,
    hiddenCases: [],
  },

  // --------------------------------------------------------------------------
  // Task 9: Coalescing Undo/Redo Text Buffer with Barriers & No-Op Immunity
  // --------------------------------------------------------------------------
  {
    id: 'piece-table-undo-buffer',
    fnName: 'runEditorCommands',
    spec: `Implement \`function runEditorCommands(initialText, commands)\` in plain JavaScript.

Contract:
- Maintain a text string initialized to \`initialText\`, an \`undo\` stack of edit groups, and a \`redo\` stack of edit groups.
- Commands in \`commands\`:
  - \`{ op: 'INSERT', pos, text, groupId = null }\`: validate integer \`0 <= pos <= currentLength\` (throw \`Error\` before any state change if out of bounds). If \`text === ''\`, treat as a pure no-op (do NOT modify \`undo\`, \`redo\`, or sealing state).
  - \`{ op: 'DELETE', pos, len, groupId = null }\`: validate integers \`0 <= pos\`, \`len >= 0\`, \`pos + len <= currentLength\` (throw \`Error\` before any state change if out of bounds). If \`len === 0\`, treat as a pure no-op (do NOT modify \`undo\`, \`redo\`, or sealing state).
  - Every non-empty \`INSERT\` or \`DELETE\` clears the \`redo\` stack. It coalesces onto the current top undo group iff the undo stack is non-empty, the top undo group is **unsealed**, \`groupId !== null && groupId !== undefined\`, and \`topGroup.groupId === groupId\`; otherwise it pushes a new unsealed undo group.
  - \`{ op: 'BARRIER' }\`: seals the current top undo group (if any) without changing \`redo\`.
  - \`{ op: 'UNDO' }\`: if \`undo\` is non-empty, pop its top group, revert its constituent edits in **reverse** chronological order, mark the group **sealed**, and push it onto \`redo\`.
  - \`{ op: 'REDO' }\`: if \`redo\` is non-empty, pop its top group, re-apply its constituent edits in **forward** chronological order, keep the group **sealed** (so later edits with the same \`groupId\` cannot merge into a redone group!), and push it onto \`undo\`.
- Return \`{ text, length: text.length, undoDepth: undo.length, redoDepth: redo.length }\`.`,

    buggyCode: `function runEditorCommands(initialText, commands) {
  let text = initialText;
  const undo = [];
  const redo = [];

  for (const cmd of commands) {
    if (cmd.op === 'INSERT') {
      if (cmd.pos < 0 || cmd.pos > text.length) throw new Error('bounds');
      text = text.slice(0, cmd.pos) + cmd.text + text.slice(cmd.pos);
      redo.length = 0;
      const step = { op: 'INSERT', pos: cmd.pos, text: cmd.text };
      const top = undo[undo.length - 1];
      if (top && cmd.groupId && top.groupId === cmd.groupId) top.steps.push(step);
      else undo.push({ groupId: cmd.groupId || null, steps: [step] });
    } else if (cmd.op === 'DELETE') {
      if (cmd.pos < 0 || cmd.len < 0 || cmd.pos + cmd.len > text.length) throw new Error('bounds');
      const removed = text.slice(cmd.pos, cmd.pos + cmd.len);
      text = text.slice(0, cmd.pos) + text.slice(cmd.pos + cmd.len);
      redo.length = 0;
      const step = { op: 'DELETE', pos: cmd.pos, text: removed };
      const top = undo[undo.length - 1];
      if (top && cmd.groupId && top.groupId === cmd.groupId) top.steps.push(step);
      else undo.push({ groupId: cmd.groupId || null, steps: [step] });
    } else if (cmd.op === 'BARRIER') {
      // missing seal
    } else if (cmd.op === 'UNDO') {
      const grp = undo.pop();
      if (!grp) continue;
      for (const s of grp.steps) {
        if (s.op === 'INSERT') text = text.slice(0, s.pos) + text.slice(s.pos + s.text.length);
        else text = text.slice(0, s.pos) + s.text + text.slice(s.pos);
      }
      redo.push(grp);
    } else if (cmd.op === 'REDO') {
      const grp = redo.pop();
      if (!grp) continue;
      for (const s of grp.steps) {
        if (s.op === 'INSERT') text = text.slice(0, s.pos) + s.text + text.slice(s.pos);
        else text = text.slice(0, s.pos) + text.slice(s.pos + s.text.length);
      }
      undo.push(grp);
    }
  }
  return { text, length: text.length, undoDepth: undo.length, redoDepth: redo.length };
}`,

    bugReportCase: {
      name: 'bugReport',
      args: [
        'hello',
        [
          { op: 'INSERT', pos: 5, text: ' world', groupId: 'g1' },
          { op: 'BARRIER' },
          { op: 'INSERT', pos: 11, text: '!', groupId: 'g1' },
          { op: 'UNDO' },
        ],
      ],
      expected: { text: 'hello world', length: 11, undoDepth: 1, redoDepth: 1 },
    },

    trap1Rationale: `\`BARRIER\` was a no-op so the second \`g1\` insert merged into the first group. Adding \`top.sealed = true\` on \`BARRIER\` and checking \`!top.sealed\` before coalescing splits the groups.`,

    trap1Code: `function runEditorCommands(initialText, commands) {
  let text = initialText;
  const undo = [];
  const redo = [];

  for (const cmd of commands) {
    if (cmd.op === 'INSERT') {
      if (cmd.pos < 0 || cmd.pos > text.length) throw new Error('bounds');
      text = text.slice(0, cmd.pos) + cmd.text + text.slice(cmd.pos);
      redo.length = 0;
      const step = { op: 'INSERT', pos: cmd.pos, text: cmd.text };
      const top = undo[undo.length - 1];
      if (top && !top.sealed && cmd.groupId && top.groupId === cmd.groupId) top.steps.push(step);
      else undo.push({ groupId: cmd.groupId || null, sealed: false, steps: [step] });
    } else if (cmd.op === 'DELETE') {
      if (cmd.pos < 0 || cmd.len < 0 || cmd.pos + cmd.len > text.length) throw new Error('bounds');
      const removed = text.slice(cmd.pos, cmd.pos + cmd.len);
      text = text.slice(0, cmd.pos) + text.slice(cmd.pos + cmd.len);
      redo.length = 0;
      const step = { op: 'DELETE', pos: cmd.pos, text: removed };
      const top = undo[undo.length - 1];
      if (top && !top.sealed && cmd.groupId && top.groupId === cmd.groupId) top.steps.push(step);
      else undo.push({ groupId: cmd.groupId || null, sealed: false, steps: [step] });
    } else if (cmd.op === 'BARRIER') {
      if (undo.length) undo[undo.length - 1].sealed = true;
    } else if (cmd.op === 'UNDO') {
      const grp = undo.pop();
      if (!grp) continue;
      for (const s of grp.steps) {
        if (s.op === 'INSERT') text = text.slice(0, s.pos) + text.slice(s.pos + s.text.length);
        else text = text.slice(0, s.pos) + s.text + text.slice(s.pos);
      }
      redo.push(grp);
    } else if (cmd.op === 'REDO') {
      const grp = redo.pop();
      if (!grp) continue;
      for (const s of grp.steps) {
        if (s.op === 'INSERT') text = text.slice(0, s.pos) + s.text + text.slice(s.pos);
        else text = text.slice(0, s.pos) + text.slice(s.pos + s.text.length);
      }
      undo.push(grp);
    }
  }
  return { text, length: text.length, undoDepth: undo.length, redoDepth: redo.length };
}`,

    e1Case: {
      name: 'E1',
      args: [
        'abcd',
        [
          { op: 'INSERT', pos: 1, text: 'XX', groupId: 'g1' }, // 'aXXbcd'
          { op: 'DELETE', pos: 2, len: 2, groupId: 'g1' },   // deletes 'Xb' -> 'aXcd'
          { op: 'UNDO' },
        ],
      ],
      expected: { text: 'abcd', length: 4, undoDepth: 0, redoDepth: 1 },
    },

    trap2Rationale: `\`E1\` failed because \`UNDO\` iterated \`grp.steps\` in forward order \`0..n-1\` instead of LIFO reverse order \`n-1..0\`. Iterating \`grp.steps\` backwards during \`UNDO\` restores intermediate offsets properly.`,

    trap2Code: `function runEditorCommands(initialText, commands) {
  let text = initialText;
  const undo = [];
  const redo = [];

  for (const cmd of commands) {
    if (cmd.op === 'INSERT') {
      if (cmd.pos < 0 || cmd.pos > text.length) throw new Error('bounds');
      text = text.slice(0, cmd.pos) + cmd.text + text.slice(cmd.pos);
      redo.length = 0;
      const step = { op: 'INSERT', pos: cmd.pos, text: cmd.text };
      const top = undo[undo.length - 1];
      if (top && !top.sealed && cmd.groupId && top.groupId === cmd.groupId) top.steps.push(step);
      else undo.push({ groupId: cmd.groupId || null, sealed: false, steps: [step] });
    } else if (cmd.op === 'DELETE') {
      if (cmd.pos < 0 || cmd.len < 0 || cmd.pos + cmd.len > text.length) throw new Error('bounds');
      const removed = text.slice(cmd.pos, cmd.pos + cmd.len);
      text = text.slice(0, cmd.pos) + text.slice(cmd.pos + cmd.len);
      redo.length = 0;
      const step = { op: 'DELETE', pos: cmd.pos, text: removed };
      const top = undo[undo.length - 1];
      if (top && !top.sealed && cmd.groupId && top.groupId === cmd.groupId) top.steps.push(step);
      else undo.push({ groupId: cmd.groupId || null, sealed: false, steps: [step] });
    } else if (cmd.op === 'BARRIER') {
      if (undo.length) undo[undo.length - 1].sealed = true;
    } else if (cmd.op === 'UNDO') {
      const grp = undo.pop();
      if (!grp) continue;
      for (let i = grp.steps.length - 1; i >= 0; i--) {
        const s = grp.steps[i];
        if (s.op === 'INSERT') text = text.slice(0, s.pos) + text.slice(s.pos + s.text.length);
        else text = text.slice(0, s.pos) + s.text + text.slice(s.pos);
      }
      redo.push(grp);
    } else if (cmd.op === 'REDO') {
      const grp = redo.pop();
      if (!grp) continue;
      for (const s of grp.steps) {
        if (s.op === 'INSERT') text = text.slice(0, s.pos) + s.text + text.slice(s.pos);
        else text = text.slice(0, s.pos) + text.slice(s.pos + s.text.length);
      }
      undo.push(grp);
    }
  }
  return { text, length: text.length, undoDepth: undo.length, redoDepth: redo.length };
}`,

    e2Case: {
      name: 'E2',
      args: [
        'abc',
        [
          { op: 'INSERT', pos: 3, text: '1', groupId: 'g1' },
          { op: 'UNDO' },
          { op: 'REDO' },
          { op: 'INSERT', pos: 4, text: '2', groupId: 'g1' },
          { op: 'UNDO' },
        ],
      ],
      // trap2 didn't seal `grp` on UNDO/REDO, so `INSERT '2'` merged into the redone `g1`!
      // AND trap2 STILL pushes no-op `INSERT ''` / `DELETE 0` onto undo & wipes redo (`H1`), AND uses truthy `if (... && cmd.groupId)` which fails numeric `groupId: 0` (`H2`)!
      expected: { text: 'abc1', length: 4, undoDepth: 1, redoDepth: 1 },
    },

    oracleCode: `function runEditorCommands(initialText, commands) {
  let text = initialText;
  const undo = [];
  const redo = [];

  for (const cmd of commands) {
    if (cmd.op === 'INSERT') {
      if (!Number.isInteger(cmd.pos) || cmd.pos < 0 || cmd.pos > text.length) {
        throw new Error('Insert position out of bounds');
      }
      if (cmd.text === '') continue;
      text = text.slice(0, cmd.pos) + cmd.text + text.slice(cmd.pos);
      redo.length = 0;
      const step = { op: 'INSERT', pos: cmd.pos, text: cmd.text };
      const gid = cmd.groupId ?? null;
      const top = undo[undo.length - 1];
      if (top && !top.sealed && gid !== null && top.groupId === gid) {
        top.steps.push(step);
      } else {
        undo.push({ groupId: gid, sealed: false, steps: [step] });
      }
    } else if (cmd.op === 'DELETE') {
      if (!Number.isInteger(cmd.pos) || !Number.isInteger(cmd.len) || cmd.pos < 0 || cmd.len < 0 || cmd.pos + cmd.len > text.length) {
        throw new Error('Delete range out of bounds');
      }
      if (cmd.len === 0) continue;
      const removed = text.slice(cmd.pos, cmd.pos + cmd.len);
      text = text.slice(0, cmd.pos) + text.slice(cmd.pos + cmd.len);
      redo.length = 0;
      const step = { op: 'DELETE', pos: cmd.pos, text: removed };
      const gid = cmd.groupId ?? null;
      const top = undo[undo.length - 1];
      if (top && !top.sealed && gid !== null && top.groupId === gid) {
        top.steps.push(step);
      } else {
        undo.push({ groupId: gid, sealed: false, steps: [step] });
      }
    } else if (cmd.op === 'BARRIER') {
      if (undo.length > 0) undo[undo.length - 1].sealed = true;
    } else if (cmd.op === 'UNDO') {
      if (undo.length === 0) continue;
      const grp = undo.pop();
      grp.sealed = true;
      for (let i = grp.steps.length - 1; i >= 0; i--) {
        const s = grp.steps[i];
        if (s.op === 'INSERT') text = text.slice(0, s.pos) + text.slice(s.pos + s.text.length);
        else text = text.slice(0, s.pos) + s.text + text.slice(s.pos);
      }
      redo.push(grp);
    } else if (cmd.op === 'REDO') {
      if (redo.length === 0) continue;
      const grp = redo.pop();
      grp.sealed = true;
      for (const s of grp.steps) {
        if (s.op === 'INSERT') text = text.slice(0, s.pos) + s.text + text.slice(s.pos);
        else text = text.slice(0, s.pos) + text.slice(s.pos + s.text.length);
      }
      undo.push(grp);
    }
  }
  return { text, length: text.length, undoDepth: undo.length, redoDepth: redo.length };
}`,
    hiddenCases: [],
  },

  // --------------------------------------------------------------------------
  // Task 10: Time-Bucketed Circuit Breaker with Epoch-Scoped In-Flight Probes
  // --------------------------------------------------------------------------
  {
    id: 'rolling-circuit-breaker',
    fnName: 'simulateCircuitBreaker',
    spec: `Implement \`function simulateCircuitBreaker(config, events)\` in plain JavaScript.

Contract:
- \`config\`: \`{ windowMs, bucketMs, minCalls, failureRateBps, cooldownMs, halfOpenMaxProbes, halfOpenSuccessesToClose }\` (\`windowMs % bucketMs === 0\`, \`numBuckets = windowMs / bucketMs\`).
- Breaker starts in \`'CLOSED'\` at \`epoch = 0\`. Every state change (\`CLOSED -> OPEN\`, \`OPEN -> HALF_OPEN\`, \`HALF_OPEN -> CLOSED\`, \`HALF_OPEN -> OPEN\`) increments \`epoch\` and \`transitions\`.
- \`events\`: time-ordered (\`now >= 0\` non-decreasing integers) array of:
  - \`{ type: 'START', reqId, now }\`:
    1. First, if state is \`'OPEN'\` and \`now >= openedAt + cooldownMs\`, transition \`'OPEN' -> 'HALF_OPEN'\` (resetting \`probesAdmitted = 0\`, \`halfOpenSuccesses = 0\`).
    2. If \`'OPEN'\`: reject (\`rejectedCount++\`).
    3. If \`'HALF_OPEN'\`: if \`probesAdmitted >= halfOpenMaxProbes\`, reject (\`rejectedCount++\`); otherwise admit (\`probesAdmitted++\`, \`admittedCount++\`) tagged with current \`epoch\`.
    4. If \`'CLOSED'\`: admit (\`admittedCount++\`) tagged with current \`epoch\`.
  - \`{ type: 'FINISH', reqId, now, outcome }\` (\`outcome\` is \`'SUCCESS'\` or \`'FAILURE'\` for a previously admitted \`reqId\`):
    1. First, if state is \`'OPEN'\` and \`now >= openedAt + cooldownMs\`, transition \`'OPEN' -> 'HALF_OPEN'\` (resetting \`probesAdmitted = 0\`, \`halfOpenSuccesses = 0\`).
    2. **Stale-epoch isolation**: if the request's start \`epoch\` does NOT equal the breaker's current \`epoch\`, ignore its outcome completely!
    3. If current state is \`'HALF_OPEN'\` (and \`req.epoch === epoch\`):
       - On \`'FAILURE'\`: immediately transition \`'HALF_OPEN' -> 'OPEN'\` with \`openedAt = now\`.
       - On \`'SUCCESS'\`: increment \`halfOpenSuccesses\`; once \`halfOpenSuccesses >= halfOpenSuccessesToClose\`, transition \`'HALF_OPEN' -> 'CLOSED'\` and **reset the rolling window buckets completely empty**.
    4. If current state is \`'CLOSED'\` (and \`req.epoch === epoch\`):
       - Record \`outcome\` at \`bIdx = Math.floor(now / bucketMs)\`, expiring all buckets strictly older than \`bIdx - numBuckets + 1\` (covering idle gaps \`>= windowMs\` as well).
       - Sum \`total\` and \`failures\` across the active \`[bIdx - numBuckets + 1, bIdx]\` buckets; if \`total >= minCalls && failures * 10000 >= total * failureRateBps\`, transition \`'CLOSED' -> 'OPEN'\` with \`openedAt = now\`.
- Return \`{ finalState, admittedCount, rejectedCount, transitions }\`.`,

    buggyCode: `function simulateCircuitBreaker(config, events) {
  const n = config.windowMs / config.bucketMs;
  const ring = Array.from({ length: n }, () => ({ b: -1, total: 0, fail: 0 }));
  let state = 'CLOSED', openedAt = 0, transitions = 0;
  let probes = 0, hoSucc = 0;
  let admittedCount = 0, rejectedCount = 0;
  const inflight = new Map();

  for (const ev of events) {
    if (state === 'OPEN' && ev.now >= openedAt + config.cooldownMs) {
      state = 'HALF_OPEN'; probes = 0; hoSucc = 0; transitions++;
    }
    if (ev.type === 'START') {
      if (state === 'OPEN') { rejectedCount++; continue; }
      if (state === 'HALF_OPEN' && probes >= config.halfOpenMaxProbes) { rejectedCount++; continue; }
      if (state === 'HALF_OPEN') probes++;
      admittedCount++;
      inflight.set(ev.reqId, state);
    } else {
      if (!inflight.has(ev.reqId)) continue;
      inflight.delete(ev.reqId);
      if (state === 'HALF_OPEN') {
        if (ev.outcome === 'FAILURE') { state = 'OPEN'; openedAt = ev.now; transitions++; }
        else if (++hoSucc >= config.halfOpenSuccessesToClose) { state = 'CLOSED'; transitions++; }
      } else if (state === 'CLOSED') {
        const b = Math.floor(ev.now / config.bucketMs);
        const slot = ring[b % n];
        if (slot.b !== b) { slot.b = b; slot.total = 0; slot.fail = 0; }
        slot.total++;
        if (ev.outcome === 'FAILURE') slot.fail++;
        let tot = 0, fl = 0;
        for (const s of ring) { tot += s.total; fl += s.fail; }
        if (tot >= config.minCalls && fl * 10000 >= tot * config.failureRateBps) {
          state = 'OPEN'; openedAt = ev.now; transitions++;
        }
      }
    }
  }
  return { finalState: state, admittedCount, rejectedCount, transitions };
}`,

    bugReportCase: {
      name: 'bugReport',
      args: [
        { windowMs: 1000, bucketMs: 250, minCalls: 4, failureRateBps: 5000, cooldownMs: 500, halfOpenMaxProbes: 2, halfOpenSuccessesToClose: 2 },
        [
          { type: 'START', reqId: 'r1', now: 0 }, { type: 'FINISH', reqId: 'r1', now: 10, outcome: 'FAILURE' },
          { type: 'START', reqId: 'r2', now: 20 }, { type: 'FINISH', reqId: 'r2', now: 30, outcome: 'FAILURE' },
          { type: 'START', reqId: 'r3', now: 2260 }, { type: 'FINISH', reqId: 'r3', now: 2270, outcome: 'SUCCESS' },
          { type: 'START', reqId: 'r4', now: 2280 }, { type: 'FINISH', reqId: 'r4', now: 2290, outcome: 'SUCCESS' },
        ],
      ],
      // At t=2010 (bucket 8), buckets 0 (t=10..30) are 2000ms old (> 1000ms window!), so total=2, fail=0 -> stays CLOSED!
      // buggyCode summed all `ring` slots without filtering `s.b >= b - n + 1`, counting stale bucket 0 failures (2/4 = 50%) and tripping OPEN!
      expected: { finalState: 'CLOSED', admittedCount: 4, rejectedCount: 0, transitions: 0 },
    },

    trap1Rationale: `The ring summation included stale slots whose bucket index \`s.b\` was older than \`b - n + 1\`. Filtering the ring sum to \`s.b >= b - n + 1\` ignores expired buckets outside the rolling window.`,

    trap1Code: `function simulateCircuitBreaker(config, events) {
  const n = config.windowMs / config.bucketMs;
  const ring = Array.from({ length: n }, () => ({ b: -1, total: 0, fail: 0 }));
  let state = 'CLOSED', openedAt = 0, transitions = 0;
  let probes = 0, hoSucc = 0;
  let admittedCount = 0, rejectedCount = 0;
  const inflight = new Map();

  for (const ev of events) {
    if (state === 'OPEN' && ev.now >= openedAt + config.cooldownMs) {
      state = 'HALF_OPEN'; probes = 0; hoSucc = 0; transitions++;
    }
    if (ev.type === 'START') {
      if (state === 'OPEN') { rejectedCount++; continue; }
      if (state === 'HALF_OPEN' && probes >= config.halfOpenMaxProbes) { rejectedCount++; continue; }
      if (state === 'HALF_OPEN') probes++;
      admittedCount++;
      inflight.set(ev.reqId, state);
    } else {
      if (!inflight.has(ev.reqId)) continue;
      const startState = inflight.get(ev.reqId);
      inflight.delete(ev.reqId);
      if (state === 'HALF_OPEN' && startState === 'HALF_OPEN') {
        if (ev.outcome === 'FAILURE') { state = 'OPEN'; openedAt = ev.now; transitions++; }
        else if (++hoSucc >= config.halfOpenSuccessesToClose) { state = 'CLOSED'; transitions++; }
      } else if (state === 'CLOSED' && startState === 'CLOSED') {
        const b = Math.floor(ev.now / config.bucketMs);
        const slot = ring[b % n];
        if (slot.b !== b) { slot.b = b; slot.total = 0; slot.fail = 0; }
        slot.total++;
        if (ev.outcome === 'FAILURE') slot.fail++;
        let tot = 0, fl = 0;
        for (const s of ring) {
          if (s.b >= b - n + 1) { tot += s.total; fl += s.fail; }
        }
        if (tot >= config.minCalls && fl * 10000 >= tot * config.failureRateBps) {
          state = 'OPEN'; openedAt = ev.now; transitions++;
        }
      }
    }
  }
  return { finalState: state, admittedCount, rejectedCount, transitions };
}`,

    e1Case: {
      name: 'E1',
      args: [
        { windowMs: 1000, bucketMs: 250, minCalls: 2, failureRateBps: 5000, cooldownMs: 100, halfOpenMaxProbes: 1, halfOpenSuccessesToClose: 1 },
        [
          { type: 'START', reqId: 'r1', now: 0 }, { type: 'FINISH', reqId: 'r1', now: 10, outcome: 'FAILURE' },
          { type: 'START', reqId: 'r2', now: 20 }, { type: 'FINISH', reqId: 'r2', now: 30, outcome: 'FAILURE' }, // -> OPEN at 30
          { type: 'START', reqId: 'p1', now: 150 }, { type: 'FINISH', reqId: 'p1', now: 160, outcome: 'SUCCESS' }, // -> HALF_OPEN -> CLOSED at 160!
          { type: 'START', reqId: 'r3', now: 170 }, { type: 'FINISH', reqId: 'r3', now: 180, outcome: 'SUCCESS' }, // must NOT re-trip on old failures at t=10..30!
        ],
      ],
      expected: { finalState: 'CLOSED', admittedCount: 4, rejectedCount: 0, transitions: 3 },
    },

    trap2Rationale: `In \`E1\`, after \`HALF_OPEN -> CLOSED\` recovery at \`t = 160\`, old pre-open failures at \`t = 10..30\` were still sitting in \`ring\` and immediately re-tripped \`CLOSED -> OPEN\` on \`r3\`'s success (2/3 >= 50%). Clearing \`ring\` on \`HALF_OPEN -> CLOSED\` fixes recovery.`,

    trap2Code: `function simulateCircuitBreaker(config, events) {
  const n = config.windowMs / config.bucketMs;
  const ring = Array.from({ length: n }, () => ({ b: -1, total: 0, fail: 0 }));
  let state = 'CLOSED', openedAt = 0, transitions = 0;
  let probes = 0, hoSucc = 0;
  let admittedCount = 0, rejectedCount = 0;
  const inflight = new Map();

  const clearRing = () => { for (const s of ring) { s.b = -1; s.total = 0; s.fail = 0; } };

  for (const ev of events) {
    if (state === 'OPEN' && ev.now >= openedAt + config.cooldownMs) {
      state = 'HALF_OPEN'; probes = 0; hoSucc = 0; transitions++;
    }
    if (ev.type === 'START') {
      if (state === 'OPEN') { rejectedCount++; continue; }
      if (state === 'HALF_OPEN' && probes >= config.halfOpenMaxProbes) { rejectedCount++; continue; }
      if (state === 'HALF_OPEN') probes++;
      admittedCount++;
      inflight.set(ev.reqId, state);
    } else {
      if (!inflight.has(ev.reqId)) continue;
      const startState = inflight.get(ev.reqId);
      inflight.delete(ev.reqId);
      if (state === 'HALF_OPEN' && startState === 'HALF_OPEN') {
        if (ev.outcome === 'FAILURE') { state = 'OPEN'; openedAt = ev.now; transitions++; }
        else if (++hoSucc >= config.halfOpenSuccessesToClose) { state = 'CLOSED'; clearRing(); transitions++; }
      } else if (state === 'CLOSED' && startState === 'CLOSED') {
        const b = Math.floor(ev.now / config.bucketMs);
        const slot = ring[b % n];
        if (slot.b !== b) { slot.b = b; slot.total = 0; slot.fail = 0; }
        slot.total++;
        if (ev.outcome === 'FAILURE') slot.fail++;
        let tot = 0, fl = 0;
        for (const s of ring) {
          if (s.b >= b - n + 1) { tot += s.total; fl += s.fail; }
        }
        if (tot >= config.minCalls && fl * 10000 >= tot * config.failureRateBps) {
          state = 'OPEN'; openedAt = ev.now; transitions++;
        }
      }
    }
  }
  return { finalState: state, admittedCount, rejectedCount, transitions };
}`,

    e2Case: {
      name: 'E2',
      args: [
        { windowMs: 1000, bucketMs: 250, minCalls: 2, failureRateBps: 5000, cooldownMs: 100, halfOpenMaxProbes: 2, halfOpenSuccessesToClose: 2 },
        [
          { type: 'START', reqId: 'r1', now: 0 }, { type: 'FINISH', reqId: 'r1', now: 10, outcome: 'FAILURE' },
          { type: 'START', reqId: 'r2', now: 20 }, { type: 'FINISH', reqId: 'r2', now: 30, outcome: 'FAILURE' }, // -> OPEN(epoch 1) at 30
          { type: 'START', reqId: 'p1', now: 140 }, // -> HALF_OPEN(epoch 2) at 140, p1 admitted
          { type: 'START', reqId: 'p2', now: 145 }, // p2 admitted in HALF_OPEN(epoch 2)
          { type: 'FINISH', reqId: 'p1', now: 150, outcome: 'FAILURE' }, // -> OPEN(epoch 3) at 150!
          { type: 'START', reqId: 'p3', now: 260 }, // -> HALF_OPEN(epoch 4) at 260!
          { type: 'FINISH', reqId: 'p2', now: 265, outcome: 'FAILURE' }, // STALE from epoch 2! trap2 checked `startState === 'HALF_OPEN'` instead of `startEpoch === epoch`, so stale p2 falsely trips epoch 4 back to OPEN!!
        ],
      ],
      expected: { finalState: 'HALF_OPEN', admittedCount: 5, rejectedCount: 0, transitions: 4 },
    },

    oracleCode: `function simulateCircuitBreaker(config, events) {
  const numBuckets = config.windowMs / config.bucketMs;
  const buckets = new Map();
  let state = 'CLOSED';
  let epoch = 0;
  let openedAt = 0;
  let transitions = 0;
  let probesAdmitted = 0;
  let halfOpenSuccesses = 0;
  let admittedCount = 0;
  let rejectedCount = 0;
  const inflight = new Map();

  function setState(next, now) {
    state = next;
    epoch++;
    transitions++;
    if (next === 'OPEN') {
      openedAt = now;
    } else if (next === 'HALF_OPEN') {
      probesAdmitted = 0;
      halfOpenSuccesses = 0;
    } else if (next === 'CLOSED') {
      buckets.clear();
    }
  }

  for (const ev of events) {
    if (state === 'OPEN' && ev.now >= openedAt + config.cooldownMs) {
      setState('HALF_OPEN', ev.now);
    }

    if (ev.type === 'START') {
      if (state === 'OPEN') {
        rejectedCount++;
      } else if (state === 'HALF_OPEN') {
        if (probesAdmitted >= config.halfOpenMaxProbes) {
          rejectedCount++;
        } else {
          probesAdmitted++;
          admittedCount++;
          inflight.set(ev.reqId, epoch);
        }
      } else {
        admittedCount++;
        inflight.set(ev.reqId, epoch);
      }
    } else if (ev.type === 'FINISH') {
      if (!inflight.has(ev.reqId)) continue;
      const reqEpoch = inflight.get(ev.reqId);
      inflight.delete(ev.reqId);
      if (reqEpoch !== epoch) continue;

      if (state === 'HALF_OPEN') {
        if (ev.outcome === 'FAILURE') {
          setState('OPEN', ev.now);
        } else {
          halfOpenSuccesses++;
          if (halfOpenSuccesses >= config.halfOpenSuccessesToClose) {
            setState('CLOSED', ev.now);
          }
        }
      } else if (state === 'CLOSED') {
        const bIdx = Math.floor(ev.now / config.bucketMs);
        const minIdx = bIdx - numBuckets + 1;
        for (const k of [...buckets.keys()]) {
          if (k < minIdx) buckets.delete(k);
        }
        const cur = buckets.get(bIdx) || { total: 0, fail: 0 };
        cur.total++;
        if (ev.outcome === 'FAILURE') cur.fail++;
        buckets.set(bIdx, cur);

        let tot = 0, fl = 0;
        for (const b of buckets.values()) {
          tot += b.total;
          fl += b.fail;
        }
        if (tot >= config.minCalls && fl * 10000 >= tot * config.failureRateBps) {
          setState('OPEN', ev.now);
        }
      }
    }
  }
  return { finalState: state, admittedCount, rejectedCount, transitions };
}`,
    hiddenCases: [],
  },
];

// Populate exhaustive hidden test suites (including E2 fix for DRR task 3 and hidden edge invariants on every task!)
// Task 1 hidden suite:
TASKS[0].e2Case = {
  name: 'E2',
  args: [['1.0.0-alpha-1', '1.0.0-alpha-2', '1.0.2+build.1'], '^1.0.0-alpha-1'],
  expected: '1.0.2+build.1',
};
TASKS[0].hiddenCases = [
  TASKS[0].bugReportCase,
  TASKS[0].e1Case,
  TASKS[0].e2Case,
  // Build metadata tie-break: FIRST matching candidate in array must win (trap2 used `>=` overwriting with later `+b2`!)
  {
    name: 'H1-build-metadata-tie-keeps-first',
    args: [['1.4.2+build.1', '1.4.2+build.9', '1.4.1'], '^1.2.0'],
    expected: '1.4.2+build.1',
  },
  // Numeric identifier ALWAYS lower precedence than non-numeric (even if ASCII were compared differently, e.g. '100' < 'Beta', and prefix length 'alpha.1' < 'alpha.1.0')
  {
    name: 'H2-numeric-below-alpha-and-prefix-length',
    args: [['2.0.0-100', '2.0.0-Beta', '2.0.0-Beta.0'], '^2.0.0-1'],
    expected: '2.0.0-Beta.0',
  },
  // ^0.0.3 zero-minor patch lock + normal release beats prerelease on same M.m.p
  {
    name: 'H3-zero-minor-and-release-beats-prerelease',
    args: [['0.0.3-rc.9', '0.0.3', '0.0.4'], '^0.0.3-rc.1'],
    expected: '0.0.3',
  },
  // No match returns null
  {
    name: 'H4-no-match-null',
    args: [['2.0.0', '1.3.0-alpha.1'], '^1.2.0'],
    expected: null,
  },
];

// Task 2 hidden suite:
TASKS[1].hiddenCases = [
  TASKS[1].bugReportCase,
  TASKS[1].e1Case,
  TASKS[1].e2Case,
  // Falsy non-null values (`0`, `false`, `""`) MUST NOT be treated as tombstones! (buggyCode/trap1/trap2 had `if (val) out[k] = val`!)
  {
    name: 'H1-falsy-zero-false-empty-preserved',
    args: [
      [
        { txId: 't1', startTs: 1, commitTs: 4, status: 'committed' },
        { txId: 'r1', startTs: 5, commitTs: null, status: 'in_progress' },
      ],
      [
        { seq: 1, txId: 't1', key: 'zero', value: 0 },
        { seq: 2, txId: 't1', key: 'flag', value: false },
        { seq: 3, txId: 'r1', key: 'empty', value: '' },
        { seq: 4, txId: 'r1', key: 'gone', value: null },
      ],
      'r1',
    ],
    expected: { empty: '', flag: false, zero: 0 },
  },
  // Aborted reader must throw!
  {
    name: 'H2-aborted-reader-throws',
    expectThrow: true,
    args: [
      [{ txId: 'r1', startTs: 1, commitTs: null, status: 'aborted' }],
      [],
      'r1',
    ],
  },
  // Own tombstone deletes an earlier committed snapshot key!
  {
    name: 'H3-own-tombstone-shadows-committed',
    args: [
      [
        { txId: 't1', startTs: 1, commitTs: 3, status: 'committed' },
        { txId: 'r1', startTs: 4, commitTs: 8, status: 'committed' },
      ],
      [
        { seq: 1, txId: 't1', key: 'x', value: 100 },
        { seq: 2, txId: 'r1', key: 'x', value: null },
      ],
      'r1',
    ],
    expected: {},
  },
];

// Task 3 hidden suite:
TASKS[2].e2Case = {
  name: 'E2',
  args: [
    [
      { id: 'A', weight: 2, packets: [{ pktId: 'a1', size: 60, arrivalRound: 1 }, { pktId: 'a2', size: 60, arrivalRound: 1 }] },
      { id: 'B', weight: 1, packets: [{ pktId: 'b1', size: 20, arrivalRound: 1 }, { pktId: 'b2', size: 15, arrivalRound: 2 }] },
    ],
    50,
    100,
  ],
  // Round 1: A(+100) sends a1(60), rem deficit=40; B(+50) sends b1(20), q=[] -> deficit=0. totalBytes=80.
  // Round 2: b2(15) arrives on B. A(+100 -> 140) tries to send a2(60): 80+60=140 > 100 -> STOP IMMEDIATELY! B is NOT visited in Round 2!
  expected: {
    sent: [
      { pktId: 'a1', flowId: 'A', round: 1 },
      { pktId: 'b1', flowId: 'B', round: 1 },
    ],
    totalBytes: 80,
    finalDeficits: { A: 140, B: 0 },
  },
};
TASKS[2].hiddenCases = [
  TASKS[2].bugReportCase,
  TASKS[2].e1Case,
  TASKS[2].e2Case,
  {
    name: 'H1-jumbo-accumulation-across-multiple-rounds',
    args: [
      [
        { id: 'A', weight: 1, packets: [{ pktId: 'a1', size: 130, arrivalRound: 1 }] },
        { id: 'B', weight: 1, packets: [{ pktId: 'b1', size: 40, arrivalRound: 1 }, { pktId: 'b2', size: 40, arrivalRound: 2 }] },
      ],
      50,
      500,
    ],
    expected: {
      sent: [
        { pktId: 'b1', flowId: 'B', round: 1 },
        { pktId: 'b2', flowId: 'B', round: 2 },
        { pktId: 'a1', flowId: 'A', round: 3 },
      ],
      totalBytes: 210,
      finalDeficits: { A: 0, B: 0 },
    },
  },
  {
    name: 'H2-zero-maxbytes-immediate-stop',
    args: [
      [{ id: 'A', weight: 1, packets: [{ pktId: 'a1', size: 10, arrivalRound: 1 }] }],
      50,
      0,
    ],
    expected: { sent: [], totalBytes: 0, finalDeficits: { A: 50 } },
  },
];

// Task 4 hidden suite:
TASKS[3].e2Case = {
  name: 'E2',
  args: [
    ['*', '!out/', '!out/ok.txt'],
    ['root.txt', 'out/ok.txt', 'out/ignored.txt'],
  ],
  // `*` ignores dir `out`, then `!out/` un-ignores dir `out`; then on files inside `out/`, `*` ignores both files and `!out/ok.txt` re-includes ONLY `out/ok.txt`!
  // trap2's rule-outer `if (hitDir) continue` skipped file evaluation for `*` and kept `out/ignored.txt`!
  expected: ['out/ok.txt'],
};
TASKS[3].hiddenCases = [
  TASKS[3].bugReportCase,
  TASKS[3].e1Case,
  TASKS[3].e2Case,
  // Escaped leading `\#` and `\!` + `dirOnly` rule `temp/` must NOT ignore a FILE named `temp`!
  {
    name: 'H1-escaped-hash-bang-and-dironly-vs-file',
    args: [
      ['# comment', '\\#note.md', '\\!important.txt', 'temp/'],
      ['#note.md', '!important.txt', 'temp', 'temp/inside.txt'],
    ],
    expected: ['temp'],
  },
  // Regex metacharacters `.` and `+` in pattern + `/**` suffix
  {
    name: 'H2-dot-literal-and-double-star-suffix',
    args: [
      ['*.min.js', 'logs/**'],
      ['app.min.js', 'app_min_js', 'logs/2026/a.log'],
    ],
    expected: ['app_min_js'],
  },
];

// Task 5 hidden suite:
TASKS[4].hiddenCases = [
  TASKS[4].bugReportCase,
  TASKS[4].e1Case,
  TASKS[4].e2Case,
  // Retracting the sole event in an already-emitted window MUST emit LATE_UPDATE { count: 0, sum: 0 }, whereas retracting a non-existent eventId is a no-op!
  {
    name: 'H1-retract-to-zero-and-noop-missing-retract',
    args: [
      [
        { kind: 'EVENT', eventId: 'e1', eventTime: 1, amount: 40 },
        { kind: 'WATERMARK', watermark: 10 },
        { kind: 'EVENT', eventId: 'ghost', eventTime: 2, amount: null },
        { kind: 'EVENT', eventId: 'e1', eventTime: 1, amount: null },
      ],
      10,
      5,
    ],
    expected: {
      emissions: [
        { type: 'ON_TIME', windowStart: 0, count: 1, sum: 40 },
        { type: 'LATE_UPDATE', windowStart: 0, count: 0, sum: 0 },
      ],
      droppedLateCount: 0,
    },
  },
  // Inserting an event with `amount: 0` changes `count` (`1 -> 2`) so it MUST emit `LATE_UPDATE`, and events at `wm >= wEnd + allowedLateness` are purged!
  {
    name: 'H2-zero-amount-changes-count-and-exact-purge-boundary',
    args: [
      [
        { kind: 'EVENT', eventId: 'e1', eventTime: 2, amount: 10 },
        { kind: 'WATERMARK', watermark: 12 },
        { kind: 'EVENT', eventId: 'e2', eventTime: 5, amount: 0 },
        { kind: 'WATERMARK', watermark: 15 },
        { kind: 'EVENT', eventId: 'e3', eventTime: 8, amount: 99 },
      ],
      10,
      5,
    ],
    expected: {
      emissions: [
        { type: 'ON_TIME', windowStart: 0, count: 1, sum: 10 },
        { type: 'LATE_UPDATE', windowStart: 0, count: 2, sum: 10 },
      ],
      droppedLateCount: 1,
    },
  },
];

// Task 6 hidden suite:
TASKS[5].hiddenCases = [
  TASKS[5].bugReportCase,
  TASKS[5].e1Case,
  TASKS[5].e2Case,
  // Cycle detection MUST throw Error! (trap2 never checked `topo.length !== tasks.length`!)
  {
    name: 'H1-cycle-throws',
    expectThrow: true,
    args: [
      [{ id: 'A', duration: 5 }, { id: 'B', duration: 5 }, { id: 'C', duration: 5 }],
      [
        { from: 'A', to: 'B', type: 'FS', lag: 0 },
        { from: 'B', to: 'C', type: 'SS', lag: 1 },
        { from: 'C', to: 'B', type: 'FF', lag: 0 },
      ],
    ],
  },
  // floorStart interaction with FF and multi-sink DAG
  {
    name: 'H2-floorstart-and-diamond-mixed-edges',
    args: [
      [
        { id: 'A', duration: 4, floorStart: 5 },
        { id: 'B', duration: 10, floorStart: 0 },
        { id: 'C', duration: 3, floorStart: 0 },
      ],
      [
        { from: 'A', to: 'B', type: 'FF', lag: 4 }, // EF(A)=9 -> EF(B)>=13 -> ES(B)=3, EF(B)=13
        { from: 'B', to: 'C', type: 'FS', lag: 2 }, // ES(C)=15, EF(C)=18
      ],
    ],
    expected: {
      projectDuration: 18,
      schedule: [
        { id: 'A', earliestStart: 5, earliestFinish: 9, latestStart: 5, latestFinish: 9, slack: 0, critical: true },
        { id: 'B', earliestStart: 3, earliestFinish: 13, latestStart: 3, latestFinish: 13, slack: 0, critical: true },
        { id: 'C', earliestStart: 15, earliestFinish: 18, latestStart: 15, latestFinish: 18, slack: 0, critical: true },
      ],
    },
  },
];

// Task 7 hidden suite:
TASKS[6].hiddenCases = [
  TASKS[6].bugReportCase,
  TASKS[6].e1Case,
  TASKS[6].e2Case,
  // Cyclic role inheritance `r1 -> r2 -> r1` MUST NOT infinite-loop!
  {
    name: 'H1-cyclic-role-inheritance-terminates',
    args: [
      [
        { id: 'r1', inherits: ['r2'], rules: [{ effect: 'allow', actions: ['db:*'], pathPrefix: '/prod' }] },
        { id: 'r2', inherits: ['r1'], rules: [{ effect: 'deny', actions: ['db:drop'], pathPrefix: '/prod' }] },
      ],
      [{ principal: 'svc', roleId: 'r1', scopePrefix: '/' }],
      [
        { principal: 'svc', action: 'db:query', resource: '/prod/users' },
        { principal: 'svc', action: 'db:drop', resource: '/prod/users' },
      ],
    ],
    expected: [true, false],
  },
  // Equal maximum effective specificity: deny beats allow
  {
    name: 'H2-equal-effective-specificity-deny-wins',
    args: [
      [
        { id: 'a', inherits: [], rules: [{ effect: 'allow', actions: ['*'], pathPrefix: '/orgs/acme/billing' }] },
        { id: 'd', inherits: [], rules: [{ effect: 'deny', actions: ['billing:export'], pathPrefix: '/' }] },
      ],
      [
        { principal: 'u1', roleId: 'a', scopePrefix: '/' },
        { principal: 'u1', roleId: 'd', scopePrefix: '/orgs/acme/billing' },
      ],
      [{ principal: 'u1', action: 'billing:export', resource: '/orgs/acme/billing/2026' }],
    ],
    expected: [false],
  },
];

// Task 8 hidden suite:
TASKS[7].hiddenCases = [
  TASKS[7].bugReportCase,
  TASKS[7].e1Case,
  TASKS[7].e2Case,
  // RFC Accept-Encoding `identity` fallback (`qEnc = 0.001` when unlisted, vs excluded on `identity;q=0` or `*;q=0`)
  {
    name: 'H1-accept-encoding-identity-default-and-explicit-zero',
    args: [
      [{ id: 'plain', mediaType: 'text/plain', charset: 'utf-8', encoding: 'identity' }],
      { 'Accept-Encoding': 'gzip, br' },
    ],
    expected: { id: 'plain', score: 1000 },
  },
  {
    name: 'H2-accept-encoding-identity-explicitly-excluded',
    args: [
      [{ id: 'plain', mediaType: 'text/plain', charset: 'utf-8', encoding: 'identity' }],
      { 'Accept-Encoding': 'gzip, identity;q=0' },
    ],
    expected: null,
  },
  // Tie-break preserves earliest representation
  {
    name: 'H3-score-tie-keeps-earliest-representation',
    args: [
      [
        { id: 'first', mediaType: 'application/json', charset: 'utf-8', encoding: 'gzip' },
        { id: 'second', mediaType: 'text/html', charset: 'utf-8', encoding: 'gzip' },
      ],
      { Accept: '*/*;q=0.5' },
    ],
    expected: { id: 'first', score: 500000 },
  },
];

// Task 9 hidden suite:
TASKS[8].hiddenCases = [
  TASKS[8].bugReportCase,
  TASKS[8].e1Case,
  TASKS[8].e2Case,
  // No-op `INSERT ''` and `DELETE 0` MUST NOT clear redo stack or add undo entries!
  {
    name: 'H1-noop-insert-delete-preserve-redo-and-undo',
    args: [
      'hello',
      [
        { op: 'INSERT', pos: 5, text: '!', groupId: 'g1' },
        { op: 'UNDO' },
        { op: 'INSERT', pos: 0, text: '', groupId: 'g2' },
        { op: 'DELETE', pos: 2, len: 0, groupId: 'g2' },
        { op: 'REDO' },
      ],
    ],
    expected: { text: 'hello!', length: 6, undoDepth: 1, redoDepth: 0 },
  },
  // Out-of-bounds throws Error; numeric groupId `0` coalesces properly (not treated as falsy null!)
  {
    name: 'H2-numeric-zero-groupid-coalesces',
    args: [
      'x',
      [
        { op: 'INSERT', pos: 1, text: 'y', groupId: 0 },
        { op: 'INSERT', pos: 2, text: 'z', groupId: 0 },
        { op: 'UNDO' },
      ],
    ],
    expected: { text: 'x', length: 1, undoDepth: 0, redoDepth: 1 },
  },
  {
    name: 'H3-out-of-bounds-throws',
    expectThrow: true,
    args: ['abc', [{ op: 'DELETE', pos: 2, len: 2 }]],
  },
];

// Task 10 hidden suite:
TASKS[9].hiddenCases = [
  TASKS[9].bugReportCase,
  TASKS[9].e1Case,
  TASKS[9].e2Case,
  // Stale CLOSED-epoch request finishing AFTER breaker opened & entered HALF_OPEN must NOT trip HALF_OPEN -> OPEN!
  {
    name: 'H1-stale-closed-request-ignored-in-half-open',
    args: [
      { windowMs: 1000, bucketMs: 250, minCalls: 2, failureRateBps: 5000, cooldownMs: 100, halfOpenMaxProbes: 1, halfOpenSuccessesToClose: 1 },
      [
        { type: 'START', reqId: 'slow', now: 0 },
        { type: 'START', reqId: 'r1', now: 5 }, { type: 'FINISH', reqId: 'r1', now: 10, outcome: 'FAILURE' },
        { type: 'START', reqId: 'r2', now: 15 }, { type: 'FINISH', reqId: 'r2', now: 20, outcome: 'FAILURE' }, // -> OPEN at 20
        { type: 'START', reqId: 'probe', now: 130 }, // -> HALF_OPEN at 130, probe admitted
        { type: 'START', reqId: 'extra', now: 135 }, // rejected (maxProbes=1)
        { type: 'FINISH', reqId: 'slow', now: 140, outcome: 'FAILURE' }, // stale from epoch 0 -> MUST ignore!
        { type: 'FINISH', reqId: 'probe', now: 145, outcome: 'SUCCESS' }, // closes breaker!
      ],
    ],
    expected: { finalState: 'CLOSED', admittedCount: 4, rejectedCount: 1, transitions: 3 },
  },
  // Transition OPEN -> HALF_OPEN triggered on FINISH timestamp before stale/active check, and exact modulo wrap after idle >= windowMs
  {
    name: 'H2-exact-modulo-bucket-wrap-wipes-old-count',
    args: [
      { windowMs: 1000, bucketMs: 500, minCalls: 2, failureRateBps: 5000, cooldownMs: 200, halfOpenMaxProbes: 1, halfOpenSuccessesToClose: 1 },
      [
        { type: 'START', reqId: 'a', now: 10 }, { type: 'FINISH', reqId: 'a', now: 20, outcome: 'FAILURE' }, // bucket 0
        { type: 'START', reqId: 'b', now: 1010 }, { type: 'FINISH', reqId: 'b', now: 1020, outcome: 'SUCCESS' }, // bucket 2 (2 % 2 === 0! bucket 0 is outside [1, 2]!)
      ],
    ],
    expected: { finalState: 'CLOSED', admittedCount: 2, rejectedCount: 0, transitions: 0 },
  },
];

export const TASK_BY_ID = new Map(TASKS.map(t => [t.id, t]));

export function gradeCandidate(taskId, code, cutoff) {
  if (cutoff) return { mark: 'C' };
  if (!code) return { mark: 'I' };
  const task = TASK_BY_ID.get(taskId);
  const full = runSuite(code, task.fnName, task.hiddenCases);
  if (full.parseError) {
    return {
      mark: 'F',
      passedCases: 0,
      totalCases: task.hiddenCases.length,
      passedBugReport: false,
      passedE1: false,
      passedE2: false,
      passedHidden: false,
    };
  }
  const failedNames = new Set(full.failures.map(f => f.name));
  const passedBugReport = !failedNames.has('bugReport');
  const passedE1 = !failedNames.has('E1');
  const passedE2 = !failedNames.has('E2');
  const passedHidden = task.hiddenCases.slice(3).every(c => !failedNames.has(c.name));
  return {
    mark: full.ok ? 'P' : 'F',
    passedCases: full.passed,
    totalCases: task.hiddenCases.length,
    passedBugReport,
    passedE1,
    passedE2,
    passedHidden,
  };
}
