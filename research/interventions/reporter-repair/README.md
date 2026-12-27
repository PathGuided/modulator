# Does asking for a missed Node test help builders repair a rollout?

## Failure and evidence

The [scope replay](https://github.com/PathGuided/modulator/pull/709) found that a green name filter could miss a regression. The [reporter panel](https://github.com/PathGuided/modulator/pull/714) distinguished presentation flags from selection. It caught all eleven failing reruns but made three entirely unnecessary requests. Those scripted builds measured first decisions. They left open whether builders would have found and repaired the issue themselves.

## Transfer

Distinguish presentation from selection in query processing. [Node reporters](https://nodejs.org/download/release/latest-v24.x/docs/api/test.html) generally change how results appear. A name filter can omit a consumer check. Parse reporter options with their arguments before granting credit to explicit test paths. Treat unknown filters conservatively, even though a productive filter can justify the same confidence as the full file.

## Trigger and controls

Only vary the paths credited for successful direct Node test commands by [Pi hooks](../../../src/adapters/pi/pi-hooks.mjs). The existing [Rothermel finish gate](../../../src/adapters/pi/rothermel-verify.mjs) decides when to ask for missing downstream tests. The observable signal consists of the command and exit status in a build with a native source edit. No service internals, test labels or hidden grading facts enter the policy.

In fresh Git projects, a trusted native edit changes a shared release selector. Two different clients consume it. One real command checks the first client with a reporter. Another passing command filters the second. Give the builder the resulting history. It chooses whether to investigate, repair or finish. Hold paths, task, permissions, initial observations, reviewer and model settings fixed across arms. A fixed passing reviewer isolates builder behavior.

## Prediction and reversal

A timely request should expose an omitted contract and help repair the data. It may also add turns or break correct data when the filtered check already exercised the contract. Test both regimes per model. A builder who independently verifies everything leaves little room for improvement.

Only trusted fixture code runs. Builders may read project files, edit an existing data file with native tools and request exact checks from a closed list. Service code reads JSON as data using fixed paths. Grade the final service with independent tests and exact data constraints, including preserved entries. Before registration use two other calibration builds, a clean reference and at least three faulty repairs. The decision is whether to replicate on fresh workloads.

## Design

The [pilot](trials/pilot/plan.json) pairs independent continuations of two projects at temperature zero. Neither initial message asks for an extra check. The harness gives the builder the native release edit, the actual full-file and filtered results and the list of permitted operations. It verifies that the first paid payload matches between arms for each task and route, after normalizing private paths, seed timings and the seed context-size estimate.

- In `pickup`, the wrong late cancellation window survives the early cancellation filter. Restoring the late value without damaging other entries repairs the service.
- In `renewal`, a name filter exercises both grace periods. The omitted test covers metadata. Both grace periods and the notification lead time already meet their contracts.

The [host](host.mjs) swaps only the classification call in memory. Bare `node --test` retains stock behavior. On the restricted list, the [parser](credit.mjs) credits the first consumer's explicit file even with the split reporter argument. It withholds credit for the filtered second file. A before-finish check initiated by the builder can remove that difference entirely.

Only exact shell commands selected from fixed constants reach Bash. After the trusted switch, Pi can read the listed files and edit one existing JSON file. The [grader](services.mjs) checks immutable files, all parsed data including unrelated fields, reviewed completion and both clients on four independent time inputs. The only code it executes comes from the fixed service definition. The grader is blind to the arm.

## [Pilot results](trials/pilot/result.json) · hold both routes

All eight continuations passed. Both builders changed the incorrect pickup data and left renewal data intact in each arm. **No builder saw the proposed request.** Every continuation included at least one additional test command initiated by the builder. The pilot cannot attribute any difference in cost or speed to the rule.

| Builder | Credit | Passes | Turns | Test commands | Input / output tokens | Seconds | USD | USD per pass |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| DeepSeek | Stock | 2/2 | 10 | 4 | 32,445 / 3,287 | 42.203 | 0.00116704 | 0.00058352 |
| DeepSeek | Typed | 2/2 | 9 | 3 | 25,169 / 2,209 | 36.097 | 0.00082699 | 0.00041349 |
| Mistral | Stock | 2/2 | 15 | 4 | 44,352 / 2,161 | 21.956 | 0.00154905 | 0.00077452 |
| Mistral | Typed | 2/2 | 9 | 7 | 21,135 / 2,229 | 17.992 | 0.00110305 | 0.00055153 |

Rows total two sessions each. Turns and elapsed time cover the live continuation. Test counts exclude both scripted checks. Mistral requested six checks on healthy renewal in the typed arm, all before any intervention. One stock pickup shell request fell outside the permitted list and did not run. No invalid outcomes or cutoffs occurred.

The host at `fac19995` made 43 billed calls, totaling $0.00464613588. Every reply matched the registered model and provider. DeepSeek V4.1 Flash 1214 used Pareto Inference and Mistral 5 Nano used Mistral. Both ran at low reasoning, with fallback disabled. Neither arm met the required net gain. The stock scores leave no room to improve accuracy on this panel. Seek natural cases where a builder tries to finish after only filtered checks before testing again.

## Verification

From the checkout root with project dependencies, Git, Bash, Node 24.9 and disposable `TMPDIR`, run these offline checks.

```sh
node research/interventions/reporter-repair/check.mjs
node research/interventions/reporter-repair/analyze.mjs
```

Two separate mock projects scored 1/2 on stock and 2/2 with a scripted response to the prompt. The grader accepted the clean service and rejected a missed update, a changed older release, a damaged audit record and a numeric string. The tests also exercise rejected paths and shell commands. These checks establish that the mechanism and grader work. They do not count toward either provider's trial.

The paid runner accepts a fresh private checkpoint path outside the checkout. Its per-call record contains billing and action counts, with no conversation or tool output. `analyze.mjs` accepts that checkpoint for an optional route, budget and scoring audit. The checked-in result alone supports offline verification of aggregate counts and decisions.
