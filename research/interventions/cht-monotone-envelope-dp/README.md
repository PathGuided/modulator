# `cht-monotone-envelope-dp`

## 1. What failure did you observe, and where is the evidence?

On large-scale ($N = 25,000$) 1D dynamic-programming batching, lot-sizing, compaction, routing, and partitioning tasks (`dp[i] = fixedTerm(i) + min_{0 <= j < i} cost(j, i)`), models face a sharp structural cliff between $O(N^2)$ nested-loop timeouts (`> 1,500ms` at $3.1 \times 10^8$ transitions) and fragile Convex Hull Trick (`CHT`) attempts:

1. **Affine factoring.** DeepSeek passed 8/10 direct tasks. Its two Gate 1 mismatches involved combined cost terms in `warehouse-aisle-wave-consolidation` and `pipeline-friction-zone-boosters`. Factoring those terms requires slopes of `-C_j - 2*R*p_j` and `f_j - 2*D_j` respectively. A sign error is one possible explanation.
2. **Equal slopes.** DeepSeek passed `lsm-log-compaction-quadratic-merge` with the direct prompt and failed Gate 1 with advice. Zero-byte runs can produce equal slopes. For example, with `[0, 0, 10, 0, 0, 12, 0]` and overhead `150`, two batches cost `544` versus `634` for one. The recorded fault does not identify the failing input or cause.
3. **Tencent HY4.1 Flash.** With reasoning effort set to `none`, the model passed 2/10 direct tasks, 3/10 with advice and 1/10 with CHT. The other nine CHT attempts recorded `suboptimal_or_formula_mismatch` as their first fault. This category covers several errors, including an incorrect partition or cost.

Evidence is recorded in [`trials/linear-convex-envelope-dynamic-programming/observations.json`](trials/linear-convex-envelope-dynamic-programming/observations.json) and [`result.json`](trials/linear-convex-envelope-dynamic-programming/result.json) (`planHash: dd4ec17d666f54669542b4485fc78f24101ad8175b3570123c00c3a3f1d3083d`).

## 2. Which concept might explain the failure?

- **Parametric Lot-Sizing & Monotone Lower-Envelope Dynamic Programming (Convex Hull Trick):** Harvey M. Wagner and Thomson M. Whitin (1958), *"Dynamic Version of the Economic Lot Size Model,"* *Management Science* 5(1), pp. 89–96 ([DOI: 10.1287/mnsc.5.1.89](https://doi.org/10.1287/mnsc.5.1.89)), combined with dual lower-envelope deque maintenance (Aggarwal, Klawe, Moran, Shor & Wilber 1987 / standard $O(N)$ monotone Convex Hull Trick). Whenever `cost(j, i)` factors into `fixedTerm(i) + m_j * x_i + b_j` with monotonically non-increasing slopes `m_j` and non-decreasing query points `x_i`, the lower envelope of lines `{ m, b, idx }` can be maintained in amortized $O(1)$ per step using division-free integer cross-multiplication `(L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)` after an explicit equal-slope pre-check.

**Analogy vs. evidence:** Mathematically, division-free cross-multiplication with an equal-slope pre-check guarantees exact $O(N)$ lower-envelope queries without `0/0` division or `IEEE-754` `2^53` mantissa overflow. Empirically, whether an inline 3-step protocol improves single-turn synthesis depends on each model's ability to perform accurate algebraic foil expansion from the prompt alone.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **When:** Build-time prompt assembly (`stage: "build"`), single-turn synthesis (`0` extra LLM calls).
- **What changes across arms:**
  1. `direct` (`primary[0]`): Exact cost objective, path/split reconstruction contract where specified, and $N = 25,000$ runtime requirement.
  2. `global-dp-linear-scale-advice` (matched-attention prose control): Appends a reminder to guarantee the exact globally optimal minimum total cost (not greedy local approximations) while running in $O(N)$ or $O(N \log N)$ time on `25,000` elements without $O(N^2)$ nested DP loops.
  3. `cht-crossmul-lower-envelope` (`primary[1]`): Appends the 3-step CHT protocol: (1) algebraic affine factoring into non-increasing `m_j` and non-decreasing `x_i`, (2) **homogeneous `BigInt` arithmetic** from entry to final `Number(ans)` conversion so `BigInt` and `Number` never mix, and (3) cursor-indexed (`head = 0`, never `Array.shift()`) deque maintenance with an explicit colinear equal-slope pre-check before 2-line cross-multiplied dominance popping.
- **What stays fixed:** Identical 10 disjoint tasks, identical 3 pinned single-provider OpenRouter endpoints (`allow_fallbacks: false`), `temperature: 0.2`, `maxTokens: 24000`, `effortOverride: 'none'` on `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214`, mandatory `minimal` on `mistralai/mistral-5-nano`, and identical 2-gate single-realm `node:vm` grading (`timeout: 1500` ms).

## 4. Prediction and nearby reversal regime

- **Prediction:** `cht-crossmul-lower-envelope` will eliminate equal-slope glitches, `BigInt` mixing throws, and multi-term factoring bugs on models with sufficient algebraic fluency while compressing reasoning latency on CoT models.
- **Where it causes harm (nearby reversal regime):**
  1. **Non-Monotone Slopes and Queries:** When *both* inserted slopes `m_j` and online query coordinates `x_i` vary non-monotonically, sequential CHT deque popping permanently deletes hull segments needed by future smaller-`x` queries, producing silently suboptimal answers; a dynamic **Li Chao Segment Tree** in $O(N \log X)$ is required instead.
  2. **Tencent HY4.1 Flash.** The CHT prompt reduced passes from 2/10 to 1/10 versus direct. Testing whether a small brute-force check catches algebra errors would require a separate comparison.

---

## Trial Results: `linear-convex-envelope-dynamic-programming` (90 Cells)

- **Frozen Plan SHA-256:** `dd4ec17d666f54669542b4485fc78f24101ad8175b3570123c00c3a3f1d3083d`
- **Total Spend:** `$0.039898` across `90/90` cells (`budgetUsd: 0.18`, `0/90` cutoffs, `0/90` invalid extractions)
- **Key Cross-Model Discovery:** Advancing **`10/10` (`100%`)** on `deepseek/deepseek-v4.1-flash-1214` at **`0.73x` cost/pass** and cutting `mistralai/mistral-5-nano` spend by **`-46.9%`** (`0.53x` cost/pass, `-54.6%` latency), with only 1/10 CHT passes on `tencent/hy4.1-flash` (`retire`).

### Paired Outcomes Across All 3 Arms

| Model | Arm | Passes | Marks (`10` tasks) | vs `direct` (`+G / -L`) | vs `advice` (`+G / -L`) | Cutoffs | Mean Latency | Total USD | Cost / Pass | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` | `2/10` | `FPFFFFFFFP` | — | — | `0` | `6.10s` | `$0.00173` | `$0.000864` | — |
| `tencent/hy4.1-flash` | `global-dp-linear-scale-advice` | `3/10` | `FPFFFPFFPF` | `+2 / -1` | — | `0` | `7.13s` | `$0.00203` | `$0.000676` | — |
| `tencent/hy4.1-flash` | `cht-crossmul-lower-envelope` | `1/10` | `FPFFFFFFFF` | `+0 / -1` | `+0 / -2` | `0` | `5.14s` | `$0.00179` | `$0.001792` (`2.08x`) | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` | `8/10` | `PPPPPPPPFF` | — | — | `0` | `7.65s` | `$0.00298` | `$0.000373` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `global-dp-linear-scale-advice` | `8/10` | `PFPPPPPPPF` | `+1 / -1` | — | `0` | `6.79s` | `$0.00296` | `$0.000370` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `cht-crossmul-lower-envelope` | **`10/10`** | `PPPPPPPPPP` | **`+2 / -0`** | **`+2 / -0`** | `0` | **`5.42s` (`-29.2%`)** | **`$0.00271`** | **`$0.000271` (`0.73x`)** | **`advance`** |
| `mistralai/mistral-5-nano` | `direct` | `9/10` | `FPPPPPPPPP` | — | — | `0` | `26.20s` | `$0.00961` | `$0.001067` | — |
| `mistralai/mistral-5-nano` | `global-dp-linear-scale-advice` | `10/10` | `PPPPPPPPPP` | `+1 / -0` | — | `0` | `28.89s` | `$0.01098` | `$0.001098` | — |
| `mistralai/mistral-5-nano` | `cht-crossmul-lower-envelope` | `9/10` | `PPPPPPPPPF` | `+1 / -1` | `+0 / -1` | `0` | **`11.91s` (`-54.6%`)** | **`$0.00510` (`-46.9%`)** | **`$0.000567` (`0.53x`)** | **`hold`** |

### 2-Gate Monotone CHT Fault Taxonomy

| Model | Arm | Pass (`g1 & g2`) | `quadratic_timeout` (`g2`) | `suboptimal_or_formula` (`g1`) | `precision_or_colinear` (`g2` only) | `runtime_throw` | `cutoff` |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` | `2` | `0` | `7` | `0` | `1` | `0` |
| `tencent/hy4.1-flash` | `global-dp-linear-scale-advice` | `3` | `0` | `6` | `0` | `1` | `0` |
| `tencent/hy4.1-flash` | `cht-crossmul-lower-envelope` | `1` | `0` | `9` | `0` | **`0`** | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` | `8` | `0` | `2` | `0` | `0` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `global-dp-linear-scale-advice` | `8` | `0` | `2` | `0` | `0` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `cht-crossmul-lower-envelope` | **`10`** | `0` | **`0`** | `0` | `0` | `0` |
| `mistralai/mistral-5-nano` | `direct` | `9` | `0` | `1` | `0` | `0` | `0` |
| `mistralai/mistral-5-nano` | `global-dp-linear-scale-advice` | **`10`** | `0` | `0` | `0` | `0` | `0` |
| `mistralai/mistral-5-nano` | `cht-crossmul-lower-envelope` | `9` | `0` | `1` | `0` | `0` | `0` |

## Limitations

- Each task ran once per arm and model. All prompts stated the scale bound of 25,000 items. The grader records the first fault, so zero primary timeout labels cannot establish which algorithms the models used or whether every submission met the time limit.
- The study held reasoning effort fixed within each model. The observations cannot distinguish sign errors from other formula or reconstruction mistakes or isolate the effect of a scratchpad.

## Offline Verification

```bash
node research/interventions/cht-monotone-envelope-dp/check.mjs
node research/interventions/cht-monotone-envelope-dp/analyze.mjs
node research/trials/registry.mjs
```
