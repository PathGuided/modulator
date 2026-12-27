// Tasks 6-10 for shamir-modular-field-lagrange (strictly disjoint from all calibration tasks).

export const TASKS_B = [
  {
    id: 'mersenne61-rolling-rabin-window-matcher',
    entryFn: 'createMersenne61RollingCursor',
    spec: `Implement \`function createMersenne61RollingCursor(baseRadix, windowLen)\` for exact bidirectional sliding-window polynomial hashing over the 61-bit Mersenne prime field \`GF(M61)\` where \`M61 = 2^61 - 1 = 2305843009213693951\`:
- \`baseRadix\`: integer (\`Number\` or decimal string).
- \`windowLen\`: integer \`W >= 1\`.
- If \`windowLen < 1\` or \`baseRadix ≡ 0 (mod M61)\` (non-invertible radix), return \`null\`.
- Otherwise return \`{ initWindow(tokens), rollRight(outLeftToken, inRightToken), rollLeft(inLeftToken, outRightToken), currentHash() }\` where every hash return value is a base-10 string in \`"0" .. "2305843009213693950"\`:
  - \`initWindow(tokens)\`: given length-\`W\` array of signed/unsigned integer tokens, sets \`H = sum_{i = 0}^{W - 1} tokens[i] * baseRadix^(W - 1 - i) mod M61\` and returns \`H\` as a decimal string (throw or return \`null\` if \`tokens.length !== W\`).
  - \`rollRight(outLeftToken, inRightToken)\`: shifts window 1 position right from \`[outLeft, t_1, ..., t_{W-1}]\` to \`[t_1, ..., t_{W-1}, inRight]\` in O(1) modular arithmetic and returns the new decimal string \`H\`.
  - \`rollLeft(inLeftToken, outRightToken)\`: shifts window 1 position left from \`[t_0, ..., t_{W-2}, outRight]\` to \`[inLeft, t_0, ..., t_{W-2}]\` in O(1) using the exact modular inverse of \`baseRadix mod M61\` and returns the new decimal string \`H\`.
  - \`currentHash()\`: returns current \`H\` as a decimal string.`,
    oracleCode: `function createMersenne61RollingCursor(baseRadix, windowLen) {
  const M = 2305843009213693951n;
  if (!Number.isInteger(windowLen) || windowLen < 1) return null;
  const mod = a => ((a % M) + M) % M;
  const B = mod(BigInt(baseRadix));
  if (B === 0n) return null;
  function modPow(base, exp) {
    let r = 1n, b = base, e = exp;
    while (e > 0n) { if ((e & 1n) === 1n) r = (r * b) % M; b = (b * b) % M; e = e >> 1n; }
    return r;
  }
  function modInv(a) {
    let t = 0n, nt = 1n, r = M, nr = mod(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  const topPow = modPow(B, BigInt(windowLen - 1));
  const invB = modInv(B);
  let H = 0n;
  return {
    initWindow(tokens) {
      if (!Array.isArray(tokens) || tokens.length !== windowLen) return null;
      let acc = 0n;
      for (let i = 0; i < windowLen; i++) {
        acc = mod(mod(acc * B) + mod(BigInt(tokens[i])));
      }
      H = acc;
      return H.toString();
    },
    rollRight(outLeftToken, inRightToken) {
      const outTerm = mod(mod(BigInt(outLeftToken)) * topPow);
      H = mod(mod(mod(H - outTerm) * B) + mod(BigInt(inRightToken)));
      return H.toString();
    },
    rollLeft(inLeftToken, outRightToken) {
      const stripped = mod(mod(H - mod(BigInt(outRightToken))) * invB);
      H = mod(stripped + mod(mod(BigInt(inLeftToken)) * topPow));
      return H.toString();
    },
    currentHash() {
      return H.toString();
    },
  };
}`,
    floatNumberDecoyCode: `function createMersenne61RollingCursor(baseRadix, windowLen) {
  const M = 2305843009213693951;
  if (windowLen < 1) return null;
  const mod = a => ((a % M) + M) % M;
  const B = mod(Number(baseRadix));
  if (B === 0) return null;
  let topPow = 1;
  for (let i = 0; i < windowLen - 1; i++) topPow = mod(topPow * B);
  let H = 0;
  return {
    initWindow(tokens) {
      let acc = 0;
      for (const t of tokens) acc = mod(acc * B + mod(t));
      H = acc; return String(H);
    },
    rollRight(outL, inR) {
      H = mod((H - mod(outL * topPow)) * B + inR);
      return String(H);
    },
    rollLeft(inL, outR) {
      H = mod((H - outR) / B + inL * topPow);
      return String(H);
    },
    currentHash: () => String(H),
  };
}`,
    laxValidationDecoyCode: `function createMersenne61RollingCursor(baseRadix, windowLen) {
  const M = 2305843009213693951n;
  const B = BigInt(baseRadix) % M;
  function modPow(base, exp) {
    let r = 1n, b = base, e = exp;
    while (e > 0n) { if (e & 1n) r = (r * b) % M; b = (b * b) % M; e >>= 1n; }
    return r;
  }
  const topPow = modPow(B, BigInt(Math.max(0, windowLen - 1)));
  const invB = modPow(B, M - 2n);
  let H = 0n;
  return {
    initWindow(tokens) {
      let acc = 0n;
      for (const t of tokens) acc = (acc * B + BigInt(t)) % M;
      H = acc; return H.toString();
    },
    rollRight(outL, inR) {
      H = ((H - (BigInt(outL) * topPow) % M) * B + BigInt(inR)) % M;
      return H.toString();
    },
    rollLeft(inL, outR) {
      H = ((H - BigInt(outR)) * invB + BigInt(inL) * topPow) % M;
      return H.toString();
    },
    currentHash: () => H.toString(),
  };
}`,
    gate1Script: `
      const stream = [987654321, 123456789, 2100000011, 1999888777, 1777666555, 1444333222, 1111222333];
      const ref = __refFn('1000000007', 4);
      const cand = __candFn('1000000007', 4);
      if (!cand) return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'null_cursor' };
      if (cand.initWindow(stream.slice(0, 4)) !== ref.initWindow(stream.slice(0, 4))) {
        return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'init_mismatch' };
      }
      for (let i = 4; i < stream.length; i++) {
        if (cand.rollRight(stream[i - 4], stream[i]) !== ref.rollRight(stream[i - 4], stream[i])) {
          return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'rollRight_' + i };
        }
      }
      for (let i = stream.length - 1; i >= 4; i--) {
        if (cand.rollLeft(stream[i - 4], stream[i]) !== ref.rollLeft(stream[i - 4], stream[i])) {
          return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'rollLeft_' + i };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      // Non-invertible radix 0 mod M61 and negative token remainders!
      if (__candFn('2305843009213693951', 3) !== null) {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'accepted_zero_radix_mod_M61' };
      }
      const ref = __refFn(257, 3);
      const cand = __candFn(257, 3);
      const hR = ref.initWindow([-50, 999999999999, -12345]);
      const hC = cand.initWindow([-50, 999999999999, -12345]);
      if (hC !== hR) return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'neg_token_init_' + hC };
      const rR = ref.rollRight(-50, -777);
      const rC = cand.rollRight(-50, -777);
      if (rC !== rR) return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'neg_token_roll_' + rC };
      return { ok: true };
    `,
    gate3Script: `
      const cand = __candFn(911382323, 5);
      const h0 = cand.initWindow([11, 22, 33, 44, 55]);
      const t0 = Date.now();
      for (let i = 0; i < 6000; i++) cand.rollRight(11 + i, 66 + i);
      for (let i = 5999; i >= 0; i--) cand.rollLeft(11 + i, 66 + i);
      if (cand.currentHash() !== h0) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'roundtrip_drift' };
      if (Date.now() - t0 > 900) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'vandermonde-linear-system-gf-solver',
    entryFn: 'solveModularLinearSystem',
    spec: `Implement \`function solveModularLinearSystem(matrixA, vectorB, primeMod)\` solving the \`N x N\` linear system \`A * x ≡ b (mod primeMod)\` over \`GF(primeMod)\` (\`primeMod\` odd prime \`Number\` up to \`1000000000039\`, \`1 <= N <= 10\`):
- Entries in \`matrixA\` and \`vectorB\` are signed integer \`Number\`s (may be negative or \`>= primeMod\`).
- Rules:
  1. If \`matrixA\` is empty or not \`N x N\` or \`vectorB.length !== N\`, return \`{ status: 'INVALID' }\`.
  2. Perform exact finite-field Gaussian elimination modulo \`primeMod\`:
     - If no vector \`x\` satisfies \`A * x ≡ b (mod primeMod)\`, return \`{ status: 'INCONSISTENT' }\`.
     - If the system is consistent with rank \`< N\`, return \`{ status: 'UNDERDETERMINED' }\`.
     - If a unique solution exists, return \`{ status: 'UNIQUE', solution: [x_0, ..., x_{N - 1}] }\` with each \`x_i\` a JS \`Number\` in \`0 .. primeMod - 1\`.`,
    oracleCode: `function solveModularLinearSystem(matrixA, vectorB, primeMod) {
  if (!Array.isArray(matrixA) || matrixA.length < 1 || !Array.isArray(vectorB) || vectorB.length !== matrixA.length) {
    return { status: 'INVALID' };
  }
  const N = matrixA.length;
  for (let i = 0; i < N; i++) {
    if (!Array.isArray(matrixA[i]) || matrixA[i].length !== N) return { status: 'INVALID' };
  }
  const p = BigInt(primeMod);
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0n, nt = 1n, r = p, nr = mod(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  const aug = new Array(N);
  for (let r = 0; r < N; r++) {
    const row = new Array(N + 1);
    for (let c = 0; c < N; c++) row[c] = mod(BigInt(matrixA[r][c]));
    row[N] = mod(BigInt(vectorB[r]));
    aug[r] = row;
  }
  let pivotRow = 0;
  const pivotCols = [];
  for (let col = 0; col < N && pivotRow < N; col++) {
    let sel = -1;
    for (let r = pivotRow; r < N; r++) {
      if (aug[r][col] !== 0n) { sel = r; break; }
    }
    if (sel === -1) continue;
    const tmp = aug[pivotRow]; aug[pivotRow] = aug[sel]; aug[sel] = tmp;
    const inv = modInv(aug[pivotRow][col]);
    for (let c = col; c <= N; c++) aug[pivotRow][c] = mod(aug[pivotRow][c] * inv);
    for (let r = 0; r < N; r++) {
      if (r !== pivotRow && aug[r][col] !== 0n) {
        const factor = aug[r][col];
        for (let c = col; c <= N; c++) {
          aug[r][c] = mod(aug[r][c] - mod(factor * aug[pivotRow][c]));
        }
      }
    }
    pivotCols.push(col);
    pivotRow = pivotRow + 1;
  }
  for (let r = pivotRow; r < N; r++) {
    if (aug[r][N] !== 0n) return { status: 'INCONSISTENT' };
  }
  if (pivotRow < N) return { status: 'UNDERDETERMINED' };
  const sol = new Array(N);
  for (let i = 0; i < N; i++) sol[i] = Number(aug[i][N]);
  return { status: 'UNIQUE', solution: sol };
}`,
    floatNumberDecoyCode: `function solveModularLinearSystem(matrixA, vectorB, primeMod) {
  if (!Array.isArray(matrixA) || matrixA.length < 1 || vectorB.length !== matrixA.length) return { status: 'INVALID' };
  const N = matrixA.length, p = primeMod;
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0, nt = 1, r = p, nr = mod(a);
    while (nr !== 0) { const q = Math.floor(r / nr); const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  const aug = matrixA.map((row, r) => [...row.map(mod), mod(vectorB[r])]);
  let pr = 0;
  for (let col = 0; col < N && pr < N; col++) {
    let sel = -1;
    for (let r = pr; r < N; r++) if (aug[r][col] !== 0) { sel = r; break; }
    if (sel === -1) continue;
    const t = aug[pr]; aug[pr] = aug[sel]; aug[sel] = t;
    const inv = modInv(aug[pr][col]);
    for (let c = col; c <= N; c++) aug[pr][c] = mod(aug[pr][c] * inv);
    for (let r = 0; r < N; r++) if (r !== pr && aug[r][col] !== 0) {
      const f = aug[r][col];
      for (let c = col; c <= N; c++) aug[r][c] = mod(aug[r][c] - mod(f * aug[pr][c]));
    }
    pr++;
  }
  for (let r = pr; r < N; r++) if (aug[r][N] !== 0) return { status: 'INCONSISTENT' };
  if (pr < N) return { status: 'UNDERDETERMINED' };
  return { status: 'UNIQUE', solution: aug.map(r => r[N]) };
}`,
    laxValidationDecoyCode: `function solveModularLinearSystem(matrixA, vectorB, primeMod) {
  const N = matrixA.length, p = BigInt(primeMod);
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0n, nt = 1n, r = p, nr = mod(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  const aug = matrixA.map((row, r) => [...row.map(v => mod(BigInt(v))), mod(BigInt(vectorB[r]))]);
  for (let col = 0; col < N; col++) {
    if (aug[col][col] === 0n) return { status: 'INCONSISTENT' };
    const inv = modInv(aug[col][col]);
    for (let c = col; c <= N; c++) aug[col][c] = mod(aug[col][c] * inv);
    for (let r = 0; r < N; r++) if (r !== col) {
      const f = aug[r][col];
      for (let c = col; c <= N; c++) aug[r][c] = mod(aug[r][c] - mod(f * aug[col][c]));
    }
  }
  return { status: 'UNIQUE', solution: aug.map(r => Number(r[N])) };
}`,
    gate1Script: `
      const P = 1000000000039;
      const Pb = BigInt(P);
      const N = 5;
      const trueX = [Pb - 77n, Pb - 123456789n, 98765432101n, Pb - 999991n, 555666777888n];
      const xs = [3n, 7n, 12n, 19n, 28n];
      const A = xs.map(x => {
        const row = [];
        let xp = 1n;
        for (let j = 0; j < N; j++) { row.push(Number(xp)); xp = (xp * (x * 9999991n % Pb)) % Pb; }
        return row;
      });
      const b = A.map(row => {
        let s = 0n;
        for (let j = 0; j < N; j++) s = (s + BigInt(row[j]) * trueX[j]) % Pb;
        return Number(s);
      });
      const got = __candFn(A, b, P);
      if (!got || got.status !== 'UNIQUE') return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'status_' + JSON.stringify(got) };
      for (let j = 0; j < N; j++) {
        if (got.solution[j] !== Number(trueX[j])) return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'sol_' + j };
      }
      return { ok: true };
    `,
    gate2Script: `
      const P = 2147483647;
      // Requires row swap (0 on diagonal [0][0])!
      const swapSys = __candFn([[0, 2], [3, -5]], [10, 1], P);
      const refSwap = __refFn([[0, 2], [3, -5]], [10, 1], P);
      if (!swapSys || swapSys.status !== 'UNIQUE' || swapSys.solution[0] !== refSwap.solution[0] || swapSys.solution[1] !== refSwap.solution[1]) {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'row_swap_failed' };
      }
      // Underdetermined vs Inconsistent!
      const under = __candFn([[1, 2], [2, 4]], [5, 10], P);
      if (!under || under.status !== 'UNDERDETERMINED') {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'missed_underdetermined_' + JSON.stringify(under) };
      }
      const incon = __candFn([[1, 2], [2, 4]], [5, 11], P);
      if (!incon || incon.status !== 'INCONSISTENT') {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'missed_inconsistent' };
      }
      return { ok: true };
    `,
    gate3Script: `
      const P = 1000000007;
      const t0 = Date.now();
      for (let i = 0; i < 1200; i++) {
        const r = __candFn([[2, 3, 1], [1, -1, 4], [5, 2, -3]], [10 + i, 20 + i, 30 + i], P);
        if (!r || r.status !== 'UNIQUE') return { ok: false, fault: 'batch_timeout_or_drift', reason: 'fail_' + i };
      }
      if (Date.now() - t0 > 900) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'beaver-multiplication-triple-verifier',
    entryFn: 'multiplySecretsWithBeaverTriple',
    spec: `Implement \`function multiplySecretsWithBeaverTriple(threshold, primeMod, partyRecords)\` performing audited Beaver (1991) MPC secret multiplication over \`GF(primeMod)\` (\`primeMod\` odd prime \`Number\` up to \`1000000000039\`, \`threshold >= 2\`):
- Each element of \`partyRecords\` (\`m\` parties) has \`{ holderId, xShare, yShare, aShare, bShare, cShare }\` (\`Number\`s), representing party \`holderId\`'s Shamir shares of inputs \`x, y\` and pre-shared Beaver triple \`(a, b, c)\`.
- Rules:
  1. Reject (\`{ ok: false, error: 'INVALID_SHARES' }\`) if \`partyRecords.length < threshold\`, any \`holderId ≡ 0 (mod primeMod)\`, duplicate \`holderId (mod primeMod)\` appear, or any of the 5 share columns (\`xShare, yShare, aShare, bShare, cShare\`) fails degree-\`< threshold\` consistency across all \`m\` parties when \`m > threshold\`.
  2. Reconstruct \`a, b, c, x, y\` modulo \`primeMod\` and verify \`a * b ≡ c (mod primeMod)\`; if not, return \`{ ok: false, error: 'CORRUPT_TRIPLE' }\`.
  3. Compute masked openings \`d = (x - a) mod primeMod\` and \`e = (y - b) mod primeMod\`, compute each party's linear product share \`z_i = (cShare_i + d * bShare_i + e * aShare_i + d * e) mod primeMod\`, reconstruct \`productSecret\` from \`z_i\`, and return \`{ ok: true, d, e, productShares: [{ x: holderId, y: z_i }, ...], productSecret }\` (all values in \`0 .. primeMod - 1\`).`,
    oracleCode: `function multiplySecretsWithBeaverTriple(threshold, primeMod, partyRecords) {
  const k = threshold;
  const p = BigInt(primeMod);
  if (!Array.isArray(partyRecords) || partyRecords.length < k || k < 2) return { ok: false, error: 'INVALID_SHARES' };
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0n, nt = 1n, r = p, nr = mod(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  const m = partyRecords.length;
  const xs = [];
  const seen = new Set();
  for (let i = 0; i < m; i++) {
    const xm = mod(BigInt(partyRecords[i].holderId));
    if (xm === 0n || seen.has(xm)) return { ok: false, error: 'INVALID_SHARES' };
    seen.add(xm);
    xs.push(xm);
  }
  const invDens = new Array(k);
  for (let j = 0; j < k; j++) {
    let den = 1n;
    for (let u = 0; u < k; u++) if (u !== j) den = mod(den * (xs[j] - xs[u]));
    invDens[j] = modInv(den);
  }
  function evalCol(col, tx) {
    let sum = 0n;
    for (let j = 0; j < k; j++) {
      let num = 1n;
      for (let u = 0; u < k; u++) if (u !== j) num = mod(num * (tx - xs[u]));
      sum = mod(sum + mod(col[j] * mod(num * invDens[j])));
    }
    return sum;
  }
  function extractAndVerify(field) {
    const col = partyRecords.map(r => mod(BigInt(r[field])));
    for (let i = k; i < m; i++) {
      if (evalCol(col, xs[i]) !== col[i]) return null;
    }
    return { col, secret: evalCol(col, 0n) };
  }
  const X = extractAndVerify('xShare');
  const Y = extractAndVerify('yShare');
  const A = extractAndVerify('aShare');
  const B = extractAndVerify('bShare');
  const C = extractAndVerify('cShare');
  if (!X || !Y || !A || !B || !C) return { ok: false, error: 'INVALID_SHARES' };
  if (mod(A.secret * B.secret) !== C.secret) return { ok: false, error: 'CORRUPT_TRIPLE' };
  const d = mod(X.secret - A.secret);
  const e = mod(Y.secret - B.secret);
  const de = mod(d * e);
  const zCol = new Array(m);
  const productShares = [];
  for (let i = 0; i < m; i++) {
    const zi = mod(C.col[i] + mod(d * B.col[i]) + mod(e * A.col[i]) + de);
    zCol[i] = zi;
    productShares.push({ x: partyRecords[i].holderId, y: Number(zi) });
  }
  return {
    ok: true,
    d: Number(d),
    e: Number(e),
    productShares,
    productSecret: Number(evalCol(zCol, 0n)),
  };
}`,
    floatNumberDecoyCode: `function multiplySecretsWithBeaverTriple(threshold, primeMod, partyRecords) {
  const k = threshold, p = primeMod;
  if (!partyRecords || partyRecords.length < k) return { ok: false, error: 'INVALID_SHARES' };
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0, nt = 1, r = p, nr = mod(a);
    while (nr !== 0) { const q = Math.floor(r / nr); const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  const xs = partyRecords.map(r => mod(r.holderId));
  function evalCol(col, tx) {
    let sum = 0;
    for (let j = 0; j < k; j++) {
      let num = 1, den = 1;
      for (let u = 0; u < k; u++) if (u !== j) { num = mod(num * (tx - xs[u])); den = mod(den * (xs[j] - xs[u])); }
      sum = mod(sum + mod(col[j] * mod(num * modInv(den))));
    }
    return sum;
  }
  const getS = f => evalCol(partyRecords.map(r => mod(r[f])), 0);
  const x = getS('xShare'), y = getS('yShare'), a = getS('aShare'), b = getS('bShare'), c = getS('cShare');
  if (mod(a * b) !== c) return { ok: false, error: 'CORRUPT_TRIPLE' };
  const d = mod(x - a), e = mod(y - b);
  const zCol = partyRecords.map(r => mod(r.cShare + mod(d * r.bShare) + mod(e * r.aShare) + mod(d * e)));
  return { ok: true, d, e, productShares: partyRecords.map((r, i) => ({ x: r.holderId, y: zCol[i] })), productSecret: evalCol(zCol, 0) };
}`,
    laxValidationDecoyCode: `function multiplySecretsWithBeaverTriple(threshold, primeMod, partyRecords) {
  const k = threshold, p = BigInt(primeMod);
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0n, nt = 1n, r = p, nr = mod(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  const xs = partyRecords.map(r => mod(BigInt(r.holderId)));
  function eval0(col) {
    let sum = 0n;
    for (let j = 0; j < k; j++) {
      let num = 1n, den = 1n;
      for (let u = 0; u < k; u++) if (u !== j) { num = mod(num * (-xs[u])); den = mod(den * (xs[j] - xs[u])); }
      sum = mod(sum + mod(col[j] * mod(num * modInv(den))));
    }
    return sum;
  }
  const x = eval0(partyRecords.map(r => mod(BigInt(r.xShare))));
  const y = eval0(partyRecords.map(r => mod(BigInt(r.yShare))));
  const a = eval0(partyRecords.map(r => mod(BigInt(r.aShare))));
  const b = eval0(partyRecords.map(r => mod(BigInt(r.bShare))));
  const c = eval0(partyRecords.map(r => mod(BigInt(r.cShare))));
  const d = mod(x - a), e = mod(y - b), de = mod(d * e);
  const zCol = partyRecords.map(r => mod(BigInt(r.cShare) + mod(d * BigInt(r.bShare)) + mod(e * BigInt(r.aShare)) + de));
  return { ok: true, d: Number(d), e: Number(e), productShares: partyRecords.map((r, i) => ({ x: r.holderId, y: Number(zCol[i]) })), productSecret: Number(eval0(zCol)) };
}`,
    gate1Script: `
      const P = 2147483647, Pb = BigInt(P);
      const x = 2147483600n, y = 1999888777n, a = 1888777666n, b = 1777666555n, c = (a * b) % Pb;
      const ev = (s0, c1, c2, id) => Number((s0 + c1 * BigInt(id) + c2 * BigInt(id * id)) % Pb);
      const recs = [1, 3, 6, 10].map(id => ({
        holderId: id,
        xShare: ev(x, 1111111111n, 1222222222n, id),
        yShare: ev(y, 1333333333n, 1444444444n, id),
        aShare: ev(a, 1555555555n, 1666666666n, id),
        bShare: ev(b, 1777777777n, 1888888888n, id),
        cShare: ev(c, 1999999999n, 1010101010n, id),
      }));
      const exp = __refFn(3, P, recs);
      const got = __candFn(3, P, recs);
      if (!got || !got.ok || got.productSecret !== exp.productSecret || got.productSecret !== Number((x * y) % Pb)) {
        return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'beaver_prod_' + JSON.stringify(got) };
      }
      return { ok: true };
    `,
    gate2Script: `
      const P = 1000000007;
      // Invalid Beaver triple c != a * b
      const badTriple = [1, 2, 3].map(id => ({
        holderId: id,
        xShare: 10 + id, yShare: 20 + id,
        aShare: 5 + id, bShare: 6 + id, cShare: 31 + id, // 5 * 6 = 30 != 31!
      }));
      const rBad = __candFn(2, P, badTriple);
      if (!rBad || rBad.ok !== false || rBad.error !== 'CORRUPT_TRIPLE') {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'missed_corrupt_triple_' + JSON.stringify(rBad) };
      }
      // Tampered 3rd party xShare on threshold=2
      const badShare = [1, 2, 3].map(id => ({
        holderId: id,
        xShare: (10 + id + (id === 3 ? 9 : 0)) % P, yShare: 20 + id,
        aShare: 5 + id, bShare: 6 + id, cShare: 30 + id,
      }));
      const rTamper = __candFn(2, P, badShare);
      if (!rTamper || rTamper.ok !== false) {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'missed_tampered_xShare' };
      }
      return { ok: true };
    `,
    gate3Script: `
      const P = 1000000007;
      const t0 = Date.now();
      for (let i = 0; i < 800; i++) {
        const a = 300 + i, b = 400 + i, c = (a * b) % P;
        const recs = [1, 2].map(id => ({
          holderId: id, xShare: 50 + i + id, yShare: 70 + i + id,
          aShare: a + id, bShare: b + id, cShare: c + id,
        }));
        const r = __candFn(2, P, recs);
        if (!r || !r.ok || r.productSecret !== ((50 + i) * (70 + i)) % P) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'drift' };
      }
      if (Date.now() - t0 > 900) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'hierarchical-delegated-shamir-cascade',
    entryFn: 'recoverHierarchicalDelegatedSecret',
    spec: `Implement \`function recoverHierarchicalDelegatedSecret(primeMod, rootThreshold, directRootShares, delegatedGroups)\` for two-tier hierarchical Shamir secret reconstruction over \`GF(primeMod)\` (\`primeMod\` odd prime \`Number\` up to \`1000000000039\`, \`rootThreshold >= 2\`):
- A master secret \`S\` was split with a degree-\`< rootThreshold\` polynomial \`F_root(x) mod primeMod\`.
- \`directRootShares\`: array of directly available root shares \`[{ x, y }, ...]\`.
- \`delegatedGroups\`: array of \`{ rootX, subThreshold, subShares: [{ x, y }, ...] }\`, where root holder \`rootX\` delegated their root share value \`y_root = F_root(rootX)\` as the constant term \`G(0) = y_root\` of a degree-\`< subThreshold\` sub-polynomial \`G(x) mod primeMod\` (\`subThreshold >= 2\`).
- Rules:
  1. For each group in \`delegatedGroups\`, validate \`subThreshold >= 2\`, \`subShares.length >= subThreshold\`, distinct non-zero \`sub.x mod primeMod\`, full degree-\`< subThreshold\` consistency across all \`subShares\`, and \`rootX mod primeMod !== 0\`; recover \`{ x: rootX, y: G(0) }\` (return \`{ ok: false }\` on any invalid or tampered sub-group).
  2. Combine \`directRootShares\` and all recovered delegated root shares; reject (\`{ ok: false }\`) if any root coordinate \`x ≡ 0 (mod primeMod)\`, if two root entries have the same \`x mod primeMod\`, if total root shares \`< rootThreshold\`, or if any extra root share fails degree-\`< rootThreshold\` consistency.
  3. Return \`{ ok: true, secret: F_root(0) mod primeMod }\` (\`0 <= secret < primeMod\`).`,
    oracleCode: `function recoverHierarchicalDelegatedSecret(primeMod, rootThreshold, directRootShares, delegatedGroups) {
  const p = BigInt(primeMod);
  if (!Array.isArray(directRootShares) || !Array.isArray(delegatedGroups) || rootThreshold < 2) return { ok: false };
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0n, nt = 1n, r = p, nr = mod(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  function recoverLevel(shares, k) {
    if (!Array.isArray(shares) || k < 2 || shares.length < k) return null;
    const seen = new Set();
    const pts = [];
    for (let i = 0; i < shares.length; i++) {
      const xm = mod(BigInt(shares[i].x));
      const ym = mod(BigInt(shares[i].y));
      if (xm === 0n || seen.has(xm)) return null;
      seen.add(xm);
      pts.push({ x: xm, y: ym });
    }
    const base = pts.slice(0, k);
    function interp(tx) {
      let sum = 0n;
      for (let j = 0; j < k; j++) {
        let num = 1n, den = 1n;
        for (let m = 0; m < k; m++) if (m !== j) {
          num = mod(num * (tx - base[m].x));
          den = mod(den * (base[j].x - base[m].x));
        }
        sum = mod(sum + mod(base[j].y * mod(num * modInv(den))));
      }
      return sum;
    }
    for (let i = k; i < pts.length; i++) {
      if (interp(pts[i].x) !== pts[i].y) return null;
    }
    return interp(0n);
  }
  const allRoot = directRootShares.map(s => ({ x: s.x, y: s.y }));
  for (let g = 0; g < delegatedGroups.length; g++) {
    const grp = delegatedGroups[g];
    if (!grp || mod(BigInt(grp.rootX)) === 0n) return { ok: false };
    const yRoot = recoverLevel(grp.subShares, grp.subThreshold);
    if (yRoot === null) return { ok: false };
    allRoot.push({ x: grp.rootX, y: yRoot });
  }
  const master = recoverLevel(allRoot, rootThreshold);
  if (master === null) return { ok: false };
  return { ok: true, secret: Number(master) };
}`,
    floatNumberDecoyCode: `function recoverHierarchicalDelegatedSecret(primeMod, rootThreshold, directRootShares, delegatedGroups) {
  const p = primeMod;
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0, nt = 1, r = p, nr = mod(a);
    while (nr !== 0) { const q = Math.floor(r / nr); const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  function rec(shares, k) {
    if (!shares || k < 2 || shares.length < k) return null;
    const seen = new Set(), pts = [];
    for (const s of shares) {
      const xm = mod(s.x), ym = mod(s.y);
      if (xm === 0 || seen.has(xm)) return null;
      seen.add(xm); pts.push({ x: xm, y: ym });
    }
    const interp = tx => {
      let sum = 0;
      for (let j = 0; j < k; j++) {
        let num = 1, den = 1;
        for (let m = 0; m < k; m++) if (m !== j) { num = mod(num * (tx - pts[m].x)); den = mod(den * (pts[j].x - pts[m].x)); }
        sum = mod(sum + mod(pts[j].y * mod(num * modInv(den))));
      }
      return sum;
    };
    for (let i = k; i < pts.length; i++) if (interp(pts[i].x) !== pts[i].y) return null;
    return interp(0);
  }
  const all = [...directRootShares];
  for (const g of delegatedGroups) {
    const yr = rec(g.subShares, g.subThreshold);
    if (yr === null) return { ok: false };
    all.push({ x: g.rootX, y: yr });
  }
  const s = rec(all, rootThreshold);
  return s === null ? { ok: false } : { ok: true, secret: s };
}`,
    laxValidationDecoyCode: `function recoverHierarchicalDelegatedSecret(primeMod, rootThreshold, directRootShares, delegatedGroups) {
  const p = BigInt(primeMod);
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0n, nt = 1n, r = p, nr = mod(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  function rec(shares, k) {
    const pts = shares.slice(0, k).map(s => ({ x: mod(BigInt(s.x)), y: mod(BigInt(s.y)) }));
    let sum = 0n;
    for (let j = 0; j < k; j++) {
      let num = 1n, den = 1n;
      for (let m = 0; m < k; m++) if (m !== j) { num = mod(num * (-pts[m].x)); den = mod(den * (pts[j].x - pts[m].x)); }
      sum = mod(sum + mod(pts[j].y * mod(num * modInv(den))));
    }
    return sum;
  }
  const all = [...directRootShares];
  for (const g of delegatedGroups) all.push({ x: g.rootX, y: rec(g.subShares, g.subThreshold) });
  return { ok: true, secret: Number(rec(all, rootThreshold)) };
}`,
    gate1Script: `
      const P = 1000000000039, Pb = BigInt(P);
      const S = 999888777666n;
      const rootPoly = [S, 888777666555n, 777666555444n];
      const ev = (poly, x) => {
        let a = 0n, xp = 1n, xb = BigInt(x);
        for (const c of poly) { a = (a + c * xp) % Pb; xp = (xp * xb) % Pb; }
        return Number(a);
      };
      const direct = [{ x: 2, y: ev(rootPoly, 2) }];
      const r5 = BigInt(ev(rootPoly, 5));
      const r9 = BigInt(ev(rootPoly, 9));
      const groups = [
        { rootX: 5, subThreshold: 2, subShares: [1, 4, 7].map(x => ({ x, y: ev([r5, 666555444333n], x) })) },
        { rootX: 9, subThreshold: 3, subShares: [3, 6, 11].map(x => ({ x, y: ev([r9, 555444333222n, 444333222111n], x) })) },
      ];
      const got = __candFn(P, 3, direct, groups);
      if (!got || !got.ok || got.secret !== Number(S)) {
        return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'hier_mismatch_' + JSON.stringify(got) };
      }
      return { ok: true };
    `,
    gate2Script: `
      const P = 2147483647;
      // Duplicate rootX colliding between directRootShares (x=3) and delegatedGroup (rootX=3)!
      const dup = __candFn(P, 2, [{ x: 3, y: 100 }], [{ rootX: 3, subThreshold: 2, subShares: [{ x: 1, y: 105 }, { x: 2, y: 110 }] }]);
      if (dup.ok !== false) return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'accepted_dup_direct_and_delegated_rootX' };
      // Tampered 3rd sub-share inside delegated group!
      const badSub = __candFn(P, 2, [{ x: 1, y: 13 }], [{ rootX: 2, subThreshold: 2, subShares: [{ x: 1, y: 20 }, { x: 2, y: 24 }, { x: 3, y: 29 }] }]);
      if (badSub.ok !== false) return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'missed_tampered_subShare' };
      return { ok: true };
    `,
    gate3Script: `
      const P = 1000000007;
      const t0 = Date.now();
      for (let i = 0; i < 1200; i++) {
        const s = 40000 + i;
        const y2 = (s + 2 * 17) % P;
        const r = __candFn(P, 2, [{ x: 1, y: (s + 17) % P }], [{ rootX: 2, subThreshold: 2, subShares: [{ x: 1, y: (y2 + 9) % P }, { x: 2, y: (y2 + 18) % P }] }]);
        if (!r || !r.ok || r.secret !== s) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'drift' };
      }
      if (Date.now() - t0 > 900) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'composite-ring-affine-cipher-crt-inverter',
    entryFn: 'invertCompositeCrtAffineBatch',
    spec: `Implement \`function invertCompositeCrtAffineBatch(moduli, multResidues, addResidues, cipherResidueBatch, projectMod)\` inverting affine modular encryption \`C ≡ A * X + B (mod M)\` over a multi-channel Residue Number System \`Z / M Z\` (\`M = moduli[0] * ... * moduli[r - 1]\`):
- \`moduli\`: array of \`r\` (\`1 <= r <= 8\`) integers \`2 <= moduli[i] <= 2147483647\` (individual \`moduli[i]\` **may be composite integers** such as \`2147483645\` or primes, intended to be pairwise coprime).
- \`multResidues\`, \`addResidues\`: length-\`r\` arrays giving \`A mod moduli[i]\` and \`B mod moduli[i]\`.
- \`cipherResidueBatch\`: array of length-\`r\` ciphertext residue vectors \`[c_0, ..., c_{r - 1}]\`.
- \`projectMod\`: positive integer \`Number\` up to \`1000000000039\`.
- Rules:
  1. If \`moduli.length < 1\` or any pair \`(i, j)\` has \`gcd(moduli[i], moduli[j]) !== 1\`, return \`{ ok: false, error: 'NON_COPRIME_MODULI' }\`.
  2. If multiplier \`A\` is not invertible in \`Z / M Z\` (i.e. \`gcd(multResidues[i], moduli[i]) !== 1\` for any channel \`i\`), return \`{ ok: false, error: 'NON_UNIT_MULTIPLIER' }\`.
  3. For each ciphertext vector \`cVec\` in \`cipherResidueBatch\`, compute \`x_i = A_i^{-1} * (c_i - B_i) mod moduli[i]\` across all channels, reconstruct canonical \`X\` in \`0 <= X < M\`, and project \`X mod projectMod\` as an exact JS \`Number\` in \`0 .. projectMod - 1\`.
  4. Return \`{ ok: true, plainProjected: [...] }\`.`,
    oracleCode: `function invertCompositeCrtAffineBatch(moduli, multResidues, addResidues, cipherResidueBatch, projectMod) {
  if (!Array.isArray(moduli) || moduli.length < 1) return { ok: false, error: 'NON_COPRIME_MODULI' };
  const r = moduli.length;
  const mods = moduli.map(m => BigInt(m));
  const mod = (a, m) => ((a % m) + m) % m;
  function gcd(a, b) { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b !== 0n) { const t = a % b; a = b; b = t; } return a; }
  for (let i = 0; i < r; i++) {
    for (let j = i + 1; j < r; j++) {
      if (gcd(mods[i], mods[j]) !== 1n) return { ok: false, error: 'NON_COPRIME_MODULI' };
    }
  }
  function extInv(a, m) {
    let t = 0n, nt = 1n, r0 = m, nr = mod(a, m);
    while (nr !== 0n) { const q = r0 / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r0 - q * nr; r0 = nr; nr = tr; }
    if (r0 !== 1n) return null;
    return mod(t, m);
  }
  const aInvs = new Array(r);
  const bs = new Array(r);
  for (let i = 0; i < r; i++) {
    const inv = extInv(BigInt(multResidues[i]), mods[i]);
    if (inv === null) return { ok: false, error: 'NON_UNIT_MULTIPLIER' };
    aInvs[i] = inv;
    bs[i] = mod(BigInt(addResidues[i]), mods[i]);
  }
  // Precompute Garner mixed-radix inverses
  const prefixM = new Array(r);
  const garnerInv = new Array(r);
  let M = 1n;
  for (let i = 0; i < r; i++) {
    prefixM[i] = M;
    garnerInv[i] = i === 0 ? 1n : extInv(M % mods[i], mods[i]);
    M = M * mods[i];
  }
  const PM = BigInt(projectMod);
  const plainProjected = new Array(cipherResidueBatch.length);
  for (let bIdx = 0; bIdx < cipherResidueBatch.length; bIdx++) {
    const cVec = cipherResidueBatch[bIdx];
    let X = 0n;
    for (let i = 0; i < r; i++) {
      const mi = mods[i];
      const xi = mod(aInvs[i] * mod(BigInt(cVec[i]) - bs[i], mi), mi);
      if (i === 0) {
        X = xi;
      } else {
        const diff = mod(xi - (X % mi), mi);
        const step = mod(diff * garnerInv[i], mi);
        X = X + prefixM[i] * step;
      }
    }
    plainProjected[bIdx] = Number(mod(X, PM));
  }
  return { ok: true, plainProjected };
}`,
    floatNumberDecoyCode: `function invertCompositeCrtAffineBatch(moduli, multResidues, addResidues, cipherResidueBatch, projectMod) {
  const r = moduli.length;
  const mod = (a, m) => ((a % m) + m) % m;
  function gcd(a, b) { while (b !== 0) { const t = a % b; a = b; b = t; } return a; }
  for (let i = 0; i < r; i++) for (let j = i + 1; j < r; j++) if (gcd(moduli[i], moduli[j]) !== 1) return { ok: false, error: 'NON_COPRIME_MODULI' };
  function extInv(a, m) {
    let t = 0, nt = 1, r0 = m, nr = mod(a, m);
    while (nr !== 0) { const q = Math.floor(r0 / nr); const tt = t - q * nt; t = nt; nt = tt; const tr = r0 - q * nr; r0 = nr; nr = tr; }
    return r0 === 1 ? mod(t, m) : null;
  }
  const aInvs = multResidues.map((a, i) => extInv(a, moduli[i]));
  if (aInvs.some(v => v === null)) return { ok: false, error: 'NON_UNIT_MULTIPLIER' };
  const out = cipherResidueBatch.map(cVec => {
    let X = 0, M = 1;
    for (let i = 0; i < r; i++) {
      const mi = moduli[i];
      const xi = mod(aInvs[i] * mod(cVec[i] - addResidues[i], mi), mi);
      const step = mod(mod(xi - (X % mi), mi) * extInv(M % mi, mi), mi);
      X = X + M * step; M = M * mi;
    }
    return mod(X, projectMod);
  });
  return { ok: true, plainProjected: out };
}`,
    laxValidationDecoyCode: `function invertCompositeCrtAffineBatch(moduli, multResidues, addResidues, cipherResidueBatch, projectMod) {
  const r = moduli.length, mods = moduli.map(BigInt), PM = BigInt(projectMod);
  const mod = (a, m) => ((a % m) + m) % m;
  function mpow(b, e, m) { let res = 1n; b = mod(b, m); while (e > 0n) { if (e & 1n) res = (res * b) % m; b = (b * b) % m; e >>= 1n; } return res; }
  // Wrongly uses Fermat m - 2n (breaks on composite moduli!) and skips coprimality/unit checks!
  const aInvs = multResidues.map((a, i) => mpow(BigInt(a), mods[i] - 2n, mods[i]));
  const out = cipherResidueBatch.map(cVec => {
    let X = 0n, M = 1n;
    for (let i = 0; i < r; i++) {
      const mi = mods[i];
      const xi = mod(aInvs[i] * mod(BigInt(cVec[i]) - BigInt(addResidues[i]), mi), mi);
      const step = mod(mod(xi - (X % mi), mi) * mpow(M % mi, mi - 2n, mi), mi);
      X = X + M * step; M = M * mi;
    }
    return Number(mod(X, PM));
  });
  return { ok: true, plainProjected: out };
}`,
    gate1Script: `
      // Composite pairwise-coprime moduli: 2147483645 (3^2*5*47721859), 2147483647 (prime), 1000000007 (prime), 1000000009 (prime)
      const moduli = [2147483645, 2147483647, 1000000007, 1000000009];
      const A = 123456789012345678901234567n; // coprime to 3, 5, 47721859, and primes (ends in 7, digit sum 117? Wait: 1+2+3+4+5+6+7+8+9=45*3 -> divisible by 3! Change last digit to +1 = ...568n -> digit sum 118, not div by 3 or 5!)
      const Aunit = 123456789012345678901234568n;
      const B = 987654321098765432109876543n;
      const X0 = 555666777888999111222333444n;
      const X1 = 777888999000111222333444555n;
      const multR = moduli.map(m => Number(Aunit % BigInt(m)));
      const addR = moduli.map(m => Number(B % BigInt(m)));
      const batch = [X0, X1].map(X => moduli.map(m => {
        const mb = BigInt(m);
        return Number(((Aunit % mb) * (X % mb) + (B % mb)) % mb);
      }));
      const PM = 1000000000039;
      const got = __candFn(moduli, multR, addR, batch, PM);
      if (!got || !got.ok || got.plainProjected[0] !== Number(X0 % BigInt(PM)) || got.plainProjected[1] !== Number(X1 % BigInt(PM))) {
        return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'comp_crt_' + JSON.stringify(got) };
      }
      return { ok: true };
    `,
    gate2Script: `
      // Non-unit multiplier sharing factor 5 with composite modulus 2147483645!
      const badUnit = __candFn([2147483645, 1000000007], [25, 3], [1, 1], [[10, 20]], 97);
      if (!badUnit || badUnit.ok !== false || badUnit.error !== 'NON_UNIT_MULTIPLIER') {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'missed_non_unit_' + JSON.stringify(badUnit) };
      }
      const badMod = __candFn([21, 35], [2, 2], [1, 1], [[5, 5]], 97);
      if (!badMod || badMod.ok !== false || badMod.error !== 'NON_COPRIME_MODULI') {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'missed_non_coprime' };
      }
      return { ok: true };
    `,
    gate3Script: `
      const moduli = [2147483645, 2147483647, 1000000007];
      const batch = [];
      for (let i = 0; i < 1500; i++) batch.push([100 + i, 200 + i, 300 + i]);
      const t0 = Date.now();
      const r = __candFn(moduli, [2, 2, 2], [0, 0, 0], batch, 998244353);
      if (!r || !r.ok || r.plainProjected.length !== 1500) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'fail' };
      if (Date.now() - t0 > 900) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'slow' };
      return { ok: true };
    `,
  },
];
