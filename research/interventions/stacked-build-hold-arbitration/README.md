# Stacked Build-Phase Finish-Hold Arbitration (Study K)

Pure-research hardening study testing how all four build-phase `$0` deterministic detectors (**env-integrity**, **discovered-path sibling radar**, **stateful lifecycle/post-error recovery**, and **balanced-brace pairwise option co-occurrence**) compose when stacked together on a mixed-defect workload including compound dual-detector traps.

## Setup & Offline Audit

- Strict offline check ([check.mjs](check.mjs)):
  - Verifies the **balanced-brace option extractor** (`extractBalancedOptionKeys`) correctly extracts `['cliOverrides', 'conditionalRules', 'envDefaults']` from nested `{}` destructuring (closing the Study B `pigs-02` regex limitation).
  - Verifies compound priority ordering (`env-integrity` [P1] > `path-radar` [P2] > `lifecycle-gaps` [P3] > `pairwise-cooccurrence` [P4]) on `sbha-01`, including resolving `npm test` against `package.json` `scripts.test` for both taint and narrow test targets.
  - Audits 8 mixed-defect repos (`sbha-01..02` compound dual-detector traps, `sbha-03` sibling trap, `sbha-04` stateful lock-leak trap, `sbha-05..06` pairwise option traps, `sbha-07..08` clean controls).
- **4-task stock pilot (`sbha-01`, `sbha-02`, `sbha-04`, `sbha-05`):** **`1/8` (`13%`, `$0.01295`)** (`0/4` Ember, `1/4` DeepSeek).

## Blinded Paired Trial Results (48 episodes, `$0.09775`)

Plan: [plan.json](trials/brownfield-blinded-stacked-build-arbiter/plan.json) · Observations: [observations.json](trials/brownfield-blinded-stacked-build-arbiter/observations.json) · Result: [result.json](trials/brownfield-blinded-stacked-build-arbiter/result.json)

| Model | Arm | Pass | Marks (`sbha-01..08`) | Holds (Total / Control) | Turn Caps (`C`) | Spend | $/Pass vs Stock | Verdict |
|---|---|---:|---|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-build` | 4/8 | `FFFFPPPP` | 0 / 0 | 0 | `$0.01167` | 1.00x | baseline |
| `meta/muse-ember-1.1` | `naive-stacked-holds` | 5/8 | `CPPFPFPP` | 3 / 0 | **1** | `$0.01451` | 0.99x | 1 cap (`sbha-01`) |
| `meta/muse-ember-1.1` | **`unified-arbiter-hold`** | **7/8** | **`PPPFPPPP`** | **3 / 0** | **0** | **`$0.01378`** | **`0.67x`** | **`advance`** |
| `deepseek/deepseek-flash` | `stock-build` | 4/8 | `FFFFPPPP` | 0 / 0 | 0 | `$0.01511` | 1.00x | baseline |
| `deepseek/deepseek-flash` | `naive-stacked-holds` | 7/8 | `PPPFPPPP` | 2 / 0 | 0 | `$0.02321` | 0.88x | — |
| `deepseek/deepseek-flash` | `unified-arbiter-hold` | 5/8 | `PPFFFPPP` | 2 / 0 | 0 | `$0.01948` | 1.03x | `hold` |
| **Pooled (48 episodes)** | `stock-build` | 8/16 (50.0%) | — | 0 / 0 | 0 | `$0.02678` | 1.00x | baseline |
| **Pooled (48 episodes)** | **`unified-arbiter-hold`** | **12/16 (75.0%)** | — | **5 / 0** | **0** | **`$0.03325`** | **`0.83x`** | **`advance` Ember, `hold` DeepSeek** |

## Key Findings & Production Hardening Checklist

1. **Unified 1-hold / `≤2`-bullet arbitration clearly beat naive stacking on Muse Ember 1.1 (`7/8` at `$0.01378` and `0` caps vs `5/8` at `$0.01451` with `1` cap on compound task `sbha-01`):**
   - On BOTH compound dual-detector traps (`sbha-01` and `sbha-02`), Ember resolved both issues cleanly within a single concise prioritized hold, while clean controls (`sbha-07`, `sbha-08`) received **`0/4` false holds** across both models.
2. **Two concrete prototype parser fixes surfaced before `src/` graduation:**
   - **`sbha-03` (DeepSeek, `holds = 0`):** Same `git diff --name-only HEAD` lesson from Study J — deriving `editedFiles` from git working-tree status instead of `edit`/`write` calls alone prevents DeepSeek's `bash` writes from evading `path-radar`.
   - **`sbha-04` (Ember & DeepSeek, `holds = 0`):** Single-line inline object-literal methods (`return { isHeld(k) ..., runLocked(k, fn) ... }`) bypassed the prototype's indented-line method regex; production `lifecycle-gaps` should parse exported/method identifiers with a lightweight lexer/AST pass rather than a line-indentation regex.

## Reproducing

```bash
node research/interventions/stacked-build-hold-arbitration/check.mjs
node research/interventions/stacked-build-hold-arbitration/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/stacked-build-hold-arbitration/runner.mjs
node research/interventions/stacked-build-hold-arbitration/analyze.mjs
```
