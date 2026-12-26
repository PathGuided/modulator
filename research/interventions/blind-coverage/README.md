# Should two independent test nominations come from different models?

**Hold.** When both reviewers had to deliver, using the same route caught more seeded faults at both token limits. Allowing a single returned test to count reversed the ordering. The policies spent exactly the same amount in expectation.

In ecology, different species can respond differently to the same disturbance. Applied to a review queue, assigning two model families might preserve some coverage when one cannot complete. That only helps if the remaining work has value on its own.

## Blind allocation

The [original studies](../shared-falsifiers/README.md) asked reviewers to choose a test from six predictions before seeing an implementation. This [retrospective comparison](trials/pairs/plan.json) recombines only the two independent roles. Neither saw the other's nomination. The role that challenges an existing choice and the final ratification are excluded.

For each contract and token limit, draw reviewer A uniformly from Ember 1.1, HY4.1 Flash, DeepSeek V4.1 Flash 1214 and Mistral 5 Nano. Assign B **before seeing either answer**. Use the same route, draw independently from all four, or draw uniformly from the other three. Enumerating 4, 16 or 12 ordered pairs respectively keeps each route equally frequent in each role. Random assignment is a 25% same and 75% different mixture.

The [replay](pairs.mjs) requires two delivered nominations. Both tests must accept the reference and at least one must expose the fault. Duplicate nominations count as one test. The sensitivity check applies the same validity rule to whatever was delivered, including a lone test. No policy retries a failed call.

## Expected outcomes per six contracts

| Limit | Assignment | Strict detections | Incomplete pairs | Complete misses | Detections allowing one reply | USD / strict detection |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1,024 | Same | 2.75 | 2.75 | 0.50 | 3.00 | 0.000680 |
| 1,024 | Random | 1.75 | 3.81 | 0.44 | 3.88 | 0.001068 |
| 1,024 | Different | 1.42 | 4.17 | 0.42 | 4.17 | 0.001320 |
| 2,560 | Same | 3.50 | 2.00 | 0.50 | 3.75 | 0.000770 |
| 2,560 | Random | 2.75 | 3.00 | 0.25 | 4.63 | 0.000980 |
| 2,560 | Different | 2.50 | 3.33 | 0.17 | 4.92 | 0.001078 |

Each policy funds 12 calls, including cutoffs. Expected charges were $0.00186933525 at 1,024 tokens and $0.00269585835 at 2,560. Cutoffs consumed 39.1% and 48.4% of those charges respectively. The 96 reused calls cost $0.0182607744 in total. The replay incurred no new spend. No returned nomination was malformed or rejected the reference.

**Where cutoffs land matters.** With 1,024 tokens all policies average 4.75 cutoffs. Same-route allocation loses both replies on 2.00 contracts on average, against 0.58 with different routes. Concentrating failures leaves more complete pairs but fewer contracts with at least one reply. At 2,560 tokens, 3.50 expected cutoffs disable both reviews on 1.50 contracts with the same route and 0.17 with different routes. Different routes rarely added a second distinct test even when both delivered. At 2,560 tokens they produced 2.67 complete pairs, of which 2.25 nominated the same prediction.

**Exploratory calculation after scoring.** Value a detection from a complete pair at one unit. At 1,024 tokens, different routes lose 1.33 complete detections but gain 2.50 lone detections over the same route. Their break-even value for a lone detection is 8/15 of one unit. At 2,560 it is 6/13. These are tradeoffs on the recorded answers. A partial return cannot satisfy a requirement for two independent submissions.

## Interpretation and checks

The [scorecard](trials/pairs/result.json) records raw counts. Divide by n for expectations, or by n/4 for the conditional totals under each first route. With HY4.1 Flash first, no allocation achieved a strict detection at either limit. With Ember first, same-route pairing caught five faults at the lower limit and six at the higher limit. A registry pass marks a contract with a strict improvement over random and no more false alarms. The registered transfer required better strict detection than both controls at each limit without worse false alarms or cost per detection. Only one of twelve contract and limit combinations beat random with different routes.

One recorded call per role, route and condition supplies every recombination. These are the same six seeded faults at both limits, with no independent replication of the route effects and no observed incorrect predictions to stress the validity rule. The result cannot identify a best reviewer or separate model complementarity from completion behavior.

From this directory run `node check.mjs` to check allocation, grading and break-even examples and `node pairs.mjs --check` to replay the [first](../shared-falsifiers/trials/contracts/observations.json) and [second](../shared-falsifiers/trials/allowance/observations.json) logs.
