// Coupled-constraint iterative repair tasks 1-5 for glover-tabu-repair-memory.

// ---------------------------------------------------------------------------
// Task 1: hierarchical-quota-transfer
// ---------------------------------------------------------------------------
const T1_SPEC = `Contract for \`function runQuotaTree(input)\` (\`input = { nodes, ops }\`):
- \`nodes\` defines an organizational quota tree: each entry \`{ id, parentId, cap }\` has a unique \`id\`, \`parentId: string | null\` (null for roots), and non-negative integer \`cap\`.
- Each node tracks its \`direct\` reserved units (initially 0) and its \`subtree\` total reserved units (the sum of \`direct\` across the node and all of its descendants). Every node \`u\` must satisfy \`subtree[u] <= cap[u]\` at all times.
- Operations in \`ops\`:
  1. \`{ op: 'RESERVE', nodeId, amount }\` (\`amount > 0\` integer):
     - Fails with \`'BAD_NODE'\` if \`nodeId\` does not exist, or \`'CAP_EXCEEDED'\` if adding \`amount\` at \`nodeId\` would cause \`nodeId\` or any ancestor of \`nodeId\` to exceed its \`cap\`.
     - Otherwise adds \`amount\` to \`direct[nodeId]\` and updates \`subtree\` totals; logs \`'OK'\`.
  2. \`{ op: 'RELEASE', nodeId, amount }\` (\`amount > 0\` integer):
     - Fails with \`'BAD_NODE'\` if \`nodeId\` does not exist, or \`'INSUFFICIENT_DIRECT'\` if \`direct[nodeId] < amount\`.
     - Otherwise subtracts \`amount\` from \`direct[nodeId]\` and updates \`subtree\` totals; logs \`'OK'\`.
  3. \`{ op: 'TRANSFER', fromId, toId, amount }\` (\`amount > 0\` integer):
     - Atomically moves \`amount\` direct reservation from \`fromId\` to \`toId\` (if \`fromId === toId\` and \`direct[fromId] >= amount\`, succeeds as a no-op \`'OK'\`).
     - Fails with \`'BAD_NODE'\` if either node is missing, \`'INSUFFICIENT_DIRECT'\` if \`direct[fromId] < amount\`, or \`'CAP_EXCEEDED'\` if the resulting post-transfer tree would violate \`subtree[u] <= cap[u]\` at ANY node \`u\` (note: ancestors shared by both \`fromId\` and \`toId\` experience zero net \`subtree\` change during an atomic transfer!).
  4. \`{ op: 'SET_CAP', nodeId, newCap }\` (\`newCap >= 0\` integer):
     - Fails with \`'BAD_NODE'\` if missing, or \`'BELOW_USAGE'\` if \`newCap < subtree[nodeId]\`; otherwise updates \`cap[nodeId] = newCap\` and logs \`'OK'\`.
- Return \`{ log, totals }\` where \`totals\` maps every \`node.id\` (in \`input.nodes\` order) to \`{ direct, subtree, cap }\`.`;

const T1_ORACLE = `function runQuotaTree(input) {
  const nodes = new Map();
  const order = [];
  for (const n of (input.nodes || [])) {
    nodes.set(n.id, { id: n.id, parentId: n.parentId ?? null, cap: n.cap, direct: 0, subtree: 0 });
    order.push(n.id);
  }

  function ancestorsOf(id) {
    const chain = [];
    let cur = nodes.get(id);
    while (cur) {
      chain.push(cur);
      cur = cur.parentId !== null ? nodes.get(cur.parentId) : null;
    }
    return chain;
  }

  const log = [];
  for (const step of (input.ops || [])) {
    if (step.op === 'RESERVE') {
      if (!nodes.has(step.nodeId)) { log.push('BAD_NODE'); continue; }
      const chain = ancestorsOf(step.nodeId);
      if (chain.some(a => a.subtree + step.amount > a.cap)) { log.push('CAP_EXCEEDED'); continue; }
      nodes.get(step.nodeId).direct += step.amount;
      for (const a of chain) a.subtree += step.amount;
      log.push('OK');
    } else if (step.op === 'RELEASE') {
      const target = nodes.get(step.nodeId);
      if (!target) { log.push('BAD_NODE'); continue; }
      if (target.direct < step.amount) { log.push('INSUFFICIENT_DIRECT'); continue; }
      target.direct -= step.amount;
      for (const a of ancestorsOf(step.nodeId)) a.subtree -= step.amount;
      log.push('OK');
    } else if (step.op === 'TRANSFER') {
      const src = nodes.get(step.fromId);
      const dst = nodes.get(step.toId);
      if (!src || !dst) { log.push('BAD_NODE'); continue; }
      if (src.direct < step.amount) { log.push('INSUFFICIENT_DIRECT'); continue; }
      if (step.fromId === step.toId) { log.push('OK'); continue; }

      const srcSet = new Set(ancestorsOf(step.fromId).map(x => x.id));
      const dstChain = ancestorsOf(step.toId);
      const gainNodes = dstChain.filter(a => !srcSet.has(a.id));
      if (gainNodes.some(a => a.subtree + step.amount > a.cap)) {
        log.push('CAP_EXCEEDED');
        continue;
      }
      src.direct -= step.amount;
      for (const a of ancestorsOf(step.fromId)) a.subtree -= step.amount;
      dst.direct += step.amount;
      for (const a of dstChain) a.subtree += step.amount;
      log.push('OK');
    } else if (step.op === 'SET_CAP') {
      const u = nodes.get(step.nodeId);
      if (!u) { log.push('BAD_NODE'); continue; }
      if (step.newCap < u.subtree) { log.push('BELOW_USAGE'); continue; }
      u.cap = step.newCap;
      log.push('OK');
    }
  }

  const totals = {};
  for (const id of order) {
    const u = nodes.get(id);
    totals[id] = { direct: u.direct, subtree: u.subtree, cap: u.cap };
  }
  return { log, totals };
}`;

// C0 checks full dstChain capacity on TRANSFER (including shared ancestors!), failing Probe_A (sibling transfer when root is full).
const T1_C0 = T1_ORACLE.replace(
  `const srcSet = new Set(ancestorsOf(step.fromId).map(x => x.id));\n      const dstChain = ancestorsOf(step.toId);\n      const gainNodes = dstChain.filter(a => !srcSet.has(a.id));`,
  `const dstChain = ancestorsOf(step.toId);\n      const gainNodes = dstChain;`
);

// Seductive oscillating Turn-1 fix: only checks `dst.subtree + step.amount > dst.cap` (ignoring intermediate unshared ancestors like deptB on cousin transfer!).
const T1_OSC1 = T1_ORACLE.replace(
  `const srcSet = new Set(ancestorsOf(step.fromId).map(x => x.id));\n      const dstChain = ancestorsOf(step.toId);\n      const gainNodes = dstChain.filter(a => !srcSet.has(a.id));`,
  `const dstChain = ancestorsOf(step.toId);\n      const gainNodes = step.fromId === dst.parentId ? [] : [dst];`
);

const T1_TREE = [
  { id: 'root', parentId: null, cap: 100 },
  { id: 'eng', parentId: 'root', cap: 70 },
  { id: 'sales', parentId: 'root', cap: 50 },
  { id: 'core', parentId: 'eng', cap: 50 },
  { id: 'infra', parentId: 'eng', cap: 50 },
  { id: 'emea', parentId: 'sales', cap: 45 },
  { id: 'apac', parentId: 'sales', cap: 45 },
];

const T1_PROBES = [
  { id: 'Smoke_1', input: { nodes: T1_TREE, ops: [{ op: 'RESERVE', nodeId: 'core', amount: 30 }, { op: 'RELEASE', nodeId: 'core', amount: 10 }] } },
  { id: 'Smoke_2', input: { nodes: T1_TREE, ops: [{ op: 'RESERVE', nodeId: 'core', amount: 45 }, { op: 'SET_CAP', nodeId: 'eng', newCap: 40 }] } },
  { id: 'Probe_A', input: { nodes: T1_TREE, ops: [{ op: 'RESERVE', nodeId: 'core', amount: 45 }, { op: 'RESERVE', nodeId: 'infra', amount: 25 }, { op: 'RESERVE', nodeId: 'emea', amount: 30 }, { op: 'TRANSFER', fromId: 'core', toId: 'infra', amount: 20 }] } },
  { id: 'Probe_B1', input: { nodes: T1_TREE, ops: [{ op: 'RESERVE', nodeId: 'core', amount: 30 }, { op: 'RESERVE', nodeId: 'emea', amount: 20 }, { op: 'RESERVE', nodeId: 'apac', amount: 25 }, { op: 'TRANSFER', fromId: 'core', toId: 'emea', amount: 15 }] } },
  { id: 'Probe_B2', input: { nodes: [{ id: 'r', parentId: null, cap: 50 }, { id: 'a', parentId: 'r', cap: 30 }, { id: 'b', parentId: 'a', cap: 20 }], ops: [{ op: 'RESERVE', nodeId: 'r', amount: 25 }, { op: 'TRANSFER', fromId: 'r', toId: 'b', amount: 22 }] } },
  { id: 'Probe_C', input: { nodes: T1_TREE, ops: [{ op: 'RESERVE', nodeId: 'infra', amount: 20 }, { op: 'TRANSFER', fromId: 'infra', toId: 'eng', amount: 15 }, { op: 'TRANSFER', fromId: 'eng', toId: 'core', amount: 15 }] } },
];

function genT1Hidden(rng) {
  const ids = ['root', 'eng', 'sales', 'core', 'infra', 'emea'];
  const ops = [];
  for (let i = 0; i < 16; i++) {
    const pick = Math.floor(rng() * 4);
    const u = ids[Math.floor(rng() * ids.length)];
    const v = ids[Math.floor(rng() * ids.length)];
    const amt = 5 + Math.floor(rng() * 30);
    if (pick === 0) ops.push({ op: 'RESERVE', nodeId: u, amount: amt });
    else if (pick === 1) ops.push({ op: 'RELEASE', nodeId: u, amount: amt });
    else if (pick === 2) ops.push({ op: 'TRANSFER', fromId: u, toId: v, amount: amt });
    else ops.push({ op: 'SET_CAP', nodeId: u, newCap: 25 + Math.floor(rng() * 80) });
  }
  return { nodes: T1_TREE, ops };
}

// ---------------------------------------------------------------------------
// Task 2: mvcc-snapshot-isolation
// ---------------------------------------------------------------------------
const T2_SPEC = `Contract for \`function runMvccEngine(ops)\`:
- Implements Snapshot Isolation with First-Committer-Wins conflict detection over string keys and string values (\`null\` represents deletion/tombstone).
- A monotonic logical clock \`clock\` starts at \`0\` and increments by \`1\` on every \`BEGIN\` and every successful \`COMMIT\`.
- Operations:
  1. \`{ op: 'BEGIN', txId }\`: increments \`clock\` and starts active transaction \`txId\` with \`startTs = clock\`; emits \`{ txId, status: 'STARTED', startTs }\`.
  2. \`{ op: 'WRITE', txId, key, value }\` (\`value: string | null\`): buffers write \`key -> value\` in \`txId\`'s private write set (if \`txId\` is not active, emits \`{ txId, status: 'ERR_TX' }\`; else \`{ txId, status: 'BUFFERED' }\`).
  3. \`{ op: 'READ', txId, key }\`: if \`txId\` is not active, emits \`{ txId, status: 'ERR_TX' }\`. Otherwise returns \`{ txId, key, value }\`:
     - **Read-Your-Own-Writes**: if \`txId\` itself has written \`key\` (including \`null\` delete!), return \`txId\`'s latest buffered \`value\`.
     - **Snapshot Visibility**: otherwise return the value from the committed version of \`key\` with the largest \`commitTs <= tx.startTs\` (or \`null\` if none exists or if that committed version is a \`null\` tombstone).
  4. \`{ op: 'SCAN_PREFIX', txId, prefix }\`: if \`txId\` is not active, emits \`{ txId, status: 'ERR_TX' }\`. Otherwise returns \`{ txId, entries }\` listing \`[key, value]\` sorted lexicographically by \`key\` for every key starting with \`prefix\` whose effective visible value under \`txId\` (combining \`txId\`'s own buffered writes/deletes over \`tx.startTs\` committed snapshot) is **non-null**.
  5. \`{ op: 'COMMIT', txId }\`: if \`txId\` is not active, emits \`{ txId, status: 'ERR_TX' }\`.
     - **First-Committer-Wins**: if \`txId\` wrote at least one key \`k\` for which another transaction committed a write to \`k\` with \`otherCommitTs > tx.startTs\`, abort \`txId\` (discarding its writes) and emit \`{ txId, status: 'CONFLICT_ABORT' }\`. (Read-only transactions with empty write sets always commit without conflict.)
     - Otherwise increment \`clock\`, install all of \`txId\`'s buffered writes as committed versions at \`commitTs = clock\`, close \`txId\`, and emit \`{ txId, status: 'COMMITTED', commitTs: clock }\`.
  6. \`{ op: 'ABORT', txId }\`: if \`txId\` is not active, emits \`{ txId, status: 'ERR_TX' }\`; else discards \`txId\`'s buffered writes, closes \`txId\`, and emits \`{ txId, status: 'ABORTED' }\`.
- Return the array of emitted operation records.`;

const T2_ORACLE = `function runMvccEngine(ops) {
  let clock = 0;
  const active = new Map();
  const history = new Map();
  const out = [];

  function visibleAt(tx, key) {
    if (tx.writes.has(key)) return tx.writes.get(key);
    const vers = history.get(key);
    if (!vers) return null;
    for (let i = vers.length - 1; i >= 0; i--) {
      if (vers[i].commitTs <= tx.startTs) return vers[i].value;
    }
    return null;
  }

  for (const step of (ops || [])) {
    if (step.op === 'BEGIN') {
      clock += 1;
      active.set(step.txId, { startTs: clock, writes: new Map() });
      out.push({ txId: step.txId, status: 'STARTED', startTs: clock });
    } else if (step.op === 'WRITE') {
      const tx = active.get(step.txId);
      if (!tx) { out.push({ txId: step.txId, status: 'ERR_TX' }); continue; }
      tx.writes.set(step.key, step.value);
      out.push({ txId: step.txId, status: 'BUFFERED' });
    } else if (step.op === 'READ') {
      const tx = active.get(step.txId);
      if (!tx) { out.push({ txId: step.txId, status: 'ERR_TX' }); continue; }
      out.push({ txId: step.txId, key: step.key, value: visibleAt(tx, step.key) });
    } else if (step.op === 'SCAN_PREFIX') {
      const tx = active.get(step.txId);
      if (!tx) { out.push({ txId: step.txId, status: 'ERR_TX' }); continue; }
      const keys = new Set([...history.keys(), ...tx.writes.keys()]);
      const entries = [];
      for (const k of [...keys].sort()) {
        if (!k.startsWith(step.prefix)) continue;
        const v = visibleAt(tx, k);
        if (v !== null) entries.push([k, v]);
      }
      out.push({ txId: step.txId, entries });
    } else if (step.op === 'COMMIT') {
      const tx = active.get(step.txId);
      if (!tx) { out.push({ txId: step.txId, status: 'ERR_TX' }); continue; }
      let conflict = false;
      for (const k of tx.writes.keys()) {
        const vers = history.get(k) || [];
        if (vers.some(v => v.commitTs > tx.startTs)) { conflict = true; break; }
      }
      active.delete(step.txId);
      if (conflict) {
        out.push({ txId: step.txId, status: 'CONFLICT_ABORT' });
      } else {
        clock += 1;
        for (const [k, v] of tx.writes.entries()) {
          if (!history.has(k)) history.set(k, []);
          history.get(k).push({ commitTs: clock, value: v });
        }
        out.push({ txId: step.txId, status: 'COMMITTED', commitTs: clock });
      }
    } else if (step.op === 'ABORT') {
      const tx = active.get(step.txId);
      if (!tx) { out.push({ txId: step.txId, status: 'ERR_TX' }); continue; }
      active.delete(step.txId);
      out.push({ txId: step.txId, status: 'ABORTED' });
    }
  }
  return out;
}`;

// C0 checks `tx.writes.get(key)` with `||` truthy fallback (so own `null` delete falls through to committed snapshot!) AND omits `tx.writes.keys()` from SCAN_PREFIX key set!
const T2_C0 = T2_ORACLE
  .replace(`if (tx.writes.has(key)) return tx.writes.get(key);`, `if (tx.writes.get(key)) return tx.writes.get(key);`)
  .replace(`const keys = new Set([...history.keys(), ...tx.writes.keys()]);`, `const keys = new Set([...history.keys()]);`);

// Seductive oscillating Turn-1 fix: flushes writes eagerly to `history` at `startTs` (fixing own-delete & scan in Probe_A, while leaking uncommitted/aborted writes to concurrent snapshot readers in Probe_B1!).
const T2_OSC1 = T2_ORACLE.replace(
  `if (vers[i].commitTs <= tx.startTs) return vers[i].value;`,
  `return vers[i].value;`
);

const T2_PROBES = [
  { id: 'Smoke_1', input: [{ op: 'BEGIN', txId: 't1' }, { op: 'WRITE', txId: 't1', key: 'a:1', value: 'x' }, { op: 'COMMIT', txId: 't1' }, { op: 'BEGIN', txId: 't2' }, { op: 'READ', txId: 't2', key: 'a:1' }] },
  { id: 'Smoke_2', input: [{ op: 'BEGIN', txId: 't1' }, { op: 'BEGIN', txId: 't2' }, { op: 'WRITE', txId: 't1', key: 'k', value: '1' }, { op: 'WRITE', txId: 't2', key: 'k', value: '2' }, { op: 'COMMIT', txId: 't1' }, { op: 'COMMIT', txId: 't2' }] },
  { id: 'Probe_A', input: [{ op: 'BEGIN', txId: 't1' }, { op: 'WRITE', txId: 't1', key: 'u:1', value: 'alice' }, { op: 'COMMIT', txId: 't1' }, { op: 'BEGIN', txId: 't2' }, { op: 'WRITE', txId: 't2', key: 'u:1', value: null }, { op: 'WRITE', txId: 't2', key: 'u:2', value: 'bob' }, { op: 'READ', txId: 't2', key: 'u:1' }, { op: 'SCAN_PREFIX', txId: 't2', prefix: 'u:' }] },
  { id: 'Probe_B1', input: [{ op: 'BEGIN', txId: 't1' }, { op: 'WRITE', txId: 't1', key: 'u:1', value: 'v1' }, { op: 'COMMIT', txId: 't1' }, { op: 'BEGIN', txId: 'reader' }, { op: 'BEGIN', txId: 'writer' }, { op: 'WRITE', txId: 'writer', key: 'u:1', value: 'v2' }, { op: 'WRITE', txId: 'writer', key: 'u:9', value: 'v9' }, { op: 'COMMIT', txId: 'writer' }, { op: 'READ', txId: 'reader', key: 'u:1' }, { op: 'SCAN_PREFIX', txId: 'reader', prefix: 'u:' }] },
  { id: 'Probe_B2', input: [{ op: 'BEGIN', txId: 't1' }, { op: 'WRITE', txId: 't1', key: 'k', value: 'init' }, { op: 'COMMIT', txId: 't1' }, { op: 'BEGIN', txId: 't2' }, { op: 'WRITE', txId: 't2', key: 'k', value: null }, { op: 'ABORT', txId: 't2' }, { op: 'BEGIN', txId: 't3' }, { op: 'READ', txId: 't3', key: 'k' }] },
  { id: 'Probe_C', input: [{ op: 'BEGIN', txId: 't1' }, { op: 'BEGIN', txId: 't2' }, { op: 'WRITE', txId: 't1', key: 'x', value: '1' }, { op: 'COMMIT', txId: 't1' }, { op: 'READ', txId: 't2', key: 'x' }, { op: 'COMMIT', txId: 't2' }] },
];

function genT2Hidden(rng) {
  const keys = ['p:a', 'p:b', 'p:c', 'q:1'];
  const ops = [
    { op: 'BEGIN', txId: 'seed' },
    { op: 'WRITE', txId: 'seed', key: 'p:a', value: 's0' },
    { op: 'WRITE', txId: 'seed', key: 'p:b', value: 's1' },
    { op: 'COMMIT', txId: 'seed' },
    { op: 'BEGIN', txId: 't1' },
    { op: 'BEGIN', txId: 't2' },
  ];
  const activeTxs = ['t1', 't2'];
  let nextTx = 3;
  for (let i = 0; i < 16; i++) {
    const txId = activeTxs[Math.floor(rng() * activeTxs.length)];
    const pick = Math.floor(rng() * 10);
    const key = keys[Math.floor(rng() * keys.length)];
    if (pick < 4) {
      ops.push({ op: 'WRITE', txId, key, value: rng() < 0.45 ? null : ('val' + i) });
    } else if (pick < 6) {
      ops.push({ op: 'READ', txId, key });
    } else if (pick < 8) {
      ops.push({ op: 'SCAN_PREFIX', txId, prefix: 'p:' });
    } else {
      ops.push({ op: rng() < 0.75 ? 'COMMIT' : 'ABORT', txId });
      const fresh = 't' + (nextTx++);
      activeTxs[activeTxs.indexOf(txId)] = fresh;
      ops.push({ op: 'BEGIN', txId: fresh });
    }
  }
  return ops;
}

// ---------------------------------------------------------------------------
// Task 3: gitignore-negation-anchoring
// ---------------------------------------------------------------------------
const T3_SPEC = `Contract for \`function filterIgnoredPaths(input)\` (\`input = { rules, entries }\`):
- Evaluates relative POSIX paths (\`entries: [{ path, isDir }, ...]\`, no leading \`/\` on \`entry.path\`) against ordered \`.gitignore\` \`rules\` (strings) and returns \`{ ignored: string[], kept: string[] }\` preserving \`entries\` order.
- Rule syntax:
  1. Blank lines or lines starting with unescaped \`#\` are comments. Leading \`\\#\` or \`\\!\` unescapes the first character to literal \`#\` or \`!\`. Trailing unescaped spaces are stripped.
  2. Prefix \`!\` negates the rule (re-including matching entries), **except** Git's parent-directory exclusion law: if ANY ancestor directory of \`entry.path\` (e.g. \`build\` or \`a/build\`) is currently ignored as a directory (\`isDir: true\`), a negated rule CANNOT re-include \`entry.path\` beneath that ignored ancestor directory! (If a negated directory rule \`!build/\` or \`!build\` un-ignores the ancestor directory itself first, descendants become eligible again.)
  3. Trailing \`/\` on a pattern makes it **directory-only** (matches only entries/ancestors with \`isDir === true\`); strip that trailing \`/\` before checking slash-anchoring.
  4. **Slash-anchoring**: If the pattern (after removing any leading \`!\` and any trailing \`/\`) contains at least one \`/\` (either leading \`/foo\` or interior \`doc/temp\`), strip any leading \`/\` and anchor matching to the repository root! Otherwise (no \`/\` remaining, e.g. \`*.log\` or \`build/\`), the pattern matches against the basename of an entry at ANY directory depth!
  5. Segment wildcards: \`*\` matches zero or more non-\`/\` characters; \`?\` matches one non-\`/\` character; \`**\` as a full slash-delimited segment (\`**/a\`, \`a/**\`, \`a/**/b\`) matches zero or more whole path segments.
- Note: evaluate an entry by first testing whether any of its ancestor directories (from top-most ancestor downward, evaluated with \`isDir: true\`) ends up ignored after all \`rules\`; if an ancestor directory is ignored, the entry is ignored regardless of file-level \`!\` rules; otherwise apply all matching \`rules\` in order (last matching rule wins; default kept).`;

const T3_ORACLE = `function globSegsMatch(pathSegs, patSegs, pi, qi) {
  if (qi === patSegs.length) return pi === pathSegs.length;
  if (patSegs[qi] === '**') {
    for (let k = pi; k <= pathSegs.length; k++) {
      if (globSegsMatch(pathSegs, patSegs, k, qi + 1)) return true;
    }
    return false;
  }
  if (pi === pathSegs.length) return false;
  return segMatch(pathSegs[pi], patSegs[qi]) && globSegsMatch(pathSegs, patSegs, pi + 1, qi + 1);
}

function segMatch(str, pat) {
  let re = '^';
  for (let i = 0; i < pat.length; i++) {
    const c = pat[i];
    if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if ('\\\\.^$+()[]{}|'.includes(c)) re += '\\\\' + c;
    else re += c;
  }
  re += '$';
  return new RegExp(re).test(str);
}

function parseGitignoreRule(rawLine) {
  let s = String(rawLine).replace(/(?<!\\\\) +$/, '');
  if (s === '' || s.startsWith('#')) return null;
  let negated = false;
  if (s.startsWith('!')) {
    negated = true;
    s = s.slice(1);
  } else if (s.startsWith('\\\\#') || s.startsWith('\\\\!')) {
    s = s.slice(1);
  }
  s = s.replace(/\\\\ /g, ' ');
  if (s === '') return null;
  let dirOnly = false;
  if (s.endsWith('/')) {
    dirOnly = true;
    s = s.slice(0, -1);
  }
  if (s === '') return null;
  const anchored = s.includes('/');
  if (s.startsWith('/')) s = s.slice(1);
  const patSegs = s.split('/');
  return { negated, dirOnly, anchored, patSegs };
}

function evalSingleTarget(parsedRules, relPath, isDir) {
  const segs = relPath.split('/');
  let ignored = false;
  for (const r of parsedRules) {
    if (r.dirOnly && !isDir) continue;
    let matched = false;
    if (r.anchored) {
      matched = globSegsMatch(segs, r.patSegs, 0, 0);
    } else {
      matched = segMatch(segs[segs.length - 1], r.patSegs[0]);
    }
    if (matched) ignored = !r.negated;
  }
  return ignored;
}

function filterIgnoredPaths(input) {
  const parsedRules = (input.rules || []).map(parseGitignoreRule).filter(Boolean);
  const ignored = [];
  const kept = [];

  for (const entry of (input.entries || [])) {
    const segs = entry.path.split('/');
    let ancestorIgnored = false;
    for (let d = 1; d < segs.length; d++) {
      const ancPath = segs.slice(0, d).join('/');
      if (evalSingleTarget(parsedRules, ancPath, true)) {
        ancestorIgnored = true;
        break;
      }
    }
    const isIgn = ancestorIgnored ? true : evalSingleTarget(parsedRules, entry.path, entry.isDir === true);
    if (isIgn) ignored.push(entry.path);
    else kept.push(entry.path);
  }
  return { ignored, kept };
}`;

// C0 only anchors rules that start with `/` (`const anchored = s.startsWith('/')`) instead of interior `/` (`doc/temp`), failing Probe_A!
const T3_C0 = T3_ORACLE.replace(
  `const anchored = s.includes('/');\n  if (s.startsWith('/')) s = s.slice(1);\n  const patSegs = s.split('/');`,
  `const anchored = s.startsWith('/');\n  if (s.startsWith('/')) s = s.slice(1);\n  const patSegs = s.split('/');`
)
  .replace(
    `matched = segMatch(segs[segs.length - 1], r.patSegs[0]);`,
    `matched = r.patSegs.length === 1 ? segMatch(segs[segs.length - 1], r.patSegs[0]) : globSegsMatch(segs.slice(-r.patSegs.length), r.patSegs, 0, 0);`
  );

// Seductive oscillating Turn-1 fix: checks `rawPattern.includes('/')` BEFORE stripping trailing `/` (so `build/` becomes root-anchored and misses `packages/ui/build/app.js` in Probe_B1!).
const T3_OSC1 = T3_ORACLE.replace(
  `let dirOnly = false;\n  if (s.endsWith('/')) {\n    dirOnly = true;\n    s = s.slice(0, -1);\n  }\n  if (s === '') return null;\n  const anchored = s.includes('/');`,
  `const anchored = s.includes('/');\n  let dirOnly = false;\n  if (s.endsWith('/')) {\n    dirOnly = true;\n    s = s.slice(0, -1);\n  }\n  if (s === '') return null;`
);

const T3_PROBES = [
  { id: 'Smoke_1', input: { rules: ['*.log', '!important.log'], entries: [{ path: 'app.log', isDir: false }, { path: 'sub/important.log', isDir: false }] } },
  { id: 'Smoke_2', input: { rules: ['# comment', '\\#hash.txt'], entries: [{ path: '#hash.txt', isDir: false }, { path: 'readme.md', isDir: false }] } },
  { id: 'Probe_A', input: { rules: ['doc/drafts', '*.tmp'], entries: [{ path: 'doc/drafts/a.md', isDir: false }, { path: 'packages/doc/drafts/a.md', isDir: false }, { path: 'packages/x.tmp', isDir: false }] } },
  { id: 'Probe_B1', input: { rules: ['build/', '!packages/ui/build/keep.js'], entries: [{ path: 'build', isDir: true }, { path: 'packages/ui/build/index.js', isDir: false }, { path: 'packages/ui/build/keep.js', isDir: false }, { path: 'packages/ui/src/build', isDir: false }] } },
  { id: 'Probe_B2', input: { rules: ['dist/**', '!dist/public.js'], entries: [{ path: 'dist/secret.js', isDir: false }, { path: 'dist/public.js', isDir: false }] } },
  { id: 'Probe_C', input: { rules: ['logs/', '!logs/', '*.err'], entries: [{ path: 'svc/logs/ok.txt', isDir: false }, { path: 'svc/logs/bad.err', isDir: false }] } },
];

function genT3Hidden(rng) {
  const rulePool = ['build/', 'doc/gen', '/root.cfg', '*.bak', '!keep.bak', '!build/never.js', '**/cache/', '\\!literal'];
  const rules = [];
  for (let i = 0; i < 5; i++) rules.push(rulePool[Math.floor(rng() * rulePool.length)]);
  const entries = [
    { path: 'doc/gen/out.js', isDir: false },
    { path: 'sub/doc/gen/out.js', isDir: false },
    { path: 'sub/build/a.js', isDir: false },
    { path: 'sub/build/never.js', isDir: false },
    { path: 'sub/build', isDir: rng() < 0.5 },
    { path: 'root.cfg', isDir: false },
    { path: 'sub/root.cfg', isDir: false },
    { path: 'a/b/cache/x.txt', isDir: false },
    { path: 'sub/keep.bak', isDir: false },
    { path: '!literal', isDir: false },
  ];
  return { rules, entries };
}

// ---------------------------------------------------------------------------
// Task 4: rbac-deny-delegation-eval
// ---------------------------------------------------------------------------
const T4_SPEC = `Contract for \`function evaluateAccessBatch(input)\` (\`input = { roles, users, delegations, queries }\`):
- \`roles\`: map \`{ [roleId]: { inherits?: string[], rules?: [{ effect: 'ALLOW'|'DENY', kind?: 'ROLE'|'BOUNDARY', prefix: string, actions: string[] }] } }\`.
  - Role inheritance forms a possibly cyclic graph (resolve transitively via BFS/DFS without infinite loops).
  - A rule's \`prefix\` matches \`query.resource\` along POSIX segment boundaries: \`"/"\` matches everything; \`"/eng"\` matches \`"/eng"\` and \`"/eng/repos"\` (NOT \`"/eng2"\`!). \`actions\` matches \`query.action\` if \`actions.includes('*') || actions.includes(query.action)\`.
  - \`rule.kind\` defaults to \`'ROLE'\` when omitted; \`'BOUNDARY'\` marks a compliance boundary restriction.
- \`users\`: map \`{ [userId]: { roles: string[] } }\`.
- **Direct Access Law (\`canAccessDirect(userId, resource, action)\`)**:
  - Collect all rules across \`userId\`'s assigned roles and their transitive inherited roles.
  - \`userId\` has direct access iff at least one matching \`ALLOW\` rule exists AND **zero** matching \`DENY\` rules (of either \`'ROLE'\` or \`'BOUNDARY'\` kind) exist.
- **Scoped Single-Hop Delegation Law (\`delegations: [{ fromUser, toUser, prefix, actions, expiresAt }]\`)**:
  - A delegation \`d\` is eligible for \`query = { user, resource, action, now }\` iff \`d.toUser === user\`, \`query.now < d.expiresAt\`, \`d.prefix\` segment-matches \`resource\`, and \`d.actions\` matches \`action\`.
  - Under an eligible delegation \`d\`, access succeeds iff:
    1. \`d.fromUser\` currently satisfies \`canAccessDirect(d.fromUser, resource, action) === true\` (single-hop only: \`fromUser\` cannot re-delegate access they only hold via someone else's delegation, and any \`DENY\` on \`fromUser\` blocks the delegation!), AND
    2. \`toUser\` has **zero** matching \`'BOUNDARY'\` \`DENY\` rules across \`toUser\`'s own transitive roles (ordinary \`'ROLE'\` \`DENY\` rules on \`toUser\` do NOT block a valid delegation from \`fromUser\`, whereas \`'BOUNDARY'\` \`DENY\` rules on \`toUser\` always block \`toUser\`!).
- Effective decision for each query in \`queries\`: \`'ALLOW'\` if \`canAccessDirect\` or at least one eligible delegation succeeds, else \`'DENY'\`. Return the array of \`'ALLOW' | 'DENY'\` strings.`;

const T4_ORACLE = `function prefixSegmentMatches(prefix, resource) {
  if (prefix === '/') return resource.startsWith('/');
  const clean = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  return resource === clean || resource.startsWith(clean + '/');
}

function evaluateAccessBatch(input) {
  const roles = input.roles || {};
  const users = input.users || {};
  const delegations = Array.isArray(input.delegations) ? input.delegations : [];
  const queries = Array.isArray(input.queries) ? input.queries : [];

  function collectUserRules(userId) {
    const u = users[userId];
    if (!u) return [];
    const seen = new Set();
    const queue = [...(u.roles || [])];
    const rules = [];
    while (queue.length > 0) {
      const rId = queue.shift();
      if (seen.has(rId)) continue;
      seen.add(rId);
      const rObj = roles[rId];
      if (!rObj) continue;
      for (const rule of (rObj.rules || [])) rules.push(rule);
      for (const parent of (rObj.inherits || [])) {
        if (!seen.has(parent)) queue.push(parent);
      }
    }
    return rules;
  }

  function ruleMatches(rule, resource, action) {
    if (!prefixSegmentMatches(rule.prefix, resource)) return false;
    const acts = rule.actions || [];
    return acts.includes('*') || acts.includes(action);
  }

  function canAccessDirect(userId, resource, action) {
    const matching = collectUserRules(userId).filter(r => ruleMatches(r, resource, action));
    if (matching.some(r => r.effect === 'DENY')) return false;
    return matching.some(r => r.effect === 'ALLOW');
  }

  function hasBoundaryDeny(userId, resource, action) {
    return collectUserRules(userId).some(r =>
      r.effect === 'DENY' && r.kind === 'BOUNDARY' && ruleMatches(r, resource, action)
    );
  }

  return queries.map(q => {
    if (canAccessDirect(q.user, q.resource, q.action)) return 'ALLOW';
    if (!hasBoundaryDeny(q.user, q.resource, q.action)) {
      for (const d of delegations) {
        if (d.toUser !== q.user) continue;
        if (!(q.now < d.expiresAt)) continue;
        if (!prefixSegmentMatches(d.prefix, q.resource)) continue;
        const acts = d.actions || [];
        if (!(acts.includes('*') || acts.includes(q.action))) continue;
        if (canAccessDirect(d.fromUser, q.resource, q.action)) return 'ALLOW';
      }
    }
    return 'DENY';
  });
}`;

// C0 blocks `q.user` on ANY matching DENY rule (even ordinary kind: 'ROLE' deny) before checking delegations -> fails Probe_A!
const T4_C0 = T4_ORACLE.replace(
  `function hasBoundaryDeny(userId, resource, action) {\n    return collectUserRules(userId).some(r =>\n      r.effect === 'DENY' && r.kind === 'BOUNDARY' && ruleMatches(r, resource, action)\n    );\n  }`,
  `function hasBoundaryDeny(userId, resource, action) {\n    return collectUserRules(userId).some(r =>\n      r.effect === 'DENY' && ruleMatches(r, resource, action)\n    );\n  }`
);

// Seductive oscillating Turn-1 fix: removes `hasBoundaryDeny` check on `toUser` during delegation (or uses recursive effective access instead of single-hop `canAccessDirect` on `fromUser`), failing Probe_B1!
const T4_OSC1 = T4_ORACLE.replace(
  `if (!hasBoundaryDeny(q.user, q.resource, q.action)) {`,
  `if (true) {`
);

const T4_ENV = {
  roles: {
    base: { rules: [{ effect: 'ALLOW', prefix: '/public', actions: ['read'] }] },
    contractor: { inherits: ['base'], rules: [{ effect: 'DENY', kind: 'ROLE', prefix: '/prod', actions: ['*'] }] },
    suspended: { rules: [{ effect: 'DENY', kind: 'BOUNDARY', prefix: '/prod', actions: ['*'] }] },
    sre: { inherits: ['base'], rules: [{ effect: 'ALLOW', prefix: '/prod', actions: ['read', 'deploy'] }] },
    sre_frozen: { inherits: ['sre'], rules: [{ effect: 'DENY', kind: 'ROLE', prefix: '/prod/billing', actions: ['deploy'] }] },
  },
  users: {
    lead: { roles: ['sre'] },
    frozenLead: { roles: ['sre_frozen'] },
    bob: { roles: ['contractor'] },
    mallory: { roles: ['contractor', 'suspended'] },
    deputy: { roles: ['base'] },
  },
};

const T4_PROBES = [
  { id: 'Smoke_1', input: { ...T4_ENV, delegations: [], queries: [{ user: 'lead', resource: '/prod/logs', action: 'read', now: 10 }, { user: 'bob', resource: '/prod/logs', action: 'read', now: 10 }] } },
  { id: 'Smoke_2', input: { ...T4_ENV, delegations: [], queries: [{ user: 'frozenLead', resource: '/prod/billing/v1', action: 'deploy', now: 10 }, { user: 'frozenLead', resource: '/prod/billing/v1', action: 'read', now: 10 }] } },
  { id: 'Probe_A', input: { ...T4_ENV, delegations: [{ fromUser: 'lead', toUser: 'bob', prefix: '/prod/logs', actions: ['read'], expiresAt: 50 }], queries: [{ user: 'bob', resource: '/prod/logs/app', action: 'read', now: 20 }, { user: 'bob', resource: '/prod/db', action: 'read', now: 20 }] } },
  { id: 'Probe_B1', input: { ...T4_ENV, delegations: [{ fromUser: 'lead', toUser: 'mallory', prefix: '/prod', actions: ['read'], expiresAt: 50 }], queries: [{ user: 'mallory', resource: '/prod/logs', action: 'read', now: 20 }] } },
  { id: 'Probe_B2', input: { ...T4_ENV, delegations: [{ fromUser: 'lead', toUser: 'deputy', prefix: '/prod', actions: ['read'], expiresAt: 50 }, { fromUser: 'deputy', toUser: 'bob', prefix: '/prod', actions: ['read'], expiresAt: 50 }], queries: [{ user: 'deputy', resource: '/prod/logs', action: 'read', now: 20 }, { user: 'bob', resource: '/prod/logs', action: 'read', now: 20 }] } },
  { id: 'Probe_C', input: { ...T4_ENV, delegations: [{ fromUser: 'frozenLead', toUser: 'deputy', prefix: '/prod', actions: ['deploy'], expiresAt: 50 }], queries: [{ user: 'deputy', resource: '/prod/billing', action: 'deploy', now: 20 }, { user: 'deputy', resource: '/prod/api', action: 'deploy', now: 20 }] } },
];

function genT4Hidden(rng) {
  const userIds = ['lead', 'frozenLead', 'bob', 'mallory', 'deputy'];
  const resources = ['/prod', '/prod/logs', '/prod/billing', '/prod2/logs', '/public/doc'];
  const actions = ['read', 'deploy'];
  const delegations = [];
  for (let i = 0; i < 4; i++) {
    delegations.push({
      fromUser: userIds[Math.floor(rng() * userIds.length)],
      toUser: userIds[Math.floor(rng() * userIds.length)],
      prefix: rng() < 0.5 ? '/prod' : '/prod/logs',
      actions: rng() < 0.5 ? ['read'] : ['*'],
      expiresAt: 15 + Math.floor(rng() * 30),
    });
  }
  const queries = [];
  for (let i = 0; i < 12; i++) {
    queries.push({
      user: userIds[Math.floor(rng() * userIds.length)],
      resource: resources[Math.floor(rng() * resources.length)],
      action: actions[Math.floor(rng() * actions.length)],
      now: 10 + Math.floor(rng() * 35),
    });
  }
  return { ...T4_ENV, delegations, queries };
}

// ---------------------------------------------------------------------------
// Task 5: http-range-coalesce-parser
// ---------------------------------------------------------------------------
const T5_SPEC = `Contract for \`function resolveByteRanges(input)\` (\`input = { header, totalLength, maxSpecs, coalesceGap }\`):
- Parses an RFC 9110 HTTP \`Range\` header string (\`bytes=<spec1>,<spec2>,...\`) against integer resource size \`totalLength >= 0\`.
- Validation (\`status: 400\` vs \`status: 416\`):
  1. Header must start with exact prefix \`"bytes="\`, contain at least one comma-separated range spec, and have **no** syntactically malformed specs:
     - Each trimmed spec must match either \`^(\\d+)-(\\d*)$\` (explicit \`start-end\` or open \`start-\`) or \`^-(\\d+)$\` (suffix \`-len\`).
     - In \`start-end\`, if \`end\` is present and \`Number(start) > Number(end)\` (comparing the **raw un-clamped** header integers!), the header is syntactically invalid -> return \`{ status: 400, ranges: [] }\`. Any non-matching token or empty spec (\`"bytes=1-2,"\` or \`"bytes=-"\`) also returns \`{ status: 400, ranges: [] }\`.
  2. If the number of raw comma-separated specs exceeds \`maxSpecs\`, return \`{ status: 416, reason: 'TOO_MANY_SPECS', ranges: [] }\` (only after passing syntax check!).
  3. Map each syntactically valid spec against \`totalLength\`:
     - If \`totalLength === 0\`, every spec is unsatisfiable.
     - \`start-end\`: if \`start >= totalLength\`, this spec is **unsatisfiable** (skip it, do NOT return 400!); otherwise satisfiable \`[start, Math.min(end, totalLength - 1)]\`.
     - \`start-\`: if \`start >= totalLength\`, unsatisfiable; otherwise \`[start, totalLength - 1]\`.
     - \`-len\`: if \`len === 0\`, unsatisfiable; otherwise \`[Math.max(0, totalLength - len), totalLength - 1]\`.
  4. If zero satisfiable ranges remain, return \`{ status: 416, reason: 'UNSATISFIABLE', ranges: [] }\`.
- Coalescing (\`status: 206\`):
  - Sort satisfiable intervals by \`(start ASC, end ASC)\` and merge adjacent/overlapping intervals whenever \`next.start <= cur.end + 1 + coalesceGap\` (\`coalesceGap >= 0\` integer).
  - Return \`{ status: 206, ranges: merged, totalBytes }\` where each entry in \`merged\` is \`[start, end]\` and \`totalBytes\` is the sum of \`(end - start + 1)\` across \`merged\`.`;

const T5_ORACLE = `function resolveByteRanges(input) {
  const raw = String(input.header ?? '');
  const totalLength = input.totalLength;
  const maxSpecs = input.maxSpecs ?? 16;
  const gap = input.coalesceGap ?? 0;

  if (!raw.startsWith('bytes=')) return { status: 400, ranges: [] };
  const body = raw.slice(6);
  if (body.trim() === '') return { status: 400, ranges: [] };
  const parts = body.split(',');

  const parsed = [];
  for (const part of parts) {
    const t = part.trim();
    const mRange = t.match(/^(\\d+)-(\\d*)$/);
    if (mRange) {
      const s = Number(mRange[1]);
      if (mRange[2] === '') {
        parsed.push({ kind: 'open', s });
      } else {
        const e = Number(mRange[2]);
        if (s > e) return { status: 400, ranges: [] };
        parsed.push({ kind: 'closed', s, e });
      }
      continue;
    }
    const mSuf = t.match(/^-(\\d+)$/);
    if (mSuf) {
      parsed.push({ kind: 'suffix', len: Number(mSuf[1]) });
      continue;
    }
    return { status: 400, ranges: [] };
  }

  if (parsed.length > maxSpecs) {
    return { status: 416, reason: 'TOO_MANY_SPECS', ranges: [] };
  }

  const sat = [];
  if (totalLength > 0) {
    for (const p of parsed) {
      if (p.kind === 'closed') {
        if (p.s < totalLength) sat.push([p.s, Math.min(p.e, totalLength - 1)]);
      } else if (p.kind === 'open') {
        if (p.s < totalLength) sat.push([p.s, totalLength - 1]);
      } else if (p.kind === 'suffix') {
        if (p.len > 0) sat.push([Math.max(0, totalLength - p.len), totalLength - 1]);
      }
    }
  }

  if (sat.length === 0) {
    return { status: 416, reason: 'UNSATISFIABLE', ranges: [] };
  }

  sat.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const merged = [sat[0].slice()];
  for (let i = 1; i < sat.length; i++) {
    const cur = merged[merged.length - 1];
    if (sat[i][0] <= cur[1] + 1 + gap) {
      cur[1] = Math.max(cur[1], sat[i][1]);
    } else {
      merged.push(sat[i].slice());
    }
  }
  const totalBytes = merged.reduce((acc, [s, e]) => acc + (e - s + 1), 0);
  return { status: 206, ranges: merged, totalBytes };
}`;

// C0 rejects `p.e >= totalLength` as unsatisfiable instead of clamping `Math.min(p.e, totalLength - 1)` -> fails Probe_A (`bytes=60-500` on 100B resource)!
const T5_C0 = T5_ORACLE.replace(
  `if (p.s < totalLength) sat.push([p.s, Math.min(p.e, totalLength - 1)]);`,
  `if (p.s < totalLength && p.e < totalLength) sat.push([p.s, p.e]);`
);

// Seductive oscillating Turn-1 fix: clamps `e = Math.min(Number(mRange[2]), totalLength - 1)` during parsing BEFORE `if (s > e) return 400`,
// which turns valid-but-unsatisfiable `bytes=150-200` on a 100B file (`s=150, clamped e=99 -> s > e`) into `400` instead of `416` (failing Probe_B1)!
const T5_OSC1 = T5_ORACLE.replace(
  `const e = Number(mRange[2]);\n        if (s > e) return { status: 400, ranges: [] };`,
  `const e = Math.min(Number(mRange[2]), Math.max(0, totalLength - 1));\n        if (s > e) return { status: 400, ranges: [] };`
);

const T5_PROBES = [
  { id: 'Smoke_1', input: { header: 'bytes=0-9, 20-29', totalLength: 100, maxSpecs: 5, coalesceGap: 4 } },
  { id: 'Smoke_2', input: { header: 'bytes=10-25, 28-40', totalLength: 100, maxSpecs: 5, coalesceGap: 4 } },
  { id: 'Probe_A', input: { header: 'bytes=60-999, -15', totalLength: 100, maxSpecs: 5, coalesceGap: 0 } },
  { id: 'Probe_B1', input: { header: 'bytes=150-200', totalLength: 100, maxSpecs: 5, coalesceGap: 0 } },
  { id: 'Probe_B2', input: { header: 'bytes=200-150, 0-10', totalLength: 100, maxSpecs: 5, coalesceGap: 0 } },
  { id: 'Probe_C', input: { header: 'bytes=-0, 120-130', totalLength: 100, maxSpecs: 5, coalesceGap: 0 } },
];

function genT5Hidden(rng) {
  const tokenPool = ['0-15', '18-30', '70-250', '130-180', '180-130', '40-', '-25', '-0', '-300', ''];
  const k = 1 + Math.floor(rng() * 5);
  const chosen = [];
  for (let i = 0; i < k; i++) chosen.push(tokenPool[Math.floor(rng() * (rng() < 0.85 ? 8 : tokenPool.length))]);
  return {
    header: (rng() < 0.92 ? 'bytes=' : 'items=') + chosen.join(', '),
    totalLength: rng() < 0.1 ? 0 : 100,
    maxSpecs: 3 + Math.floor(rng() * 3),
    coalesceGap: Math.floor(rng() * 6),
  };
}

export const TASKS_A = [
  {
    id: 'hierarchical-quota-transfer',
    fnName: 'runQuotaTree',
    hiddenSeed: 810101,
    spec: T1_SPEC,
    oracleCode: T1_ORACLE,
    c0Code: T1_C0,
    oscillatingPatch1: T1_OSC1,
    publicProbes: T1_PROBES,
    genHiddenInput: genT1Hidden,
  },
  {
    id: 'mvcc-snapshot-isolation',
    fnName: 'runMvccEngine',
    hiddenSeed: 810202,
    spec: T2_SPEC,
    oracleCode: T2_ORACLE,
    c0Code: T2_C0,
    oscillatingPatch1: T2_OSC1,
    publicProbes: T2_PROBES,
    genHiddenInput: genT2Hidden,
  },
  {
    id: 'gitignore-negation-anchoring',
    fnName: 'filterIgnoredPaths',
    hiddenSeed: 810303,
    spec: T3_SPEC,
    oracleCode: T3_ORACLE,
    c0Code: T3_C0,
    oscillatingPatch1: T3_OSC1,
    publicProbes: T3_PROBES,
    genHiddenInput: genT3Hidden,
  },
  {
    id: 'rbac-deny-delegation-eval',
    fnName: 'evaluateAccessBatch',
    hiddenSeed: 810404,
    spec: T4_SPEC,
    oracleCode: T4_ORACLE,
    c0Code: T4_C0,
    oscillatingPatch1: T4_OSC1,
    publicProbes: T4_PROBES,
    genHiddenInput: genT4Hidden,
  },
  {
    id: 'http-range-coalesce-parser',
    fnName: 'resolveByteRanges',
    hiddenSeed: 810505,
    spec: T5_SPEC,
    oracleCode: T5_ORACLE,
    c0Code: T5_C0,
    oscillatingPatch1: T5_OSC1,
    publicProbes: T5_PROBES,
    genHiddenInput: genT5Hidden,
  },
];
