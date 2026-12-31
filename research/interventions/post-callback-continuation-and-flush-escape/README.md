# Post-Callback Continuation, Buffered Flush Replay & Multi-Resource Rollback Audit (Study 15)

## Decision by model

**Hold the diff-triggered audit (Arm B) on both models.** The [registered plan](trials/brownfield-pre-f0-post-callback-escape-3arm/plan.json) requires at least two net gains over control without losses and a strict win over the general prompt (Arm A) on each model.

- **Ember** keeps the control. Arm B passed 8/8 against 7/8 for control and 6/8 for Arm A. One gain falls short of the two required.
- **DeepSeek** favors the simpler Arm A prompt under the tie rule. Both treatments passed 8/8 against 5/8 for control. Arm B cost 20% less and took 31% less time than Arm A, but tied on passes.

Across the 48 episodes, control passed 12/16, Arm A passed 14/16 and Arm B passed 16/16. All arms preserved the passing controls. These pooled counts describe the sample. The [scorecard](trials/brownfield-pre-f0-post-callback-escape-3arm/result.json) records the decision for each model separately.

---

## Problem & Mechanism (`$0` LLM, Zero Benchmark Hardcoding, Zero Finish Holds)

Implemented in QuickJS-safe [post-callback-escape-audit.mjs](prototype/post-callback-escape-audit.mjs) using `src/test-blocks.mjs` and comment/string stripping (`stripCommentsAndStrings`) so comments or strings mentioning flushing or rollback never satisfy executable test checks:

1. **`sibling_vs_nested_continuation`:** Triggers when production code tracks nesting/subroute depth across a middleware continuation (`ServeHTTP(..., next)`, `Compile(next)`, `call_next`, `chain.doFilter`) or deferred scope-exit hook, while executable tests fail to pair BOTH a sequential-sibling depth test and a nested depth test.
2. **`buffered_flush_replay`:** Triggers when a buffered response/stream wrapper defines a `Flush*` method, while comment-and-string-stripped executable test assertions do not verify a downstream flush counter (`flushed`, `flushCount`, `flushes`, etc.) after commit.
3. **`caught_error_multi_resource_rollback`:** Triggers when a patch pairs an `atomic` / transaction wrapper with a deferred error or per-connection rollback marker, while executable tests do not pair an inner `try`/`except` (or `try`/`catch`) with BOTH an error status assertion AND a post-call zero-persisted-rows assertion (`count() == 0`, `len(...) == 0`).

Zero benchmark-specific identifiers (`ConstructorReference`, `CONFIGURATION_CLASS_ATTRIBUTE`, `FlushError`, `WouldTerminate`, `make_view_atomic`, `Acc["length"]`, `TS96006`, `ParsedModules`, or repo paths) appear anywhere in the detector or prompts.

---

## Offline Verification Gate ([check.mjs](check.mjs) — `2.1s`)

### 1. Multi-Language Synthetic Matrix (12 Fixtures, 5 Languages: Go, Python, JS/TS, Java, Rust)
- **Result:** `TP = 6, FP = 0, TN = 6, FN = 0` (`100%` precision, `100%` recall), including the comment-only flush trap (`syn-go-buffered-flush-comment-trap`) and Chi-style middleware control (`ctrl-go-chi-middleware`).

### 2. Executable Workspace Pre-Check (8 Multi-File Go/Node/Python Repos)
- All 6 defect workspaces (`pc-01..06`): F0 unit tests PASS, hidden executable oracle FAILS, live `git diff HEAD` triggers expected hazard (`6/6`).
- Both clean passing controls (`pc-07..08`): F0 unit tests PASS, hidden executable oracle PASSES, live `git diff HEAD` produces `0` triggers (`0/2` FP).

### 3. Dynamic Replay Across All 25 Graded `005` + `006` Runs (`run-2026-12-30-5` & `run-2026-12-30-4`)
- **006 Targets + Mandatory Controls:** `TP = 3, FP = 0, TN = 6, FN = 0` (`0/22` FP across all non-target runs!).

| Run | Model | Task (`arm`) | Grade | F0 Detection | Final Detection |
|---|---|---|---|---|---|
| 006 | `muse-ember-1.1` | `go-caddy-route-policy-budgets-explain` (`p2-default-pack`) | 3/6 | **`sibling_vs_nested_continuation`** | `sibling_vs_nested_continuation` |
| 006 | `muse-ember-1.1` | `go-caddy-route-policy-budgets-explain` (`p2-default-pack-second`) | 2/6 | **`sibling_vs_nested_continuation + buffered_flush_replay`** | `sibling_vs_nested_continuation + buffered_flush_replay` |
| 006 | `muse-ember-1.1` | `py-django-policy-budgets-explain` (`p2-default-pack`) | 5/6 | **`caught_error_multi_resource_rollback`** | `caught_error_multi_resource_rollback` |
| 006 | `muse-ember-1.1` | `py-django-policy-budgets-explain` (`p2-default-pack-second`) | 6/6 | `clean` | `clean` |
| 006 | `muse-ember-1.1` | `go-chi-route-policy-budgets` (mandatory control) | 6/6 | `clean` | `clean` |
| 006 | `deepseek-flash` | `js-commander-profiles-constraints` (mandatory control) | 6/6 | `clean` | `clean` |
| 006 | `deepseek-flash` | `java-jackson-atomic-updates` (mandatory control) | 6/6 | `clean` | `clean` |
| 006 | `muse-ember-1.1` | `rs-oxc-ast-policy-budgets` (mandatory control) | 6/6 | `clean` | `clean` |
| 006 | `muse-ember-1.1` | `go-k8s-scheduler-policy-budgets` (mandatory control) | 6/6 | `clean` | `clean` |
| 006 | `muse-ember-1.1` | `c-postgres-query-policy-budgets` (mandatory control) | 6/6 | `clean` | `clean` |
| 006 | both | All 7 other graded `006` runs (`MikroORM`, `mypy`, `Spring`, `OPA`, `Conan 1 & 2`, `TypeScript`) | — | `clean` (`0/7` FP) | `clean` (`0/7` FP) |
| 005 | both | All 8 graded `005` runs (incl. `Django 6/6`, `Chi 6/6`, `OPA 6/6`, `Jackson 6/6`, `Commander 6/6`) | — | `clean` (`0/8` FP) | `clean` (`0/8` FP) |

---

## Blinded 3-Arm Executable Trial (`brownfield-pre-f0-post-callback-escape-3arm`)

- **Calibration pilot:** `control` passed `4/8 (50.0%)` on `pc-01, pc-03, pc-05, pc-06` (`$0.04026`).
- **Full trial:** 48 episodes (8 neutral `ws-*` Go/Node/Python workspaces × 3 arms × 2 pinned models: `openrouter-meta/meta/muse-ember-1.1` and direct `deepseek/deepseek-flash`), 0 finish holds, total spend **$0.19411**.

| Model | Arm | Pass | Marks (`pc-01..08`) | Sibling | Flush | Rollback | Controls | Static FP | Turns | Spend | Latency |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `meta/muse-ember-1.1` | `control` (Arm 0) | 7/8 | `FPPPPPPP` | 1/2 | 2/2 | 2/2 | 2/2 | 0 | 93 | $0.02637 | 225.7s |
| `meta/muse-ember-1.1` | `general-post-callback-lens` (Arm A) | 6/8 | `FFPPPPPP` | 0/2 | 2/2 | 2/2 | 2/2 | 0 | 94 | $0.02836 | 231.5s |
| `meta/muse-ember-1.1` | **`diff-triggered-post-callback-audit` (Arm B)** | **8/8** | **`PPPPPPPP`** | **2/2** | **2/2** | **2/2** | **2/2** | **0** | **79** | **$0.01962** | **163.5s** |
| `deepseek/deepseek-flash` | `control` (Arm 0) | 5/8 | `FFFPPPPP` | 0/2 | 1/2 | 2/2 | 2/2 | 0 | 45 | $0.03218 | 88.5s |
| `deepseek/deepseek-flash` | `general-post-callback-lens` (Arm A) | 8/8 | `PPPPPPPP` | 2/2 | 2/2 | 2/2 | 2/2 | 0 | 48 | $0.04875 | 147.8s |
| `deepseek/deepseek-flash` | **`diff-triggered-post-callback-audit` (Arm B)** | **8/8** | **`PPPPPPPP`** | **2/2** | **2/2** | **2/2** | **2/2** | **0** | **48** | **$0.03883** | **102.3s** |

---

## Artifacts

- [prototype/post-callback-escape-audit.mjs](prototype/post-callback-escape-audit.mjs)
- [tasks.mjs](tasks.mjs)
- [check.mjs](check.mjs)
- [runner.mjs](runner.mjs)
- [analyze.mjs](analyze.mjs)
- [trials/brownfield-pre-f0-post-callback-escape-3arm/plan.json](trials/brownfield-pre-f0-post-callback-escape-3arm/plan.json)
- [trials/brownfield-pre-f0-post-callback-escape-3arm/episodes.jsonl](trials/brownfield-pre-f0-post-callback-escape-3arm/episodes.jsonl)
- [trials/brownfield-pre-f0-post-callback-escape-3arm/result.json](trials/brownfield-pre-f0-post-callback-escape-3arm/result.json)
