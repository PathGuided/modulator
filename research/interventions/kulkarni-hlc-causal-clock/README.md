# Kulkarni 4-Case Hybrid Logical Clock (`kulkarni-hlc-causal-clock`)

## 1. Observed Failure & Evidence

The plan described a peer 350 ms ahead and a local clock stepping back 500 ms. The actual schedules use peers 300–400 ms ahead and local backward steps of 20–300 ms. For example, the feature flag test receives a packet stamped 5350 at local time 5000, then writes at 4800. The probes target three kinds of errors.

1. **Artificial Physical-Time Runaway (`lastMs = Math.max(nowMs, lastMs + 1)`):** Incrementing the physical millisecond timestamp `+1` on every tie pushes a `4,000`-event 1ms burst `+3,999ms` into the artificial future, hiding committed burst writes from `snapshotAtPhysicalMs(nowMs)` and breaking physical TTLs and activation windows.
2. **Causality inversion.** A local write at 4800 can lose to its causal predecessor at 5350 if the receiver uses only wall time. Resetting the logical counter on a tie can also reverse the order of related writes.
3. **Non-Atomic or Missing Future-Poisoning Guard:** Accepting a rogue peer message (`m.pt > nowMs + maxDriftMs`)—or failing midway through a batch—permanently pins the replica's monotonic clock ceiling into the distant future.

## 2. Explaining Concept & Source

- **Sources:**
  - Leslie Lamport (1978), *"Time, Clocks, and the Ordering of Events in a Distributed System"*, *Communications of the ACM*, 21(7), 558–565.
  - Sandeep S. Kulkarni, Murat Demirbas, Deepak Madeppa, Bharadwaj Avva, & Marcelo Leone (2014), *"Logical Physical Clocks and Consistent Snapshots in Globally Distributed Databases"*, *18th International Conference on Principles of Distributed Systems (OPODIS)*, LNCS 8878, 17–32.
- **Analogy vs. Evidence:** Kulkarni et al. prove that separating the physical millisecond ceiling `pt = max(prevPt, m.pt, nowMs)` from a bounded sub-millisecond logical counter `lc` updated via an exhaustive 4-case ceiling partition (`prevPt === m.pt === nextPt`, `prevPt === nextPt`, `m.pt === nextPt`, `nowMs === nextPt`) guarantees both strict Lamport happens-before ordering (`e -> f => hlc(e) < hlc(f)`) and zero artificial physical runaway (`pt <= max(seenValidPhysicalClocks)`), so every `pt <= cutoffMs` cut forms a causally consistent global snapshot without coordination. Whether injecting this 4-case `(pt, lc, nodeId)` algebra and pre-mutation batch drift shield improves single-turn synthesis over matched clock-skew causality advice is tested empirically in [`trials/hybrid-logical-clock-skew-and-causality/`](trials/hybrid-logical-clock-skew-and-causality/).

## 3. Exact Intervention & Fixed Controls

- **What changes and when:** At single-turn implementation prompt assembly for distributed causal-time and MVCC replication modules, `kulkarni-hlc-four-case` appends Kulkarni et al.'s explicit `(pt, lc, nodeId)` separation rule, local update rule, pre-mutation atomic drift shield, and 4-case remote receive partition.
- **Active control (`clock-skew-causality-advice`):** Appends a matched-attention prose reminder to preserve happens-before ordering under ahead peers and NTP backward jumps, prevent same-millisecond bursts from inflating physical timestamps, and reject excessive clock drift before mutating state.
- **What stays fixed:** Identical 10 task specifications, 3 lower-cost pinned OpenRouter provider routes (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor` with `allow_fallbacks: false`), reasoning effort settings (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; mandatory `minimal` on Mistral 5 Nano), `temperature: 0.2`, `max_tokens: 24000`, and a blind 4-probe `node:vm` verifier.

## 4. Predictions & Nearby Reversal Regime

- **Prediction:** `kulkarni-hlc-four-case` will eliminate artificial `lastMs + 1` physical burst drift and ahead-peer causality inversions, while compressing reasoning search on distributed clock tasks.
- **Nearby Reversal / Harm Regime (Mattern 1989 / Kulkarni Theorem 1 Boundary):** Exact **concurrent conflict vs. causal-independence detection** (`did A happen-before B, or are A and B truly concurrent A || B?`). Like Lamport scalar clocks, $O(1)$-sized HLC satisfies one-way implication (`A -> B => hlc(A) < hlc(B)`) **without the converse** (`hlc(A) < hlc(B)` does *not* imply `A -> B`). Detecting true concurrency (`A || B`, e.g. to surface multi-value sibling conflicts rather than collapsing via LWW) requires $O(N)$-sized Fidge/Mattern Vector Clocks (`Mattern 1989`) rather than HLC alone.

---

## Trial Results: `hybrid-logical-clock-skew-and-causality`

- **Pre-registered `planHash`:** `99d92d60aae670eebbd6c8e648d511095ed314563acc700e6b747c833c594136`
- **Cells & Spend:** `90` single-turn synthesis calls (`3` models × `3` arms × `10` tasks; `2` cutoffs on `clock-skew-causality-advice`, `0` cutoffs on `kulkarni-hlc-four-case`), total spend **`$0.052154`** (`budgetUsd: 0.14`).

### Paired Per-Model Scorecard (`primary: ["direct", "kulkarni-hlc-four-case"]`)

| Model (Pinned Provider) | `direct` Passes (`$/pass`) | `clock-skew-causality-advice` Passes (`$/pass`) | `kulkarni-hlc-four-case` Passes (`$/pass`) | Paired vs `direct` (`G/L`, Net, Cost Ratio) | Paired vs Advice (`G/L`, Net) | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `6/10` (`$0.000332`) | `7/10` (`$0.000319`) | **`7/10`** (`$0.000281`) | `2G / 1L` (`+1`, **`0.85x`**) | `3G / 3L` (`0`) | **`hold`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `8/10` (`$0.000283`) | `7/10` (`$0.000392`) | `7/10` (`$0.000401`) | `0G / 1L` (`-1`, `1.42x`) | `2G / 2L` (`0`) | **`retire`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `4/10` (`$0.003306`) | `3/10` (`$0.005584`, `2` cutoffs) | **`5/10`** (`$0.001633`, `0` cutoffs) | `4G / 3L` (`+1`, **`0.49x`**) | `3G / 1L` (`+2`, **`0.29x`**) | **`retire`** |
| **Aggregate (`30` cells / arm)** | **`18/30` (`60.0%`)** | **`17/30` (`56.7%`)** | **`19/30` (`63.3%`)** | **`6G / 5L` (`+1` net)** | **`8G / 6L` (`+2` net)** | **1 `hold`, 2 `retire`** |

Against advice, Mistral gained two passes from functional failures and one from a length cutoff on the KV watermark task. The scorecard counts all three. The saved analysis separates `validGainsVsAdvice` (functional failures only) from `allGainsVsAdvice` (all non-passes). The primary comparison against direct is unchanged.

### Mechanistic Hazard Breakdown (`30` Submissions per Arm)

| Failure Mode (First Failing Probe) | `direct` | `clock-skew-causality-advice` | `kulkarni-hlc-four-case` | Mechanistic Notes |
| --- | --- | --- | --- | --- |
| Probe 1, burst or snapshot failure | 3 | 1 | 5 | Includes missing stamp fields. Timeouts are counted separately. |
| Probe 2, ahead peer and local clock rollback | 3/21 | 3/20 | 0/19 | Denominators count submissions that reached this probe. |
| Probe 3, tie ordering or exact counter updates | 0/18 | 0/17 | 0/19 | Trace, ledger and telemetry check all four counter cases. |
| Probe 4, future clock drift | 0/18 | 0/17 | 0/19 | Only submissions passing the first three probes reached this check. |
| Timeouts and length cutoffs | 6 + 0 | 7 + 2 | 6 + 0 | All timeouts occurred during the first probe. |

### Key Scientific Insights

1. **Probe coverage limits the causality result.** The grader stops at the first failure. Five first-probe failures and six timeouts kept 11 HLC submissions from reaching Probe 2. Of the three direct failures there, only the Tencent ledger task passed with HLC. Both feature flag submissions failed earlier with HLC, leaving their causality behavior unknown.
   - On the two Flash routes, Probe 2 failed for 3/17 direct, 3/17 advice and 0/14 HLC submissions that reached it. On the three tasks with fully specified stamps (trace, ledger and telemetry), Tencent passed 1/3 direct, 1/3 advice and 3/3 with HLC.
   - The original audit attributed five Flash burst failures to using `pt` in place of the required `physicalMs` field. The stored observations contain the probe category alone, so they cannot independently confirm that diagnosis. A follow-up could use schema-neutral placeholders in the prompt.

2. **`45%–58%` Reasoning-Token Compression & Cutoff Elimination on `Mistral 5 Nano`:**
   - When `Mistral 5 Nano` (`minimal` mandatory reasoning) tried to derive causal-physical clock invariants under `clock-skew-causality-advice`, reasoning tokens bloated to **`130,140`** (`2/10` `24,000`-token cutoffs, `$0.005584/pass`). Supplying Kulkarni's 4-case HLC invariant cut reasoning tokens by **`58%` (`130,140 -> 54,829`, `-45%` vs `direct`'s `99,863`)**, eliminated all cutoffs (`2 -> 0`), halved cost per pass (**`$0.003306 -> $0.001633`, `0.49x`**), and lifted passes `4/10 -> 5/10` (`3/10` on advice), though `3` paired losses under `400ms` wall-clock timeout jitter triggered an honest `retire` under `maxLosses: 1`.

### Limitations & Offline Reproduction

- **Limitations:** `vm.runInContext(..., { timeout: 400 })` measures wall-clock time rather than isolate CPU time; under heavy multi-process machine load (`load average ~34–43`), `4,000`-event burst probes straddled the `400ms` wall-clock ceiling on `Mistral 5 Nano`'s shuffled block even for `O(N)` implementations (~`9–35ms` isolated execution time). Future non-complexity behavioral graders should use `>= 1,500ms` infinite-loop timeouts so OS scheduler contention cannot induce spurious timeout churn.
- **Offline Verification:**
  ```bash
  node research/interventions/kulkarni-hlc-causal-clock/check.mjs
  node research/interventions/kulkarni-hlc-causal-clock/analyze.mjs
  ```
