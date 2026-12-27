# Tarjan Review Finding Dominator Triage (`tarjan-review-finding-dominator-triage`)

## 1. What failure did you observe, and where is the evidence?

In `packs/universal/pack.json` (`lines 538–571`, rule `"triage-findings"`, `blocking_findings_over(max: 3)` in `src/detectors/universal-review.mjs:155–196`), isolated review completions with `> 3` blocking findings are refused with an extra billed LLM review turn:
`"[triage-findings] Deduplicate your findings and separate true blocking defects from minor points while keeping every distinct blocking defect."`

When a multi-file diff contains both an upstream contract bug (`src/core/*` or `src/policies/*`) cascading across `3` downstream callers AND `2–3` independent defects in disconnected modules (`6–7` raw blocking citations), two failure modes collide:
1. **Max-3 Independent-Root Over-Pruning + Billed Refusal Tax (`shipped-triage-findings-refusal`):** In our [90-episode paired evaluation](trials/multifile-dominator-finding-collapse-vs-refusal/observations.json) (`$0.1238` spend), the live reviewer refusal turn burned **`33.6%` (`$0.0201 / $0.0598`)** of total review-repair spend (`61.2%` on `DeepSeek V4.1`, inflating elapsed time **`4.17x` from `96.7s -> 403.4s`**!) AND **dropped/demoted genuine independent root defects on `8/15` (`53.3%`) `4`-root tasks** (`5/5` on `DeepSeek V4.1`, `3/5` on `Mistral 5 Nano`) to squeeze under `max: 3`.
2. **Downstream Double-Compensation Shims (`raw-unclustered-finding-delivery`):** Delivering all `6–7` un-triaged blocking findings directly (`20/30 = 66.7%`, `HY4.1 Flash` **`2/10`**) induced downstream caller band-aid shims (`2` episodes modifying healthy callers) and turn exhaustion on `findingsToAnswer`.

## 2. Which concept might explain the failure?

- **Thomas Lengauer & Robert Endre Tarjan (1979), ["A Fast Algorithm for Finding Dominators in a Flowgraph"](https://doi.org/10.1145/357062.357071), *ACM TOPLAS* 1(1):121–141** — Across a workspace's static 1–4-hop ESM import DAG, a blocking citation on module $v$ that transitively imports cited producer module $u$ lies in $u$'s downstream dependency cone, whereas citations in disconnected DAG components represent algebraically independent root causes that must never be pruned by a fixed cardinality cap (`max: 3`).

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`tarjan-triage.mjs` $\to$ `formatReviewFindingsForBuilder` in `src/adapters/pi/isolated-review.mjs:580–600`, replacing `triage-findings` in `packs/universal/pack.json:538–571`):**
  1. `shipped-triage-findings-refusal` (`primary[0]`): Runs the live `"triage-findings"` (`blocking_findings_over(max: 3)`) LLM reviewer refusal turn on shared CRN multi-finding review packet `R0`, then delivers the reassessed `reviewResult` to multi-turn builder repair via stock `formatReviewFindingsForBuilder`.
  2. `raw-unclustered-finding-delivery` (diagnostic baseline): Zero reviewer refusal (`$0` triage spend); delivers all `6–7` `R0` blocking findings directly via stock `formatReviewFindingsForBuilder`.
  3. `tarjan-dominator-finding-collapse` (`primary[1]`, `$0-LLM`, `< 0.5ms`): Zero reviewer refusal (`$0` triage spend); builds the 1–4-hop workspace ESM import graph, folds downstream caller findings (stripping local symptom `Suggested correction`s) under their upstream dominator root finding, and preserves **`100%` of disconnected-component independent blocking findings** (`0/30` roots dropped).
- **What stays fixed:** Identical 14-file Node.js ESM workspaces, identical frozen Common-Random-Number `R0` review packets (`Tasks 1–5`: `3` independent roots + `3` cascade symptoms; `Tasks 6–10`: `4` independent roots + `3` cascade symptoms), `maxBuilderRepairTurns = 7`, `effort = "low"`, `temperature = 0.2`, and pinned OpenRouter providers (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `$0-LLM` import-dominator folding eliminates `100%` of reviewer triage refusal spend/latency, prevents `max: 3` independent-root over-pruning on `>= 4`-root diffs, and rescues `HY4.1 Flash` over raw multi-finding delivery.
- **Nearby harm / reversal regime:**
  - **Coincidental Import Co-Location:** If a downstream caller module harbors a genuinely independent local bug *in addition* to importing a buggy upstream module, pure path-level import dominance folds the downstream finding's summary into the upstream root's `detail` note rather than keeping a separate numbered `findingsToAnswer` slot (explaining `Mistral 5 Nano`'s `8/10 -> 7/10` single-task slip on `bz1-05`). Requiring symbol/token overlap between the upstream export and downstream finding summary before folding prevents co-located independent caller defects from merging.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:** `src/adapters/pi/isolated-review.mjs` (`describeFindingsInFull` / `formatReviewFindingsForBuilder`, `lines 411–443, 580–600`) paired with retiring or raising `max: 3` on `"triage-findings"` (`packs/universal/pack.json:538–571`).
2. **100% Repo-Agnostic Observable Trigger:** Fires deterministically at `$0-LLM` (`max 1.80ms`) before builder finding delivery whenever `reviewResult.verdict === 'needs-fix'` has `>= 2` blocking findings citing checkout files.
3. **Multi-File / Multi-Turn Realism:** `10` 14-file Node.js ESM workspaces (`3–4` independent defects + `3` 1–2-hop caller cascade citations) in a `<= 7`-turn builder repair loop.
4. **3-Mutant Grader Audit (`check.mjs`):** `10/10` 14-file reference solutions pass (`100%`), `40/40` multi-file + test-tamper mutants rejected (`0%`), `10/10` 2-hop Tarjan dominator collapses verified offline (`0` independent roots dropped).

---

## Trial Results: `trials/multifile-dominator-finding-collapse-vs-refusal/`

- **Frozen `planHash`:** `ded6c4f89e156fd25a055184c6774e09a648c65fd37bd70dff49ae1c5cc41788` (disjoint 2-task scratch calibration completed prior to freezing `plan.json`; prospective spend **`$0.1238`** across `90` episodes, `0` cutoffs).

| Pinned Model (`provider`) | `shipped-triage-findings-refusal` (`primary[0]`) | `raw-unclustered-finding-delivery` | `tarjan-dominator-finding-collapse` (`primary[1]`, `$0-LLM`) | Independent Roots Dropped (`shipped -> tarjan`) | Total USD & Elapsed (`shipped -> tarjan`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `10/10` (`$0.0121`, triage `$0.0074`) | `10/10` (`$0.0066`, `1` shim) | **`10/10` (`$0.0048`, `$0` triage)** | **`5/10 -> 0/10`** | **`-60.6%` USD, `403.4s -> 96.7s` (`4.17x` faster)** | **`hold`** *(10/10 ceiling)* |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `8/10` (`$0.0125`, triage `$0.0038`) | `8/10` (`$0.0108`, `0` shims) | `7/10` (`$0.0091`, `$0` triage) | **`3/10 -> 0/10`** | **`-27.2%` USD, `233.1s -> 155.9s` (`-33.1%`)** | **`retire`** *(`+1/-2`)* |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `4/10` (`$0.0352`, triage `$0.0088`) | `2/10` (`$0.0155`, `1` shim) | **`5/10` (`$0.0171`, `$0` triage)** | `0/10 -> 0/10` | **`-51.3%` USD, `1206.4s -> 685.4s` (`-43.2%`)** | **`hold`** *(`+2/-1` vs shipped, `+3/-0` vs raw)* |
| **Pooled (`30` pairs / arm)** | **`22/30` (`73.3%`, `$0.0598`)** | **`20/30` (`66.7%`, `$0.0329`)** | **`22/30` (`73.3%`, `$0.0310`)** | **`8/30 -> 0/30`** | **`-48.1%` USD, `-49.1%` latency** | **`2 hold, 1 retire`** |

### Key Findings

1. **`-48.1%` Total Spend & `-49.1%` Latency Reduction at Equal `22/30` Pooled Accuracy (`12/15` vs `11/15` on `> 3`-Root Tasks):** On `> max: 3` (`4`-root) tasks (`bz1-06..10`), shipped `"triage-findings"` dropped an independent root defect on **`8/15` (`53.3%`)** episodes (`11/15` pass), whereas `$0-LLM` Tarjan dominator folding dropped **`0/15`** roots and lifted `> 3`-root accuracy to **`12/15` (`80.0%`)** while saving `100%` of reviewer refusal calls.
2. **Symbol-Overlap Guard Before Path Folding:** Requiring shared exported-symbol overlap before folding path-dominated findings preserves `Mistral`'s separate numbered checklist item when two distinct defects happen to sit along an import edge.

## Offline Reproduction & Verification

```bash
node research/interventions/tarjan-review-finding-dominator-triage/check.mjs
node research/interventions/tarjan-review-finding-dominator-triage/analyze.mjs
node research/trials/registry.mjs
```
