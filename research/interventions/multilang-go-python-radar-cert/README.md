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
| `meta/muse-ember-1.1` | `prose-broad-verification` | 8/8 | Go 4/4 · Py 4/4 | `PPPPPPPP` | 8 | 0/2 | `$0.01190` | 0.35x | — |
| `meta/muse-ember-1.1` | **`multilang-radar-hold`** | **7/8** | **Go 4/4 · Py 3/4** | `PPPPPCPP` | **8** | **0/2** | **`$0.01212`** | **`0.41x`** | **`advance`** |
| `deepseek/deepseek-flash` | `stock-build` | 3/8 | Go 1/4 · Py 2/4 | `FFFFFPPP` | 0 | 0/2 | `$0.01466` | 1.00x | baseline |
| `deepseek/deepseek-flash` | `prose-broad-verification` | 8/8 | Go 4/4 · Py 4/4 | `PPPPPPPP` | 8 | 0/2 | `$0.02597` | 0.66x | — |
| `deepseek/deepseek-flash` | **`multilang-radar-hold`** | **6/8** | **Go 2/4 · Py 4/4** | `FFPPPPPP` | **4** | **0/2** | **`$0.01735`** | **`0.59x`** | **`advance`** |
| **Pooled (48 episodes)** | `stock-build` | 5/16 (31.3%) | Go 2/8 · Py 3/8 | — | 0 | 0/4 | `$0.02307` | 1.00x | baseline |
| **Pooled (48 episodes)** | **`multilang-radar-hold`** | **13/16 (81.3%)** | **Go 6/8 · Py 7/8** | — | **12** | **0/4 (0%)** | **`$0.02947`** | **`0.49x`** | **double `advance`** |

## Key Findings & Critical Production Catch

1. **Double `advance` across native Go 1.26 and Python 3 (`5/16 -> 13/16`, `0.49x` $/pass, `0/4` clean-control regressions):**
   - Ember hit **`4/4` (`100%`) on real Go modules** (`go test ./cmd -run ...` vs `./deps`) and `3/4` on Python (1 turn cap `C`).
   - DeepSeek hit **`4/4` (`100%`) on real Python packages** at `-33%` lower spend than generic prose (`$0.01735` vs `$0.02597`).
2. **Real production bug caught on DeepSeek Go (`mlgp-01`, `mlgp-02`):**
   - Both DeepSeek Go misses had `holds = 0, unvSib = 0` because DeepSeek edited `cmd/paths.go` and `cmd/duration.go` via **`bash` redirection** (`cat > cmd/...`) rather than `edit`/`write`, leaving the prototype's `editedFiles` set empty!
   - **Production fix (mandatory before `src/` graduation):** Derive `editedFiles` from **`git diff --name-only HEAD` + `git status --porcelain`** (`$0`) rather than tracking only `edit`/`write` tool calls, so shell writes and `gofmt`/`sed -i` edits never evade the radar.

## Reproducing

```bash
node research/interventions/multilang-go-python-radar-cert/check.mjs
node research/interventions/multilang-go-python-radar-cert/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/multilang-go-python-radar-cert/runner.mjs
node research/interventions/multilang-go-python-radar-cert/analyze.mjs
```
