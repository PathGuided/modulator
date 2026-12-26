# Can early cutoffs tell us who needs more tokens?

**Hold on all four routes.** Switching only HY4.1 Flash raised spending by 22.6% over the low cap without detecting another fault. All twelve HY nomination calls hit the limit at each cap. Mistral gained two later detections at the higher cap but missed the trigger.

## Policy

Sentinel surveillance samples a small group for early warning. The [retrospective rule](trials/sentinel/plan.json) uses the first two contracts in each route's original seeded block schedule. At least two cutoffs among these four calls raise the cap from 1,024 to 2,560 tokens on the remaining four contracts. These early contracts count toward service and cost. The schedule simulates sequential decisions because the original workers ran concurrently.

For every contract, keep the two independent nominations together from [contracts](../shared-falsifiers/trials/contracts) or [allowance](../shared-falsifiers/trials/allowance). A pass requires both nominations, agreement with the reference and detection of the seeded fault by at least one nomination. Exclude challenge and ratification. Each policy pays for 48 calls, including failures.

| Policy | High-cap calls | Passes / 24 | Cutoffs / 48 | USD | USD per pass |
|---|---:|---:|---:|---:|---:|
| Always low | 0 | 11 | 19 | .007477 | .000680 |
| Early warning | 8 | 11 | 19 | .009170 | .000834 |
| Random route | 8 | 11.75 | 18 | .008021 | .000683 |
| Always high | 48 | 14 | 14 | .010783 | .000770 |

Random keeps the same low-cap prefix and switches one uniformly chosen route. The four possible totals were 12, 11, 11 and 13. Cost per pass divides expected spending by expected passes. No nomination pair produced a false alarm. Offline replay cost $0.

| Route | Early cutoffs / 4 | Switch | Later passes / 4, low → high | Adaptive USD |
|---|---:|---|---:|---:|
| Ember 1.1 | 0 | No | 3 → 4 | .002264 |
| HY4.1 Flash | 4 | Yes | 0 → 0 | .003492 |
| DeepSeek V4.1 Flash 1214 | 1 | No | 3 → 3 | .002221 |
| Mistral 5 Nano | 1 | No | 2 → 4 | .001193 |

The original route totals were known before freezing the rule. The two runs used fresh draws on the same tasks. Sampling and timing can affect the differences. Across all 15 ways to start every route with the same two contracts, two beat random on passes and none also lowered dollars per pass. These splits reuse the same calls.

A cutoff signals unmet demand. Test whether a higher allowance actually resolves it using randomized cap probes on fresh tasks before changing defaults.

Run `node research/interventions/budget-triage/replay.mjs --check` from the repository root to reproduce the [results](trials/sentinel/result.json).
