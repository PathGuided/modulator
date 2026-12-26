# When should a reviewer decline to build a checklist?

**Hold for one batch on all four routes.** All 24 encounters with unsupported requests produced an explicit deferral. Paying for the checklist attempt and direct fallback increased model charges per passing batch by 44% to 112%. Direct review and the replayed policy each passed all 12 batches per model.

[The earlier inventory comparison](https://github.com/PathGuided/modulator/pull/397) gave reviewers requests that fit a known checklist. A realistic reviewer also needs to recognize the limits of that checklist. For instance, it can express that translation requires a transcript. It cannot express that a release must include exactly two out of four languages.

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
