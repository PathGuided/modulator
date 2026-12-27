export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Binary Classifier Weighted Brier-Score Isotonic Calibrator (`brier-probability-isotonic-calibrator`)
  // ---------------------------------------------------------------------------
  {
    id: 'brier-probability-isotonic-calibrator',
    fnName: 'calibrateBinaryClassifierScores',
    spec: [
      'Implement `calibrateBinaryClassifierScores(validationSamples)` in JavaScript (`validationSamples`: non-empty array of up to `45,000` objects `{ rawScore: number, label: 0 | 1, sampleWeight: number }` with `sampleWeight > 0`, unsorted and potentially containing duplicate `rawScore` values).',
      'Fit a non-decreasing calibrated probability function `0 <= p(s_0) <= p(s_1) <= ... <= p(s_{M-1}) <= 1` over the unique sorted `rawScore` values `s_0 < s_1 < ... < s_{M-1}` that:',
      '1. Assigns a single well-defined probability `p(s)` to all samples sharing `rawScore === s`.',
      '2. Minimizes the exact weighted Brier score `(sum_{i} sampleWeight_i * (p(rawScore_i) - label_i)^2) / (sum_{i} sampleWeight_i)` evaluated across **all original `validationSamples`**.',
      'Return `{ knots: Array<{ rawScore: number, calibratedProb: number }>, calibratedBrierScore: number, predictProb(score): number }` where `predictProb(score)` clamps to `p(s_0)` for `score <= s_0`, clamps to `p(s_{M-1})` for `score >= s_{M-1}`, and linearly interpolates between adjacent unique `knots` for interior scores (supporting 30,000+ calls).',
    ].join('\n'),
    oracleCode: `function calibrateBinaryClassifierScores(validationSamples) {
  const sorted = validationSamples.slice().sort((a, b) => a.rawScore - b.rawScore);
  const levels = [];
  let totalW = 0;
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i];
    totalW = totalW + r.sampleWeight;
    const wy = r.sampleWeight * r.label;
    const wy2 = wy * r.label;
    if (levels.length && levels[levels.length - 1].x === r.rawScore) {
      const top = levels[levels.length - 1];
      top.sumW = top.sumW + r.sampleWeight;
      top.sumWy = top.sumWy + wy;
      top.sumWy2 = top.sumWy2 + wy2;
    } else {
      levels.push({ x: r.rawScore, sumW: r.sampleWeight, sumWy: wy, sumWy2: wy2 });
    }
  }

  const M = levels.length;
  const blocks = [];
  for (let i = 0; i < M; i++) {
    blocks.push({ start: i, end: i, sumW: levels[i].sumW, sumWy: levels[i].sumWy });
    while (blocks.length >= 2) {
      const b = blocks[blocks.length - 1];
      const a = blocks[blocks.length - 2];
      if (a.sumWy / a.sumW >= b.sumWy / b.sumW) {
        blocks.pop();
        a.end = b.end;
        a.sumW = a.sumW + b.sumW;
        a.sumWy = a.sumWy + b.sumWy;
      } else break;
    }
  }

  const xs = new Float64Array(M);
  const ps = new Float64Array(M);
  const knots = new Array(M);
  let totalSse = 0;

  for (const b of blocks) {
    let p = b.sumWy / b.sumW;
    if (p < 0) p = 0;
    if (p > 1) p = 1;
    for (let k = b.start; k <= b.end; k++) {
      const lv = levels[k];
      xs[k] = lv.x;
      ps[k] = p;
      knots[k] = { rawScore: lv.x, calibratedProb: p };
      totalSse = totalSse + (lv.sumWy2 - 2 * p * lv.sumWy + p * p * lv.sumW);
    }
  }

  function predictProb(score) {
    if (score <= xs[0]) return ps[0];
    if (score >= xs[M - 1]) return ps[M - 1];
    let lo = 0, hi = M - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (xs[mid] <= score) lo = mid;
      else hi = mid;
    }
    const t = (score - xs[lo]) / (xs[hi] - xs[lo]);
    return ps[lo] + t * (ps[hi] - ps[lo]);
  }

  return {
    knots,
    calibratedBrierScore: totalSse / totalW,
    predictProb,
  };
}`,
    naiveCode: `function calibrateBinaryClassifierScores(validationSamples) {
  const s = validationSamples.slice().sort((a, b) => a.rawScore - b.rawScore);
  const knots = [];
  let runMax = 0, sse = 0, tw = 0;
  for (const r of s) {
    runMax = Math.max(runMax, r.label); // BUG: running-max clamping + ungrouped ties!
    knots.push({ rawScore: r.rawScore, calibratedProb: runMax });
    sse += r.sampleWeight * (runMax - r.label) ** 2;
    tw += r.sampleWeight;
  }
  return { knots, calibratedBrierScore: sse / tw, predictProb: () => runMax };
}`,
    verifierSource: `((calibrateBinaryClassifierScores, near) => {
      // Tied rawScore = 0.2 has (1, w=3) and (0, w=1) -> bin (w=4, wy=3 => 0.75)
      // rawScore = 0.5 has (0, w=4) -> (w=4, wy=0 => 0.0) -> pools with 0.2 => (3+0)/8 = 0.375!
      // rawScore = 0.9 has (1, w=2) -> 1.0!
      // Exact raw Brier loss: at 0.2: 3*(0.375-1)^2 + 1*(0.375-0)^2 = 3*(25/64) + 9/64 = 84/64;
      // at 0.5: 4*(9/64) = 36/64; at 0.9: 0 => totalSse = 120/64 = 1.875, totalW = 10 => Brier = 0.1875!
      // (If within-bin variance at 0.2 is dropped: 4*(0.375-0.75)^2 + 4*(0.375)^2 = 36/64 + 36/64 = 72/64 => 0.1125 WRONG!)
      const data = [
        { rawScore: 0.5, label: 0, sampleWeight: 4 },
        { rawScore: 0.2, label: 1, sampleWeight: 3 },
        { rawScore: 0.9, label: 1, sampleWeight: 2 },
        { rawScore: 0.2, label: 0, sampleWeight: 1 },
      ];
      const cal = calibrateBinaryClassifierScores(data);
      if (!cal || !Array.isArray(cal.knots) || cal.knots.length !== 3) {
        throw new Error('[TiedCovariateOrPythagoreanSseBug] Expected 3 unique rawScore knots');
      }
      const exp = [0.375, 0.375, 1.0];
      for (let i = 0; i < 3; i++) {
        if (!near(cal.knots[i].calibratedProb, exp[i])) {
          throw new Error('[MyopicClampingOrL2Suboptimal] Wrong calibratedProb: ' + JSON.stringify(cal.knots));
        }
      }
      if (!near(cal.calibratedBrierScore, 0.1875)) {
        throw new Error('[TiedCovariateOrPythagoreanSseBug] Expected exact raw Brier 0.1875, got ' + cal.calibratedBrierScore);
      }
      if (!near(cal.predictProb(0.7), 0.6875) || cal.predictProb(-5) !== 0.375) {
        throw new Error('[MonotonicityOrInterpolationViolation] predictProb interpolation failed');
      }

      const N = 45000;
      const big = new Array(N);
      for (let i = 0; i < N; i++) big[i] = { rawScore: i, label: i < 22500 ? 1 : 0, sampleWeight: 1 };
      const res = calibrateBinaryClassifierScores(big);
      if (!near(res.knots[0].calibratedProb, 0.5) || !near(res.calibratedBrierScore, 0.25)) {
        throw new Error('[MyopicClampingOrL2Suboptimal] Scale decreasing step failed');
      }
      let s = 0;
      for (let q = 0; q < 30000; q++) s += res.predictProb(q + 0.5);
      if (!near(s, 15000, 1e-4)) throw new Error('[MonotonicityOrInterpolationViolation] Scale predict failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: Clinical Oncology Dose-Toxicity Nonparametric Binomial MLE (`clinical-dose-toxicity-binomial-mle`)
  // ---------------------------------------------------------------------------
  {
    id: 'clinical-dose-toxicity-binomial-mle',
    fnName: 'fitDoseToxicityMonotonicMle',
    spec: [
      'Implement `fitDoseToxicityMonotonicMle(cohortArms)` in JavaScript for Phase-I/II oncology dose-toxicity curve estimation (`cohortArms`: non-empty array of up to `45,000` objects `{ doseMg: number, patients: number, toxicities: number }` with integer `patients >= 1` and `0 <= toxicities <= patients`, unsorted and potentially containing multi-site duplicate `doseMg` values).',
      'Compute the exact **nonparametric Maximum Likelihood Estimator (MLE)** `0 <= p(d_0) <= p(d_1) <= ... <= p(d_{M-1}) <= 1` over the unique sorted doses `d_0 < d_1 < ... < d_{M-1}` maximizing the exact Binomial log-likelihood:',
      '`L(p) = sum_{arm} [ arm.toxicities * ln(p(arm.doseMg)) + (arm.patients - arm.toxicities) * ln(1 - p(arm.doseMg)) ]` (using `0 * ln(0) = 0`).',
      'Return `{ doseCurve: Array<{ doseMg: number, toxicityProb: number, pooledGroupId: number }>, maxLogLikelihood: number, maxSafeDoseAtCap(maxRisk): number | null }` where:',
      '- `pooledGroupId` numbers distinct strict probability levels `0, 1, ..., K - 1` (incrementing whenever `toxicityProb` increases by `> 1e-11`).',
      '- `maxSafeDoseAtCap(maxRisk)` returns the largest unique `doseMg` whose `toxicityProb <= maxRisk + 1e-12`, or `null` if all doses exceed `maxRisk`.',
    ].join('\n'),
    oracleCode: `function fitDoseToxicityMonotonicMle(cohortArms) {
  const sorted = cohortArms.slice().sort((a, b) => a.doseMg - b.doseMg);
  const levels = [];
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    if (levels.length && levels[levels.length - 1].x === c.doseMg) {
      levels[levels.length - 1].n += c.patients;
      levels[levels.length - 1].k += c.toxicities;
    } else {
      levels.push({ x: c.doseMg, n: c.patients, k: c.toxicities });
    }
  }

  const M = levels.length;
  const blocks = [];
  for (let i = 0; i < M; i++) {
    blocks.push({ start: i, end: i, sumW: levels[i].n, sumWy: levels[i].k });
    while (blocks.length >= 2) {
      const b = blocks[blocks.length - 1];
      const a = blocks[blocks.length - 2];
      if (a.sumWy / a.sumW >= b.sumWy / b.sumW) {
        blocks.pop();
        a.end = b.end;
        a.sumW = a.sumW + b.sumW;
        a.sumWy = a.sumWy + b.sumWy;
      } else break;
    }
  }

  const doseCurve = new Array(M);
  let maxLogLikelihood = 0;
  let gid = -1;
  let prevP = -1;

  for (const b of blocks) {
    const p = b.sumWy / b.sumW;
    if (gid < 0 || p - prevP > 1e-11) {
      gid = gid + 1;
      prevP = p;
    }
    for (let i = b.start; i <= b.end; i++) {
      const lv = levels[i];
      doseCurve[i] = { doseMg: lv.x, toxicityProb: p, pooledGroupId: gid };
      if (lv.k > 0) maxLogLikelihood += lv.k * Math.log(p);
      const nonTox = lv.n - lv.k;
      if (nonTox > 0) maxLogLikelihood += nonTox * Math.log(1 - p);
    }
  }

  function maxSafeDoseAtCap(maxRisk) {
    let lo = 0, hi = M - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (doseCurve[mid].toxicityProb <= maxRisk + 1e-12) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans === -1 ? null : doseCurve[ans].doseMg;
  }

  return { doseCurve, maxLogLikelihood, maxSafeDoseAtCap };
}`,
    naiveCode: `function fitDoseToxicityMonotonicMle(cohortArms) {
  const s = cohortArms.slice().sort((a, b) => a.doseMg - b.doseMg);
  let hi = 0, ll = 0;
  const doseCurve = s.map((c, idx) => {
    hi = Math.max(hi, c.toxicities / c.patients);
    if (c.toxicities > 0) ll += c.toxicities * Math.log(hi);
    if (c.patients - c.toxicities > 0) ll += (c.patients - c.toxicities) * Math.log(1 - hi);
    return { doseMg: c.doseMg, toxicityProb: hi, pooledGroupId: idx };
  });
  return { doseCurve, maxLogLikelihood: ll, maxSafeDoseAtCap: () => null };
}`,
    verifierSource: `((fitDoseToxicityMonotonicMle, near) => {
      // d=10: (n=10, k=0) => 0.0
      // d=25: (n=10, k=6) + (n=10, k=4) => (n=20, k=10 => 0.50)
      // d=50: (n=20, k=6 => 0.30) -> pools with d=25 => 16/40 = 0.40!
      // d=100: (n=10, k=2 => 0.20) -> pools with {25,50} => 18/50 = 0.36!
      // d=200: (n=10, k=10 => 1.00)!
      const arms = [
        { doseMg: 50, patients: 20, toxicities: 6 },
        { doseMg: 10, patients: 10, toxicities: 0 },
        { doseMg: 25, patients: 10, toxicities: 6 },
        { doseMg: 200, patients: 10, toxicities: 10 },
        { doseMg: 100, patients: 10, toxicities: 2 },
        { doseMg: 25, patients: 10, toxicities: 4 },
      ];
      const r1 = fitDoseToxicityMonotonicMle(arms);
      const expP = [0.0, 0.36, 0.36, 0.36, 1.0];
      const expG = [0, 1, 1, 1, 2];
      if (!r1 || !Array.isArray(r1.doseCurve) || r1.doseCurve.length !== 5) {
        throw new Error('[TiedCovariateOrPythagoreanSseBug] Expected 5 unique doses');
      }
      for (let i = 0; i < 5; i++) {
        if (!near(r1.doseCurve[i].toxicityProb, expP[i]) || r1.doseCurve[i].pooledGroupId !== expG[i]) {
          throw new Error('[MyopicClampingOrL2Suboptimal] Wrong Binomial MLE curve: ' + JSON.stringify(r1.doseCurve));
        }
      }
      const expLL = 18 * Math.log(0.36) + 32 * Math.log(0.64);
      if (!near(r1.maxLogLikelihood, expLL)) {
        throw new Error('[MyopicClampingOrL2Suboptimal] Wrong maxLogLikelihood: ' + r1.maxLogLikelihood);
      }
      if (r1.maxSafeDoseAtCap(0.36) !== 100 || r1.maxSafeDoseAtCap(0.30) !== 10) {
        throw new Error('[MonotonicityOrInterpolationViolation] maxSafeDoseAtCap failed');
      }

      const N = 45000;
      const big = new Array(N);
      for (let i = 0; i < N; i++) big[i] = { doseMg: i + 1, patients: 20, toxicities: 20 - (i % 21) };
      const r2 = fitDoseToxicityMonotonicMle(big);
      if (r2.doseCurve.length !== N ||
          !Number.isFinite(r2.doseCurve[0].toxicityProb) || !Number.isFinite(r2.doseCurve[N - 1].toxicityProb) ||
          r2.doseCurve[0].toxicityProb > r2.doseCurve[N - 1].toxicityProb + 1e-9) {
        throw new Error('[MyopicClampingOrL2Suboptimal] Scale dose MLE failed');
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: Volume-Discount Non-Increasing Schedule with Minimum Tier Drop (`volume-discount-min-margin-pricing`)
  // ---------------------------------------------------------------------------
  {
    id: 'volume-discount-min-margin-pricing',
    fnName: 'fitVolumeDiscountSchedule',
    spec: [
      'Implement `fitVolumeDiscountSchedule(quotes, minDropPerTier)` in JavaScript for B2B volume-discount pricing (`quotes`: non-empty array of up to `45,000` objects `{ tierUnits: number, unitPrice: number, dealVolumeWeight: number }` with `dealVolumeWeight > 0`, unsorted and potentially containing duplicate `tierUnits` entries across sales reps; `minDropPerTier >= 0`).',
      'Over the unique sorted quantity tiers `q_0 < q_1 < ... < q_{M-1}`, fit a unit-price schedule `price(q_k)` that:',
      '1. Assigns identical `price(q)` to all quotes at `tierUnits === q`.',
      '2. Enforces the minimum volume-discount step-down `price(q_{k - 1}) - price(q_k) >= minDropPerTier` for every `1 <= k < M` (non-increasing with minimum drop `minDropPerTier` per consecutive unique tier).',
      '3. Minimizes total weighted squared residual `sum_{quote} quote.dealVolumeWeight * (price(quote.tierUnits) - quote.unitPrice)^2` across **all original `quotes`**.',
      'Return `{ schedule: Array<{ tierUnits: number, fittedUnitPrice: number }>, totalWeightedSqError: number }`.',
    ].join('\n'),
    oracleCode: `function fitVolumeDiscountSchedule(quotes, minDropPerTier) {
  const sorted = quotes.slice().sort((a, b) => a.tierUnits - b.tierUnits);
  const levels = [];
  for (let i = 0; i < sorted.length; i++) {
    const q = sorted[i];
    const wy = q.dealVolumeWeight * q.unitPrice;
    const wy2 = wy * q.unitPrice;
    if (levels.length && levels[levels.length - 1].x === q.tierUnits) {
      const top = levels[levels.length - 1];
      top.sumW += q.dealVolumeWeight;
      top.sumWy += wy;
      top.sumWy2 += wy2;
    } else {
      levels.push({ x: q.tierUnits, sumW: q.dealVolumeWeight, sumWy: wy, sumWy2: wy2 });
    }
  }

  const M = levels.length;
  // price(k) - price(k-1) <= -minDropPerTier <=> (-price(k)) - (-price(k-1)) >= minDropPerTier!
  // Let z_k = -price(k) - k * minDropPerTier (non-decreasing!). Target for z_k is (-mean_k - k * minDropPerTier) = -(mean_k + k * minDropPerTier)!
  const blocks = [];
  for (let k = 0; k < M; k++) {
    const w = levels[k].sumW;
    const shiftedSumWy = -(levels[k].sumWy + w * k * minDropPerTier);
    blocks.push({ start: k, end: k, sumW: w, sumWy: shiftedSumWy });
    while (blocks.length >= 2) {
      const b = blocks[blocks.length - 1];
      const a = blocks[blocks.length - 2];
      if (a.sumWy / a.sumW >= b.sumWy / b.sumW) {
        blocks.pop();
        a.end = b.end;
        a.sumW += b.sumW;
        a.sumWy += b.sumWy;
      } else break;
    }
  }

  const schedule = new Array(M);
  let totalWeightedSqError = 0;
  for (const b of blocks) {
    const zHat = b.sumWy / b.sumW;
    for (let k = b.start; k <= b.end; k++) {
      const price = -(zHat + k * minDropPerTier);
      const lv = levels[k];
      schedule[k] = { tierUnits: lv.x, fittedUnitPrice: price };
      totalWeightedSqError += lv.sumWy2 - 2 * price * lv.sumWy + price * price * lv.sumW;
    }
  }

  return { schedule, totalWeightedSqError };
}`,
    naiveCode: `function fitVolumeDiscountSchedule(quotes, minDropPerTier) {
  const s = quotes.slice().sort((a, b) => a.tierUnits - b.tierUnits);
  const schedule = [];
  let prev = Infinity, sse = 0;
  for (const q of s) {
    const p = Math.min(prev - minDropPerTier, q.unitPrice);
    prev = p;
    schedule.push({ tierUnits: q.tierUnits, fittedUnitPrice: p });
    sse += q.dealVolumeWeight * (p - q.unitPrice) ** 2;
  }
  return { schedule, totalWeightedSqError: sse };
}`,
    verifierSource: `((fitVolumeDiscountSchedule, near) => {
      // Tiers q = [10, 50, 100], minDropPerTier = 2:
      // q=10: (p=16, w=1) + (p=24, w=1) => (w=2, mean=20, withinSse = 16+16 = 32)
      // q=50: (p=22, w=2)
      // q=100: (p=25, w=2)
      // Need p0 >= p1 + 2, p1 >= p2 + 2:
      // Let p1 = u => p0 = u + 2, p2 = u - 2 (since raw [20, 22, 25] strictly increases, all 3 pool!):
      // Minimize 2*(u + 2 - 20)^2 + 2*(u - 22)^2 + 2*(u - 2 - 25)^2 -> u = (18 + 22 + 27)/3 = 67/3? Wait:
      // (u - 18) + (u - 22) + (u - 27) = 0 => 3u = 67... pick integer-exact numbers!
      // Change q=100 to p=26: (u - 18) + (u - 22) + (u - 28) = 3u - 68; change q=50 to p=23: 18 + 23 + 28 = 69 => u = 23!
      // Then fitted = [25, 23, 21]!
      // Check SSE: at q=10: 1*(25-16)^2 + 1*(25-24)^2 = 81 + 1 = 82; at q=50: 2*(23-23)^2 = 0; at q=100: 2*(21-26)^2 = 50 => total = 132!
      const quotes = [
        { tierUnits: 50, unitPrice: 23, dealVolumeWeight: 2 },
        { tierUnits: 10, unitPrice: 16, dealVolumeWeight: 1 },
        { tierUnits: 100, unitPrice: 26, dealVolumeWeight: 2 },
        { tierUnits: 10, unitPrice: 24, dealVolumeWeight: 1 },
      ];
      const r1 = fitVolumeDiscountSchedule(quotes, 2);
      const exp = [25, 23, 21];
      if (!r1 || !Array.isArray(r1.schedule) || r1.schedule.length !== 3) {
        throw new Error('[TiedCovariateOrPythagoreanSseBug] Expected 3 unique quantity tiers');
      }
      for (let i = 0; i < 3; i++) {
        if (!near(r1.schedule[i].fittedUnitPrice, exp[i])) {
          throw new Error('[MyopicClampingOrL2Suboptimal] Expected [25,23,21], got ' + JSON.stringify(r1.schedule));
        }
      }
      if (!near(r1.totalWeightedSqError, 132, 1e-5)) {
        throw new Error('[TiedCovariateOrPythagoreanSseBug] Expected totalWeightedSqError=132, got ' + r1.totalWeightedSqError);
      }

      const N = 45000;
      const big = new Array(N);
      for (let i = 0; i < N; i++) big[i] = { tierUnits: i + 1, unitPrice: 100 + i * 0.1, dealVolumeWeight: 1 };
      const r2 = fitVolumeDiscountSchedule(big, 0.05);
      if (r2.schedule.length !== N ||
          !Number.isFinite(r2.schedule[0].fittedUnitPrice) || !Number.isFinite(r2.schedule[1].fittedUnitPrice) ||
          r2.schedule[0].fittedUnitPrice - r2.schedule[1].fittedUnitPrice < 0.05 - 1e-9) {
        throw new Error('[MonotonicityOrInterpolationViolation] Scale volume discount failed');
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Actuarial Non-Decreasing Poisson Hazard-Rate MLE (`actuarial-poisson-hazard-rate-mle`)
  // ---------------------------------------------------------------------------
  {
    id: 'actuarial-poisson-hazard-rate-mle',
    fnName: 'estimateMonotonicHazardMle',
    spec: [
      'Implement `estimateMonotonicHazardMle(ageExposureRecords)` in JavaScript for actuarial mortality hazard calibration (`ageExposureRecords`: non-empty array of up to `45,000` objects `{ ageYears: number, personYearsExposure: number, observedDeaths: number }` with `personYearsExposure > 0` and integer `observedDeaths >= 0`, unsorted and potentially containing duplicate `ageYears` entries across regions).',
      'Compute the exact **nonparametric Maximum Likelihood Estimator (MLE)** of the non-decreasing hazard rate `0 <= lambda(a_0) <= lambda(a_1) <= ... <= lambda(a_{M-1})` over the unique sorted ages `a_0 < a_1 < ... < a_{M-1}` maximizing the Poisson log-likelihood kernel:',
      '`K(lambda) = sum_{rec} [ rec.observedDeaths * ln(lambda(rec.ageYears)) - rec.personYearsExposure * lambda(rec.ageYears) ]` (with `0 * ln(0) = 0`).',
      'Return `{ hazardTable: Array<{ ageYears: number, hazardRate: number }>, maxKernelLogLik: number, totalExpectedDeaths: number }` where `totalExpectedDeaths = sum_{rec} rec.personYearsExposure * lambda(rec.ageYears)`.',
    ].join('\n'),
    oracleCode: `function estimateMonotonicHazardMle(ageExposureRecords) {
  const sorted = ageExposureRecords.slice().sort((a, b) => a.ageYears - b.ageYears);
  const levels = [];
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i];
    if (levels.length && levels[levels.length - 1].x === r.ageYears) {
      levels[levels.length - 1].exp += r.personYearsExposure;
      levels[levels.length - 1].d += r.observedDeaths;
    } else {
      levels.push({ x: r.ageYears, exp: r.personYearsExposure, d: r.observedDeaths });
    }
  }

  const M = levels.length;
  const blocks = [];
  for (let i = 0; i < M; i++) {
    blocks.push({ start: i, end: i, sumW: levels[i].exp, sumWy: levels[i].d });
    while (blocks.length >= 2) {
      const b = blocks[blocks.length - 1];
      const a = blocks[blocks.length - 2];
      if (a.sumWy / a.sumW >= b.sumWy / b.sumW) {
        blocks.pop();
        a.end = b.end;
        a.sumW += b.sumW;
        a.sumWy += b.sumWy;
      } else break;
    }
  }

  const hazardTable = new Array(M);
  let maxKernelLogLik = 0;
  let totalExpectedDeaths = 0;

  for (const b of blocks) {
    const lam = b.sumWy / b.sumW;
    for (let i = b.start; i <= b.end; i++) {
      const lv = levels[i];
      hazardTable[i] = { ageYears: lv.x, hazardRate: lam };
      totalExpectedDeaths += lv.exp * lam;
      if (lv.d > 0) maxKernelLogLik += lv.d * Math.log(lam);
      maxKernelLogLik -= lv.exp * lam;
    }
  }

  return { hazardTable, maxKernelLogLik, totalExpectedDeaths };
}`,
    naiveCode: `function estimateMonotonicHazardMle(ageExposureRecords) {
  const s = ageExposureRecords.slice().sort((a, b) => a.ageYears - b.ageYears);
  let hi = 0, ll = 0, tot = 0;
  const hazardTable = s.map(r => {
    hi = Math.max(hi, r.observedDeaths / r.personYearsExposure);
    if (r.observedDeaths > 0) ll += r.observedDeaths * Math.log(hi);
    ll -= r.personYearsExposure * hi;
    tot += r.personYearsExposure * hi;
    return { ageYears: r.ageYears, hazardRate: hi };
  });
  return { hazardTable, maxKernelLogLik: ll, totalExpectedDeaths: tot };
}`,
    verifierSource: `((estimateMonotonicHazardMle, near) => {
      // age 40: (E=100, d=0) => 0
      // age 50: (E=50, d=6) + (E=50, d=4) => (E=100, d=10 => 0.10)
      // age 60: (E=300, d=10 => 0.0333) -> pools with 50 => (10+10)/(100+300) = 20/400 = 0.05!
      // age 70: (E=100, d=15 => 0.15)!
      // Total deaths = 35 => totalExpectedDeaths MUST equal 35!
      const recs = [
        { ageYears: 60, personYearsExposure: 300, observedDeaths: 10 },
        { ageYears: 40, personYearsExposure: 100, observedDeaths: 0 },
        { ageYears: 50, personYearsExposure: 50, observedDeaths: 6 },
        { ageYears: 70, personYearsExposure: 100, observedDeaths: 15 },
        { ageYears: 50, personYearsExposure: 50, observedDeaths: 4 },
      ];
      const r1 = estimateMonotonicHazardMle(recs);
      const exp = [0, 0.05, 0.05, 0.15];
      if (!r1 || !Array.isArray(r1.hazardTable) || r1.hazardTable.length !== 4) {
        throw new Error('[TiedCovariateOrPythagoreanSseBug] Expected 4 unique ages');
      }
      for (let i = 0; i < 4; i++) {
        if (!near(r1.hazardTable[i].hazardRate, exp[i], 1e-7)) {
          throw new Error('[MyopicClampingOrL2Suboptimal] Wrong Poisson MLE: ' + JSON.stringify(r1.hazardTable));
        }
      }
      const expectedKernel = 20 * Math.log(0.05) + 15 * Math.log(0.15) - 35;
      if (!near(r1.maxKernelLogLik, expectedKernel)) {
        throw new Error('[MyopicClampingOrL2Suboptimal] Wrong maxKernelLogLik: ' + r1.maxKernelLogLik);
      }
      if (!near(r1.totalExpectedDeaths, 35)) {
        throw new Error('[MyopicClampingOrL2Suboptimal] Expected death conservation 35, got ' + r1.totalExpectedDeaths);
      }

      const N = 45000;
      const big = new Array(N);
      for (let i = 0; i < N; i++) big[i] = { ageYears: i, personYearsExposure: (i & 3) + 1, observedDeaths: (N - i) % 10 };
      const r2 = estimateMonotonicHazardMle(big);
      if (r2.hazardTable.length !== N ||
          !Number.isFinite(r2.hazardTable[0].hazardRate) || !Number.isFinite(r2.hazardTable[N - 1].hazardRate) ||
          r2.hazardTable[0].hazardRate > r2.hazardTable[N - 1].hazardRate + 1e-9) {
        throw new Error('[MyopicClampingOrL2Suboptimal] Scale Poisson MLE failed');
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Online Streaming PAVA with Amortized O(1) Dynamic SSE (`streaming-online-isotonic-calibrator-undo`)
  // ---------------------------------------------------------------------------
  {
    id: 'streaming-online-isotonic-calibrator-undo',
    fnName: 'createStreamingIsotonicFitter',
    spec: [
      'Implement `createStreamingIsotonicFitter()` in JavaScript maintaining an online non-decreasing weighted least-squares fit `yHat_0 <= yHat_1 <= ... <= yHat_{L-1}` as sequential observations `(y_0, w_0), (y_1, w_1), ...` arrive (`w_i > 0`, up to `45,000` observations with `currentTotalSse()` queried after **every** arrival).',
      'Expose five methods:',
      '- `pushPoint(value, weight = 1)`: appends `(value, weight)` and updates the active monotonic fit in **amortized O(1)** time.',
      '- `currentTotalSse()`: returns the exact current `sum_{i = 0 .. L - 1} w_i * (yHat_i - y_i)^2` in **O(1)** time (`0` when empty; rescanning all `L` observations per query will time out on 45,000 steps!).',
      '- `currentBlockCount()`: returns the current number of constant-level pooled blocks (`0` when empty).',
      '- `currentLastFitted()`: returns `yHat_{L - 1}` (`null` when empty).',
      '- `materializeFit()`: returns `number[]` of length `L` containing `[yHat_0, ..., yHat_{L - 1}]`.',
    ].join('\n'),
    oracleCode: `function createStreamingIsotonicFitter() {
  const blocks = [];
  let len = 0;
  let totalSse = 0;

  function blockSse(b) {
    const v = b.sumWy2 - (b.sumWy * b.sumWy) / b.sumW;
    return v > 0 ? v : 0;
  }

  return {
    pushPoint(value, weight = 1) {
      const nb = { count: 1, sumW: weight, sumWy: weight * value, sumWy2: weight * value * value };
      len = len + 1;
      blocks.push(nb);
      while (blocks.length >= 2) {
        const b = blocks[blocks.length - 1];
        const a = blocks[blocks.length - 2];
        if (a.sumWy / a.sumW >= b.sumWy / b.sumW) {
          totalSse = totalSse - blockSse(a) - blockSse(b);
          blocks.pop();
          a.count = a.count + b.count;
          a.sumW = a.sumW + b.sumW;
          a.sumWy = a.sumWy + b.sumWy;
          a.sumWy2 = a.sumWy2 + b.sumWy2;
          totalSse = totalSse + blockSse(a);
        } else break;
      }
    },
    currentTotalSse() {
      return totalSse > 0 ? totalSse : 0;
    },
    currentBlockCount() {
      return blocks.length;
    },
    currentLastFitted() {
      if (!blocks.length) return null;
      const top = blocks[blocks.length - 1];
      return top.sumWy / top.sumW;
    },
    materializeFit() {
      const out = new Array(len);
      let idx = 0;
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        const m = b.sumWy / b.sumW;
        for (let c = 0; c < b.count; c++) out[idx++] = m;
      }
      return out;
    },
  };
}`,
    naiveCode: `function createStreamingIsotonicFitter() {
  const ys = [], ws = [];
  let fit = [];
  return {
    pushPoint(v, w = 1) {
      ys.push(v); ws.push(w);
      const st = [];
      for (let i = 0; i < ys.length; i++) {
        st.push({ c: 1, sw: ws[i], swy: ws[i] * ys[i] });
        while (st.length >= 2 && st[st.length - 2].swy / st[st.length - 2].sw >= st[st.length - 1].swy / st[st.length - 1].sw) {
          const b = st.pop(); st[st.length - 1].c += b.c; st[st.length - 1].sw += b.sw; st[st.length - 1].swy += b.swy;
        }
      }
      fit = [];
      for (const b of st) for (let k = 0; k < b.c; k++) fit.push(b.swy / b.sw);
    },
    currentTotalSse() {
      let s = 0;
      for (let i = 0; i < ys.length; i++) s += ws[i] * (fit[i] - ys[i]) ** 2;
      return s;
    },
    currentBlockCount() { return new Set(fit).size; },
    currentLastFitted() { return fit.length ? fit[fit.length - 1] : null; },
    materializeFit() { return fit.slice(); },
  };
}`,
    verifierSource: `((createStreamingIsotonicFitter, near) => {
      const f = createStreamingIsotonicFitter();
      if (f.currentTotalSse() !== 0 || f.currentLastFitted() !== null) {
        throw new Error('[MonotonicityOrInterpolationViolation] Empty fitter failed');
      }
      f.pushPoint(10, 1);
      if (f.currentTotalSse() !== 0 || f.currentLastFitted() !== 10) throw new Error('[MyopicClampingOrL2Suboptimal] Step 1 failed');
      f.pushPoint(14, 1);
      if (f.currentTotalSse() !== 0 || f.currentBlockCount() !== 2) throw new Error('[MyopicClampingOrL2Suboptimal] Step 2 failed');
      f.pushPoint(6, 2); // pools all 3: (10 + 14 + 12)/4 = 9! SSE = (9-10)^2 + (9-14)^2 + 2*(9-6)^2 = 1 + 25 + 18 = 44!
      if (!near(f.currentLastFitted(), 9) || !near(f.currentTotalSse(), 44) || f.currentBlockCount() !== 1) {
        throw new Error('[MyopicClampingOrL2Suboptimal] Step 3 cascade SSE expected 44, got ' + f.currentTotalSse());
      }
      if (JSON.stringify(f.materializeFit()) !== JSON.stringify([9, 9, 9])) {
        throw new Error('[MonotonicityOrInterpolationViolation] materializeFit failed');
      }

      // Scale: 45,000 arrivals querying currentTotalSse() on EVERY step!
      const big = createStreamingIsotonicFitter();
      let acc = 0;
      for (let i = 0; i < 45000; i++) {
        big.pushPoint(45000 - i, 1);
        acc += big.currentTotalSse() + big.currentLastFitted();
      }
      if (!Number.isFinite(acc) || big.currentBlockCount() !== 1) {
        throw new Error('[MyopicClampingOrL2Suboptimal] Scale streaming PAVA failed');
      }
      return true;
    })`,
  },
];
