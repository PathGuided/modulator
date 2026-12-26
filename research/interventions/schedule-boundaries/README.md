# Do examples at schedule boundaries prevent bad migrations?

The [contrastive case study](../contrastive-cases/README.md) saw every model choose useful regression tests. An agent translating a schedule can still have the right shape but miss one tick. The [compaction study](../cyclic-compaction/README.md) illustrates the cost of a missed threshold. Its longest history stopped just before a failure.

[Boundary value analysis](https://istqb.org/wp-content/uploads/2024/11/ISTQB_CTFL_Syllabus_v4.0.1.pdf#page=40) motivates testing a change in behavior at the transition. Here an agent sees four legacy UTC observations before translating local scheduling rules. Compare the exact four cutoff times with four observations half an hour inside the same behavioral regions. Both prompts have the same text length and run/skip labels. No model chooses the examples. Seeing a cutoff could resolve an endpoint ambiguity, or the model could misinterpret a single observation as the beginning of an entire run.

## From examples to verification

The prompt experiment below found no additional passes. The follow-ups use schedule boundaries to check files directly.

1. A [trusted transition count](transition-count.md) lets a checker verify a schedule by inspecting both sides of each proposed change.
2. The [number of configured run windows](transition-bound.md) supplies a cheaper upper bound. When proposed changes leave room for additional transitions, the checker falls back to a scan.
3. The [live verification studies](confidence.md) compare that checker with a scan on files from Ember and Flash. They separately test whether asking for confidence affects the files.
4. The [local cost comparison](local-cost.md) includes configuration reads, stale submissions and a direct reconstruction baseline. The checker saved queries but missed the elapsed time target.

## Hold boundary examples on both routes

The [48 recorded calls](trials/cutoffs/observations.json) cost $0.016710. The [scorecard](trials/cutoffs/result.json) shows the same passing tickets with either placement. Neither model reached the registered 25% savings target or gained two passes.

| Route | Correct out of 12, interior → cutoff | Output cutoffs | Cost per pass, USD | Savings | Cheaper joint passes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Muse Ember 1.1 | 12 → 12 | 0 → 0 | 0.000285 → 0.000268 | 5.8% | 8/12 |
| HY4.1 Flash | 7 → 7 | 4 → 5 | 0.000771 → 0.000669 | 13.2% | 6/7 |

Ember had no initial errors to fix. With interior examples, Flash produced eight valid files. One scheduled 80 extra ticks on `cache-b`, averaging ten wrong ticks per valid file. With cutoff examples all seven valid files passed, but `cache-b` hit the output limit. Neither run delivered a correct schedule on that ticket. No valid file in either arm failed solely at transitions.

Both arms billed the same input token totals within each route. Output usage fell from 9,348 to 8,787 on Ember and from 37,842 to 32,778 on Flash. These small studies use a single draw per condition and model on six related pairs. A replication would need tasks with actual endpoint mistakes and enough output capacity to distinguish those from incomplete delivery.

## Design

The [plan](trials/cutoffs/plan.json) covers six fixed UTC offsets and wall-clock schedules. Each has a second ticket reversing all four endpoint decisions. The [runner](schedule.mjs) asks for the same file in both arms. The local window and its internal pause can place a UTC run across midnight. If a boundary belongs to a RUN region, its control observation lies six ticks farther inside that RUN region. The same rule applies to SKIP. The four observations are simulated, not production logs. Their slot numbers also provide clues about UTC conversion. The intervention measures the complete effect of placing those clues at the stated times.

The grader reads back a disposable schedule.json and compares all 288 ticks with a hand-derived UTC schedule. It accepts different lists of ranges if they cover exactly the same ticks. The [independent check](check.mjs) interprets the prompt's local-time rules for all 3,456 task and tick combinations and verifies both observation sets. Failures include incorrect files, malformed replies and output cutoffs. Charges include failed calls and exclude local processing. In a real migration, obtaining reliable examples may itself have a cost.

## Exploratory check after collection began

Can the same labeled inputs check a submitted file directly? The [offline analysis](coverage.mjs) moves one transition at a time forward or backward, then tests the perturbed file against each probe set. A separate stress case flips an arbitrary tick, including ticks far from a transition. These are synthetic faults. None of these checks was applied to the live responses.

| Checks per file | Five-minute shifts detected | One-hour shifts detected | Arbitrary single-tick flips detected |
| --- | ---: | ---: | ---: |
| Four interior ticks | 0/96 | 48/96 | 48/3456 |
| Four exact cutoff ticks | 48/96 | 48/96 | 48/3456 |
| All eight observations above | 48/96 | 48/96 | 96/3456 |
| Eight ticks bracketing the transitions | 96/96 | 96/96 | 96/3456 |

Combining both prompt sets doubles the budget while sampling the same side of each transition twice. A one-tick shift changes exactly one tick. Each transition can move in either direction, so a checker restricted to observing individual ticks must cover eight distinct positions to catch all eight local shifts on one schedule. Bracketing each transition uses exactly those eight. This explains the complete detection on the chosen shifts. It offers little coverage of arbitrary mistakes. For this small domain a complete scan is feasible and preferable when an oracle exists.

## Reproduction

From this directory, run `node check.mjs`, `node analyze.mjs` and `node coverage.mjs` offline. The [analysis](analyze.mjs) verifies charges, routes and decisions against saved grades. It cannot regrade discarded replies. To collect fresh observations, follow the [trial protocol](../../trials/README.md) and supply `collect(job, dir, reply)` one disposable directory per worker. The callback receives a model and a prompt and returns text, cutoff and the verified call record with provider, model, billed USD, input and output tokens and elapsed milliseconds. Enforce the plan's routes and budget before dispatch.
