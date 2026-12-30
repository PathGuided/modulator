# Clean-`HEAD` Ambient Tooling Gate & Pre-Edit `tool_call` Repair-Repro A/B (Study 7)

## Motivation

Two plumbing questions remained after Microbenchmark 002 (noting that **PR #947** `540f28b2` already landed filtered shell-exit test reconciliation in `src/adapters/pi/repair-repro-gate.mjs`):

1. **Clean-`HEAD` Ambient Static/Typecheck Differential (MikroORM `T128–164`):** Full `tsc` failed on pre-existing missing `knex` / `@ark/attest` declarations in untouched test files, causing Modulator to exhaust refusals and finish with `incomplete verification` on a `6/6` patch.
2. **Pre-Edit `tool_call` vs `tool_result` Repair-Repro Gate (`src/adapters/pi/pi-hooks.mjs:1711–1731`):** All 13/13 DeepSeek repair rounds emitted `repair-repro-before-edit` *after* the edit landed (`tool_result`). However, moving to a blanket `tool_call` block carries high risk on **static/structural review findings** (missing exports, guard clauses, cleanup ordering) where forcing a shell reproduction can burn turns or deadlock repair.

## Part A: `$0` Clean-`HEAD` Ambient Tooling Differential ([`prototype/ambient-and-repro.mjs`](prototype/ambient-and-repro.mjs))

QuickJS-bundle safe parser (`parseStaticDiagnostics` + `classifyAmbientDiagnostics`) verified offline in `check.mjs` across **`tsc`**, **`go vet`**, **`mypy`/`pyright`**, and **`cargo check`**:

- Pre-existing diagnostics in **untouched files** whose `(file, code, normalizedMessage)` already existed on clean `HEAD` → classified under **`unresolved_ambient_checks` (non-blocking)**, kept visible in final reporting alongside `functional_grade`.
- Any diagnostic in an **edited/new file** OR any **newly introduced downstream diagnostic** in an untouched file → classified under **`blocking_regressions` (strictly blocking)**.

## Part B: Mixed-Finding Pre-Edit `tool_call` vs `tool_result` Live A/B (`brownfield-blinded-ambient-repro-ab`)

- **Design:** 8 blinded mixed repair tasks in neutral `ws-` temp dirs (`4` misleading runtime behavioral review findings `chpr-01..04` + `4` static/structural/export/cleanup findings `chpr-05..08`), comparing `tool-result-reminder` (current `origin/main`) against `tool-call-one-block` (strict **1-block-then-unlock** pre-edit `tool_call` gate with static-fix escape hatch and `bash` redirection detection), 2 production endpoints, 32 episodes (`$0.04232` total spend).

### Results

| Model | Arm | Pass Rate (Runtime / Static) | Pre-Edit Repro (`reproBeforeEdit`) | Total Turns | Static-Finding Turns (`chpr-05..08`) | Pre-Edit Blocks | Cutoffs (`C`) | Spend | Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` | `tool-result-reminder` | 8/8 (4/4 · 4/4) | 0/8 | 50 | 24 | 0 | 0 | $0.00563 | baseline |
| `meta/muse-ember-1.1` | `tool-call-one-block` | 8/8 (4/4 · 4/4) | **0/8** | **66 (+32%)** | **35 (+46%)** | 8 | 0 | $0.00666 (+18%) | **`hold` (do not promote blanket block)** |
| `deepseek/deepseek-flash` | `tool-result-reminder` | 8/8 (4/4 · 4/4) | 0/8 | 38 | 19 | 0 | 0 | $0.01336 | baseline |
| `deepseek/deepseek-flash` | `tool-call-one-block` | 8/8 (4/4 · 4/4) | **1/8** | **53 (+39%)** | **26 (+37%)** | 7 | 0 | $0.01667 (+25%) | **`hold` (do not promote blanket block)** |

### Key Takeaways (Vindicating the Charter's Caution Guardrail)

1. **Do NOT promote a blanket `tool_call` pre-edit block for `repair-repro-before-edit`:**
   - Although the strict 1-block-then-unlock cap achieved **`0` added cutoffs** (zero deadlocks!), the necessary static-fix escape hatch meant both Ember (`0/8`) and DeepSeek (`1/8`) overwhelmingly re-issued their edit on the next turn instead of running a probe — burning **`+32%` to `+39%` extra turns** (`+37%` to `+46%` on static findings) and **`+23%` extra API spend** for zero pass-rate lift (`16/16` vs `16/16`).
   - Keep `repair-repro-before-edit` as a `tool_result` reminder (with PR #947's filtered-output fix already live on `main`), or scope any future pre-edit enforcement strictly to findings that change previously passing probe assertions rather than all repair edits.
2. **Promote Part A (`classifyAmbientDiagnostics` clean-`HEAD` differential) independently:** Zero runtime turn cost, multi-language (`tsc`, `go vet`, `mypy`, `cargo check`), and cleanly resolves MikroORM `T128–164` ambient typecheck refusals while blocking every genuine new regression.

## Reproduction

```bash
node research/interventions/clean-head-ambient-gate-and-pre-edit-repro-ab/check.mjs
node research/interventions/clean-head-ambient-gate-and-pre-edit-repro-ab/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/clean-head-ambient-gate-and-pre-edit-repro-ab/runner.mjs
node research/interventions/clean-head-ambient-gate-and-pre-edit-repro-ab/analyze.mjs
```
