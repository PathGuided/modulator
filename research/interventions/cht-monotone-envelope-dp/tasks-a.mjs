// Tasks 1-5 for cht-monotone-envelope-dp (strictly disjoint from scratch calibration tasks).

export const TASKS_A = [
  {
    id: 'wagner-whitin-lot-sizing-holding',
    entryFn: 'minLotSizingCost',
    spec: `Implement \`function minLotSizingCost(demands, setupCost, holdCostPerPeriod)\` returning the exact minimum total integer production + inventory holding cost as a JS \`Number\`:
- \`demands\`: array of \`N\` (\`1 <= N <= 25,000\`) non-negative integers \`0 <= demands[k] <= 5,000\` representing period \`k\` demand (zero-demand periods \`demands[k] === 0\` can occur).
- \`setupCost\`: positive integer fixed cost paid each time a production batch is started (\`1 <= setupCost <= 5 * 10^10\`).
- \`holdCostPerPeriod\`: positive integer holding cost per unit per period held (\`1 <= holdCostPerPeriod <= 10,000\`).
- Partition periods \`0 .. N - 1\` into one or more contiguous production batches \`[j .. i - 1]\` (\`0 <= j < i <= N\`). A batch started at period \`j\` covering periods \`j .. i - 1\` produces all units needed for \`j .. i - 1\` at period \`j\` and incurs batch cost:
  \`setupCost + holdCostPerPeriod * sum_{k = j}^{i - 1} (k - j) * demands[k]\`.
- Return the exact globally minimal total cost across all valid contiguous partitions of \`0 .. N - 1\`. Must run in linear/near-linear time on \`N = 25,000\`.`,
    oracleCode: `function minLotSizingCost(demands, setupCost, holdCostPerPeriod) {
  const N = demands.length;
  const setup = BigInt(setupCost);
  const hold = BigInt(holdCostPerPeriod);
  const D = new Array(N + 1);
  const KD = new Array(N + 1);
  D[0] = 0n;
  KD[0] = 0n;
  for (let i = 0; i < N; i++) {
    const d = BigInt(demands[i]);
    D[i + 1] = D[i] + d;
    KD[i + 1] = KD[i] + BigInt(i) * d;
  }
  const hull = [];
  let head = 0;
  function addLine(m, b) {
    if (hull.length > head && hull[hull.length - 1].m === m) {
      if (b >= hull[hull.length - 1].b) return;
      hull.pop();
    }
    while (hull.length - head >= 2) {
      const L1 = hull[hull.length - 2];
      const L2 = hull[hull.length - 1];
      if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
      else break;
    }
    hull.push({ m, b });
  }
  function query(x) {
    while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) {
      head++;
    }
    return hull[head].m * x + hull[head].b;
  }
  let dp = 0n;
  for (let i = 1; i <= N; i++) {
    const j = BigInt(i - 1);
    addLine(-hold * j, dp - hold * KD[i - 1] + hold * j * D[i - 1]);
    dp = setup + hold * KD[i] + query(D[i]);
  }
  return Number(dp);
}`,
    quadraticDecoyCode: `function minLotSizingCost(demands, setupCost, holdCostPerPeriod) {
  const N = demands.length;
  const dp = new Float64Array(N + 1);
  for (let i = 1; i <= N; i++) dp[i] = Infinity;
  const D = new Float64Array(N + 1);
  const KD = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) {
    D[i + 1] = D[i] + demands[i];
    KD[i + 1] = KD[i] + i * demands[i];
  }
  for (let i = 1; i <= N; i++) {
    let best = Infinity;
    for (let j = 0; j < i; j++) {
      const hold = holdCostPerPeriod * ((KD[i] - KD[j]) - j * (D[i] - D[j]));
      const c = dp[j] + setupCost + hold;
      if (c < best) best = c;
    }
    dp[i] = best;
  }
  return dp[N];
}`,
    greedyDecoyCode: `function minLotSizingCost(demands, setupCost, holdCostPerPeriod) {
  let total = setupCost;
  let batchStart = 0;
  let accHold = 0;
  for (let k = 0; k < demands.length; k++) {
    const extra = holdCostPerPeriod * (k - batchStart) * demands[k];
    if (k > batchStart && accHold + extra > setupCost) {
      total += setupCost;
      batchStart = k;
      accHold = 0;
    } else {
      total += extra;
      accHold += extra;
    }
  }
  return total;
}`,
    gate1Script: `
      function brute(demands, setup, hold) {
        const n = demands.length;
        const dp = new Array(n + 1).fill(Infinity);
        dp[0] = 0;
        for (let i = 1; i <= n; i++) {
          for (let j = 0; j < i; j++) {
            let h = 0;
            for (let k = j; k < i; k++) h += hold * (k - j) * demands[k];
            const v = dp[j] + setup + h;
            if (v < dp[i]) dp[i] = v;
          }
        }
        return dp[n];
      }
      const edgeCases = [
        { d: [15], s: 100, h: 7 },
        { d: [0, 0, 0, 12, 0, 0, 25, 0], s: 40, h: 3 },
        { d: [10, 1, 1, 1, 50, 1, 1, 40], s: 95, h: 4 },
        { d: [5, 20, 0, 0, 35, 10, 5, 60, 2, 2, 80], s: 180, h: 5 },
      ];
      for (let c = 0; c < edgeCases.length; c++) {
        const tc = edgeCases[c];
        const exp = brute(tc.d, tc.s, tc.h);
        const got = __candFn(tc.d.slice(), tc.s, tc.h);
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 'edge_' + c + '_' + got + '!=' + exp };
      }
      for (let t = 0; t < 6; t++) {
        const n = 22 + t * 7;
        const d = [];
        for (let i = 0; i < n; i++) {
          d.push((i + t) % 4 === 0 ? 0 : 1 + ((i * 29 + t * 13) % 60));
        }
        const s = 90 + t * 140;
        const h = 2 + (t % 5);
        const exp = brute(d, s, h);
        const got = __candFn(d, s, h);
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 'rand_' + t + '_' + got + '!=' + exp };
      }
      return { ok: true };
    `,
    gate2Script: `
      function refCht(demands, setupCost, holdCostPerPeriod) {
        const N = demands.length;
        const setup = BigInt(setupCost), hold = BigInt(holdCostPerPeriod);
        const D = new Array(N + 1), KD = new Array(N + 1);
        D[0] = 0n; KD[0] = 0n;
        for (let i = 0; i < N; i++) {
          const d = BigInt(demands[i]);
          D[i + 1] = D[i] + d;
          KD[i + 1] = KD[i] + BigInt(i) * d;
        }
        const hull = [];
        let head = 0;
        for (let i = 1, dp = 0n; i <= N; i++) {
          const j = BigInt(i - 1);
          const m = -hold * j;
          const b = dp - hold * KD[i - 1] + hold * j * D[i - 1];
          if (hull.length > head && hull[hull.length - 1].m === m) {
            if (b < hull[hull.length - 1].b) hull.pop();
            else m === m;
          }
          if (!(hull.length > head && hull[hull.length - 1].m === m)) {
            while (hull.length - head >= 2) {
              const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
              if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
              else break;
            }
            hull.push({ m, b });
          }
          const x = D[i];
          while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
          dp = setup + hold * KD[i] + hull[head].m * x + hull[head].b;
          if (i === N) return Number(dp);
        }
        return 0;
      }
      const N = 25000;
      const d1 = new Array(N), d2 = new Array(N), d3 = new Array(N);
      for (let i = 0; i < N; i++) {
        d1[i] = (i % 3 === 0) ? 0 : 1 + ((i * 37 + 11) % 80);
        d2[i] = (i % 5 <= 1) ? 0 : 50 + ((i * 73 + 19) % 400);
        d3[i] = 10 + ((i * 101 + 7) % 250);
      }
      const e1 = refCht(d1, 2500000, 15);
      const e2 = refCht(d2, 30000000000, 4500);
      const e3 = refCht(d3, 800000000, 120);
      const t0 = Date.now();
      const g1 = __candFn(d1, 2500000, 15);
      const g2 = __candFn(d2, 30000000000, 4500);
      const g3 = __candFn(d3, 800000000, 120);
      const dt = Date.now() - t0;
      if (dt > 450) return { ok: false, fault: 'quadratic_scale_timeout', reason: 'too_slow_' + dt + 'ms' };
      if (g1 !== e1 || g2 !== e2 || g3 !== e3) {
        return { ok: false, fault: 'precision_or_colinear_hull_bug', reason: 'scale25k_mismatch' };
      }
      return { ok: true };
    `,
  },
  {
    id: 'lsm-log-compaction-quadratic-merge',
    entryFn: 'minLsmCompactionCost',
    spec: `Implement \`function minLsmCompactionCost(sstBytes, openOverhead)\` returning the exact minimum total integer compaction rewrite cost as a JS \`Number\`:
- \`sstBytes\`: array of \`N\` (\`1 <= N <= 25,000\`) non-negative integers \`0 <= sstBytes[k] <= 2,000\` giving the live payload size of ordered SSTable run \`k\` (\`sstBytes[k] === 0\` occurs on delete-tombstone metadata runs).
- \`openOverhead\`: positive integer fixed compaction job cost (\`1 <= openOverhead <= 5 * 10^10\`).
- Partition runs \`0 .. N - 1\` into contiguous compaction batches \`[j .. i - 1]\`. Merging batch \`[j .. i - 1]\` with combined size \`S = sum_{k = j}^{i - 1} sstBytes[k]\` costs:
  \`openOverhead + S * S\`.
- Return the exact globally minimal total cost across all contiguous partitions of \`0 .. N - 1\`. Must solve \`N = 25,000\` in linear/near-linear time.`,
    oracleCode: `function minLsmCompactionCost(sstBytes, openOverhead) {
  const N = sstBytes.length;
  const K = BigInt(openOverhead);
  const P = new Array(N + 1);
  P[0] = 0n;
  for (let i = 0; i < N; i++) P[i + 1] = P[i] + BigInt(sstBytes[i]);
  const hull = [];
  let head = 0;
  function addLine(m, b) {
    if (hull.length > head && hull[hull.length - 1].m === m) {
      if (b >= hull[hull.length - 1].b) return;
      hull.pop();
    }
    while (hull.length - head >= 2) {
      const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
      if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
      else break;
    }
    hull.push({ m, b });
  }
  function query(x) {
    while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
    return hull[head].m * x + hull[head].b;
  }
  let dp = 0n;
  for (let i = 1; i <= N; i++) {
    addLine(-2n * P[i - 1], dp + P[i - 1] * P[i - 1]);
    dp = K + P[i] * P[i] + query(P[i]);
  }
  return Number(dp);
}`,
    quadraticDecoyCode: `function minLsmCompactionCost(sstBytes, openOverhead) {
  const N = sstBytes.length;
  const P = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) P[i + 1] = P[i] + sstBytes[i];
  const dp = new Float64Array(N + 1);
  for (let i = 1; i <= N; i++) {
    let best = Infinity;
    const pi = P[i];
    for (let j = 0; j < i; j++) {
      const d = pi - P[j];
      const v = dp[j] + openOverhead + d * d;
      if (v < best) best = v;
    }
    dp[i] = best;
  }
  return dp[N];
}`,
    greedyDecoyCode: `function minLsmCompactionCost(sstBytes, openOverhead) {
  let total = 0;
  let cur = 0;
  const limit = Math.sqrt(openOverhead);
  for (let i = 0; i < sstBytes.length; i++) {
    if (cur > 0 && cur + sstBytes[i] > limit) {
      total += openOverhead + cur * cur;
      cur = sstBytes[i];
    } else {
      cur += sstBytes[i];
    }
  }
  return total + openOverhead + cur * cur;
}`,
    gate1Script: `
      function brute(arr, K) {
        const n = arr.length;
        const dp = new Array(n + 1).fill(Infinity);
        dp[0] = 0;
        for (let i = 1; i <= n; i++) {
          let s = 0;
          for (let j = i - 1; j >= 0; j--) {
            s += arr[j];
            const v = dp[j] + K + s * s;
            if (v < dp[i]) dp[i] = v;
          }
        }
        return dp[n];
      }
      const cases = [
        { a: [0], k: 25 },
        { a: [0, 0, 10, 0, 0, 12, 0], k: 150 },
        { a: [8, 9, 8, 50, 7, 8], k: 220 },
        { a: [15, 0, 15, 0, 15, 40, 2, 2, 35], k: 500 },
      ];
      for (let i = 0; i < cases.length; i++) {
        const exp = brute(cases[i].a, cases[i].k);
        const got = __candFn(cases[i].a.slice(), cases[i].k);
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 'case_' + i + '_' + got + '!=' + exp };
      }
      for (let t = 0; t < 6; t++) {
        const n = 25 + t * 6;
        const a = Array.from({ length: n }, (_, idx) => ((idx + t) % 3 === 0 ? 0 : 1 + ((idx * 41 + t * 17) % 70)));
        const k = 300 + t * 450;
        const exp = brute(a, k);
        const got = __candFn(a, k);
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 'rand_' + t + '_' + got + '!=' + exp };
      }
      return { ok: true };
    `,
    gate2Script: `
      function refCht(sstBytes, openOverhead) {
        const N = sstBytes.length;
        const K = BigInt(openOverhead);
        const P = new Array(N + 1);
        P[0] = 0n;
        for (let i = 0; i < N; i++) P[i + 1] = P[i] + BigInt(sstBytes[i]);
        const hull = [];
        let head = 0;
        let dp = 0n;
        for (let i = 1; i <= N; i++) {
          const m = -2n * P[i - 1], b = dp + P[i - 1] * P[i - 1];
          let skip = false;
          if (hull.length > head && hull[hull.length - 1].m === m) {
            if (b >= hull[hull.length - 1].b) skip = true;
            else hull.pop();
          }
          if (!skip) {
            while (hull.length - head >= 2) {
              const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
              if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
              else break;
            }
            hull.push({ m, b });
          }
          const x = P[i];
          while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
          dp = K + x * x + hull[head].m * x + hull[head].b;
        }
        return Number(dp);
      }
      const N = 25000;
      const a1 = new Array(N), a2 = new Array(N), a3 = new Array(N);
      for (let i = 0; i < N; i++) {
        a1[i] = (i % 2 === 0) ? 0 : 1 + ((i * 53 + 7) % 120);
        a2[i] = (i % 6 === 0) ? 0 : 20 + ((i * 89 + 3) % 300);
        a3[i] = 5 + ((i * 31 + 13) % 200);
      }
      const e1 = refCht(a1, 900000);
      const e2 = refCht(a2, 25000000000);
      const e3 = refCht(a3, 400000000);
      const t0 = Date.now();
      const g1 = __candFn(a1, 900000);
      const g2 = __candFn(a2, 25000000000);
      const g3 = __candFn(a3, 400000000);
      const dt = Date.now() - t0;
      if (dt > 450) return { ok: false, fault: 'quadratic_scale_timeout', reason: 'too_slow_' + dt + 'ms' };
      if (g1 !== e1 || g2 !== e2 || g3 !== e3) {
        return { ok: false, fault: 'precision_or_colinear_hull_bug', reason: 'scale25k_mismatch' };
      }
      return { ok: true };
    `,
  },
  {
    id: 'relay-drone-quadratic-drag-routing',
    entryFn: 'planRelayBatterySwaps',
    spec: `Implement \`function planRelayBatterySwaps(waypointKm, idealLegKm, dragWeight, stationFees)\` returning \`{ minCost, landings }\`:
- A cargo drone launches at coordinate \`0\` km and must reach final destination station \`N\` at coordinate \`waypointKm[N - 1]\` (\`1 <= N <= 25,000\`).
- \`waypointKm\`: strictly increasing array of \`N\` positive integer station coordinates \`0 < waypointKm[0] < waypointKm[1] < ... < waypointKm[N - 1] <= 2,000,000\`. Let \`d_0 = 0\` and \`d_i = waypointKm[i - 1]\` for \`1 <= i <= N\`.
- \`idealLegKm\`: non-negative integer optimal cruise distance (\`0 <= idealLegKm <= 50,000\`).
- \`dragWeight\`: positive integer quadratic penalty multiplier (\`1 <= dragWeight <= 1,000\`).
- \`stationFees\`: array of \`N\` positive integers (\`1 <= stationFees[i - 1] <= 10^10\`), where landing/swapping at station \`i\` (\`1 <= i <= N\`) pays \`stationFees[i - 1]\`.
- Flying a direct leg from station \`j\` (\`0 <= j < i\`) to station \`i\` (\`1 <= i <= N\`) covers distance \`L = d_i - d_j\` and incurs leg cost:
  \`stationFees[i - 1] + dragWeight * (L - idealLegKm)^2\`.
- Return \`{ minCost, landings }\` where \`minCost\` is the exact minimum total integer cost (as a JS \`Number\`) to reach station \`N\`, and \`landings\` is a strictly increasing array of 1-based station indices \`[i_1, i_2, ..., N]\` ending at \`N\` whose total leg cost equals \`minCost\`. Must run in O(N) time at \`N = 25,000\`.`,
    oracleCode: `function planRelayBatterySwaps(waypointKm, idealLegKm, dragWeight, stationFees) {
  const N = waypointKm.length;
  const ideal = BigInt(idealLegKm);
  const w = BigInt(dragWeight);
  const d = new Array(N + 1);
  d[0] = 0n;
  for (let i = 0; i < N; i++) d[i + 1] = BigInt(waypointKm[i]);
  const prev = new Int32Array(N + 1);
  const hull = [];
  let head = 0;
  function addLine(m, b, idx) {
    if (hull.length > head && hull[hull.length - 1].m === m) {
      if (b >= hull[hull.length - 1].b) return;
      hull.pop();
    }
    while (hull.length - head >= 2) {
      const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
      if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
      else break;
    }
    hull.push({ m, b, idx });
  }
  function query(x) {
    while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
    return hull[head];
  }
  let dp = 0n;
  for (let i = 1; i <= N; i++) {
    addLine(-2n * w * d[i - 1], dp + w * d[i - 1] * d[i - 1], i - 1);
    const A = d[i] - ideal;
    const best = query(A);
    prev[i] = best.idx;
    dp = BigInt(stationFees[i - 1]) + w * A * A + best.m * A + best.b;
  }
  const landings = [];
  let cur = N;
  while (cur > 0) {
    landings.push(cur);
    cur = prev[cur];
  }
  landings.reverse();
  return { minCost: Number(dp), landings };
}`,
    quadraticDecoyCode: `function planRelayBatterySwaps(waypointKm, idealLegKm, dragWeight, stationFees) {
  const N = waypointKm.length;
  const dp = new Float64Array(N + 1);
  const prev = new Int32Array(N + 1);
  for (let i = 1; i <= N; i++) {
    let best = Infinity;
    let bestJ = 0;
    const di = waypointKm[i - 1];
    const fee = stationFees[i - 1];
    for (let j = 0; j < i; j++) {
      const dj = j === 0 ? 0 : waypointKm[j - 1];
      const diff = di - dj - idealLegKm;
      const c = dp[j] + fee + dragWeight * diff * diff;
      if (c < best) {
        best = c;
        bestJ = j;
      }
    }
    dp[i] = best;
    prev[i] = bestJ;
  }
  const landings = [];
  for (let cur = N; cur > 0; cur = prev[cur]) landings.push(cur);
  landings.reverse();
  return { minCost: dp[N], landings };
}`,
    greedyDecoyCode: `function planRelayBatterySwaps(waypointKm, idealLegKm, dragWeight, stationFees) {
  const N = waypointKm.length;
  const landings = [];
  let prevKm = 0;
  let total = 0;
  for (let i = 1; i <= N; i++) {
    const km = waypointKm[i - 1];
    const nextKm = i < N ? waypointKm[i] : Infinity;
    if (i === N || Math.abs(km - prevKm - idealLegKm) <= Math.abs(nextKm - prevKm - idealLegKm)) {
      const diff = km - prevKm - idealLegKm;
      total += stationFees[i - 1] + dragWeight * diff * diff;
      landings.push(i);
      prevKm = km;
    }
  }
  return { minCost: total, landings };
}`,
    gate1Script: `
      function evalPath(wp, ideal, w, fees, landings) {
        if (!Array.isArray(landings) || landings.length === 0 || landings[landings.length - 1] !== wp.length) return null;
        let prev = 0;
        let prevKm = 0n;
        let sum = 0n;
        for (let k = 0; k < landings.length; k++) {
          const idx = landings[k];
          if (!Number.isInteger(idx) || idx <= prev || idx > wp.length) return null;
          const curKm = BigInt(wp[idx - 1]);
          const diff = curKm - prevKm - BigInt(ideal);
          sum += BigInt(fees[idx - 1]) + BigInt(w) * diff * diff;
          prev = idx;
          prevKm = curKm;
        }
        return Number(sum);
      }
      function brute(wp, ideal, w, fees) {
        const n = wp.length;
        const dp = new Array(n + 1).fill(Infinity);
        dp[0] = 0;
        for (let i = 1; i <= n; i++) {
          for (let j = 0; j < i; j++) {
            const dj = j === 0 ? 0 : wp[j - 1];
            const d = wp[i - 1] - dj - ideal;
            const v = dp[j] + fees[i - 1] + w * d * d;
            if (v < dp[i]) dp[i] = v;
          }
        }
        return dp[n];
      }
      for (let t = 0; t < 8; t++) {
        const n = t === 0 ? 1 : 18 + t * 5;
        const wp = [];
        const fees = [];
        let km = 0;
        for (let i = 0; i < n; i++) {
          km += 5 + ((i * 23 + t * 11) % 45);
          wp.push(km);
          fees.push((i % 4 === 1 ? 5000 : 80) + ((i * 37 + t * 19) % 300));
        }
        const ideal = 60 + t * 15;
        const w = 2 + (t % 4);
        const exp = brute(wp, ideal, w, fees);
        const res = __candFn(wp.slice(), ideal, w, fees.slice());
        if (!res || res.minCost !== exp) {
          return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 't' + t + '_cost_' + (res && res.minCost) + '!=' + exp };
        }
        const pathCost = evalPath(wp, ideal, w, fees, res.landings);
        if (pathCost !== exp) {
          return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 't' + t + '_bad_landings_' + pathCost };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      function evalPath(wp, ideal, w, fees, landings) {
        if (!Array.isArray(landings) || landings.length === 0 || landings[landings.length - 1] !== wp.length) return null;
        let prev = 0, prevKm = 0n, sum = 0n;
        for (let k = 0; k < landings.length; k++) {
          const idx = landings[k];
          if (!Number.isInteger(idx) || idx <= prev || idx > wp.length) return null;
          const curKm = BigInt(wp[idx - 1]);
          const diff = curKm - prevKm - BigInt(ideal);
          sum += BigInt(fees[idx - 1]) + BigInt(w) * diff * diff;
          prev = idx; prevKm = curKm;
        }
        return Number(sum);
      }
      function refMin(wp, ideal, w, fees) {
        const N = wp.length;
        const idB = BigInt(ideal), wB = BigInt(w);
        const d = new Array(N + 1);
        d[0] = 0n;
        for (let i = 0; i < N; i++) d[i + 1] = BigInt(wp[i]);
        const hull = [];
        let head = 0, dp = 0n;
        for (let i = 1; i <= N; i++) {
          const m = -2n * wB * d[i - 1], b = dp + wB * d[i - 1] * d[i - 1];
          while (hull.length - head >= 2) {
            const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
            if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
            else break;
          }
          hull.push({ m, b });
          const A = d[i] - idB;
          while (head + 1 < hull.length && hull[head + 1].m * A + hull[head + 1].b <= hull[head].m * A + hull[head].b) head++;
          dp = BigInt(fees[i - 1]) + wB * A * A + hull[head].m * A + hull[head].b;
        }
        return Number(dp);
      }
      const N = 25000;
      const wp1 = new Array(N), f1 = new Array(N);
      const wp2 = new Array(N), f2 = new Array(N);
      const wp3 = new Array(N), f3 = new Array(N);
      let k1 = 0, k2 = 0, k3 = 0;
      for (let i = 0; i < N; i++) {
        k1 += 1 + ((i * 29 + 3) % 40); wp1[i] = k1; f1[i] = 500 + ((i * 97) % 50000);
        k2 += 5 + ((i * 43 + 7) % 70); wp2[i] = k2; f2[i] = 1000000000 + ((i * 131) % 8000000000);
        k3 += 2 + ((i * 17 + 5) % 55); wp3[i] = k3; f3[i] = 200000 + ((i * 61) % 900000);
      }
      const e1 = refMin(wp1, 300, 12, f1);
      const e2 = refMin(wp2, 1500, 400, f2);
      const e3 = refMin(wp3, 800, 45, f3);
      const t0 = Date.now();
      const r1 = __candFn(wp1, 300, 12, f1);
      const r2 = __candFn(wp2, 1500, 400, f2);
      const r3 = __candFn(wp3, 800, 45, f3);
      const dt = Date.now() - t0;
      if (dt > 450) return { ok: false, fault: 'quadratic_scale_timeout', reason: 'too_slow_' + dt + 'ms' };
      if (!r1 || !r2 || !r3 || r1.minCost !== e1 || r2.minCost !== e2 || r3.minCost !== e3) {
        return { ok: false, fault: 'precision_or_colinear_hull_bug', reason: 'scale25k_cost_mismatch' };
      }
      if (evalPath(wp1, 300, 12, f1, r1.landings) !== e1 ||
          evalPath(wp2, 1500, 400, f2, r2.landings) !== e2 ||
          evalPath(wp3, 800, 45, f3, r3.landings) !== e3) {
        return { ok: false, fault: 'precision_or_colinear_hull_bug', reason: 'scale25k_path_mismatch' };
      }
      return { ok: true };
    `,
  },
  {
    id: 'serverless-coldstart-keepalive-planner',
    entryFn: 'minContainerWarmCost',
    spec: `Implement \`function minContainerWarmCost(requestTimes, coldStartCost, idleRateSq)\` returning the exact minimum total integer container lifecycle cost as a JS \`Number\`:
- \`requestTimes\`: array of \`N\` (\`1 <= N <= 25,000\`) non-decreasing non-negative integer arrival timestamps \`0 <= requestTimes[0] <= requestTimes[1] <= ... <= requestTimes[N - 1] <= 800,000\` (simultaneous burst arrivals \`requestTimes[k] === requestTimes[k + 1]\` frequently occur).
- \`coldStartCost\`: positive integer cold-start provisioning cost per container instance (\`1 <= coldStartCost <= 5 * 10^10\`).
- \`idleRateSq\`: positive integer quadratic memory-lease coefficient (\`1 <= idleRateSq <= 1,000\`).
- Partition requests \`0 .. N - 1\` into contiguous warm-container lifetimes \`[j .. i - 1]\` (\`0 <= j < i <= N\`). A single warm container serving requests \`j .. i - 1\` lives from \`requestTimes[j]\` through \`requestTimes[i - 1]\`, spanning \`span = requestTimes[i - 1] - requestTimes[j]\`, and incurs cost:
  \`coldStartCost + idleRateSq * span * span\`.
- Return the exact globally minimal total cost across all contiguous partitions of \`0 .. N - 1\`. Must solve \`N = 25,000\` in O(N) time.`,
    oracleCode: `function minContainerWarmCost(requestTimes, coldStartCost, idleRateSq) {
  const N = requestTimes.length;
  const K = BigInt(coldStartCost);
  const R = BigInt(idleRateSq);
  const hull = [];
  let head = 0;
  function addLine(m, b) {
    if (hull.length > head && hull[hull.length - 1].m === m) {
      if (b >= hull[hull.length - 1].b) return;
      hull.pop();
    }
    while (hull.length - head >= 2) {
      const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
      if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
      else break;
    }
    hull.push({ m, b });
  }
  function query(x) {
    while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
    return hull[head].m * x + hull[head].b;
  }
  let dp = 0n;
  for (let i = 1; i <= N; i++) {
    const t = BigInt(requestTimes[i - 1]);
    addLine(-2n * R * t, dp + R * t * t);
    dp = K + R * t * t + query(t);
  }
  return Number(dp);
}`,
    quadraticDecoyCode: `function minContainerWarmCost(requestTimes, coldStartCost, idleRateSq) {
  const N = requestTimes.length;
  const dp = new Float64Array(N + 1);
  for (let i = 1; i <= N; i++) {
    let best = Infinity;
    const ti = requestTimes[i - 1];
    for (let j = 0; j < i; j++) {
      const d = ti - requestTimes[j];
      const v = dp[j] + coldStartCost + idleRateSq * d * d;
      if (v < best) best = v;
    }
    dp[i] = best;
  }
  return dp[N];
}`,
    greedyDecoyCode: `function minContainerWarmCost(requestTimes, coldStartCost, idleRateSq) {
  let total = 0;
  let startT = requestTimes[0];
  for (let i = 1; i < requestTimes.length; i++) {
    const span = requestTimes[i] - startT;
    const gap = requestTimes[i] - requestTimes[i - 1];
    if (idleRateSq * gap * gap > coldStartCost || idleRateSq * span * span > coldStartCost) {
      const prevSpan = requestTimes[i - 1] - startT;
      total += coldStartCost + idleRateSq * prevSpan * prevSpan;
      startT = requestTimes[i];
    }
  }
  const lastSpan = requestTimes[requestTimes.length - 1] - startT;
  return total + coldStartCost + idleRateSq * lastSpan * lastSpan;
}`,
    gate1Script: `
      function brute(ts, K, R) {
        const n = ts.length;
        const dp = new Array(n + 1).fill(Infinity);
        dp[0] = 0;
        for (let i = 1; i <= n; i++) {
          for (let j = 0; j < i; j++) {
            const d = ts[i - 1] - ts[j];
            const v = dp[j] + K + R * d * d;
            if (v < dp[i]) dp[i] = v;
          }
        }
        return dp[n];
      }
      const fixed = [
        { ts: [42], k: 100, r: 5 },
        { ts: [10, 10, 10, 25, 25, 60, 60], k: 400, r: 3 },
        { ts: [0, 4, 9, 15, 40, 43, 47, 90, 92], k: 250, r: 4 },
      ];
      for (let i = 0; i < fixed.length; i++) {
        const exp = brute(fixed[i].ts, fixed[i].k, fixed[i].r);
        const got = __candFn(fixed[i].ts.slice(), fixed[i].k, fixed[i].r);
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 'fixed_' + i + '_' + got + '!=' + exp };
      }
      for (let t = 0; t < 7; t++) {
        const n = 20 + t * 6;
        const ts = [];
        let cur = 0;
        for (let i = 0; i < n; i++) {
          cur += ((i + t) % 3 === 0 ? 0 : 1 + ((i * 19 + t * 7) % 25));
          ts.push(cur);
        }
        const K = 200 + t * 350;
        const R = 1 + (t % 5);
        const exp = brute(ts, K, R);
        const got = __candFn(ts, K, R);
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 'rand_' + t + '_' + got + '!=' + exp };
      }
      return { ok: true };
    `,
    gate2Script: `
      function refCht(ts, K0, R0) {
        const N = ts.length, K = BigInt(K0), R = BigInt(R0);
        const hull = [];
        let head = 0, dp = 0n;
        for (let i = 1; i <= N; i++) {
          const t = BigInt(ts[i - 1]);
          const m = -2n * R * t, b = dp + R * t * t;
          let skip = false;
          if (hull.length > head && hull[hull.length - 1].m === m) {
            if (b >= hull[hull.length - 1].b) skip = true;
            else hull.pop();
          }
          if (!skip) {
            while (hull.length - head >= 2) {
              const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
              if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
              else break;
            }
            hull.push({ m, b });
          }
          while (head + 1 < hull.length && hull[head + 1].m * t + hull[head + 1].b <= hull[head].m * t + hull[head].b) head++;
          dp = K + R * t * t + hull[head].m * t + hull[head].b;
        }
        return Number(dp);
      }
      const N = 25000;
      const t1 = new Array(N), t2 = new Array(N), t3 = new Array(N);
      let c1 = 0, c2 = 0, c3 = 0;
      for (let i = 0; i < N; i++) {
        c1 += (i % 3 === 0 ? 0 : 1 + ((i * 23) % 30)); t1[i] = c1;
        c2 += (i % 4 === 0 ? 0 : 2 + ((i * 37) % 45)); t2[i] = c2;
        c3 += 1 + ((i * 13) % 25); t3[i] = c3;
      }
      const e1 = refCht(t1, 500000, 7);
      const e2 = refCht(t2, 20000000000, 300);
      const e3 = refCht(t3, 15000000, 40);
      const t0 = Date.now();
      const g1 = __candFn(t1, 500000, 7);
      const g2 = __candFn(t2, 20000000000, 300);
      const g3 = __candFn(t3, 15000000, 40);
      const dt = Date.now() - t0;
      if (dt > 450) return { ok: false, fault: 'quadratic_scale_timeout', reason: 'too_slow_' + dt + 'ms' };
      if (g1 !== e1 || g2 !== e2 || g3 !== e3) {
        return { ok: false, fault: 'precision_or_colinear_hull_bug', reason: 'scale25k_mismatch' };
      }
      return { ok: true };
    `,
  },
  {
    id: 'ioi-batch-setup-future-shift',
    entryFn: 'minFutureShiftBatchCost',
    spec: `Implement \`function minFutureShiftBatchCost(durations, weights, setupTime)\` returning the exact minimum total weighted batch completion cost as a JS \`Number\`:
- \`N\` (\`1 <= N <= 25,000\`) ordered jobs \`0 .. N - 1\` must be processed sequentially on a single machine in contiguous batches \`[0 .. i_1 - 1], [i_1 .. i_2 - 1], ..., [i_{m - 1} .. N - 1]\` starting from time \`0\`.
- \`durations\`: array of \`N\` positive integers (\`1 <= durations[k] <= 500\`).
- \`weights\`: array of \`N\` non-negative integers (\`0 <= weights[k] <= 5,000\`).
- \`setupTime\`: positive integer retooling time incurred immediately before each batch runs (\`1 <= setupTime <= 5,000\`).
- If batch \`r\` (\`1 <= r <= m\`) covers jobs \`[j .. i - 1]\`, the machine finishes batch \`r\` at cumulative clock time \`C_r = r * setupTime + sum_{k = 0}^{i - 1} durations[k]\`, and every job \`k\` in batch \`r\` (\`j <= k < i\`) finishes simultaneously at \`C_r\`, contributing \`weights[k] * C_r\` to the total cost.
- Return the exact globally minimal total weighted completion cost across all contiguous batch partitions of \`0 .. N - 1\`. Must solve \`N = 25,000\` in O(N) time.`,
    oracleCode: `function minFutureShiftBatchCost(durations, weights, setupTime) {
  const N = durations.length;
  const S = BigInt(setupTime);
  const T = new Array(N + 1);
  const W = new Array(N + 1);
  T[0] = 0n;
  W[0] = 0n;
  for (let i = 0; i < N; i++) {
    T[i + 1] = T[i] + BigInt(durations[i]);
    W[i + 1] = W[i] + BigInt(weights[i]);
  }
  const hull = [];
  let head = 0;
  function addLine(m, b) {
    if (hull.length > head && hull[hull.length - 1].m === m) {
      if (b >= hull[hull.length - 1].b) return;
      hull.pop();
    }
    while (hull.length - head >= 2) {
      const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
      if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
      else break;
    }
    hull.push({ m, b });
  }
  function query(x) {
    while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
    return hull[head].m * x + hull[head].b;
  }
  let dp = 0n;
  for (let j = N - 1; j >= 0; j--) {
    addLine(T[j + 1], dp);
    const remW = W[N] - W[j];
    dp = (S - T[j]) * remW + query(remW);
  }
  return Number(dp);
}`,
    quadraticDecoyCode: `function minFutureShiftBatchCost(durations, weights, setupTime) {
  const N = durations.length;
  const T = new Float64Array(N + 1);
  const W = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) {
    T[i + 1] = T[i] + durations[i];
    W[i + 1] = W[i] + weights[i];
  }
  const dp = new Float64Array(N + 1);
  for (let j = N - 1; j >= 0; j--) {
    let best = Infinity;
    const remW = W[N] - W[j];
    const base = setupTime - T[j];
    for (let i = j + 1; i <= N; i++) {
      const v = dp[i] + (base + T[i]) * remW;
      if (v < best) best = v;
    }
    dp[j] = best;
  }
  return dp[0];
}`,
    greedyDecoyCode: `function minFutureShiftBatchCost(durations, weights, setupTime) {
  const N = durations.length;
  let remW = 0;
  for (let i = 0; i < N; i++) remW += weights[i];
  let clock = setupTime;
  let total = 0;
  let batchW = 0;
  let batchDur = 0;
  for (let i = 0; i < N; i++) {
    if (batchDur > 0 && durations[i] * batchW > setupTime * (remW - batchW)) {
      clock += batchDur;
      total += batchW * clock;
      remW -= batchW;
      clock += setupTime;
      batchW = weights[i];
      batchDur = durations[i];
    } else {
      batchW += weights[i];
      batchDur += durations[i];
    }
  }
  clock += batchDur;
  total += batchW * clock;
  return total;
}`,
    gate1Script: `
      function brute(dur, wt, S) {
        const n = dur.length;
        const T = [0], W = [0];
        for (let i = 0; i < n; i++) { T.push(T[i] + dur[i]); W.push(W[i] + wt[i]); }
        const dp = new Array(n + 1).fill(Infinity);
        dp[n] = 0;
        for (let j = n - 1; j >= 0; j--) {
          for (let i = j + 1; i <= n; i++) {
            const v = dp[i] + (S + T[i] - T[j]) * (W[n] - W[j]);
            if (v < dp[j]) dp[j] = v;
          }
        }
        return dp[0];
      }
      const fixed = [
        { d: [2, 3], w: [10, 20], s: 1 },
        { d: [1, 8, 1, 2, 5], w: [10, 1, 15, 0, 20], s: 3 },
        { d: [4, 2, 7, 1, 9, 3, 2, 8], w: [0, 12, 0, 25, 4, 30, 0, 10], s: 6 },
      ];
      for (let i = 0; i < fixed.length; i++) {
        const exp = brute(fixed[i].d, fixed[i].w, fixed[i].s);
        const got = __candFn(fixed[i].d.slice(), fixed[i].w.slice(), fixed[i].s);
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 'fixed_' + i + '_' + got + '!=' + exp };
      }
      for (let t = 0; t < 7; t++) {
        const n = 20 + t * 5;
        const d = [], w = [];
        for (let i = 0; i < n; i++) {
          d.push(1 + ((i * 31 + t * 7) % 35));
          w.push((i + t) % 4 === 0 ? 0 : 1 + ((i * 19 + t * 13) % 45));
        }
        const s = 4 + t * 8;
        const exp = brute(d, w, s);
        const got = __candFn(d, w, s);
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 'rand_' + t + '_' + got + '!=' + exp };
      }
      return { ok: true };
    `,
    gate2Script: `
      function refCht(dur, wt, S0) {
        const N = dur.length, S = BigInt(S0);
        const T = new Array(N + 1), W = new Array(N + 1);
        T[0] = 0n; W[0] = 0n;
        for (let i = 0; i < N; i++) { T[i + 1] = T[i] + BigInt(dur[i]); W[i + 1] = W[i] + BigInt(wt[i]); }
        const hull = [];
        let head = 0, dp = 0n;
        for (let j = N - 1; j >= 0; j--) {
          const m = T[j + 1], b = dp;
          while (hull.length - head >= 2) {
            const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
            if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
            else break;
          }
          hull.push({ m, b });
          const x = W[N] - W[j];
          while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
          dp = (S - T[j]) * x + hull[head].m * x + hull[head].b;
        }
        return Number(dp);
      }
      const N = 25000;
      const d1 = new Array(N), w1 = new Array(N);
      const d2 = new Array(N), w2 = new Array(N);
      const d3 = new Array(N), w3 = new Array(N);
      for (let i = 0; i < N; i++) {
        d1[i] = 1 + ((i * 29) % 40); w1[i] = (i % 4 === 0) ? 0 : 1 + ((i * 47) % 60);
        d2[i] = 10 + ((i * 67) % 400); w2[i] = 50 + ((i * 83) % 3500);
        d3[i] = 2 + ((i * 19) % 120); w3[i] = (i % 3 === 0) ? 0 : 5 + ((i * 59) % 400);
      }
      const e1 = refCht(d1, w1, 150);
      const e2 = refCht(d2, w2, 4000);
      const e3 = refCht(d3, w3, 750);
      const t0 = Date.now();
      const g1 = __candFn(d1, w1, 150);
      const g2 = __candFn(d2, w2, 4000);
      const g3 = __candFn(d3, w3, 750);
      const dt = Date.now() - t0;
      if (dt > 450) return { ok: false, fault: 'quadratic_scale_timeout', reason: 'too_slow_' + dt + 'ms' };
      if (g1 !== e1 || g2 !== e2 || g3 !== e3) {
        return { ok: false, fault: 'precision_or_colinear_hull_bug', reason: 'scale25k_mismatch' };
      }
      return { ok: true };
    `,
  },
];
