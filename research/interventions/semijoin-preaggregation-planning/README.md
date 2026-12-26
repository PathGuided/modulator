# Bernstein-Chiu semijoin reduction and Yan-Larson eager pre-aggregation planning

When synthesizing multi-table analytical, financial reconciliation, and cost-attribution engines across 1:N sibling child tables, positive/negative existence filters, and M:N basis-point attribution bridges, unguided builds fail on two orthogonal relational traps: (1) **multi-grain fan-out and anti-semijoin errors** (multiplying parent fees or sibling child totals across `m × k` child combinations, double-counting split M:N bridge rows, or failing to exclude an entity when one historical block row is resolved while another remains active), and (2) **$O(N \cdot M)$ nested array scans** (`.filter()`, `.find()`, `.some()` inside loops that pass small fixtures in 1 ms but time out across tens of thousands of rows). In our disjoint 2-task V3 scratch calibration probe (`ResearchGrantReconciler` and `FleetZoneReconciler`, 18 calls across `tencent/hy4.1-flash`, `deepseek/deepseek-v4.1-flash-1214`, and `mistralai/mistral-5-nano`), unguided `direct` synthesis passed `3/6` cells (50.0%, `0` cutoffs), failing both quadratic scale timeouts (`HY4.1 Flash` and `Mistral 5 Nano`) and multi-grain exactness (`Mistral 5 Nano`), while `eager-preagg-hash-semijoin` passed `5/6` (83.3%, `0` cutoffs).

Database query optimization separates these concerns via **semijoin/anti-semijoin key reduction** ($R \ltimes S^+$, $R \triangleright S^-$) and **eager Group-By pushdown** before multi-child equi-joins ([Philip A. Bernstein & Dah-Ming Chiu, *Using Semi-Joins to Solve Relational Queries*, Journal of the ACM 1981](https://doi.org/10.1145/322234.322238); [Weipeng P. Yan & Per-Åke Larson, *Eager Aggregation and Lazy Aggregation*, VLDB 1995](https://dl.acm.org/doi/10.5555/645921.673157)). Whereas [Codd 3NF state normalization](../codd-normalization-state/README.md) tested replacing cached counters in small brownfield modules ($N \le 100$) with dynamic read projections—and noted that naive $O(N)$ per-read scans break down at $N \ge 10^4$—semijoin pre-aggregation compiles each child collection independently into $O(1)$-lookup grain-aligned hash aggregates in linear $O(N + M)$ time with zero $m \times k$ tuple materialization. That algebraic decomposition only works when child aggregates are decomposable by parent key; it **reverses** on **non-decomposable cross-child predicates** (such as counting `(lineItem, shipment)` pairs where `shipment.shippedAt <= lineItem.promisedBy + 24h && shipment.warehouse === lineItem.originWarehouse`), where pre-aggregating each child table independently before joining destroys tuple-pair correlation.

In [`trials/fanout-safe-linear-relational-joins`](trials/fanout-safe-linear-relational-joins/plan.json), all three lower-cost pinned OpenRouter routes (`tencent/hy4.1-flash`, `deepseek/deepseek-v4.1-flash-1214`, and `mistralai/mistral-5-nano`) receive the identical ten 8-table CDC reconciliation specifications ([`tasks-part1.mjs`](tasks-part1.mjs), [`tasks-part2.mjs`](tasks-part2.mjs)), single-realm `node:vm` two-gate grader ([`tasks.mjs`](tasks.mjs)), `temperature: 0`, `maxTokens: 24000`, minimum supported reasoning effort (`none` on HY4.1 Flash and DeepSeek V4.1; `minimal` on Mistral 5 Nano), and fenced JavaScript output contract. Only the architectural guidance appended to the specification changes:

- `direct` (`primary[0]` control): implement `class <Reconciler>` directly from the specification.
- `query-correctness-scale-advice` (matched-attention prose control): reminds the model to ensure accurate totals when parents have zero or multiple child records across several tables without double-counting or missing unmatched parents, and to keep performance fast on tens of thousands of rows.
- `eager-preagg-hash-semijoin` (`primary[1]` candidate): prescribes a three-stage relational execution plan—(1) one-pass constructor CDC max-`seq` compaction into `Map<PrimaryId, LatestRow>`, (2) $O(N)$ positive-semijoin and anti-semijoin `Set` gates forbidding `.filter()` / `.find()` / `.some()` inside loops, and (3) grain-by-grain eager pre-aggregation (`Leaf → Mid → nested Map<MidId, Map<RootId, SummedBps>> → Root + Root Side-Table`).

We predicted `eager-preagg-hash-semijoin` would increase dual-gate (`FanOutExactness ∧ LinearScaleGate`) pass rates by `>= 2` net valid tasks per model over `direct` (`maxLosses: 1`, `maxCostPerPassRatio: 1.35`) while remaining non-inferior to `query-correctness-scale-advice`.

## Results

**Hold all three routes pending replication.** The [plan](trials/fanout-safe-linear-relational-joins/plan.json) requires eight queries within 220 ms. The original grader allowed 1,400 ms for construction, queries and serialization over 38,600 rows. The [offline grader](tasks.mjs) now enforces 220 ms on the reference implementations and negative controls. This correction cannot retroactively rescore the recorded submissions. The [observations](trials/fanout-safe-linear-relational-joins/observations.json) record call durations and gate outcomes but omit the individual scale timings and submissions needed to check the 220 ms limit. The table describes the recorded marks. The numerical assessment in [result.json](trials/fanout-safe-linear-relational-joins/result.json) uses those marks, so even a `promising` assessment cannot support advancement.

The 90 calls cost **$0.039005** against a $0.14 budget. None ended in a length cutoff or an invalid submission.

| Model (pinned provider) | `direct` (`Exact / Scale`) | `query-correctness-scale-advice` (`Exact / Scale`) | `eager-preagg-hash-semijoin` (`Exact / Scale`) | Primary Δ (`vs direct`) | `.filter/.find/.some` (`dir / adv / sj`) | Cost / pass (`dir → sj`) | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | ---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **2/10** (`2 / 2`, $0.0029) | **2/10** (`2 / 2`, $0.0031) | **2/10** (`2 / 2`, $0.0030) | 0 gains, 0 losses | `9 / 0 / 0` | **$0.00144** → $0.00148 (+2.6%) | `hold` |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | 1/10 (`1 / 1`, $0.0044) | **3/10** (`3 / 3`, $0.0050) | **3/10** (`3 / 3`, $0.0044) | **+2 valid, 0 losses** | `8 / 0 / 0` | $0.00439 → **$0.00146** (−66.8%) | `hold` |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | 1/10 (`2 / 1`, $0.0044) | **3/10** (`3 / 3`, $0.0066) | 2/10 (`2 / 2`, $0.0053) | +1 valid, 0 losses (−1 vs `advice`) | `8 / 6 / 0` | $0.00440 → **$0.00266** (−39.7%) | `hold` |
| **Pooled (30/arm)** | 4/30 (`5 / 4`, $0.0117) | **8/30** (`8 / 8`, $0.0147) | 7/30 (`7 / 7`, $0.0126) | +3 valid, 0 losses | `25 / 6 / 0` | — | — |

### What the observations show

- On DeepSeek V4.1, the candidate passed the same three tasks as advice and two more than direct. Its recorded cost per pass was 0.33 times the direct cost. A replication must establish whether those gains survive the registered time limit.
- The grader found `.filter()`, `.find()` or `.some()` patterns in 25/30 direct builds, 6/30 advice builds and 0/30 candidate builds. The pattern does not establish loop nesting. Scale failures can reflect a wrong answer, an exception or a timeout. The recorded failure labels cannot distinguish these causes.
- Total output tokens fell from advice to candidate on every route, from 19,664 to 17,535 on HY4.1 Flash, 20,612 to 16,750 on DeepSeek V4.1 and 51,744 to 39,491 on Mistral 5 Nano.

### Output ambiguity and replication

All 19 passes came from the three tasks with `unique*` fields (merchant payouts 7/9, campaign returns 8/9 and pipeline compute 4/9). The remaining seven tasks had no passes in 63 attempts. The prompts ask for a union of IDs without specifying the output type. The [oracle](oracle-kernel.mjs) returns an integer count. A collection of the right IDs would fail strict comparison.

An exploratory analysis considered converting collections to counts. The saved data lack the returned values needed to reproduce that comparison or attribute failures to representation. A new trial should specify an integer count, enforce the 220 ms limit and retain per-cell scale timings.

## Limitations

- **Contraindicated on correlated cross-child join predicates.** Independent per-child Group-By pushdown is valid only for homomorphic aggregates grouped by parent key; queries with predicates coupling attributes of two sibling child tables (`C1.ts <= C2.ts + delta`) must join or window-index `(C1, C2)` before aggregating.
- Single-shot evaluation (`repeats: 1`) on in-memory JavaScript collections; does not measure SQL query-planner hint generation or distributed Spark/DuckDB execution plans.

## Reproduce offline

Run these commands from the repository root (no API keys or network calls required):

```sh
node research/interventions/semijoin-preaggregation-planning/check.mjs
node research/interventions/semijoin-preaggregation-planning/analyze.mjs
node research/trials/registry.mjs
```

`check.mjs` verifies all ten `OracleClass` reconcilers across exactness and 38,600-row 8-query scale gates inside a single-realm `node:vm` sandbox, verifies 20 negative-control mutants (`10 CartesianFanOutBugClass` and `10 QuadraticNestedScanBugClass`), and checks the frozen `planHash` and 90 outcomes. `analyze.mjs` verifies provider attribution, USD receipts, and paired contrasts to reproduce `result.json`.
