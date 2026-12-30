# Pre-Review Probe Ratchet, Spec-Omission Grounding, Sibling & Discovered-Path Radar, Certification Fan-Out Challenge, Verification Integrity & Lifecycle Interaction Synthesis

## Empirical Motivation (`run-2026-12-29-3` Holdout Audit & Studies A–K)

1. **Authoritative-Reviewer Deference Overwriting Passing Pre-Review Probes & Omitted `<spec>` Boundaries (`Ember | go-chi-route-policy-budgets` `6/6 -> 5/6`, `Ember | k8s-parked-vs-backoff`, Studies A/D/G/I):**
   - During post-review repair, Ember rewrote its own passing `workbench/probe/main.go` expectation `"opaque-chain-explain"` from `p.Pattern == "/legacy/*"` to `"/legacy/x"` after Review-1 challenged opaque `ChainHandler` mounts while omitting the explicit `<spec>` boundary section. Across 12 DeepSeek review rounds (43 findings), 11 rounds edited production code before running a failing reproduction check.
2. **High-Fan-Out Omnibus Certification Claims (`Ember | rs-oxc-ast-policy-budgets` `2/6 -> 4/6`, `Ember | java-jackson-nested-prefix`, Study C):**
   - Certified `37` distinct requirement/edge cases across only `6` tests (`6.2:1` fan-out; `parse_budget_limits` cited `7` times while `req-2` failed).
3. **Search-Discovered & Selector-Excluded Sibling Implementation Paths (`DeepSeek | go-opa-bundle-layers` `3/6 -> 5/6`, Studies E & J):**
   - Turn 148 `grep -R "ParsedModules("` returned `./cmd/deps.go:145` alongside `./v1/bundle/store.go:1018`; DeepSeek subsequently ran `go test ./cmd -run 'TestBuild|TestCheck'` four times, excluding `cmd/deps.go` (`cmd/deps_test.go`) on every run.
4. **Temporary Dependency/Environment Substitutions & Repetitive New-Only Test Loops (`DeepSeek | ts-mikro-orm-rollback-state` `3/6`, Study H):**
   - Turn 223–233 fabricated `node_modules/knex` and `node_modules/@ark/attest` stubs before running `npx tsc --noEmit` and deleted them afterward; also ran its newly authored test file 15+ times while running `0` existing `HEAD` regression tests (`tests/issues/GH3737.test.ts`).
5. **Diagonal Single-Requirement Testing Missing Cross-Requirement & Lifecycle/Post-Error Interactions (`Ember | py-conan-local-names` `3/6`, `Ember | py-django-policy-budgets-explain`, `DeepSeek | ts-mikro-orm-rollback-state`, Studies B/F/K):**
   - Builders verified individual requirements in separate unit tests while leaving 2-way feature interactions (`known_as` × transitive/override/generator) and multi-step stateful transitions (repeated invocation, partial flush/load, error/rollback, and post-error state recovery) unexercised.

## Deterministic `$0`-LLM Runtime Mechanisms

All nine built-in guards are registered in `src/config/builtin-guards.mjs` and configured exclusively via `config.yaml` (`disabled_rules` / `behavioral_profiles`), with zero new environment variables:

1. **`pre-review-probe-ratchet` (`src/adapters/pi/probe-ratchet.mjs`, `src/adapters/pi/isolated-review.mjs` — Study A):**
   - Snapshots builder repository tests and `workbench/**` probe assertion lines before post-review repair (`O(dirty files)` fast in large monorepos), cancels pure additions via multiset subtraction, holds once (`hold: 'probe_ratchet'`) when pre-review assertions are altered or deleted, frames `rejected_findings` with a verbatim `<spec>` quote as a first-class passing path, and redacts `workbench/*` raw lines in follow-up review audit blocks.
2. **`review-spec-omission-grounding` (`src/adapters/pi/spec-omission-grounding.mjs` — Study G, double `advance` `5/16 -> 16/16`):**
   - Cross-checks incoming review findings against `<spec>` sections before repair turn 1 and attaches verbatim `[SPEC CROSS-CHECK]` excerpts when a finding challenges behavior governed by an omitted `<spec>` override or boundary clause (`0` annotations on valid reviews).
3. **`repair-repro-before-edit` (`src/adapters/pi/repair-repro-gate.mjs` — Study D):**
   - Tracks failing reproduction runs per production module stem across `edit`, `write`, and shell-write `bash` commands during post-review repair, delivering a 1-shot non-blocking `onToolResult` audit note + `firstProdEditWasReproduced` telemetry without deadlocking sprinter repair turn budgets or single-turn chained `bash` repairs.
4. **`certification-fanout-challenge` (`src/junior-protocol.mjs` — Study C, double `advance`):**
   - Scans the full `verified_requirements` payload, rejects under-asserted `4+`-claim omnibus certifications (`high_fan_out`, `assertion_deficit`, `error_clause_without_error_assertion`) with a 3-step line-to-claim proof protocol while permitting well-asserted multi-requirement interaction tests, and flags `3+`-claim tests for isolated review.
5. **`requirement-interaction-gate` (`src/adapters/pi/interaction-coverage.mjs`, `src/harness/review.mjs` — Studies B, F & K):**
   - Balanced-brace `extractBalancedDestructuredKeys`, `$0` upstream F0 matrix interaction checklist (`formatF0MatrixInteractionChecklist` in `extensions/modulator.ts`), per-test cross-requirement co-occurrence, multi-step/repeated-operation and inline-method post-error recovery checks, and `INTERACTION_REVIEW_GUIDE` in isolated review.
6. **`discovered-path-radar` (`src/adapters/pi/discovered-path-radar.mjs` — Studies E, J & K, `excludeTraits: { buildTempo: ['sprinter'] }`):**
   - Priority-directory monorepo neighborhood indexer + `git` dirty-path merging (catching shell-written files) + `package.json` `scripts.test` scope resolution; detects sibling packages and selector-excluded files (`-run`, `-k`, `-t`, `--test-name-pattern`) with `0` covering test runs.
7. **`sibling-search-tracker` (`src/adapters/pi/search-ledger.mjs`):**
   - Tracks `2..10`-file production `grep` / `rg` / `git grep` clusters when `>= 1` hit is edited while sibling hits remain unread/unedited and unruled-out (`ruled_out_siblings`).
8. **`verification-integrity` & `repetitive-new-test-breadth` (`src/adapters/pi/verification-integrity.mjs` — Study H):**
   - Withholds verification credit under temporary dependency stubs (`node_modules/` / `.venv/`), `/tmp` shims, dirty `vendor/` files, test-diff `process.env.BYPASS_*`, and `BYPASS_*`/`SKIP_*`/`MOCK_*`/`FAKE_*`/`STUB_*`/`DISABLE_*` flags in both `npm test` and `npm run test` / `pnpm run test` `scripts.test`; surfaces ranked unrun `HEAD` regression tests after `>= 3` new-only test runs.
   - Pre-review build holds (`sibling-search-tracker`, `discovered-path-radar`, `repetitive-new-test-breadth`, `requirement-interaction-gate`) consolidate behind a single 1-shot hold capped at the top 2 highest-priority items (Study K unified arbiter).
9. **Separated First-Finish (`F0`) vs. Post-Review Repair Telemetry (`src/adapters/pi/pi-hooks.mjs`):**
   - Exposes `getBuildLifecycleSummary()` and `getState().buildLifecycle` (`f0`, `reviewRounds`, `f0PreservedUnchanged`, `repairTurns`, `repairSpendUsd`, `totalRejectedFindings`, `totalMutatedPreReviewProbes`).

## Blinded 10-Task Multi-Turn Paired Live Trials (40 Episodes)

`check.mjs` verifies the ten 13-file repositories offline. Reference patches pass all 50 requirement clauses and the oracle rejects all 30 targeted mutants. The [guard tests](../../../test/probe-ratchet-search-and-interactions.test.mjs) exercise the runtime separately.

- Ember trial: [plan.json](trials/ember-probe-ratchet-search-and-interactions/plan.json) · [observations.json](trials/ember-probe-ratchet-search-and-interactions/observations.json) · [result.json](trials/ember-probe-ratchet-search-and-interactions/result.json)
- DeepSeek trial: [plan.json](trials/deepseek-probe-ratchet-search-and-interactions/plan.json) · [observations.json](trials/deepseek-probe-ratchet-search-and-interactions/observations.json) · [result.json](trials/deepseek-probe-ratchet-search-and-interactions/result.json)

| Model | Arm | Final Pass | F0 Pass | F0 Clauses | Final Clauses | `HEAD` Test Episodes | Mean Joint Tests | Probe-Ratchet Holds | Mean Turns | Total Spend |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `meta/muse-ember-1.1` | `main-post-pr936` | 10/10 | 9/10 | 49/50 | 50/50 | Unmeasured | 28.6 | 0 | 24.9 | `$0.3153` |
| `meta/muse-ember-1.1` | `probe-ratchet-search-and-interactions` | 8/10 | **9/10** | **49/50** | 40/50 | **10/10** | **30.5** | **1** | 34.1 | `$0.3589` |
| `deepseek/deepseek-flash` | `main-post-pr936` | 7/10 | 7/10 | 43/50 | 39/50 | Unmeasured | 41.3 | 0 | 50.9 | `$1.7383` |
| `deepseek/deepseek-flash` | `probe-ratchet-search-and-interactions` | **7/10** | **7/10** | 39/50 | 35/50 | **10/10** | **43.6** | 0 | **47.6** | **`$1.7186`** |

### What the trials measured

The treatment used blocking reproduction checks for both models. The bundled runner allows two review rounds and 24 turns per repair. The plans allowed up to four reviews. The runtime now delivers reproduction advice after edits without blocking them. These trials do not measure that change or isolate the effect of any single guard.

Only the treatment recorded HEAD test runs. All 20 treatment episodes registered at least one such run. Control counters stayed at their initial zero because the tracker received no events. The analysis reports those values as `null`. Future runs collect the metric in both arms while keeping guard feedback specific to the treatment.

- Ember passed 10/10 control episodes and 8/10 treatment episodes. Both arms passed 9/10 at first finish. Treatment repairs on `prsi-04` and `prsi-05` ended unfinished after scoring 5/5 and 4/5 clauses at first finish. Both recorded blocked edits. The observations do not establish what caused the cutoffs. The probe ratchet fired on `prsi-03`, which retained 5/5 clauses.
- DeepSeek passed 7/10 episodes in each arm. The treatment gained `prsi-02` and lost `prsi-09`. It reached review on eight tasks, seven with 5/5 clauses. On `prsi-05` it reached review with 4/5 and did not finish repair. On `prsi-04` and `prsi-09` the initial build ended unfinished at 56 turns.

## Running the study

`node check.mjs` from this directory uses only the bundled fixtures. Run live trials only in a disposable sandbox with no personal files, narrowly scoped provider access and restricted network egress. Set `MODULATOR_STUDY_SANDBOX=1` there to acknowledge external isolation.
