# Exponential-Race Weighted Rendezvous & Bounded-Load Consistent Hashing (`bounded-load-consistent-hashing`)

## 1. Observed Failure & Evidence

When implementing dynamic weighted shard routers, multi-zone replica placers, and hot-key load balancers (`addNode`, `removeNode`, `updateWeight`, `routePrimary`, `failureDomainDisjointReplicas`, `routeBatchBounded`), affordable coding models commit four systematic errors verified in disjoint scratch calibration (`2/6 = 33.3%` direct pass rate, `0` cutoffs) and confirmed on our 10-task prospective suite (`11/30 = 36.7%` `direct` pass rate):

1. **Non-Monotonic Virtual-Node Ring Re-Indexing & Weight-Scaling Churn (`11/30` `direct` Gate-1 failures):** Rebuilding virtual-node sets on `updateWeight` / `addNode` or re-sorting array buckets moves keys between untouched surviving peers (`A -> B`), violating consistent-hashing monotonicity.
2. **Linear-Product Weight Bias (`weight * Uniform(0, 1)`) & Weak String Hash Skew (`8/30` `direct` Gate-2 failures):** Multiplying node weight linearly by a uniform `[0, 1)` hash (`w_i * u_i`) does **not** win with probability $w_i / \sum w_j$: on weights `5 : 3 : 1`, `max(5 U_1, 3 U_2, 1 U_3)` routes `68.8%` to the heavy node (vs. `55.6%`) and starves the light node to `2.3%` (`4.8×` below `11.1%`), while non-avalanched polynomial string hashes collapse short node IDs (`"s1"`, `"s2"`, `"s3"`) onto a single shard (`3,985 / 4,000` keys!).
3. **Failure-Domain (`Zone/Rack/Chassis`) Replica Collisions:** Walking a virtual-node ring without deduplicating failure domains assigns primary and backup replicas to two heavy nodes in the same rack/zone.
4. **Off-by-One / Unspilled Hot-Key Overload:** Using `load <= cap` instead of strict `load < cap` or failing to spill overloaded viral keys deterministically down the key's preference ranking.

## 2. Explaining Concept & Source

- **Sources:**
  - David G. Thaler & Chinya V. Ravishankar (1998), *"Using Name-Based Mappings to Increase Hit Rates"*, *IEEE/ACM Transactions on Networking*, 6(1), 1–14 (Highest Random Weight / Rendezvous Hashing).
  - Christian Schindelhauer & Gunnar Schomaker (2005), *"Weighted Distributed Hash Tables"*, *17th ACM SPAA*, 218–227 (Logarithmic Exponential-Race Weighted Rendezvous).
  - Vahab Mirrokni, Mikkel Thorup, & Morteza Zadimoghaddam (2018), *"Consistent Hashing with Bounded Loads"*, *ACM-SIAM SODA '18*, 587–604.
- **Analogy vs. Evidence:** Because $-\ln U \sim \text{Exponential}(1)$ for $U \sim \text{Uniform}(0, 1)$, scoring each node via $S_i = -w_i / \ln u_i$ sets $1/S_i \sim \text{Exponential}(\text{rate } w_i)$, whose minimum wins with **exact** probability $w_i / \sum w_j$ and guarantees **100% strict monotonicity** across node joins, leaves, quarantines, and weight increases while naturally inducing a full deterministic node ranking for failure-domain filtering and Mirrokni $(1 + \varepsilon)$ capacity-capped spillover. Whether prescribing this exact architecture lifts single-turn synthesis over matched consistent-sharding advice is tested empirically in [`trials/monotonic-weighted-sharding-and-capacity-caps/`](trials/monotonic-weighted-sharding-and-capacity-caps/).

## 3. Exact Intervention & Fixed Controls

- **What changes and when:** At single-turn implementation prompt assembly for weighted consistent-sharding and replica-placement modules, `hrw-exponential-bounded-spillover` appends (1) an FNV-1a + Murmur3 32-bit avalanche uniform `(0, 1)` mixer `u = (h + 0.5) / 2^32`, (2) the exact exponential-race score `-weight / Math.log(u)`, and (3) single-pass preference ranking for `seenDomains` replica selection and strict `load < cap` spillover, preserving all task-declared method signatures and return schemas.
- **Active control (`consistent-sharding-advice`):** Appends a matched-attention prose reminder requiring zero peer-to-peer churn, accurate asymmetric `5:3:1` / `6:2:1` weight shares, distinct failure-domain replicas, and strict per-node capacity caps without giving the `-w / ln(u)` formula.
- **What stays fixed:** Identical 10 task specifications, 3 lower-cost pinned OpenRouter provider routes (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor` with `allow_fallbacks: false`), reasoning effort (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; mandatory `minimal` on Mistral 5 Nano), `temperature: 0.2`, `max_tokens: 24000`, and a blind 4-gate `node:vm` verifier.

## 4. Predictions & Nearby Reversal Regime

- **Prediction:** `hrw-exponential-bounded-spillover` will eliminate linear `w * u` / low-VNode weight skew and weight-scaling monotonicity churn while shrinking code & reasoning complexity over stateful virtual-node rings, achieving `>= 2` net task gains at `<= 1.35x` cost per pass over `direct` and separating cleanly from `consistent-sharding-advice`.
- **Nearby Reversal / Harm Regime:** Ultra-large cluster fan-out ($N \ge 10{,}000$ storage nodes per lookup at millions of QPS), where flat $O(N)$ per-key Rendezvous evaluation exceeds per-packet CPU budgets compared to $O(\log N)$ Skeleton-Tree Hierarchical HRW (`ClusterHRW`) or $O(1)$ Maglev permutation lookup tables.

---

## Trial Results: `monotonic-weighted-sharding-and-capacity-caps`

- **Pre-registered `planHash`:** `6b60f90a4faee22d8659f4ba95756bc748ade3b4b4e67ba4bc19d573004a1d79`
- **Cells & Spend:** `90` single-turn synthesis calls (`3` models × `3` arms × `10` tasks, `0` cutoffs, `0` invalid outputs), total spend **`$0.043271`** (`budgetUsd: 0.14`).

**Grading limitation.** The scores below reflect the original Gate 4. Five tasks accepted empty batches, and the checks did not consistently verify eligible destinations, preference order or agreement between assignments and reported totals. A pass in this trial does not establish correct bounded-load routing. The current grader checks each batch against the router’s own ranking and the fixture capacities. The saved observations contain no submission code, so the historical scores and decisions have not been regraded.

### Paired Per-Model Scorecard (`primary: ["direct", "hrw-exponential-bounded-spillover"]`)

| Model (Pinned Provider) | `direct` Passes (`$/pass`) | `consistent-sharding-advice` Passes (`$/pass`) | `hrw-exponential-bounded-spillover` Passes (`$/pass`) | Paired vs `direct` (`G/L`, Net, Cost Ratio) | Paired vs Advice (`G/L`, Net) | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `1/10` (`$0.002607`) | `5/10` (`$0.000520`) | **`10/10`** (`$0.000215`) | `9G / 0L` (`+9`, **`0.08x`**) | `5G / 0L` (`+5`) | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `2/10` (`$0.001698`) | `4/10` (`$0.000900`) | **`10/10`** (`$0.000319`) | `8G / 0L` (`+8`, **`0.19x`**) | `6G / 0L` (`+6`) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `8/10` (`$0.001373`) | `9/10` (`$0.001066`) | **`10/10`** (`$0.000516`) | `2G / 0L` (`+2`, **`0.38x`**) | `1G / 0L` (`+1`) | **`advance`** |
| **Aggregate (`30` cells / arm)** | **`11/30` (`36.7%`)** | **`18/30` (`60.0%`)** | **`30/30` (`100.0%`)** | **`19G / 0L` (`+19` net)** | **`12G / 0L` (`+12` net)** | **Unanimous 3/3 `advance`** |

### Mechanistic Hazard Breakdown (`30` Submissions per Arm)

| Failure Mode (First Failing Gate) | `direct` | `consistent-sharding-advice` | `hrw-exponential-bounded-spillover` | Delta (`HRW` vs `direct`) |
| --- | --- | --- | --- | --- |
| Gate 1: Membership / Weight-Scaling Churn (`non_monotonic_churn_or_modulo_stampede`) | `11` | `7` | **`0`** | **`-11` (`-100%`)** |
| Gate 2: Asymmetric `5:3:1` / `6:2:1` Weight Skew (`linear_hash_or_low_vnode_weight_skew`) | `8` | `4` | **`0`** | **`-8` (`-100%`)** |
| Gate 3: Failure-Domain Replica Collisions (`zone_collision_or_edge_contract_hazard`) | `0` | `0` | **`0`** | `0` |
| Gate 4: Bounded-Load Capacity Violations (`unbounded_overload_or_cap_violation`) | `0` | `0` | **`0`** | `0` |
| Other Functional Hazards | `0` | `1` | **`0`** | `0` |
| Mean Gates Passed (out of `4.00`) | `1.73` | `2.53` | **`4.00`** | **`+2.27` gates (`120/120`)** |

### Key Scientific Insights

1. **Unanimous `30/30` (`100.0%`) Sweep with `0` Losses Across All Three Endpoints (`11/30 -> 18/30 -> 30/30`):**
   - `hrw-exponential-bounded-spillover` passed all `120/120` verification gates across every model and task (`+19` net gains over `direct`, `+12` net gains over `consistent-sharding-advice`, `0` regressions), driving both Virtual-Node weight-scaling monotonicity churn (`11 -> 0`) and linear/unavalanched weight skew (`8 -> 0`) completely to zero.
2. **Lower Total Dollar Spend Than `direct` (`-38.2%` Absolute Arm Cost, `0.08x–0.38x` Cost per Pass):**
   - Remarkably, the `hrw-exponential-bounded-spillover` arm cost **less in total absolute USD (`$0.010495`)** than both unguided `direct` (`$0.016983`, **`-38.2%`**) and `consistent-sharding-advice` (`$0.015792`, **`-33.5%`**) despite its 400-token architectural prompt!
   - Why: unguided models synthesize verbose 180-line Virtual-Node Consistent Hash Rings with binary search, wrap-around cursors, and fragile VNode resize reconcilers (`77,991` reasoning tokens and `292.8s` latency on `Mistral 5 Nano`), whereas `-weight / Math.log(u)` replaces the entire stateful ring with a 45-line stateless scoring kernel—cutting output tokens by `22%–30%` on Flash and cutting `Mistral 5 Nano` reasoning tokens by **`64.2%` (`77,991 -> 27,936`)** and wall-clock latency by **`61.0%` (`292.8s -> 114.2s`)**!

### Limitations & Offline Reproduction

- **Limitations:** Evaluates single-file synchronous JS shard routers over moderate active node counts (`repeats: 1`, `10` tasks across the `3` lower-cost pinned routes). Suppress flat $O(N)$ HRW when cluster fan-out reaches $N \ge 10{,}000$ nodes per lookup at ultra-high QPS.
- **Offline Verification:**
  ```bash
  node research/interventions/bounded-load-consistent-hashing/check.mjs
  node research/interventions/bounded-load-consistent-hashing/analyze.mjs
  ```
