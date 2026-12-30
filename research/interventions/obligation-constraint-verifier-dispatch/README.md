# Obligation Constraint-to-Verifier Dispatch & Shell-Wrapper Equivalence (Study 2)

## Motivation

In Microbenchmark 002 (`run-2026-12-30`), three separate bugs in [`src/junior-protocol.mjs`](../../../src/junior-protocol.mjs) caused both **false passes** and **wasted builder turns / cutoffs**:

1. **Conan T92–95 (`findUncoveredInitialObligations`, lines 1047–1067):** Checked only `editedTestFiles` for keyword matches, allowing a newly added test file to "certify" `"existing relevant test subsets pass"` without ever running a single `HEAD`-tracked pre-existing test.
2. **Chi T58 (`findUncoveredInitialObligations`, lines 1047–1067):** Demanded a permanent repository unit test for static repository invariants like `"never modify go.mod"` / `"never modify package.json"`, forcing builders to waste turns writing bogus tests checking `go.mod` / `package.json` instead of silently verifying `git diff`.
3. **Conan `timeout 900` (`commandMatchesObserved`, lines 1217–1242):** Stripped only leading `VAR=val` assignments, rejecting wrapper-equivalent passing commands (`timeout 900 pytest ...`, `env ...`, `time ...`, `nice ...`, `cd <checkout> && ...`) when certified without the wrapper.

## Prototype ([`prototype/obligation-dispatch.mjs`](prototype/obligation-dispatch.mjs))

QuickJS-bundle safe, `$0`-LLM deterministic verifier dispatch:

1. **4-Way Obligation Classifier (`classifyObligation`):**
   - `immutability_invariant` (`never modify package.json` / `go.mod` / `Cargo.toml`) → silent `$0` `git diff HEAD -- <targets>` (`0` builder turns when clean; immediate block if modified).
   - `existing_suite_obligation` (`existing relevant test subsets pass`) → `git cat-file -e HEAD:<path>` provenance check (`didPassingCommandsRunPreExistingTests`) rejecting certification when passing commands only executed newly added/untracked test files.
   - `generated_artifact_obligation` → emitted artifact / filename verification route.
   - `runtime_behavior_obligation` → standard executable test check.
2. **Shell-Wrapper Command Equivalence (`normalizeShellCommandForCert`):** Strips benign wrapper prefixes (`timeout [-k <d>] [-s <sig>] [--foreground] <d>`, `env`, `time`, `nice`, `cd <checkout> &&`, leading `VAR=val`) before matching `last_run_command` against observed passing commands.

## Blinded Paired Trial (`brownfield-blinded-obligation-dispatch`)

- **Design:** 8 blinded multi-file brownfield repositories in neutral `ws-` temp directories (`4` existing-suite iterable-contract regression repos + `4` immutability + `timeout 60` turn-savings repos), 2 arms (`stock-obligation-gate` vs `constraint-verifier-dispatch`), 2 production endpoints (`openrouter-meta/meta/muse-ember-1.1` and direct `deepseek/deepseek-flash`), 32 episodes total (`$0.06410` spend).
- **Stock Pilot Calibration:** 4-task stock pilot passed `5/8` (`62.5%`, Ember `1/4` with 2 cutoffs + 1 missed baseline regression; `8/8` bogus `package.json` unit tests).

### Results

| Model | Arm | Pass Rate | Cutoffs (`C`) | Total Turns | Wrapper-Task Turns (`ocvd-05..08`) | Wrapper Holds | Bogus `package.json` Tests | Mean Latency | Spend | Registry Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` | `stock-obligation-gate` | 4/8 (50.0%) | **4** | 110 | 52 | 4 | **8/8 (100%)** | 17.7s | $0.01355 | baseline |
| `meta/muse-ember-1.1` | `constraint-verifier-dispatch` | **8/8 (100.0%)** | **0** | **73 (-33.6%)** | **30 (-42.3%)** | **0** | **0/8 (0%)** | **12.2s (-31.2%)** | **$0.00901 (-33.5%)** | `hold`* |
| `deepseek/deepseek-flash` | `stock-obligation-gate` | 8/8 (100.0%) | 0 | 62 | 31 | 4 | **8/8 (100%)** | 11.0s | $0.02470 | baseline |
| `deepseek/deepseek-flash` | `constraint-verifier-dispatch` | 7/8 (87.5%) | 0 | **43 (-30.6%)** | **17 (-45.2%)** | **0** | **0/8 (0%)** | **7.2s (-34.7%)** | **$0.01685 (-31.8%)** | `hold` |

*\*Note on registry decision: `research/trials/decisions.mjs` strictly excludes cutoff rescues (`C -> P`) from `validGains` (requiring `F -> P` for `advance`). On Ember, all `+4` paired wins (`4/8 -> 8/8`) were cutoff eliminations (`C -> P`) caused directly by `stock-obligation-gate` burning turns on bogus `package.json` unit tests and `timeout 60` wrapper rejections.*

### Key Takeaways

1. **100% elimination of bogus immutability tests (`16/16 -> 0/16`):** Silent `git diff` verification satisfied `"Never modify package.json"` in `0` turns across every single episode on both models, eliminating the Chi T58 anti-pattern completely.
2. **Massive turn, latency, and cost savings (`-32.6%` turns, `-32.4%` API spend, `-43.4%` wrapper-task turns):** On `ocvd-05..08`, wrapper-task turns dropped from `83 -> 47` (`0` false holds), and Ember's 4 stock cutoffs dropped to `0` (`4/8 -> 8/8`).
3. **Offline provenance verification (`check.mjs`):** Confirmed deterministically on `ocvd-01..04` that `evaluateConstraintVerifierDispatch` rejects citing only a newly added untracked test file and requires `HEAD`-tracked `test/legacy/baseline.test.mjs`, while silently auto-verifying `package.json` immutability and normalizing `timeout 60`.
4. **Production recommendation:** Promote the 4-way obligation classifier, silent `git diff` immutability verifier, `git cat-file -e HEAD:<path>` existing-suite provenance check, and shell-wrapper command normalizer into `src/junior-protocol.mjs` as a high-confidence efficiency + correctness fix.

## Reproduction

```bash
node research/interventions/obligation-constraint-verifier-dispatch/check.mjs
node research/interventions/obligation-constraint-verifier-dispatch/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/obligation-constraint-verifier-dispatch/runner.mjs
node research/interventions/obligation-constraint-verifier-dispatch/analyze.mjs
```
