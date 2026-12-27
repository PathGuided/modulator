import assert from 'node:assert/strict';
import { TASKS, buildLcaPrompt, gradeLcaSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint iterative binary-lifting LCA tasks');

const ids = new Set();
const fns = new Set();

// Verify strict disjointness from reserved calibration domains (watersheds/canals & optical fiber telecom switches):
const FORBIDDEN_CALIBRATION_TOKENS = /\b(watershed|tributary|canal|fiber|telecom)\b/i;

for (const task of TASKS) {
  assert.ok(!ids.has(task.id), `Duplicate task id: ${task.id}`);
  assert.ok(!fns.has(task.fnName), `Duplicate fnName: ${task.fnName}`);
  assert.ok(!FORBIDDEN_CALIBRATION_TOKENS.test(task.id + ' ' + task.spec), `Task ${task.id} leaks calibration domain`);
  ids.add(task.id);
  fns.add(task.fnName);

  for (const arm of ['direct', 'deep-tree-logarithmic-advice', 'iterative-bfs-binary-lifting']) {
    const p = buildLcaPrompt(task, arm);
    assert.ok(p.includes(task.fnName), `Prompt missing fnName for ${task.id}/${arm}`);
  }

  const oracleRes = gradeLcaSubmission(task, task.oracleCode);
  assert.equal(
    oracleRes.pass,
    true,
    `${task.id}: oracleCode failed verifier (${oracleRes.failureKind}: ${oracleRes.detail})`
  );

  const naiveRes = gradeLcaSubmission(task, task.naiveCode);
  assert.equal(
    naiveRes.pass,
    false,
    `${task.id}: naiveCode unexpectedly passed verifier!`
  );
  assert.notEqual(
    naiveRes.failureKind,
    'runtime_or_api_error',
    `${task.id}: naiveCode failed with runtime error instead of domain failure: ${naiveRes.detail}`
  );

  console.log(
    `[check] ${task.id.padEnd(46)} fn=${task.fnName.padEnd(36)} oracle=PASS naive=${naiveRes.failureKind}`
  );
}

// Exhaustively cross-check 4-LCA two-path intersection & 3-terminal Steiner oracle on a 12-node branched tree:
{
  const geomTask = TASKS.find(t => t.id === 'steiner-three-terminal-hub-and-intersection');
  const fn = new Function(`${geomTask.oracleCode}; return createTreePathGeometryOracle;`)();
  const N = 12;
  const edges = [
    [0, 1, 3], [0, 2, 5], [1, 3, 7], [1, 4, 11], [2, 5, 13],
    [2, 6, 17], [4, 7, 19], [4, 8, 23], [5, 9, 29], [6, 10, 31], [8, 11, 37],
  ];
  const adj = Array.from({ length: N }, () => []);
  for (const [u, v, w] of edges) { adj[u].push([v, w]); adj[v].push([u, w]); }
  function pathSet(s, t) {
    const prev = new Int32Array(N).fill(-2);
    const q = [s]; prev[s] = -1;
    while (q.length) {
      const u = q.shift();
      for (const [v] of adj[u]) if (prev[v] === -2) { prev[v] = u; q.push(v); }
    }
    const set = new Set();
    for (let cur = t; cur !== -1; cur = prev[cur]) set.add(cur);
    return set;
  }
  const oracle = fn(N, edges);
  for (let a = 0; a < N; a += 2) {
    for (let b = 0; b < N; b += 2) {
      const p1 = pathSet(a, b);
      for (let c = 0; c < N; c += 2) {
        for (let d = 0; d < N; d += 2) {
          const p2 = pathSet(c, d);
          let shared = 0;
          for (const x of p1) if (p2.has(x)) shared++;
          assert.equal(oracle.sharedVertexCountOnPaths(a, b, c, d), shared);
        }
      }
    }
  }
}

console.log('iterative-binary-lifting-lca check passed (10/10 tasks verified).');
