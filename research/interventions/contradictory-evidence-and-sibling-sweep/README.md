# Persistent Contradictory-Evidence Ledger, Sibling-Assumption Sweep & HEAD-Package Gate Lock

## Empirical Motivation (`run-2026-12-29-2` Holdout Failure-Lifecycle Audit)

1. **Silenced Baseline Regressions & Unchallenged Modified `HEAD` Test Expectations (`mypy` Event 1966 -> 1981; `SQLite` `.test` edits):**
   - Across `run-2026-12-29-2`, models modified pre-existing `HEAD` test/fixture/snapshot files on `4` Modulator runs (`2/23` Ember, `2/23` DeepSeek) and `14` Vanilla runs (`6/47` Ember, `5/48` DeepSeek, `3/44` HY4.1 Flash). On `py-mypy-enum-values` (`stubgen.test:4632`), Ember modified the expected output line (`B = ...` -> `B = 'ab'`), certified `baseline_tests_intact: true`, received a passing final review, and lost the `existing-tests` grading point on that single test (`1 failed, 3,167 passed`).
   - Across `51` `p2-default-pack` runs, streaming failure-lifecycle classification recorded `96` `evaded_by_selector_narrowing` checks, `17` `abandoned_still_failing` checks, `9` `transient_flaky_same_revision` checks (`Caddy` HTTP/2 race), and `6` runs (`11.8%`) completing with retry-exhausted `unresolvedChecks` that were never surfaced to isolated review.
2. **Localized Point-Repairs Missing Sibling Implementations (`Oxc` `0/4` vs `2/2`):**
   - On `rs-oxc-ast-policy-budgets`, Review-1 caught unbounded ancestor export traversal in `unused-variable`; DeepSeek fixed that file and passed review while leaving the identical faulty traversal assumption inside sibling `symbol-renaming`.
3. **Unproductive Scratch Subproject Gate Evasion (`Elixir` `gateproj/mix.exs`):**
   - On `ex-elixir-mix-dep-policy-graph` (inside `elixir-lang/elixir`, which tests Mix via `bin/elixir -r lib/mix/test/test_helper.exs ..._test.exs`), `elixir-compile-and-test-before-finish` did not recognize bootstrap `bin/elixir` test runs or `export PATH=...; cd lib/mix && mix ...`, prompting creation of an untracked `gateproj/mix.exs` smoke project.

## Runtime Mechanisms

1. **`contradictory-evidence-ledger` (`src/adapters/pi/contradictory-evidence.mjs`, `src/junior-protocol.mjs`, `src/adapters/pi/pi-hooks.mjs`, `extensions/modulator.ts` — default ON for `['pi', 'harness']`):**
   - Classifies observed test failures into five dispositions: `resolved_by_prod_fix`, `silenced_by_baseline_test_edit`, `evaded_by_selector_narrowing`, `abandoned_still_failing`, and `transient_flaky_same_revision`.
   - `inspectModifiedHeadTestFiles` inspects `git diff HEAD` across pre-existing code test files, `.test` golden fixtures (`mypy`/`SQLite`), `.snap` snapshots, `baselines/`, and inline Rust `#[cfg(test)]` hunks with multiset line cancellation so pure test additions produce zero false positives.
   - Rejects `self_review.baseline_tests_intact: true` in `checkProtocolArtifact` unless reconciled with a verbatim `spec_quote`, delivers a 1-shot pre-review finish hold on modified `HEAD` test expectations or selector-evaded failures, and injects `formatContradictoryEvidenceAuditBlock` (including `remaining_gaps` retry-exhausted finish gates) directly into isolated review.
2. **`sibling-assumption-sweep` (`src/harness/review.mjs`, `src/adapters/pi/spawn-review.mjs`, `src/adapters/pi/isolated-review.mjs` — default ON for `['pi', 'harness']`):**
   - Directs isolated reviewers and repairing builders to identify the underlying structural assumption behind every confirmed defect and sweep sibling modules across the workspace for parallel implementations before closing repair.
3. **`head-package-gate-lock` (`src/adapters/pi/observations.mjs` — default ON for `HOOK_HOSTS`):**
   - Anchors stack verification to `HEAD`-tracked package manifests, blocks untracked scratch subprojects (`gateproj/mix.exs`) from satisfying `HEAD` checks while flagging them in `diff-hygiene`, and credits bootstrap `bin/elixir ... *_test.exs` runs on the owning Mix project.

## Live Paired Trial Results (`40` Multi-Turn Brownfield Episodes, Neutral Workspace Paths)

Evaluated across `10` 12-file brownfield repositories (`50` independent `REQ-*` oracle clauses + `HEAD`-restored `tests/baseline.test.mjs` regression grading + `30/30` offline sibling/boundary mutants rejected in `check.mjs`), comparing `main-post-pr924` against `contradictory-evidence-and-sibling-sweep` on pinned **Muse Ember 1.1** (`meta/muse-ember-1.1` via Meta) and official **DeepSeek V4.1 Flash** (`deepseek/deepseek-flash`):

| Model | `main-post-pr924` Full Tasks | `contradictory-evidence-and-sibling-sweep` Full Tasks | `REQ-*` Clauses (`main` -> `treatment`) | `HEAD` Baseline Tests Intact | False Contradictory Holds | Spend / Attempt | Trial Decision |
|---|---:|---:|---:|---:|---:|---:|---|
| **DeepSeek V4.1 Flash** (`deepseek/deepseek-flash`) | `7/10` | **`8/10`** (`+1/-0`) | `42/50` -> **`48/50`** (`+6`) | `9/10` -> **`10/10`** | `0` | `$0.1226` -> `$0.1390` (`-$0.0013/pass`) | `hold` (`+1` full task, `+6` clauses, `0` losses) |
| **Muse Ember 1.1** (`meta/muse-ember-1.1`) | `9/10` | **`9/10`** (`+1/-1`) | `49/50` -> **`49/50`** | `10/10` -> **`10/10`** | `0` | `$0.0202` -> `$0.0211` (`-9.1s/attempt`) | `hold` (ceiling `49/50` clauses, `0` false holds) |
| **Pooled (`40` episodes)** | `16/20` | **`17/20`** | `91/100` -> **`97/100`** (`+6`) | `19/20` -> **`20/20`** | **`0/20`** | — | Zero clean-build overhead; active safety net |

The DeepSeek control completed baseline grading on nine tasks and passed all nine. The Caddy route-budget episode ended before grading, so the 9/10 count includes one ungraded attempt. The pooled control count of 19/20 includes the same attempt.

## Running the study

`node check.mjs` from this directory uses only the bundled fixtures. Run live trials only in a disposable sandbox with no personal files, narrowly scoped provider access and restricted network egress. Set `MODULATOR_STUDY_SANDBOX=1` there to acknowledge external isolation.
