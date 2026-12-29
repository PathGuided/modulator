# Immutable Pre-Edit Verification Obligation Ledger, Typed Evidence Taxonomy & Execution-Reconstructed Verification

## Empirical Motivation (`run-2026-12-29-2` Holdout & HALO Audit)

1. **Certification-Induced Obligation Erosion (`mypy` Event 526 -> 3554 -> 3756 -> 3939; `Elixir` `allow`/`deny` collapse):**
   - Across `22/23` holdout Ember runs, initial manual `certification` was rejected (often because exploratory probes ran in the out-of-checkout workbench, which `resolveCheckoutFile` rejected).
   - `checkProtocolArtifact` in `src/junior-protocol.mjs` explicitly advised: `"Submit a new matrix first if the recorded one no longer matches the task"`, and `extensions/modulator.ts` silently overwrote `v2MatrixRows` with zero history or reconciliation. Four Ember runs rewrote their requirements matrix to erase or collapse hard obligations (`mypy` warm-cache + daemon -> 1 incremental alias test; `Elixir` separate `allow`/`deny` options -> generic validation).
2. **Certification Validator Loopholes (HALO Findings):**
   - `checkProtocolArtifact` accepted documentation/changelog files (`CHANGELOG.md`, `README.md`, `.d.ts`) as `test_file` whenever `sourceText.includes(testName)` matched, and accepted static typecheck/compile commands (`tsc --noEmit`, `pyright`, `mypy`, `cargo check`, `mix compile`, `eslint`) as `last_run_command` proving runtime `verified_cases`.

## Runtime Mechanisms

1. **`immutable-obligation-ledger` (`src/junior-protocol.mjs`, `extensions/modulator.ts` — default ON for Pi):**
   - Freezes `v2InitialMatrixRows` (`v0`) permanently on first `matrix` submission and removes `"Submit a new matrix first..."` from certification rejections.
   - `reconcileMatrixRevision` allows requirements to evolve by adding obligations, 1-to-1 `superseded_by` replacement (blocking N-to-1 collapsing of distinct `v0` obligations), or spec-quoted `not_required_by_spec` exclusions (still surfaced verbatim to isolated review).
   - Separates evidence into `permanent_test` (executable checkout test files + runtime test commands, rejecting `isNonTestArtifactFile` docs/changelogs/`.d.ts` and static-only commands), `workbench_probe` (out-of-checkout workbench commands), and `static_check` (`tsc`, `pyright`, `mypy`, `cargo check`, `mix compile`, `eslint`, `node --check`).
   - Appends `formatObligationEvidenceAuditBlock` to `buildReviewTask` so isolated review always audits every original `v0` obligation against categorized observed execution evidence and 80-line on-disk test excerpts.
2. **`reconstructed-verification-evidence` (`src/junior-protocol.mjs`, `extensions/modulator.ts`, `src/config/builtin-guards.mjs` — trait-gated to `buildTempo: ['sprinter']`):**
   - Reconstructs `{ permanentTests, workbenchProbes, staticChecks, editedTestFiles, uncoveredObligations }` deterministically from observed session execution (`reconstructVerificationLedger`) and holds `modulator_complete_build` once in plain English (`evaluateReconstructedObligationGate`) when post-edit runtime repository tests did not run or any `v0` obligation has zero detected repository test coverage.

## Running the study

`node check.mjs` from this directory uses only the bundled fixtures. Run live trials only in a disposable sandbox with no personal files, narrowly scoped provider access and restricted network egress. Set `MODULATOR_STUDY_SANDBOX=1` there to acknowledge external isolation. The flag cannot create or verify it. Child processes have limited Node permissions and a separate environment. These precautions alone cannot contain untrusted code.

## Pre-Registered Controlled Trials (`90` Live Paired Episodes Across 4 Trials)

**Historical scoring limitation.** The original grader reloaded the entry point for the final assessment but could reuse modules cached before repair. Post-repair grades and comparisons that depend on them are provisional. The saved observations cannot show which repairs changed those modules. Initial (F0) scores are unaffected by this cache issue. The table reports the original runs. Future grades use a fresh process for each snapshot.

| Trial ID | Model | Design | Control (`mutable-matrix-manual-cert`) | Treatment (`immutable-obligations-reconstructed-evidence`) | Key Telemetry & Contrast | Decision |
|---|---|---|---:|---:|---|---|
| `ember-immutable-obligations-vs-reconstructed` | `meta/muse-ember-1.1` | 30 episodes (3 arms, `<=28` build + `<=16` repair turns) | `7/10` (`F0` clauses **`35/50` [70%]**, `10/10` cert-rej episodes, `17` cert rejs, `3` dropped `v0` obligations) | **`8/10`** (`F0` clauses **`48/50` [96%]**, `0` cert rejs, `0` dropped obligations, `-18.3% $/pass`); Arm 2 (`immutable-ledger-manual-cert`): `6/10` (`30/50`, `0` dropped obligations, `10` cert rejs) | Proved manual cert consumes sprinter build budget; diagnosed missing per-obligation coverage check (`REQ-5`) & 16-turn repair cap | `retire` (pre-fix 2 losses) |
| `ember-reconstructed-obligation-coverage` | `meta/muse-ember-1.1` | 20 episodes (`uncoveredObligations` + `<=46` build / `<=24` repair turns) | `9/10` (`49/50` clauses, `10/10` cert-rej episodes, `13` cert rejs, `$0.0292/pass`, `191.3s/att`) | **`9/10`** (`49/50` [98%] clauses, `0` cert rejs, `0` dropped obligations, **`$0.0236/pass` [`-19.2%`]**, **`162.8s/att` [`-28.5s`]**) | **`+0/-0` (`0` losses), `-19.2%` cost, `-14.9%` latency, `0/10` vs `10/10` cert rejections** | `hold` (98% ceiling, 0 losses) |
| `deepseek-immutable-obligations-vs-reconstructed` | `deepseek/deepseek-flash` | 20 episodes (`<=32` build turns) | `3/10` (`18/50` clauses, `9` cert rejs, `1` dropped `v0` obligation) | `3/10` (`15/50` clauses, `0` cert rejs, `0` dropped obligations, `-27.0%` cost) | `+1/-1` (7/10 serial-calling 32-turn cutoffs in both arms) | `hold` |
| `deepseek-reconstructed-obligation-coverage` | `deepseek/deepseek-flash` | 20 episodes (`<=56` build / `<=24` repair turns) | `8/10` (`44/50` clauses, `10/10` cert-rej episodes, `16` cert rejs, `$0.2028/pass`, `303.3s/att`) | `8/10` (`40/50` clauses, `0` cert rejs, `0` dropped obligations, `$0.1493/pass` [`-26.4%`], `230.3s/att` [`-73.0s`]) | `+2/-2` (marathoner DeepSeek spent extra workbench turns without manual cert checkpoint -> trait-gated `reconstructed-verification-evidence` to `sprinter`) | `retire` on marathoner |
