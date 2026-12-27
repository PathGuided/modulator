# `vose-exact-rational-alias-sampling`

## 1. What failure did you observe, and where is the evidence?

In the original 90 builds, the scaled-integer prompt passed 29 of 30 cases, compared with 13 for direct and 11 for advice. Gate 1 recorded the skew fault first in 17 direct builds, 17 advice builds and one guided build. The label includes invalid shares and incorrect mass. It cannot identify the arithmetic a candidate used. The Float64 decoy demonstrates how rounding during worklist updates can cause this failure.

Evidence is recorded in [`trials/scaled-integer-vose-walker-alias-tables/observations.json`](trials/scaled-integer-vose-walker-alias-tables/observations.json) and [`result.json`](trials/scaled-integer-vose-walker-alias-tables/result.json) (`planHash: 0051e0e4f6b9b8b3e46c2d24f5a52802321afee6494296afe0e34eb9fa65b847`).

## 2. Which concept might explain the failure?

- **Two-Outcome Alias Method & Scaled-Integer Mass Conservation:** Alastair J. Walker (1977), *"An Efficient Method for Generating Discrete Random Variables with General Distributions,"* *ACM Transactions on Mathematical Software* 3(3), pp. 253–256 ([DOI: 10.1145/355744.355749](https://doi.org/10.1145/355744.355749)), and Michael D. Vose (1991), *"A Linear Algorithm for Generating Random Numbers with a Given Distribution,"* *IEEE Transactions on Software Engineering* 17(9), pp. 972–975 ([DOI: 10.1109/32.92917](https://doi.org/10.1109/32.92917)). Vose introduced his secondary `while (small is not empty)` loop specifically because floating-point division `w_i * K / W` violates exact pigeonhole conservation. When active integer weights are instead scaled by $K$ in `BigInt` (`s_i = BigInt(w_i) * BigInt(K)`, compared against `W = sum(w_i)`), every worklist transfer `s_g = (s_g + s_l) - W` is exact integer subtraction: the remaining worklist mass equals $W$ times the number of remaining slots, `large` can never empty while `small` is non-empty, every leftover `g` in `large` finishes at exact `s_g === W`, and the public probability is rounded at egress. The tested totals fit in the safe integer range. Larger totals can also incur rounding when converted to `Number`.

**Analogy vs. evidence:** Algebraically, clearing the denominator $W$ converts Vose's normalized floating-point table into an exact integer conservation system over $\mathbb{Z}$. Whether a single `< 190`-word invariant with explicit ingress-`BigInt` / egress-projection instructions eliminates `1 : 10^{12}` skew drift across 3 models without introducing `BigInt` API type leaks is tested below across 90 paired cells.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **When:** Build-time prompt assembly (`stage: "build"`), single-turn synthesis (`0` extra LLM calls).
- **What changes across arms:**
  1. `direct` (`primary[0]`): Exact $O(N)$-build, $O(1)$-draw two-outcome alias contract, zero-weight exclusion rules, and exported API.
  2. `constant-time-alias-sampling-advice` (active salience control): Appends a 1-sentence prose reminder (30 words) to precompute a linear-time Walker-Vose two-outcome alias table and guard worklist partitioning and draining against floating-point rounding drift, zero-weight buckets, and extreme weight skew.
  3. `vose-scaled-integer-conservation` (`primary[1]`): Appends the unified `< 190`-word invariant: (1) upfront zero-weight filtering (`K` active items), (2) ingress `BigInt` scaling `s_i = BigInt(w_i) * BigInt(K)` against `W = sum(w_i)` with zero division, (3) exact pigeonhole worklist drain `s_g = (s_g + s_l) - W`, and (4) explicit egress projection (`Number(thresh[i]) / Number(W)` and public item IDs) with $O(1)$ slot draw.
- **What stays fixed:** Identical 10 alias-sampling tasks, identical 3 pinned OpenRouter endpoints (`allow_fallbacks: false`), `temperature: 0.2`, `effortOverride: "none"` (`maxTokens: 16384`) on `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214`, `effortOverride: "minimal"` (`maxTokens: 32768`) on `mistralai/mistral-5-nano`, and identical 4-gate single-realm `node:vm` grading (`timeout: 1500` ms).

## 4. Prediction and nearby reversal regime

- **Prediction:** `vose-scaled-integer-conservation` will eliminate `Float64` skew conservation drift with zero `BigInt` egress leaks, outperforming both `direct` and `constant-time-alias-sampling-advice` on accuracy and cost.
- **Where it causes harm (nearby reversal regime):** Streaming distributions where individual item weights mutate on nearly every single draw (e.g., sampling without replacement or rapidly decaying online bandit weights), where rebuilding an $O(N)$ Vose alias table per mutation degrades throughput to $O(N)$ per draw, and a dynamic $O(\log N)$ Fenwick/segment-tree prefix-sum sampler is strictly faster.

---

## Trial Results: `scaled-integer-vose-walker-alias-tables` (90 Cells — Unanimous 3-for-3 `ADVANCE`, `29/30` Passes, `0` Losses)

- **Frozen Plan SHA-256:** `0051e0e4f6b9b8b3e46c2d24f5a52802321afee6494296afe0e34eb9fa65b847`
- **Total Spend:** `$0.041249` across `90/90` cells (`budgetUsd: 0.18`, **`0/90` cutoffs**, **`0/90` invalid extractions**)
- **Aggregate Pass Count & Cost:** `direct` **`13/30` (`43.3%`, `$0.01284`)** vs `constant-time-alias-sampling-advice` **`11/30` (`36.7%`, `$0.01978`)** vs `vose-scaled-integer-conservation` **`29/30` (`96.7%`, `$0.00863` — `+16` valid gains, `0` losses, `-32.8%` cheaper than `direct`, `-56.4%` cheaper than `advice`)**

### Paired Outcomes Across All 3 Arms

| Model | Arm | Passes | Marks (`10` tasks) | vs `direct` (`+G / -L`) | vs `advice` (`+G / -L`) | Cutoffs | Mean Latency | Total USD | Cost / Pass | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` | `6/10` | `PFFPPFPPFP` | — | — | `0` | `5.72s` | `$0.00147` | `$0.000245` | — |
| `tencent/hy4.1-flash` | `constant-time-alias-sampling-advice` | `3/10` | `PFFPFFPFFF` | `+0 / -3` | — | `0` | `7.41s` | `$0.00195` | `$0.000649` | — |
| `tencent/hy4.1-flash` | `vose-scaled-integer-conservation` | **`9/10`** | `PPFPPPPPPP` | **`+3 / -0`** | **`+6 / -0`** | `0` | **`3.98s` (`-30.4%`)** | **`$0.00123` (`-16.6%`)** | **`$0.000136` (`0.56x`)** | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` | `1/10` | `FPFFFFFFFF` | — | — | `0` | `5.13s` | `$0.00175` | `$0.001745` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `constant-time-alias-sampling-advice` | `2/10` | `FFFFFPFPFF` | `+2 / -1` | — | `0` | `7.69s` | `$0.00251` | `$0.001254` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `vose-scaled-integer-conservation` | **`10/10`** | `PPPPPPPPPP` | **`+9 / -0`** | **`+8 / -0`** | `0` | `5.44s` | `$0.00224` | **`$0.000224` (`0.13x`)** | **`advance`** |
| `mistralai/mistral-5-nano` | `direct` | `6/10` | `PPPPPFFPFF` | — | — | `0` | `23.52s` | `$0.00962` | `$0.001604` | — |
| `mistralai/mistral-5-nano` | `constant-time-alias-sampling-advice` | `6/10` | `PPPPFFFPPF` | `+1 / -1` | — | `0` | `39.40s` | `$0.01533` | `$0.002555` | — |
| `mistralai/mistral-5-nano` | `vose-scaled-integer-conservation` | **`10/10`** | `PPPPPPPPPP` | **`+4 / -0`** | **`+4 / -0`** | `0` | **`12.29s` (`-47.7%`)** | **`$0.00516` (`-46.4%`)** | **`$0.000516` (`0.32x`)** | **`advance`** |

### 4-Gate Scaled-Integer Vose First-Failure Categories

| Model | Arm | Pass (`g1..g4`) | `float_skew_drift` (`g1`) | `zero_or_walker_drain` (`g2`) | `slot_or_egress_type` (`g3`) | `timeout_or_throw` (`g4` / err) | `cutoff` |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` | `6` | `4` | `0` | `0` | `0` | `0` |
| `tencent/hy4.1-flash` | `constant-time-alias-sampling-advice` | `3` | `5` | `0` | `0` | `2` | `0` |
| `tencent/hy4.1-flash` | `vose-scaled-integer-conservation` | **`9`** | **`1`** | `0` | **`0`** | **`0`** | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` | `1` | `9` | `0` | `0` | `0` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `constant-time-alias-sampling-advice` | `2` | `8` | `0` | `0` | `0` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `vose-scaled-integer-conservation` | **`10`** | **`0`** | `0` | **`0`** | **`0`** | `0` |
| `mistralai/mistral-5-nano` | `direct` | `6` | `4` | `0` | `0` | `0` | `0` |
| `mistralai/mistral-5-nano` | `constant-time-alias-sampling-advice` | `6` | `4` | `0` | `0` | `0` | `0` |
| `mistralai/mistral-5-nano` | `vose-scaled-integer-conservation` | **`10`** | **`0`** | `0` | **`0`** | **`0`** | `0` |

## Limitations

The scores and three advance decisions describe the original build screen. Gate 1 checked five masses and could miss invalid probabilities. Kafka and the client picker used 10,001 inputs despite a 10,000 maximum. The only guided failure was on Kafka and also failed the in-range Gate 2. Excluding both tasks as a descriptive check leaves 11/24 direct, 10/24 advice and 24/24 guided passes. This subset does not replace the planned analysis.

The current offline grader bounds both inputs, checks every skewed mass and validates Kafka draws and keyed Markov rows. The repository omits the original replies, so the scores have not been recomputed with these changes. Use fresh independent tasks before deployment.

- Single repeat (`repeats: 1`) across 10 integer-weighted discrete alias-sampling tasks (`N <= 10,000`, `0 <= w_i <= 10^{12}`). Continuous irrational floating-point weights (such as raw `Math.exp(logit)` softmax probabilities) must first be quantized to fixed-point integers before applying scaled-integer `BigInt` conservation.

## Offline Verification

```bash
node research/interventions/vose-exact-rational-alias-sampling/check.mjs
node research/interventions/vose-exact-rational-alias-sampling/analyze.mjs
node research/trials/registry.mjs
```
