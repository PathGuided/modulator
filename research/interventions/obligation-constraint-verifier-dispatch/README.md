# Obligation Constraint-to-Verifier Dispatch & Shell-Wrapper Equivalence (Study 2)

## Motivation

Microbenchmark 002 motivated three questions about [`junior-protocol.mjs`](../../../src/junior-protocol.mjs). Can an edited test stand in for an existing test? Should a repository invariant require a permanent test? Should a passing command wrapped in `timeout` count toward an unwrapped claim?

## Prototype and scope

The [prototype](prototype/obligation-dispatch.mjs) classifies four kinds of obligation. The trial exercises two verification routes.

- For an immutability invariant, the verifier checks protected paths against the base revision using Git. A clean diff satisfies the obligation without a builder turn.
- For an existing-suite obligation, the Node fixtures require a passing `node --test` invocation covering an existing baseline. The verifier accepts an unfiltered suite or an explicit tracked test path.
- Generated artifacts and runtime behavior receive distinct labels and require separate verification.

The stock arm approximates edited-test coverage with keyword checks. The runner constructs an unwrapped claim from a passing command and allows at most one hold. The trial measures this simulation, including the combined effect of the checks.

The recorded episodes used the original prototype, which inferred suite coverage from command text and paths from `git ls-tree`. The revised offline checks also require Git evidence for the target, reject basename collisions and masked failures, and exercise `timeout --foreground`. The shell reader recognizes `timeout`, `env`, `time`, `nice`, leading assignments and `cd` into the checkout. These corrections have no new live measurements.

## Blinded Paired Trial (`brownfield-blinded-obligation-dispatch`)

- **Design:** 8 blinded multi-file brownfield repositories in neutral `ws-` temp directories (`4` existing-suite iterable-contract regression repos + `4` immutability + `timeout 60` turn-savings repos), 2 arms (`stock-obligation-gate` vs `constraint-verifier-dispatch`), 2 production endpoints (`openrouter-meta/meta/muse-ember-1.1` and direct `deepseek/deepseek-flash`), 32 episodes total (`$0.06410` spend).
- **Stock Pilot Calibration:** 4-task stock pilot passed `5/8` (`62.5%`, Ember `1/4` with 2 cutoffs + 1 missed baseline regression; `8/8` bogus `package.json` unit tests).

### Results

| Model | Arm | Pass Rate | Cutoffs (`C`) | Total Turns | Wrapper-Task Turns (`ocvd-05..08`) | Holds on Wrapper Tasks | Bogus `package.json` Tests | Mean Latency | Spend | Registry Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` | `stock-obligation-gate` | 4/8 (50.0%) | **4** | 110 | 52 | 4 | **8/8 (100%)** | 17.7s | $0.01355 | baseline |
| `meta/muse-ember-1.1` | `constraint-verifier-dispatch` | **8/8 (100.0%)** | **0** | **73 (-33.6%)** | **30 (-42.3%)** | **0** | **0/8 (0%)** | **12.2s (-31.2%)** | **$0.00901 (-33.5%)** | `hold` |
| `deepseek/deepseek-flash` | `stock-obligation-gate` | 8/8 (100.0%) | 0 | 62 | 31 | 4 | **8/8 (100%)** | 11.0s | $0.02470 | baseline |
| `deepseek/deepseek-flash` | `constraint-verifier-dispatch` | 7/8 (87.5%) | 0 | **43 (-30.6%)** | **17 (-45.2%)** | **0** | **0/8 (0%)** | **7.2s (-34.7%)** | **$0.01685 (-31.8%)** | `hold` |

The registry counts only F → P as valid gains. Ember's four paired wins were cutoff rescues, so both models remain on hold. Advancement also requires zero bogus tests and no increase in wrapper-task turns.

### Interpretation

The test-diff proxy counts episodes where changes under `test/` mention `package.json`. It fell from 16/16 to 0/16. Wrapper-task turns fell from 83 to 47, with no dispatch holds on those tasks. The records do not distinguish the effects of wrapper normalization and immutability verification.

On `ocvd-01..04`, the offline naive patches pass the new tests and break the tracked baseline. The offline verifier rejects a new-test-only citation. No dispatch hold fired in the recorded live episodes, including DeepSeek Flash's failure on `ocvd-01`. The live comparison therefore leaves baseline rescue unproven. A follow-up should measure it before production adoption.

## Reproduction

```bash
node research/interventions/obligation-constraint-verifier-dispatch/check.mjs
node research/interventions/obligation-constraint-verifier-dispatch/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/obligation-constraint-verifier-dispatch/runner.mjs
node research/interventions/obligation-constraint-verifier-dispatch/analyze.mjs
```
