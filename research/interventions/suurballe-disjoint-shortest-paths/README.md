# Suurballe Disjoint Shortest-Path Augmentation (`suurballe-disjoint-shortest-paths`)

## 1. Observed Failure & Evidence

When computing minimum-total-latency active + backup **edge-disjoint** or **internal-node-disjoint** path pairs `(P_1, P_2)` in weighted networks (`N <= 4,000, M <= 15,000`), disjoint 2-task scratch calibration yielded `3/6 (50.0%)` `direct` passes (`0` cutoffs), where `Tencent HY4.1 Flash` fell into **Greedy Shortest-Then-Delete** (`Dijkstra(P_1)` $\to$ remove `P_1` $\to$ `Dijkstra(P_2)`), returning false `null` on Suurballe bridge-trap topologies (`S -> A (1), A -> B (1), B -> T (1), S -> B (4), A -> T (4)`), while `Mistral 5 Nano` failed undirected internal-node-disjoint vertex splitting (`1/2`).

However, prospective evaluation across 10 diverse survivable telecom/BGP/DWDM/HVDC/SD-WAN routing tasks (`90` paired cells) revealed a sharp bimodal split across model tiers:
1. **Non-Reasoning Capacity Floor on `Tencent HY4.1 Flash` (`0/10` `direct`):** Under `effort: none`, implementing binary-heap Dijkstra + vertex-splitting + path reconstruction in one pass exceeded single-pass bookkeeping reliability (`8/10` failed Gate 1 basic cut/disjointness soundness).
2. **Pretraining `cap/rev` Min-Cost-Flow Fluency on `DeepSeek V4.1` (`8/10` `direct`) & `Mistral 5 Nano` (`9/10` `direct`):** Both stronger endpoints **already natively synthesized 2-unit Min-Cost Max-Flow** (`cap = 1` + reverse residual `rev` edges with Johnson potentials / SPFA) on `10/10` `direct` builds (`0` Greedy bridge-trap failures on either model!).

## 2. Explaining Concept & Source

- **Sources:**
  - J. W. Suurballe (1974), *"Disjoint paths in a network"*, *Networks*, 4(2), 125–145.
  - J. W. Suurballe & R. E. Tarjan (1984), *"A quick method for finding shortest pairs of disjoint paths"*, *Networks*, 14(2), 325–336.
- **Mechanism vs. Evidence:** Suurballe's theorem proves that 2-unit minimum-cost flow reduces to two non-negative binary-heap Dijkstras via reduced costs $w'(u, v) = w(u, v) + d[u] - d[v] \ge 0$, `0`-cost reversed $P_1$ arcs, and explicit symmetric-difference arc cancellation $P_1 \oplus P_2'$. Tested prospectively in [`trials/reduced-cost-survivable-disjoint-routing/`](trials/reduced-cost-survivable-disjoint-routing/).

## 3. Exact Intervention & Fixed Controls

- **What changes and when:** At single-turn implementation prompt assembly for survivable disjoint-path routing tasks, `suurballe-reduced-cost-augmentation` appends one unified `185`-word (`<= 190`-word) schema-neutral invariant prescribing graph reduction (`v_in -> v_out` node-splitting, opposite directed arcs, supersource/supersink pairing), full Pass-1 binary-heap Dijkstra potentials `d[u]`, Pass-2 binary-heap Dijkstra on reduced costs `w_red >= 0` with `0`-cost reversed `P1` arcs, and `P1` opposite-arc cancellation + BFS/DFS path extraction.
- **Active salience control (`disjoint-backup-routing-advice`):** Appends a 1-sentence (`31`-word) prose reminder to compute both disjoint paths jointly via residual shortest-path augmentation rather than sequential greedy path removal.
- **What stays fixed:** Identical 10 task specifications (disjoint from scratch calibration tasks `SubseaCablePairPlanner` and `SatelliteRelayDisjointRouter`), 3 lower-cost pinned OpenRouter endpoints (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor` with `allow_fallbacks: false`), effort/token settings (`none` + `16384` on HY4.1 Flash and DeepSeek V4.1 Flash; mandatory `minimal` + `32768` on Mistral 5 Nano), `temperature: 0.2`, and a blind 4-gate `node:vm` verifier (`1,500ms` timeout/gate, order-insensitive co-optimal path grading).

## 4. Paired Trial Results, Pretraining Alignment Finding & Nearby Reversal Regime

### Paired Scorecard (`trials/reduced-cost-survivable-disjoint-routing/`, `planHash = b83bf74d...6dd6e038`)

`suurballe-reduced-cost-augmentation` produced **zero net lift** (`15/30` vs `17/30` `direct` and `16/30` `disjoint-backup-routing-advice`), **doubling cost per pass** on `DeepSeek V4.1 Flash` (`2.19x`, `8/10 -> 7/10` -> **`retire`**) and `Mistral 5 Nano` (`2.01x`, `9/10 -> 8/10` -> **`retire`**) while tying `0/10` on `Tencent HY4.1 Flash` (**`hold`**). Total 90-cell trial spend was **`$0.070004`** (`budgetUsd: 0.18`).

| Model (Pinned Route) | `direct` (`primary[0]`) | `disjoint-backup-routing-advice` | `suurballe-reduced-cost-augmentation` (`primary[1]`) | Valid `F->P` / All Gains / Losses | Cost/Pass Ratio vs `direct` | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `0/10` (`FFFFFFFFFF`, `$0.00303`, `n/a`) | `1/10` (`FFFFFFFFFP`, `$0.00297`, `$0.00297/pass`) | `0/10` (`FFFFFFFFFF`, `$0.00425`, `n/a`) | `0` / `0` / `0` (`0 / 1` vs advice) | `n/a` | **`hold`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | **`8/10`** (`PPPFPPPFPP`, `$0.00489`, `$0.00061/pass`) | `6/10` (`PFFFPPFPPP`, `$0.00566`, `$0.00094/pass`) | `7/10` (`PFFFPPPPPP`, `$0.00936`, `$0.00134/pass`) | `+1` / `+1` / `2` (`+1 / 0` vs advice) | `2.19x` (`+119%`) | **`retire`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | **`9/10`** (`PPPPFPPPPP`, `$0.01082`, `$0.00120/pass`) | **`9/10`** (`PPPPFPPPPP`, `$0.00973`, `$0.00108/pass`) | `8/10` (`PCPPFPPPPP`, `$0.01931`, `$0.00241/pass`) | `0` / `0` / `1` (`0 / 1` vs advice) | `2.01x` (`+101%`) | **`retire`** |
| **3-Model Total** | **`17/30` (`56.7%`, `$0.01873`)** | **`16/30` (`53.3%`, `$0.01836`)** | **`15/30` (`50.0%`, `$0.03291`)** | **`+1` valid / `+1` all / `3` losses** | **`+75.7%` total spend** | **`1 hold, 2 retire`** |

### Mechanistic Breakdown & Why Explicit Suurballe `P1 ⊕ P2` Hurt (`Pretraining Representation Alignment`)

| Model / Arm | Gate 1 (Cut / Disjoint Soundness) | Gate 2 (Bridge-Trap False `null`) | Gate 3 (Interlacing Suboptimality) | Gate 4 (Graph Scale) | Cutoffs (`C`) | Output / Reasoning Tokens |
| --- | --- | --- | --- | --- | --- | --- |
| `HY4.1 Flash` — `direct` / `advice` / `suurballe` | `8` / `7` / `8` | `1` / `2` / `0` | `1` / `0` / `2` | `0` / `0` / `0` | `0` / `0` / `0` | `20.5k` / `20.0k` / `28.5k` (`0` reas) |
| `DeepSeek V4.1` — `direct` / `advice` / `suurballe` | **`0`** / `4` / `3` | `0` / `0` / `0` | `0` / `0` / `0` | `2` / `0` / **`0`** | `0` / `0` / `0` | `21.4k` / `24.6k` / `40.8k` (`0` reas) |
| `Mistral 5 Nano` — `direct` / `advice` / `suurballe` | `1` / `1` / `1` | `0` / `0` / `0` | `0` / `0` / `0` | `0` / `0` / `0` | `0` / `0` / `1` | `74.1k` / `65.7k` / **`143.2k` reas** |

Gate 1 includes all three timeouts in the advice arm, one on HY4.1 Flash and two on DeepSeek V4.1. Neither model timed out at Gate 4.

- **Why `suurballe-reduced-cost-augmentation` retired on `DeepSeek V4.1` & `Mistral 5 Nano`:** DeepSeek V4.1 recorded two Gate 4 failures on direct and none on Suurballe. The dual-egress task failed earlier at Gate 1 under Suurballe, so only the gateway pair task went from a Gate 4 failure to a pass. In the direct arm, both models natively encode 2-disjoint-path problems using **competitive-programming `cap=1 / rev` 2-unit Min-Cost Max-Flow** (`10/10` `direct` builds). Forcing them out of their idiomatic `cap/rev` residual edge array into explicit Suurballe `P1` arc-tagging, separate residual graph construction, and manual `P1 ⊕ P2` opposite-arc cancellation **nearly doubled `DeepSeek V4.1` code length (`21,386 -> 40,846` tokens)**—introducing `3` new Gate-1 indexing regressions—and **nearly doubled `Mistral 5 Nano` reasoning tokens (`74,080 -> 143,158` tokens, causing 1 `32,768`-token cutoff)**.

### Limitations & Nearby Reversal Regime

- **Deviation from the registered plan.** Gate 4 used graphs with 1,102–2,701 nodes. Six of the ten fixtures fell below the planned 2,400–3,600 range. Both direct DeepSeek failures at this gate occurred on smaller graphs, with 1,103 nodes for dual egress and 1,102 for the gateway pair. These results do not establish throughput across the planned range.
- **Scope Limits:** Evaluated on 10 single-file JavaScript survivable 2-path routers (`repeats: 1`, `90` paired calls across 3 lower-cost pinned endpoints).
- **Nearby Reversal / Harm Regime:** (1) Models that already possess high-fluency `cap/rev` Min-Cost Max-Flow templates (where prescribing explicit `P1 ⊕ P2` arc-set symmetric differences causes representation-interference bloat), and (2) **arbitrary non-local Shared Risk Link Group (SRLG)** or **min-max-delay** disjoint routing, which are **NP-complete** (Hu, *Networks* 2003).

## Offline Verification

```bash
node research/interventions/suurballe-disjoint-shortest-paths/check.mjs
node research/interventions/suurballe-disjoint-shortest-paths/analyze.mjs
```
