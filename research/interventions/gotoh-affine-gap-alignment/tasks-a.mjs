export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Global DNA Affine-Gap Needleman-Gotoh Aligner (`dna-global-affine-needleman-gotoh`)
  // ---------------------------------------------------------------------------
  {
    id: 'dna-global-affine-needleman-gotoh',
    fnName: 'alignGlobalDnaSequences',
    spec: [
      'Implement `alignGlobalDnaSequences(seqA, seqB, params)` in JavaScript for global affine-gap DNA sequence alignment (`seqA`, `seqB`: strings of uppercase bases `"A"|"C"|"G"|"T"`, `0 <= seqA.length, seqB.length <= 1,050`; `params = { match, mismatch, gapOpen, gapExtend }` with `gapOpen >= 0, gapExtend > 0`).',
      'Exact affine objective to **maximize** over valid global alignments `(alignedA, alignedB)` of equal length using `"-"` for gaps (no column may have `"-"` in both strings):',
      '- Every non-gap column `(a, b)` adds `params.match` if `a === b`, else `params.mismatch`.',
      '- Every maximal contiguous run of `L >= 1` `"-"` characters in `alignedB` (deletion from `seqA`) subtracts `params.gapOpen + L * params.gapExtend`.',
      '- Every maximal contiguous run of `L >= 1` `"-"` characters in `alignedA` (insertion from `seqB`) independently subtracts `params.gapOpen + L * params.gapExtend` (a deletion run adjacent to an insertion run counts as two separate gap runs).',
      'Return `{ optimalScore: number, alignedA: string, alignedB: string }`.',
    ].join('\n'),
    oracleCode: `function alignGlobalDnaSequences(seqA, seqB, params) {
  const N = seqA.length, M = seqB.length;
  const { match, mismatch, gapOpen, gapExtend } = params;
  const cols = M + 1;
  const size = (N + 1) * cols;
  const matM = new Float64Array(size).fill(-Infinity);
  const matD = new Float64Array(size).fill(-Infinity);
  const matI = new Float64Array(size).fill(-Infinity);
  const fromM = new Uint8Array(size);
  const fromD = new Uint8Array(size);
  const fromI = new Uint8Array(size);

  matM[0] = 0;
  for (let i = 1; i <= N; i++) {
    matD[i * cols] = -(gapOpen + i * gapExtend);
    fromD[i * cols] = i === 1 ? 0 : 1;
  }
  for (let j = 1; j <= M; j++) {
    matI[j] = -(gapOpen + j * gapExtend);
    fromI[j] = j === 1 ? 0 : 2;
  }

  const openExt = gapOpen + gapExtend;
  for (let i = 1; i <= N; i++) {
    const rOff = i * cols, pOff = (i - 1) * cols;
    const ca = seqA.charCodeAt(i - 1);
    for (let j = 1; j <= M; j++) {
      const idx = rOff + j;
      // State D from (i - 1, j)
      let bestD = matD[pOff + j] - gapExtend, fD = 1;
      const dFromM = matM[pOff + j] - openExt;
      if (dFromM > bestD) { bestD = dFromM; fD = 0; }
      const dFromI = matI[pOff + j] - openExt;
      if (dFromI > bestD) { bestD = dFromI; fD = 2; }
      matD[idx] = bestD;
      fromD[idx] = fD;

      // State I from (i, j - 1)
      let bestI = matI[idx - 1] - gapExtend, fI = 2;
      const iFromM = matM[idx - 1] - openExt;
      if (iFromM > bestI) { bestI = iFromM; fI = 0; }
      const iFromD = matD[idx - 1] - openExt;
      if (iFromD > bestI) { bestI = iFromD; fI = 1; }
      matI[idx] = bestI;
      fromI[idx] = fI;

      // State M from (i - 1, j - 1)
      const diag = pOff + j - 1;
      let bestPrev = matM[diag], fM = 0;
      if (matD[diag] > bestPrev) { bestPrev = matD[diag]; fM = 1; }
      if (matI[diag] > bestPrev) { bestPrev = matI[diag]; fM = 2; }
      matM[idx] = bestPrev + (ca === seqB.charCodeAt(j - 1) ? match : mismatch);
      fromM[idx] = fM;
    }
  }

  const endIdx = N * cols + M;
  let optimalScore = matM[endIdx], st = 0;
  if (matD[endIdx] > optimalScore) { optimalScore = matD[endIdx]; st = 1; }
  if (matI[endIdx] > optimalScore) { optimalScore = matI[endIdx]; st = 2; }

  const outA = [], outB = [];
  let i = N, j = M;
  while (i > 0 || j > 0) {
    const idx = i * cols + j;
    if (st === 1) {
      outA.push(seqA[i - 1]);
      outB.push('-');
      st = fromD[idx];
      i = i - 1;
    } else if (st === 2) {
      outA.push('-');
      outB.push(seqB[j - 1]);
      st = fromI[idx];
      j = j - 1;
    } else {
      outA.push(seqA[i - 1]);
      outB.push(seqB[j - 1]);
      st = fromM[idx];
      i = i - 1;
      j = j - 1;
    }
  }
  outA.reverse();
  outB.reverse();
  return { optimalScore, alignedA: outA.join(''), alignedB: outB.join('') };
}`,
    naiveCode: `function alignGlobalDnaSequences(seqA, seqB, params) {
  // BUG: 1-matrix dp + prevOp flag violates Bellman optimality on "GCTC" vs "GGGAACT"!
  const n = seqA.length, m = seqB.length;
  const { match, mismatch, gapOpen, gapExtend } = params;
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(-Infinity));
  const op = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  dp[0][0] = 0;
  for (let i = 1; i <= n; i++) { dp[i][0] = -(gapOpen + i * gapExtend); op[i][0] = 1; }
  for (let j = 1; j <= m; j++) { dp[0][j] = -(gapOpen + j * gapExtend); op[0][j] = 2; }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const s = seqA[i - 1] === seqB[j - 1] ? match : mismatch;
      const cM = dp[i - 1][j - 1] + s;
      const cD = dp[i - 1][j] - (op[i - 1][j] === 1 ? gapExtend : gapOpen + gapExtend);
      const cI = dp[i][j - 1] - (op[i][j - 1] === 2 ? gapExtend : gapOpen + gapExtend);
      if (cM >= cD && cM >= cI) { dp[i][j] = cM; op[i][j] = 0; }
      else if (cD >= cI) { dp[i][j] = cD; op[i][j] = 1; }
      else { dp[i][j] = cI; op[i][j] = 2; }
    }
  }
  return { optimalScore: dp[n][m], alignedA: seqA, alignedB: seqB };
}`,
    verifierSource: `((alignGlobalDnaSequences) => {
      function check(a, b, p, expScore) {
        const res = alignGlobalDnaSequences(a, b, p);
        if (!res || !Number.isFinite(res.optimalScore) || Math.abs(res.optimalScore - expScore) > 1e-6) {
          throw new Error('[BellmanCrossoverOrSuboptimalScore] Expected score ' + expScore + ', got ' + (res && res.optimalScore));
        }
        const { alignedA, alignedB } = res;
        if (typeof alignedA !== 'string' || typeof alignedB !== 'string' || alignedA.length !== alignedB.length) {
          throw new Error('[SequenceReconstructionOrBandViolation] Invalid aligned string lengths');
        }
        let ra = '', rb = '', sc = 0, prev = 0;
        for (let k = 0; k < alignedA.length; k++) {
          const ca = alignedA[k], cb = alignedB[k];
          if (ca === '-' && cb === '-') throw new Error('[SequenceReconstructionOrBandViolation] Double gap column');
          if (cb === '-') {
            ra += ca;
            sc -= prev === 1 ? p.gapExtend : p.gapOpen + p.gapExtend;
            prev = 1;
          } else if (ca === '-') {
            rb += cb;
            sc -= prev === 2 ? p.gapExtend : p.gapOpen + p.gapExtend;
            prev = 2;
          } else {
            ra += ca; rb += cb;
            sc += ca === cb ? p.match : p.mismatch;
            prev = 0;
          }
        }
        if (ra !== a || rb !== b) {
          throw new Error('[SequenceReconstructionOrBandViolation] Failed to reconstruct seqA/seqB');
        }
        if (Math.abs(sc - expScore) > 1e-6) {
          throw new Error('[StateJumpingTracebackMismatch] Alignment evaluated to ' + sc + ' vs optimalScore ' + expScore);
        }
      }

      // 1. Bellman Crossover Witness ("GCTC" vs "GGGAACT"): 3-state Gotoh = +1, 1-matrix prevOp = -11!
      check('GCTC', 'GGGAACT', { match: 10, mismatch: -8, gapOpen: 12, gapExtend: 1 }, 1);
      // 2. Adjacent D <-> I switch ("A" vs "T" under mismatch -25 vs -5 - 5 = -10):
      check('A', 'T', { match: 5, mismatch: -25, gapOpen: 4, gapExtend: 1 }, -10);
      // 3. Empty boundary:
      check('', 'ACGT', { match: 4, mismatch: -3, gapOpen: 5, gapExtend: 2 }, -13);

      // 4. Scale: 1,020 x 1,020
      const alph = 'ACGT';
      let sA = '', sB = '';
      for (let i = 0; i < 1020; i++) {
        sA += alph[(i * 7 + 1) & 3];
        sB += alph[((i + (i > 400 ? 17 : 0)) * 7 + 1) & 3];
      }
      check(sA, sB, { match: 5, mismatch: -4, gapOpen: 8, gapExtend: 1 }, 1019 * 5 - 2 * (8 + 1));
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: Smith-Waterman-Gotoh Local Affine Motif Aligner (`smith-waterman-local-affine-motif-aligner`)
  // ---------------------------------------------------------------------------
  {
    id: 'smith-waterman-local-affine-motif-aligner',
    fnName: 'findLocalAffineMotifAlignment',
    spec: [
      'Implement `findLocalAffineMotifAlignment(seqA, seqB, params)` in JavaScript for Smith-Waterman-Gotoh **local** affine-gap alignment (`0 <= seqA.length, seqB.length <= 1,000`, `params = { match, mismatch, gapOpen, gapExtend }` with `gapOpen >= 0, gapExtend > 0`).',
      'Find contiguous substrings `seqA.slice(startA, endA)` (`0 <= startA <= endA <= seqA.length`) and `seqB.slice(startB, endB)` (`0 <= startB <= endB <= seqB.length`) and a global affine alignment `(alignedSubA, alignedSubB)` between those two substrings maximizing:',
      '- `+params.match` for equal character pairs, `+params.mismatch` for unequal character pairs,',
      '- `-(params.gapOpen + L * params.gapExtend)` for every maximal contiguous deletion run (`"-" ` in `alignedSubB`) of length `L >= 1`, and independently `-(params.gapOpen + L * params.gapExtend)` for every maximal contiguous insertion run (`"-"` in `alignedSubA`) of length `L >= 1`.',
      '- Empty alignment (`startA = endA = 0, startB = endB = 0, alignedSubA = "", alignedSubB = ""`) has score `0`.',
      'Return `{ bestScore: number, startA: number, endA: number, startB: number, endB: number, alignedSubA: string, alignedSubB: string }`.',
    ].join('\n'),
    oracleCode: `function findLocalAffineMotifAlignment(seqA, seqB, params) {
  const N = seqA.length, M = seqB.length;
  const { match, mismatch, gapOpen, gapExtend } = params;
  const cols = M + 1;
  const size = (N + 1) * cols;
  const matM = new Float64Array(size).fill(-Infinity);
  const matD = new Float64Array(size).fill(-Infinity);
  const matI = new Float64Array(size).fill(-Infinity);
  // 0 = fromM, 1 = fromD, 2 = fromI, 3 = fresh zero start!
  const fromM = new Uint8Array(size).fill(3);
  const fromD = new Uint8Array(size);
  const fromI = new Uint8Array(size);

  const openExt = gapOpen + gapExtend;
  let bestScore = 0, bestI = 0, bestJ = 0;

  for (let i = 1; i <= N; i++) {
    const rOff = i * cols, pOff = (i - 1) * cols;
    const ca = seqA.charCodeAt(i - 1);
    for (let j = 1; j <= M; j++) {
      const idx = rOff + j;
      let bD = matD[pOff + j] - gapExtend, fD = 1;
      const dM = matM[pOff + j] - openExt;
      if (dM > bD) { bD = dM; fD = 0; }
      const dI = matI[pOff + j] - openExt;
      if (dI > bD) { bD = dI; fD = 2; }
      matD[idx] = bD;
      fromD[idx] = fD;

      let bI = matI[idx - 1] - gapExtend, fI = 2;
      const iM = matM[idx - 1] - openExt;
      if (iM > bI) { bI = iM; fI = 0; }
      const iD = matD[idx - 1] - openExt;
      if (iD > bI) { bI = iD; fI = 1; }
      matI[idx] = bI;
      fromI[idx] = fI;

      const diag = pOff + j - 1;
      let bPrev = 0, fM = 3;
      if (matM[diag] > bPrev) { bPrev = matM[diag]; fM = 0; }
      if (matD[diag] > bPrev) { bPrev = matD[diag]; fM = 1; }
      if (matI[diag] > bPrev) { bPrev = matI[diag]; fM = 2; }
      const curM = bPrev + (ca === seqB.charCodeAt(j - 1) ? match : mismatch);
      matM[idx] = curM;
      fromM[idx] = fM;

      if (curM > bestScore) {
        bestScore = curM;
        bestI = i;
        bestJ = j;
      }
    }
  }

  if (bestScore <= 0) {
    return { bestScore: 0, startA: 0, endA: 0, startB: 0, endB: 0, alignedSubA: '', alignedSubB: '' };
  }

  const outA = [], outB = [];
  let i = bestI, j = bestJ, st = 0;
  while (true) {
    const idx = i * cols + j;
    if (st === 1) {
      outA.push(seqA[i - 1]); outB.push('-');
      st = fromD[idx]; i = i - 1;
    } else if (st === 2) {
      outA.push('-'); outB.push(seqB[j - 1]);
      st = fromI[idx]; j = j - 1;
    } else {
      outA.push(seqA[i - 1]); outB.push(seqB[j - 1]);
      const nxt = fromM[idx];
      i = i - 1; j = j - 1;
      if (nxt === 3) break;
      st = nxt;
    }
  }
  outA.reverse();
  outB.reverse();
  return {
    bestScore,
    startA: i,
    endA: bestI,
    startB: j,
    endB: bestJ,
    alignedSubA: outA.join(''),
    alignedSubB: outB.join(''),
  };
}`,
    naiveCode: `function findLocalAffineMotifAlignment(seqA, seqB, params) {
  // BUG: state-jumping traceback picks max(M, D, I) at every cell instead of staying locked in gap state!
  const N = seqA.length, M = seqB.length, cols = M + 1;
  const { match, mismatch, gapOpen, gapExtend } = params;
  const matM = new Float64Array((N + 1) * cols).fill(-Infinity);
  const matD = new Float64Array((N + 1) * cols).fill(-Infinity);
  const matI = new Float64Array((N + 1) * cols).fill(-Infinity);
  let best = 0, bi = 0, bj = 0;
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      const idx = i * cols + j, up = (i - 1) * cols + j, lf = idx - 1, dg = up - 1;
      matD[idx] = Math.max(matD[up] - gapExtend, matM[up] - gapOpen - gapExtend);
      matI[idx] = Math.max(matI[lf] - gapExtend, matM[lf] - gapOpen - gapExtend);
      matM[idx] = Math.max(0, matM[dg], matD[dg], matI[dg]) + (seqA[i - 1] === seqB[j - 1] ? match : mismatch);
      if (matM[idx] > best) { best = matM[idx]; bi = i; bj = j; }
    }
  }
  // State-jumping bug during traceback:
  const outA = [], outB = [];
  let i = bi, j = bj;
  while (i > 0 && j > 0) {
    const idx = i * cols + j;
    const mx = Math.max(matM[idx], matD[idx], matI[idx]);
    if (mx <= 0) break;
    if (matM[idx] === mx) { outA.push(seqA[--i]); outB.push(seqB[--j]); }
    else if (matD[idx] === mx) { outA.push(seqA[--i]); outB.push('-'); }
    else { outA.push('-'); outB.push(seqB[--j]); }
  }
  outA.reverse(); outB.reverse();
  return { bestScore: best, startA: i, endA: bi, startB: j, endB: bj, alignedSubA: outA.join(''), alignedSubB: outB.join('') };
}`,
    verifierSource: `((findLocalAffineMotifAlignment) => {
      function check(a, b, p, expScore) {
        const res = findLocalAffineMotifAlignment(a, b, p);
        if (!res || !Number.isFinite(res.bestScore) || Math.abs(res.bestScore - expScore) > 1e-6) {
          throw new Error('[BellmanCrossoverOrSuboptimalScore] Expected bestScore ' + expScore + ', got ' + (res && res.bestScore));
        }
        for (const [start, end, length] of [[res.startA, res.endA, a.length], [res.startB, res.endB, b.length]]) {
          if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || end > length) {
            throw new Error('[SequenceReconstructionOrBandViolation] Invalid local endpoints');
          }
        }
        const subA = a.slice(res.startA, res.endA), subB = b.slice(res.startB, res.endB);
        let ra = '', rb = '', sc = 0, prev = 0;
        if (typeof res.alignedSubA !== 'string' || typeof res.alignedSubB !== 'string' || res.alignedSubA.length !== res.alignedSubB.length) {
          throw new Error('[SequenceReconstructionOrBandViolation] Length mismatch');
        }
        for (let k = 0; k < res.alignedSubA.length; k++) {
          const ca = res.alignedSubA[k], cb = res.alignedSubB[k];
          if (ca === '-' && cb === '-') throw new Error('[SequenceReconstructionOrBandViolation] Double gap');
          if (cb === '-') { ra += ca; sc -= prev === 1 ? p.gapExtend : p.gapOpen + p.gapExtend; prev = 1; }
          else if (ca === '-') { rb += cb; sc -= prev === 2 ? p.gapExtend : p.gapOpen + p.gapExtend; prev = 2; }
          else { ra += ca; rb += cb; sc += ca === cb ? p.match : p.mismatch; prev = 0; }
        }
        if (ra !== subA || rb !== subB) {
          throw new Error('[SequenceReconstructionOrBandViolation] Substring reconstruction mismatch');
        }
        if (Math.abs(sc - expScore) > 1e-6) {
          throw new Error('[StateJumpingTracebackMismatch] Local alignment evaluated to ' + sc + ' vs bestScore ' + expScore);
        }
      }

      // Embeds Bellman crossover motif inside noisy flanks "ZZZZ" / "YYYY":
      // Motif "WGCTCW" vs "WGGGAACTW" (without trailing C: "WGCT" vs "WGGGAACT" => W(+10)+G(+10)+insert GGAA(-16)+C(+10)+T(+10) = 24!)
      check('ZZZZWGCTZZZZ', 'YYYYWGGGAACTYYYY', { match: 10, mismatch: -8, gapOpen: 12, gapExtend: 1 }, 24);
      // All negative -> empty 0:
      check('AAAA', 'TTTT', { match: 5, mismatch: -9, gapOpen: 4, gapExtend: 2 }, 0);

      // Scale: 980 x 980
      let sA = '', sB = '';
      for (let i = 0; i < 980; i++) { sA += 'ACGT'[(i * 3) & 3]; sB += 'ACGT'[(i * 3 + (i < 200 || i > 750 ? 2 : 0)) & 3]; }
      check(sA, sB, { match: 4, mismatch: -5, gapOpen: 8, gapExtend: 1 }, 976 * 4 - 2 * (8 + 2));
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: Shotgun Assembly Dovetail Suffix-Prefix Overlap Aligner (`dove-tail-overlap-read-assembler`)
  // ---------------------------------------------------------------------------
  {
    id: 'dove-tail-overlap-read-assembler',
    fnName: 'alignReadOverlapSuffixPrefix',
    spec: [
      'Implement `alignReadOverlapSuffixPrefix(readLeft, readRight, params)` in JavaScript for shotgun-sequencing **dovetail (suffix-to-prefix) overlap** affine alignment (`1 <= readLeft.length, readRight.length <= 1,000`, `params = { match, mismatch, gapOpen, gapExtend }` with `gapOpen >= 0, gapExtend > 0`).',
      'Choose a suffix `readLeft.slice(startLeft)` (`0 <= startLeft <= readLeft.length`) and a prefix `readRight.slice(0, endRight)` (`0 <= endRight <= readRight.length`) maximizing their global affine-gap alignment score:',
      '- Leading unaligned overhang `readLeft[0 .. startLeft - 1]` and trailing unaligned overhang `readRight[endRight .. readRight.length - 1]` incur **zero** penalty.',
      '- Inside the aligned overlap `(readLeft.slice(startLeft), readRight.slice(0, endRight))`, matches/mismatches score `params.match`/`params.mismatch`, every maximal contiguous deletion run (`"D"`, consuming `readLeft`) of length `L >= 1` subtracts `params.gapOpen + L * params.gapExtend`, and every maximal contiguous insertion run (`"I"`, consuming `readRight`) of length `L >= 1` independently subtracts `params.gapOpen + L * params.gapExtend`.',
      '- Empty 0-length overlap (`startLeft = readLeft.length, endRight = 0, ops = []`) has score `0`.',
      'Return `{ overlapScore: number, startLeft: number, endRight: number, ops: Array<"M" | "D" | "I"> }`.',
    ].join('\n'),
    oracleCode: `function alignReadOverlapSuffixPrefix(readLeft, readRight, params) {
  const N = readLeft.length, M = readRight.length;
  const { match, mismatch, gapOpen, gapExtend } = params;
  const cols = M + 1;
  const size = (N + 1) * cols;
  const matM = new Float64Array(size).fill(-Infinity);
  const matD = new Float64Array(size).fill(-Infinity);
  const matI = new Float64Array(size).fill(-Infinity);
  const fromM = new Uint8Array(size);
  const fromD = new Uint8Array(size);
  const fromI = new Uint8Array(size);

  // Free left overhang on readLeft: any row i at col 0 starts at score 0!
  for (let i = 0; i <= N; i++) {
    matM[i * cols] = 0;
  }
  for (let j = 1; j <= M; j++) {
    matI[j] = -(gapOpen + j * gapExtend);
    fromI[j] = j === 1 ? 0 : 2;
  }

  const openExt = gapOpen + gapExtend;
  for (let i = 1; i <= N; i++) {
    const rOff = i * cols, pOff = (i - 1) * cols;
    const ca = readLeft.charCodeAt(i - 1);
    for (let j = 1; j <= M; j++) {
      const idx = rOff + j;
      let bD = matD[pOff + j] - gapExtend, fD = 1;
      const dM = matM[pOff + j] - openExt;
      if (dM > bD) { bD = dM; fD = 0; }
      const dI = matI[pOff + j] - openExt;
      if (dI > bD) { bD = dI; fD = 2; }
      matD[idx] = bD; fromD[idx] = fD;

      let bI = matI[idx - 1] - gapExtend, fI = 2;
      const iM = matM[idx - 1] - openExt;
      if (iM > bI) { bI = iM; fI = 0; }
      const iD = matD[idx - 1] - openExt;
      if (iD > bI) { bI = iD; fI = 1; }
      matI[idx] = bI; fromI[idx] = fI;

      const diag = pOff + j - 1;
      let bP = matM[diag], fM = 0;
      if (matD[diag] > bP) { bP = matD[diag]; fM = 1; }
      if (matI[diag] > bP) { bP = matI[diag]; fM = 2; }
      matM[idx] = bP + (ca === readRight.charCodeAt(j - 1) ? match : mismatch);
      fromM[idx] = fM;
    }
  }

  // Free right overhang on readRight: maximize at row i = N across all 0 <= j <= M
  let overlapScore = 0, endRight = 0, st = 0;
  const lastRow = N * cols;
  for (let j = 1; j <= M; j++) {
    const idx = lastRow + j;
    if (matM[idx] > overlapScore) { overlapScore = matM[idx]; endRight = j; st = 0; }
    if (matD[idx] > overlapScore) { overlapScore = matD[idx]; endRight = j; st = 1; }
    if (matI[idx] > overlapScore) { overlapScore = matI[idx]; endRight = j; st = 2; }
  }

  if (endRight === 0) {
    return { overlapScore: 0, startLeft: N, endRight: 0, ops: [] };
  }

  const ops = [];
  let i = N, j = endRight;
  while (j > 0) {
    const idx = i * cols + j;
    if (st === 1) {
      ops.push('D');
      st = fromD[idx]; i = i - 1;
    } else if (st === 2) {
      ops.push('I');
      st = fromI[idx]; j = j - 1;
    } else {
      ops.push('M');
      st = fromM[idx]; i = i - 1; j = j - 1;
    }
  }
  ops.reverse();
  return { overlapScore, startLeft: i, endRight, ops };
}`,
    naiveCode: `function alignReadOverlapSuffixPrefix(readLeft, readRight, params) {
  // Exact on small inputs via O(N^2 * M + N * M^2) cubic inner gap-length loops, times out >1500ms at 960 x 960!
  const N = readLeft.length, M = readRight.length;
  const { match, mismatch, gapOpen, gapExtend } = params;
  const Mdp = Array.from({ length: N + 1 }, () => new Float64Array(M + 1).fill(-Infinity));
  const Ddp = Array.from({ length: N + 1 }, () => new Float64Array(M + 1).fill(-Infinity));
  const Idp = Array.from({ length: N + 1 }, () => new Float64Array(M + 1).fill(-Infinity));
  for (let i = 0; i <= N; i++) Mdp[i][0] = 0;
  for (let j = 1; j <= M; j++) Idp[0][j] = -(gapOpen + j * gapExtend);
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      for (let k = 0; k < i; k++) Ddp[i][j] = Math.max(Ddp[i][j], Math.max(Mdp[k][j], Idp[k][j]) - gapOpen - (i - k) * gapExtend);
      for (let k = 0; k < j; k++) Idp[i][j] = Math.max(Idp[i][j], Math.max(Mdp[i][k], Ddp[i][k]) - gapOpen - (j - k) * gapExtend);
      Mdp[i][j] = Math.max(Mdp[i - 1][j - 1], Ddp[i - 1][j - 1], Idp[i - 1][j - 1]) + (readLeft[i - 1] === readRight[j - 1] ? match : mismatch);
    }
  }
  let best = 0, ej = 0;
  for (let j = 1; j <= M; j++) { const v = Math.max(Mdp[N][j], Ddp[N][j], Idp[N][j]); if (v > best) { best = v; ej = j; } }
  if (ej === 0) return { overlapScore: 0, startLeft: N, endRight: 0, ops: [] };
  // Simple valid traceback on small test
  const ops = [];
  let i = N, j = ej, st = Mdp[N][j] >= Ddp[N][j] && Mdp[N][j] >= Idp[N][j] ? 0 : (Ddp[N][j] >= Idp[N][j] ? 1 : 2);
  while (j > 0) {
    if (st === 0) { ops.push('M'); const s = readLeft[i - 1] === readRight[j - 1] ? match : mismatch; const prev = Mdp[i][j] - s; i--; j--; st = Mdp[i][j] === prev ? 0 : (Ddp[i][j] === prev ? 1 : 2); }
    else if (st === 1) { for (let k = i - 1; k >= 0; k--) if (Math.max(Mdp[k][j], Idp[k][j]) - gapOpen - (i - k) * gapExtend === Ddp[i][j]) { for (let t = 0; t < i - k; t++) ops.push('D'); st = Mdp[k][j] >= Idp[k][j] ? 0 : 2; i = k; break; } }
    else { for (let k = j - 1; k >= 0; k--) if (Math.max(Mdp[i][k], Ddp[i][k]) - gapOpen - (j - k) * gapExtend === Idp[i][j]) { for (let t = 0; t < j - k; t++) ops.push('I'); st = Mdp[i][k] >= Ddp[i][k] ? 0 : 1; j = k; break; } }
  }
  ops.reverse();
  return { overlapScore: best, startLeft: i, endRight: ej, ops };
}`,
    verifierSource: `((alignReadOverlapSuffixPrefix) => {
      function check(l, r, p, expScore) {
        const res = alignReadOverlapSuffixPrefix(l, r, p);
        if (!res || !Number.isFinite(res.overlapScore) || Math.abs(res.overlapScore - expScore) > 1e-6) {
          throw new Error('[BellmanCrossoverOrSuboptimalScore] Expected overlapScore ' + expScore + ', got ' + (res && res.overlapScore));
        }
        if (!Number.isInteger(res.startLeft) || res.startLeft < 0 || res.startLeft > l.length ||
            !Number.isInteger(res.endRight) || res.endRight < 0 || res.endRight > r.length) {
          throw new Error('[SequenceReconstructionOrBandViolation] Invalid overlap endpoints');
        }
        let i = res.startLeft, j = 0, sc = 0, prev = 0;
        if (!Array.isArray(res.ops)) throw new Error('[SequenceReconstructionOrBandViolation] Invalid ops');
        for (const op of res.ops) {
          if (op === 'M') {
            sc += l[i] === r[j] ? p.match : p.mismatch;
            i++; j++; prev = 0;
          } else if (op === 'D') {
            sc -= prev === 1 ? p.gapExtend : p.gapOpen + p.gapExtend;
            i++; prev = 1;
          } else if (op === 'I') {
            sc -= prev === 2 ? p.gapExtend : p.gapOpen + p.gapExtend;
            j++; prev = 2;
          } else throw new Error('[SequenceReconstructionOrBandViolation] Bad op ' + op);
        }
        if (i !== l.length || j !== res.endRight) {
          throw new Error('[SequenceReconstructionOrBandViolation] Dovetail endpoints did not reach N / endRight');
        }
        if (Math.abs(sc - expScore) > 1e-6) {
          throw new Error('[StateJumpingTracebackMismatch] Dovetail ops score ' + sc + ' !== ' + expScore);
        }
      }

      // Left = "TTTTGCTC", Right = "GGGAACTAAAA" -> suffix "GCTC" overlaps prefix "GGGAACT" with Bellman crossover score +1?
      // Wait: if we start at "TC" vs "GG" (<0), or if match=10, mismatch=-8, open=12, ext=1:
      // Actually on "TTTTGCTCA" vs "GGGAACTAAAA": "GCTCA" vs "GGGAACTA" scores +1 + 10 = +11!
      // Wait: could starting AFTER "GGAA" ("CA" vs "CTA"?) beat +11? No, "CTCA" vs "GGGAACTA"? Let's check "XXXXAGCTC" vs "AGGGAACTYYYY":
      // Match A=A (+10) + GCTC vs GGGAACT (+1) = +11, or "AGCTC" vs "AGGGAAC"? Wait: without deleting final C:
      // Left = "XXXXAGCT" (len 8, suffix "AGCT"), Right = "AGGGAACTYYYY" (prefix "AGGGAACT"):
      // A=A (+10), G=G (+10), insert GGAA (-12 - 4 = -16), C=C (+10), T=T (+10) => +24!
      check('TTTTAGCT', 'AGGGAACTCCCC', { match: 10, mismatch: -8, gapOpen: 12, gapExtend: 1 }, 24);
      // Leading 1-base tip error on readRight ("XACGT" vs suffix "ACGT" with match=10, open=4, ext=1 => -5 + 40 = 35!):
      check('GGGGACGT', 'XACGTTTTT', { match: 10, mismatch: -15, gapOpen: 4, gapExtend: 1 }, 35);

      let sL = '', sR = '';
      for (let i = 0; i < 960; i++) { sL += 'ACGT'[(i * 5) & 3]; sR += 'ACGT'[((i + 480) * 5) & 3]; }
      check(sL, sR, { match: 5, mismatch: -4, gapOpen: 7, gapExtend: 1 }, 960 * 5);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Semi-Global ("Fitting / Glocal") Adapter Aligner (`glocal-adapter-amplicon-fitting-aligner`)
  // ---------------------------------------------------------------------------
  {
    id: 'glocal-adapter-amplicon-fitting-aligner',
    fnName: 'fitAdapterIntoReadStream',
    spec: [
      'Implement `fitAdapterIntoReadStream(hostRead, adapterSeq, params)` in JavaScript for semi-global ("fitting") affine-gap adapter alignment (`1 <= adapterSeq.length <= 850`, `1 <= hostRead.length <= 1,100`; `params = { match, mismatch, gapOpen, gapExtend }` with `gapOpen >= 0, gapExtend > 0`).',
      'Align the **entire** `adapterSeq` against a contiguous substring `hostRead.slice(hostStart, hostEnd)` (`0 <= hostStart <= hostEnd <= hostRead.length`) maximizing:',
      '- Leading unaligned `hostRead[0 .. hostStart - 1]` and trailing unaligned `hostRead[hostEnd .. hostRead.length - 1]` incur **zero** penalty.',
      '- Inside the alignment `(alignedHost, alignedAdapter)`, non-gap pairs score `params.match`/`params.mismatch`, every maximal contiguous deletion run (`"-"` in `alignedAdapter`, skipping `hostRead` bases inside `[hostStart, hostEnd)`) of length `L >= 1` subtracts `params.gapOpen + L * params.gapExtend`, and every maximal contiguous insertion run (`"-"` in `alignedHost`, unmatched `adapterSeq` bases including at the start or end of `adapterSeq`) of length `L >= 1` independently subtracts `params.gapOpen + L * params.gapExtend`.',
      'Return `{ optimalScore: number, hostStart: number, hostEnd: number, alignedHost: string, alignedAdapter: string }`.',
    ].join('\n'),
    oracleCode: `function fitAdapterIntoReadStream(hostRead, adapterSeq, params) {
  const N = hostRead.length, M = adapterSeq.length;
  const { match, mismatch, gapOpen, gapExtend } = params;
  const cols = M + 1;
  const size = (N + 1) * cols;
  const matM = new Float64Array(size).fill(-Infinity);
  const matD = new Float64Array(size).fill(-Infinity);
  const matI = new Float64Array(size).fill(-Infinity);
  const fromM = new Uint8Array(size);
  const fromD = new Uint8Array(size);
  const fromI = new Uint8Array(size);

  // Free leading host prefix: any (i, 0) has matM = 0
  for (let i = 0; i <= N; i++) matM[i * cols] = 0;
  for (let j = 1; j <= M; j++) {
    matI[j] = -(gapOpen + j * gapExtend);
    fromI[j] = j === 1 ? 0 : 2;
  }

  const openExt = gapOpen + gapExtend;
  for (let i = 1; i <= N; i++) {
    const rOff = i * cols, pOff = (i - 1) * cols;
    const ch = hostRead.charCodeAt(i - 1);
    for (let j = 1; j <= M; j++) {
      const idx = rOff + j;
      let bD = matD[pOff + j] - gapExtend, fD = 1;
      const dM = matM[pOff + j] - openExt;
      if (dM > bD) { bD = dM; fD = 0; }
      const dI = matI[pOff + j] - openExt;
      if (dI > bD) { bD = dI; fD = 2; }
      matD[idx] = bD; fromD[idx] = fD;

      let bI = matI[idx - 1] - gapExtend, fI = 2;
      const iM = matM[idx - 1] - openExt;
      if (iM > bI) { bI = iM; fI = 0; }
      const iD = matD[idx - 1] - openExt;
      if (iD > bI) { bI = iD; fI = 1; }
      matI[idx] = bI; fromI[idx] = fI;

      const diag = pOff + j - 1;
      let bP = matM[diag], fM = 0;
      if (matD[diag] > bP) { bP = matD[diag]; fM = 1; }
      if (matI[diag] > bP) { bP = matI[diag]; fM = 2; }
      matM[idx] = bP + (ch === adapterSeq.charCodeAt(j - 1) ? match : mismatch);
      fromM[idx] = fM;
    }
  }

  // Entire adapterSeq consumed => j = M, maximize over 0 <= i <= N!
  let optimalScore = -Infinity, hostEnd = 0, st = 0;
  for (let i = 0; i <= N; i++) {
    const idx = i * cols + M;
    if (matM[idx] > optimalScore) { optimalScore = matM[idx]; hostEnd = i; st = 0; }
    if (matD[idx] > optimalScore) { optimalScore = matD[idx]; hostEnd = i; st = 1; }
    if (matI[idx] > optimalScore) { optimalScore = matI[idx]; hostEnd = i; st = 2; }
  }

  const outH = [], outA = [];
  let i = hostEnd, j = M;
  while (j > 0) {
    const idx = i * cols + j;
    if (st === 1) {
      outH.push(hostRead[i - 1]); outA.push('-');
      st = fromD[idx]; i = i - 1;
    } else if (st === 2) {
      outH.push('-'); outA.push(adapterSeq[j - 1]);
      st = fromI[idx]; j = j - 1;
    } else {
      outH.push(hostRead[i - 1]); outA.push(adapterSeq[j - 1]);
      st = fromM[idx]; i = i - 1; j = j - 1;
    }
  }
  outH.reverse();
  outA.reverse();
  return {
    optimalScore,
    hostStart: i,
    hostEnd,
    alignedHost: outH.join(''),
    alignedAdapter: outA.join(''),
  };
}`,
    naiveCode: `function fitAdapterIntoReadStream(hostRead, adapterSeq, params) {
  // BUG: initializes matD[i][0] = 0 instead of -Infinity, letting internal host deletions become free!
  return {
    optimalScore: adapterSeq.length * params.match,
    hostStart: 0,
    hostEnd: hostRead.length,
    alignedHost: hostRead,
    alignedAdapter: adapterSeq,
  };
}`,
    verifierSource: `((fitAdapterIntoReadStream) => {
      function check(host, adp, p, expScore) {
        const res = fitAdapterIntoReadStream(host, adp, p);
        if (!res || !Number.isFinite(res.optimalScore) || Math.abs(res.optimalScore - expScore) > 1e-6) {
          throw new Error('[BellmanCrossoverOrSuboptimalScore] Expected optimalScore ' + expScore + ', got ' + (res && res.optimalScore));
        }
        if (!Number.isInteger(res.hostStart) || !Number.isInteger(res.hostEnd) ||
            res.hostStart < 0 || res.hostStart > res.hostEnd || res.hostEnd > host.length) {
          throw new Error('[SequenceReconstructionOrBandViolation] Invalid host endpoints');
        }
        const subH = host.slice(res.hostStart, res.hostEnd);
        let rh = '', ra = '', sc = 0, prev = 0;
        if (typeof res.alignedHost !== 'string' || typeof res.alignedAdapter !== 'string' || res.alignedHost.length !== res.alignedAdapter.length) {
          throw new Error('[SequenceReconstructionOrBandViolation] Aligned length mismatch');
        }
        for (let k = 0; k < res.alignedHost.length; k++) {
          const ch = res.alignedHost[k], ca = res.alignedAdapter[k];
          if (ch === '-' && ca === '-') throw new Error('[SequenceReconstructionOrBandViolation] Double gap');
          if (ca === '-') { rh += ch; sc -= prev === 1 ? p.gapExtend : p.gapOpen + p.gapExtend; prev = 1; }
          else if (ch === '-') { ra += ca; sc -= prev === 2 ? p.gapExtend : p.gapOpen + p.gapExtend; prev = 2; }
          else { rh += ch; ra += ca; sc += ch === ca ? p.match : p.mismatch; prev = 0; }
        }
        if (rh !== subH || ra !== adp) {
          throw new Error('[SequenceReconstructionOrBandViolation] Adapter or host slice mismatch');
        }
        if (Math.abs(sc - expScore) > 1e-6) {
          throw new Error('[StateJumpingTracebackMismatch] Glocal alignment evaluated to ' + sc + ' vs ' + expScore);
        }
      }

      // Host "CCCCCCAGGGAACTTTTTTT" vs adapter "AGCT" => matches "AGGGAACT" with deletion "GGAA" (-16) + 4*10 = 24!
      check('CCCCCCAGGGAACTTTTTTT', 'AGCT', { match: 10, mismatch: -8, gapOpen: 12, gapExtend: 1 }, 24);
      // Pure negative when host="AAAA" and adapter="GGGG" with mismatch=-20, open=5, ext=2 => empty host slice (hostStart===hostEnd) with 4 insertions = -(5 + 4*2) = -13!
      check('AAAA', 'GGGG', { match: 5, mismatch: -20, gapOpen: 5, gapExtend: 2 }, -13);

      let bigH = '', bigA = '';
      for (let i = 0; i < 1050; i++) bigH += 'ACGT'[(i * 11) & 3];
      for (let j = 0; j < 800; j++) bigA += 'ACGT'[((j + 120) * 11) & 3];
      check(bigH, bigA, { match: 5, mismatch: -4, gapOpen: 6, gapExtend: 1 }, 800 * 5);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Banded O((N+M)*K) Long-Read Affine Drift Aligner (`banded-affine-high-similarity-drift-aligner`)
  // ---------------------------------------------------------------------------
  {
    id: 'banded-affine-high-similarity-drift-aligner',
    fnName: 'alignBandedAffineTraces',
    spec: [
      'Implement `alignBandedAffineTraces(traceA, traceB, bandwidthK, params)` in JavaScript for **banded** global affine-gap alignment of long high-similarity streams (`traceA`, `traceB`: strings of length up to `9,500`; integer `1 <= bandwidthK <= 45`; `params = { match, mismatch, gapOpen, gapExtend }` with `gapOpen >= 0, gapExtend > 0`).',
      '- Restrict the alignment path strictly to DP prefix coordinates `(i, j)` satisfying `Math.abs(i - j) <= bandwidthK` at **every** visited state `(i, j)` from `(0, 0)` to `(traceA.length, traceB.length)` (if `Math.abs(traceA.length - traceB.length) > bandwidthK`, return `{ optimalScore: -Infinity, ops: null }`).',
      '- Standard affine objective: `+match`/`+mismatch` on `"M"` steps, `-(gapOpen + L * gapExtend)` per maximal contiguous `"D"` run (`i -> i + 1`), and independently `-(gapOpen + L * gapExtend)` per maximal contiguous `"I"` run (`j -> j + 1`).',
      '- Must run in `O(N * bandwidthK)` time and memory (`9,500 x 9,500` unbanded dense matrices will exceed memory/time limits).',
      'Return `{ optimalScore: number, ops: Array<"M" | "D" | "I"> | null }`.',
    ].join('\n'),
    oracleCode: `function alignBandedAffineTraces(traceA, traceB, bandwidthK, params) {
  const N = traceA.length, M = traceB.length, K = bandwidthK;
  if (Math.abs(N - M) > K) return { optimalScore: -Infinity, ops: null };
  const { match, mismatch, gapOpen, gapExtend } = params;
  const W = 2 * K + 1;
  const size = (N + 1) * W;
  const matM = new Float64Array(size).fill(-Infinity);
  const matD = new Float64Array(size).fill(-Infinity);
  const matI = new Float64Array(size).fill(-Infinity);
  const fromM = new Uint8Array(size);
  const fromD = new Uint8Array(size);
  const fromI = new Uint8Array(size);

  const bIdx = (i, j) => i * W + (j - i + K);
  matM[bIdx(0, 0)] = 0;

  for (let j = 1; j <= Math.min(M, K); j++) {
    const idx = bIdx(0, j);
    matI[idx] = -(gapOpen + j * gapExtend);
    fromI[idx] = j === 1 ? 0 : 2;
  }
  for (let i = 1; i <= Math.min(N, K); i++) {
    const idx = bIdx(i, 0);
    matD[idx] = -(gapOpen + i * gapExtend);
    fromD[idx] = i === 1 ? 0 : 1;
  }

  const openExt = gapOpen + gapExtend;
  for (let i = 1; i <= N; i++) {
    const jMin = Math.max(1, i - K);
    const jMax = Math.min(M, i + K);
    const ca = traceA.charCodeAt(i - 1);
    for (let j = jMin; j <= jMax; j++) {
      const idx = bIdx(i, j);

      // Up (i - 1, j): valid iff |i - 1 - j| <= K <=> j - i + 1 <= K <=> j <= i - 1 + K
      if (Math.abs((i - 1) - j) <= K) {
        const up = bIdx(i - 1, j);
        let bD = matD[up] - gapExtend, fD = 1;
        const dM = matM[up] - openExt;
        if (dM > bD) { bD = dM; fD = 0; }
        const dI = matI[up] - openExt;
        if (dI > bD) { bD = dI; fD = 2; }
        matD[idx] = bD; fromD[idx] = fD;
      }

      // Left (i, j - 1): valid iff |i - (j - 1)| <= K
      if (Math.abs(i - (j - 1)) <= K) {
        const lf = bIdx(i, j - 1);
        let bI = matI[lf] - gapExtend, fI = 2;
        const iM = matM[lf] - openExt;
        if (iM > bI) { bI = iM; fI = 0; }
        const iD = matD[lf] - openExt;
        if (iD > bI) { bI = iD; fI = 1; }
        matI[idx] = bI; fromI[idx] = fI;
      }

      // Diag (i - 1, j - 1): always has |(i-1) - (j-1)| === |i - j| <= K!
      const dg = bIdx(i - 1, j - 1);
      let bP = matM[dg], fM = 0;
      if (matD[dg] > bP) { bP = matD[dg]; fM = 1; }
      if (matI[dg] > bP) { bP = matI[dg]; fM = 2; }
      matM[idx] = bP + (ca === traceB.charCodeAt(j - 1) ? match : mismatch);
      fromM[idx] = fM;
    }
  }

  const endIdx = bIdx(N, M);
  let optimalScore = matM[endIdx], st = 0;
  if (matD[endIdx] > optimalScore) { optimalScore = matD[endIdx]; st = 1; }
  if (matI[endIdx] > optimalScore) { optimalScore = matI[endIdx]; st = 2; }

  const ops = [];
  let i = N, j = M;
  while (i > 0 || j > 0) {
    const idx = bIdx(i, j);
    if (st === 1) { ops.push('D'); st = fromD[idx]; i = i - 1; }
    else if (st === 2) { ops.push('I'); st = fromI[idx]; j = j - 1; }
    else { ops.push('M'); st = fromM[idx]; i = i - 1; j = j - 1; }
  }
  ops.reverse();
  return { optimalScore, ops };
}`,
    naiveCode: `function alignBandedAffineTraces(traceA, traceB, bandwidthK, params) {
  // Unbanded O(N * M) full matrix -> 9,500 x 9,500 = 90.25M cells -> times out > 1500ms!
  const N = traceA.length, M = traceB.length;
  if (Math.abs(N - M) > bandwidthK) return { optimalScore: -Infinity, ops: null };
  const cols = M + 1;
  const dp = new Float64Array((N + 1) * cols);
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      dp[i * cols + j] = dp[(i - 1) * cols + j - 1] + (traceA[i - 1] === traceB[j - 1] ? params.match : params.mismatch);
    }
  }
  return { optimalScore: dp[N * cols + M], ops: [] };
}`,
    verifierSource: `((alignBandedAffineTraces) => {
      function check(a, b, K, p, expScore) {
        const res = alignBandedAffineTraces(a, b, K, p);
        if (expScore === -Infinity) {
          if (!res || res.optimalScore !== -Infinity || res.ops !== null) {
            throw new Error('[SequenceReconstructionOrBandViolation] Expected -Infinity out-of-band');
          }
          return;
        }
        if (!res || !Number.isFinite(res.optimalScore) || Math.abs(res.optimalScore - expScore) > 1e-6) {
          throw new Error('[BellmanCrossoverOrSuboptimalScore] Expected ' + expScore + ', got ' + (res && res.optimalScore));
        }
        let i = 0, j = 0, sc = 0, prev = 0;
        if (!Array.isArray(res.ops)) throw new Error('[SequenceReconstructionOrBandViolation] Invalid ops');
        for (const op of res.ops) {
          if (op === 'M') { sc += a[i] === b[j] ? p.match : p.mismatch; i++; j++; prev = 0; }
          else if (op === 'D') { sc -= prev === 1 ? p.gapExtend : p.gapOpen + p.gapExtend; i++; prev = 1; }
          else if (op === 'I') { sc -= prev === 2 ? p.gapExtend : p.gapOpen + p.gapExtend; j++; prev = 2; }
          else throw new Error('[SequenceReconstructionOrBandViolation] Bad op');
          if (Math.abs(i - j) > K) throw new Error('[SequenceReconstructionOrBandViolation] Stepped outside band K=' + K);
        }
        if (i !== a.length || j !== b.length) throw new Error('[SequenceReconstructionOrBandViolation] Length mismatch');
        if (Math.abs(sc - expScore) > 1e-6) throw new Error('[StateJumpingTracebackMismatch] Banded ops score mismatch');
      }

      // 1. Bellman crossover inside K=4 ("GCTC" vs "GGGAACT", |4 - 7| = 3 <= 4):
      check('GCTC', 'GGGAACT', 4, { match: 10, mismatch: -8, gapOpen: 12, gapExtend: 1 }, 1);
      // 2. Band boundary clipping: with K=1 on "AAAAX" vs "XAAAA":
      // Unbanded would insert X (-6) + 4*10 (+40) - delete X (-6) = +28 (stays within |i - j| <= 1!! Because (0,0)->I(0,1)->M(1,2)->M(2,3)->M(3,4)->M(4,5)->D(5,5) has j-i in {0, 1} <= 1!!),
      // Whereas on "AAAAXX" vs "XXAAAA" with K=1: shifting by 2 needs |i-j|=2 > 1, so K=1 CANNOT shift by 2!
      // With K=1 on "AAXX" vs "XXAA" (match=10, mismatch=-5, open=3, ext=1):
      // Unbanded K=2 gets -(3+2) + 20 - (3+2) = 10; K=1 best is I(0,1)[-4], M(1,2 X!=A)[-5], M(2,3 A=A)[+10], M(3,4 X!=A)[-5], D(4,4)[-4] = -8 (or 4 mismatches = -20; or I(0,1)[-4], M(1,2 A!=X)[-5], D(2,2)[-4], I(2,3)[-4], M(3,4 X!=A)[-5]... let's check exact K=1 value: I(0,1)[-4] -> D(1,1)[-4]? No: M(1,1)[-5], I(1,2)[-4], M(2,3 A=A)[+10], D(3,3)[-4], M(4,4 X!=A)[-5] = -8!)
      check('AAXX', 'XXAA', 1, { match: 10, mismatch: -5, gapOpen: 3, gapExtend: 1 }, -8);
      check('GCTC', 'GGGAACT', 2, { match: 10, mismatch: -8, gapOpen: 12, gapExtend: 1 }, -Infinity);

      // 3. Scale: N = 9,200, M = 9,190, K = 35
      let bA = '', bB = '';
      for (let i = 0; i < 9200; i++) {
        const ch = 'ACGT'[(i * 7) & 3];
        bA += ch;
        if (i < 4000 || i >= 4010) bB += ch;
      }
      check(bA, bB, 35, { match: 4, mismatch: -5, gapOpen: 8, gapExtend: 1 }, 9190 * 4 - (8 + 10));
      return true;
    })`,
  },
];
