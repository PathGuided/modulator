# Does a task family predict which model to use?

The [tool comparisons](../../trials/tool-comparisons.md) recorded some correct decisions on one model that the other missed. Could an agent predict which route to use before seeing an answer?

Ecology describes a [niche along multiple environmental dimensions](https://doi.org/10.1111/ecog.03187). The analogy here is conditional performance. A model may have an advantage only for a particular task family and interface. A model that saves money when presented with a rule could perform worse when asked to enumerate every item. Choosing a specialist based on too few examples risks learning noise.

Fit a routing table once on pilot tickets. Keep the task, interface, decoding settings and grader fixed. At dispatch, look up the route by family and interface. A useful policy should make fewer mistakes or reduce cost per correct outcome without losing passes relative to either fixed route. The [decision replay](trials/decisions/plan.json) and [file export replay](trials/exports/plan.json) test this against earlier observations on separate tickets. Neither changes a live route.

## Decision

**Hold automatic routing.** Always using HY4.1 Flash was cheaper per correct decision and passed one more assignment than the routing table. All the models and policies passed every file export. Routing matched the cheaper fixed model there.

The [decision scorecard](trials/decisions/result.json) replays five task families. Each has eight pilot tickets for fitting and twelve separate replication tickets for scoring. Each ticket contributes two assignments, one per interface. The [export scorecard](trials/exports/result.json) replays the [copy studies](../../trials/casework-builds.md) separately, fitting on eight tickets and testing on eight others. Exports include every billed turn in the session. Neither replay made new model requests.

| Policy | Decisions correct | USD per pass | Exports correct | USD per pass |
| --- | ---: | ---: | ---: | ---: |
| HY4.1 Flash | 119/120 | 0.0003592 | 16/16 | 0.0001678 |
| Muse Ember 1.1 | 118/120 | 0.0004420 | 16/16 | 0.0002492 |
| Family and interface | 118/120 | 0.0004391 | 16/16 | 0.0001678 |
| Family only | 118/120 | 0.0004420 | 16/16 | 0.0001678 |
| Hindsight oracle | 120/120 | 0.0003317 | 16/16 | 0.0001678 |

Each fitted policy picked the model with more pilot passes, breaking ties by lower pilot spend. Family-only routing selected Ember on every decision, while adding interface information assigned 84 decisions to Ember and 36 to Flash. On exports, both policies assigned all 16 to Flash.

### What went wrong

All three disagreements occurred on [ungrouped failure logs](../failure-groups/trials/replication/result.json). Ember led 6 to 4 on the eight pilot tickets. On fresh logs Ember recovered the parse decision Flash missed but lost archive and sort. Both models solved all twelve tickets with grouped logs. On these examples, changing the input representation had more promise than changing the model.

Compared with fixed Flash, the table spent **22.3% more per pass** on decisions. A retrospective sensitivity check dropped one pilot ticket at a time. Five of the ten routing choices changed under at least one deletion. On the batch selector four of eight deletions reversed the route. The raw log choice survived all eight deletions despite losing on fresh tasks.

The plans required no regressions or higher cost per pass relative to either fixed route, plus two extra passes or 15% lower cost per pass relative to both. Even picking the cheapest correct model after seeing every result could gain just one pass and save 7.7% per pass versus Flash on decisions. No single-choice policy using these recorded observations could reach either target. On exports, Flash matched the oracle on every assignment. A stronger test would first establish that a new workload has enough complementary mistakes or costs to justify routing, then fit and evaluate on separate tickets.

## Reproduce

From the repository root, run `node research/interventions/niche-routing/replay.mjs --check`. The script verifies the source scorecards and per-task charges, fits every route before loading the corresponding test outcomes and checks both saved replays. The two JSON lines include the route tables, assigned Ember counts, policy totals and specific gains and losses. Paired arrays list Ember first. Registry charges are zero because these are offline analyses. The `replayed` field sums actual historical charges for selected observations, including failures. It excludes training and dispatch overhead.

This reuses previously published synthetic results. The two interfaces on each ticket are related. Each route has one draw per ticket and interface. Historical costs and the assumption of known family labels limit generalization. This study measures one fixed routing rule and cannot establish that either model is generally better.
