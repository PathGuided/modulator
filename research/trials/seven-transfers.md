# Seven ideas for making agent work more reliable

Two interventions earned further testing in twelve [registered trials](README.md). Checking permissions on the selected resources stopped every injected violation. Combining repeated and fresh compaction checks caught more kinds of damage at the same number of calls. Both findings come from controlled fault injection. Neither model earned a profile change.

## Decisions

| Scientific idea and intervention | What happened | Decision |
| --- | --- | --- |
| [Predictive processing](../interventions/review-allocation/README.md) · Review an edit when its effects change | Checking IDs alone lost 8 of 24 passes per model in each study. Adding eligibility flags kept 24/24 in both. Replication savings per pass fell to 18.5% on Ember and 20.5% on Flash, below the 25% target. | Hold both models. Keep the combined rule as a candidate. |
| [Value of information](../interventions/review-allocation/README.md) · Spend six reviews where they predict the most corrections per dollar | Ranking scored 12/12 per model on the first test and 10/12 on replication. It tied alternating reviews on replication and missed two corrections that full review made. | Hold both models. |
| [Recognition versus recall](../interventions/selection-menu/README.md) · Offer five preset edits and a manual option | Ember improved from 11 to 12 passes out of 12, Flash from 10 to 11. Cost per pass rose 8.0% and 18.6% respectively. Flash never picked a preset. | Hold both models. |
| [Immunological memory](../interventions/incident-memory/README.md) · Reuse variations of earlier parser failures | Replacing two ordinary checks with variants raised detection from 10/16 to 11/16. Four gains obscured three losses. | Keep the ordinary checks. |
| [Materials fatigue](../interventions/cyclic-compaction/README.md) · Feed a shortened conversation back into the next check | One isolated start, ten cycles and one full history consistently detected 7/10 fault types across 32 new histories. Fresh prefixes caught 3/10 consistently. No paired detection was lost. | Advance to testing on real histories. |
| [Ecological niches](../interventions/niche-routing/README.md) · Choose the model by task family and interface | The fitted policy scored 118/120 at 22.3% higher cost per pass than fixed Flash, which scored 119/120. Both passed 16/16 exports. | Hold routing on this workload. |
| [Aerospace fault containment](../interventions/row-authority/README.md) · Check selected resource generations and current permissions at execution | The guard blocked 36/36 injected violations and allowed 60/60 legal edits. Those included 24 wrong but permitted edits. None of 46 valid live proposals violated a hold. | Advance to isolated integration testing. |

## How much confidence to place in the results

The two review studies used the same first decisions and follow-up responses to compare policies. Skipping a review means scoring the original edit on the refreshed inventory and omitting the second charge. These are estimates of what each policy would have spent. Each model saw each ticket once. The menu comparison used separate model calls for each arm. Routing reused historical decisions and exports.

| New OpenRouter usage | Calls | Billed USD |
| --- | ---: | ---: |
| [First review set](../interventions/review-allocation/trials/surprise/traces.json) | 96 | 0.021418 |
| [Independent review set](../interventions/review-allocation/trials/surprise-replication/traces.json) | 96 | 0.018961 |
| [Menu comparison](../interventions/selection-menu/trials/pilot/charges.json) | 48 | 0.013554 |
| Total | 240 | 0.053933 |

Muse Ember 1.1 and HY4.1 Flash each received 120 calls. Totals include two menu cutoffs and count shared observations once. The three fault injection experiments ran locally. Five of the ten compaction faults required a prior record, which a fresh prefix cannot supply. The mixed schedule reduced estimated input by 41.5% on the irregular histories. That estimate measures text processed locally. Production fault rates and savings remain unknown.

## Next experiment

An edit can be **permitted, unchanged and wrong**. The guard allowed incorrect selections, and neither review set contained a mistaken initial interpretation on an unchanged inventory. Both mechanisms could miss the same error.

Test that gap on unfamiliar repository edits in a disposable workspace. Cross unchanged and changed inputs with valid and revoked authority. Include plausible edits that pass the permission check but omit a requested change. Keep the same execution guard in every arm. Compare full review, the combined change rule and the combined rule with a small random audit of unchanged proposals. Grade the resulting files independently and record silent errors, blocked legal edits and total cost per correct patch for each model. Separate naturally occurring mistakes from injected ones. Freeze thresholds and the audit rate before collecting results.

## Reproduce offline

Run `node research/trials/registry.mjs` from the repository root. Each linked study includes its own replay commands, plans, scorecards and limits. The review analysis checks all four policy scorecards against the saved observations. The menu and routing reports reconcile charges. The other three runners regenerate fault detections without provider access.
