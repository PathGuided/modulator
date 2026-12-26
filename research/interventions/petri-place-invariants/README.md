# Petri Net Place Invariants & Atomic Incidence Firing (`petri-place-invariants`)

## 1. What failure did you observe, and where is the evidence?

Multi-pool resource allocators, fulfillment engines, gang/matrix schedulers, and lease-based workflow coordinators manage conserved discrete entities across 7–11 lifecycle states (bulk containers unpacked into individual units, multi-line orders with repeated keys, fail-fast sibling aborts, and lease-timeout reclamation against tardy worker callbacks). Unlike single-mode hardware interlocks ([`harel-hierarchical-statecharts`](../harel-hierarchical-statecharts/README.md)) or monetary debit/credit journals ([`double-entry-contracts`](../double-entry-contracts/README.md)), unguided synthesis on multi-resource fork/join workflows fails when builders mutate counters piecemeal (`avail[sku] -= qty` inside a loop before later preconditions fail, or decrementing `inFlight` on a tardy callback after an expiry sweep already reclaimed the tokens), producing partial-grab siphon leaks, negative pool counts (`negative_place`), or state-transition mismatches.

## 2. Which concept might explain the failure?

In Petri net concurrency theory (**Carl Adam Petri, 1962**, *Kommunikation mit Automaten*; **Tadao Murata, 1989**, *Proc. IEEE* 77(4):541–580, *Petri Nets: Properties, Analysis and Applications*; **Kurt Jensen, 1992**, *Coloured Petri Nets*), a workflow is governed by a non-negative integer place-marking vector $M \in \mathbb{Z}_{\ge 0}^P$ and an incidence matrix $C = \text{Post} - \text{Pre}$:
1. **Atomic Pre-Set Enabling ($M \ge \text{Pre}(\cdot, t)$):** A transition $t$ is enabled if and only if *every* input place holds at least the total aggregated tokens consumed by $t$, checked atomically prior to any state mutation.
2. **Coloured Token Lineage:** Monotonic lease/epoch tags distinguish active tokens from stale callbacks after timeout reclamation.
3. **Closed Linear P-Invariants ($w^T M = w^T M_0 + \Delta_{\text{ext}}$):** Weighted token sums (e.g. $w_{\text{bulk}} = \text{unitsPerContainer}, w_{\text{unit}} = 1$) remain invariant across every internal firing.

- **Analogy vs. empirical evidence:** The mathematical correspondence between conserved resource pools and Petri net P-invariants is exact, but requiring an LLM to translate natural domain structures into a generic flat marking vector `M` + `fire(consume, produce)` kernel + inline invariant check in a single pass could either eliminate conservation bugs or introduce translation overhead and self-assertion false alarms.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

Across **10 disjoint multi-place fork/join workflow tasks** ([`tasks-a.mjs`](./tasks-a.mjs), [`tasks-b.mjs`](./tasks-b.mjs), verified across 800 seeded multi-step traces in [`check.mjs`](./check.mjs)), all three arms use the exact same declarative workflow specification, pinned OpenRouter routes (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor`), temperature (`0.2`), `max_tokens` (`24000`), reasoning settings (`none` on HY4.1 Flash, `low` on DeepSeek V4.1, `minimal` on Mistral 5 Nano), 1-call synthesis budget, and single-realm IIFE-isolated `node:vm` grader (`400ms` timeout):
- `direct`: Unguided synthesis from the workflow specification.
- `workflow-consistency-advice` (`primary[0]`): Matched-attention prose reminder to maintain strict count consistency across multi-part requests, partial splits/cancellations, failed operations, and expired leases without negative counts, partial-failure leaks, or tardy double-releases.
- `petri-incidence-firing` (`primary[1]`): Directs the model to implement a flat non-negative place-marking vector `M`, pre-aggregated Pre-Set validation inside a single atomic `fire(consume, produce)` kernel with monotonic lineage tokens, and closed linear/weighted P-invariant verification.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** `petri-incidence-firing` will eliminate `negative_place` and `p_invariant_violation` errors and lift pass rates over both `workflow-consistency-advice` and `direct`.
- **Potential harm & nearby reversal regime:**
  1. **Self-authored inline assertion crashes:** If a non-reasoning model writes a faulty P-invariant check equation inside its runtime transitions (e.g. checking `w^T M === supply` before updating `supply` on external arrival commands), its own inline assertion will throw on valid inputs.
  2. **Abstraction translation tax:** Flattening nested per-site or per-order domain records into a generic incidence kernel can inflate reasoning tokens and cost-per-pass when lightweight pre-mutation advice already suffices.
  3. **Nearby reversal regime:** Open lossy streaming systems (e.g. UDP packet sampling or lossy cache eviction without an explicit dropped/evicted sink place) intentionally discard tokens without sink accounting; enforcing a closed P-invariant without adding a sink place would falsely reject valid drops.

---

## Trial `multi-token-workflow-conservation`: Prospective Results

- **Pre-registered `planHash`:** `7391cd21d19335a5e8cb3002451b1b5022726b2601ca37cb2dd30d07bac61035`
- **Total trial spend:** **`$0.0914` / `$0.16` budget** across `90` jobs (`0` cutoffs across all `90` cells; `7,200` trace evaluations).

### Paired Scorecard Across Endpoints

| Model (`provider pin`) | `direct` | `workflow-consistency-advice` (`primary[0]`) | `petri-incidence-firing` (`primary[1]`) | vs `primary[0]` (`F->P` / losses) | Cost / Pass Ratio | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `effort: none`) | `6/10` (`$0.0028`) | `6/10` (`$0.0031`) | `4/10` (`$0.0046`) | `+1` / `3` losses | `2.23x` | **`retire`** (`harmful`) |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `8/10` (`$0.0119`) | **`9/10`** (`$0.0141`) | **`9/10`** (`$0.0325`) | `+1` / `1` loss | `2.31x` | **`hold`** (`inconclusive`) |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `8/10` (`$0.0036`) | **`9/10`** (`$0.0041`) | **`9/10`** (`$0.0147`) | `+1` / `1` loss | `3.55x` | **`hold`** (`inconclusive`) |
| **Pooled (`30` jobs/arm)** | **`22/30` (`73.3%`, `$0.0183`)** | **`24/30` (`80.0%`, `$0.0213`)** | **`22/30` (`73.3%`, `$0.0518`)** | **`+3` / `5` losses** | **`2.65x` pooled** | — |

### First failure per submission

Each arm used the same 800 seeded traces per model, giving 2,400 evaluations across three models. Each submission contributes one label. The grader records the first failing trace, so a zero count cannot rule out that fault on later traces.

| Arm | Passes (`30` cells) | `p_invariant_violation` | `negative_place` | `runtime_throw` | `transition_mismatch` | Cutoffs | Total Spend |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `direct` | `22/30` (`73.3%`) | `0` | `0` | `0` | `8` | `0` | `$0.0183` |
| `workflow-consistency-advice` (`primary[0]`) | **`24/30` (`80.0%`)** | `0` | `1` *(Mistral `interlibrary`)* | `0` | `5` | `0` | **`$0.0213`** |
| `petri-incidence-firing` (`primary[1]`) | `22/30` (`73.3%`) | **`0`** | **`0`** | **`4`** *(all HY4.1)* | `4` | `0` | `$0.0518` |

### Interpretation

DeepSeek and Mistral each passed 9/10 with either consistency advice or Petri firing and 8/10 with direct synthesis. Petri firing cost 2.31 times as much per pass as advice on DeepSeek and 3.55 times as much on Mistral. The corresponding reasoning token totals were 115,169 vs 43,195 and 89,867 vs 14,572.

HY4.1 Flash passed 4/10 with Petri firing and 6/10 with each control. The grader labeled four Petri submissions `runtime_throw` (clinical supply, CI matrix, shard leases and kitchen inventory). Only clinical supply passed both controls among these four. [The grader](./grader.mjs) assigns this label to execution errors and missing or malformed state. The retained observations cannot tell whether inline assertions caused the failures. A separate trial could compare inline checks with an external verification step.

### Limitations & Offline Verification

- **Scope limits:** Single-file synchronous JavaScript workflow engines (`10` tasks, `80` seeded multi-step traces per task, `repeats: 1`).
- **Offline reproduction (makes zero network requests):**
  ```bash
  node research/interventions/petri-place-invariants/check.mjs
  node research/interventions/petri-place-invariants/analyze.mjs
  node research/trials/registry.mjs
  ```
