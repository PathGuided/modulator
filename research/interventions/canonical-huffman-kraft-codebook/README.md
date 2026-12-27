# Canonical Huffman & Scaled-Integer Kraft Debt Redistribution (`canonical-huffman-kraft-codebook`)

## 1. Observed Failure & Evidence

When implementing length-limited canonical prefix codecs, RFC-1951/HPACK-style lengths-only wire serializers, and bounded-table-lookup bit-packers (`1 <= L_i <= maxBits`), unguided coding models exhibit four coupled information-theoretic and framing bugs (`4/6 = 66.7%` in disjoint scratch calibration, `0/2` on `tencent/hy4.1-flash`; `17/30 = 56.7%` in the prospective `direct` arm, `0/10` on `tencent/hy4.1-flash`):

1. **Fibonacci Kraft Inequality Overflow & Rebalancing Infinite Loops (`6/30` `direct` Kraft overflows + `2/30` `1,500ms` infinite loops):** On Fibonacci-skewed symbol distributions (`1, 1, 2, 3, 5, 8, ...`) where unconstrained Huffman trees reach depth `15–17 > maxBits = 5..9`, `tencent/hy4.1-flash` scored **`0/10`** on `direct` (`5` Kraft overflows/length violations, `2` infinite-loop timeouts inside ad-hoc tree-depth clamping loops, and `3` degenerate `0/1`-symbol crashes).
2. **Iatrogenic Prose-Advice Regression (`17/30 -> 14/30` on `prefix-code-edge-case-advice`):** Warning models in prose not to clamp `Math.min(len, maxBits)` without rebalancing $\sum 2^{-L_i} \le 1$—without providing the exact scaled-integer invariant—left `tencent/hy4.1-flash` at `1/10` (`8` Kraft overflows + `1` timeout) and **regressed** `deepseek/deepseek-v4.1-flash-1214` from `9/10 -> 6/10` and `mistralai/mistral-5-nano` from `8/10 -> 7/10` as models improvised buggy floating-point rebalancing loops.
3. **Degenerate `N = 1` Zero-Bit Collapse & Skewed-Compression Loss:** Assigning `L_0 = 0` on 1-symbol streams or over-flattening lengths during rebalancing breaks canonical length headers (`1 <= L_i <= maxBits`) or balloons payload bit counts past entropy bounds.

## 2. Explaining Concept & Source

- **Sources:**
  - L. G. Kraft (1949), *"A Device for Quantizing, Grouping, and Coding Amplitude-Modulated Pulses"*, MIT M.S. Thesis; Brockway McMillan (1956), *"Two Inequalities Implied by Unique Decipherability"*, *IRE Trans. Information Theory*, 2(4), 115–116.
  - David A. Huffman (1952), *"A Method for the Construction of Minimum-Redundancy Codes"*, *Proc. IRE*, 40(9), 1098–1101.
  - Eugene S. Schwartz & Bruce Kallick (1964), *"Generating a Canonical Prefix Encoding"*, *Communications of the ACM*, 7(3), 166–169.
- **Mechanism vs. Evidence:** Scaling Kraft's inequality by $B = 2^{\text{maxBits}}$ turns floating-point prefix feasibility into exact integer conservation $K = \sum_{i=1}^n 2^{\text{maxBits} - L_i} \le B$: after clamping $L_i = \min(L_i, \text{maxBits})$, lengthening any symbol with $L_j < \text{maxBits}$ to $L_j + 1$ decreases $K$ by exactly $2^{\text{maxBits} - (L_j + 1)}$ (guaranteed to terminate whenever $n \le B$), and Phase B reclaims slack $B - K$ on high-frequency symbols before Schwartz-Kallick canonical assignment `code = (code + 1) << (L_i - L_{i-1})`. Tested prospectively across `90` paired cells (`3` models × `3` arms × `10` tasks) in [`trials/length-limited-kraft-canonical-prefix-codes/`](trials/length-limited-kraft-canonical-prefix-codes/).

## 3. Exact Intervention & Fixed Controls

- **What changes and when:** At single-turn implementation prompt assembly for length-limited canonical prefix encoders/decoders, `schwartz-kallick-kraft-redistribution` appends the schema-neutral 4-Step architecture: (1) `0`-symbol empty guard, `1`-symbol `L = 1` guard, and `n <= (1 << maxBits)` validation; (2) exact integer Kraft debt redistribution (`Phase A` overflow repair `K > B` + `Phase B` slack reclamation `K < B`); (3) Schwartz-Kallick `(len asc, taskSymbolOrder asc)` canonical codebook with decode-side Kraft validation; and (4) exact-`bitCount` MSB-first byte packing and bounded bit-cursor decoding.
- **Matched-attention active control (`prefix-code-edge-case-advice`):** Appends a prose checklist covering `0`/`1`-symbol degeneracies (`L = 1`), `n <= 2^maxBits` overflow validation, rebalancing Kraft's inequality on Fibonacci distributions instead of naive `Math.min(len, maxBits)` clamping, deterministic canonical reconstruction from lengths alone, and exact `bitCount` decoding.
- **What stays fixed:** Identical 10 task specifications (disjoint from scratch calibration tasks `FastqPhredCanonicalCodec` and `VoxelPaletteBitCodec`), 3 lower-cost pinned OpenRouter endpoints (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor` with `allow_fallbacks: false`), reasoning effort (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; mandatory `minimal` on Mistral 5 Nano), `temperature: 0.2`, `max_tokens: 24000`, and a blind 4-gate `node:vm` verifier (`1,500ms` timeout/gate).

## 4. Predictions, Paired Trial Results & Nearby Reversal Regime

### Paired Scorecard (`trials/length-limited-kraft-canonical-prefix-codes/`, `planHash = d5bf31f6...299d4b3c`)

Across all 30 model-task pairs, `schwartz-kallick-kraft-redistribution` lifted total verified passes from **`17/30 (56.7%)`** (`direct`) and **`14/30 (46.7%)`** (`prefix-code-edge-case-advice`) to **`26/30 (86.7%)`** (`+12` valid gains / `0` losses against `prefix-code-edge-case-advice`), rescuing `tencent/hy4.1-flash` from **`0/10 -> 8/10`** (`0` losses) and cutting `mistralai/mistral-5-nano` cost per pass to **`0.73x` (`-27.1%`)**. All three routes record honest `hold` verdicts under `decisions.mjs` (`0`-pass control denominator on `HY4.1 Flash`; high `8/10–9/10` direct baselines on `DeepSeek V4.1` and `Mistral 5 Nano`). Total 90-cell trial spend was **`$0.086443`** (`budgetUsd: 0.18`).

| Model (Pinned Route) | `direct` (`primary[0]`) | `prefix-code-edge-case-advice` | `schwartz-kallick-kraft-redistribution` (`primary[1]`) | Valid `F->P` / All Gains / Losses | Cost/Pass Ratio vs `direct` | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `0/10` (`FFFFFFFFFF`, `$0.00386`, `n/a`) | `1/10` (`FFFFFFFPFF`, `$0.00369`, `$0.00369/pass`) | **`8/10`** (`PPPFFPPPPP`, `$0.00389`, `$0.00049/pass`) | **`+8` / `+8` / `0`** (`+7 / 0` vs advice) | `0 -> 8` (**`0.13x`** vs advice) | **`hold`** *(1)* |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `9/10` (`PPPFPPPPPP`, `$0.00596`, `$0.00066/pass`) | `6/10` (`FFPPPPPFPF`, `$0.00613`, `$0.00102/pass`) | **`9/10`** (`PPPPPPPPPF`, `$0.00610`, `$0.00068/pass`) | `+1` / `+1` / `1` (`+3 / 0` vs advice) | `1.02x` (`0.66x` vs advice) | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `8/10` (`PPPPPPPFPC`, `$0.02098`, `$0.00262/pass`) | `7/10` (`PFPPFPPPFP`, `$0.01862`, `$0.00266/pass`) | **`9/10`** (`PPPPPPPPFP`, `$0.01721`, `$0.00191/pass`) | `+1` / `+2` / `1` (`+2 / 0` vs advice) | **`0.73x` (`-27.1%`)** | **`hold`** |
| **3-Model Total** | **`17/30` (`56.7%`, `$0.03080`)** | **`14/30` (`46.7%`, `$0.02844`)** | **`26/30` (`86.7%`, `$0.02720`)** | **`+10` valid / `+11` all / `2` losses** | **`-11.7%` total spend** | **`3 hold`** |

*(1) `tencent/hy4.1-flash` surged `0/10 -> 8/10` (`+8` valid `F -> P` rescues, `0` losses; `7.6x` lower cost per pass than `prefix-code-edge-case-advice`), recorded strictly as `hold` under `decisions.mjs` because `0/10` on `direct` leaves control `costPerPass` undefined (`null`).*

### Mechanistic 4-Gate Hazard Breakdown (Failures out of 10 per Arm)

| Model / Arm | Gate 1 (`0/1`-Sym & Overflow) | Gate 2 (Fibonacci Kraft Limit) | Gate 3 (Canonical Wire Interop) | Gate 4 (Padding & Entropy) | Timeout / Other (`F`) | Cutoffs (`C`) | Mean Gates (`/4`) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `HY4.1 Flash` — `direct` / `advice` / **`kraft`** | `3` / `0` / `1` | `5` / `8` / **`1`** | `0` / `0` / **`0`** | `0` / `0` / **`0`** | `2` / `1` / **`0`** | `0` / `0` / **`0`** | `0.70` / `1.30` / **`3.30`** |
| `DeepSeek V4.1` — `direct` / `advice` / **`kraft`** | `0` / `1` / `1` | `0` / `1` / **`0`** | `0` / `0` / **`0`** | `1` / `2` / **`0`** | `0` / `0` / **`0`** | `0` / `0` / **`0`** | `3.90` / `3.10` / `3.60` |
| `Mistral 5 Nano` — `direct` / `advice` / **`kraft`** | `0` / `2` / `1` | `1` / `0` / **`0`** | `0` / `0` / **`0`** | `0` / `1` / **`0`** | `0` / `0` / **`0`** | `1` / `0` / **`0`** | `3.30` / `3.10` / **`3.60`** |

### Limitations & Nearby Reversal Regime

- **Scope Limits:** Evaluated on 10 single-file JavaScript symbol-by-symbol canonical prefix codecs (`repeats: 1`, `90` paired calls across 3 lower-cost pinned endpoints). While scaled-integer Kraft redistribution guarantees valid prefix-free lengths $1 \le L_i \le \text{maxBits}$ with near-optimal slack reclamation in $O(n \cdot \text{maxBits})$, exact worst-case minimum-expected-length length-limited coding requires Larmore & Hirschberg's (1990, *J. ACM*) $O(n \cdot \text{maxBits})$ Package-Merge coin-collector algorithm.
- **Nearby Reversal / Harm Regime:** **Ultra-low-entropy skewed binary or run-dominated sources** ($p > 0.99$, Shannon entropy $H < 0.08$ bits/symbol), where any symbol-by-symbol integer-length prefix code ($L_i \ge 1$ bit/symbol) is mathematically lower-bounded by $\ge 1.0$ bit/symbol (`>12×` suboptimal), requiring fractional-bit Arithmetic Coding or Asymmetric Numeral Systems (`ANS`, Duda 2009).

## Offline Verification

```bash
node research/interventions/canonical-huffman-kraft-codebook/check.mjs
node research/interventions/canonical-huffman-kraft-codebook/analyze.mjs
```
