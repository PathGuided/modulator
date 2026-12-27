# `dijkstra-tricolor-gc-write-barrier`

## 1. What failure did you observe, and where is the evidence?

When affordable coding models build incremental reachability and garbage-collection engines—where application mutator operations (`addRef`, `removeRef`, `alloc`, `addRoot`, `setWeakEphemeron(key, value)`) interleave between bounded `gcStep(workBudget)` slices—unguided builds and generic safety reminders routinely destroy live reachable data or leak cyclic ephemerons:

1. **Black-to-White Lost-Object Corruption (`12/20` unguided Flash builds with this primary fault in our 90-cell trial):** While an incremental mark cycle is in progress, node `A` has already been scanned (`BLACK`), node `B` is queued (`GREY`), and child `C` (`B -> C`) is still unvisited (`WHITE`). When the mutator relinks `addRef(A, C); removeRef(B, C)` between GC slices, `B` no longer reaches `C` and `A` will not be rescanned. Without a mutator write barrier, the sweep slice frees live reachable object `C`. On `deepseek/deepseek-v4.1-flash-1214`, `9/10` unguided `direct` builds and `7/10` `incremental-liveness-safety-advice` builds recorded `black_to_white_lost_object` as the first fault. On `tencent/hy4.1-flash`, `3/10` `direct` builds and `3/10` `advice` builds recorded the same primary fault.
2. **CoT Exhaustion Under Unstructured Safety Warnings (`6/10` cutoffs on `mistralai/mistral-5-nano`):** Warning a reasoning model *"never free any object reachable from current roots even when references move or new objects are allocated mid-collection"* without giving the tri-color state invariant tripled `mistral-5-nano` `minimal`-reasoning 24k token cutoffs from `2/10` (`direct`) to `6/10` (`incremental-liveness-safety-advice`), dropping pass rate from `8/10` to `4/10` while increasing spend by `+26.4%`.
3. **Ephemeron Self-Cycle Leaks & Non-Terminating Mark Loops:** Treating weak ephemeron `(key -> value)` tables as strong roots leaks detached cycles where `value` references `key`, whereas re-enqueueing non-`WHITE` nodes onto `greyQueue` loops indefinitely on cyclic object graphs.

Evidence is recorded in [`trials/incremental-write-barrier-and-ephemeron-liveness/observations.json`](trials/incremental-write-barrier-and-ephemeron-liveness/observations.json) and [`result.json`](trials/incremental-write-barrier-and-ephemeron-liveness/result.json) (`planHash: 3afdc97b68a38ae16207e3669e9bf51517a9ce72eecad1724d58fd1c33d2195e`).

## 2. Which concept might explain the failure?

- **Tri-Color Marking & Mutator Write Barriers:** Edsger W. Dijkstra, Leslie Lamport, A. J. Martin, C. S. Scholten, and E. F. M. Steffens (1978), *"On-the-Fly Garbage Collection: An Exercise in Cooperation,"* *Communications of the ACM* 21(11), pp. 966–975 ([DOI: 10.1145/359642.359655](https://doi.org/10.1145/359642.359655)), and Taiichi Yuasa (1990), *"Real-Time Garbage Collection on General-Purpose Machines,"* *Journal of Systems and Software* 11(3), pp. 181–198. The trial tests an insertion barrier that shades a white target grey when a root or strong edge is added during marking. The reference collector allocates new objects black during marking and sweeping.
- **Ephemeron Fixed-Point Closure:** Barry Hayes (1997), *"Ephemerons: A New Finalization Mechanism,"* *ACM OOPSLA '97*, pp. 176–183 ([DOI: 10.1145/263698.263733](https://doi.org/10.1145/263698.263733)). Before transitioning from `MARK` to `SWEEP`, whenever `greyQueue` empties, the collector scans active `(key, value)` ephemerons, shades `WHITE` values `GREY` for every `BLACK` key, and drains `greyQueue` again until a scan activates zero new entries.

**Analogy vs. evidence:** In programming-language runtimes, Dijkstra's invariant is a formal safety property of concurrent collectors. Whether supplying that 4-part state-machine architecture at build time eliminates lost-object bugs on single-turn LLM synthesis—and outperforms matched-attention liveness safety reminders—is an empirical question tested below across 90 paired cells.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **When:** Build-time prompt assembly (`stage: "build"`), single-turn synthesis before code emission (`0` extra LLM calls).
- **What changes across arms:**
  1. `direct` (`primary[0]`): Exact incremental `gcStep(budget)` contract, interleaved mutator methods, cyclic garbage reclamation, and weak ephemeron specification.
  2. `incremental-liveness-safety-advice` (matched-attention prose control): Appends a domain safety reminder instructing the agent never to free any object reachable from current roots when references move or new nodes are allocated mid-collection, to reclaim unreachable cycles, and to keep ephemeron values alive iff their keys are reachable.
  3. `dijkstra-tricolor-ephemeron-barrier` (`primary[1]`): Appends the explicit 4-rule Dijkstra + Hayes protocol: (1) `WHITE=0, GREY=1, BLACK=2` with `WHITE`-only `shadeGrey` enqueueing, (2) allocate new nodes as `BLACK` whenever `phase !== IDLE`, (3) mutator insertion write barrier shading `WHITE` targets `GREY` on root/edge additions during `MARK`, and (4) iterative ephemeron fixed-point drain before snapshotting `SWEEP`.
- **What stays fixed:** Identical 10 disjoint incremental collector tasks, identical 3 pinned single-provider OpenRouter endpoints (`allow_fallbacks: false`), `temperature: 0.2`, `maxTokens: 24000`, `effortOverride: 'none'` on `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214`, mandatory `minimal` on `mistralai/mistral-5-nano`, and identical 4-gate single-realm `node:vm` grading (`timeout: 1500` ms).

## 4. Prediction and nearby reversal regime

- **Prediction:** `dijkstra-tricolor-ephemeron-barrier` will eliminate `black_to_white_lost_object` failures across incremental collectors and beat both `direct` and `incremental-liveness-safety-advice`.
- **Where it causes harm (nearby reversal regime):** Short-lived batch CLI scripts or stop-the-world single-pass arenas with zero interleaved mutator turns between mark slices, where maintaining per-object tri-color fields and mutator write barriers adds needless per-edge mutation overhead (`O(E)` barrier checks) and—on verbose reasoning endpoints like `mistral-5-nano`—extra prompt structure can trigger token-budget cutoffs when unguided synthesis is already near ceiling.

---

## Trial Results: `incremental-write-barrier-and-ephemeron-liveness` (90 Cells)

- **Frozen Plan SHA-256:** `3afdc97b68a38ae16207e3669e9bf51517a9ce72eecad1724d58fd1c33d2195e`
- **Total Spend:** `$0.083996` across `90/90` cells (`budgetUsd: 0.18`)
- **Aggregate Pass Count:** `direct` **`13/30` (`43.3%`)** vs `incremental-liveness-safety-advice` **`11/30` (`36.7%`)** vs `dijkstra-tricolor-ephemeron-barrier` **`24/30` (`80.0%`, `24/27 = 88.9%` on non-cutoff completions)**

### Paired Outcomes Across All 3 Arms

| Model | Arm | Passes | Marks (`10` tasks) | vs `direct` (`+G / -L`) | vs `advice` (`+G / -L`) | Cutoffs | Mean Latency | Total USD | Cost / Pass | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` | `5/10` | `PPFFFPFPPF` | — | — | `0` | `7.37s` | `$0.00245` | `$0.000491` | — |
| `tencent/hy4.1-flash` | `incremental-liveness-safety-advice` | `6/10` | `FFPPPPFPPF` | `+3 / -2` | — | `0` | `8.31s` | `$0.00277` | `$0.000461` | — |
| `tencent/hy4.1-flash` | `dijkstra-tricolor-ephemeron-barrier` | **`8/10`** | `PPPFFPPPPP` | **`+3 / -0`** | **`+4 / -2`** | `0` | `7.72s` | `$0.00294` | **`$0.000367` (`0.75x`)** | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` | `0/10` | `FFFFFFFFFF` | — | — | `0` | `7.07s` | `$0.00323` | `null` (`0` pass) | — |
| `deepseek/deepseek-v4.1-flash-1214` | `incremental-liveness-safety-advice` | `1/10` | `PFFFFFFFFF` | `+1 / -0` | — | `0` | `7.59s` | `$0.00351` | `$0.003512` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `dijkstra-tricolor-ephemeron-barrier` | **`9/10`** | `PPFPPPPPPP` | **`+9 / -0`** | **`+8 / -0`** | `0` | `7.55s` | `$0.00416` | **`$0.000462` (`0.13x` vs adv)** | **`hold`*** |
| `mistralai/mistral-5-nano` | `direct` | `8/10` | `CPPPPPCPPP` | — | — | `2` | `52.60s` | `$0.01999` | `$0.002499` | — |
| `mistralai/mistral-5-nano` | `incremental-liveness-safety-advice` | `4/10` | `CPCCPPPCCC` | `+1 / -5` | — | `6` | `73.36s` | `$0.02527` | `$0.006317` | — |
| `mistralai/mistral-5-nano` | `dijkstra-tricolor-ephemeron-barrier` | `7/10` | `PPCCCPPPPP` | `+2 / -3` | **`+4 / -1`** | `3` | `59.06s` | `$0.01968` | `$0.002812` | **`retire`** |

*\*Note on `deepseek/deepseek-v4.1-flash-1214`: `dijkstra-tricolor-ephemeron-barrier` achieved **`0/10 -> 9/10`** (`+9` valid gains, `0` losses, paired 95% interval `[+67.4, +100]` percentage points after capping the upper bound at 100, and `0.13x` cost/pass vs `incremental-liveness-safety-advice`). Under `decisions.mjs`, because `direct` scored `0/10` (`controlCost = null`), `maxCostPerPassRatio` evaluates to `inconclusive`, so `byModel` records `hold` per registry policy pending a non-zero-baseline confirmation run.*

### First recorded fault across the four GC gates

| Model | Arm | Pass (`g1..g4`) | `black_to_white_lost` (`g2`) | `mid_alloc_swept` (`g3`) | `ephemeron_bug` (`g4`) | `cycle_or_inc_fail` (`g1`) | `gc_loop_or_throw` | `cutoff` |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` | `5` | `3` | `0` | `0` | `2` | `0` | `0` |
| `tencent/hy4.1-flash` | `incremental-liveness-safety-advice` | `6` | `3` | `0` | `1` | `0` | `0` | `0` |
| `tencent/hy4.1-flash` | `dijkstra-tricolor-ephemeron-barrier` | **`8`** | **`0`** | `0` | **`0`** | `1` | `1` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` | `0` | `9` | `0` | `0` | `1` | `0` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `incremental-liveness-safety-advice` | `1` | `7` | `0` | `0` | `1` | `1` | `0` |
| `deepseek/deepseek-v4.1-flash-1214` | `dijkstra-tricolor-ephemeron-barrier` | **`9`** | **`0`** | `0` | **`0`** | `1` | `0` | `0` |
| `mistralai/mistral-5-nano` | `direct` | `8` | `0` | `0` | `0` | `0` | `0` | `2` |
| `mistralai/mistral-5-nano` | `incremental-liveness-safety-advice` | `4` | `0` | `0` | `0` | `0` | `0` | `6` |
| `mistralai/mistral-5-nano` | `dijkstra-tricolor-ephemeron-barrier` | `7` | `0` | `0` | `0` | `0` | `0` | `3` |

Across both Flash endpoints, the barrier prompt passed **17/20** tasks, compared with **5/20** for `direct` and **7/20** for advice. Lost objects were the first recorded fault in 12/20 direct attempts, 10/20 advice attempts and 0/20 barrier attempts. Counting every failed Gate 2 check gives 13/20, 11/20 and 3/20 respectively. All three failed barrier attempts failed all four gates, so the first fault alone cannot establish whether lost objects or ephemeron leaks persisted.

## Limitations

- The gates test moving references during marking and allocating new objects during sweep. They miss a case allowed by the heap task. In the reference collector, allocate `R` then `X`, root `R`, call `gcStep(2)`, then add `X` as a root during sweep. The next `gcStep(1)` frees `X` because the root barrier runs only during marking. A passing score covers the tested interleavings only.
- Single repeat (`repeats: 1`) across 10 synthetic single-file pure-JavaScript incremental collectors (`160–240` LOC). Real multi-threaded runtimes add atomic CAS barrier synchronization not exercised in single-threaded cooperative slices.
- On `mistralai/mistral-5-nano` (where `minimal` reasoning cannot be disabled), adding architectural rules slightly increased 24k token cutoffs relative to `direct` (`2 -> 3`, though far healthier than `advice`'s `6` cutoffs), confirming modulation must remain endpoint-specific.

## Offline Verification

```bash
node research/interventions/dijkstra-tricolor-gc-write-barrier/check.mjs
node research/interventions/dijkstra-tricolor-gc-write-barrier/analyze.mjs
node research/trials/registry.mjs
```
