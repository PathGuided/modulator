# Should a canary reviewer see expected errors at the target traffic mix?

**Advance the presentation for further testing on all four routes.** Computing each request class's expected contribution before review reduced model charges per exact answer by 36–67% against raw counts and 23–32% against class rates. Every release decision was correct across all three presentations. The result concerns cost. There was no room to improve the action itself.

A checkout service can look better simply because it handled fewer difficult requests. In our first example, web, mobile and guest traffic make up 60%, 10% and 30% of the target. The old build expects 35 errors in 10,000 requests and the new one 40. Keep the old build. At 30%, 50% and 20%, the same measurements predict 56 and 41 errors. Promote the new build.

## What changed

[Direct standardization in epidemiology](https://www.cdc.gov/nchs/hus/sources-definitions/age-adjustment.htm) applies group rates to a common population. We applied that calculation to the request classes in a canary release. Each reviewer saw the same target shares, class labels, decision rule and response format. The [three prompts](canary.mjs) vary the two measurement columns and the explanation of their units.

- **Counts** show observed errors and requests, such as 96 errors in 48,000 old web requests.
- **Rates** give errors per 10,000 within the class, here 20.
- **Projected** gives the expected number of errors contributed by that class. At 60% web traffic the contribution is 12. The reviewer still has to total both columns and decide.

The [plan](trials/canary/plan.json) requires both exact counts and the right decision. Each of [six synthetic services](traffic.json) has two deployment populations with opposite correct decisions. A reviewer using the pooled rate alone would miss one decision in every pair. Each model received one independent call per task and presentation, shuffled without case IDs. The [observations](trials/canary/observations.json) contain grades and usage, with no raw replies.

## Results

| Model | Exact with counts | Exact with rates | Exact projected | Savings vs counts | Savings vs rates |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ember 1.1 | 12/12 | 11/12 | 12/12 | 35.7% | 26.8% |
| HY4.1 Flash | 12/12 | 12/12 | 12/12 | 39.9% | 23.1% |
| DeepSeek V4.1 Flash 1214 | 12/12 | 12/12 | 12/12 | 67.0% | 31.6% |
| Mistral 5 Nano | 12/12 | 12/12 | 12/12 | 38.3% | 23.4% |

The [scorecard](trials/canary/result.json) includes every charge. Ember returned the right action with two incorrect totals on the first checkout rates request. No call timed out or produced an invalid response. The 144 calls cost $0.007953863.

Projected contributions cost less on 46 of 48 matched requests against counts and 42 of 48 against rates. Each route used 96 more input tokens across the 12 projected prompts than across the rates prompts. Output tokens fell on all four routes. DeepSeek, for example, used 980 output tokens with projections, 1,715 with rates and 4,084 with counts.

## Limits and next measurement

All classes have observations, the rates are treated as fixed and the expected contributions are integers. Six pairs give limited evidence about other traffic mixes. The local calculation is unpriced and a deterministic comparator can solve this entire fixed policy. In a real task, require a reason to involve a reviewer, such as interpreting a release exception or identifying a missing observation. Compare against a direct executable policy and charge for collecting the data. No model defaults change.

Run `node check.mjs` here to verify the three representations against the independent totals and the paired reversals. Run `node analyze.mjs` to replay the grades and per-model decisions offline.
