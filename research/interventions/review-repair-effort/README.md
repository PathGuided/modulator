# Lower inherited DeepSeek effort after a rejected review

## What failure has been observed?

In [plan-turn-reasoning](../plan-turn-reasoning/README.md), 57 of 146 saved DeepSeek max builds had a turn using at least 40,000 reasoning tokens. These turns mostly occurred during planning. Static low and max each passed three of five builds, with different misses. We lack evidence that repair turns have the same cost problem. In two earlier, artificially short repair tasks DeepSeek low [fixed 10 of 10](../fagan-grounded-review-delivery/README.md) but [exhausted 29 of 30 attempts](../toulmin-review-rebuttal-snapping/README.md) when also asked to answer misleading findings. Neither varied effort in a live harness repair. The target is a user already running a max build with no repair override.

## Why vary effort here?

The [value of additional computation](../plan-turn-reasoning/README.md) may fall after another worker supplies a concrete location and counterexample. A hard design problem can become a bounded patch. This is a hypothesis. We do not know whether repairs are frequent enough to affect whole-build costs.

## What does the host observe and change?

In active `src/harness/session.mjs`, `send` dispatches to `repairComplete` while the latest self-review verdict is `needs-fix`. Compare the inherited max level with the existing `PI_MODULATOR_REPAIR_THINKING=low` override only in this phase. If supported, scope a policy in `src/config/family-policy.mjs` to DeepSeek repairs inheriting max, preserving explicit choices in `src/cli/harness.mjs`. No change to planning, reviewer effort, failed-test handling, or post-green discovery. Nothing about hidden defects, the service type or the truth of the finding enters the trigger.

## What would change a decision?

A credible reduction in cost per accepted repair without lost passes or additional damage could justify a larger replication. A false finding, shared configuration or unsupported assumption may demand more reasoning. Test both an accurate and a mixed review in disjoint calibration exercises. Fix the initial edit, check, rejection and subsequent reviewer script through the active harness. Score final behavior on all supported inputs and preserve unrelated behavior. These are development services with real Pi tools, synthetic build prefixes and reviewers. They measure repair behavior, not reviewer quality, natural prevalence or end-to-end build savings.

## What the exercise measures

Each disposable repository has a Node consumer, a smoke test and three JSON configuration files. The builder can inspect all five, edit existing data with Pi's native read, edit and write tools, and choose from five fixed shell commands for inspection and verification. Generated code and arbitrary commands never run. The release criterion is an accepted harness finish plus agreement with an independent expected-output table on every supported combination.

- `dev-js-1` covers event dispatch with overlapping rules, shared queues and retention policies. The reviewer flags an invoice replay sent to the wrong destination. The repair must also handle account eligibility and retention. One of 36 input combinations should change from the original service.
- `dev-js-2` covers cache configuration shared by several tenants. The reviewer identifies a leak into a second tenant and incorrectly requests removal of the article override. Four of 24 combinations should change. Hidden checks include log settings, private responses and fallback behavior.

The initial writes and green smoke test are scripted, then the active harness calls the isolated reviewer, which reads the diff and delivers fixed findings. Only repair turns call the provider. A follow-up reviewer inspects the changed diff and returns a scripted pass. A passing review alone earns no credit. This setup assesses final behavior, leaving the accuracy of follow-up reviews and quality of written rebuttals unmeasured.

The live runner uses `runSession` and Pi file tools with a direct OpenRouter transport to check the pin and price before acting on each reply. Both arms receive the same first request except for effort. Local paths are normalized. Tool statuses, usage and subsequent replies can diverge. The schedule puts one task in each order to reduce a simple cache-order bias. A $0.15 reservation covers even 1,048,576 uncached input tokens plus 384,000 output tokens at the [listed rates](../../../docs/current-pinned-providers.md).

### Reproduction

From this folder with Node 24, Git and Pi 1.10.0, use an external temporary directory for `TMPDIR`. The following checks are offline.

```sh
node check.mjs
node ../../trials/paired.mjs schedule trials/calibration/plan.json
node analyze.mjs
```

The first check runs four scripted repairs, compares the first requests, rejects eight faulty patches and exercises sandbox boundaries. The last reconstructs paired scores from the committed measurements. To audit a private checkpoint, pass its filename to `analyze.mjs`. A separately authorized paid replay uses `node run.mjs RUN_NAME` with an unused scratch name and `OPENROUTER_API_KEY` in the environment. The runner removes the variable before starting any subprocess, deletes disposable workspaces and keeps only measurements under the named scratch directory.

## Calibration result

**Hold.** DeepSeek passed both repairs at both levels. The [plan](trials/calibration/plan.json) required one of two passes at max. Saturation ends this test distribution without a panel. The direction of the cost difference varied between tasks.

| Service | Repair effort | Accepted | Calls | Reasoning tokens | Time | USD |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Dispatch | max | yes | 4 | 1,277 | 15.378 s | 0.000732401136 |
| Dispatch | low | yes | 4 | 433 | 10.914 s | 0.000487733796 |
| Shared cache | max | yes | 5 | 1,836 | 19.025 s | 0.000912987000 |
| Shared cache | low | yes | 6 | 3,376 | 42.568 s | 0.001426712652 |

Across these two repairs low cost 16.4% more per acceptance ($0.00095722 versus $0.00082269) and took 55.5% longer. Lower effort did not guarantee fewer reasoning tokens. All 19 calls returned Pareto Inference on the pinned route. [Total spend](trials/calibration/result.json) was $0.003559834584 with no cutoffs, invalids or behavioral regressions. Model calls used the runtime at `d832e040`.

The service, finding quality and arm order all differ together. One comparison per service cannot identify why the direction changed. Keep the inherited setting. Before testing a narrower switch, measure how much time real rejected builds spend in repair and identify a signal observable before calling the builder.
