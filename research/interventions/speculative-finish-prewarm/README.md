# Speculative Finish Pre-Warming & `0%`-Coverage Cone Review (`speculative-finish-prewarm`)

> **Scope & Methodological Note:** While `diff_sha256` background test/syntax pre-warming is language-agnostic, the **`NODE_V8_COVERAGE` `0%`-coverage cone** is explicitly scoped to the **Node ESM stack pack** (~20% of the polyglot benchmark; `0%` of Go, Python, Rust, C, Java, and Elixir). In addition, the initial pilot below used non-neutral temp directory prefixes (`sfp-run-<task.id>-`), had a high stock ceiling (`9–10/10` on DeepSeek/Ember), and had an ambiguous negative-`maxLen` spec clause on `sfp-09`. Accordingly, **malformed JSON (`invalid_json`) is reclassified as `I` (invalid, not `F`) and all models are set to `hold` (zero `advance`)**. `runner.mjs`, `tasks.mjs`, and `check.mjs` have been fixed to enforce neutral `ws-` workspace blinding, `I` classification for invalid JSON, and exhaustive independent property oracles on clean controls.

## Question

1. **Latency hiding:** Can a `diff_sha256`-keyed background worker speculatively pre-warm finish checks (`node --check` syntax validation, affected unit tests, and exact character-level Node V8 `0%`-executed diff-line coverage) during LLM think time so finish/review handoff wait drops to a warm cache lookup (`~30ms`)?
2. **Review quality & FP safety (Node ESM stack pack):** Does handing that `$0`-LLM pre-warmed `0%`-executed diff-line coverage cone directly into isolated code review improve defect localization and latency without causing false alarms on clean untested branches?

## Deterministic Audit & Latency Benchmark (`check.mjs`)

- Audited across 10 multi-file (4-module) ESM saved builds with strict `ws-` blinding assertions, zero spoiler comments, and independent exhaustive property oracles verifying every clause of `sfp-09` (including negative/zero `maxLen`) and `sfp-10`.
- **Cold vs pre-warmed finish handoff latency (`latency-benchmark.json`):**
  - **`10/10` (`100%`)** warm `diff_sha256` cache hits
  - Average cold bundle time: **`249ms`** -> average warm handoff wait: **`27ms`** in the saved sample. The audit prints fresh measurements without replacing that sample.

## Initial Pilot Results (`trio-prewarmed-coverage-cone-review`, All `hold`)

60 isolated Pi review episodes (`$0.00915` total spend; `invalid_json` classified as `I`; **all models held** because the initial run used non-neutral temp prefixes and hit stock ceiling on 4-file diffs):

| Model | `stock-diff-review` | `prewarmed-coverage-cone-review` | Invalid JSON (`I`) | Review Spend & Time (Stock -> Cone) | Decision |
|---|---:|---:|---:|---:|---|
| **DeepSeek V4.1 Flash** (`openrouter-pareto`) | `9/10` (`$0.00145`) | `10/10` (`$0.00099`) | `0` / `0` | `$0.00145` / `39.9s` -> `$0.00099` / `23.0s` | **hold** (unblinded / ceiling) |
| **Muse Ember 1.1** (`openrouter-meta`) | `10/10` (`$0.00174`) | `10/10` (`$0.00226`) | `0` / `0` | `$0.00174` / `17.2s` -> `$0.00226` / `18.5s` | **hold** (unblinded / ceiling) |
| **HY4.1 Flash** (`openrouter-tencent`) | `7/10` (`3 I`) | `9/10` (`1 I`) | `3` -> `1` | `$0.00153` / `56.4s` -> `$0.00120` / `41.0s` | **hold** (unblinded / `I`-driven) |

The table retains the original task labels. DeepSeek correctly flagged that the original sfp-09 specification required a negative slice while the fixture clamped the length to zero. The corrected specification applies to future checks. HY4.1 returned invalid JSON on both stock controls and on sfp-09 with the cone. These observations cannot establish a false alarm rate on two valid controls per arm.

## Reproducing

```bash
node research/interventions/speculative-finish-prewarm/check.mjs
```
