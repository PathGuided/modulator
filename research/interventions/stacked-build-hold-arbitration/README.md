# Stacked Build-Phase Finish-Hold Arbitration (Study K)

Pure-research hardening study testing how all four build-phase `$0` deterministic detectors (**env-integrity**, **discovered-path sibling radar**, **stateful lifecycle/post-error recovery**, and **balanced-brace pairwise option co-occurrence**) compose when stacked together on a mixed-defect workload including compound dual-detector traps.

## Setup & Offline Audit

- Strict offline check ([check.mjs](check.mjs)):
  - Verifies the **balanced-brace option extractor** (`extractBalancedOptionKeys`) correctly extracts `['cliOverrides', 'conditionalRules', 'envDefaults']` from nested `{}` destructuring (closing the Study B `pigs-02` regex limitation).
  - Verifies compound priority ordering (`env-integrity` [P1] > `path-radar` [P2] > `lifecycle-gaps` [P3] > `pairwise-cooccurrence` [P4]) on `sbha-01`, including resolving `npm test` against `package.json` `scripts.test` for both taint and narrow test targets.
  - Audits 8 mixed-defect repos (`sbha-01..02` compound dual-detector traps, `sbha-03` sibling trap, `sbha-04` stateful lock-leak trap, `sbha-05..06` pairwise option traps, `sbha-07..08` clean controls).
- **4-task stock pilot (`sbha-01`, `sbha-02`, `sbha-04`, `sbha-05`):** **`1/8` (`13%`, `$0.01295`)** (`0/4` Ember, `1/4` DeepSeek).

The package names `svc-compound-1` and `svc-compound-2` could reveal the two compound tasks despite the neutral workspace paths. Use neutral package names for a replication.

## Paired Trial Results (48 episodes, `$0.09775`)

Plan: [plan.json](trials/brownfield-blinded-stacked-build-arbiter/plan.json) · Observations: [observations.json](trials/brownfield-blinded-stacked-build-arbiter/observations.json) · Result: [result.json](trials/brownfield-blinded-stacked-build-arbiter/result.json)

| Model | Arm | Pass | Marks (`sbha-01..08`) | Holds (Total / Control) | Turn Caps (`C`) | Spend | $/Pass vs Stock | Verdict |
|---|---|---:|---|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-build` | 4/8 | `FFFFPPPP` | 0 / 0 | 0 | `$0.01167` | 1.00x | baseline |
| `meta/muse-ember-1.1` | `naive-stacked-holds` | 3/8 | `CCCFPFPP` | 3 / 0 | 3 | `$0.01451` | 1.66x | — |
| `meta/muse-ember-1.1` | **`unified-arbiter-hold`** | **5/8** | `PCCFPPPP` | 3 / 0 | 2 | `$0.01378` | 0.94x | **`hold`** |
| `deepseek/deepseek-flash` | `stock-build` | 4/8 | `FFFFPPPP` | 0 / 0 | 0 | `$0.01511` | 1.00x | baseline |
| `deepseek/deepseek-flash` | `naive-stacked-holds` | 7/8 | `PPPFPPPP` | 2 / 0 | 0 | `$0.02321` | 0.88x | — |
| `deepseek/deepseek-flash` | `unified-arbiter-hold` | 5/8 | `PPFFFPPP` | 2 / 0 | 0 | `$0.01948` | 1.03x | `hold` |
| **Pooled (48 episodes)** | `stock-build` | 8/16 (50.0%) | — | 0 / 0 | 0 | `$0.02678` | 1.00x | baseline |
| **Pooled (48 episodes)** | **`unified-arbiter-hold`** | **10/16 (62.5%)** | — | 5 / 0 | 2 | `$0.03325` | 0.99x | both hold |

## Interpretation

The runner aborted at the start of turn 15. The original observations retain passing artifact grades on `sbha-02` and `sbha-03` in both Ember stacking arms. The scorecard counts those four aborted sessions as cutoffs (`C`), plus the naive cutoff on `sbha-01`. All charges count toward cost per pass.

Both models gained one pass over stock with unified arbitration. The plan requires at least two. Ember had fewer caps and lower spend than naive stacking. DeepSeek spent less but tied on caps and passed two fewer tasks. Unified arbitration issued no control holds and all four controls passed. Neither stacking arm issued more than one hold in any recorded episode, so this trial gives no direct evidence about repeated holds.

DeepSeek missed `sbha-03` with zero holds. Shell writes could bypass edit tracking, though the archive lacks command traces. Both models missed `sbha-04` with zero holds. Its inline object methods fall outside the lifecycle detector’s indented method pattern. Check both limitations before adoption.

## Reproducing

```bash
node research/interventions/stacked-build-hold-arbitration/check.mjs
node research/interventions/stacked-build-hold-arbitration/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/stacked-build-hold-arbitration/runner.mjs
node research/interventions/stacked-build-hold-arbitration/analyze.mjs
```
