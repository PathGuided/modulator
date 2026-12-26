# Which diagnostic probe should run next?

In the [earlier diagnosis trial](../diagnosis-reset/README.md) both models chose a distinguishing test on all eight control tasks. Each task had two remaining causes and one correct choice. With several useful tests, the order can change the cost of a diagnosis even when every diagnosis is correct.

[Cost-sensitive decision trees](https://papers.nips.cc/paper/2007/file/74db120f0a8e5646ef5a30154e9f6deb-Paper.pdf) motivate comparing a single informative split with planning over the remaining choices. In the proposed intervention an agent supplies alternative explanations, predicted results and probe costs. A planner recommends the next test and updates the remaining explanations after each observation. A test with a less balanced split can still be worthwhile if it is cheap. An omitted cause could also make the planner confidently wrong.

The [offline plan](trials/known-causes/plan.json) compares five policies on the same executable fixtures. The study supplies the predictions. A live test would have to include the cost of constructing and checking them.

## Diagnostic order

**Hold the planner.** Every policy isolated all 21 causes, including three clean controls. Choosing the most information per unit of work followed the cheapest distinguishing test on every path. The trial required a 15% reduction. Even the exact minimum under the assumed costs saved only 4.4%.

| Policy | Export work | Import work | Build work | Total work | Probes | Worst path cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed order | 468 | 78 | 90 | 636 | 64 | 81 |
| Cheapest distinguishing probe | 101 | 63 | 86 | 250 | 71 | 25 |
| Maximum entropy | 373 | 74 | 96 | 543 | 60 | 60 |
| Entropy per cost | 101 | 63 | 86 | 250 | 71 | 25 |
| Minimum expected cost | 97 | 56 | 86 | 239 | 63 | 22 |

The [fixtures](fixtures.mjs) inject an incomplete page write, a missing validation rule or a missing build dependency. Each has six possible faults plus a clean control. A probe costs one setup unit plus its number of rows or requested modules including dependencies. Every arm skips probes whose result is already implied. The [planner](planner.mjs) gets a hand-written prediction table checked against executable programs. The grader checks the injected cause independently. The accurate predictions and unique signatures make successful diagnosis expected.

For example, the exporter can drop the final partial page with page sizes 2, 3, 4, 5, 6 or 8. With 15 records, four faults lose records and three candidates preserve them. That balanced split costs 16 units. Starting with two records gives a less balanced split for just three units. The best policy depends on how much each new invocation costs.

| Setup units per invocation | Fixed | Cheapest | Entropy | Entropy per cost | Minimum |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0 | 572 | 179 | 483 | 179 | 176 |
| 1 | 636 | 250 | 543 | 250 | 239 |
| 32 | 2,620 | 2,451 | 2,403 | 2,107 | 2,107 |

When setup dominates, the ratio policy saves 14.0% over choosing the cheapest probe. All work units are synthetic. The costs exclude planning, generating predictions and confirmation. The uniform distribution over causes, fixture order and arbitrary aggregation across domains can influence the result. There were no model calls or patch changes.

## Feedback after a repair

A decision tree built for one cause must return a single label even when two faults are present. Across all 45 pairs of distinct defects, unused probes contradicted that label in 37 cases. The remaining eight produced observations identical to a single cause across the entire catalog.

The [follow-up](trials/repair-check/plan.json) tests an application of [feedback control](https://doi.org/10.1515/9781400828739) and [test suite reduction](https://www.cs.virginia.edu/~soffa/Soffa_Pubs_all/Journals/Methodology.Harrold.1993.pdf). After the simulated fix removes only the suspected fault, the desired response is that every probe passes. A failure should reopen the investigation. Choose the lowest-cost set that exposes each modeled fault at least once. Test whether adding it to replay catches incomplete repairs. Here replay means rerunning the entire sequence used to diagnose the problem.

| Verification policy | Incomplete repairs accepted | Complete repairs blocked | Work | Omitted probe runs out of 567 |
| --- | ---: | ---: | ---: | ---: |
| Replay | 23/45 | 0/18 | 805 | 362 |
| Minimum cover | 0/45 | 0/18 | 567 | 420 |
| Replay plus cover | 0/45 | 0/18 | 1,089 | 291 |
| All probes | 0/45 | 0/18 | 3,885 | 0 |

The importer illustrates why. If the importer accepts a row with an empty SKU, the planner selects the missing SKU check as the cause. After restoring that check, replay passes even if validation of negative quantities remains broken. A batch of invalid rows exercises the other guards. Replay missed 15 incomplete importer repairs and eight build repairs. It caught every incomplete export repair.

**Advance replay plus cover only to fresh offline tasks.** It cost 35.3% more than replay alone and 72.0% less than running every probe, meeting the [registered rule](trials/repair-check/plan.json). The [scorecard](trials/repair-check/result.json) records each accept or reject decision as correct or incorrect. A cover alone was cheaper but omitted more checks. Correctness on these examples follows from the coverage table and the way independent defects combine. The combined policy omitted 291 opportunities to expose a novel defect specific to a single test. Reusing the original fixtures and simulating a perfect single-cause repair leave real repair behavior unmeasured. Test unfamiliar failures, incorrect predictions and actual patches before considering a change to verification.

## Monitoring and reproduction

The [retrospective length analysis](trials/length-alerts/history.md) found no support for intervening when output tokens alone exceed a model-specific historical limit. Neither threshold flagged any of three misses in 240 replication calls.

From this directory, run the following with Node.js. The first two reports include scorecards for the trial registry. The optional paths expose the selected probes per task.

```sh
node evaluate.mjs --paths
node verify.mjs
node trials/length-alerts/replay.mjs
```

## What happens when the fault list is incomplete?

**Keep the full verification step.** The [next study](trials/unmodeled/plan.json) changed domains and held four failure modes out of test selection. The [runner](unmodeled.mjs) executed 90 actual previews and exports across ten inventory tickets, using hand-written plans, four mutations for selecting tests and four different mutations for evaluation. The grader compared each exported file with the ticket's independently specified inventory. All clean plans passed.

The original router check plus one bundle check caught every training mutation. That pair detected only **one of four** unfamiliar defects, the loss of one key from a multi-key exclusion. It missed lowercasing a case-sensitive value, dropping a filter on the field being edited, and limiting a selector to two alternatives. The router check alone detected none. Running all ten tickets detected all four. See the [scorecard](trials/unmodeled/result.json).

This falsifies the proposed shortcut as an acceptance rule on these tasks. A selected subset can give early feedback. Its success cannot establish coverage of changes outside its fault model. One author constructed both sets of mutations and the tickets remain synthetic. To rerun, set `CASEWORK_BIN` to the absolute path of a Casework executable supporting `edit` and run `node unmodeled.mjs` from this directory.
