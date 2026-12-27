# `roaring-hybrid-bitmap-containers`

## 1. What failure did you observe, and where is the evidence?

The original 90 builds recorded 8/30 passes for direct and 17/30 for each chunked prompt. Nine of the 20 direct Flash builds recorded a memory fault first. Four HY4.1 Flash direct builds timed out. Six direct builds across all models recorded a Gate 1 fault, which includes unsigned output and bit-31 rank errors.

The four-rule prompt passed Gates 1 and 2 on all 20 Flash builds. At Gate 3, five HY4.1 Flash builds threw and six DeepSeek builds recorded the demotion or pruning fault. One DeepSeek and one Mistral advice build also recorded that fault. The saved labels do not identify the failing expression or container implementation.

Evidence is recorded in [`trials/chunked-4096-crossover-roaring-bitmaps/observations.json`](trials/chunked-4096-crossover-roaring-bitmaps/observations.json) and [`result.json`](trials/chunked-4096-crossover-roaring-bitmaps/result.json) (`planHash: 7fc118da3d6724b4ac05f7fad215b92b9c1c57f06a6bba4dc60d42c26aae91a3`).

## 2. Which concept might explain the failure?

- **Two-Level 16-Bit Chunked Hybrid Bitmap Containers (`4,096`-Element Crossover):** Daniel Lemire, Gregory Ssi-Yan-Kai, and Owen Kaser (2016), *"Consistently faster and smaller compressed bitmaps with Roaring,"* *Software: Practice and Experience* 46(11), pp. 1547–1569 ([DOI: 10.1002/spe.2325](https://doi.org/10.1002/spe.2325)). Partitioning `32`-bit unsigned integers into high-16-bit chunk keys `hi = (x >>> 0) >>> 16` and low-16-bit offsets `lo = x & 0xFFFF` makes the two container representations cross over cleanly at `card = 4,096`: a sorted deduplicated `Uint16Array(card)` uses `2 * card <= 8,192` bytes when `1 <= card <= 4,096`, while a fixed `Uint32Array(2048)` bitset uses `8,192` bytes (`1.0` bit/slot over `65,536` slots) whenever `card > 4,096`, provided every mutating AND binary chunk operation promotes, demotes, and prunes empty chunks symmetrically.

**Analogy vs. evidence:** Theoretically, Roaring's `4,096`-crossover guarantees `<= 2` bytes/element when sparse and `<= 8,192` bytes/chunk even on adversarial stride-2 non-contiguous dense sets where RLE fails. In this sample the four-rule prompt performed best on (`tencent/hy4.1-flash`: `0/10 -> 1/10 -> 5/10`) and the shorter advice performed best on (`deepseek/deepseek-v4.1-flash-1214` + `mistralai/mistral-5-nano`: `8/20 -> 16/20`).

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **When:** Build-time prompt assembly (`stage: "build"`), single-turn synthesis (`0` extra LLM calls).
- **What changes across arms:**
  1. `direct` (`primary[0]`): Exact unsigned 32-bit set algebra, `rank(x)` / `select(k)` semantics, `chunkBuffers()` live `TypedArray` memory limits across sparse, stride-2 dense, and shrunken post-algebra sets, and exported API.
  2. `compressed-chunk-bitmap-advice` (active salience control): Appends a 1-sentence 29-word reminder: *"Partition 32-bit unsigned integers by their upper 16 bits and dynamically switch each 65,536-value chunk between a sorted 16-bit array when sparse and a fixed 8 KB bitset when dense."*
  3. `lemire-roaring-chunk-containers` (`primary[1]`): Appends the `< 195`-word 4-part invariant specifying (1) `u = x >>> 0` `16/16` split and `(((hi << 16) | lo) >>> 0)` egress coercion, (2) canonical `4,096`-element `Uint16Array(card)` vs `Uint32Array(2048)` crossover with SWAR `popcount`, (3) post-operation promotion, demotion (`card <= 4096`), and `card === 0` deletion, and (4) cached-cardinality `rank`/`select` with bit-31-safe `0xFFFFFFFF >>> (31 - (lo & 31))` partial-word mask.
- **What stays fixed:** Identical 10 32-bit compressed-bitmap tasks, identical 3 pinned OpenRouter endpoints (`allow_fallbacks: false`), `temperature: 0.2`, `effortOverride: "none"` (`maxTokens: 16384`) on `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214`, `effortOverride: "minimal"` (`maxTokens: 32768`) on `mistralai/mistral-5-nano`, and identical 3-gate single-realm `node:vm` grading (`timeout: 1500` ms).

## 4. Prediction and nearby reversal regime

- **Prediction:** `lemire-roaring-chunk-containers` was predicted to outperform both `direct` and `compressed-chunk-bitmap-advice` across all three models. In practice, it outperformed both on zero-CoT `tencent/hy4.1-flash` (`0/10 -> 1/10 -> 5/10`) and reached `20/20` (`100%`) across Gate 1 and Gate 2 on both Flash models, but tied `compressed-chunk-bitmap-advice` overall (`17/30` vs `17/30` against `8/30` `direct`) because the 29-word micro-cue scored `7/10` vs `4/10` on `deepseek/deepseek-v4.1-flash-1214` and `9/10` vs `8/10` on `mistralai/mistral-5-nano`; all three models are therefore recorded as `hold`.
- **Where it causes harm (nearby reversal regime):** Small fixed-universe dense flag sets (e.g., `0 .. 1,023` permission bits or board bitmasks), where a single flat `Uint32Array(32)` bitset (`128` bytes) executes every set operation in 32 word instructions with zero `Map` chunk-lookup or array/bitset promotion-demotion overhead.

---

## Trial Results: `chunked-4096-crossover-roaring-bitmaps` (90 Cells — `8/30` `direct` vs `17/30` `advice` & `17/30` `lemire-roaring`, All `hold`)

- **Frozen Plan SHA-256:** `7fc118da3d6724b4ac05f7fad215b92b9c1c57f06a6bba4dc60d42c26aae91a3`
- **Total Spend:** `$0.120126` across `90/90` cells (`budgetUsd: 0.18`, `2` cutoffs on `direct` `Mistral` -> **`0/60` cutoffs** on both chunked arms)
- **Aggregate Pass Count & Cost:** `direct` **`8/30` (`26.7%`, `$0.04513`)** vs `compressed-chunk-bitmap-advice` **`17/30` (`56.7%`, `$0.03880`, `-14.0%` spend)** vs `lemire-roaring-chunk-containers` **`17/30` (`56.7%`, `$0.03620`, `-19.8%` spend)**

### Paired Outcomes Across All 3 Arms

| Model | Arm | Passes | Marks (`10` tasks) | vs `direct` (`+G / -L`) | vs `advice` (`+G / -L`) | Cutoffs | Mean Latency | Total USD | Cost / Pass | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` | `0/10` | `FFFFFFFFFF` | — | — | `0` | `19.06s` | `$0.00738` | `n/a` (`0` pass) | — |
| `tencent/hy4.1-flash` | `compressed-chunk-bitmap-advice` | `1/10` | `FFPFFFFFFF` | `+1 / -0` | — | `0` | `16.23s` | `$0.00636` | `$0.006360` | — |
| `tencent/hy4.1-flash` | `lemire-roaring-chunk-containers` | **`5/10`** | `PFPFFPFFPP` | **`+5 / -0`** | **`+4 / -0`** | `0` | **`15.81s` (`-17.0%`)** | **`$0.00626` (`-15.2%`)** | `$0.001252` | **`hold`** |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` | `1/10` | `FFFFPFFFFF` | — | — | `0` | `27.65s` | `$0.00871` | `$0.008711` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `compressed-chunk-bitmap-advice` | **`7/10`** | `PFPFPPPPFP` | **`+6 / -0`** | — | `0` | **`23.82s` (`-13.9%`)** | **`$0.00826` (`-5.1%`)** | **`$0.001181` (`0.14x`)** | — |
| `deepseek/deepseek-v4.1-flash-1214` | `lemire-roaring-chunk-containers` | `4/10` | `FPFFPFPPFF` | `+3 / -0` | `+1 / -4` | `0` | `27.19s` | `$0.00934` | `$0.002336` (`0.27x`) | **`hold`** |
| `mistralai/mistral-5-nano` | `direct` | `7/10` | `PCPPFCPPPP` | — | — | `2` | `78.80s` | `$0.02904` | `$0.004148` | — |
| `mistralai/mistral-5-nano` | `compressed-chunk-bitmap-advice` | **`9/10`** | `PPPPPFPPPP` | **`+2 / -0`** | — | **`0`** | `63.89s` (`-18.9%`) | `$0.02417` (`-16.7%`) | `$0.002686` (`0.65x`) | — |
| `mistralai/mistral-5-nano` | `lemire-roaring-chunk-containers` | `8/10` | `PPPPPFPFPP` | `+2 / -1` | `+0 / -1` | **`0`** | **`54.69s` (`-30.6%`)** | **`$0.02060` (`-29.1%`)** | **`$0.002575` (`0.62x`)** | **`hold`** |

### 3-Gate Roaring Hybrid Bitmap First-Failure Categories

| Model | Arm | Pass (`g1..g3`) | `u32_or_bit31_rank` (`g1`) | `memory_crossover` (`g2`) | `missing_demotion` (`g3`) | `timeout_or_throw` | `cutoff` |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` | `0` | `4` | `1` | `0` | `5` (`4` timeouts) | `0` |
| `tencent/hy4.1-flash` | `compressed-chunk-bitmap-advice` | `1` | `2` | `5` | `0` | `2` | `0` |
| `tencent/hy4.1-flash` | `lemire-roaring-chunk-containers` | **`5`** | **`0`** (`10/10` `g1`) | **`0`** (`10/10` `g2`) | `0` | `5` (`g3` throws) | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` | `1` | `1` | `8` | `0` | `0` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `compressed-chunk-bitmap-advice` | **`7`** | `1` | `1` | `1` | `0` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `lemire-roaring-chunk-containers` | `4` | **`0`** (`10/10` `g1`) | **`0`** (`10/10` `g2`) | `6` (`g3`) | `0` | `0` |
| `mistralai/mistral-5-nano` | `direct` | `7` | `1` | `0` | `0` | `0` | `2` |
| `mistralai/mistral-5-nano` | `compressed-chunk-bitmap-advice` | **`9`** | **`0`** | `0` | `1` | `0` | **`0`** |
| `mistralai/mistral-5-nano` | `lemire-roaring-chunk-containers` | `8` | `2` | `0` | **`0`** | `0` | **`0`** |

## Limitations

The recorded scores use the original grader. Gate 2 imposed extra minimum sizes of 1,500 and 16,384 bytes. Gate 3 used difference or XOR with a subset, which yields the same result for both operations. It never exercised intersection or union. A pass could miss broken set algebra and a compact implementation could fail. The effect on scores is unknown because the repository omits the original replies.

The current offline grader checks the specified ceilings on nonempty storage and exercises both binary methods with partially overlapping sets. All three original hold decisions stand pending fresh validation.

- Single repeat (`repeats: 1`) across 10 two-container (`Uint16Array` + `Uint32Array(2048)`) Roaring bitmap tasks; does not evaluate Lemire's later third Run-Container extension (*Roaring+Run*), and `tencent/hy4.1-flash`'s `0/10` `direct` baseline leaves `controlCost` undefined under `assessModels`.

## Offline Verification

```bash
node research/interventions/roaring-hybrid-bitmap-containers/check.mjs
node research/interventions/roaring-hybrid-bitmap-containers/analyze.mjs
node research/trials/registry.mjs
```
