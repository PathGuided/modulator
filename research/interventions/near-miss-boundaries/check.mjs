import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPlan, digest } from '../../trials/registry.mjs';
import {
  BOUNDARY_TASK_MAP,
  BOUNDARY_TASKS,
  buildBoundaryPrompt,
  getBoundaryVectors,
  gradeBoundarySubmission,
  mulberry32,
  roundHalfEvenBig,
} from './tasks.mjs';

const plan = JSON.parse(
  readFileSync(new URL('./trials/epsilon-boundary-contrasts/plan.json', import.meta.url), 'utf8')
);
checkPlan(plan);
assert.deepStrictEqual(plan.tasks, BOUNDARY_TASKS);
assert.deepStrictEqual(plan.primary, ['worked-examples', 'near-miss-pairs']);

// 1. Verify signed round-half-to-even midpoints (+2.5, +3.5, -2.5, -3.5, -0)
assert.strictEqual(roundHalfEvenBig(25n, 10n), 2);
assert.strictEqual(roundHalfEvenBig(35n, 10n), 4);
assert.strictEqual(roundHalfEvenBig(-25n, 10n), -2);
assert.strictEqual(roundHalfEvenBig(-35n, 10n), -4);
assert.strictEqual(Object.is(roundHalfEvenBig(0n, 10n), -0), false);

// 2. Cross-check modular-arcs O(N log N) oracle against exact bitset enumeration on 40 random small rings
{
  const rng = mulberry32(202612);
  for (let i = 0; i < 40; i++) {
    const M = 2 + Math.floor(rng() * 24);
    const minSlots = 1 + Math.floor(rng() * M);
    const mk = () => ({
      start: Math.floor(rng() * 60) - 20,
      end: Math.floor(rng() * 60) - 20,
      fullRing: rng() < 0.12,
    });
    const sample = {
      M,
      minSlots,
      includes: Array.from({ length: 4 }, mk),
      excludes: Array.from({ length: 3 }, mk),
    };
    const fast = BOUNDARY_TASK_MAP['modular-arcs'].oracle(structuredClone(sample));

    // Bitset ground truth
    const bits = new Uint8Array(M);
    const norm = x => ((x % M) + M) % M;
    const paint = (a, v) => {
      if (a.fullRing) { bits.fill(v); return; }
      const s = norm(a.start), e = norm(a.end);
      if (s === e) return;
      if (s < e) { for (let k = s; k < e; k++) bits[k] = v; }
      else {
        for (let k = s; k < M; k++) bits[k] = v;
        for (let k = 0; k < e; k++) bits[k] = v;
      }
    };
    for (const a of sample.includes) paint(a, 1);
    for (const b of sample.excludes) paint(b, 0);
    const ones = bits.reduce((s, x) => s + x, 0);
    if (ones === 0 || (ones === M && M < minSlots)) {
      assert.strictEqual(fast.totalSlots, 0);
      assert.strictEqual(fast.seamsCrossed, 0);
    } else if (ones === M) {
      assert.deepStrictEqual(fast, {
        totalSlots: M,
        seamsCrossed: 1,
        arcs: [{ start: 0, end: 0, len: M, fullRing: true }],
      });
    } else {
      let z = 0;
      while (bits[z] === 1) z++;
      const expArcs = [];
      let p = 1;
      while (p <= M) {
        const idx = (z + p) % M;
        if (bits[idx] === 1) {
          const st = idx;
          let len = 0;
          while (p <= M && bits[(z + p) % M] === 1) { len++; p++; }
          if (len >= minSlots) expArcs.push({ start: st, end: (st + len) % M, len, fullRing: false });
        } else p++;
      }
      expArcs.sort((a, b) => a.start - b.start);
      const expCross = expArcs.filter(a => a.start > a.end && a.end > 0).length;
      assert.deepStrictEqual(fast.arcs, expArcs);
      assert.strictEqual(fast.seamsCrossed, expCross);
    }
  }
}

// 3. Cross-check weighted-cooldown-dp oracle against exhaustive 2^N subset search on 25 small instances
{
  const rng = mulberry32(778899);
  for (let t = 0; t < 25; t++) {
    const jobs = Array.from({ length: 8 }, (_, idx) => {
      const s = Math.floor(rng() * 3000) - 200;
      return {
        id: (idx % 2 === 0 ? 'A' : 'a') + idx,
        startMs: s,
        endMs: s + 200 + Math.floor(rng() * 1200),
        value: 3 + Math.floor(rng() * 15),
        draft: rng() < 0.2,
      };
    });
    const sample = { cooldownSec: 1, horizonStartMs: 0, horizonEndMs: 4000, minJobMs: 300, jobs };
    const dpRes = BOUNDARY_TASK_MAP['weighted-cooldown-dp'].oracle(structuredClone(sample));

    const valid = jobs
      .filter(j => !j.draft && j.startMs >= 0 && j.endMs <= 4000 && j.endMs - j.startMs >= 300)
      .sort((a, b) => (a.startMs - b.startMs) || (a.endMs - b.endMs) || (a.id < b.id ? -1 : 1));
    let best = { val: 0, dur: 0, ids: [] };
    const better = (A, B) => {
      if (A.val !== B.val) return A.val > B.val;
      if (A.dur !== B.dur) return A.dur < B.dur;
      if (A.ids.length !== B.ids.length) return A.ids.length < B.ids.length;
      for (let i = 0; i < A.ids.length; i++) if (A.ids[i] !== B.ids[i]) return A.ids[i] < B.ids[i];
      return false;
    };
    const m = valid.length;
    for (let mask = 1; mask < (1 << m); mask++) {
      const pick = [];
      for (let b = 0; b < m; b++) if (mask & (1 << b)) pick.push(valid[b]);
      let ok = true;
      for (let i = 0; i + 1 < pick.length; i++) {
        if (pick[i].endMs + 1000 > pick[i + 1].startMs) { ok = false; break; }
      }
      if (!ok) continue;
      const cand = {
        val: pick.reduce((s, j) => s + j.value, 0),
        dur: pick.reduce((s, j) => s + (j.endMs - j.startMs), 0),
        ids: pick.map(j => j.id),
      };
      if (better(cand, best)) best = cand;
    }
    assert.deepStrictEqual(dpRes, {
      totalValue: best.val,
      totalDurationMs: best.dur,
      selectedIds: best.ids,
    });
  }
}

// 4. Verify all 10 task prompts, vector counts, and deterministic reference oracles
for (const taskId of BOUNDARY_TASKS) {
  const t = BOUNDARY_TASK_MAP[taskId];
  for (const arm of Object.keys(plan.arms)) {
    const p = buildBoundaryPrompt(taskId, arm);
    assert.ok(p.includes('function solve(input)'));
  }
  const vectors = getBoundaryVectors(taskId);
  assert.strictEqual(vectors.length, 26, `Expected 26 test vectors on ${taskId}`);
  for (const v of vectors) {
    const out1 = JSON.parse(JSON.stringify(t.oracle(structuredClone(v))));
    const out2 = JSON.parse(JSON.stringify(t.oracle(structuredClone(v))));
    assert.deepStrictEqual(out1, out2, `Non-deterministic oracle on ${taskId}`);
  }
  assert.strictEqual(gradeBoundarySubmission(taskId, null, true).mark, 'C');
  assert.strictEqual(gradeBoundarySubmission(taskId, '', false).mark, 'I');
  assert.strictEqual(gradeBoundarySubmission(taskId, 'function solve() { return {}; }', false).mark, 'F');
}

console.log(`Verified 10 boundary/quantization oracles (260 test vectors + exhaustive cross-checks) and planHash=${digest(plan)}.`);
