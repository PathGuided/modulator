# Kung-Cahill Read-Set & Predicate-Scan `rw`-Antidependency Validation (`cahill-ssi-rw-antidependency`)

## 1. What failure did you observe, and where is the evidence?

When coding agents implement transactional MVCC coordinators and domain stores (`begin() -> read/query/write -> commit()/abort()`), two concurrent transactions $T_1, T_2$ opened against the same committed snapshot $v_0$ routinely write to **100% disjoint primary keys** ($\text{WriteSet}(T_1) \cap \text{WriteSet}(T_2) = \emptyset$) while invalidating each other's read assumptions—for example, two doctors going off-call across disjoint shift keys, debits across disjoint checking/savings sub-accounts, overlapping room interval bookings under distinct UUIDs, or cycle-forming edges `A -> B` and `C -> A` added concurrently to a DAG. Unguided models and generic serializability prose reminders exhibit three distinct failure modes:

1. **Write-Write (`ww`-only) Snapshot Isolation Escapes (Write Skew & Predicate Phantoms):** Validating only `tx.writeSet` against `committedKeyVersion` (or forgetting to record **absent-key point lookups** returning `null`) lets both $T_1$ and $T_2$ commit, violating cross-key and range/graph invariants.
2. **Coarse Global or Partition-Lock Over-Aborts:** Rejecting `commit(tx)` whenever `globalVersion !== tx.startVersion` (or bumping a coarse per-ward/per-room/per-workspace counter) aborts 100% of genuinely non-conflicting concurrent transactions within the same tenant or room.
3. **Own-write self-conflict.** Comparing a query that includes local writes with a committed view that excludes them can cause a transaction to reject its own changes. The trial prompt excluded local writes on both sides, which misses some graph conflicts.

- **Benchmark evidence (`trials/hy41-deepseek-retained/`):** On `tencent/hy4.1-flash`, both `direct` and matched-attention `serializable-isolation-advice` stalled at **`5/10` (`50%`)** across 10 disjoint MVCC domain stores (`4` write-skew escapes, `2` coarse-lock false aborts, `2` snapshot/forwarding bugs, `2` runtime throws across the two control arms). On `deepseek/deepseek-v4.1-flash-1214`, `serializable-isolation-advice` regressed below `direct` (`9/10 -> 8/10`) by introducing a coarse-lock false abort on `dag-workflow-cycle-editor`.

## 2. Which concept might explain the failure?

In **[H. T. Kung & John T. Robinson (1981), *"On Optimistic Methods for Concurrency Control"*, *ACM Transactions on Database Systems* 6(2), 213–226](https://doi.org/10.1145/319566.319567)** and **[Michael J. Cahill, Uwe Röhm & Alan D. Fekete (2008), *"Serializable Isolation for Snapshot Databases"*, *ACM SIGMOD Best Paper*, 729–738](https://doi.org/10.1145/1376616.1376690)**, every non-serializable Snapshot Isolation execution contains a **read-write (`rw`) antidependency** where a concurrent transaction $T_2$ commits an overwrite, insertion, or deletion that changes the value of a key or predicate read by $T_1$ at $T_1.\text{startCommitSeq}$.

- **Evidence from the four gates.** All 10 reference stores pass the recorded schedules. All 10 write-only decoys fail Gates 2 and 3, and all 10 coarse-lock decoys fail Gate 4. These examples cover specific conflicts. They leave open whether a candidate handles every serializable schedule.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

At single-turn synthesis time (`temperature: 0.2`, `maxTokens: 24000`, fenced `js` output), the 10 domain-store contracts, model pins, and the blind 4-gate single-realm `node:vm` verifier (`timeout: 450 ms` — Gate 1 Snapshot & Own-Write Forwarding, Gate 2 Disjoint-Key & Absent-Key Write Skew Rejection, Gate 3 Predicate Phantom Skew Rejection, Gate 4 Intra-Partition & Cross-Partition Concurrency Non-Interference) stay 100% fixed across three arms:

1. **`direct` (`primary[0]` baseline):** Exact MVCC domain-store API and serializability/concurrency contract.
2. **`serializable-isolation-advice` (matched-attention active control):** Appends a prose reminder to preserve all domain invariants without write-skew, phantom double-bookings, or lost updates while allowing independent non-conflicting transactions to commit concurrently.
3. **`kung-cahill-rw-ssi-validator` (`primary[1]` treatment):** Appends the explicit Kung-Robinson / Cahill commit validation architecture: (1) `committedRecords` + per-key `committedKeyVersion`, (2) per-tx `writeOverlay` over `startSnapshot`, `readSet` recording every point lookup *including absent keys*, and `predicateScans` recording `{ evalOnMap, snapshotDigest: evalOnMap(tx.startSnapshot) }` (preventing own-write self-conflicts), and (3) `commit(tx)` aborting iff any key in `readSet ∪ writeOverlay.keys()` has `committedKeyVersion > startCommitSeq` or any `evalOnMap(committedRecords) !== snapshotDigest`, stamping `committedKeyVersion` *only* for `writeOverlay` keys.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Results on the recorded schedules.** The validator prompt passed all four gates on 20/20 retained assignments. HY4.1 Flash improved from 5/10 with either control to 10/10 (advance). DeepSeek V4.1 rose from 9/10 direct and 8/10 with advice to 10/10 (hold). Cost and elapsed time fell relative to direct on both models.
- **Read-only workloads.** Eager validation can abort a long analytical query when concurrent updates change its result. The study did not evaluate safe read-only snapshots.

---

## Empirical Results

### Trial Accounting (`$0.136206 / $0.140000` budget cap)

- **`trials/write-skew-and-phantom-serialization/` (`incomplete`):** Prospective 90-cell schedule (`seed: 2026122632`, `planHash: 3c15cd2b4a1d91c2e831a5141fdb9118d964a9cad35c51d476d690fbcbcbb7c0`, `budgetUsd: 0.14`). Pre-call budget enforcement halted dispatch cleanly at **`82/90` assignments (`knownUsd: $0.136206`, `unknownCharges: 0`)** after 100% completion of `tencent/hy4.1-flash` (`30/30`, `$0.007293`) and `deepseek/deepseek-v4.1-flash-1214` (`30/30`, `$0.088588`). In the partial `mistralai/mistral-5-nano` block (`22/30`, `$0.040325`, excluded unscored), Mistral hit `7` 24,000-token reasoning cutoffs across `direct` (`4/8`) and `serializable-isolation-advice` (`3/6`) (`$0.00290` each) vs `0/8` cutoffs on `kung-cahill-rw-ssi-validator` (`$0.00058/call`).
- **`trials/hy41-deepseek-retained/` (`retrospective`, `newUsd: 0`):** Scores the two 100%-complete 30-job route blocks (`60/60` paired assignments, `retainedUsd: $0.095880`, `planHash: 0171718c6480eea206a10d75a309063a3a93660f869e9fc76773cc0d52b876fd`).

### Paired Scorecard & 4-Gate Fault Breakdown (`hy41-deepseek-retained`)

| Model (Pinned Route) | Arm | Passes | Marks (`10` tasks) | Write Skew | Coarse Lock | Snapshot Bug | Throws | Cutoffs | Cost (USD) | Mean Latency | Cost / Pass | Verdict (vs `direct`) |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `direct` (`primary[0]`) | `5/10` | `FFPFFPPPPF` | `2` | `1` | `0` | `2` | `0` | `$0.00239` | `7.90s` | `$0.00048` | control |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `serializable-isolation-advice` | `5/10` | `PFFFFPPPPF` | `2` | `1` | `2` | `0` | `0` | `$0.00278` | `8.54s` | `$0.00056` | `+0` net |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `kung-cahill-rw-ssi-validator` (`primary[1]`) | **`10/10`** | `PPPPPPPPPP` | **`0`** | **`0`** | **`0`** | **`0`** | **`0`** | **`$0.00213`** | **`5.44s`** | **`$0.00021`** (`0.45x`) | **`advance`** (`+5` valid, `0` losses) |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `low`) | `direct` (`primary[0]`) | `9/10` | `PPCPPPPPPP` | `0` | `0` | `0` | `0` | `1` | `$0.03441` | `141.12s` | `$0.00382` | control |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `low`) | `serializable-isolation-advice` | `8/10` | `PPPFPPCPPP` | `0` | `1` | `0` | `0` | `1` | `$0.03302` | `134.71s` | `$0.00413` | `-1` loss |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `low`) | `kung-cahill-rw-ssi-validator` (`primary[1]`) | **`10/10`** | `PPPPPPPPPP` | **`0`** | **`0`** | **`0`** | **`0`** | **`0`** | **`$0.02116`** (`-38.5%`) | **`70.85s`** (`-49.8%`) | **`$0.00212`** (`0.55x`) | **`hold`** (ceiling; `+2` vs `advice`) |

### What the four gates miss

In an empty workspace, two transactions buffer A→B and B→A respectively. Both then read `hasPath(A, A) === false`. In either serial order the second transaction would see a cycle. The prompt compares only the base graphs, each of which still lacks a cycle, so both commits can succeed. The recorded absent-key examples also commit the reader of the missing key first. A candidate can reject the second commit by tracking only existing keys.

The corrected offline reference replays each predicate with the writes visible when the query ran. [The reference checks](./check.mjs) cover that cycle and a second schedule where both transactions read missing edges. These checks were added after the trial. The original prompts, four grading gates and recorded scores are unchanged.

### Limitations

- In-memory single-process MVCC transaction coordinators (`repeats: 1`, `10` domain stores); distributed two-phase commit (`2PC`) clock-skew anomalies and read-only snapshot bypasses are not evaluated here.
- `mistralai/mistral-5-nano` (`22/30` jobs before the `$0.14` pre-call budget guard) was excluded unscored under the hard `$0.14` study budget cap.

### Offline Reproduction

```sh
node research/interventions/cahill-ssi-rw-antidependency/check.mjs
node research/interventions/cahill-ssi-rw-antidependency/analyze.mjs
node research/trials/registry.mjs
```
