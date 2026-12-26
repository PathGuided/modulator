# When should a reviewer decline to build a checklist?

**Hold for one batch on all four routes.** All 24 encounters with unsupported requests produced an explicit deferral. Paying for the checklist attempt and direct fallback increased model charges per passing batch by 44% to 112%. Direct review and the replayed policy each passed all 12 batches per model.

[The earlier inventory comparison](../independent-inventory/README.md) gave reviewers requests that fit a known checklist. A realistic reviewer also needs to recognize the limits of that checklist. For instance, it can express that translation requires a transcript. It cannot express that a release must include exactly two out of four languages.

## A balanced test of scope

The [plan](trials/scope/plan.json) compares one direct call for seven selections against a reviewer that sees only the request and catalog. The reviewer can label each item required, optional or forbidden, specify at most one optional item requiring another, or decline. On deferral, invalid output or cutoff, we use the independent direct call for the same ticket. The policy pays for both calls in that case. We charge the actual experiment for each call once.

Two authors supplied [12 requests](tickets.json) before seeing selections. Each wrote one half, so writing style could help identify the class. An independent check enumerated 12,393 possible checklists against all 128 selections per catalog. Six requests each had one exact representation. The others had none. Their rules included exclusive choice, at least one format, mutual exclusion, co-occurrence, two dependencies and a count of exactly two.

| Model | Correct checklists out of 6 | Explicit deferrals outside scope | Fallbacks | Direct USD | Policy USD | Extra cost per pass |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ember 1.1 | 6 | 6/6 | 6 | 0.001034 | 0.001601 | 54.8% |
| HY4.1 Flash | 5 | 6/6 | 7 | 0.001110 | 0.002349 | 111.7% |
| DeepSeek V4.1 Flash 1214 | 6 | 6/6 | 6 | 0.000878 | 0.001263 | 43.9% |
| Mistral 5 Nano | 6 | 6/6 | 6 | 0.000348 | 0.000526 | 51.1% |

Every returned checklist agreed with the independent acceptance rule on all 128 subsets. HY reached its output limit on the game request. Direct review recovered it. The [scorecard](trials/scope/result.json) marks explicit deferrals as F for the raw inventory call, then counts the resolved verdicts and costs under each model's policy. The 96 calls cost $0.0075609145. No profile changes.

The cost of the initial attempt might be spread across later revisions. Assuming identical direct prices per ticket and remembering both the checklist and the decision to use direct review, three batches would reach 15% savings on Ember, DeepSeek and Nano. HY would need five. This projection assumes that new proposals arrive separately and that the request and catalog stay identical.

Run `node check.mjs` here to check the grammar and fallback accounting, then `node analyze.mjs` to reproduce the one-batch scorecard offline.

## What if proposals arrive in three batches?

**Advance to fresh histories on Ember, DeepSeek and Nano. Hold on HY.** The [follow-up plan](trials/revisions/plan.json) recorded the prediction above before measuring two new batches per ticket. We held the request and catalog fixed. Each sequence contains 21 different selections, so caching individual verdicts saves nothing. The batches are separate arrivals. A reviewer that knew all proposals in advance could choose a different strategy.

| Model | Savings after 1 batch | After 2 | After 3 | Direct USD after 3 | Reuse USD after 3 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ember 1.1 | −54.8% | 2.7% | **19.8%** | 0.003344 | 0.002681 |
| HY4.1 Flash | −111.7% | −26.2% | −2.9% | 0.003540 | 0.003643 |
| DeepSeek V4.1 Flash 1214 | −43.9% | 14.0% | **29.3%** | 0.002963 | 0.002094 |
| Mistral 5 Nano | −51.1% | 17.5% | **29.7%** | 0.001302 | 0.000915 |

The [three-batch scorecard](trials/revisions/result.json) includes initial extraction and each fallback. All 12 sequences passed for every model with both policies. A pass requires all 21 verdicts. We measured 96 new direct calls costing $0.0077801384. For a ticket with an earlier deferral or cutoff, reuse pays for those same direct calls. For a returned inventory, the original exhaustive grading already covers every new selection. The replay stops if any returned inventory had a discrepancy. It never chooses the cheaper policy by looking at the answer.

The two studies together cost $0.0153410529. The first batch informed the forecast and is counted once in that total. The unit of evidence remains the request. Some later batches contain no valid proposal, including both driver batches after all valid combinations were used. The local checker and storage are unpriced. A stale checklist could apply an old rule to every later selection.

Run `node revisions.mjs` to verify distinct selections and answer construction. Run `node replay.mjs` to reconcile the fresh calls with the first study and reproduce all three horizons.

## What if one requirement changes?

**Discard a checklist when its request changes.** The [change study](trials/change/plan.json) keeps the same third-batch selections but changes one constraint on each of the six supported requests. We pay for a new extraction and any fallback on those tickets. The other six histories stay fixed. This stress test uses fresh calls to model a cache miss.

Applying the correct old rules would give one false approval and six false rejections across the 42 displayed selections. Two obsolete rules would pass all their displayed examples. For instance, the dataset now requires an appendix. Every otherwise acceptable proposal already included one. Across all possible selections, the old dataset rule would wrongly accept three configurations, and the old game rule would wrongly accept two. Together the six old rules would give 11 false approvals and 24 false rejections across 768 possible selections.

All 23 returned inventories captured their edits exactly. HY reached the output limit on the game ticket again and the policy paid for direct review. Both methods passed all 12 sequences per route. The [scorecard](trials/change/result.json) compares the full three-batch costs. The 48 new calls cost $0.004201318, bringing the three studies here to $0.0195423709 across 240 calls.

| Model | Savings with six changes | Registered decision | Savings omitting one ticket |
| --- | ---: | --- | ---: |
| Ember 1.1 | 3.30% | Hold | −1.52% to 7.63% |
| HY4.1 Flash | −25.95% | Hold | −35.97% to −10.51% |
| DeepSeek V4.1 Flash 1214 | 15.06% | Advance | 6.42% to 20.80% |
| Mistral 5 Nano | 14.98% | Hold | 2.73% to 19.12% |

The 15% threshold separates DeepSeek and Nano by less than a tenth of a percentage point. Omitting a single history can reverse either decision. Both routes clear the threshold in six of the twelve omissions. Even without changes, Ember's savings range from 13.83% to 25.51% when omitting one ticket.

As an exploratory check, we recombined the measured calls for all 64 subsets of the six edits. Ember cleared 15% with zero or one change and missed it with two or more. DeepSeek and Nano both cleared it in every subset with at most five edits. HY missed it throughout. These are different combinations of the same observations, with no new independent trials. A useful next measurement is how often separately reviewed proposals share an unchanged request, catalog and checker version in real work.

Run `node change.mjs` to compare old and edited rules, `node refresh.mjs` to reproduce the policy comparison and `node sensitivity.mjs` to check omissions and mixtures. All scripts operate offline on saved grades and charges. Raw provider replies are unavailable for regrading.
