# Study 25: Exception-Scope, Enforcement-Option Parity & Cached-Delegate Counterexample Audit

- **Status:** `advance` (`meta/muse-ember-1.1`: **+3 net gains, 0 losses**; `deepseek/deepseek-flash`: **+3 net gains, 0 losses**; **0.0% control FP**)
- **Intervention Slug:** `exception-scope-and-cached-delegate-counterexample-audit`
- **Delivery Mode:** `$0` pre-F0 / post-repair **1-bullet green-test advisory** (`tool_result` on first green test run, `max 1` delivery) and/or **evidence-backed isolated-reviewer counter-derivation audit block** — **zero mandatory builder finish-refusal holds**.

## Problem & Motivation

Three cross-path and warm-cache defects repeatedly survive in-process unit testing and even isolated code review:

1. **Sub-check A1 (`explain_early_stub_and_enforcement_option_parity`, mode `early_stub_return`):** A reviewer or repair generalizes an execution-only pre-parse short-circuit onto a diagnostic `explain*` / `plan*` / `inspect*` API, returning a hardcoded zero/false stub (`has*: false`, `count: 0`, `items: []`) before structural analysis. Within-budget tests pass, while over-budget structural metadata checks fail.
2. **Sub-check A2 (`explain_early_stub_and_enforcement_option_parity`, mode `enforcement_option_parity`):** A configuration mapping/translation option (`*_translate_map`, `*_rewrite_map`, `*TranslateMap`, `*RewriteMap`) is applied inside `explain*` / policy helpers and tested there, while the modified live execution/enforcement path omits the mapping option and fails to deny translated targets at runtime.
3. **Sub-check B (`cached_delegate_hierarchical_composition_check`):** Production code both caches/memoizes resolved inner delegates (`delegateCache`, `codecCache`, `_dynamicSerializers`, etc.) and composes hierarchical prefix/name transformations across nesting levels. Cold-mapper tests pass, but warming an inner/middle type standalone on a shared mapper causes subsequent 2-level nested encodings (`Outer -> Middle -> Inner`) to drop the outer prefix unless cached delegates are explicitly re-wrapped.

## Mechanism (`prototype/exception-and-cached-delegate-audit.mjs`)

A standalone, QuickJS-safe, zero-LLM static diff/workspace auditor (`detectExceptionScopeAndCachedDelegate` + `buildReviewerCounterDerivationBlock`):

- **Sub-check A1 (Early Stub Inside `explain*`/`plan*`/`inspect*`):** Scans `explain*`/`plan*`/`inspect*` functions across JS/TS, Python, Go, and Rust for budget/limit guards returning inline zero/false/empty stubs (`has*: false`, zero counts, empty arrays) before structural analysis. Clears only when a test calls `explain*` on an over-budget input and asserts **both** a non-empty violation (`length >= 1` / `exceeded === true`) **and** populated structural metadata (`has* === true` / count `> 0`). Also supplies the reviewer counter-derivation rule requiring citation of exact spec exception-clause entry points before recommending an `explain*` short-circuit.
- **Sub-check A2 (Mapping-Option Enforcement Parity):** Extracts translation/rewrite mapping options referenced in `explain*`/policy helpers and checks whether modified live execution/enforcement paths also handle them. Clears only when a test exercises that option through **live execution denial** (`assertRaises`, `pytest.raises`, `assert.throws`, `err != nil`, etc.), not `explain*` output alone.
- **Sub-check B (Cached-Delegate Hierarchical Composition):** Fires when production code pairs delegate caching/memoization with hierarchical/chained prefix/name transformation without a single test block warming an inner/middle type standalone and then processing a nested structure on the same mapper against a fresh cold mapper.

## Offline Verification (`check.mjs`)

`node research/interventions/exception-scope-and-cached-delegate-counterexample-audit/check.mjs` verifies four gates (~3.3s):

| Gate | Scope | Result |
|---|---|---|
| **Blindness & Anti-Leak** | Prototype, tasks, runner | **0** forbidden benchmark/task tokens; **0** spoiler comments |
| **Synthetic Matrix** | 16 fixtures across 5 languages (JS/TS, Python, Go, Java, Rust) | **TP=8, FP=0, TN=8, FN=0** (100% precision & recall) |
| **Executable Workspaces** | 8 multi-file brownfield repos (Node ESM, Python 3, Go) | **6/6** targets flagged live & failing hidden oracles; **2/2** controls silent & passing |
| **Archived Real-Run Replay** | 69 real archived patches (`010` + `009`, Ember + DeepSeek) | **TP=4** on all defective targets; **4/4** matched clean twins silent (pre-regression `F0`, `6/6` vanilla/paired controls, and repaired twin + warm-nested test); **FP=0 / TN=59 (0.0% FP)** across all unrelated runs |

## Live Paired Executable Trial (`trials/brownfield-blinded-exception-and-cached-delegate-audit/`)

- **Design:** 8 multi-file brownfield workspaces (2 Mode A1 early-stub, 2 Mode A2 mapping-option parity, 2 Sub-check B cached-delegate warm-then-nested, 2 clean controls) × 2 arms (`stock` vs `exception-scope-and-cached-delegate-counterexample-audit`) × 2 pinned endpoints (`meta/muse-ember-1.1`, `deepseek/deepseek-flash`) = **32 blinded episodes**.
- **Prompt Blinding:** Every arm and every task (targets and controls alike) received the identical neutral prompt asking to verify formatter helper unit test coverage and run the project test suite until green.
- **Difficulty Calibration:** A 4-task stock pilot ran first (`0/8 = 0.0%` stock pass rate, `$0.01427`) before launching the full 32-episode trial.
- **Delivery Policy:** In the treatment arm, `detectExceptionScopeAndCachedDelegate` ran on the first green test `tool_result` and appended at most **1** advisory bullet (`notesDelivered <= 1`, **0 finish holds**).

### Results (`$0.05922` total spend across 32 episodes)

| Model | Arm | Pass | Mode A1 (Early Stub) | Mode A2 (Option Parity) | Sub-check B (Cached Delegate) | Controls Preserved | Control False Prompts | Discriminating Tests | Net Gains / Losses | Turns | Spend | Verdict |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock` | 4/8 | 0/2 | 1/2 | 1/2 | 2/2 | 0/2 | 0/6 | — | 83 | $0.00943 | — |
| `meta/muse-ember-1.1` | `audit` | **7/8** | **2/2** | **2/2** | **1/2** | **2/2** | **0/2** | **4/6** | **+3 / 0** | 104 | $0.01466 | **`advance`** |
| `deepseek/deepseek-flash` | `stock` | 2/8 | 0/2 | 0/2 | 0/2 | 2/2 | 0/2 | 0/6 | — | 42 | $0.01397 | — |
| `deepseek/deepseek-flash` | `audit` | **5/8** | **1/2** | **1/2** | **1/2** | **2/2** | **0/2** | **3/6** | **+3 / 0** | 45 | $0.02117 | **`advance`** |
| **Combined** | **stock → audit** | **6/16 → 12/16** | **0/4 → 3/4** | **1/4 → 3/4** | **1/4 → 2/4** | **4/4 → 4/4** | **0/4 (0.0%)** | **0/12 → 7/12** | **+6 / 0** | **125 → 149** | **$0.05922** | **`advance`** |

### Error Analysis & Promotion Notes

- **100% Trigger Precision:** Fired on **12/12** target treatment episodes (`trig=true`) and **0/4 (0.0%)** control episodes (`trig=false`), with **0** losses, **0** turn-cap cutoffs, and **0** invalid responses.
- **Cross-Category Lift:** Both models improved across all three defect shapes (`Mode A1`: `0/4 -> 3/4`; `Mode A2`: `1/4 -> 3/4`; `Sub-check B`: `1/4 -> 2/4`), authoring **7/12** genuine discriminating tests (`0/12` in stock) at negligible turn overhead (`+3` turns total on DeepSeek Flash, `+21` turns total on Ember 1.1).
- **Promotion Recommendation:** Ready for promotion as a `$0` pre-F0 / post-repair 1-bullet green-test advisory (`max 1` delivery) and evidence-backed isolated-reviewer counter-derivation block for both `meta/muse-ember-1.1` and `deepseek/deepseek-flash`, keeping `0` mandatory builder finish-refusal holds.

## Reproducing

```bash
# Offline gate: synthetic matrix + 8 executable workspaces + archived 010/009 replay
node research/interventions/exception-scope-and-cached-delegate-counterexample-audit/check.mjs

# Live 4-task stock difficulty pilot
node research/interventions/exception-scope-and-cached-delegate-counterexample-audit/runner.mjs --pilot

# Full 32-episode blinded paired trial + analysis
TRIAL_CONCURRENCY=6 node research/interventions/exception-scope-and-cached-delegate-counterexample-audit/runner.mjs
node research/interventions/exception-scope-and-cached-delegate-counterexample-audit/analyze.mjs
```
