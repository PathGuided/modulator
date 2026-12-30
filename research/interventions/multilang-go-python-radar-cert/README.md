# Real Go + Python Multi-Language Radar & Cert Fan-In Validation (Study J)

Pure-research hardening study validating that our `$0` language-agnostic **discovered-path verification radar** (Study E) and **certification fan-in triage** (Study C) work natively on **real Go 1.26 modules** (`go test ./cmd -run ...` vs `./deps`, mirroring OPA turn 148 natively!) and **real Python 3 packages** (`python3 -m unittest tests/test_cmd.py` vs `tests/test_deps.py`) with zero JS/Node assumptions.

## Setup & Offline Audit

- Strict offline check ([check.mjs](check.mjs)):
  - Audits **4 real Go 1.26 modules** (`mlgp-01..03` OPA-style `cmd/` vs `deps/` sibling traps + `mlgp-07` clean control) using live `go test ./...` and native Go oracles.
  - Audits **4 real Python 3 packages** (`mlgp-04..06` `pkg_cmd/` vs `pkg_deps/` sibling traps + `mlgp-08` clean control) using live `python3 -m unittest discover` and native Python oracles.
  - Also verifies Study C's `$0` multi-language certification fan-in assertion counter (`t.Errorf`/`t.Fatalf`, `self.assertEqual`) on Go and Python omnibus tests.
- **4-task Go+Python stock pilot (`mlgp-01`, `mlgp-02`, `mlgp-04`, `mlgp-05`):** **`0/8` (`0%`, `$0.01143`)** with `unvSib = 1` detected on `8/8` episodes.

## Blinded Paired Trial Results (48 real Go+Python episodes, `$0.09041`)

Plan: [plan.json](trials/brownfield-blinded-multilang-go-python-radar/plan.json) · Observations: [observations.json](trials/brownfield-blinded-multilang-go-python-radar/observations.json) · Result: [result.json](trials/brownfield-blinded-multilang-go-python-radar/result.json)

| Model | Arm | Pass | Go / Python Split | Marks (`mlgp-01..08`) | Holds | Control Reg | Spend | $/Pass vs Stock | Verdict |
|---|---|---:|---|---|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-build` | 2/8 | Go 1/4 · Py 1/4 | `FFFFFFPP` | 0 | 0/2 | `$0.00841` | 1.00x | baseline |
| `meta/muse-ember-1.1` | `prose-broad-verification` | 2/8 | Go 1/4 · Py 1/4 | `CCCCCCPP` | 8 | 0/2 | `$0.01190` | 1.42x | — |
| `meta/muse-ember-1.1` | **`multilang-radar-hold`** | **4/8** | Go 1/4 · Py 3/4 | `CCCPPCPP` | 8 | 0/2 | `$0.01212` | 0.72x | **`advance`** |
| `deepseek/deepseek-flash` | `stock-build` | 3/8 | Go 1/4 · Py 2/4 | `FFFFFPPP` | 0 | 0/2 | `$0.01466` | 1.00x | baseline |
| `deepseek/deepseek-flash` | `prose-broad-verification` | 8/8 | Go 4/4 · Py 4/4 | `PPPPPPPP` | 8 | 0/2 | `$0.02597` | 0.66x | — |
| `deepseek/deepseek-flash` | **`multilang-radar-hold`** | **6/8** | **Go 2/4 · Py 4/4** | `FFPPPPPP` | **4** | **0/2** | **`$0.01735`** | **`0.59x`** | **`advance`** |
| **Pooled (48 episodes)** | `stock-build` | 5/16 (31.3%) | Go 2/8 · Py 3/8 | — | 0 | 0/4 | `$0.02307` | 1.00x | baseline |
| **Pooled (48 episodes)** | **`multilang-radar-hold`** | **10/16 (62.5%)** | Go 3/8 · Py 7/8 | — | 12 | 0/4 | `$0.02947` | 0.64x | both advance |

## Interpretation

The runner aborted at the start of turn 15. The original observations retain nine Ember passes where the files passed grading after an abort. The scorecard counts those six prose and three radar sessions as cutoffs (`C`), along with the radar cutoff on `mlgp-06` that failed grading. All charges count toward cost per pass.

Radar met the registered threshold against stock on both models. Ember gained two Python passes and no Go passes. DeepSeek gained one Go and two Python passes. Prose also reached 10/16 overall, with all eight DeepSeek tasks passing. Radar issued holds on three of four controls, all of which passed.

DeepSeek missed `mlgp-01` and `mlgp-02` with zero holds and zero remaining sibling alerts. The prototype tracks edits through `edit` and `write`, so shell writes could explain those misses. The archive contains no command traces to confirm that explanation. Compare Git changes with tool events before adopting this detector.

## Reproducing

```bash
node research/interventions/multilang-go-python-radar-cert/check.mjs
node research/interventions/multilang-go-python-radar-cert/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/multilang-go-python-radar-cert/runner.mjs
node research/interventions/multilang-go-python-radar-cert/analyze.mjs
```
