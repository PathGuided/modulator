# Can an observed failure tell us when to narrow a review?

**Hold on all four routes.** The probe flagged exactly the 12 targeted defects. Using it to decide when to filter the menu never improved the pass count over direct review. Cost per pass rose on every route. No model profile changed.

[Defect-specific sessions](../defect-scenario-sessions/README.md) repaired some builds and damaged others. Could the host first establish that a particular defect is present? [Metamorphic verification](../metamorphic-verification/README.md) suggests comparing two executions whose results should agree. For example, inserting a rejected photo at the front of a queue should preserve the total size of the first two accepted photos.

## Design and controls

The [plan](trials/triage/plan.json) covers six [interacting rules](rules.mjs) and six [interrupted writes](writes.mjs). For writes, one retry after an injected failure must reproduce a clean run’s state and records. Each contract appears three times with a correct original, a defect the probe detects and an unrelated defect. The reviewer selects the original or one of two replacements. Exactly one passes separate grading examples.

Direct review shows all three choices. Filtering explains the probe and removes the one choice that failed it. The [triggered policy](replay.mjs) uses filtering only when the original fails the probe. It sees neither grades nor defect labels. Random filtering selects 12 of 36 tickets uniformly. Its score is an expectation.

| Route | Direct / 36 | Always filtered | Triggered | Random | USD per pass, direct → triggered |
|---|---:|---:|---:|---:|---:|
| Ember 1.1 | 36 | 36 | 36 | 36 | .0000741 → .0000834 |
| HY4.1 Flash | 29 | 30 | 28 | 29.33 | .0001593 → .0001789 |
| DeepSeek V4.1 Flash 1214 | 36 | 36 | 36 | 36 | .0000744 → .0000757 |
| Mistral 5 Nano | 36 | 34 | 34 | 35.33 | .0000291 → .0000305 |

All gains and losses came from write scenarios. HY’s failures were all cutoffs. Mistral chose one faulty survivor and once returned the removed ID. The [results](trials/triage/result.json) charge each policy for selected calls including failures. The 288 actual calls cost $0.02366.

The author supplied the probes and candidate implementations. Filtering changes both information and length. Three routes already passed every direct review. One draw per arm on these related menus leaves the effect on open-ended builds unknown.

Run `node check.mjs` and `node replay.mjs` in this directory to verify fixtures and reproduce the scores offline.
