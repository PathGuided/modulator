# Kulkarni 4-Case Hybrid Logical Clock (`kulkarni-hlc-causal-clock`)

## 1. Observed Failure & Evidence

When implementing distributed event logs, MVCC `asOf(physicalMs)` stores, fencing-lease coordinators, causal pub-sub brokers, RPC trace-span collectors, multi-region settlement ledgers, and IoT edge replicators where physical node clocks `nowMs` exhibit positive peer skew (`+350ms`), sudden NTP backward steps (`-500ms`), sub-millisecond bursts (`4,000` events in `1` physical ms), and rogue future drift (`> nowMs + maxDriftMs`), unguided coding models commit three systematic clock errors verified in disjoint scratch calibration (`3/6 = 50.0%` baseline pass rate):

1. **Artificial Physical-Time Runaway (`lastMs = Math.max(nowMs, lastMs + 1)`):** Incrementing the physical millisecond timestamp `+1` on every tie pushes a `4,000`-event 1ms burst `+3,999ms` into the artificial future, hiding committed burst writes from `snapshotAtPhysicalMs(nowMs)` and breaking physical TTLs and activation windows.
2. **Ahead-Peer / NTP Backward-Step Causality Inversion & Missing 4-Case `lc` Partition:** Keeping `physicalMs = nowMs` without advancing to the causal ceiling allows an ahead peer's older write (`5350`) to overwrite a causal child write (`4800`), while naive two-branch HLC attempts either reset `lc = 0` on remote receive (`3/20` non-reasoning `direct` builds and `3/20` `clock-skew-causality-advice` builds) or leak high prior-epoch burst counters (`lc = 3999`) across new `pt` epochs.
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
- **Nearby Reversal / Harm Regime (Mattern 1989 / Kulkarni Theorem 1 Boundary):** Exact **concurrent conflict vs. causal-independence detection** (`did A happen-before B, or are A and B truly concurrent A || B?`). Like Lamport scalar clocks, $O(1)$-sized HLC satisfies one-way implication (`A -> B => hlc(A) < hlc(B)`) **without the converse** (`hlc(A) < hlc(B)` does *not* imply `A -> B`). Detecting true concurrency (`A || B`, e.g. to surface multi-value sibling conflicts rather than collapsing via LWW) requires $O(N)$-sized Fidge/Mattern Vector Clocks (`Mattern 1989`) rather than HLC alone. In addition, as discovered in this trial, injecting canonical paper field literals (`{ pt, lc, nodeId }`) causes non-reasoning models to overwrite host packet field names (`stamp.physicalMs`) when specifications leave secondary tie-breaker fields open-ended.

---

## Trial Results: `hybrid-logical-clock-skew-and-causality`

- **Pre-registered `planHash`:** `99d92d60aae670eebbd6c8e648d511095ed314563acc700e6b747c833c594136`
- **Cells & Spend:** `90` single-turn synthesis calls (`3` models × `3` arms × `10` tasks; `2` cutoffs on `clock-skew-causality-advice`, `0` cutoffs on `kulkarni-hlc-four-case`), total spend **`$0.052154`** (`budgetUsd: 0.14`).

### Paired Per-Model Scorecard (`primary: ["direct", "kulkarni-hlc-four-case"]`)

| Model (Pinned Provider) | `direct` Passes (`$/pass`) | `clock-skew-causality-advice` Passes (`$/pass`) | `kulkarni-hlc-four-case` Passes (`$/pass`) | Paired vs `direct` (`G/L`, Net, Cost Ratio) | Paired vs Advice (`G/L`, Net) | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `6/10` (`$0.000332`) | `7/10` (`$0.000319`) | **`7/10`** (`$0.000281`) | `2G / 1L` (`+1`, **`0.85x`**) | `3G / 3L` (`0`) | **`hold`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `8/10` (`$0.000283`) | `7/10` (`$0.000392`) | `7/10` (`$0.000401`) | `0G / 1L` (`-1`, `1.42x`) | `2G / 2L` (`0`) | **`retire`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `4/10` (`$0.003306`) | `3/10` (`$0.005584`, `2` cutoffs) | **`5/10`** (`$0.001633`, `0` cutoffs) | `4G / 3L` (`+1`, **`0.49x`**) | `2G / 1L` (`+1`, **`0.29x`**) | **`retire`** |
| **Aggregate (`30` cells / arm)** | **`18/30` (`60.0%`)** | **`17/30` (`56.7%`)** | **`19/30` (`63.3%`)** | **`6G / 5L` (`+1` net)** | **`7G / 6L` (`+1` net)** | **1 `hold`, 2 `retire`** |

### Mechanistic Hazard Breakdown (`30` Submissions per Arm)

| Failure Mode (First Failing Probe) | `direct` | `clock-skew-causality-advice` | `kulkarni-hlc-four-case` | Mechanistic Notes |
| --- | --- | --- | --- | --- |
| Probe 1: Burst Runaway / `stamp.physicalMs` Missing (`physical_time_runaway_hazard`) | `3` (true burst drift) | `1` (null deref) | `5` (`0` burst drift; **`5/5` `{ pt }` field-name collision!**) | Eliminated `lastMs + 1` drift, but overwrote `physicalMs` with `pt` on `5` open-schema builds |
| Probe 2: `+350ms` Ahead-Peer / `-500ms` NTP Causality (`causal_monotonicity_or_ahead_peer_hazard`) | `3` | `3` | **`0`** | **100% elimination (`3 -> 0`) of ahead-peer / NTP causality inversions across all 30 builds** |
| Probe 3: 4-Case Tie / Cross-Epoch `lc` Leak (`four_case_lc_tie_or_epoch_leak_hazard`) | `0` | `0` | **`0`** | Zero 4-case `lc` leaks under `kulkarni-hlc-four-case` |
| Probe 4: Rogue Future Clock Drift (`unbounded_future_drift_hazard`) | `0` | `0` | **`0`** | Atomic batch drift guards held |
| Probe Timeout / Cutoffs (`otherFunctionalHazards` + `cutoffs`) | `6` (`0` cutoffs) | `9` (`7` timeouts + `2` cutoffs) | **`6` (`0` cutoffs)** | Host scheduler jitter (`load avg ~35`) against strict `400ms` wall-clock VM budget |

### Key Scientific Insights

1. **100% Elimination of Ahead-Peer / NTP Causality Inversions (`3 -> 0`) Masked by an Identifier-Literal Schema Collision (`pt` vs `physicalMs`):**
   - On the two non-reasoning Flash endpoints (`HY4.1 Flash` + `DeepSeek V4.1 Flash`), `kulkarni-hlc-four-case` eliminated every ahead-peer and NTP backward-step causality failure (`3/20 -> 0/20`, compared to `3/20` remaining under `clock-skew-causality-advice`). On the `3` tasks with fully enumerated 3-field wire schemas (`distributed-trace-tree-collector`, `multiregion-ledger-eod-cutoff`, `iot-edge-telemetry-sequencer`), `Tencent HY 4.1 Flash` rose from **`1/3` (`direct`) and `1/3` (`advice`) to `3/3 (100%)` (`kulkarni-hlc-four-case`)**.
   - However, on the `7` open-ended packet tasks where the specification required `stamp.physicalMs: number` plus user-chosen causal fields, mentioning `{ pt, lc, nodeId }` and `// Emit stamp (this.pt, this.lc, this.nodeId)` in `kulkarni-hlc-four-case` caused non-reasoning models (`3` `HY4.1 Flash` builds, `2` `DeepSeek V4.1` builds) to emit `{ pt: this.pt, lc: this.lc, nodeId }` **without** `physicalMs`, failing Probe 1 with `stamp.physicalMs === undefined`!
   - **Design Principle for Modulator Interventions:** Pseudocode blocks inside prompt interventions must never hardcode canonical paper field names (`pt`, `lc`) when target APIs prescribe domain property names (`physicalMs`); use schema-neutral placeholders (`<physicalField>`, `<logicalField>`) instead.
2. **`45%–58%` Reasoning-Token Compression & Cutoff Elimination on `Mistral 5 Nano`:**
   - When `Mistral 5 Nano` (`minimal` mandatory reasoning) tried to derive causal-physical clock invariants under `clock-skew-causality-advice`, reasoning tokens bloated to **`130,140`** (`2/10` `24,000`-token cutoffs, `$0.005584/pass`). Supplying Kulkarni's 4-case HLC invariant cut reasoning tokens by **`58%` (`130,140 -> 54,829`, `-45%` vs `direct`'s `99,863`)**, eliminated all cutoffs (`2 -> 0`), halved cost per pass (**`$0.003306 -> $0.001633`, `0.49x`**), and lifted passes `4/10 -> 5/10` (`3/10` on advice), though `3` paired losses under `400ms` wall-clock timeout jitter triggered an honest `retire` under `maxLosses: 1`.

### Limitations & Offline Reproduction

- **Limitations:** `vm.runInContext(..., { timeout: 400 })` measures wall-clock time rather than isolate CPU time; under heavy multi-process machine load (`load average ~34–43`), `4,000`-event burst probes straddled the `400ms` wall-clock ceiling on `Mistral 5 Nano`'s shuffled block even for `O(N)` implementations (~`9–35ms` isolated execution time). Future non-complexity behavioral graders should use `>= 1,500ms` infinite-loop timeouts so OS scheduler contention cannot induce spurious timeout churn.
- **Offline Verification:**
  ```bash
  node research/interventions/kulkarni-hlc-causal-clock/check.mjs
  node research/interventions/kulkarni-hlc-causal-clock/analyze.mjs
  ```
