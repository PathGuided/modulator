# Peterson-Brown $GF(2)[x]$ Polynomial Remainder & Anti-Symmetric Quasigroup Error Detection (`peterson-gf2-crc-polynomials`)

## 1. What failure did you observe, and where is the evidence?

When coding agents implement binary integrity framing, concatenable or differential CRC engines, sliding-window polynomial fingerprints, RAID dual-parity codecs, or transposition-proof identifier check digits, unguided builds repeatedly exhibit three algebraic failures:

1. **Affine Seed/Final-XOR Blindness in $GF(2)$ Concatenation & Differential Patching:** Treating non-zero-seeded CRCs (`init = 0xFFFFFFFF` or `0xB704CE`) as homogeneous linear maps ($T^{|B|}(\text{crcA}) \oplus \text{crcB}$ after stripping `xorout` without cancelling $T^{|B|}(\text{init})$, or computing single-byte differential patches with `init = 0xFFFFFFFF` instead of homogeneous `init = 0, xorout = 0`).
2. **Signed JavaScript `Int32` Overflow, Bit-Order Mismatches, & Sliding-Window Eviction Off-By-One:** Forgetting `>>> 0` unsigned coercion (turning bit-31 digests negative), writing `(1 << width) - 1` (which wraps `1 << 32` to `1` in JavaScript), or evicting the oldest byte in an $O(1)$ Rabin $GF(2)[x]$ rolling hash at degree $T^{W-1}$ instead of $T^W$.
3. **Zero-Divisor Collapse in Composite Modular Arithmetic ($\mathbb{Z}_{16}, \mathbb{Z}_{256}$):** Using integer arithmetic `% 16` or `% 256` instead of finite fields $GF(2^4)$ / $GF(2^8)$, where even weights annihilate single-character errors (`0 <-> 8` mod 16) and adjacent transpositions (`09 <-> 90`).

- **Disjoint calibration evidence:** Across `cal-am1-openpgp-crc24` and `cal-am1-verhoeff-d5`, unguided `direct` scored `3/6` (`50.0%`) and prose `advice` scored `2/6` (`33.3%`), failing non-zero-seed $GF(2)$ `combine` and adjacent `09 <-> 90` / `12 <-> 21` transpositions.
- **Prospective 90-cell benchmark evidence (`trials/gf2-cyclic-and-quasigroup-error-detection/`):** Unguided `direct` scored `2/10` on `tencent/hy4.1-flash`, `6/10` on `deepseek/deepseek-v4.1-flash-1214` (failing `ieee8023-crc32-stream-combine`, `rabin-gf2-rolling-window-fingerprint`, `koopman-can-hd4-short-frame`, and cutting off on `damm-gf16-hex-check-codec`), and `8/10` on `mistralai/mistral-5-nano` (failing `rabin-gf2-rolling-window-fingerprint` and 100 MB `crc32-sparse-biterror-algebra`).

## 2. Which concept might explain the failure?

In **[W. Wesley Peterson & D. T. Brown (1961), *"Cyclic Codes for Error Detection"*, *Proceedings of the IRE* 49(1), 228–235](https://doi.org/10.1109/JRPROC.1961.287814)** and **[H. Michael Damm (2004), *"Total anti-symmetrische Quasigruppen"*, Philipps-Universität Marburg](https://archiv.ub.uni-marburg.de/diss/z2004/0516/)**, practical CRC codecs are **affine transformations over $GF(2)[x] / P(x)$**:
$$\text{raw}(M) = \text{CRC}(M) \oplus X = L(M) \oplus Z(|M|)$$
where $L(M)$ is purely linear (`init = 0, xorout = 0`) and $Z(|M|) = (I \cdot x^{8|M|}) \bmod P(x)$ shifts the non-zero initial seed preventing leading-zero blindness. Similarly, error syndromes and parity equations over byte/nibble alphabets require true finite fields $GF(2^m)$ (modulo an irreducible polynomial such as `0x11D` or `0x13`) so nonzero elements and anti-symmetric differences $(2 \oplus 1) = 3$ possess multiplicative inverses.

- **Analogy vs. empirical evidence:** Coding theory guarantees these properties mathematically (verified deterministically in [`check.mjs`](./check.mjs) across 10 reference oracles and 10 buggy decoys). Whether injecting a unified 4-rule $GF(2)[x] / GF(2^m)$ architectural block lifts single-turn accuracy across all 10 tasks without inducing side regressions on unusual CRC parameterizations is tested prospectively across 90 cells.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

At single-turn synthesis time (`temperature: 0.2`, `maxTokens: 24000`, `effortOverride: 'none'` on `HY4.1 Flash` and `DeepSeek V4.1`, `minimal` on `Mistral 5 Nano`), all 10 task contracts and the 2-gate single-realm `node:vm` grader (`timeout: 1500 ms`) remain fixed across three arms:

1. **`direct` (`primary[0]` baseline):** Exact algebraic/interoperability contract, check requirements, and exported API.
2. **`error-detection-integrity-advice` (matched-attention active control):** Appends a prose reminder covering bit ordering, unsigned 32-bit arithmetic, initial/final XOR masks, leading/trailing zero sensitivity, and transposition/burst detection.
3. **`peterson-gf2-unsigned-division` (`primary[1]` treatment):** Appends the 4-point Peterson-Brown & Damm specification: (1) carry-free XOR + `>>> 0` & `width === 32` mask safety, (2) reflected vs normal bit-shift equations, (3) affine `L(M) ^ Z(|M|)` decomposition for `combine`, sparse $O(\log N)$ differential patching, and single-bit error syndromes, and (4) $GF(2^8)$ `0x11D` / $GF(2^4)$ `0x13` primitive-polynomial field arithmetic.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction vs. observed trade-off:** `peterson-gf2-unsigned-division` improved aggregate pass counts over `direct` on **every model (`16/30 -> 19/30`: `2->3` on `HY4.1`, `6->7` on `DeepSeek`, `8->9` on `Mistral`)** and outperformed `error-detection-integrity-advice` overall (`17/30 -> 19/30`), specifically unlocking $O(\log N)$ `ieee8023-crc32-stream-combine` (`0/4 -> 2/2` on `HY4.1`+`DeepSeek`) and $O(1)$ `rabin-gf2-rolling-window-fingerprint` (`0/4 -> 2/2` on `DeepSeek`+`Mistral`). **However**, teaching the right-shift reflected-register shortcut `crc = (crc >>> 1) ^ ((crc & 1) ? refPoly : 0)` without explicitly stating `reg = reflectBits(init, width)` for **non-palindromic seeds** induced a reproducible `P -> F` regression on `rocksoft-parameterized-crc-engine` (`CRC-16/TMS37157`, `init = 0x89EC`) on both `DeepSeek V4.1` and `Mistral 5 Nano`!
- **Nearby reversal regime (security harm boundary):** Adversarial tamper detection and message authentication. Because $GF(2)[x]$ division is linear, an attacker who knows the public polynomial solves a 32-bit linear system to forge arbitrary payload modifications with identical CRC; adversarial integrity requires keyed cryptographic MACs (HMAC-SHA256, Poly1305), not unkeyed cyclic codes.

---

## Empirical Results (`trials/gf2-cyclic-and-quasigroup-error-detection/`, 90/90 cells, `$0.034758 / $0.24`)

Plan SHA-256: `28a9eabfb3c1253078e2671427cfa554acd476fa70ada81300f35b7daf8a8d7e` (`0` invalid extractions, `1/90` cutoffs).

| Model (Pinned Route) | Arm | Passes | Marks (`10` tasks) | Check/Unsigned Fail | Algebraic/Detection Fail | Throws | Cutoffs | Cost (USD) | Mean Time | Cost / Pass | Verdict (vs `direct`) |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `direct` (`primary[0]`) | `2/10` | `FPPFFFFFFF` | `4` | `3` | `1` | `0` | `$0.00161` | `5.32s` | `$0.00081` | control |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `error-detection-integrity-advice` | `2/10` | `FPPFFFFFFF` | `4` | `2` | `2` | `0` | `$0.00188` | `6.65s` | `$0.00094` | `+0` net |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `peterson-gf2-unsigned-division` (`primary[1]`) | **`3/10`** | `PFPFFFFFFP` | `4` | `1` | `2` | `0` | `$0.00244` | `6.81s` | `$0.00081` | **`hold`** (`+2` gains, `1` loss) |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `direct` (`primary[0]`) | `6/10` | `FPPPCFPFPP` | `0` | `3` | `0` | `1` | `$0.00777` | `18.99s` | `$0.00129` | control |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `error-detection-integrity-advice` | `5/10` | `FPPFFPPFFP` | `3` | `2` | `0` | `0` | `$0.00354` | `8.65s` | `$0.00071` | `-1` net |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `peterson-gf2-unsigned-division` (`primary[1]`) | **`7/10`** | `PPPFPFFPPP` | `1` | `1` | `1` | `0` | **`$0.00379`** (`-51.2%`) | **`7.51s`** (`-60.5%`) | **`$0.00054`** (`0.42x`) | **`retire`** (`+2` valid, `2` losses) |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `direct` (`primary[0]`) | `8/10` | `PPPPPPPFFP` | `2` | `0` | `0` | `0` | `$0.00474` | `11.86s` | `$0.00059` | control |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `error-detection-integrity-advice` | **`10/10`** | `PPPPPPPPPP` | `0` | `0` | `0` | `0` | `$0.00453` | `11.45s` | `$0.00045` | `+2` net |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `peterson-gf2-unsigned-division` (`primary[1]`) | `9/10` | `PPPFPPPPPP` | `0` | `1` | `0` | `0` | **`$0.00446`** | **`10.06s`** | `$0.00050` (`0.84x`) | **`hold`** (`+2` valid, `1` loss) |

### Limitations

- Single-turn synthesis (`repeats: 1`, `10` tasks) with `effort: 'none'` on `HY4.1 Flash` and `DeepSeek V4.1` and `minimal` on `Mistral 5 Nano`; no `node:vm` check-vector repair turn was allowed.
- Right-shifted reflected CRC shortcut omitted explicit bit-reflection of asymmetric non-palindromic `init` seeds (`CRC-16/TMS37157` `init = 0x89EC`).

### Offline Reproduction

```sh
node research/interventions/peterson-gf2-crc-polynomials/check.mjs
node research/interventions/peterson-gf2-crc-polynomials/analyze.mjs
node research/trials/registry.mjs
```
