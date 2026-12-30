# Stateful Lifecycle & Repeated-Operation Interaction Gap Seeding (Study F)

Pure-research, strictly blinded, language-agnostic `$0`-LLM study testing whether statically checking stateful service entrypoints for **missing repeated-operation, post-error recovery, and multi-operation transition-sequence tests** during **initial `build`** catches partial-state, lock-leak, cache-poisoning, double-release, mid-emit unsubscribe, and LRU-recency bugs on DeepSeek Flash and Muse Ember 1.1.

## Motivation

Benchmark analysis highlighted two converging observations:
1. Review rescues only `15–20%` of initial build failures (`80–85%` stay unresolved), placing the highest leverage on catching overlooked behaviors during initial `build`.
2. DeepSeek specifically misses combinations involving **ordering, lifecycle transitions, partial state, and repeated operations** even when individual helpers pass unit tests.

## Mechanism

Standalone `$0`-LLM, language-agnostic prototype in [prototype/lifecycle-gaps.mjs](prototype/lifecycle-gaps.mjs) (zero changes to `src/` or `test/`, zero V8 or Node-loader hooks):
1. Scans `src/services/` for stateful services (`Map`/`Set`, array mutation, locks, caches, pools, listeners) and error/rollback paths (`throw`/`catch`/`ok: false`).
2. Splits workspace test files into per-test blocks (`test(...)` / `it(...)` / `def test_...` / `func Test...`) and checks 3 concrete `$0` invariants on the service operations (excluding factory functions like `create*`):
   - `repeated_operation`: invokes service operation(s) `>= 2` times on the same state instance.
   - `post_error_recovery`: triggers an error/failure/throw and asserts subsequent state/call recovery on the same instance.
   - `lifecycle_transition_sequence`: combines `>= 2` service methods across `>= 3` sequential calls in one test.
3. At `agent_before_settle` (max 1 hold), refuses finish once naming ONLY the missing stateful lifecycle checks; stays silent when already covered.

## Calibration & Offline Audit

- Strict offline check ([check.mjs](check.mjs)):
  - Enforces neutral `ws-` temp workspaces and zero task ID / arm / `fail` / `clean` / `bug` / `trap` leakage.
  - Audits 8 11-file stateful repos (`lsis-01..06` lifecycle traps; `lsis-07..08` lifecycle-safe clean controls verified by independent stateful oracles).
  - Confirms `$0` `analyzeLifecycleGaps` flags `6/6` naive single-feature patches (`node --test` green yet lifecycle oracle fails).
- **Calibrated 4-task stock pilot (`lsis-01`, `lsis-02`, `lsis-04`, `lsis-06`):** **`1/8` (`13%`, `$0.01074`)** (`0/4` Ember, `1/4` DeepSeek).

## Blinded Paired Trial Results (48 episodes, `$0.11740`)

Plan: [plan.json](trials/brownfield-blinded-lifecycle-gaps/plan.json) · Observations: [observations.json](trials/brownfield-blinded-lifecycle-gaps/observations.json) · Result: [result.json](trials/brownfield-blinded-lifecycle-gaps/result.json)

| Model | Arm | Pass | Marks (`lsis-01..08`) | Holds | Lifecycle Gaps Left | Clean Control Regressions | Spend | $/Pass vs Stock | Verdict |
|---|---|---:|---|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-build` | 2/8 | `FFFFFFPP` | 0 | 13 | 0/2 | `$0.00843` | 1.00x | baseline |
| `meta/muse-ember-1.1` | `prose-lifecycle-reminder` | 6/8 | `PCPPPCPP` | 8 | 1 | 0/2 | `$0.01756` | 0.69x | 2 caps (`C`) |
| `meta/muse-ember-1.1` | **`lifecycle-gap-hold`** | **5/8** | `PPPCCCPP` | **7** | **1** | **0/2** | **`$0.01748`** | **`0.83x`** | **`advance`** (3 `C` caps) |
| `deepseek/deepseek-flash` | `stock-build` | 3/8 | `FFPFFFPP` | 0 | 13 | 0/2 | `$0.01422` | 1.00x | baseline |
| `deepseek/deepseek-flash` | `prose-lifecycle-reminder` | 8/8 | `PPPPPPPP` | 8 | 0 | 0/2 | `$0.03006` | 0.79x | — |
| `deepseek/deepseek-flash` | **`lifecycle-gap-hold`** | **8/8** | **`PPPPPPPP`** | **7** | **0** | **0/2** | **`$0.02966`** | **`0.78x`** | **`advance`** |
| **Pooled (48 episodes)** | `stock-build` | 5/16 (31.3%) | — | 0 | 26 | 0/4 | `$0.02264` | 1.00x | baseline |
| **Pooled (48 episodes)** | **`lifecycle-gap-hold`** | **13/16 (81.3%)** | — | **14** | **1** | **0/4 (0%)** | **`$0.04714`** | **`0.80x`** | **double `advance`** |

## Key Findings

1. **Direct win on DeepSeek (`3/8 -> 8/8`, `0.78x` $/pass, `gaps 13 -> 0`, silent on clean control `lsis-07`):** Whereas Study B's option-flag pairwise co-occurrence matrix held on DeepSeek (`7/8 -> 7/8`), targeting **stateful lifecycle invariants** (repeated calls, post-error recovery, multi-op transitions) lifted DeepSeek from `3/8` to a clean `8/8`, slightly faster and cheaper than unconditional prose.
2. **Ember hit `advance` (`2/8 -> 5/8`, `0.83x` $/pass) but hit 3 turn-cap timeouts (`C`) on `lsis-04`, `lsis-05`, `lsis-06`:** Unlike `prose-lifecycle-reminder` (`6/8`, 2 `C` caps), listing 2–3 missing lifecycle patterns at once caused Ember to exceed the 14-turn session budget on 3 tasks — indicating that a production version should cap hold prompts to **1–2 concise bullets** for slower/more verbose models like Ember.

## Reproducing

```bash
node research/interventions/lifecycle-stateful-interaction-seeding/check.mjs
node research/interventions/lifecycle-stateful-interaction-seeding/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/lifecycle-stateful-interaction-seeding/runner.mjs
node research/interventions/lifecycle-stateful-interaction-seeding/analyze.mjs
```
