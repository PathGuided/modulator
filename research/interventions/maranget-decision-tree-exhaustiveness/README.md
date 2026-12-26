# Maranget Decision-Tree Exhaustiveness & SSA Phi-Join Totality

## 1. Observed Failure & Evidence

When implementing 4-axis discriminated-union / tagged-variant evaluators in untyped JavaScript (where variant sub-fields exist only under specific tags, e.g., `orgControl: { tag: "SCP_QUARANTINE", allowBreakglass: boolean } | { tag: "SCP_REGION_LOCK" }`, and no OCaml or Rust compiler checks pattern exhaustiveness or record totality), unguided `if / else if / switch` trees risk three structural defects:

1. **Wildcard Subsumption Shadowing:** Broad 1-axis or 2-axis guards placed ahead of narrower 3-axis or 4-axis exception carve-outs render the specific branch unreachable.
2. **Uncovered Sub-Variant Fallthrough:** Incomplete boolean/numeric sub-payload partitions inside a matched variant tag leave cells uncovered or throw unexpectedly.
3. **Partial $\phi$-Join Output Shapes:** Early-return literals omit required output keys or forget cross-cutting derived flags.

In a strictly disjoint 2-task tagged-union calibration (`cal-maranget-library-loan-v3`, `cal-maranget-drone-airspace-v3`; 504 and 576 Cartesian variant cells), both `direct` and `branch-completeness-advice` scored `3/6` (`50.0%`, `0` cutoffs), failing on overlapping sub-payload precedence and cross-cutting freeze flags. Unlike [`parnas-tables`](../parnas-tables/README.md) and [`pairwise-collisions`](../pairwise-collisions/README.md)—which tested document-order prose inversion (`happy-path-first` vs `guard-first`) and two-stage pre-code prose matrices—this study presents specifications in neutral subsystem order and tests a zero-extra-prose **in-code architecture rule**.

## 2. Theoretical Concept & Source

- **Pattern Matrix Exhaustiveness & Useless-Clause Detection:** Luc Maranget (2007), [*Warnings for Pattern Matching*](https://doi.org/10.1017/S0956796807006223), *Journal of Functional Programming* 17(3):387–421. In ML/Rust pattern compilation, a row $p_i$ in a flattened pattern matrix is *useless* (shadowed) if the union of preceding rows $p_1 \dots p_{i-1}$ already covers its instance set; ordering independent pattern rows by decreasing constraint specificity avoids wildcard subsumption.
- **Static Single Assignment $\phi$-Join Totality:** Ron Cytron et al. (1991), [*Efficiently Computing Static Single Assignment Form and the Control Dependence Graph*](https://doi.org/10.1145/115372.115320), *ACM TOPLAS* 13(4):451–490. Routing all control-flow exits through a single total record constructor eliminates uninitialized join fields.
- **Analogy vs. Evidence:** Maranget's specificity theorem applies formally to *already-lowered, flat* pattern matrices. Whether instructing an LLM to hoist clauses globally by syntactic constraint rank (`Rank 4 -> Rank 3 -> Rank 2 -> Rank 1`) helps or harms when reading *hierarchically scoped* natural-language specifications is an empirical question tested in `trials/pattern-matrix-totality-and-subsumption/`.

## 3. Exact Runtime Change & Controls

All three arms execute as single-call JavaScript synthesis (`temperature = 0.2`, `maxTokens = 32000`, `allow_fallbacks: false`) across the three lower-cost pinned OpenRouter routes (`tencent/hy4.1-flash` at `effort = none`, `deepseek/deepseek-v4.1-flash-1214` at `effort = none`, and `mistralai/mistral-5-nano` at mandatory `effort = minimal`). The task specification, function signature, model route, and single-realm `node:vm` exhaustive Cartesian product verifier (`4,264` cells across 10 tasks) stay fixed:

- `direct`: Neutral subsystem-ordered domain specification and exported signature only.
- `branch-completeness-advice` (`primary[0]` matched-attention control): Appends a 1-sentence prose reminder (*"Check all combinations of input variants and edge cases carefully so no branch is shadowed, missed, or returns incomplete fields."*).
- `maranget-specificity-totality` (`primary[1]` treatment): Prescribes (1) a single-point total constructor `makeResult(fields)` with canonical defaults and centralized cross-cutting invariants, (2) a decreasing-specificity guard lattice (`Rank 4 -> Rank 3 -> Rank 2 -> Rank 1`) hoisting multi-axis carve-outs ahead of 1-to-2-axis policies, and (3) exhaustive sub-payload `if / else` partitions terminated by `throw new Error("Unreachable variant")` before a post-modifier phase.

## 4. Prediction & Harm Regimes

- **Prediction:** We hypothesized `maranget-specificity-totality` would eliminate shadowed cross-subsystem exceptions and partial 8-key outputs, raising 100%-cell-exact pass rates over `branch-completeness-advice` and `direct`.
- **Predicted & Observed Harm Regimes:**
  1. *Runtime hot-loop regime:* On Zipf-skewed inner loops (`99.9%` common fast-path disjoint from exceptions), linearly checking `Rank 4` overrides before the common case adds branch overhead unless compiled into an indexed jump table.
  2. *Observed specification-lowering harm (why the treatment regressed in practice):* In natural specifications (RFC 9111 caching, AWS-style IAM SCPs, MVCC lock protocols), an exception inside Section $k$ is **lexically scoped to Section $k$'s entry condition**. Commanding models to hoist clauses globally by syntactic axis count caused **Out-of-Scope Exception Hoisting** and **Flattened Conjunctive Guard Traps** (detailed below).

## Trial Results: `pattern-matrix-totality-and-subsumption`

Frozen plan hash: `9857a7c421a3c0cdc109733b6273171a91e1a9eaa666abe9d940f5c84ca0ec65` (`90` cells = `3` models $\times$ `3` arms $\times$ `10` tasks $\times$ `1` repeat; total spend **`$0.046617`** vs `$0.14` budget; `0` cutoffs, `0` invalid outputs).

### Per-Model Paired Outcomes

| Model (Pinned Route) | `direct` | `branch-completeness-advice` (`primary[0]`) | `maranget-specificity-totality` (`primary[1]`) | Valid Gains / Losses vs `primary[0]` | Cost / Pass Ratio vs `primary[0]` | Verdict |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `effort=none`) | `8/10` (`99.06%` cells, `$0.00304`) | **`9/10`** (`99.72%` cells, `$0.00309`) | `5/10` (`97.42%` cells, `$0.00418`) | `+1 / -5` (`net -4`) | `2.44x` | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `effort=none`) | `9/10` (`99.65%` cells, `$0.00457`) | **`10/10`** (`100.0%` cells, `$0.00456`) | `8/10` (`99.62%` cells, `$0.00522`) | `+0 / -2` (`net -2`) | `1.43x` | **`retire`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `effort=minimal`) | `9/10` (`99.98%` cells, `$0.00487`) | `9/10` (`99.98%` cells, `$0.00527`) | `9/10` (`99.98%` cells, `$0.01181`) | `+0 / -0` (`net 0`) | `2.24x` (`3.10x` CoT tokens) | **`hold`** |
| **Pooled (`30` pairs/arm)** | **`26/30` (`86.7%`)** | **`28/30` (`93.3%`)** | **`22/30` (`73.3%`)** | **`+1 / -7` (`net -6`)** | — | **`2 retire, 1 hold`** |

### Failure-Mode & Token Breakdown

| Model | Arm | Shadowed / Clause Mismatch | Uncovered Fallthrough / Throw | Partial $\phi$-Schema | Reasoning Tokens | Mean Latency |
| --- | --- | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` / `advice` / `maranget` | `2` / `1` / `3` | `0` / `0` / **`2`** | `0` / `0` / `0` | `0` / `0` / `0` | `5.8s` / `6.6s` / `8.3s` |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` / `advice` / `maranget` | `1` / `0` / **`2`** | `0` / `0` / `0` | `0` / `0` / `0` | `0` / `0` / `0` | `9.1s` / `9.2s` / `10.4s` |
| `mistralai/mistral-5-nano` | `direct` / `advice` / `maranget` | `1` / `1` / `1` | `0` / `0` / `0` | `0` / `0` / `0` | `19,916` / `23,144` / **`71,722`** | `10.4s` / `11.5s` / **`29.1s`** |

### Why Global Specificity Hoisting Harmed Accuracy (Key Scientific Insights)

1. **Out-of-Scope Exception Hoisting (`cloud-iam-boundary-resolver` `383/384`-cell bug across all 3 models):** In Section 2 of `cloud-iam-boundary-resolver`, `SCP_REGION_LOCK` exempted `PUBLIC_BUCKET` (`2` constrained axes: `orgControl` + `resource`, forwarding to Section 3 where `BREAKGLASS_RESCUE + HARDWARE_FIDO2` grants `30` minutes) and also provided a `BREAKGLASS_REGION_OVERRIDE` (`15` minutes) for region-locked resources (`3` syntactically named tags: `orgControl`, `principal`, `session`). Under `branch-completeness-advice`, `HY4.1 Flash` and `DeepSeek V4.1` nested both clauses inside `if (orgControl.tag === "SCP_REGION_LOCK" && resource.tag !== "PUBLIC_BUCKET")` (`384/384`). Under `maranget-specificity-totality`, hoisting the 3-axis breakglass rule (`Rank 3`) above the 2-axis `PUBLIC_BUCKET` exemption (`Rank 2`) pulled the override **out of its lexical parent scope**, misclassifying `(BREAKGLASS_RESCUE, PUBLIC_BUCKET, HARDWARE_FIDO2, SCP_REGION_LOCK)` (`15` min instead of `30` min).
2. **Flattened Conjunctive Guard Traps (`HY4.1 Flash` `0 -> 2` `uncovered_fallthrough_or_undefined` regressions):** Flattening hierarchical `if (hasStr) { ... }` blocks into top-level `else if` chains terminated by mandated `throw new Error("Unreachable variant")` guards stripped lexical context invariants; on `compiler-ast-coercion-folder`, `HY4.1 Flash` copied `else if (hasStr && isNumeric(leftNull ? right : left))` into a non-null rank where `leftNull` was always `false`, throwing `"Unreachable variant"` on `36` valid `(STR, I32/F64)` cells (`564/600`).
3. **Partial $\phi$-Schema Was Already Solved (`0/90` failures), While `branch-completeness-advice` Reached `28/30` (`93.3%`):** Across all 90 runs, modern workhorse endpoints produced `0` missing/undefined field errors when given an explicit 8-key schema header, and lightweight `branch-completeness-advice` preserved natural section scoping while lifting `HY4.1 Flash` (`8/10 -> 9/10`) and `DeepSeek V4.1` (`9/10 -> 10/10`) without triggering `Mistral 5 Nano`'s `3.10x` CoT expansion.

## Limitations & Contraindication Guidance

- **Contraindication:** Do **not** instruct agents to flatten hierarchically scoped subsystem specifications into global `Rank 4 -> Rank 3 -> Rank 2 -> Rank 1` syntactic axis-count guard lattices. Preserve lexical section dominance and use `makeResult(...)` or lightweight completeness review without out-of-scope clause hoisting.
- **Scope Limits:** Single-turn greenfield JS synthesis over finite 4-axis tagged-union product spaces (`384–600` cells/task) without TypeScript exhaustiveness checking (`never`).

## Offline Reproduction

```bash
node research/interventions/maranget-decision-tree-exhaustiveness/check.mjs
node research/interventions/maranget-decision-tree-exhaustiveness/analyze.mjs
node research/trials/registry.mjs
```
