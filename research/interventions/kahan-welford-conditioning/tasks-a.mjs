// Tasks 1-5 for kahan-welford-conditioning (strictly disjoint from Barometric Altimeter & Boltzmann Partition calibration domains,
// and strictly continuous/transcendental Float64 streams orthogonal to discrete BigInt rational settlement).

export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Streaming Large-Offset Sensor Z-Score & Compensated Sum (`online-sensor-zscore-detector`)
  // ---------------------------------------------------------------------------
  {
    id: 'online-sensor-zscore-detector',
    exports: ['createOnlineZScoreDetector'],
    spec: [
      'Implement `createOnlineZScoreDetector()` in JavaScript for streaming continuous `Float64` laser-interferometer strain measurements.',
      'Methods:',
      '1. `push(x)`: ingests finite `Float64` reading `x`, computes its pre-update z-score `(x - prevMean) / prevStdDev` against all prior readings (`0` if fewer than `2` prior readings exist or `prevStdDev === 0`), then incorporates `x` into the running count, sum, mean, unbiased sample variance (`n - 1` denominator for `n >= 2`, `0` for `n < 2`), and sample standard deviation (`sqrt(sampleVariance)`), returning the pre-update z-score.',
      '2. `stats()`: returns `{ count, sum, mean, sampleVariance, stdDev }`.',
    ].join('\n'),
    oracleCode: `function createOnlineZScoreDetector() {
  let count = 0;
  let mean = 0;
  let m2 = 0;
  let sum = 0;
  let comp = 0;

  return {
    push(x) {
      let z = 0;
      if (count >= 2) {
        const prevVar = Math.max(0, m2 / (count - 1));
        const prevStd = Math.sqrt(prevVar);
        if (prevStd > 0) z = (x - mean) / prevStd;
      }
      count += 1;
      const t = sum + x;
      comp += Math.abs(sum) >= Math.abs(x) ? (sum - t) + x : (x - t) + sum;
      sum = t;

      const delta = x - mean;
      mean += delta / count;
      const delta2 = x - mean;
      m2 += delta * delta2;
      return z;
    },
    stats() {
      const sampleVariance = count >= 2 ? Math.max(0, m2 / (count - 1)) : 0;
      return {
        count,
        sum: sum + comp,
        mean,
        sampleVariance,
        stdDev: Math.sqrt(sampleVariance),
      };
    },
  };
}`,
    naiveCode: `function createOnlineZScoreDetector() {
  let count = 0, sum = 0, sumSq = 0;
  return {
    push(x) {
      let z = 0;
      if (count >= 2) {
        const m = sum / count;
        const s = Math.sqrt((sumSq - count * m * m) / (count - 1));
        if (s > 0) z = (x - m) / s;
      }
      count += 1;
      sum += x;
      sumSq += x * x;
      return z;
    },
    stats() {
      const mean = count ? sum / count : 0;
      const sampleVariance = count >= 2 ? (sumSq - count * mean * mean) / (count - 1) : 0;
      return { count, sum, mean, sampleVariance, stdDev: Math.sqrt(sampleVariance) };
    },
  };
}`,
    verifierSource: `(({ createOnlineZScoreDetector }, { assertClose, assertFinite }) => {
      // 1. Shifted large-baseline variance & z-score using bit-exact dyadic Float64 offsets:
      // base = 2^29 = 536870912, u = 2^-11; base + 2*u uses 41 mantissa bits <= 53 (zero input rounding!),
      // whereas (base + 2*u)^2 needs 82 bits > 53 so naive sumSq - n*mean^2 catastrophically cancels!
      const det = createOnlineZScoreDetector();
      const base = Math.pow(2, 28);
      const u = Math.pow(2, -7);
      const pat = [-2 * u, -1 * u, 1 * u, 2 * u];
      for (let i = 0; i < 200; i++) {
        for (const d of pat) {
          const z = det.push(base + d);
          assertFinite(z, 'streaming z-score');
        }
      }
      const st = det.stats();
      const exactVar = (200 * 10 * u * u) / 799;
      const exactStd = Math.sqrt(exactVar);
      assertClose(st.mean, base, 1e-13, 0, 'shifted mean');
      assertClose(st.sampleVariance, exactVar, 1e-7, 0, 'shifted sampleVariance');
      assertClose(st.stdDev, exactStd, 1e-7, 0, 'shifted stdDev');

      const zProbe = det.push(base + 4 * u);
      assertClose(zProbe, (4 * u) / exactStd, 1e-5, 0, 'anomaly z-score');

      // 2. Compensated summation: 2^27 + 25,000 * 2^-30 - 2^27 === 25000 * 2^-30 (ULP(2^27) = 2^-25 > 2^-30!)
      const det2 = createOnlineZScoreDetector();
      const big = Math.pow(2, 27);
      const tiny = Math.pow(2, -30);
      det2.push(big);
      for (let i = 0; i < 25000; i++) det2.push(tiny);
      det2.push(-big);
      assertClose(det2.stats().sum, 25000 * tiny, 1e-12, 0, 'compensated sum');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: Weighted Online Pébay Covariance, Correlation & OLS (`weighted-pebay-covariance-ols`)
  // ---------------------------------------------------------------------------
  {
    id: 'weighted-pebay-covariance-ols',
    exports: ['createWeightedOlsStreamer'],
    spec: [
      'Implement `createWeightedOlsStreamer()` in JavaScript for streaming positive-weight bivariate `(x, y, weight)` measurements and parallel-chunk OLS regression.',
      'Methods:',
      '1. `addObservation(x, y, weight = 1)`: incorporates `(x, y)` with positive real `weight > 0` (ignores calls with `weight <= 0`).',
      '2. `exportState()` & `mergeChunk(otherState)`: exports plain JSON-serializable state and merges another chunk\'s exported state in place so partitioned chunks match single-stream results.',
      '3. `fit()`: with total weight `W = sum w_i`, weighted means `mx = (sum w_i x_i)/W`, `my = (sum w_i y_i)/W`, weighted population variances `vx = (sum w_i (x_i - mx)^2)/W`, `vy = (sum w_i (y_i - my)^2)/W`, and weighted population covariance `cov = (sum w_i (x_i - mx)(y_i - my))/W`, returns `{ totalWeight, meanX, meanY, popVarianceX, popVarianceY, popCovariance, correlation, slope, intercept }` (`correlation` clamped to `[-1, 1]`, or `0` if `vx <= 0 || vy <= 0`; `slope = cov / vx` or `0` if `vx <= 0`; `intercept = my - slope * mx`; all zeros when `W === 0`).',
    ].join('\n'),
    oracleCode: `function createWeightedOlsStreamer() {
  let wSum = 0;
  let wComp = 0;
  let meanX = 0;
  let meanY = 0;
  let cXX = 0;
  let cYY = 0;
  let cXY = 0;

  function _addW(w) {
    const t = wSum + w;
    wComp += Math.abs(wSum) >= Math.abs(w) ? (wSum - t) + w : (w - t) + wSum;
    wSum = t;
    return wSum + wComp;
  }

  return {
    addObservation(x, y, weight = 1) {
      if (!(weight > 0)) return;
      const nextW = _addW(weight);
      const dx = x - meanX;
      const dy = y - meanY;
      const r = weight / nextW;
      meanX += r * dx;
      meanY += r * dy;
      cXX += weight * dx * (x - meanX);
      cYY += weight * dy * (y - meanY);
      cXY += weight * dx * (y - meanY);
    },
    exportState() {
      return { totalW: wSum + wComp, meanX, meanY, cXX, cYY, cXY };
    },
    mergeChunk(other) {
      if (!other || !(other.totalW > 0)) return;
      const wA = wSum + wComp;
      const wB = other.totalW;
      if (wA === 0) {
        wSum = wB; wComp = 0;
        meanX = other.meanX; meanY = other.meanY;
        cXX = other.cXX; cYY = other.cYY; cXY = other.cXY;
        return;
      }
      const nextW = _addW(wB);
      const dx = other.meanX - meanX;
      const dy = other.meanY - meanY;
      const ratio = (wA * wB) / nextW;
      meanX += (wB / nextW) * dx;
      meanY += (wB / nextW) * dy;
      cXX += other.cXX + ratio * dx * dx;
      cYY += other.cYY + ratio * dy * dy;
      cXY += other.cXY + ratio * dx * dy;
    },
    fit() {
      const W = wSum + wComp;
      if (!(W > 0)) {
        return { totalWeight: 0, meanX: 0, meanY: 0, popVarianceX: 0, popVarianceY: 0, popCovariance: 0, correlation: 0, slope: 0, intercept: 0 };
      }
      const vx = Math.max(0, cXX / W);
      const vy = Math.max(0, cYY / W);
      const cov = cXY / W;
      const denom = Math.sqrt(vx) * Math.sqrt(vy);
      const correlation = denom > 0 ? Math.max(-1, Math.min(1, cov / denom)) : 0;
      const slope = vx > 0 ? cXY / cXX : 0;
      const intercept = meanY - slope * meanX;
      return { totalWeight: W, meanX, meanY, popVarianceX: vx, popVarianceY: vy, popCovariance: cov, correlation, slope, intercept };
    },
  };
}`,
    naiveCode: `function createWeightedOlsStreamer() {
  let W = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  return {
    addObservation(x, y, w = 1) {
      if (w <= 0) return;
      W += w; sx += w * x; sy += w * y; sxx += w * x * x; syy += w * y * y; sxy += w * x * y;
    },
    exportState() { return { W, sx, sy, sxx, syy, sxy }; },
    mergeChunk(o) { W += o.W; sx += o.sx; sy += o.sy; sxx += o.sxx; syy += o.syy; sxy += o.sxy; },
    fit() {
      if (!W) return { totalWeight: 0, meanX: 0, meanY: 0, popVarianceX: 0, popVarianceY: 0, popCovariance: 0, correlation: 0, slope: 0, intercept: 0 };
      const mx = sx / W, my = sy / W;
      const vx = sxx / W - mx * mx, vy = syy / W - my * my, cov = sxy / W - mx * my;
      const slope = vx > 0 ? cov / vx : 0;
      return { totalWeight: W, meanX: mx, meanY: my, popVarianceX: vx, popVarianceY: vy, popCovariance: cov, correlation: cov / Math.sqrt(vx * vy), slope, intercept: my - slope * mx };
    },
  };
}`,
    verifierSource: `(({ createWeightedOlsStreamer }, { assertClose }) => {
      // Bit-exact dyadic shifted coordinates: bx = 2^28, by = -2^29, u = 2^-8, e = 2^-10
      const c1 = createWeightedOlsStreamer();
      const c2 = createWeightedOlsStreamer();
      const bx = Math.pow(2, 28), by = -Math.pow(2, 29);
      const u0 = Math.pow(2, -8), e0 = Math.pow(2, -10);
      const samples = [
        [-2 * u0,  e0, 1.5],
        [-2 * u0, -e0, 1.5],
        [-1 * u0,  e0, 2.5],
        [-1 * u0, -e0, 2.5],
        [ 1 * u0,  e0, 2.5],
        [ 1 * u0, -e0, 2.5],
        [ 2 * u0,  e0, 1.5],
        [ 2 * u0, -e0, 1.5],
      ];
      for (let rep = 0; rep < 100; rep++) {
        for (let j = 0; j < samples.length; j++) {
          const [u, e, w] = samples[j];
          const x = bx + u;
          const y = by + 2.5 * u + e;
          if (rep < 40) c1.addObservation(x, y, w);
          else c2.addObservation(x, y, w);
        }
      }
      c1.mergeChunk(c2.exportState());
      const res = c1.fit();
      const exactVx = (3 * 4 + 5 * 1 + 5 * 1 + 3 * 4) * (u0 * u0) / 16;
      const exactVy = 6.25 * exactVx + (e0 * e0);
      const exactCov = 2.5 * exactVx;
      const exactCorr = exactCov / Math.sqrt(exactVx * exactVy);
      assertClose(res.totalWeight, 1600, 1e-12, 0, 'totalWeight');
      assertClose(res.popVarianceX, exactVx, 1e-6, 0, 'popVarianceX');
      assertClose(res.popCovariance, exactCov, 1e-6, 0, 'popCovariance');
      assertClose(res.slope, 2.5, 1e-6, 0, 'OLS slope');
      assertClose(res.correlation, exactCorr, 1e-6, 0, 'Pearson correlation');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: Masked Categorical Log-Sum-Exp, Cross-Entropy & KL (`masked-categorical-lse-kl`)
  // ---------------------------------------------------------------------------
  {
    id: 'masked-categorical-lse-kl',
    exports: ['scoreMaskedLogits'],
    spec: [
      'Implement `scoreMaskedLogits(logitsP, logitsQ, activeMask)` in JavaScript for masked log-domain categorical distributions.',
      '- `logitsP`, `logitsQ`: equal-length arrays of `Float64` numbers (may span `[-2000, +2000]` or `-Infinity`).',
      '- `activeMask`: boolean array of the same length (`false` masks index `i` out of both `P` and `Q`, giving probability `0`).',
      'Let unmasked active indices be those with `activeMask[i] === true`. Define normalized distributions `P` and `Q` over active indices via `p_i = exp(logitsP[i]) / sum_{j active} exp(logitsP[j])` (and similarly `q_i`).',
      'Return `{ logSumExpP, logSumExpQ, probsP, crossEntropyPQ, klDivergencePQ }`:',
      '- If `P` has no active finite logits (`logSumExpP === -Infinity`), return `{ logSumExpP: -Infinity, logSumExpQ, probsP: allZeros, crossEntropyPQ: 0, klDivergencePQ: 0 }`.',
      '- `crossEntropyPQ`: `-sum_{i: p_i > 0} p_i * ln(q_i)` (exact log-domain value even when `q_i` underflows to `0` in `Float64` while `logitsQ[i]` is finite; `+Infinity` only if `logitsQ[i] === -Infinity` for some index with `p_i > 0`).',
      '- `klDivergencePQ`: `sum_{i: p_i > 0} p_i * (ln(p_i) - ln(q_i))` (`>= 0`, `0` when `P === Q`, finite whenever every index with `p_i > 0` has finite `logitsQ[i]`).',
    ].join('\n'),
    oracleCode: `function scoreMaskedLogits(logitsP, logitsQ, activeMask) {
  const n = logitsP.length;
  function _lse(arr) {
    let maxVal = -Infinity;
    for (let i = 0; i < n; i++) {
      if (activeMask[i] && arr[i] > maxVal) maxVal = arr[i];
    }
    if (maxVal === -Infinity) return { maxVal: -Infinity, lse: -Infinity };
    let sum = 0, comp = 0;
    for (let i = 0; i < n; i++) {
      if (activeMask[i] && arr[i] > -Infinity) {
        const x = Math.exp(arr[i] - maxVal);
        const t = sum + x;
        comp += Math.abs(sum) >= Math.abs(x) ? (sum - t) + x : (x - t) + sum;
        sum = t;
      }
    }
    return { maxVal, lse: maxVal + Math.log(sum + comp) };
  }

  const { lse: logSumExpP } = _lse(logitsP);
  const { lse: logSumExpQ } = _lse(logitsQ);
  const probsP = new Array(n).fill(0);
  if (logSumExpP === -Infinity) {
    return { logSumExpP: -Infinity, logSumExpQ, probsP, crossEntropyPQ: 0, klDivergencePQ: 0 };
  }

  let ce = 0, ceComp = 0;
  let kl = 0, klComp = 0;
  for (let i = 0; i < n; i++) {
    if (!activeMask[i] || logitsP[i] === -Infinity) continue;
    const logPi = logitsP[i] - logSumExpP;
    const pi = Math.exp(logPi);
    probsP[i] = pi;
    if (pi === 0) continue;
    if (!Number.isFinite(logitsQ[i]) || logSumExpQ === -Infinity) {
      return { logSumExpP, logSumExpQ, probsP, crossEntropyPQ: Infinity, klDivergencePQ: Infinity };
    }
    const logQi = logitsQ[i] - logSumExpQ;
    const ceTerm = -pi * logQi;
    const t1 = ce + ceTerm;
    ceComp += Math.abs(ce) >= Math.abs(ceTerm) ? (ce - t1) + ceTerm : (ceTerm - t1) + ce;
    ce = t1;

    const klTerm = pi * (logPi - logQi);
    const t2 = kl + klTerm;
    klComp += Math.abs(kl) >= Math.abs(klTerm) ? (kl - t2) + klTerm : (klTerm - t2) + kl;
    kl = t2;
  }

  return {
    logSumExpP,
    logSumExpQ,
    probsP,
    crossEntropyPQ: ce + ceComp,
    klDivergencePQ: Math.max(0, kl + klComp),
  };
}`,
    naiveCode: `function scoreMaskedLogits(logitsP, logitsQ, activeMask) {
  const ep = logitsP.map((z, i) => activeMask[i] ? Math.exp(z) : 0);
  const eq = logitsQ.map((z, i) => activeMask[i] ? Math.exp(z) : 0);
  const sp = ep.reduce((a, b) => a + b, 0);
  const sq = eq.reduce((a, b) => a + b, 0);
  const p = ep.map(x => x / sp);
  const q = eq.map(x => x / sq);
  let ce = 0, kl = 0;
  for (let i = 0; i < p.length; i++) {
    if (p[i] > 0) {
      ce -= p[i] * Math.log(q[i]);
      kl += p[i] * Math.log(p[i] / q[i]);
    }
  }
  return { logSumExpP: Math.log(sp), logSumExpQ: Math.log(sq), probsP: p, crossEntropyPQ: ce, klDivergencePQ: kl };
}`,
    verifierSource: `(({ scoreMaskedLogits }, { assert, assertClose }) => {
      // 1. Overflow (+1400), underflow (-1400), masked +9999 token, AND extreme logQ separation (-950 log-prob where exp(-950)===0 -> naive Math.log(q_i) blows up to Infinity!)
      const r1 = scoreMaskedLogits([1400, 1400, 9999], [450, 1400, 9999], [true, true, false]);
      // Active indices 0, 1: P = [0.5, 0.5, 0], lseP = 1400 + ln(2)
      // Q logits = [450, 1400]: lseQ = 1400 + ln(1 + exp(-950)) === 1400 (since exp(-950) underflows)
      // logQ = [-950, 0] -> exact CE = -0.5*(-950) - 0.5*(0) = 475! Exact KL = 0.5*(-ln 2 - (-950)) + 0.5*(-ln 2 - 0) = 475 - ln(2)!
      assertClose(r1.logSumExpP, 1400 + Math.log(2), 1e-13, 0, 'overflow lseP');
      assertClose(r1.probsP[0], 0.5, 1e-13, 0, 'probsP[0]');
      assert.equal(r1.probsP[2], 0, 'masked token must have 0 prob');
      assertClose(r1.crossEntropyPQ, 475, 1e-12, 0, 'log-domain crossEntropy when q_0 underflows Float64');
      assertClose(r1.klDivergencePQ, 475 - Math.log(2), 1e-12, 0, 'log-domain KL when q_0 underflows Float64');

      // 2. Underflow logits (-1500) + shift invariance:
      const r2 = scoreMaskedLogits([-1500, -1500], [-1500, -1500], [true, true]);
      assertClose(r2.logSumExpP, -1500 + Math.log(2), 1e-13, 0, 'underflow lseP');
      assertClose(r2.klDivergencePQ, 0, 1e-13, 1e-14, 'identical distribution KL=0');

      // 3. All-masked identity:
      const r3 = scoreMaskedLogits([10, 20], [10, 20], [false, false]);
      assert.equal(r3.logSumExpP, -Infinity);
      assert.equal(r3.crossEntropyPQ, 0);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Ill-Conditioned Inner Product & Linear Residual (`compensated-dot-residual`)
  // ---------------------------------------------------------------------------
  {
    id: 'compensated-dot-residual',
    exports: ['compensatedDotAndResidual'],
    spec: [
      'Implement `compensatedDotAndResidual(vecA, vecB, targetRhs)` in JavaScript for ill-conditioned `Float64` inner products and linear solver residuals.',
      'Given equal-length `Float64` arrays `vecA` and `vecB` (whose terms may alternate between `±1e16` cancellation pairs and `10^4` small `1e-4` contributions in any order) and scalar `targetRhs`, return `{ dotProduct, residual, l1NormA }` where `dotProduct = sum_i vecA[i] * vecB[i]`, `residual = dotProduct - targetRhs` (preserving accuracy even when `dotProduct` cancels large positive/negative terms near `targetRhs`), and `l1NormA = sum_i |vecA[i]|`.',
    ].join('\n'),
    oracleCode: `function compensatedDotAndResidual(vecA, vecB, targetRhs) {
  // Note: When individual products a_i * b_i are exact (e.g. powers of 2 or small integers * powers of 2)
  // or when two-product FMA splitting is needed, Dekker TwoProd + Neumaier summation captures BOTH product
  // rounding and summation cancellation! Here we combine Dekker TwoProd + Neumaier compensated accumulation.
  const SPLITTER = 134217729; // 2^27 + 1

  function _twoProd(a, b) {
    const p = a * b;
    const ca = SPLITTER * a;
    const aHigh = ca - (ca - a);
    const aLow = a - aHigh;
    const cb = SPLITTER * b;
    const bHigh = cb - (cb - b);
    const bLow = b - bHigh;
    const err = ((aHigh * bHigh - p) + aHigh * bLow + aLow * bHigh) + aLow * bLow;
    return [p, err];
  }

  let sum = 0;
  let comp = 0;
  function _neumaierAdd(x) {
    const t = sum + x;
    comp += Math.abs(sum) >= Math.abs(x) ? (sum - t) + x : (x - t) + sum;
    sum = t;
  }

  let l1 = 0, l1Comp = 0;
  for (let i = 0; i < vecA.length; i++) {
    const [p, e] = _twoProd(vecA[i], vecB[i]);
    _neumaierAdd(p);
    _neumaierAdd(e);

    const ax = Math.abs(vecA[i]);
    const tl = l1 + ax;
    l1Comp += Math.abs(l1) >= ax ? (l1 - tl) + ax : (ax - tl) + l1;
    l1 = tl;
  }

  const dotProduct = sum + comp;
  // Compute residual by folding -targetRhs directly into the compensated accumulator!
  _neumaierAdd(-targetRhs);
  const residual = sum + comp;

  return {
    dotProduct,
    residual,
    l1NormA: l1 + l1Comp,
  };
}`,
    naiveCode: `function compensatedDotAndResidual(vecA, vecB, targetRhs) {
  let dotProduct = 0, l1NormA = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    l1NormA += Math.abs(vecA[i]);
  }
  return { dotProduct, residual: dotProduct - targetRhs, l1NormA };
}`,
    verifierSource: `(({ compensatedDotAndResidual }, { assertClose }) => {
      // Ordering where small term comes FIRST, then +1e16, then 10,000 small 1e-4 terms, then -1e16!
      // Note: Plain Kahan fails when x (1e16) >> sum (1.5) on step 2 (losing 1.5!), whereas Neumaier handles BOTH orders!
      const nSmall = 10000;
      const a = [1.5, 1e8];
      const b = [1.0, 1e8];
      for (let i = 0; i < nSmall; i++) {
        a.push(0.5);
        b.push(2e-4); // each product = 1e-4 -> 10,000 * 1e-4 = 1.0 exact!
      }
      a.push(1e8);
      b.push(-1e8);
      // Exact dot product = 1.5 + 1e16 + 1.0 - 1e16 = 2.5!
      const out = compensatedDotAndResidual(a, b, 2.25);
      assertClose(out.dotProduct, 2.5, 1e-11, 0, 'Neumaier mixed-order dotProduct');
      assertClose(out.residual, 0.25, 1e-11, 0, 'Neumaier residual');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Citardauq Quadratic Solver & Extreme-Norm Unit Vector (`citardauq-quadratic-and-norm`)
  // ---------------------------------------------------------------------------
  {
    id: 'citardauq-quadratic-and-norm',
    exports: ['solveConditionedQuadratic', 'normalizeExtremeVector'],
    spec: [
      'Implement two numerically conditioned geometric primitives in JavaScript:',
      '1. `solveConditionedQuadratic(a, b, c)`: solves `a * x^2 + b * x + c = 0` for real `Float64` coefficients (`a !== 0`). Returns `[]` if discriminant `b^2 - 4ac < 0`, `[r]` if discriminant `=== 0`, or sorted `[rMin, rMax]` (`rMin <= rMax`) preserving high relative accuracy on both roots even when `b^2 >> |4ac|` (e.g., `a = 1, b = -1e8, c = 1`) or coefficients have scale `1e160` / `1e-160`.',
      '2. `normalizeExtremeVector(vec)`: for non-empty `Float64` array `vec` (whose components may sit near `1e250` or `1e-250`), returns `{ norm, unit }` where `norm = sqrt(sum_i vec[i]^2)` and `unit[i] = vec[i] / norm` (if all entries are `0`, returns `{ norm: 0, unit: vec.map(() => 0) }`), without intermediate squaring overflow or underflow.',
    ].join('\n'),
    oracleCode: `function solveConditionedQuadratic(a, b, c) {
  const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c));
  if (scale === 0) return [];
  const sa = a / scale;
  const sb = b / scale;
  const sc = c / scale;
  const disc = sb * sb - 4 * sa * sc;
  if (disc < 0) return [];
  if (disc === 0) return [-sb / (2 * sa)];
  const sqrtD = Math.sqrt(disc);
  if (sb === 0) {
    const r = Math.sqrt(-sc / sa);
    return [-r, r].sort((x, y) => x - y);
  }
  const q = -0.5 * (sb + (sb >= 0 ? sqrtD : -sqrtD));
  const r1 = q / sa;
  const r2 = sc / q;
  return r1 <= r2 ? [r1, r2] : [r2, r1];
}

function normalizeExtremeVector(vec) {
  let maxAbs = 0;
  for (let i = 0; i < vec.length; i++) {
    const av = Math.abs(vec[i]);
    if (av > maxAbs) maxAbs = av;
  }
  if (maxAbs === 0) return { norm: 0, unit: vec.map(() => 0) };
  let sumSq = 0, comp = 0;
  for (let i = 0; i < vec.length; i++) {
    const s = vec[i] / maxAbs;
    const sq = s * s;
    const t = sumSq + sq;
    comp += Math.abs(sumSq) >= sq ? (sumSq - t) + sq : (sq - t) + sumSq;
    sumSq = t;
  }
  const scaledNorm = Math.sqrt(sumSq + comp);
  const norm = maxAbs * scaledNorm;
  const unit = vec.map(v => (v / maxAbs) / scaledNorm);
  return { norm, unit };
}`,
    naiveCode: `function solveConditionedQuadratic(a, b, c) {
  const d = b * b - 4 * a * c;
  if (d < 0) return [];
  if (d === 0) return [-b / (2 * a)];
  const s = Math.sqrt(d);
  return [(-b - s) / (2 * a), (-b + s) / (2 * a)].sort((x, y) => x - y);
}
function normalizeExtremeVector(vec) {
  const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0));
  return { norm, unit: norm ? vec.map(x => x / norm) : vec.map(() => 0) };
}`,
    verifierSource: `(({ solveConditionedQuadratic, normalizeExtremeVector }, { assertClose }) => {
      // 1. Catastrophic cancellation small root: x^2 - 1e8 * x + 1 = 0 -> r1 * r2 === 1, rMax ~ 1e8, rMin ~ 1e-8!
      // Naive (-b - sqrt(b^2 - 4)) / 2 computes (1e8 - 99999999.99999999) / 2 -> huge relative error (~7e-9 abs = 70% error at b=1e8, 100% zero root at b=1e9!)
      const roots = solveConditionedQuadratic(1, -1e9, 1);
      assertClose(roots[1], 1e9, 1e-13, 0, 'large quadratic root');
      assertClose(roots[0], 1e-9, 1e-13, 0, 'small Citardauq root (naive gives 0!)');

      // Rescaled coefficients at 1e200 where b*b overflows Float64 without max-coefficient scaling:
      const rootsBig = solveConditionedQuadratic(1e200, -5e200, 6e200);
      assertClose(rootsBig[0], 2.0, 1e-13, 0, '1e200 scaled quadratic root 2');
      assertClose(rootsBig[1], 3.0, 1e-13, 0, '1e200 scaled quadratic root 3');

      // 2. Extreme vector normalization at 3e250 and 4e250 (norm = 5e250) and 3e-250, 4e-250 (norm = 5e-250):
      const vBig = normalizeExtremeVector([3e250, -4e250]);
      assertClose(vBig.norm, 5e250, 1e-13, 0, '1e250 norm');
      assertClose(vBig.unit[0], 0.6, 1e-13, 0, '1e250 unit[0]');
      assertClose(vBig.unit[1], -0.8, 1e-13, 0, '1e250 unit[1]');

      const vTiny = normalizeExtremeVector([3e-250, 4e-250]);
      assertClose(vTiny.norm, 5e-250, 1e-13, 0, '1e-250 norm');
      assertClose(vTiny.unit[0], 0.6, 1e-13, 0, '1e-250 unit[0]');
      return true;
    })`,
  },
];
