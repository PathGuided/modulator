# Clean-`HEAD` Ambient Tooling Gate & Pre-Edit `tool_call` Repair-Repro A/B (Study 7)

## Motivation

Two plumbing questions remained after Microbenchmark 002 (noting that **PR #947** `540f28b2` already landed filtered shell-exit test reconciliation in `src/adapters/pi/repair-repro-gate.mjs`):

1. **Clean-`HEAD` Ambient Static/Typecheck Differential (MikroORM `T128–164`):** Full `tsc` failed on pre-existing missing `knex` / `@ark/attest` declarations in untouched test files, causing Modulator to exhaust refusals and finish with `incomplete verification` on a `6/6` patch.
2. **Pre-Edit `tool_call` vs `tool_result` Repair-Repro Gate (`src/adapters/pi/pi-hooks.mjs:1711–1731`):** All 13/13 DeepSeek repair rounds emitted `repair-repro-before-edit` *after* the edit landed (`tool_result`). However, moving to a blanket `tool_call` block carries high risk on **static/structural review findings** (missing exports, guard clauses, cleanup ordering) where forcing a shell reproduction can burn turns or deadlock repair.

## Part A: `$0` Clean-`HEAD` Ambient Tooling Differential ([`prototype/ambient-and-repro.mjs`](prototype/ambient-and-repro.mjs))

QuickJS-bundle safe parser (`parseStaticDiagnostics` + `classifyAmbientDiagnostics`) verified offline in `check.mjs` across **`tsc`**, **`go vet`**, **`mypy`/`pyright`**, and **`cargo check`**:

- Pre-existing diagnostics in **untouched files** with a matching `(file, code, normalizedMessage)` occurrence on clean `HEAD` → classified under **`unresolved_ambient_checks` (non-blocking)**, kept visible in final reporting alongside `functional_grade`.
- Any diagnostic in an **edited/new file** OR any **newly introduced downstream diagnostic** in an untouched file → classified under **`blocking_regressions` (strictly blocking)**.

Each baseline occurrence covers one matching diagnostic. The classifier uses the same path convention for diagnostics and edited files and ignores line numbers. Its verdict covers only recognized diagnostic formats. A caller must handle tool failures and unparsed output separately.

## Part B: Mixed-Finding Pre-Edit `tool_call` vs `tool_result` Live A/B (`brownfield-blinded-ambient-repro-ab`)

- **Design:** 8 blinded mixed repair tasks in neutral `ws-` temp dirs (`4` misleading runtime behavioral review findings `chpr-01..04` + `4` static/structural/export/cleanup findings `chpr-05..08`), comparing `tool-result-reminder` (a simplified retrospective reminder) against `tool-call-one-block` (strict **1-block-then-unlock** pre-edit `tool_call` gate with static-fix escape hatch and `bash` redirection detection), 2 production endpoints, 32 episodes (`$0.04232` total spend).

### What the trial measured

The runner tracked whether it saw a matching test or probe command before the first detected production edit. The stored `reproducedBeforeProdEdit` flag counts even passing commands. The production gate also checks for failure evidence. The trial did not retain command traces or enough information to verify reproduction or the sequence of retries.

The recorded run could mistake a read-only `node -e` import for a write, consuming the block or recording an early edit. Three DeepSeek episodes (`chpr-03` and `chpr-07` in the reminder arm, `chpr-06` in the block arm) recorded neither a probe nor an intervention, so edit detection is uncertain. The corrected prototype distinguishes imports from inline file writes for future runs. The table uses the original observations.

### Results

| Model | Arm | Pass Rate (Runtime / Static) | Pre-edit command flag | Total Turns | Static-Finding Turns (`chpr-05..08`) | Pre-Edit Blocks | Cutoffs (`C`) | Spend | Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` | `tool-result-reminder` | 8/8 (4/4 · 4/4) | 0/8 | 50 | 24 | 0 | 0 | $0.00563 | baseline |
| `meta/muse-ember-1.1` | `tool-call-one-block` | 8/8 (4/4 · 4/4) | **0/8** | **66 (+32%)** | **35 (+46%)** | 8 | 0 | $0.00666 (+18%) | **`hold` (do not promote blanket block)** |
| `deepseek/deepseek-flash` | `tool-result-reminder` | 8/8 (4/4 · 4/4) | 0/8 | 38 | 19 | 0 | 0 | $0.01336 | baseline |
| `deepseek/deepseek-flash` | `tool-call-one-block` | 8/8 (4/4 · 4/4) | **1/8** | **53 (+39%)** | **26 (+37%)** | 7 | 0 | $0.01667 (+25%) | **`hold` (do not promote blanket block)** |

### Interpretation

Both arms passed 16/16 with zero recorded cutoffs. The block arm used 32% more turns for Ember and 39% more for DeepSeek. On static findings the increases were 46% and 37%, respectively. Combined spend rose about 23%. With no pass-rate gain, keep the blanket block on hold. A follow-up should record failing probe evidence and actual edit order before drawing conclusions about reproduction.

Evaluate the ambient classifier separately. The offline fixtures cover the missing-declaration examples and downstream regressions in the supported formats.

## Reproduction

```bash
node research/interventions/clean-head-ambient-gate-and-pre-edit-repro-ab/check.mjs
node research/interventions/clean-head-ambient-gate-and-pre-edit-repro-ab/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/clean-head-ambient-gate-and-pre-edit-repro-ab/runner.mjs
node research/interventions/clean-head-ambient-gate-and-pre-edit-repro-ab/analyze.mjs
```
