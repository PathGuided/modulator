# Which decisions should a coding tool handle?

These studies change the information the agent receives or the operation it can request. Each comparison uses the same task on both sides and grades the resulting actions or decisions without showing the grader which tool produced them.

## Replicated efficiency gains

On these tasks, the strongest pattern was letting the model decide the scope and giving repetitive work to a deterministic operation. The table includes only routes that cleared the same efficiency threshold twice. Scores are correct decisions out of twelve in the replication. Savings compare total provider charges divided by correct decisions on the same tasks.

| Operation | Model | Control → tool | Pilot savings | Replication savings | Cheaper joint passes in replication |
| --- | --- | ---: | ---: | ---: | ---: |
| [Select rows by a rule instead of listing their numbers](../interventions/batch-edits/README.md) | Ember | 12 → 12 | 53.3% | 56.8% | 12 |
| Select rows by a rule | Flash | 12 → 12 | 56.4% | 48.4% | 12 |
| [Count identical failure records before checking rollout limits](../interventions/failure-groups/README.md) | Ember | 10 → 12 | 64.8% | 63.4% | 10 |
| [Show a catalog and expand build dependencies automatically](../interventions/product-catalog/README.md) | Ember | 12 → 12 | 45.4% | 33.5% | 10 |

Removing any one matched pair from each replication leaves cost savings above 25% for these four comparisons. None established a replicated accuracy gain. Flash lost one correct pilot answer with grouped failures and one with the catalog. A lower cost on fresh tasks cannot cancel either loss.

The [first scheduling design](../interventions/build-closure/README.md) left the graph in view. Every plan passed with or without the tool, and cost per correct plan increased in both phases. The catalog follow-up used different graphs. It measures the combined effect of showing a simpler view and delegating traversal compared with manual scheduling. The grader measures scheduled work, so it cannot detect omission of a requested product already cached or included as a dependency. Future tickets should explicitly state both branches of conditional requests.

[Normalizing units and calculating changes](../interventions/unit-normalization/README.md) reduced cost per correct decision by 15.9% for Ember and 19.1% for Flash on fresh service reports. Neither reached 25%. All five studies together cost $0.17255 for 400 OpenRouter calls.

## How to read the results

Run `node research/trials/tool-comparisons.mjs` from the repository root, optionally with `--json`. The report checks the saved charges against the registry. It compares the same model on both sets of tasks and lists a benefit as replicated only if the same criterion held twice. A positive `savedPct` means lower cost per correct result. The extra sensitivity check, `minSavedPct`, gives the lowest saving after removing each matched pair in turn. It was added after the trials and does not change the decisions.

The pilot used eight tasks and the replication used twelve different tasks. The pilot and replication fixtures came from different authors. Both sets were committed before the first request for each tool. Each task had one draw per condition per model. The two models used OpenRouter with fixed provider routes. Each trial folder contains the plan, scores, and token counts and charges in plan order. API spend includes incorrect, invalid and truncated responses. It excludes local computation and integration costs.

Three criteria share a requirement of no lost passes and at most one miss with the tool in each phase.

- **Efficiency** requires a reduction of at least 25% in spend per correct result. At least six pilot pairs and ten replication pairs must pass in both conditions and cost less with the tool.
- **Accuracy** requires two corrections of valid wrong answers in the pilot and five in the replication. Cost per correct result must not rise.
- **Completion** uses the same counts and cost limit but also credits recoveries from invalid responses and cutoffs. An accuracy improvement can also improve completion. Count that tool once.

The registry records accuracy decisions. A hold can coexist with a replicated efficiency gain. These are development comparisons with synthetic tasks, related examples and several opportunities to find a gain. A passed threshold identifies a candidate for an end-to-end study. It cannot establish production savings, statistical significance, a model difference or eligibility for runtime activation.

## Repeating a comparison

Use the [paired protocol](README.md) with the plan for the selected phase. From the intervention's `screen.mjs`, call `messages(job.task, plan.arms[job.arm])` and submit that conversation once. For an edit or a scheduling study, call `compile(job.task, reply, job.arm)` to simulate the selected interface. Send only the task ID and the compiled result to `grade`. For logs and measurements send the task ID and raw reply directly. Score an output cutoff as C regardless of content. Preserve the UTC start date and schedule hash, and reconcile actual route, cost, tokens and time per assignment. Keep new runs in separate trial folders.

## File exports

The [Casework build trials](casework-builds.md) include preview, authorization and a separate check of the exported file. The earlier single-turn efficiency gains did not replicate at the registered threshold in this workflow.
