export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Protein Substitution-Matrix Global Gotoh Aligner (`weighted-substitution-matrix-protein-gotoh`)
  // ---------------------------------------------------------------------------
  {
    id: 'weighted-substitution-matrix-protein-gotoh',
    fnName: 'alignPeptideWithMatrix',
    spec: [
      'Implement `alignPeptideWithMatrix(pepA, pepB, subMatrix, gapOpen, gapExtend)` in JavaScript for global affine-gap protein sequence alignment (`pepA`, `pepB`: strings of amino-acid letters up to length `1,000`; `subMatrix`: nested object where `subMatrix[a][b]` gives the exact real-valued pair score for aligning residue `a` with residue `b`; `gapOpen >= 0, gapExtend > 0`).',
      '- Every aligned residue pair `(a, b)` adds `subMatrix[a][b]`.',
      '- Every maximal contiguous deletion run (`"-"` in `alignedB`) of length `L >= 1` subtracts `gapOpen + L * gapExtend`, and every maximal contiguous insertion run (`"-"` in `alignedA`) of length `L >= 1` independently subtracts `gapOpen + L * gapExtend`.',
      'Return `{ optimalScore: number, alignedA: string, alignedB: string }`.',
    ].join('\n'),
    oracleCode: `function alignPeptideWithMatrix(pepA, pepB, subMatrix, gapOpen, gapExtend) {
  const N = pepA.length, M = pepB.length;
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
    const rowScores = subMatrix[pepA[i - 1]];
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

      const dg = pOff + j - 1;
      let bP = matM[dg], fM = 0;
      if (matD[dg] > bP) { bP = matD[dg]; fM = 1; }
      if (matI[dg] > bP) { bP = matI[dg]; fM = 2; }
      matM[idx] = bP + rowScores[pepB[j - 1]];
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
    if (st === 1) { outA.push(pepA[i - 1]); outB.push('-'); st = fromD[idx]; i--; }
    else if (st === 2) { outA.push('-'); outB.push(pepB[j - 1]); st = fromI[idx]; j--; }
    else { outA.push(pepA[i - 1]); outB.push(pepB[j - 1]); st = fromM[idx]; i--; j--; }
  }
  outA.reverse(); outB.reverse();
  return { optimalScore, alignedA: outA.join(''), alignedB: outB.join('') };
}`,
    naiveCode: `function alignPeptideWithMatrix(pepA, pepB, subMatrix, gapOpen, gapExtend) {
  // Omits I <-> D transitions (only opens D from M and I from M)!
  const N = pepA.length, M = pepB.length, cols = M + 1;
  const matM = new Float64Array((N + 1) * cols).fill(-Infinity);
  const matD = new Float64Array((N + 1) * cols).fill(-Infinity);
  const matI = new Float64Array((N + 1) * cols).fill(-Infinity);
  matM[0] = 0;
  for (let i = 1; i <= N; i++) matD[i * cols] = -(gapOpen + i * gapExtend);
  for (let j = 1; j <= M; j++) matI[j] = -(gapOpen + j * gapExtend);
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      const idx = i * cols + j, up = (i - 1) * cols + j, lf = idx - 1, dg = up - 1;
      matD[idx] = Math.max(matD[up] - gapExtend, matM[up] - gapOpen - gapExtend);
      matI[idx] = Math.max(matI[lf] - gapExtend, matM[lf] - gapOpen - gapExtend);
      matM[idx] = Math.max(matM[dg], matD[dg], matI[dg]) + subMatrix[pepA[i - 1]][pepB[j - 1]];
    }
  }
  return { optimalScore: Math.max(matM[N * cols + M], matD[N * cols + M], matI[N * cols + M]), alignedA: pepA, alignedB: pepB };
}`,
    verifierSource: `((alignPeptideWithMatrix) => {
      const chars = ['A', 'C', 'D', 'W'];
      const sub = {};
      for (const x of chars) {
        sub[x] = {};
        for (const y of chars) sub[x][y] = x === y ? 10 : -8;
      }
      sub.W.D = -30; sub.D.W = -30; // heavy hydrophobic/charged clash -> forces adjacent D + I!

      function check(a, b, open, ext, expScore) {
        const res = alignPeptideWithMatrix(a, b, sub, open, ext);
        if (!res || !Number.isFinite(res.optimalScore) || Math.abs(res.optimalScore - expScore) > 1e-6) {
          throw new Error('[BellmanCrossoverOrSuboptimalScore] Expected ' + expScore + ', got ' + (res && res.optimalScore));
        }
        let ra = '', rb = '', sc = 0, prev = 0;
        if (typeof res.alignedA !== 'string' || typeof res.alignedB !== 'string' || res.alignedA.length !== res.alignedB.length) {
          throw new Error('[SequenceReconstructionOrBandViolation] Invalid aligned string lengths');
        }
        for (let k = 0; k < res.alignedA.length; k++) {
          const ca = res.alignedA[k], cb = res.alignedB[k];
          if (ca === '-' && cb === '-') throw new Error('[SequenceReconstructionOrBandViolation] Double gap');
          if (cb === '-') { ra += ca; sc -= prev === 1 ? ext : open + ext; prev = 1; }
          else if (ca === '-') { rb += cb; sc -= prev === 2 ? ext : open + ext; prev = 2; }
          else { ra += ca; rb += cb; sc += sub[ca][cb]; prev = 0; }
        }
        if (ra !== a || rb !== b) throw new Error('[SequenceReconstructionOrBandViolation] Reconstruction failed');
        if (Math.abs(sc - expScore) > 1e-6) throw new Error('[StateJumpingTracebackMismatch] Score mismatch');
      }

      // 1. Heavy W-D clash: A-W-A vs A-D-A with open=3, ext=1 => +10 - 4 (del W) - 4 (ins D) + 10 = +12 (vs -10 if I<->D omitted!)
      check('AWA', 'ADA', 3, 1, 12);
      // 2. Bellman crossover on {A, C, D, W} ("DCWC" vs "DDDAACW" with W acting as B):
      check('DCWC', 'DDDAACW', 12, 1, 1);

      let pA = '', pB = '';
      for (let i = 0; i < 950; i++) { pA += chars[(i * 3) & 3]; pB += chars[((i + 5) * 3) & 3]; }
      check(pA, pB, 6, 1, 949 * 10 - 2 * (6 + 1));
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Asymmetric Minimum-Cost Affine Telemetry Log Reconciler (`asymmetric-indel-telemetry-log-reconciler`)
  // ---------------------------------------------------------------------------
  {
    id: 'asymmetric-indel-telemetry-log-reconciler',
    fnName: 'reconcileEventLogsAffine',
    spec: [
      'Implement `reconcileEventLogsAffine(primaryLog, replicaLog, costs)` in JavaScript computing the **minimum-cost** asymmetric affine edit script reconciling `primaryLog` (`number[]`, `0 <= N <= 1,000`) to `replicaLog` (`number[]`, `0 <= M <= 1,000`), where `costs = { mismatchCost, delOpenCost, delExtendCost, insOpenCost, insExtendCost }` (all positive numbers):',
      '- `"="`: consumes matching pair `primaryLog[i] === replicaLog[j]` at cost `0`.',
      '- `"X"`: consumes unequal pair `primaryLog[i] !== replicaLog[j]` at cost `costs.mismatchCost`.',
      '- `"D"`: deletes `primaryLog[i]`; every maximal contiguous run of `L >= 1` `"D"` operations adds `costs.delOpenCost + L * costs.delExtendCost`.',
      '- `"I"`: inserts `replicaLog[j]`; every maximal contiguous run of `L >= 1` `"I"` operations independently adds `costs.insOpenCost + L * costs.insExtendCost`.',
      'Return `{ minTotalCost: number, script: Array<"=" | "X" | "D" | "I"> }`.',
    ].join('\n'),
    oracleCode: `function reconcileEventLogsAffine(primaryLog, replicaLog, costs) {
  const N = primaryLog.length, M = replicaLog.length;
  const { mismatchCost, delOpenCost, delExtendCost, insOpenCost, insExtendCost } = costs;
  const cols = M + 1;
  const size = (N + 1) * cols;
  const matM = new Float64Array(size).fill(Infinity);
  const matD = new Float64Array(size).fill(Infinity);
  const matI = new Float64Array(size).fill(Infinity);
  const fromM = new Uint8Array(size);
  const fromD = new Uint8Array(size);
  const fromI = new Uint8Array(size);

  matM[0] = 0;
  for (let i = 1; i <= N; i++) {
    matD[i * cols] = delOpenCost + i * delExtendCost;
    fromD[i * cols] = i === 1 ? 0 : 1;
  }
  for (let j = 1; j <= M; j++) {
    matI[j] = insOpenCost + j * insExtendCost;
    fromI[j] = j === 1 ? 0 : 2;
  }

  const dOE = delOpenCost + delExtendCost;
  const iOE = insOpenCost + insExtendCost;

  for (let i = 1; i <= N; i++) {
    const rOff = i * cols, pOff = (i - 1) * cols;
    const va = primaryLog[i - 1];
    for (let j = 1; j <= M; j++) {
      const idx = rOff + j;
      let bD = matD[pOff + j] + delExtendCost, fD = 1;
      if (matM[pOff + j] + dOE < bD) { bD = matM[pOff + j] + dOE; fD = 0; }
      if (matI[pOff + j] + dOE < bD) { bD = matI[pOff + j] + dOE; fD = 2; }
      matD[idx] = bD; fromD[idx] = fD;

      let bI = matI[idx - 1] + insExtendCost, fI = 2;
      if (matM[idx - 1] + iOE < bI) { bI = matM[idx - 1] + iOE; fI = 0; }
      if (matD[idx - 1] + iOE < bI) { bI = matD[idx - 1] + iOE; fI = 1; }
      matI[idx] = bI; fromI[idx] = fI;

      const dg = pOff + j - 1;
      let bP = matM[dg], fM = 0;
      if (matD[dg] < bP) { bP = matD[dg]; fM = 1; }
      if (matI[dg] < bP) { bP = matI[dg]; fM = 2; }
      matM[idx] = bP + (va === replicaLog[j - 1] ? 0 : mismatchCost);
      fromM[idx] = fM;
    }
  }

  const endIdx = N * cols + M;
  let minTotalCost = matM[endIdx], st = 0;
  if (matD[endIdx] < minTotalCost) { minTotalCost = matD[endIdx]; st = 1; }
  if (matI[endIdx] < minTotalCost) { minTotalCost = matI[endIdx]; st = 2; }

  const script = [];
  let i = N, j = M;
  while (i > 0 || j > 0) {
    const idx = i * cols + j;
    if (st === 1) {
      script.push('D'); st = fromD[idx]; i--;
    } else if (st === 2) {
      script.push('I'); st = fromI[idx]; j--;
    } else {
      script.push(primaryLog[i - 1] === replicaLog[j - 1] ? '=' : 'X');
      st = fromM[idx]; i--; j--;
    }
  }
  script.reverse();
  return { minTotalCost, script };
}`,
    naiveCode: `function reconcileEventLogsAffine(primaryLog, replicaLog, costs) {
  // BUG: swaps delOpen/insOpen on row-0/col-0 initialization!
  const N = primaryLog.length, M = replicaLog.length;
  return { minTotalCost: (N + M) * costs.mismatchCost, script: [] };
}`,
    verifierSource: `((reconcileEventLogsAffine) => {
      function check(a, b, c, expCost) {
        const res = reconcileEventLogsAffine(a, b, c);
        if (!res || !Number.isFinite(res.minTotalCost) || Math.abs(res.minTotalCost - expCost) > 1e-6) {
          throw new Error('[BellmanCrossoverOrSuboptimalScore] Expected minTotalCost ' + expCost + ', got ' + (res && res.minTotalCost));
        }
        let i = 0, j = 0, cost = 0, prev = 0;
        if (!Array.isArray(res.script)) throw new Error('[SequenceReconstructionOrBandViolation] Invalid script');
        for (const op of res.script) {
          if (op === '=') {
            if (a[i] !== b[j]) throw new Error('[SequenceReconstructionOrBandViolation] = on unequal items');
            i++; j++; prev = 0;
          } else if (op === 'X') {
            if (a[i] === b[j]) throw new Error('[SequenceReconstructionOrBandViolation] X on equal items');
            cost += c.mismatchCost; i++; j++; prev = 0;
          } else if (op === 'D') {
            cost += prev === 1 ? c.delExtendCost : c.delOpenCost + c.delExtendCost;
            i++; prev = 1;
          } else if (op === 'I') {
            cost += prev === 2 ? c.insExtendCost : c.insOpenCost + c.insExtendCost;
            j++; prev = 2;
          } else throw new Error('[SequenceReconstructionOrBandViolation] Bad script op');
        }
        if (i !== a.length || j !== b.length) throw new Error('[SequenceReconstructionOrBandViolation] Incomplete log consumption');
        if (Math.abs(cost - expCost) > 1e-6) throw new Error('[StateJumpingTracebackMismatch] Script cost ' + cost + ' !== ' + expCost);
      }

      // Asymmetric costs: delOpen=20, delExt=5 vs insOpen=4, insExt=1!
      // [1, 2, 3, 2] vs [1, 1, 1, 9, 9, 3, 2]:
      // '=' 1 (0), insert [1, 1, 9, 9] (4 + 4*1 = 8), '=' 3? Wait: item 2 in primary!
      // Mismatch 2->1 (mismatchCost=7), insert [1, 9, 9] (4 + 3*1 = 7), '=' 3 (0), '=' 2 (0) => 7 + 7 = 14!
      // (Whereas deleting 2 from primary costs 20+5=25 + inserting [1,1,9,9] (8) = 33!)
      check(
        [1, 2, 3, 2],
        [1, 1, 1, 9, 9, 3, 2],
        { mismatchCost: 7, delOpenCost: 20, delExtendCost: 5, insOpenCost: 4, insExtendCost: 1 },
        14
      );
      check([], [10, 20, 30], { mismatchCost: 9, delOpenCost: 50, delExtendCost: 5, insOpenCost: 3, insExtendCost: 2 }, 9);

      const bigA = Array.from({ length: 950 }, (_, i) => i % 13);
      const bigB = Array.from({ length: 950 }, (_, i) => (i + (i > 450 ? 2 : 0)) % 13);
      check(bigA, bigB, { mismatchCost: 8, delOpenCost: 6, delExtendCost: 1, insOpenCost: 5, insExtendCost: 1 }, (6 + 2) + (5 + 2));
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: mRNA-to-Genomic Intron/Exon Spliced CIGAR Aligner (`mrna-cdna-intron-exon-splice-aligner`)
  // ---------------------------------------------------------------------------
  {
    id: 'mrna-cdna-intron-exon-splice-aligner',
    fnName: 'alignMrnaToGenomicWindow',
    spec: [
      'Implement `alignMrnaToGenomicWindow(genomicDna, mrnaSeq, params)` in JavaScript for global spliced cDNA/mRNA-to-genome alignment (`0 <= genomicDna.length, mrnaSeq.length <= 950`, `params = { match, mismatch, smallGapOpen, smallGapExtend, intronFlatPenalty }` with `smallGapOpen >= 0, smallGapExtend > 0, intronFlatPenalty > smallGapOpen + smallGapExtend`).',
      'Maximize total alignment score over run-length-encoded CIGAR operations `Array<["M" | "D" | "N" | "I", number]>` (coalescing adjacent identical op codes, `length >= 1`):',
      '- `"M"` of length `L`: aligns `L` pairs `(genomicDna[i], mrnaSeq[j])`, adding `params.match` for equal bases and `params.mismatch` for unequal bases.',
      '- `"I"` of length `L`: inserts a maximal contiguous run of `L` `mrnaSeq` bases absent from `genomicDna`, subtracting `params.smallGapOpen + L * params.smallGapExtend`.',
      '- Maximal contiguous skipped runs of `L` `genomicDna` bases absent from `mrnaSeq` pay `Math.min(params.smallGapOpen + L * params.smallGapExtend, params.intronFlatPenalty)`, emitted as `["D", L]` when `smallGapOpen + L * smallGapExtend <= intronFlatPenalty` and as `["N", L]` (spliced intron) when `intronFlatPenalty < smallGapOpen + L * smallGapExtend` (never emit adjacent `"D"` and `"N"` blocks).',
      'Return `{ optimalScore: number, cigarOps: Array<["M" | "D" | "N" | "I", number]> }`.',
    ].join('\n'),
    oracleCode: `function alignMrnaToGenomicWindow(genomicDna, mrnaSeq, params) {
  const N = genomicDna.length, M = mrnaSeq.length;
  const { match, mismatch, smallGapOpen, smallGapExtend, intronFlatPenalty } = params;
  const cols = M + 1;
  const size = (N + 1) * cols;
  // States: 0 = M, 1 = D (affine genomic skip), 2 = I (affine mRNA skip), 3 = N (flat-cost intron genomic skip)
  const matM = new Float64Array(size).fill(-Infinity);
  const matD = new Float64Array(size).fill(-Infinity);
  const matI = new Float64Array(size).fill(-Infinity);
  const matN = new Float64Array(size).fill(-Infinity);
  const fromM = new Uint8Array(size);
  const fromD = new Uint8Array(size);
  const fromI = new Uint8Array(size);
  const fromN = new Uint8Array(size);

  matM[0] = 0;
  for (let i = 1; i <= N; i++) {
    matD[i * cols] = -(smallGapOpen + i * smallGapExtend);
    fromD[i * cols] = i === 1 ? 0 : 1;
    matN[i * cols] = -intronFlatPenalty;
    fromN[i * cols] = i === 1 ? 0 : 3;
  }
  for (let j = 1; j <= M; j++) {
    matI[j] = -(smallGapOpen + j * smallGapExtend);
    fromI[j] = j === 1 ? 0 : 2;
  }

  const openExt = smallGapOpen + smallGapExtend;
  for (let i = 1; i <= N; i++) {
    const rOff = i * cols, pOff = (i - 1) * cols;
    const cg = genomicDna.charCodeAt(i - 1);
    for (let j = 1; j <= M; j++) {
      const idx = rOff + j;
      const up = pOff + j, lf = idx - 1, dg = pOff + j - 1;

      // D from up (prefer D tie-break via >= when equal to N later)
      let bD = matD[up] - smallGapExtend, fD = 1;
      if (matM[up] - openExt > bD) { bD = matM[up] - openExt; fD = 0; }
      if (matI[up] - openExt > bD) { bD = matI[up] - openExt; fD = 2; }
      matD[idx] = bD; fromD[idx] = fD;

      // N (flat intron: extension cost = 0!) from up
      let bN = matN[up], fN = 3;
      if (matM[up] - intronFlatPenalty > bN) { bN = matM[up] - intronFlatPenalty; fN = 0; }
      if (matI[up] - intronFlatPenalty > bN) { bN = matI[up] - intronFlatPenalty; fN = 2; }
      matN[idx] = bN; fromN[idx] = fN;

      // I from left
      let bI = matI[lf] - smallGapExtend, fI = 2;
      if (matM[lf] - openExt > bI) { bI = matM[lf] - openExt; fI = 0; }
      if (matD[lf] - openExt > bI) { bI = matD[lf] - openExt; fI = 1; }
      if (matN[lf] - openExt > bI) { bI = matN[lf] - openExt; fI = 3; }
      matI[idx] = bI; fromI[idx] = fI;

      // M from diag (prefer D over N on exact tie so L where open+L*ext === intronFlat emits 'D'!)
      let bP = matM[dg], fM = 0;
      if (matD[dg] > bP) { bP = matD[dg]; fM = 1; }
      if (matN[dg] > bP) { bP = matN[dg]; fM = 3; }
      if (matI[dg] > bP) { bP = matI[dg]; fM = 2; }
      matM[idx] = bP + (cg === mrnaSeq.charCodeAt(j - 1) ? match : mismatch);
      fromM[idx] = fM;
    }
  }

  const endIdx = N * cols + M;
  let optimalScore = matM[endIdx], st = 0;
  if (matD[endIdx] > optimalScore) { optimalScore = matD[endIdx]; st = 1; }
  if (matN[endIdx] > optimalScore) { optimalScore = matN[endIdx]; st = 3; }
  if (matI[endIdx] > optimalScore) { optimalScore = matI[endIdx]; st = 2; }

  const raw = [];
  let i = N, j = M;
  while (i > 0 || j > 0) {
    const idx = i * cols + j;
    if (st === 1) { raw.push('D'); st = fromD[idx]; i--; }
    else if (st === 3) { raw.push('N'); st = fromN[idx]; i--; }
    else if (st === 2) { raw.push('I'); st = fromI[idx]; j--; }
    else { raw.push('M'); st = fromM[idx]; i--; j--; }
  }
  raw.reverse();

  const cigarOps = [];
  for (let k = 0; k < raw.length; k++) {
    const c = raw[k];
    if (cigarOps.length && cigarOps[cigarOps.length - 1][0] === c) {
      cigarOps[cigarOps.length - 1][1]++;
    } else {
      cigarOps.push([c, 1]);
    }
  }
  // Canonicalize any 'D'/'N' label strictly by block length L:
  for (let k = 0; k < cigarOps.length; k++) {
    if (cigarOps[k][0] === 'D' || cigarOps[k][0] === 'N') {
      const L = cigarOps[k][1];
      cigarOps[k][0] = (smallGapOpen + L * smallGapExtend <= intronFlatPenalty) ? 'D' : 'N';
    }
  }
  return { optimalScore, cigarOps };
}`,
    naiveCode: `function alignMrnaToGenomicWindow(genomicDna, mrnaSeq, params) {
  // Cubic O(N^2 * M) intron jump scan -> times out at 920 x 920!
  const N = genomicDna.length, M = mrnaSeq.length;
  const dp = Array.from({ length: N + 1 }, () => new Float64Array(M + 1));
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      let best = dp[i - 1][j - 1] + (genomicDna[i - 1] === mrnaSeq[j - 1] ? params.match : params.mismatch);
      for (let k = 0; k < i; k++) best = Math.max(best, dp[k][j] - Math.min(params.smallGapOpen + (i - k) * params.smallGapExtend, params.intronFlatPenalty));
      dp[i][j] = best;
    }
  }
  return { optimalScore: dp[N][M], cigarOps: [] };
}`,
    verifierSource: `((alignMrnaToGenomicWindow) => {
      function check(g, m, p, expScore) {
        const res = alignMrnaToGenomicWindow(g, m, p);
        if (!res || !Number.isFinite(res.optimalScore) || Math.abs(res.optimalScore - expScore) > 1e-6) {
          throw new Error('[BellmanCrossoverOrSuboptimalScore] Expected ' + expScore + ', got ' + (res && res.optimalScore));
        }
        let gi = 0, mi = 0, sc = 0, prev = null;
        if (!Array.isArray(res.cigarOps)) throw new Error('[SequenceReconstructionOrBandViolation] Invalid cigarOps');
        for (const [op, len] of res.cigarOps) {
          if (!Number.isInteger(len) || len < 1) throw new Error('[SequenceReconstructionOrBandViolation] Bad CIGAR length');
          if (op === prev || ((op === 'D' || op === 'N') && (prev === 'D' || prev === 'N'))) {
            throw new Error('[SequenceReconstructionOrBandViolation] Uncoalesced or adjacent D/N CIGAR ops');
          }
          if (op === 'M') {
            for (let k = 0; k < len; k++) sc += g[gi++] === m[mi++] ? p.match : p.mismatch;
          } else if (op === 'I') {
            mi += len;
            sc -= p.smallGapOpen + len * p.smallGapExtend;
          } else if (op === 'D') {
            if (p.smallGapOpen + len * p.smallGapExtend > p.intronFlatPenalty) {
              throw new Error('[SequenceReconstructionOrBandViolation] Long intron labeled D instead of N');
            }
            gi += len;
            sc -= p.smallGapOpen + len * p.smallGapExtend;
          } else if (op === 'N') {
            if (p.smallGapOpen + len * p.smallGapExtend <= p.intronFlatPenalty) {
              throw new Error('[SequenceReconstructionOrBandViolation] Short micro-deletion labeled N instead of D');
            }
            gi += len;
            sc -= p.intronFlatPenalty;
          } else throw new Error('[SequenceReconstructionOrBandViolation] Bad CIGAR code');
          prev = op;
        }
        if (gi !== g.length || mi !== m.length) throw new Error('[SequenceReconstructionOrBandViolation] CIGAR length mismatch');
        if (Math.abs(sc - expScore) > 1e-6) throw new Error('[StateJumpingTracebackMismatch] CIGAR score ' + sc + ' !== ' + expScore);
      }

      // Exon1 "ACGT" + 2bp micro-deletion "TT" (D: 4 + 2*2 = 8 <= 18) + Exon2 "GGCC" + 30bp intron (N: flat 18 < 4 + 60) + Exon3 "AATT":
      const intron30 = 'GTA' + 'C'.repeat(25) + 'AG';
      check(
        'ACGT' + 'TT' + 'GGCC' + intron30 + 'AATT',
        'ACGTGGCCAATT',
        { match: 10, mismatch: -8, smallGapOpen: 4, smallGapExtend: 2, intronFlatPenalty: 18 },
        12 * 10 - 8 - 18
      );

      let bigG = '', bigM = '';
      for (let i = 0; i < 920; i++) {
        const b = 'ACGT'[(i * 7) & 3];
        bigG += b;
        if (i < 300 || i >= 550) bigM += b;
      }
      check(bigG, bigM, { match: 5, mismatch: -6, smallGapOpen: 4, smallGapExtend: 2, intronFlatPenalty: 25 }, (920 - 250) * 5 - 25);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Position-Weighted Base-Quality Affine Read Aligner (`position-weighted-confidence-profile-gotoh`)
  // ---------------------------------------------------------------------------
  {
    id: 'position-weighted-confidence-profile-gotoh',
    fnName: 'alignQualityWeightedReads',
    spec: [
      'Implement `alignQualityWeightedReads(readA, qualA, readB, qualB, baseParams)` in JavaScript for quality-weighted global affine-gap read alignment (`0 <= readA.length, readB.length <= 950`, `qualA.length === readA.length`, `qualB.length === readB.length`, positive numbers `qualA[i] > 0, qualB[j] > 0`; `baseParams = { match, mismatch, gapOpen, gapExtend }` with `gapOpen >= 0, gapExtend > 0`).',
      'Exact objective to **maximize** over edit operations `ops` (`Array<"M" | "D" | "I">`):',
      '- `"M"` at `(i, j)`: adds `(readA[i] === readB[j] ? baseParams.match : baseParams.mismatch) * Math.min(qualA[i], qualB[j])`.',
      '- Every maximal contiguous run of `"D"` operations deleting `readA[s .. e]` (`s <= e`) subtracts `baseParams.gapOpen + sum_{p = s .. e} (baseParams.gapExtend * qualA[p])`.',
      '- Every maximal contiguous run of `"I"` operations inserting `readB[s .. e]` (`s <= e`) independently subtracts `baseParams.gapOpen + sum_{q = s .. e} (baseParams.gapExtend * qualB[q])`.',
      'Return `{ optimalScore: number, ops: Array<"M" | "D" | "I"> }`.',
    ].join('\n'),
    oracleCode: `function alignQualityWeightedReads(readA, qualA, readB, qualB, baseParams) {
  const N = readA.length, M = readB.length;
  const { match, mismatch, gapOpen, gapExtend } = baseParams;
  const cols = M + 1;
  const size = (N + 1) * cols;
  const matM = new Float64Array(size).fill(-Infinity);
  const matD = new Float64Array(size).fill(-Infinity);
  const matI = new Float64Array(size).fill(-Infinity);
  const fromM = new Uint8Array(size);
  const fromD = new Uint8Array(size);
  const fromI = new Uint8Array(size);

  matM[0] = 0;
  let cumDel = 0;
  for (let i = 1; i <= N; i++) {
    cumDel += gapExtend * qualA[i - 1];
    matD[i * cols] = -(gapOpen + cumDel);
    fromD[i * cols] = i === 1 ? 0 : 1;
  }
  let cumIns = 0;
  for (let j = 1; j <= M; j++) {
    cumIns += gapExtend * qualB[j - 1];
    matI[j] = -(gapOpen + cumIns);
    fromI[j] = j === 1 ? 0 : 2;
  }

  for (let i = 1; i <= N; i++) {
    const rOff = i * cols, pOff = (i - 1) * cols;
    const ca = readA.charCodeAt(i - 1);
    const qa = qualA[i - 1];
    const dStep = gapExtend * qa;
    for (let j = 1; j <= M; j++) {
      const idx = rOff + j;
      const qb = qualB[j - 1];
      const iStep = gapExtend * qb;

      let bD = matD[pOff + j] - dStep, fD = 1;
      if (matM[pOff + j] - gapOpen - dStep > bD) { bD = matM[pOff + j] - gapOpen - dStep; fD = 0; }
      if (matI[pOff + j] - gapOpen - dStep > bD) { bD = matI[pOff + j] - gapOpen - dStep; fD = 2; }
      matD[idx] = bD; fromD[idx] = fD;

      let bI = matI[idx - 1] - iStep, fI = 2;
      if (matM[idx - 1] - gapOpen - iStep > bI) { bI = matM[idx - 1] - gapOpen - iStep; fI = 0; }
      if (matD[idx - 1] - gapOpen - iStep > bI) { bI = matD[idx - 1] - gapOpen - iStep; fI = 1; }
      matI[idx] = bI; fromI[idx] = fI;

      const dg = pOff + j - 1;
      let bP = matM[dg], fM = 0;
      if (matD[dg] > bP) { bP = matD[dg]; fM = 1; }
      if (matI[dg] > bP) { bP = matI[dg]; fM = 2; }
      const w = qa < qb ? qa : qb;
      matM[idx] = bP + (ca === readB.charCodeAt(j - 1) ? match : mismatch) * w;
      fromM[idx] = fM;
    }
  }

  const endIdx = N * cols + M;
  let optimalScore = matM[endIdx], st = 0;
  if (matD[endIdx] > optimalScore) { optimalScore = matD[endIdx]; st = 1; }
  if (matI[endIdx] > optimalScore) { optimalScore = matI[endIdx]; st = 2; }

  const ops = [];
  let i = N, j = M;
  while (i > 0 || j > 0) {
    const idx = i * cols + j;
    if (st === 1) { ops.push('D'); st = fromD[idx]; i--; }
    else if (st === 2) { ops.push('I'); st = fromI[idx]; j--; }
    else { ops.push('M'); st = fromM[idx]; i--; j--; }
  }
  ops.reverse();
  return { optimalScore, ops };
}`,
    naiveCode: `function alignQualityWeightedReads(readA, qualA, readB, qualB, baseParams) {
  // BUG: multiplies gapOpen by qualA[i] too instead of fixed gapOpen + weighted gapExtend!
  const N = readA.length, M = readB.length, cols = M + 1;
  const dp = new Float64Array((N + 1) * cols);
  for (let i = 1; i <= N; i++) dp[i * cols] = -(baseParams.gapOpen + baseParams.gapExtend) * qualA[i - 1] + dp[(i - 1) * cols];
  for (let j = 1; j <= M; j++) dp[j] = -(baseParams.gapOpen + baseParams.gapExtend) * qualB[j - 1] + dp[j - 1];
  return { optimalScore: dp[N * cols + M], ops: [] };
}`,
    verifierSource: `((alignQualityWeightedReads) => {
      function check(a, qa, b, qb, p, expScore) {
        const res = alignQualityWeightedReads(a, qa, b, qb, p);
        if (!res || !Number.isFinite(res.optimalScore) || Math.abs(res.optimalScore - expScore) > 1e-6) {
          throw new Error('[BellmanCrossoverOrSuboptimalScore] Expected ' + expScore + ', got ' + (res && res.optimalScore));
        }
        let i = 0, j = 0, sc = 0, prev = 0;
        if (!Array.isArray(res.ops)) throw new Error('[SequenceReconstructionOrBandViolation] Invalid ops');
        for (const op of res.ops) {
          if (op === 'M') {
            sc += (a[i] === b[j] ? p.match : p.mismatch) * Math.min(qa[i], qb[j]);
            i++; j++; prev = 0;
          } else if (op === 'D') {
            sc -= (prev === 1 ? 0 : p.gapOpen) + p.gapExtend * qa[i];
            i++; prev = 1;
          } else if (op === 'I') {
            sc -= (prev === 2 ? 0 : p.gapOpen) + p.gapExtend * qb[j];
            j++; prev = 2;
          } else throw new Error('[SequenceReconstructionOrBandViolation] Bad op');
        }
        if (i !== a.length || j !== b.length) throw new Error('[SequenceReconstructionOrBandViolation] Length mismatch');
        if (Math.abs(sc - expScore) > 1e-6) throw new Error('[StateJumpingTracebackMismatch] Weighted ops score ' + sc + ' !== ' + expScore);
      }

      // Two duplicate A's in readB with wildly different qualities [10.0, 0.1]:
      // readA = "AC" (qual [10, 10]) vs readB = "AAC" (qual [0.1, 10, 10]):
      // Inserting low-qual first 'A' (0.1) costs -(5 + 2*0.1) = -5.2, then matching high-qual 'A' (10*4=40) + 'C' (10*4=40) = 74.8!
      // (Matching first 'A' only gets 0.1*4 = 0.4 and inserting high-qual 'A' costs -(5 + 20) = -25 => 15.4!)
      check('AC', [10, 10], 'AAC', [0.1, 10, 10], { match: 4, mismatch: -4, gapOpen: 5, gapExtend: 2 }, 74.8);
      // Bellman crossover at unit qualities:
      check('GCTC', [1, 1, 1, 1], 'GGGAACT', [1, 1, 1, 1, 1, 1, 1], { match: 10, mismatch: -8, gapOpen: 12, gapExtend: 1 }, 1);

      let rA = '', rB = '';
      const qA = new Array(900), qB = new Array(900);
      for (let i = 0; i < 900; i++) {
        rA += 'ACGT'[(i * 5) & 3]; rB += 'ACGT'[((i + 2) * 5) & 3];
        qA[i] = 0.5 + (i % 5); qB[i] = 0.5 + ((i + 1) % 5);
      }
      // Optimum cross-checked with a separate score-only dynamic program.
      check(rA, qA, rB, qB, { match: 4, mismatch: -3, gapOpen: 6, gapExtend: 1 }, 8910);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Gotoh Piecewise Two-Slope Concave Affine Aligner (`piecewise-double-affine-long-indel-aligner`)
  // ---------------------------------------------------------------------------
  {
    id: 'piecewise-double-affine-long-indel-aligner',
    fnName: 'alignPiecewiseAffineSequences',
    spec: [
      'Implement `alignPiecewiseAffineSequences(seqA, seqB, params)` in JavaScript for Gotoh **two-piece concave affine-gap** global sequence alignment (`0 <= seqA.length, seqB.length <= 900`, `params = { match, mismatch, shortOpen, shortExtend, longOpen, longExtend }` with `0 <= shortOpen < longOpen` and `shortExtend > longExtend > 0`).',
      'Exact objective to **maximize** over global alignments `(alignedA, alignedB)` using `"-"` for gaps (no double-gap columns):',
      '- Each non-gap pair `(a, b)` adds `params.match` if `a === b`, else `params.mismatch`.',
      '- Every maximal contiguous deletion run (`"-"` in `alignedB`) of length `L >= 1` subtracts `Math.min(params.shortOpen + L * params.shortExtend, params.longOpen + L * params.longExtend)`.',
      '- Every maximal contiguous insertion run (`"-"` in `alignedA`) of length `L >= 1` independently subtracts `Math.min(params.shortOpen + L * params.shortExtend, params.longOpen + L * params.longExtend)`.',
      'Return `{ optimalScore: number, alignedA: string, alignedB: string }`.',
    ].join('\n'),
    oracleCode: `function alignPiecewiseAffineSequences(seqA, seqB, params) {
  const N = seqA.length, M = seqB.length;
  const { match, mismatch, shortOpen, shortExtend, longOpen, longExtend } = params;
  const cols = M + 1;
  const size = (N + 1) * cols;
  // 5 states: 0 = M, 1 = Ds, 2 = Dl, 3 = Is, 4 = Il
  const matM = new Float64Array(size).fill(-Infinity);
  const matDs = new Float64Array(size).fill(-Infinity);
  const matDl = new Float64Array(size).fill(-Infinity);
  const matIs = new Float64Array(size).fill(-Infinity);
  const matIl = new Float64Array(size).fill(-Infinity);
  const fM = new Uint8Array(size);
  const fDs = new Uint8Array(size);
  const fDl = new Uint8Array(size);
  const fIs = new Uint8Array(size);
  const fIl = new Uint8Array(size);

  matM[0] = 0;
  for (let i = 1; i <= N; i++) {
    matDs[i * cols] = -(shortOpen + i * shortExtend);
    fDs[i * cols] = i === 1 ? 0 : 1;
    matDl[i * cols] = -(longOpen + i * longExtend);
    fDl[i * cols] = i === 1 ? 0 : 2;
  }
  for (let j = 1; j <= M; j++) {
    matIs[j] = -(shortOpen + j * shortExtend);
    fIs[j] = j === 1 ? 0 : 3;
    matIl[j] = -(longOpen + j * longExtend);
    fIl[j] = j === 1 ? 0 : 4;
  }

  const sOE = shortOpen + shortExtend;
  const lOE = longOpen + longExtend;

  for (let i = 1; i <= N; i++) {
    const rOff = i * cols, pOff = (i - 1) * cols;
    const ca = seqA.charCodeAt(i - 1);
    for (let j = 1; j <= M; j++) {
      const idx = rOff + j, up = pOff + j, lf = idx - 1, dg = pOff + j - 1;

      // Best non-D state at up (M, Is, Il)
      let nonDup = matM[up], fND = 0;
      if (matIs[up] > nonDup) { nonDup = matIs[up]; fND = 3; }
      if (matIl[up] > nonDup) { nonDup = matIl[up]; fND = 4; }

      if (matDs[up] - shortExtend >= nonDup - sOE) {
        matDs[idx] = matDs[up] - shortExtend; fDs[idx] = 1;
      } else {
        matDs[idx] = nonDup - sOE; fDs[idx] = fND;
      }

      if (matDl[up] - longExtend >= nonDup - lOE) {
        matDl[idx] = matDl[up] - longExtend; fDl[idx] = 2;
      } else {
        matDl[idx] = nonDup - lOE; fDl[idx] = fND;
      }

      // Best non-I state at left (M, Ds, Dl)
      let nonIlf = matM[lf], fNI = 0;
      if (matDs[lf] > nonIlf) { nonIlf = matDs[lf]; fNI = 1; }
      if (matDl[lf] > nonIlf) { nonIlf = matDl[lf]; fNI = 2; }

      if (matIs[lf] - shortExtend >= nonIlf - sOE) {
        matIs[idx] = matIs[lf] - shortExtend; fIs[idx] = 3;
      } else {
        matIs[idx] = nonIlf - sOE; fIs[idx] = fNI;
      }

      if (matIl[lf] - longExtend >= nonIlf - lOE) {
        matIl[idx] = matIl[lf] - longExtend; fIl[idx] = 4;
      } else {
        matIl[idx] = nonIlf - lOE; fIl[idx] = fNI;
      }

      let bP = matM[dg], stP = 0;
      if (matDs[dg] > bP) { bP = matDs[dg]; stP = 1; }
      if (matDl[dg] > bP) { bP = matDl[dg]; stP = 2; }
      if (matIs[dg] > bP) { bP = matIs[dg]; stP = 3; }
      if (matIl[dg] > bP) { bP = matIl[dg]; stP = 4; }
      matM[idx] = bP + (ca === seqB.charCodeAt(j - 1) ? match : mismatch);
      fM[idx] = stP;
    }
  }

  const endIdx = N * cols + M;
  const endVals = [matM[endIdx], matDs[endIdx], matDl[endIdx], matIs[endIdx], matIl[endIdx]];
  let optimalScore = endVals[0], st = 0;
  for (let s = 1; s < 5; s++) if (endVals[s] > optimalScore) { optimalScore = endVals[s]; st = s; }

  const outA = [], outB = [];
  let i = N, j = M;
  while (i > 0 || j > 0) {
    const idx = i * cols + j;
    if (st === 1) { outA.push(seqA[i - 1]); outB.push('-'); st = fDs[idx]; i--; }
    else if (st === 2) { outA.push(seqA[i - 1]); outB.push('-'); st = fDl[idx]; i--; }
    else if (st === 3) { outA.push('-'); outB.push(seqB[j - 1]); st = fIs[idx]; j--; }
    else if (st === 4) { outA.push('-'); outB.push(seqB[j - 1]); st = fIl[idx]; j--; }
    else { outA.push(seqA[i - 1]); outB.push(seqB[j - 1]); st = fM[idx]; i--; j--; }
  }
  outA.reverse(); outB.reverse();
  return { optimalScore, alignedA: outA.join(''), alignedB: outB.join('') };
}`,
    naiveCode: `function alignPiecewiseAffineSequences(seqA, seqB, params) {
  // Uses only 3 states with shortOpen/shortExtend -> over-penalizes 20-bp structural indels!
  const N = seqA.length, M = seqB.length, cols = M + 1;
  const matM = new Float64Array((N + 1) * cols).fill(-Infinity);
  const matD = new Float64Array((N + 1) * cols).fill(-Infinity);
  const matI = new Float64Array((N + 1) * cols).fill(-Infinity);
  matM[0] = 0;
  for (let i = 1; i <= N; i++) matD[i * cols] = -(params.shortOpen + i * params.shortExtend);
  for (let j = 1; j <= M; j++) matI[j] = -(params.shortOpen + j * params.shortExtend);
  for (let i = 1; i <= N; i++) {
    for (let j = 1; j <= M; j++) {
      const idx = i * cols + j, up = (i - 1) * cols + j, lf = idx - 1, dg = up - 1;
      matD[idx] = Math.max(matD[up] - params.shortExtend, matM[up] - params.shortOpen - params.shortExtend);
      matI[idx] = Math.max(matI[lf] - params.shortExtend, matM[lf] - params.shortOpen - params.shortExtend);
      matM[idx] = Math.max(matM[dg], matD[dg], matI[dg]) + (seqA[i - 1] === seqB[j - 1] ? params.match : params.mismatch);
    }
  }
  return { optimalScore: Math.max(matM[N * cols + M], matD[N * cols + M], matI[N * cols + M]), alignedA: seqA, alignedB: seqB };
}`,
    verifierSource: `((alignPiecewiseAffineSequences) => {
      function evalPiecewise(alA, alB, a, b, p) {
        if (typeof alA !== 'string' || typeof alB !== 'string' || alA.length !== alB.length) throw new Error('[SequenceReconstructionOrBandViolation] Length mismatch');
        let ra = '', rb = '', sc = 0, runKind = 0, runLen = 0;
        function flush() {
          if (runKind !== 0) {
            sc -= Math.min(p.shortOpen + runLen * p.shortExtend, p.longOpen + runLen * p.longExtend);
            runKind = 0; runLen = 0;
          }
        }
        for (let k = 0; k < alA.length; k++) {
          const ca = alA[k], cb = alB[k];
          if (ca === '-' && cb === '-') throw new Error('[SequenceReconstructionOrBandViolation] Double gap');
          if (cb === '-') {
            if (runKind !== 1) { flush(); runKind = 1; }
            runLen++; ra += ca;
          } else if (ca === '-') {
            if (runKind !== 2) { flush(); runKind = 2; }
            runLen++; rb += cb;
          } else {
            flush();
            ra += ca; rb += cb;
            sc += ca === cb ? p.match : p.mismatch;
          }
        }
        flush();
        if (ra !== a || rb !== b) throw new Error('[SequenceReconstructionOrBandViolation] Reconstruction failed');
        return sc;
      }

      const p = { match: 8, mismatch: -6, shortOpen: 3, shortExtend: 4, longOpen: 15, longExtend: 1 };
      // 1-bp deletion (min(7, 16) = 7) AND 12-bp insertion (min(3+48=51, 15+12=27) = 27!):
      const a1 = 'ACG' + 'T' + 'GGCC' + 'TTAA';
      const b1 = 'ACG' + 'GGCC' + 'CCCCCCCCCCCC' + 'TTAA';
      function check(a, b, expected) {
        const res = alignPiecewiseAffineSequences(a, b, p);
        if (!res || !Number.isFinite(res.optimalScore) || Math.abs(res.optimalScore - expected) > 1e-6) {
          throw new Error('[BellmanCrossoverOrSuboptimalScore] Expected piecewise score ' + expected);
        }
        if (Math.abs(evalPiecewise(res.alignedA, res.alignedB, a, b, p) - expected) > 1e-6) {
          throw new Error('[StateJumpingTracebackMismatch] Piecewise traceback mismatch');
        }
      }
      check(a1, b1, 11 * 8 - 7 - 27);

      let sA = '', sB = '';
      for (let i = 0; i < 860; i++) {
        const ch = 'ACGT'[(i * 9) & 3];
        sA += ch;
        if (i < 300 || i >= 340) sB += ch;
      }
      check(sA, sB, 820 * 8 - (15 + 40));
      return true;
    })`,
  },
];
