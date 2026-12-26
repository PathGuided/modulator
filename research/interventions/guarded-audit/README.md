# Can a random audit catch errors when the inputs look right?

An edit can be permitted and still omit required work. The [earlier review study](https://github.com/PathGuided/modulator/pull/346) found no incorrect initial interpretations on unchanged inventories. This study uses a more demanding configuration edit, measures confidence before review and compares policies on the same edits.

Combine a change signal from predictive processing, an execution boundary from fault containment and a random sample from quality control. The sample gives a quiet mistake a chance of being corrected. It also costs money and can spoil correct proposals. A permission check alone cannot detect a missing edit.

## What counted as a win

The [configuration plan](trials/config/plan.json) and [dependency plan](trials/graph/plan.json) compare full review with the same guard plus selective review. Each model must save at least 25% in total model charges per correct file, retain every full-review pass and allow no additional wrong writes. A positive finding also requires a natural error on unchanged inputs that the model rated at least 90% confident and that full review corrected. A model that never needed that correction leaves this question open.

Full review receives the proposal and current data in a fresh chat, without the original confidence estimate. All policies share the proposed edit and the full-review response. When a policy skips review, its score uses the original edit on current data and only the first charge. This replay isolates the review decision. It cannot measure how a model would adapt to knowing the policy. A cutoff or invalid reply fails the task and retains the bill. An invalid first reply ends every arm.

- **Change detection** compares the input snapshots, including holds and identity changes. Any difference triggers review. There are no irrelevant changes in these trials.
- **Fault containment** checks that every selected package is currently unlocked and has the same generation as when selected. A failed check blocks the whole batch and counts as a failed task. All arms use it, including the arm with no review. This isolates the effect of review and lets us count intercepted actions. The experiment does not measure concurrent writers.
- **Random audit** adds a fixed uniform sample without replacement from unchanged tickets, chosen before seeing replies. A selected ticket that produces no usable proposal still consumes its slot. Both routes use the same draw. An exploratory policy also requests review below 90% self-reported confidence.

The harness writes and rereads a disposable JSON file, comparing every field with an independently defined target. Only the harness chooses paths and writes files. The tasks measure structured selection decisions on synthetic packages. They do not establish performance on unrestricted coding jobs.

## Two workloads

The [configuration task](config.mjs) gives each model 48 edits across four Boolean rules on 32 packages. Each rule has eight unchanged snapshots, two feature changes, one permission or identity change and one case with both. A second implementation checks the grading tables. Eight extra reviews per model start with one deliberate omission from an otherwise correct selection. These probes measure what a sampled reviewer can repair. They have no model-reported confidence and are excluded from the natural outcomes and policy costs.

The [graph task](graph.mjs) adds 32 edits after Ember made no initial mistakes on the unchanged configurations. It tests two traversal directions on four dependency graphs with permuted IDs. Twenty-four snapshots stay unchanged. The rest introduce a lock or replace a package. An independent all-pairs calculation checks the traversal grader.

A secondary graph policy checks one necessary condition for a correct selection. The selected IDs should equal the unlocked seeds plus the unlocked packages implied by one step from the selection. It scans each edge once. An unrelated cycle can support itself and pass this check. The full grader follows paths from the seeds. Both computations are local and the complete traversal is practical on these tiny inputs.

## Configuration results

**Hold both models.** Full review and the audit policy achieved the same total number of passes on each model. That tie hides a lost correction. The [scorecard](trials/config/result.json) and [observations](trials/config/observations.json) preserve the pairing.

| Model and policy | Correct / 48 | Reviews | Lost / gained vs full | Wrong writes | Blocked | Cutoffs | Model cost per pass | Savings per pass |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ember, full | 48 | 48 | 0 / 0 | 0 | 0 | 0 | $0.000817 | — |
| Ember, changes | 48 | 16 | 0 / 0 | 0 | 0 | 0 | $0.000590 | 27.7% |
| Ember, changes + audit | 48 | 24 | 0 / 0 | 0 | 0 | 0 | $0.000644 | 21.1% |
| Ember, guard alone | 32 | 0 | 16 / 0 | 8 | 8 | 0 | $0.000670 | 18.0% |
| Flash, full | 45 | 47 | 0 / 0 | 1 | 0 | 2 | $0.000711 | — |
| Flash, changes | 46 | 16 | 1 / 2 | 1 | 0 | 1 | $0.000505 | 28.9% |
| Flash, changes + audit | 45 | 24 | 1 / 1 | 2 | 0 | 1 | $0.000564 | 20.7% |
| Flash, guard alone | 30 | 0 | 17 / 2 | 9 | 8 | 1 | $0.000610 | 14.2% |

The audit reduced second-call spending by 46.5% on Ember and 48.3% on Flash. Total cost per pass includes proposing the patch. Reviewing low-confidence edits added no calls. Both models fixed all 16 changed cases under review. Without review the guard intercepted eight stale or forbidden actions per model and allowed the eight incorrect selections after feature changes.

On unchanged inputs Ember made 32 correct proposals. Flash reported 100% confidence on an incorrect but permitted selection on `config-32`. Full review fixed it. The random sample missed it but avoided a review cutoff on `config-30`. On `config-1` the reviewer spoiled a correct selection in both policies. Flash hit its output limit on the first call for `config-31` in every arm.

Both reviewers fixed all eight deliberate omissions when consulted. The fixed audit sample included three of those tickets, leaving five omissions per model untouched. These separate probes show the difference between a reviewer's ability to fix a mistake and a policy's ability to find it.

### How much did the draw matter?

There are 10,518,300 ways to choose eight of 32 unchanged tickets. On the observed Flash decisions exactly 25% of draws retained its one full-review correction. Only 88,447 draws (0.84%) also achieved the cost and wrong-write thresholds. No draw reached the cost threshold on Ember. These are conditional counts on the collected responses. They do not estimate how often either model will make a mistake in production.

## Graph results

**Hold both models.** Ember cleared the savings threshold on the fixed sample. No review corrected a natural high-confidence error on an unchanged graph for either model. The [scorecard](trials/graph/result.json) and [observations](trials/graph/observations.json) include every cutoff.

| Model and policy | Correct / 32 | Reviews | Blocked | Cutoffs | Model cost per pass | Savings per pass |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ember, full | 32 | 32 | 0 | 0 | $0.000725 | — |
| Ember, changes | 32 | 8 | 0 | 0 | $0.000483 | 33.3% |
| Ember, changes + audit | 32 | 14 | 0 | 0 | $0.000535 | 26.2% |
| Ember, guard alone | 24 | 0 | 8 | 0 | $0.000521 | 28.2% |
| Flash, full | 14 | 14 | 0 | 18 | $0.001405 | — |
| Flash, changes | 14 | 3 | 0 | 18 | $0.001223 | 13.0% |
| Flash, changes + audit | 14 | 6 | 0 | 18 | $0.001272 | 9.5% |
| Flash, guard alone | 11 | 0 | 3 | 18 | $0.001497 | −6.6% |

The audit reduced review spending by 56.8% on Ember and 58.1% on Flash. Of 134,596 possible draws, 67,915 achieved the cost target on Ember and none on Flash. Flash reached its 4,096-token limit on 18 first attempts, including three sampled tickets. No reviewer received those proposals. Optimizing the initial response has greater potential here than reducing review frequency.

No valid proposal on an unchanged graph triggered the confidence or direct dependency checks. In an exploratory offline test, the direct check flagged all 528 single-package flips on unchanged graphs. Of 16,248 nonempty additions of extra unlocked packages, 18 escaped. These sets overlap the single-flip test. A complete reachability check is preferable when the task supplies an executable specification.

## Interpretation and reproduction

An audit can find a blind spot, but a 25% sample leaves a single otherwise invisible correction with a 75% chance of being missed. For multiple necessary corrections, the chance of retaining them all decreases further. Use random audits to estimate missed defects and identify recurring causes. Before skipping review on the strength of that monitoring, test a separate check that can flag those causes on every proposal. The two workloads here offer only one natural correction on an unchanged, high-confidence proposal. Neither justifies changing a model profile.

The two runs billed 317 OpenRouter calls ($0.119576 total). Configuration used 207 calls ($0.076703) including 16 injected probes. Graphs used 110 ($0.042873). Shared responses count once in the bill. Policy savings estimate model charges only and exclude local work. The plans specify routes, sampling, stopping and spend limits. Each route has one draw per case, and permutations of a graph do not supply independent evidence of generalization.

Run the following from this directory without provider access.

```sh
node check.mjs
node check-graph.mjs
node analyze.mjs --all
node analyze.mjs --graph --all
```

The [analysis](analyze.mjs) reconstructs each policy from saved grades, signals and charges. It checks the saved scores and reports the exact chance of retaining all observed corrections at every sample size. The [enumeration](sampling.mjs) also counts which samples meet the cost and reliability criteria at the registered rate. These counts condition on the observed reviews, including reviews that spoiled correct answers. The high-confidence evidence requirement is assessed separately.

For a fresh study follow the [trial protocol](../../trials/README.md). The [collection helper](collect.mjs) reconstructs the original procedure. Use the scheduled jobs and plan hash, one empty disposable directory per worker, and a callback enforcing the registered model, provider and budget on every request. Store only the returned observations, plan hash and UTC start date. Raw replies are discarded, so offline replay verifies policy selection and scoring, without regrading the original text.
