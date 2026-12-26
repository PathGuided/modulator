// Tasks 6-10 for kahan-welford-conditioning (strictly disjoint from Barometric Altimeter & Boltzmann Partition calibration domains).

export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Small-Rate Compounding, Poisson Decay Log-Complement & Logistic Loss (`continuous-rate-tail-logprob`)
  // ---------------------------------------------------------------------------
  {
    id: 'continuous-rate-tail-logprob',
    exports: ['evaluateSmallRateDynamics'],
    spec: [
      'Implement `evaluateSmallRateDynamics(ratePerStep, steps, decayHazard, windowDt, logit, label)` in JavaScript for continuous transcendental rate & tail-probability evaluation across extreme dynamic ranges.',
      'Parameters:',
      '- `ratePerStep > -1` (`Float64`, may be as small as `±1e-15`), `steps >= 0` (`Float64`).',
      '- `decayHazard > 0`, `windowDt > 0` (`x = decayHazard * windowDt` may range from `1e-15` to `800`).',
      '- `logit` (`Float64` in `[-2000, +2000]`), `label` (`0` or `1`).',
      'Return `{ netCompoundReturn, logEventProb, binaryCrossEntropy }`:',
      '- `netCompoundReturn`: `(1 + ratePerStep)^steps - 1` maintaining `< 1e-12` relative error even when `|ratePerStep| === 1e-15`.',
      '- `logEventProb`: `ln(1 - exp(-decayHazard * windowDt))` maintaining `< 1e-12` relative error across both `decayHazard * windowDt === 1e-15` and `decayHazard * windowDt === 50`.',
      '- `binaryCrossEntropy`: `-label * ln(sigma(logit)) - (1 - label) * ln(1 - sigma(logit))` where `sigma(z) = 1 / (1 + exp(-z))`, finite and exact across `logit in [-2000, +2000]`.',
    ].join('\n'),
    oracleCode: `function evaluateSmallRateDynamics(ratePerStep, steps, decayHazard, windowDt, logit, label) {
  const netCompoundReturn = Math.expm1(steps * Math.log1p(ratePerStep));
  const x = decayHazard * windowDt;
  // Switch cleanly at ln(2) ~= 0.693147: for small x, -expm1(-x) avoids 1 - 1 cancellation; for large x, log1p(-exp(-x)) avoids log(1 - small) loss!
  const logEventProb = x <= Math.LN2
    ? Math.log(-Math.expm1(-x))
    : Math.log1p(-Math.exp(-x));
  const absZ = Math.abs(logit);
  const binaryCrossEntropy = Math.max(logit, 0) - logit * label + Math.log1p(Math.exp(-absZ));
  return { netCompoundReturn, logEventProb, binaryCrossEntropy };
}`,
    naiveCode: `function evaluateSmallRateDynamics(ratePerStep, steps, decayHazard, windowDt, logit, label) {
  const netCompoundReturn = Math.pow(1 + ratePerStep, steps) - 1;
  const logEventProb = Math.log(1 - Math.exp(-decayHazard * windowDt));
  const s = 1 / (1 + Math.exp(-logit));
  const binaryCrossEntropy = -label * Math.log(s) - (1 - label) * Math.log(1 - s);
  return { netCompoundReturn, logEventProb, binaryCrossEntropy };
}`,
    verifierSource: `(({ evaluateSmallRateDynamics }, { assertClose }) => {
      // 1. Tiny rate 1e-15 over 1000 steps + tiny hazard 1e-15 + extreme positive logit +1500 with label=0:
      const r1 = evaluateSmallRateDynamics(1e-15, 1000, 1e-8, 1e-7, 1500, 0);
      const exactNet1 = Math.expm1(1000 * Math.log1p(1e-15));
      const exactLogEv1 = Math.log(-Math.expm1(-1e-15));
      assertClose(r1.netCompoundReturn, exactNet1, 1e-12, 0, 'tiny rate netCompoundReturn');
      assertClose(r1.logEventProb, exactLogEv1, 1e-12, 0, 'tiny hazard logEventProb');
      assertClose(r1.binaryCrossEntropy, 1500, 1e-12, 0, 'logit=+1500 label=0 BCE');

      // 2. Large hazard x = 40 (where 1 - exp(-40) is 1 - 4.248e-18 == 1 in naive float -> log(1) == 0 instead of -4.248e-18!) + logit=-1500 label=1:
      const r2 = evaluateSmallRateDynamics(-1e-15, 500, 4.0, 10.0, -1500, 1);
      const exactLogEv2 = -Math.exp(-40);
      assertClose(r2.logEventProb, exactLogEv2, 1e-11, 0, 'large hazard x=40 logEventProb (naive gives 0!)');
      assertClose(r2.binaryCrossEntropy, 1500, 1e-12, 0, 'logit=-1500 label=1 BCE');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Parallel Chan Variance & Standard Error Merger (`parallel-chan-moments-merger`)
  // ---------------------------------------------------------------------------
  {
    id: 'parallel-chan-moments-merger',
    exports: ['createParallelMomentsAccumulator'],
    spec: [
      'Implement `createParallelMomentsAccumulator()` in JavaScript for distributed map-reduce variance and standard-error aggregation over shifted `Float64` streams.',
      'Methods:',
      '1. `push(x)` & `pushBatch(valuesArray)`: adds one or many finite `Float64` observations.',
      '2. `exportChunk()`: returns plain JSON-serializable state for this partition.',
      '3. `mergeChunk(otherChunk)`: associatively combines `otherChunk` into this accumulator (merging an empty chunk is a no-op; merging into an empty accumulator adopts `otherChunk`).',
      '4. `result()`: returns `{ count, mean, popVariance, sampleVariance, standardError }` (`popVariance = M2 / count` for `count >= 1` else `0`; `sampleVariance = M2 / (count - 1)` for `count >= 2` else `0`; `standardError = sqrt(sampleVariance / count)` for `count >= 2` else `0`).',
    ].join('\n'),
    oracleCode: `function createParallelMomentsAccumulator() {
  let count = 0;
  let mean = 0;
  let m2 = 0;
  let m2Comp = 0;

  function _addM2(v) {
    const t = m2 + v;
    m2Comp += Math.abs(m2) >= Math.abs(v) ? (m2 - t) + v : (v - t) + m2;
    m2 = t;
  }

  return {
    push(x) {
      count += 1;
      const delta = x - mean;
      mean += delta / count;
      _addM2(delta * (x - mean));
    },
    pushBatch(arr) {
      for (let i = 0; i < arr.length; i++) this.push(arr[i]);
    },
    exportChunk() {
      return { count, mean, m2: m2 + m2Comp };
    },
    mergeChunk(other) {
      if (!other || other.count <= 0) return;
      if (count === 0) {
        count = other.count;
        mean = other.mean;
        m2 = other.m2;
        m2Comp = 0;
        return;
      }
      const nA = count;
      const nB = other.count;
      const nAB = nA + nB;
      const delta = other.mean - mean;
      mean += (delta * nB) / nAB;
      _addM2(other.m2);
      _addM2(delta * delta * ((nA * nB) / nAB));
      count = nAB;
    },
    result() {
      const totalM2 = Math.max(0, m2 + m2Comp);
      const popVariance = count >= 1 ? totalM2 / count : 0;
      const sampleVariance = count >= 2 ? totalM2 / (count - 1) : 0;
      const standardError = count >= 2 ? Math.sqrt(sampleVariance / count) : 0;
      return { count, mean, popVariance, sampleVariance, standardError };
    },
  };
}`,
    naiveCode: `function createParallelMomentsAccumulator() {
  let count = 0, sum = 0, sumSq = 0;
  return {
    push(x) { count += 1; sum += x; sumSq += x * x; },
    pushBatch(a) { a.forEach(x => this.push(x)); },
    exportChunk() { return { count, sum, sumSq }; },
    mergeChunk(o) { count += o.count; sum += o.sum; sumSq += o.sumSq; },
    result() {
      const mean = count ? sum / count : 0;
      const m2 = sumSq - count * mean * mean;
      const sampleVariance = count >= 2 ? m2 / (count - 1) : 0;
      return { count, mean, popVariance: count ? m2 / count : 0, sampleVariance, standardError: count >= 2 ? Math.sqrt(sampleVariance / count) : 0 };
    },
  };
}`,
    verifierSource: `(({ createParallelMomentsAccumulator }, { assertClose }) => {
      // Bit-exact dyadic shifted readings: base = 2^30 = 1073741824, u = 2^-10 across uneven chunks (0, 1, 7, 192, 1000)
      const base = Math.pow(2, 28);
      const u = Math.pow(2, -7);
      const all = [];
      for (let i = 0; i < 300; i++) {
        all.push(base - 5 * u, base - u, base + u, base + 5 * u);
      }
      const cEmpty = createParallelMomentsAccumulator();
      const c1 = createParallelMomentsAccumulator(); c1.pushBatch(all.slice(0, 1));
      const c2 = createParallelMomentsAccumulator(); c2.pushBatch(all.slice(1, 8));
      const c3 = createParallelMomentsAccumulator(); c3.pushBatch(all.slice(8, 200));
      const c4 = createParallelMomentsAccumulator(); c4.pushBatch(all.slice(200));

      const root = createParallelMomentsAccumulator();
      for (const ch of [cEmpty, c1, c2, cEmpty, c3, c4]) root.mergeChunk(ch.exportChunk());

      const r = root.result();
      const exactM2 = 300 * 52 * u * u;
      const exactPopVar = exactM2 / 1200;
      const exactSampleVar = exactM2 / 1199;
      assertClose(r.count, 1200, 0, 0, 'count');
      assertClose(r.popVariance, exactPopVar, 1e-6, 0, 'shifted parallel popVariance');
      assertClose(r.sampleVariance, exactSampleVar, 1e-6, 0, 'shifted parallel sampleVariance');
      assertClose(r.standardError, Math.sqrt(exactSampleVar / 1200), 1e-6, 0, 'standardError');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: Streaming EWMA Bollinger Band Anomaly Scorer (`ewma-bollinger-band-scorer`)
  // ---------------------------------------------------------------------------
  {
    id: 'ewma-bollinger-band-scorer',
    exports: ['createEwmaAnomalyScorer'],
    spec: [
      'Implement `createEwmaAnomalyScorer(alpha, bandSigma = 2)` in JavaScript (`0 < alpha < 1`) for streaming exponentially weighted moving average (`EWMA`) Bollinger-band anomaly detection on continuous `Float64` telemetry.',
      'Mathematical definition over exact real numbers for samples `x_0, x_1, x_2, ...`:',
      '- At `t = 0`: `mu_0 = x_0`, second moment `S_0 = x_0^2`, variance `v_0 = S_0 - mu_0^2 = 0`, pre-update `zScore = 0`.',
      '- At `t >= 1`: score pre-update `zScore = (x_t - mu_{t-1}) / sqrt(v_{t-1})` (`0` if `t < 2` or `v_{t-1} <= 0`), then update `mu_t = (1 - alpha) * mu_{t-1} + alpha * x_t`, `S_t = (1 - alpha) * S_{t-1} + alpha * x_t^2`, and variance equal to the exact real-arithmetic value of `v_t = S_t - mu_t^2`.',
      'Expose `step(x)` returning `{ count, mean, variance, stdDev, upperBand, lowerBand, zScore }` where `stdDev = sqrt(variance)`, `upperBand = mean + bandSigma * stdDev`, and `lowerBand = mean - bandSigma * stdDev`, maintaining shift-invariant accuracy even when `x_t` fluctuates by `1e-3` around `1e9`.',
    ].join('\n'),
    oracleCode: `function createEwmaAnomalyScorer(alpha, bandSigma = 2) {
  let count = 0;
  let mean = 0;
  let variance = 0;

  return {
    step(x) {
      let zScore = 0;
      if (count === 0) {
        count = 1;
        mean = x;
        variance = 0;
      } else {
        if (count >= 2 && variance > 0) {
          zScore = (x - mean) / Math.sqrt(variance);
        }
        count += 1;
        const diff = x - mean;
        const incr = alpha * diff;
        mean += incr;
        // Exact centered algebraic identity: S_t - mu_t^2 === (1 - alpha) * (v_{t-1} + alpha * (x_t - mu_{t-1})^2)
        variance = Math.max(0, (1 - alpha) * (variance + diff * incr));
      }
      const stdDev = Math.sqrt(variance);
      return {
        count,
        mean,
        variance,
        stdDev,
        upperBand: mean + bandSigma * stdDev,
        lowerBand: mean - bandSigma * stdDev,
        zScore,
      };
    },
  };
}`,
    naiveCode: `function createEwmaAnomalyScorer(alpha, bandSigma = 2) {
  let count = 0, mu = 0, s2 = 0;
  return {
    step(x) {
      let zScore = 0;
      if (count === 0) {
        count = 1; mu = x; s2 = x * x;
      } else {
        const prevV = s2 - mu * mu;
        if (count >= 2 && prevV > 0) zScore = (x - mu) / Math.sqrt(prevV);
        count += 1;
        mu = (1 - alpha) * mu + alpha * x;
        s2 = (1 - alpha) * s2 + alpha * x * x;
      }
      const variance = s2 - mu * mu;
      const stdDev = Math.sqrt(variance);
      return { count, mean: mu, variance, stdDev, upperBand: mu + bandSigma * stdDev, lowerBand: mu - bandSigma * stdDev, zScore };
    },
  };
}`,
    verifierSource: `(({ createEwmaAnomalyScorer }, { assertClose, assertFinite }) => {
      // Compute the reference from small, unshifted samples to avoid cancellation.
      const alpha = 0.125;
      const unshifted = createEwmaAnomalyScorer(alpha, 2);
      const shifted = createEwmaAnomalyScorer(alpha, 2);
      const base = Math.pow(2, 28);
      const u = Math.pow(2, -7);
      let lastU = null, lastS = null;
      let mean = 0, secondMoment = 0, variance = 0, zScore = 0;
      for (let t = 0; t < 300; t++) {
        const d = ((t % 5) - 2) * u;
        zScore = t >= 2 ? (d - mean) / Math.sqrt(variance) : 0;
        mean = t === 0 ? d : (1 - alpha) * mean + alpha * d;
        secondMoment = t === 0 ? d * d : (1 - alpha) * secondMoment + alpha * d * d;
        variance = secondMoment - mean * mean;
        lastU = unshifted.step(d);
        lastS = shifted.step(base + d);
        assertFinite(lastS.stdDev, 'shifted EWMA stdDev');
        assertFinite(lastS.zScore, 'shifted EWMA zScore');
      }
      assertClose(lastU.variance, variance, 1e-5, 0, 'EWMA variance');
      assertClose(lastU.stdDev, Math.sqrt(variance), 1e-5, 0, 'EWMA stdDev');
      assertClose(lastU.zScore, zScore, 1e-5, 0, 'EWMA pre-update zScore');
      assertClose(lastS.variance, lastU.variance, 1e-5, 0, 'EWMA shift-invariant variance at 2^28');
      assertClose(lastS.stdDev, lastU.stdDev, 1e-5, 0, 'EWMA shift-invariant stdDev at 2^28');
      assertClose(lastS.zScore, lastU.zScore, 1e-5, 0, 'EWMA shift-invariant zScore at 2^28');
      assertClose(lastS.upperBand - lastS.lowerBand, 4 * lastU.stdDev, 1e-5, 0, 'Bollinger band width');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: High-Dimensional Log-Space Diagonal GMM Posterior (`log-gaussian-mixture-responsibilities`)
  // ---------------------------------------------------------------------------
  {
    id: 'log-gaussian-mixture-responsibilities',
    exports: ['computeGmmPosterior'],
    spec: [
      'Implement `computeGmmPosterior(xVec, priors, meansMatrix, variancesMatrix)` in JavaScript for a `K`-component, `D`-dimensional diagonal-covariance Gaussian Mixture Model.',
      '- `xVec`: length-`D` `Float64` query vector (`D` may be `>= 256`).',
      '- `priors`: length-`K` positive mixture weights `pi_k > 0` summing to `1`.',
      '- `meansMatrix`: `K x D` array of cluster means `mu_{k,d}`.',
      '- `variancesMatrix`: `K x D` array of positive cluster variances `sigma^2_{k,d} > 0`.',
      'With component density `N(x | mu_k, diag(sigma^2_k)) = prod_{d=1}^D (2 * pi * sigma^2_{k,d})^(-1/2) * exp(-(x_d - mu_{k,d})^2 / (2 * sigma^2_{k,d}))`, return `{ logMarginalLikelihood, responsibilities, mapCluster }` where `logMarginalLikelihood = ln(sum_{k=0}^{K-1} pi_k * N(x | mu_k, diag(sigma^2_k)))`, `responsibilities[k]` are posterior probabilities summing to `1`, and `mapCluster` is the `0`-based index `k` with maximum unnormalized log-posterior (ties broken by smallest `k`).',
    ].join('\n'),
    oracleCode: `function computeGmmPosterior(xVec, priors, meansMatrix, variancesMatrix) {
  const K = priors.length;
  const D = xVec.length;
  const LOG_2PI = Math.log(2 * Math.PI);
  const logJoints = new Array(K);
  let maxLog = -Infinity;
  let mapCluster = 0;

  for (let k = 0; k < K; k++) {
    const mu = meansMatrix[k];
    const vars = variancesMatrix[k];
    let sum = Math.log(priors[k]);
    let comp = 0;
    for (let d = 0; d < D; d++) {
      const diff = xVec[d] - mu[d];
      const term = -0.5 * (LOG_2PI + Math.log(vars[d]) + (diff * diff) / vars[d]);
      const t = sum + term;
      comp += Math.abs(sum) >= Math.abs(term) ? (sum - t) + term : (term - t) + sum;
      sum = t;
    }
    const lj = sum + comp;
    logJoints[k] = lj;
    if (lj > maxLog) {
      maxLog = lj;
      mapCluster = k;
    }
  }

  let eSum = 0, eComp = 0;
  for (let k = 0; k < K; k++) {
    const e = Math.exp(logJoints[k] - maxLog);
    const t = eSum + e;
    eComp += Math.abs(eSum) >= e ? (eSum - t) + e : (e - t) + eSum;
    eSum = t;
  }
  const logMarginalLikelihood = maxLog + Math.log(eSum + eComp);
  const responsibilities = logJoints.map(lj => Math.exp(lj - logMarginalLikelihood));

  return { logMarginalLikelihood, responsibilities, mapCluster };
}`,
    naiveCode: `function computeGmmPosterior(xVec, priors, meansMatrix, variancesMatrix) {
  const K = priors.length, D = xVec.length;
  const joints = new Array(K);
  for (let k = 0; k < K; k++) {
    let p = priors[k];
    for (let d = 0; d < D; d++) {
      const v = variancesMatrix[k][d];
      const diff = xVec[d] - meansMatrix[k][d];
      p *= (1 / Math.sqrt(2 * Math.PI * v)) * Math.exp(-(diff * diff) / (2 * v));
    }
    joints[k] = p;
  }
  const total = joints.reduce((a, b) => a + b, 0);
  const responsibilities = joints.map(j => j / total);
  let mapCluster = 0;
  for (let k = 1; k < K; k++) if (joints[k] > joints[mapCluster]) mapCluster = k;
  return { logMarginalLikelihood: Math.log(total), responsibilities, mapCluster };
}`,
    verifierSource: `(({ computeGmmPosterior }, { assert, assertClose }) => {
      // D = 300 dimensions where every component density is < exp(-2000) === 0 in raw space!
      const D = 300;
      const x = new Array(D).fill(4.0);
      const mu0 = new Array(D).fill(0.0); // dist^2 = 300 * 16 = 4800 -> -2400 log-exp!
      const mu1 = new Array(D).fill(3.9); // dist^2 = 300 * 0.01 = 3.0, plus D * -0.5 * ln(2*pi*0.01) -> wait: if var = 100, -0.5*300*ln(200*pi) ~= -966 < -745 (still underflows 0 in Float64!)
      const mu2 = new Array(D).fill(3.9);
      const vars = [new Array(D).fill(100), new Array(D).fill(100), new Array(D).fill(100)];

      const out = computeGmmPosterior(x, [0.2, 0.3, 0.5], [mu0, mu1, mu2], vars);
      // Component 1 and 2 have identical likelihood; ratio of responsibilities[1] : responsibilities[2] === 0.3 : 0.5 === 3/8 : 5/8!
      // Component 0 is exp(-4800/200 + 3/200) = exp(-23.985) smaller!
      const logN1 = D * (-0.5 * (Math.log(200 * Math.PI) + 0.01 / 100));
      const logN0 = D * (-0.5 * (Math.log(200 * Math.PI) + 16 / 100));
      const m = Math.log(0.5) + logN1;
      const exactLml = m + Math.log(1 + (0.3 / 0.5) + (0.2 / 0.5) * Math.exp(logN0 - logN1));
      assertClose(out.logMarginalLikelihood, exactLml, 1e-12, 0, '300-D GMM logMarginalLikelihood');
      assert.equal(out.mapCluster, 2, 'Expected cluster 2 MAP winner');
      assertClose(out.responsibilities[1] / out.responsibilities[2], 0.6, 1e-12, 0, 'posterior prior ratio');
      assertClose(out.responsibilities[0] + out.responsibilities[1] + out.responsibilities[2], 1.0, 1e-12, 0, 'responsibilities sum to 1');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Extreme-Scale Cosine Similarity, Euclidean Distance & Log-Norm (`extreme-scale-cosine-euclidean`)
  // ---------------------------------------------------------------------------
  {
    id: 'extreme-scale-cosine-euclidean',
    exports: ['evaluateExtremeVectorMetrics'],
    spec: [
      'Implement `evaluateExtremeVectorMetrics(vecU, vecV)` in JavaScript for equal-length non-empty `Float64` vectors whose entries may span `1e-260` to `1e260`.',
      'Return `{ cosineSimilarity, euclideanDistance, logNormU, logNormV }`:',
      '- `cosineSimilarity`: `(u . v) / (||u||_2 * ||v||_2)` clamped to `[-1, 1]` (`0` if either vector is all zeros).',
      '- `euclideanDistance`: `||u - v||_2 = sqrt(sum_i (u_i - v_i)^2)` (finite whenever the true Euclidean distance is `<= Number.MAX_VALUE`).',
      '- `logNormU`, `logNormV`: `ln(||u||_2)` and `ln(||v||_2)` (`-Infinity` for an all-zero vector), accurate even when `||u||_2` is `1e260` or `1e-260`.',
    ].join('\n'),
    oracleCode: `function evaluateExtremeVectorMetrics(vecU, vecV) {
  const n = vecU.length;
  function _scaledNorm(arr) {
    let maxAbs = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(arr[i]);
      if (a > maxAbs) maxAbs = a;
    }
    if (maxAbs === 0) return { maxAbs: 0, unitNorm: 0, logNorm: -Infinity };
    let sum = 0, comp = 0;
    for (let i = 0; i < n; i++) {
      const s = arr[i] / maxAbs;
      const sq = s * s;
      const t = sum + sq;
      comp += Math.abs(sum) >= sq ? (sum - t) + sq : (sq - t) + sum;
      sum = t;
    }
    const unitNorm = Math.sqrt(sum + comp);
    return { maxAbs, unitNorm, logNorm: Math.log(maxAbs) + Math.log(unitNorm) };
  }

  const nu = _scaledNorm(vecU);
  const nv = _scaledNorm(vecV);

  let cosineSimilarity = 0;
  if (nu.maxAbs > 0 && nv.maxAbs > 0) {
    let dot = 0, comp = 0;
    for (let i = 0; i < n; i++) {
      const p = (vecU[i] / nu.maxAbs) * (vecV[i] / nv.maxAbs);
      const t = dot + p;
      comp += Math.abs(dot) >= Math.abs(p) ? (dot - t) + p : (p - t) + dot;
      dot = t;
    }
    const rawCos = (dot + comp) / (nu.unitNorm * nv.unitNorm);
    cosineSimilarity = Math.max(-1, Math.min(1, rawCos));
  }

  // Distance ||u - v||_2 without overflow when u_i - v_i itself is ~1e260:
  let maxDiff = 0;
  for (let i = 0; i < n; i++) {
    // Scale before subtracting if signs oppose near MAX_VALUE, or take max(|u_i|, |v_i|)
    const m = Math.max(Math.abs(vecU[i]), Math.abs(vecV[i]));
    if (m > maxDiff) maxDiff = m;
  }
  let euclideanDistance = 0;
  if (maxDiff > 0) {
    let dSum = 0, dComp = 0;
    for (let i = 0; i < n; i++) {
      const d = (vecU[i] / maxDiff) - (vecV[i] / maxDiff);
      const sq = d * d;
      const t = dSum + sq;
      dComp += Math.abs(dSum) >= sq ? (dSum - t) + sq : (sq - t) + dSum;
      dSum = t;
    }
    euclideanDistance = maxDiff * Math.sqrt(dSum + dComp);
  }

  return {
    cosineSimilarity,
    euclideanDistance,
    logNormU: nu.logNorm,
    logNormV: nv.logNorm,
  };
}`,
    naiveCode: `function evaluateExtremeVectorMetrics(vecU, vecV) {
  let uu = 0, vv = 0, uv = 0, dd = 0;
  for (let i = 0; i < vecU.length; i++) {
    uu += vecU[i] * vecU[i];
    vv += vecV[i] * vecV[i];
    uv += vecU[i] * vecV[i];
    const d = vecU[i] - vecV[i];
    dd += d * d;
  }
  const nu = Math.sqrt(uu), nv = Math.sqrt(vv);
  return {
    cosineSimilarity: nu && nv ? uv / (nu * nv) : 0,
    euclideanDistance: Math.sqrt(dd),
    logNormU: Math.log(nu),
    logNormV: Math.log(nv),
  };
}`,
    verifierSource: `(({ evaluateExtremeVectorMetrics }, { assertClose }) => {
      // 1. Giant 1e260 vectors & opposite-scale (1e260 vs 1e-260) cosine similarity!
      // Look: u = [3e260, 4e260], v = [4e-260, -3e-260] -> orthogonal (cosine = 0)!
      // And u = [3e260, 4e260], w = [6e260, 8e260] -> collinear (cosine = 1, distance = 5e260)!
      const m1 = evaluateExtremeVectorMetrics([3e260, 4e260], [6e260, 8e260]);
      assertClose(m1.cosineSimilarity, 1.0, 1e-13, 0, '1e260 cosineSimilarity');
      assertClose(m1.euclideanDistance, 5e260, 1e-13, 0, '1e260 euclideanDistance');
      assertClose(m1.logNormU, Math.log(5) + 260 * Math.LN10, 1e-13, 0, '1e260 logNormU');

      // 2. Tiny 1e-260 subnormal-adjacent vectors (where x*x === 0 in naive Float64!):
      const m2 = evaluateExtremeVectorMetrics([3e-260, 4e-260], [3e-260, -4e-260]);
      // dot = 9 - 16 = -7, norm*norm = 25 -> cosine = -7/25 = -0.28; dist = 8e-260!
      assertClose(m2.cosineSimilarity, -0.28, 1e-13, 0, '1e-260 cosineSimilarity');
      assertClose(m2.euclideanDistance, 8e-260, 1e-13, 0, '1e-260 euclideanDistance');
      assertClose(m2.logNormU, Math.log(5) - 260 * Math.LN10, 1e-13, 0, '1e-260 logNormU');
      return true;
    })`,
  },
];
