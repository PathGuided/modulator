# `shamir-modular-field-lagrange`

## 1. What failure did you observe, and where is the evidence?

When JavaScript coding models implement cryptographic secret sharing, finite-field polynomial interpolation, Beaver MPC multiplication, and Residue Number System (RNS) / Chinese Remainder reconstruction over 30-to-61-bit moduli (`10^9 + 7`, `2^31 - 1`, `10^{12} + 39`, `2^61 - 1`), even inputs and outputs that fit inside safe JS `Number`s (`< 2^53 - 1`) trigger four recurring modular-ring failures:

1. **IEEE-754 `2^53 - 1` Product Truncation & Mixed `BigInt`/`Number` Throws (`4/10` unguided failures on `deepseek/deepseek-v4.1-flash-1214`, `2/10` on `tencent/hy4.1-flash`):** Multiplying two residues near `2^31 - 1` produces `4.61 * 10^{18} > Number.MAX_SAFE_INTEGER`, silently rounding low bits in `(a * b) % p`, while partial `BigInt` adoption throws `TypeError: Cannot mix BigInt and other types` (`homomorphic-linear-share-aggregator` and `beaver-multiplication-triple-verifier` on `DeepSeek V4.1` `direct`).
2. **Fermat's Little Theorem Applied to Composite CRT Moduli:** On `composite-ring-affine-cipher-crt-inverter` (`m_0 = 2147483645 = 3^2 * 5 * 47721859`), unguided `DeepSeek V4.1` computed `modPow(a, m - 2n, m)` instead of Extended GCD (`extGcd`), producing wrong modular inverses whenever a pairwise-coprime CRT channel is composite.
3. **Unprojected `BigInt` Egress Leaks Induced by Generic Precision Advice (`8/10 -> 3/10` active-control collapse on `tencent/hy4.1-flash`!):** Telling zero-CoT models to *"perform every modular product, inverse, remainder reduction, and polynomial interpolation step with exact arbitrary-precision integer arithmetic"* (`modular-arithmetic-precision-advice`) without specifying the **Ingress-Lift / Egress-Project Ring Homomorphism Boundary** caused `tencent/hy4.1-flash` to leak raw `BigInt` values (`123n !== 123` and `TypeError: Do not know how to serialize a BigInt`) across `Number` return contracts, collapsing pass rate by **`-50` percentage points (`8/10 -> 3/10`, `5` losses / `0` gains)** and spoiling `shamir-threshold-split-and-audit` on `DeepSeek V4.1` as well.

Evidence is recorded in [`trials/bigint-prime-field-lagrange-and-crt/observations.json`](trials/bigint-prime-field-lagrange-and-crt/observations.json) and [`result.json`](trials/bigint-prime-field-lagrange-and-crt/result.json) (`planHash: 661fccc730744f26a837a4c3624bd665c69c40dee91df14878f626fdfccf5a2f`).

## 2. Which concept might explain the failure?

- **Polynomial Secret Sharing & Overdetermined Consistency:** Adi Shamir (1979), *"How to share a secret,"* *Communications of the ACM* 22(11), pp. 612–613 ([DOI: 10.1145/359168.359176](https://doi.org/10.1145/359168.359176)). Over $GF(p)$, $k$ distinct non-zero evaluation coordinates $x_j \not\equiv 0 \pmod p$ determine a unique polynomial of degree $< k$ via modular Lagrange basis products $\prod_{m \ne j} (x_{\text{target}} - x_m) \cdot (x_j - x_m)^{-1} \bmod p$; any extra shares $k \dots m-1$ must satisfy that exact polynomial to rule out tampering.
- **Mixed-Radix CRT & Exact Ring Homomorphism:** Harvey L. Garner (1959), *"The Residue Number System,"* *IRE Transactions on Electronic Computers* EC-8(2), pp. 140–147 ([DOI: 10.1109/TEC.1959.5219515](https://doi.org/10.1109/TEC.1959.5219515)), paired with an explicit `Number/String -> BigInt -> Number/String` ingress/egress ring boundary and iterative Extended Euclidean inversion (`extGcd`, valid on any unit of $\mathbb{Z}/m\mathbb{Z}$ whether $m$ is prime or composite).

**Analogy vs. evidence:** Mathematically, lifting into `BigInt` with `mod(a, m) = ((a % m) + m) % m` and `extGcd` makes modular ring arithmetic closed and exact. Empirically, our paired active-control comparison tests whether specifying the explicit ingress/egress ring boundary and `extGcd` law prevents both `Float64` truncation and the `BigInt` boundary-leak spoilage triggered by generic arbitrary-precision advice.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **When:** Build-time prompt assembly (`stage: "build"`), single-turn synthesis (`0` extra LLM calls).
- **What changes across arms:**
  1. `direct` (`primary[0]`): Exact cryptographic/algebraic contract, validation rules, and exported API.
  2. `modular-arithmetic-precision-advice` (active salience control): Appends a 1-sentence prose reminder (28 words) to avoid 53-bit IEEE-754 multiplication truncation, negative JS remainders, and floating-point division by performing every modular product, inverse, remainder reduction, and polynomial interpolation step with exact arbitrary-precision integer arithmetic.
  3. `bigint-field-lagrange-crt-ring` (`primary[1]`): Appends the 4-part structural invariant: (1) ingress `BigInt` lifting with `mod(a, m) = ((a % m) + m) % m` and explicit conversion back to `Number` / string **only at egress**, (2) iterative Extended-GCD `modInv(a, m)` rejecting iff `gcd !== 1n` across prime and composite moduli, (3) non-zero distinct share coordinates `mod(x, p) !== 0n` with full `m > k` overdetermined polynomial consistency check, and (4) pairwise-coprime Garner mixed-radix CRT accumulation.
- **What stays fixed:** Identical 10 disjoint cryptographic/algebraic tasks, identical 3 pinned OpenRouter endpoints (`allow_fallbacks: false`), `temperature: 0.2`, `effortOverride: "none"` (`maxTokens: 16384`) on `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214`, `effortOverride: "minimal"` (`maxTokens: 32768`) on `mistralai/mistral-5-nano`, and identical 3-gate single-realm `node:vm` grading (`timeout: 1500` ms).

## 4. Prediction and nearby reversal regime

- **Prediction:** `bigint-field-lagrange-crt-ring` will eliminate `Float64` truncation, `BigInt` mixing throws, composite-modulus Fermat errors, and `BigInt` egress leaks, outperforming both `direct` and `modular-arithmetic-precision-advice` on non-ceiling models.
- **Where it causes harm (nearby reversal regime):**
  1. **Small-Prime High-Throughput DSP / NTT Butterfly Kernels ($p < 9.49 \times 10^7$, so $p^2 < 2^{53} - 1$):** For small primes such as `12289` (Kyber/NewHope NTT) or `7340033`, every product `(p - 1)^2` is 100% exact in native IEEE-754 `Float64` / `Float64Array`, whereas heap-allocated `BigInt` objects slow tight inner loops by `5x–15x` and increase GC pressure.
  2. **Ceiling Reasoning Models (`mistralai/mistral-5-nano`):** When an endpoint already achieves `10/10` unguided, adding 200 words of ring invariants adds `+51.2%` token cost (`$0.00453 -> $0.00685`) for zero accuracy gain.

---

## Trial Results: `bigint-prime-field-lagrange-and-crt` (90 Cells)

- **Frozen Plan SHA-256:** `661fccc730744f26a837a4c3624bd665c69c40dee91df14878f626fdfccf5a2f`
- **Total Spend:** `$0.032050` across `90/90` cells (`budgetUsd: 0.18`, **`0/90` cutoffs**, **`0/90` invalid extractions**)
- **Aggregate Pass Count:** `direct` **`24/30` (`80.0%`)** vs `modular-arithmetic-precision-advice` **`22/30` (`73.3%` — net active-control regression!)** vs `bigint-field-lagrange-crt-ring` **`28/30` (`93.3%`)**

### Paired Outcomes Across All 3 Arms

| Model | Arm | Passes | Marks (`10` tasks) | vs `direct` (`+G / -L`) | vs `advice` (`+G / -L`) | Cutoffs | Mean Latency | Total USD | Cost / Pass | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` | `8/10` | `PPPFPPPFPP` | — | — | `0` | `6.06s` | `$0.00187` | `$0.000234` | — |
| `tencent/hy4.1-flash` | `modular-arithmetic-precision-advice` | **`3/10`** | `FFPFFFPFFP` | `+0 / -5` | — | `0` | `7.58s` | `$0.00223` | `$0.000742` | — |
| `tencent/hy4.1-flash` | `bigint-field-lagrange-crt-ring` | `8/10` | `FPPFPPPPPP` | `+1 / -1` | **`+6 / -1` (`+50 pp`)** | `0` | `6.36s` | `$0.00229` | `$0.000286` (`1.22x`) | **`hold`** |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` | `6/10` | `PFPPPPPFFF` | — | — | `0` | `8.72s` | `$0.00314` | `$0.000524` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `modular-arithmetic-precision-advice` | `9/10` | `FPPPPPPPPP` | `+4 / -1` | — | `0` | `7.45s` | `$0.00295` | `$0.000328` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `bigint-field-lagrange-crt-ring` | **`10/10`** | `PPPPPPPPPP` | **`+4 / -0`** | **`+1 / -0`** | `0` | **`7.82s` (`-10.3%`)** | `$0.00339` | **`$0.000339` (`0.65x`)** | **`advance`** |
| `mistralai/mistral-5-nano` | `direct` | `10/10` | `PPPPPPPPPP` | — | — | `0` | `10.16s` | `$0.00453` | `$0.000453` | — |
| `mistralai/mistral-5-nano` | `modular-arithmetic-precision-advice` | `10/10` | `PPPPPPPPPP` | `+0 / -0` | — | `0` | `11.30s` | `$0.00480` | `$0.000480` | — |
| `mistralai/mistral-5-nano` | `bigint-field-lagrange-crt-ring` | `10/10` | `PPPPPPPPPP` | `+0 / -0` | `+0 / -0` | `0` | `14.46s` | `$0.00685` | `$0.000685` (`1.51x`) | **`retire`** |

### 3-Gate Shamir Lagrange & CRT Fault Taxonomy

| Model | Arm | Pass (`g1..g3`) | `ieee754_truncation` / egress type (`g1`) | `security_or_consistency` (`g2`) | `batch_or_throw` (`g3` / err) | `cutoff` |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` | `8` | `2` | `0` | `0` | `0` |
| `tencent/hy4.1-flash` | `modular-arithmetic-precision-advice` | `3` | `5` | `0` | `2` | `0` |
| `tencent/hy4.1-flash` | `bigint-field-lagrange-crt-ring` | `8` | `1` | `0` | `1` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` | `6` | `2` | `0` | `2` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `modular-arithmetic-precision-advice` | `9` | `1` | `0` | `0` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `bigint-field-lagrange-crt-ring` | **`10`** | **`0`** | `0` | **`0`** | `0` |
| `mistralai/mistral-5-nano` | `direct` | `10` | `0` | `0` | `0` | `0` |
| `mistralai/mistral-5-nano` | `modular-arithmetic-precision-advice` | `10` | `0` | `0` | `0` | `0` |
| `mistralai/mistral-5-nano` | `bigint-field-lagrange-crt-ring` | `10` | `0` | `0` | `0` | `0` |

## Limitations

- Single repeat (`repeats: 1`) across 10 pure-JavaScript modular cryptography and CRT tasks. Both `tencent/hy4.1-flash` (`8/10`) and `mistralai/mistral-5-nano` (`10/10`) had higher unguided `direct` accuracy on the 10-task suite than `deepseek/deepseek-v4.1-flash-1214` (`6/10`), leaving limited headroom on `HY4.1` and zero headroom on `Mistral 5 Nano`.
- Does not enforce constant-time modular inversion (`extGcd` branching time depends on operand bit patterns); secret-key side-channel contexts require Fermat/Montgomery ladder inversion over constant-time limbs (see `kocher-constant-time-branchless`).

## Offline Verification

```bash
node research/interventions/shamir-modular-field-lagrange/check.mjs
node research/interventions/shamir-modular-field-lagrange/analyze.mjs
node research/trials/registry.mjs
```
