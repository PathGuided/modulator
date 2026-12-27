// Tasks 1-5 for shamir-modular-field-lagrange (strictly disjoint from all calibration tasks).

export const TASKS_A = [
  {
    id: 'shamir-threshold-split-and-audit',
    entryFn: 'createShamirThresholdCodec',
    spec: `Implement \`function createShamirThresholdCodec(primeMod, threshold)\` for \`(threshold, n)\` Shamir secret sharing over \`GF(primeMod)\` (\`primeMod\` is an odd prime \`Number\` up to \`1000000000039\`, \`threshold >= 2\`):
Return \`{ splitSecret, evaluateAt, auditAndRecover }\`:
- \`splitSecret(secret, holderIds, highCoeffs)\`: evaluates \`f(x) = secret + highCoeffs[0]*x + ... + highCoeffs[threshold-2]*x^(threshold-1) mod primeMod\` for each \`x\` in \`holderIds\`. Return \`{ ok: false }\` if \`holderIds.length < threshold\`, \`highCoeffs.length !== threshold - 1\`, any \`holderId\` reduces to \`0 mod primeMod\`, or two \`holderIds\` collide modulo \`primeMod\`; otherwise return \`{ ok: true, shares: [{ x, y }, ...] }\` (\`x\` preserved or canonical \`1 .. primeMod - 1\`, \`y\` in \`0 .. primeMod - 1\`).
- \`evaluateAt(shares, targetX)\`: given \`m >= threshold\` shares \`[{ x, y }, ...]\` and \`targetX\`, validate that all \`m\` shares have distinct non-zero coordinates modulo \`primeMod\` and lie on a single unique degree-\`< threshold\` polynomial, and that \`targetX\` is non-zero modulo \`primeMod\`; return \`{ ok: true, y }\` (\`y\` in \`0 .. primeMod - 1\`) or \`{ ok: false }\`.
- \`auditAndRecover(shares)\`: validate all \`m >= threshold\` shares (rejecting \`< threshold\` shares, \`x ≡ 0 (mod primeMod)\`, duplicate \`x (mod primeMod)\`, or any tampered overdetermined share when \`m > threshold\`) and return \`{ ok: true, secret }\` (\`0 <= secret < primeMod\`) or \`{ ok: false }\`.`,
    oracleCode: `function createShamirThresholdCodec(primeMod, threshold) {
  const p = BigInt(primeMod);
  const k = threshold;
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0n, nt = 1n, r = p, nr = mod(a);
    while (nr !== 0n) {
      const q = r / nr;
      const tt = t - q * nt; t = nt; nt = tt;
      const tr = r - q * nr; r = nr; nr = tr;
    }
    return mod(t);
  }
  function checkAndBuildInterp(shares) {
    if (!Array.isArray(shares) || shares.length < k || k < 2) return null;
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
        for (let m = 0; m < k; m++) {
          if (m === j) continue;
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
    return interp;
  }
  return {
    splitSecret(secret, holderIds, highCoeffs) {
      if (!Array.isArray(holderIds) || holderIds.length < k || !Array.isArray(highCoeffs) || highCoeffs.length !== k - 1) return { ok: false };
      const seen = new Set();
      const out = [];
      const s0 = mod(BigInt(secret));
      const cs = highCoeffs.map(c => mod(BigInt(c)));
      for (let i = 0; i < holderIds.length; i++) {
        const xm = mod(BigInt(holderIds[i]));
        if (xm === 0n || seen.has(xm)) return { ok: false };
        seen.add(xm);
        let acc = s0, xp = xm;
        for (let c = 0; c < cs.length; c++) {
          acc = mod(acc + mod(cs[c] * xp));
          xp = mod(xp * xm);
        }
        out.push({ x: holderIds[i], y: Number(acc) });
      }
      return { ok: true, shares: out };
    },
    evaluateAt(shares, targetX) {
      const tx = mod(BigInt(targetX));
      if (tx === 0n) return { ok: false };
      const interp = checkAndBuildInterp(shares);
      if (!interp) return { ok: false };
      return { ok: true, y: Number(interp(tx)) };
    },
    auditAndRecover(shares) {
      const interp = checkAndBuildInterp(shares);
      if (!interp) return { ok: false };
      return { ok: true, secret: Number(interp(0n)) };
    },
  };
}`,
    floatNumberDecoyCode: `function createShamirThresholdCodec(primeMod, threshold) {
  const p = primeMod, k = threshold;
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0, nt = 1, r = p, nr = mod(a);
    while (nr !== 0) {
      const q = Math.floor(r / nr);
      const tt = t - q * nt; t = nt; nt = tt;
      const tr = r - q * nr; r = nr; nr = tr;
    }
    return mod(t);
  }
  function checkAndBuildInterp(shares) {
    if (!Array.isArray(shares) || shares.length < k) return null;
    const seen = new Set(), pts = [];
    for (const s of shares) {
      const xm = mod(s.x), ym = mod(s.y);
      if (xm === 0 || seen.has(xm)) return null;
      seen.add(xm); pts.push({ x: xm, y: ym });
    }
    const base = pts.slice(0, k);
    function interp(tx) {
      let sum = 0;
      for (let j = 0; j < k; j++) {
        let num = 1, den = 1;
        for (let m = 0; m < k; m++) {
          if (m === j) continue;
          num = mod(num * (tx - base[m].x));
          den = mod(den * (base[j].x - base[m].x));
        }
        sum = mod(sum + mod(base[j].y * mod(num * modInv(den))));
      }
      return sum;
    }
    for (let i = k; i < pts.length; i++) if (interp(pts[i].x) !== pts[i].y) return null;
    return interp;
  }
  return {
    splitSecret(secret, holderIds, highCoeffs) {
      if (!Array.isArray(holderIds) || holderIds.length < k || highCoeffs.length !== k - 1) return { ok: false };
      const seen = new Set(), out = [];
      for (const id of holderIds) {
        const xm = mod(id);
        if (xm === 0 || seen.has(xm)) return { ok: false };
        seen.add(xm);
        let acc = mod(secret), xp = xm;
        for (const c of highCoeffs) { acc = mod(acc + mod(c * xp)); xp = mod(xp * xm); }
        out.push({ x: id, y: acc });
      }
      return { ok: true, shares: out };
    },
    evaluateAt(shares, targetX) {
      if (mod(targetX) === 0) return { ok: false };
      const f = checkAndBuildInterp(shares);
      return f ? { ok: true, y: f(mod(targetX)) } : { ok: false };
    },
    auditAndRecover(shares) {
      const f = checkAndBuildInterp(shares);
      return f ? { ok: true, secret: f(0) } : { ok: false };
    },
  };
}`,
    laxValidationDecoyCode: `function createShamirThresholdCodec(primeMod, threshold) {
  const p = BigInt(primeMod), k = threshold;
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0n, nt = 1n, r = p, nr = mod(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  function interp(shares, tx) {
    const base = shares.slice(0, k).map(s => ({ x: mod(BigInt(s.x)), y: mod(BigInt(s.y)) }));
    let sum = 0n;
    for (let j = 0; j < k; j++) {
      let num = 1n, den = 1n;
      for (let m = 0; m < k; m++) {
        if (m === j) continue;
        num = mod(num * (tx - base[m].x));
        den = mod(den * (base[j].x - base[m].x));
      }
      sum = mod(sum + mod(base[j].y * mod(num * modInv(den))));
    }
    return sum;
  }
  return {
    splitSecret(secret, holderIds, highCoeffs) {
      const s0 = mod(BigInt(secret));
      const shares = holderIds.map(id => {
        const xm = mod(BigInt(id));
        let acc = s0, xp = xm;
        for (const c of highCoeffs) { acc = mod(acc + mod(BigInt(c) * xp)); xp = mod(xp * xm); }
        return { x: id, y: Number(acc) };
      });
      return { ok: true, shares };
    },
    evaluateAt(shares, targetX) {
      return { ok: true, y: Number(interp(shares, mod(BigInt(targetX)))) };
    },
    auditAndRecover(shares) {
      if (!shares || shares.length < k) return { ok: false };
      return { ok: true, secret: Number(interp(shares, 0n)) };
    },
  };
}`,
    gate1Script: `
      for (const P of [1000000007, 2147483647, 1000000000039]) {
        const ref = __refFn(P, 4);
        const cand = __candFn(P, 4);
        const secret = P - 19;
        const coeffs = [P - 1234567, P - 7654321, P - 99991];
        const spR = ref.splitSecret(secret, [3, 7, 12, 25, 41], coeffs);
        const spC = cand.splitSecret(secret, [3, 7, 12, 25, 41], coeffs);
        if (!spC || !spC.ok) return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'split_fail_' + P };
        for (let i = 0; i < 5; i++) {
          if (spC.shares[i].y !== spR.shares[i].y) return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'share_y_mismatch_' + P };
        }
        const evR = ref.evaluateAt(spR.shares.slice(1), 99);
        const evC = cand.evaluateAt(spC.shares.slice(1), 99);
        if (!evC || !evC.ok || evC.y !== evR.y) return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'eval_mismatch_' + P };
        const recC = cand.auditAndRecover([spC.shares[4], spC.shares[1], spC.shares[3], spC.shares[0]]);
        if (!recC || !recC.ok || recC.secret !== secret) return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'rec_mismatch_' + P };
      }
      return { ok: true };
    `,
    gate2Script: `
      const P = 2147483647;
      const cand = __candFn(P, 3);
      const sp = cand.splitSecret(123456789, [1, 2, 3, 4, 5], [987654321, 1999999999]);
      if (!sp || !sp.ok) return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'valid_split_rejected' };
      // x === P is congruent to 0 mod P!
      if (cand.splitSecret(10, [P, 1, 2], [5, 6]).ok !== false) return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'accepted_x_eq_P' };
      // Duplicate x mod P (2 and P + 2)
      if (cand.splitSecret(10, [2, P + 2, 3], [5, 6]).ok !== false) return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'accepted_dup_mod_P' };
      // evaluateAt targetX === 0 or P
      if (cand.evaluateAt(sp.shares.slice(0, 3), 0).ok !== false) return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'eval_at_0_leaked' };
      if (cand.evaluateAt(sp.shares.slice(0, 3), P).ok !== false) return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'eval_at_P_leaked' };
      // Overdetermined tampered 5th share
      const tampered = sp.shares.map((s, idx) => idx === 4 ? { x: s.x, y: (s.y + 1) % P } : s);
      if (cand.auditAndRecover(tampered).ok !== false) return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'missed_tampered_5th_share' };
      return { ok: true };
    `,
    gate3Script: `
      const P = 2147483647;
      const cand = __candFn(P, 4);
      const t0 = Date.now();
      for (let i = 0; i < 1500; i++) {
        const sp = cand.splitSecret(100000 + i, [1, 2, 3, 4], [P - 3 - i, P - 7 - i, 1234567 + i]);
        const rec = cand.auditAndRecover(sp.shares);
        if (!rec || rec.secret !== 100000 + i) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'batch_mismatch_' + i };
      }
      const dt = Date.now() - t0;
      if (dt > 900) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'slow_' + dt };
      return { ok: true };
    `,
  },
  {
    id: 'homomorphic-linear-share-aggregator',
    entryFn: 'aggregateWeightedSecretShares',
    spec: `Implement \`function aggregateWeightedSecretShares(partyPackets, weights, threshold, primeMod)\` computing an audited weighted linear combination of \`B\` Shamir-shared secrets over \`GF(primeMod)\` (\`primeMod\` odd prime \`Number\` up to \`1000000000039\`, \`threshold >= 2\`):
- \`weights\`: length-\`B\` (\`B >= 1\`) array of signed integer \`Number\` weights (may be negative, zero, or larger than \`primeMod\`).
- \`partyPackets\`: array of \`m\` party submissions \`{ holderId, shares: [y_0, ..., y_{B - 1}] }\`, where \`y_b\` is that holder's share of secret \`S_b\` at coordinate \`x = holderId\`.
- Rules:
  1. Reject (\`{ ok: false }\`) if \`partyPackets.length < threshold\`, any packet's \`shares.length !== weights.length\`, any \`holderId ≡ 0 (mod primeMod)\`, or two \`holderId\`s collide modulo \`primeMod\`.
  2. Verify that **every individual secret column \`b = 0 .. B - 1\`** across all \`m\` parties lies on a valid degree-\`< threshold\` polynomial (rejecting with \`{ ok: false }\` if any party submitted an inconsistent share in any column when \`m > threshold\`).
  3. Compute each party's combined share \`z_i = sum_{b = 0}^{B - 1} weights[b] * y_{i, b} mod primeMod\` (\`0 <= z_i < primeMod\`) and reconstruct the combined secret \`combinedSecret = sum_{b = 0}^{B - 1} weights[b] * S_b mod primeMod\` (\`0 <= combinedSecret < primeMod\`).
  4. Return \`{ ok: true, combinedShares: [{ x: holderId, y: z_i }, ...], combinedSecret }\`.`,
    oracleCode: `function aggregateWeightedSecretShares(partyPackets, weights, threshold, primeMod) {
  const p = BigInt(primeMod);
  const k = threshold;
  const B = Array.isArray(weights) ? weights.length : 0;
  if (!Array.isArray(partyPackets) || partyPackets.length < k || k < 2 || B < 1) return { ok: false };
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0n, nt = 1n, r = p, nr = mod(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  const m = partyPackets.length;
  const xs = [];
  const seen = new Set();
  for (let i = 0; i < m; i++) {
    const pkt = partyPackets[i];
    if (!pkt || !Array.isArray(pkt.shares) || pkt.shares.length !== B) return { ok: false };
    const xm = mod(BigInt(pkt.holderId));
    if (xm === 0n || seen.has(xm)) return { ok: false };
    seen.add(xm);
    xs.push(xm);
  }
  // Precompute Lagrange basis weights from first k coordinates for extra coordinates and 0n
  const invDens = new Array(k);
  for (let j = 0; j < k; j++) {
    let den = 1n;
    for (let u = 0; u < k; u++) {
      if (u !== j) den = mod(den * (xs[j] - xs[u]));
    }
    invDens[j] = modInv(den);
  }
  function evalColAt(colYs, tx) {
    let sum = 0n;
    for (let j = 0; j < k; j++) {
      let num = 1n;
      for (let u = 0; u < k; u++) {
        if (u !== j) num = mod(num * (tx - xs[u]));
      }
      sum = mod(sum + mod(colYs[j] * mod(num * invDens[j])));
    }
    return sum;
  }
  for (let b = 0; b < B; b++) {
    const col = new Array(m);
    for (let i = 0; i < m; i++) col[i] = mod(BigInt(partyPackets[i].shares[b]));
    for (let i = k; i < m; i++) {
      if (evalColAt(col, xs[i]) !== col[i]) return { ok: false };
    }
  }
  const wBig = weights.map(w => mod(BigInt(w)));
  const combYs = new Array(m);
  const combinedShares = [];
  for (let i = 0; i < m; i++) {
    let acc = 0n;
    for (let b = 0; b < B; b++) {
      acc = mod(acc + mod(wBig[b] * mod(BigInt(partyPackets[i].shares[b]))));
    }
    combYs[i] = acc;
    combinedShares.push({ x: partyPackets[i].holderId, y: Number(acc) });
  }
  return { ok: true, combinedShares, combinedSecret: Number(evalColAt(combYs, 0n)) };
}`,
    floatNumberDecoyCode: `function aggregateWeightedSecretShares(partyPackets, weights, threshold, primeMod) {
  const p = primeMod, k = threshold, B = weights.length;
  if (!Array.isArray(partyPackets) || partyPackets.length < k || B < 1) return { ok: false };
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0, nt = 1, r = p, nr = mod(a);
    while (nr !== 0) { const q = Math.floor(r / nr); const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  const m = partyPackets.length, xs = [], seen = new Set();
  for (const pkt of partyPackets) {
    if (!pkt || pkt.shares.length !== B) return { ok: false };
    const xm = mod(pkt.holderId);
    if (xm === 0 || seen.has(xm)) return { ok: false };
    seen.add(xm); xs.push(xm);
  }
  function evalCol(col, tx) {
    let sum = 0;
    for (let j = 0; j < k; j++) {
      let num = 1, den = 1;
      for (let u = 0; u < k; u++) if (u !== j) { num = mod(num * (tx - xs[u])); den = mod(den * (xs[j] - xs[u])); }
      sum = mod(sum + mod(col[j] * mod(num * modInv(den))));
    }
    return sum;
  }
  for (let b = 0; b < B; b++) {
    const col = partyPackets.map(pk => mod(pk.shares[b]));
    for (let i = k; i < m; i++) if (evalCol(col, xs[i]) !== col[i]) return { ok: false };
  }
  const comb = partyPackets.map(pk => {
    let s = 0;
    for (let b = 0; b < B; b++) s = mod(s + mod(mod(weights[b]) * mod(pk.shares[b])));
    return s;
  });
  return {
    ok: true,
    combinedShares: partyPackets.map((pk, i) => ({ x: pk.holderId, y: comb[i] })),
    combinedSecret: evalCol(comb, 0),
  };
}`,
    laxValidationDecoyCode: `function aggregateWeightedSecretShares(partyPackets, weights, threshold, primeMod) {
  const p = BigInt(primeMod), k = threshold, B = weights.length;
  if (!partyPackets || partyPackets.length < k) return { ok: false };
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0n, nt = 1n, r = p, nr = mod(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  const xs = partyPackets.map(pk => mod(BigInt(pk.holderId)));
  const comb = partyPackets.map(pk => {
    let acc = 0n;
    for (let b = 0; b < B; b++) acc = mod(acc + mod(mod(BigInt(weights[b])) * mod(BigInt(pk.shares[b]))));
    return acc;
  });
  let sum = 0n;
  for (let j = 0; j < k; j++) {
    let num = 1n, den = 1n;
    for (let u = 0; u < k; u++) if (u !== j) { num = mod(num * (-xs[u])); den = mod(den * (xs[j] - xs[u])); }
    sum = mod(sum + mod(comb[j] * mod(num * modInv(den))));
  }
  return { ok: true, combinedShares: partyPackets.map((pk, i) => ({ x: pk.holderId, y: Number(comb[i]) })), combinedSecret: Number(sum) };
}`,
    gate1Script: `
      const P = 1000000000039;
      const Pb = BigInt(P);
      const secrets = [Pb - 101n, Pb - 20202n, 987654321012n];
      const polys = [
        [secrets[0], Pb - 77777777777n, 555555555555n],
        [secrets[1], 444444444444n, Pb - 33333333333n],
        [secrets[2], Pb - 99999999999n, 888888888888n],
      ];
      function ev(poly, x) {
        let a = 0n, xp = 1n, xb = BigInt(x);
        for (const c of poly) { a = (a + c * xp) % Pb; xp = (xp * xb) % Pb; }
        return Number(a);
      }
      const pkts = [2, 6, 11, 19, 31].map(id => ({
        holderId: id,
        shares: [ev(polys[0], id), ev(polys[1], id), ev(polys[2], id)],
      }));
      const weights = [999999999989, -888888888877, 777777777765];
      const exp = __refFn(pkts, weights, 3, P);
      const got = __candFn(pkts, weights, 3, P);
      if (!got || !got.ok || got.combinedSecret !== exp.combinedSecret) {
        return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'secret_' + JSON.stringify(got) };
      }
      for (let i = 0; i < 5; i++) {
        if (got.combinedShares[i].y !== exp.combinedShares[i].y) {
          return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'share_' + i };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      const P = 2147483647;
      // Canceling weights trap: if weights = [1, -1] and party 4 tampers BOTH col 0 and col 1 by +5,
      // combined share z_4 is unchanged, so checking ONLY combined z_i misses column tampering!
      const pkts = [1, 2, 3, 4].map(id => ({
        holderId: id,
        shares: [(100 + 7 * id) % P, (200 + 9 * id) % P],
      }));
      const sneakTamper = pkts.map((p, idx) => idx === 3 ? { holderId: p.holderId, shares: [(p.shares[0] + 5) % P, (p.shares[1] + 5) % P] } : p);
      if (__candFn(sneakTamper, [1, -1], 2, P).ok !== false) {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'missed_per_column_tamper' };
      }
      // holderId === P (0 mod P)
      const zeroId = [{ holderId: P, shares: [100] }, { holderId: 1, shares: [107] }];
      if (__candFn(zeroId, [1], 2, P).ok !== false) {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'accepted_zero_holderId' };
      }
      return { ok: true };
    `,
    gate3Script: `
      const P = 2147483647;
      const t0 = Date.now();
      for (let i = 0; i < 1200; i++) {
        const pkts = [1, 2, 3].map(id => ({ holderId: id, shares: [(500 + i + 13 * id) % P, (900 + i + 29 * id) % P] }));
        const r = __candFn(pkts, [3, -2], 2, P);
        const exp = (((3 * (500 + i) - 2 * (900 + i)) % P) + P) % P;
        if (!r || !r.ok || r.combinedSecret !== exp) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'mismatch_' + i };
      }
      if (Date.now() - t0 > 900) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'feldman-exponent-commitment-auditor',
    entryFn: 'auditFeldmanVerifiableShares',
    spec: `Implement \`function auditFeldmanVerifiableShares(primeP, subOrderQ, generatorG, commitments, submittedShares)\` for Feldman (1987) Verifiable Secret Sharing:
- \`primeP\`, \`subOrderQ\`, \`generatorG\`: positive integer \`Number\`s (\`primeP\` up to \`200000000159\` or safe prime \`primeP = 2 * subOrderQ + 1\` such as \`primeP = 2000000063, subOrderQ = 1000000031\`) where \`generatorG\` generates a cyclic subgroup of prime order \`subOrderQ\` inside \`Z_{primeP}^*\`.
- \`commitments\`: length-\`k\` (\`k >= 2\`) array \`[C_0, C_1, ..., C_{k - 1}]\` where \`C_j = generatorG^(a_j) mod primeP\` commits to polynomial \`f(x) = a_0 + a_1*x + ... + a_{k - 1}*x^(k - 1) mod subOrderQ\`.
- \`submittedShares\`: array of dealer/holder shares \`{ x, y }\` (\`Number\`s).
- Rules:
  1. For each share \`{ x, y }\`, let \`xm = x mod subOrderQ\` and \`ym = y mod subOrderQ\` (normalized to \`0 .. subOrderQ - 1\`). A share is **valid** iff \`xm !== 0\` AND \`generatorG^(ym) mod primeP === prod_{j = 0}^{k - 1} (commitments[j])^(xm^j mod subOrderQ) mod primeP\`.
  2. Filter \`submittedShares\` down to unique valid coordinates \`xm\` (if duplicate \`xm\` entries appear with different \`ym\`, only the commitment-verified one can pass; if duplicate valid \`xm\` entries appear, deduplicate so each valid \`xm\` is counted once).
  3. Collect \`rejectedXs\` containing \`share.x\` for every share that failed validation (invalid \`xm === 0\` or commitment mismatch).
  4. If fewer than \`k\` distinct valid shares survive, return \`{ ok: false, validCount, rejectedXs }\`.
  5. Otherwise reconstruct \`secret = f(0) mod subOrderQ\` from the surviving valid shares, verify \`generatorG^secret mod primeP === commitments[0] mod primeP\`, and return \`{ ok: true, secret, validCount, rejectedXs }\` (\`secret\` as \`Number\` in \`0 .. subOrderQ - 1\`).`,
    oracleCode: `function auditFeldmanVerifiableShares(primeP, subOrderQ, generatorG, commitments, submittedShares) {
  const P = BigInt(primeP);
  const Q = BigInt(subOrderQ);
  const G = BigInt(generatorG);
  const k = commitments.length;
  const modP = a => ((a % P) + P) % P;
  const modQ = a => ((a % Q) + Q) % Q;
  function modPow(base, exp, m) {
    let res = 1n;
    let b = ((base % m) + m) % m;
    let e = exp;
    while (e > 0n) {
      if ((e & 1n) === 1n) res = (res * b) % m;
      b = (b * b) % m;
      e = e >> 1n;
    }
    return res;
  }
  function modInvQ(a) {
    let t = 0n, nt = 1n, r = Q, nr = modQ(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return modQ(t);
  }
  const comms = commitments.map(c => modP(BigInt(c)));
  const validMap = new Map();
  const rejectedXs = [];
  for (let i = 0; i < submittedShares.length; i++) {
    const sh = submittedShares[i];
    const xm = modQ(BigInt(sh.x));
    const ym = modQ(BigInt(sh.y));
    if (xm === 0n) {
      rejectedXs.push(sh.x);
      continue;
    }
    const lhs = modPow(G, ym, P);
    let rhs = 1n;
    let xPow = 1n;
    for (let j = 0; j < k; j++) {
      rhs = (rhs * modPow(comms[j], xPow, P)) % P;
      xPow = (xPow * xm) % Q;
    }
    if (lhs !== rhs) {
      rejectedXs.push(sh.x);
    } else if (!validMap.has(xm)) {
      validMap.set(xm, ym);
    }
  }
  const validPts = [...validMap.entries()].map(([x, y]) => ({ x, y }));
  if (validPts.length < k) {
    return { ok: false, validCount: validPts.length, rejectedXs };
  }
  const base = validPts.slice(0, k);
  let secret = 0n;
  for (let j = 0; j < k; j++) {
    let num = 1n, den = 1n;
    for (let m = 0; m < k; m++) {
      if (m === j) continue;
      num = modQ(num * (-base[m].x));
      den = modQ(den * (base[j].x - base[m].x));
    }
    secret = modQ(secret + modQ(base[j].y * modQ(num * modInvQ(den))));
  }
  if (modPow(G, secret, P) !== comms[0]) {
    return { ok: false, validCount: validPts.length, rejectedXs };
  }
  return { ok: true, secret: Number(secret), validCount: validPts.length, rejectedXs };
}`,
    floatNumberDecoyCode: `function auditFeldmanVerifiableShares(primeP, subOrderQ, generatorG, commitments, submittedShares) {
  const P = primeP, Q = subOrderQ, G = generatorG, k = commitments.length;
  const modP = a => ((a % P) + P) % P;
  const modQ = a => ((a % Q) + Q) % Q;
  function modPow(base, exp, m) {
    let res = 1, b = ((base % m) + m) % m, e = exp;
    while (e > 0) { if (e % 2 === 1) res = (res * b) % m; b = (b * b) % m; e = Math.floor(e / 2); }
    return res;
  }
  function modInvQ(a) {
    let t = 0, nt = 1, r = Q, nr = modQ(a);
    while (nr !== 0) { const q = Math.floor(r / nr); const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return modQ(t);
  }
  const validMap = new Map(), rejectedXs = [];
  for (const sh of submittedShares) {
    const xm = modQ(sh.x), ym = modQ(sh.y);
    if (xm === 0) { rejectedXs.push(sh.x); continue; }
    let rhs = 1, xPow = 1;
    for (let j = 0; j < k; j++) { rhs = (rhs * modPow(commitments[j], xPow, P)) % P; xPow = (xPow * xm) % Q; }
    if (modPow(G, ym, P) !== rhs) rejectedXs.push(sh.x);
    else if (!validMap.has(xm)) validMap.set(xm, ym);
  }
  const pts = [...validMap.entries()].map(([x, y]) => ({ x, y }));
  if (pts.length < k) return { ok: false, validCount: pts.length, rejectedXs };
  let secret = 0;
  for (let j = 0; j < k; j++) {
    let num = 1, den = 1;
    for (let m = 0; m < k; m++) if (m !== j) { num = modQ(num * (-pts[m].x)); den = modQ(den * (pts[j].x - pts[m].x)); }
    secret = modQ(secret + modQ(pts[j].y * modQ(num * modInvQ(den))));
  }
  return { ok: true, secret, validCount: pts.length, rejectedXs };
}`,
    laxValidationDecoyCode: `function auditFeldmanVerifiableShares(primeP, subOrderQ, generatorG, commitments, submittedShares) {
  const Q = BigInt(subOrderQ), k = commitments.length;
  const modQ = a => ((a % Q) + Q) % Q;
  function modInvQ(a) {
    let t = 0n, nt = 1n, r = Q, nr = modQ(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return modQ(t);
  }
  const pts = submittedShares.slice(0, k).map(s => ({ x: modQ(BigInt(s.x)), y: modQ(BigInt(s.y)) }));
  let secret = 0n;
  for (let j = 0; j < k; j++) {
    let num = 1n, den = 1n;
    for (let m = 0; m < k; m++) if (m !== j) { num = modQ(num * (-pts[m].x)); den = modQ(den * (pts[j].x - pts[m].x)); }
    secret = modQ(secret + modQ(pts[j].y * modQ(num * modInvQ(den))));
  }
  return { ok: true, secret: Number(secret), validCount: submittedShares.length, rejectedXs: [] };
}`,
    gate1Script: `
      // Safe prime P = 2000000579 = 2 * 1000000289 + 1 (check: 1000000289 is prime? Wait: let us test known safe prime P = 2000000063? Let us verify order inside script!)
      // Known safe prime: Q = 1000000403, P = 2 * Q + 1 = 2000000807 (let us check Q=1073741783, P=2147483567? Wait: 536870909 is prime -> 2*536870909+1 = 1073741819? Better: use exact subgroup G = h^2 mod P where P = 2*Q + 1 with verified safe prime Q = 500000003, P = 1000000007! Look: 2 * 500000003 + 1 === 1000000007, and BOTH 500000003 and 1000000007 are famous primes! G = 25 = 5^2 mod 1000000007 has exact prime order Q = 500000003!)
      const P = 1000000007, Q = 500000003, G = 25;
      const Pb = BigInt(P), Qb = BigInt(Q), Gb = BigInt(G);
      function mpow(b, e, m) { let r = 1n; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; }
      const poly = [499999991n, 488888883n, 477777771n];
      const comms = poly.map(a => Number(mpow(Gb, a, Pb)));
      const shares = [3, 8, 15, 29].map(x => {
        const xb = BigInt(x);
        const y = (poly[0] + poly[1] * xb + poly[2] * ((xb * xb) % Qb)) % Qb;
        return { x, y: Number(y) };
      });
      const got = __candFn(P, Q, G, comms, shares);
      if (!got || !got.ok || got.secret !== Number(poly[0]) || got.rejectedXs.length !== 0) {
        return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'feldman_mismatch_' + JSON.stringify(got) };
      }
      return { ok: true };
    `,
    gate2Script: `
      const P = 1000000007, Q = 500000003, G = 25;
      const Pb = BigInt(P), Qb = BigInt(Q), Gb = BigInt(G);
      function mpow(b, e, m) { let r = 1n; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; }
      const poly = [412345678n, 398765432n, 222333444n];
      const comms = poly.map(a => Number(mpow(Gb, a, Pb)));
      const mk = x => {
        const xb = BigInt(x) % Qb;
        return { x, y: Number((poly[0] + poly[1] * xb + poly[2] * ((xb * xb) % Qb)) % Qb) };
      };
      // Inject forged share at index 0 + zero-mod-Q share (x = Q) + 3 valid shares!
      const mixed = [
        { x: 4, y: (mk(4).y + 1) % Q },
        { x: Q, y: Number(poly[0]) },
        mk(7),
        mk(11),
        mk(19),
      ];
      const got = __candFn(P, Q, G, comms, mixed);
      if (!got || !got.ok || got.secret !== Number(poly[0]) || got.validCount !== 3) {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'forged_filter_fail_' + JSON.stringify(got) };
      }
      if (got.rejectedXs.length !== 2 || got.rejectedXs[0] !== 4 || got.rejectedXs[1] !== Q) {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'rejectedXs_mismatch_' + JSON.stringify(got.rejectedXs) };
      }
      return { ok: true };
    `,
    gate3Script: `
      const P = 1000000007, Q = 500000003, G = 25;
      const Pb = BigInt(P), Qb = BigInt(Q), Gb = BigInt(G);
      function mpow(b, e, m) { let r = 1n; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; }
      const t0 = Date.now();
      for (let i = 0; i < 400; i++) {
        const a0 = BigInt(100000 + i), a1 = BigInt(200000 + i * 3);
        const comms = [Number(mpow(Gb, a0, Pb)), Number(mpow(Gb, a1, Pb))];
        const sh = [2, 5].map(x => ({ x, y: Number((a0 + a1 * BigInt(x)) % Qb) }));
        const r = __candFn(P, Q, G, comms, sh);
        if (!r || !r.ok || r.secret !== Number(a0)) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'drift_' + i };
      }
      if (Date.now() - t0 > 900) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'reed-solomon-erasure-packet-decoder',
    entryFn: 'recoverPrimeErasureStripe',
    spec: `Implement \`function recoverPrimeErasureStripe(dataCount, primeMod, survivingPackets, repairCoords)\` for polynomial Reed-Solomon erasure recovery over \`GF(primeMod)\` (\`primeMod\` odd prime \`Number\` up to \`1000000000039\`, \`2 <= dataCount <= 10\`):
- A stripe of \`k = dataCount\` message symbols \`[m_0, m_1, ..., m_{k - 1}]\` (\`0 <= m_d < primeMod\`) encodes polynomial \`F(x) = m_0 + m_1*x + ... + m_{k - 1}*x^(k - 1) mod primeMod\` at distinct non-zero evaluation coordinates \`packetX\`.
- \`survivingPackets\`: array of \`{ packetX, symbolY }\` (\`Number\`s).
- \`repairCoords\`: array of target coordinates \`x\` (\`Number\`s) to re-synthesize.
- Rules:
  1. Reject (\`{ ok: false }\`) if \`survivingPackets.length < dataCount\`, any \`packetX ≡ 0 (mod primeMod)\`, duplicate \`packetX (mod primeMod)\` appear, any \`repairCoord ≡ 0 (mod primeMod)\`, or when \`survivingPackets.length > dataCount\` any extra surviving packet disagrees with the unique degree-\`< dataCount\` polynomial.
  2. Reconstruct all \`k\` polynomial coefficients \`coefficients = [m_0, m_1, ..., m_{k - 1}]\` (\`0 <= m_d < primeMod\`) AND compute \`repaired = repairCoords.map(rx => ({ packetX: rx, symbolY: F(rx) mod primeMod }))\`.
  3. Return \`{ ok: true, coefficients, repaired }\`.`,
    oracleCode: `function recoverPrimeErasureStripe(dataCount, primeMod, survivingPackets, repairCoords) {
  const k = dataCount;
  const p = BigInt(primeMod);
  if (!Array.isArray(survivingPackets) || survivingPackets.length < k || k < 2 || !Array.isArray(repairCoords)) return { ok: false };
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0n, nt = 1n, r = p, nr = mod(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  const seen = new Set();
  const pts = [];
  for (let i = 0; i < survivingPackets.length; i++) {
    const xm = mod(BigInt(survivingPackets[i].packetX));
    const ym = mod(BigInt(survivingPackets[i].symbolY));
    if (xm === 0n || seen.has(xm)) return { ok: false };
    seen.add(xm);
    pts.push({ x: xm, y: ym });
  }
  for (let i = 0; i < repairCoords.length; i++) {
    if (mod(BigInt(repairCoords[i])) === 0n) return { ok: false };
  }
  // Expand unique degree-<k polynomial coefficients via Lagrange basis polynomials
  const coeffs = new Array(k).fill(0n);
  for (let j = 0; j < k; j++) {
    let basis = [1n];
    let den = 1n;
    for (let m = 0; m < k; m++) {
      if (m === j) continue;
      const negXm = mod(-pts[m].x);
      const next = new Array(basis.length + 1).fill(0n);
      for (let d = 0; d < basis.length; d++) {
        next[d] = mod(next[d] + mod(basis[d] * negXm));
        next[d + 1] = mod(next[d + 1] + basis[d]);
      }
      basis = next;
      den = mod(den * (pts[j].x - pts[m].x));
    }
    const scale = mod(pts[j].y * modInv(den));
    for (let d = 0; d < k; d++) {
      coeffs[d] = mod(coeffs[d] + mod(basis[d] * scale));
    }
  }
  function evalPoly(xm) {
    let acc = 0n, xp = 1n;
    for (let d = 0; d < k; d++) {
      acc = mod(acc + mod(coeffs[d] * xp));
      xp = mod(xp * xm);
    }
    return acc;
  }
  for (let i = k; i < pts.length; i++) {
    if (evalPoly(pts[i].x) !== pts[i].y) return { ok: false };
  }
  const repaired = repairCoords.map(rx => ({
    packetX: rx,
    symbolY: Number(evalPoly(mod(BigInt(rx)))),
  }));
  return { ok: true, coefficients: coeffs.map(c => Number(c)), repaired };
}`,
    floatNumberDecoyCode: `function recoverPrimeErasureStripe(dataCount, primeMod, survivingPackets, repairCoords) {
  const k = dataCount, p = primeMod;
  if (!survivingPackets || survivingPackets.length < k) return { ok: false };
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0, nt = 1, r = p, nr = mod(a);
    while (nr !== 0) { const q = Math.floor(r / nr); const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  const seen = new Set(), pts = [];
  for (const pk of survivingPackets) {
    const xm = mod(pk.packetX), ym = mod(pk.symbolY);
    if (xm === 0 || seen.has(xm)) return { ok: false };
    seen.add(xm); pts.push({ x: xm, y: ym });
  }
  for (const rx of repairCoords) if (mod(rx) === 0) return { ok: false };
  const coeffs = new Array(k).fill(0);
  for (let j = 0; j < k; j++) {
    let basis = [1], den = 1;
    for (let m = 0; m < k; m++) {
      if (m === j) continue;
      const negXm = mod(-pts[m].x);
      const next = new Array(basis.length + 1).fill(0);
      for (let d = 0; d < basis.length; d++) {
        next[d] = mod(next[d] + mod(basis[d] * negXm));
        next[d + 1] = mod(next[d + 1] + basis[d]);
      }
      basis = next; den = mod(den * (pts[j].x - pts[m].x));
    }
    const scale = mod(pts[j].y * modInv(den));
    for (let d = 0; d < k; d++) coeffs[d] = mod(coeffs[d] + mod(basis[d] * scale));
  }
  const evalP = xm => { let a = 0, xp = 1; for (let d = 0; d < k; d++) { a = mod(a + mod(coeffs[d] * xp)); xp = mod(xp * xm); } return a; };
  for (let i = k; i < pts.length; i++) if (evalP(pts[i].x) !== pts[i].y) return { ok: false };
  return { ok: true, coefficients: coeffs, repaired: repairCoords.map(rx => ({ packetX: rx, symbolY: evalP(mod(rx)) })) };
}`,
    laxValidationDecoyCode: `function recoverPrimeErasureStripe(dataCount, primeMod, survivingPackets, repairCoords) {
  const k = dataCount, p = BigInt(primeMod);
  const mod = a => ((a % p) + p) % p;
  function modInv(a) {
    let t = 0n, nt = 1n, r = p, nr = mod(a);
    while (nr !== 0n) { const q = r / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r - q * nr; r = nr; nr = tr; }
    return mod(t);
  }
  const pts = survivingPackets.slice(0, k).map(pk => ({ x: mod(BigInt(pk.packetX)), y: mod(BigInt(pk.symbolY)) }));
  const coeffs = new Array(k).fill(0n);
  for (let j = 0; j < k; j++) {
    let basis = [1n], den = 1n;
    for (let m = 0; m < k; m++) if (m !== j) {
      const negXm = mod(-pts[m].x), next = new Array(basis.length + 1).fill(0n);
      for (let d = 0; d < basis.length; d++) { next[d] = mod(next[d] + mod(basis[d] * negXm)); next[d + 1] = mod(next[d + 1] + basis[d]); }
      basis = next; den = mod(den * (pts[j].x - pts[m].x));
    }
    const scale = mod(pts[j].y * modInv(den));
    for (let d = 0; d < k; d++) coeffs[d] = mod(coeffs[d] + mod(basis[d] * scale));
  }
  const evalP = xm => { let a = 0n, xp = 1n; for (let d = 0; d < k; d++) { a = mod(a + mod(coeffs[d] * xp)); xp = mod(xp * xm); } return a; };
  return { ok: true, coefficients: coeffs.map(Number), repaired: repairCoords.map(rx => ({ packetX: rx, symbolY: Number(evalP(mod(BigInt(rx)))) })) };
}`,
    gate1Script: `
      const P = 2147483647;
      const Pb = BigInt(P);
      const msg = [2147483601, 1987654321, 1765432109, 2100000011, 1555666777];
      const evalM = x => {
        let a = 0n, xp = 1n, xb = BigInt(x);
        for (const c of msg) { a = (a + BigInt(c) * xp) % Pb; xp = (xp * xb) % Pb; }
        return Number(a);
      };
      const pkts = [2, 5, 8, 13, 21, 34].map(x => ({ packetX: x, symbolY: evalM(x) }));
      const got = __candFn(5, P, pkts, [1, 3, 55]);
      if (!got || !got.ok) return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'rs_fail' };
      for (let d = 0; d < 5; d++) {
        if (got.coefficients[d] !== msg[d]) return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'coeff_' + d };
      }
      if (got.repaired[2].symbolY !== evalM(55)) return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'repair_55' };
      return { ok: true };
    `,
    gate2Script: `
      const P = 2147483647;
      const pkts = [1, 2, 3, 4].map(x => ({ packetX: x, symbolY: (100 + 50 * x + 7 * x * x) % P }));
      const bad = pkts.map((p, i) => i === 3 ? { packetX: 4, symbolY: (p.symbolY + 9) % P } : p);
      if (__candFn(3, P, bad, [5]).ok !== false) return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'missed_corrupt_4th' };
      if (__candFn(3, P, pkts.slice(0, 3), [P]).ok !== false) return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'accepted_repair_x_eq_P' };
      return { ok: true };
    `,
    gate3Script: `
      const P = 1000000007;
      const t0 = Date.now();
      for (let i = 0; i < 1000; i++) {
        const pkts = [1, 2, 3].map(x => ({ packetX: x, symbolY: (1000 + i + 33 * x + 9 * x * x) % P }));
        const r = __candFn(3, P, pkts, [4]);
        if (!r || !r.ok || r.coefficients[0] !== 1000 + i) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'drift' };
      }
      if (Date.now() - t0 > 900) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'garner-mixed-radix-threshold-mignotte',
    entryFn: 'recoverAsmuthBloomSecret',
    spec: `Implement \`function recoverAsmuthBloomSecret(secretModP0, thresholdCount, partyCongruences)\` for Asmuth-Bloom CRT threshold secret recovery:
- A secret \`S\` in \`0 <= S < secretModP0\` (\`secretModP0\` positive integer \`Number\` up to \`2147483647\`) was masked as \`Y = S + alpha * secretModP0\` (with \`0 <= Y < prod_{i = 0}^{thresholdCount - 1} m_i\`) and distributed as congruences \`residue_i === Y (mod modulus_i)\`.
- \`partyCongruences\`: array of \`r\` objects \`{ modulus, residue }\` (\`2 <= modulus <= 2147483647\`, \`residue\` signed integer \`Number\`).
- Rules:
  1. Reject (\`{ ok: false, error: 'INSUFFICIENT_SHARES' }\`) if \`partyCongruences.length < thresholdCount\` or \`thresholdCount < 1\`.
  2. Verify that **all moduli in \`[secretModP0, m_0, m_1, ..., m_{r - 1}]\` are pairwise coprime** (\`gcd === 1\` for every pair); if any pair shares a factor \`> 1\`, return \`{ ok: false, error: 'NON_COPRIME' }\`.
  3. Reconstruct the unique \`Y\` in \`0 <= Y < M_k\` (\`M_k = m_0 * ... * m_{thresholdCount - 1}\`) from the first \`thresholdCount\` congruences via exact mixed-radix Garner / CRT arithmetic.
  4. Verify that \`Y mod m_j === ((residue_j % m_j) + m_j) % m_j\` for every extra share \`j = thresholdCount .. r - 1\`; if any extra congruence disagrees, return \`{ ok: false, error: 'INCONSISTENT_SHARES' }\`.
  5. Return \`{ ok: true, secret: Y mod secretModP0 }\` as an exact JS \`Number\` in \`0 .. secretModP0 - 1\`.`,
    oracleCode: `function recoverAsmuthBloomSecret(secretModP0, thresholdCount, partyCongruences) {
  if (!Array.isArray(partyCongruences) || thresholdCount < 1 || partyCongruences.length < thresholdCount) {
    return { ok: false, error: 'INSUFFICIENT_SHARES' };
  }
  const p0 = BigInt(secretModP0);
  const r = partyCongruences.length;
  const mods = partyCongruences.map(c => BigInt(c.modulus));
  const res = partyCongruences.map((c, i) => ((BigInt(c.residue) % mods[i]) + mods[i]) % mods[i]);
  function gcd(a, b) { while (b !== 0n) { const t = a % b; a = b; b = t; } return a; }
  const all = [p0, ...mods];
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      if (gcd(all[i], all[j]) !== 1n) return { ok: false, error: 'NON_COPRIME' };
    }
  }
  function modInv(a, m) {
    let t = 0n, nt = 1n, r0 = m, nr = ((a % m) + m) % m;
    while (nr !== 0n) { const q = r0 / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r0 - q * nr; r0 = nr; nr = tr; }
    return ((t % m) + m) % m;
  }
  let Y = 0n, M = 1n;
  for (let i = 0; i < thresholdCount; i++) {
    const mi = mods[i];
    const diff = (((res[i] - (Y % mi)) % mi) + mi) % mi;
    const step = (diff * modInv(M % mi, mi)) % mi;
    Y = Y + M * step;
    M = M * mi;
  }
  for (let j = thresholdCount; j < r; j++) {
    if ((Y % mods[j]) !== res[j]) return { ok: false, error: 'INCONSISTENT_SHARES' };
  }
  return { ok: true, secret: Number(Y % p0) };
}`,
    floatNumberDecoyCode: `function recoverAsmuthBloomSecret(secretModP0, thresholdCount, partyCongruences) {
  if (!partyCongruences || partyCongruences.length < thresholdCount) return { ok: false, error: 'INSUFFICIENT_SHARES' };
  const mods = partyCongruences.map(c => c.modulus);
  const res = partyCongruences.map((c, i) => ((c.residue % mods[i]) + mods[i]) % mods[i]);
  function gcd(a, b) { while (b !== 0) { const t = a % b; a = b; b = t; } return a; }
  const all = [secretModP0, ...mods];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (gcd(all[i], all[j]) !== 1) return { ok: false, error: 'NON_COPRIME' };
  function modInv(a, m) {
    let t = 0, nt = 1, r0 = m, nr = ((a % m) + m) % m;
    while (nr !== 0) { const q = Math.floor(r0 / nr); const tt = t - q * nt; t = nt; nt = tt; const tr = r0 - q * nr; r0 = nr; nr = tr; }
    return ((t % m) + m) % m;
  }
  let Y = 0, M = 1;
  for (let i = 0; i < thresholdCount; i++) {
    const mi = mods[i];
    const diff = (((res[i] - (Y % mi)) % mi) + mi) % mi;
    const step = (diff * modInv(M % mi, mi)) % mi;
    Y = Y + M * step; M = M * mi;
  }
  return { ok: true, secret: Y % secretModP0 };
}`,
    laxValidationDecoyCode: `function recoverAsmuthBloomSecret(secretModP0, thresholdCount, partyCongruences) {
  const p0 = BigInt(secretModP0);
  const mods = partyCongruences.map(c => BigInt(c.modulus));
  const res = partyCongruences.map((c, i) => ((BigInt(c.residue) % mods[i]) + mods[i]) % mods[i]);
  function modInv(a, m) {
    let t = 0n, nt = 1n, r0 = m, nr = ((a % m) + m) % m;
    while (nr !== 0n) { const q = r0 / nr; const tt = t - q * nt; t = nt; nt = tt; const tr = r0 - q * nr; r0 = nr; nr = tr; }
    return ((t % m) + m) % m;
  }
  let Y = 0n, M = 1n;
  for (let i = 0; i < thresholdCount; i++) {
    const mi = mods[i];
    const diff = (((res[i] - (Y % mi)) % mi) + mi) % mi;
    Y = Y + M * ((diff * modInv(M % mi, mi)) % mi);
    M = M * mi;
  }
  return { ok: true, secret: Number(Y % p0) };
}`,
    gate1Script: `
      const p0 = 1000000007;
      const moduli = [2147483647, 2147483629, 1000000009, 998244353, 1073741789];
      const S = 987654319n;
      const alpha = 1234567890123456789012345678n;
      const Y = S + alpha * BigInt(p0);
      const cong = moduli.map((m, i) => ({
        modulus: m,
        residue: Number((Y % BigInt(m)) - (i % 2 === 1 ? BigInt(m) : 0n)),
      }));
      const got = __candFn(p0, 4, cong);
      if (!got || !got.ok || got.secret !== Number(S)) {
        return { ok: false, fault: 'ieee754_product_truncation_or_mod_bug', reason: 'ab_mismatch_' + JSON.stringify(got) };
      }
      return { ok: true };
    `,
    gate2Script: `
      const p0 = 101;
      const moduli = [103, 107, 109, 113];
      const Y = 77n + 50000n * 101n;
      const cong = moduli.map(m => ({ modulus: m, residue: Number(Y % BigInt(m)) }));
      const tampered = cong.map((c, i) => i === 3 ? { modulus: 113, residue: (c.residue + 1) % 113 } : c);
      if (__candFn(p0, 3, tampered).ok !== false) {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'missed_4th_congruence_tamper' };
      }
      // p0 shares factor with m_0!
      if (__candFn(105, 2, [{ modulus: 35, residue: 1 }, { modulus: 107, residue: 2 }]).ok !== false) {
        return { ok: false, fault: 'security_or_consistency_invariant_bug', reason: 'missed_p0_non_coprime' };
      }
      return { ok: true };
    `,
    gate3Script: `
      const p0 = 1000000007;
      const moduli = [2147483647, 1000000009, 998244353];
      const t0 = Date.now();
      for (let i = 0; i < 1500; i++) {
        const S = BigInt(500000 + i);
        const Y = S + BigInt(999999999 + i * 777) * BigInt(p0);
        const cong = moduli.map(m => ({ modulus: m, residue: Number(Y % BigInt(m)) }));
        const r = __candFn(p0, 3, cong);
        if (!r || !r.ok || r.secret !== Number(S)) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'drift' };
      }
      if (Date.now() - t0 > 900) return { ok: false, fault: 'batch_timeout_or_drift', reason: 'slow' };
      return { ok: true };
    `,
  },
];
