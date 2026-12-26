# What survived a preview and a real file export?

**Keep the tools optional on both routes.** Across four paired studies, only the first copy comparison on Muse Ember 1.1 cleared the efficiency rule. Its savings fell from 30.8% to 17.9% on fresh files. The 136 sessions used 279 OpenRouter calls costing $0.0488163 in total, including cutoffs. The second route was HY4.1 Flash.

[Casework](https://github.com/PathGuided/casework/pull/4) owns the commands an agent can use. Modulator measures when each interface helps. These build trials exercise the compiled CLI on temporary inventories, including the extra turn to review a preview and authorize the export. They extend the [single-turn comparisons](tool-comparisons.md).

## Paired results

Savings compare total provider spend divided by the number of correct exports. The control and treatment used the same model, request and starting records on each ticket. A cheaper pair requires two correct exports and a lower charge with the intervention. The last column shows the lowest percentage saving after dropping any one matched pair, an exploratory sensitivity check.

| Offered change | Model | Correct files | Savings | Cheaper pairs | Lowest saving |
| --- | --- | ---: | ---: | ---: | ---: |
| [Selectors alongside row numbers](../interventions/batch-edits/trials/build-preview/result.json) | Ember | 8 → 8 | 23.7% | 6/8 | 15.5% |
| Same | Flash | 8 → 7 | 5.1% | 5/8 | −6.2% |
| [Column summary with full rows on demand](../interventions/batch-edits/trials/build-columns/result.json) | Ember | 8 → 9 | 13.9% | 4/10 | −2.2% |
| Same | Flash | 9 → 10 | 19.0% | 7/10 | 8.2% |
| [Copy a setting by reference](../interventions/reference-edits/trials/build-copy/result.json) | Ember | 8 → 8 | 30.8% | 7/8 | 22.5% |
| Same | Flash | 8 → 8 | 26.9% | 4/8 | 13.4% |
| [Copy on independent files](../interventions/reference-edits/trials/build-transfer/result.json) | Ember | 8 → 8 | 17.9% | 6/8 | 13.9% |
| Same | Flash | 8 → 8 | 13.8% | 6/8 | 8.7% |

Every comparison required zero lost passes, at most one miss with the tool, at least 25% lower spend per pass and at least six cheaper joint passes out of eight, or eight out of ten. The registry separately evaluates accuracy. No study establishes an accuracy gain under its registered rule.

### Why the batch results changed

In the first build comparison both arms saw numbered rows. The treatment could use a selector or list rows. Each model used a selector on five tickets. Both models used row numbers on the sparse edit and the no-match ticket. Flash reached the output cap on the tile preview before proposing a change. The earlier single-turn savings did not clear the threshold with preview and export. These are different tickets and budgets, so we cannot attribute the difference to a specific extra turn.

In the second comparison both arms had the selector. Starting with a [column summary](../interventions/batch-edits/trials/build-columns/plan.json) still allowed an explicit request for the whole file. Ember requested it on five tickets and Flash on three. Both looked up the router whose peers needed an update. Both gained one pass on the notification ticket. Ember had exported a wrong file in the control, while Flash had reached its cap. Ember reached the cap on the bundle ticket in both arms. The column treatment did not clear the efficiency threshold on either model.

### Copying an exact setting

Both models chose references on every treatment ticket in both phases. The literal control and the reference editor produced all requested files. Flash saved 26.9% overall on the first set but was cheaper on only four pairs. In the [replication](../interventions/reference-edits/trials/build-transfer/plan.json), an independent author varied the source positions and supplied new values including a query, an icon and a stylesheet. Savings fell below 25% on both routes. The earlier [mixed editing trial](../interventions/reference-edits/README.md#mixed-edits) also gives reason to keep literal edits available.

### What the commands guarantee

The [integration check](casework-integration.mjs) compared Casework grouping with the study representation for all 20 prior logs. Every key, count and first occurrence matched across 2,449 records and 719 groups. This verifies the data transformation. The previous grouping trials did not charge for CLI discovery or reading additional groups.

The preview reports how many rows match, how many would change and up to five changed row numbers. It cannot determine whether the selection fulfills the request. The editor binds the input and plan to a snapshot and exports to a new file. A separate grader receives the resulting array and compares it to independently specified records. A wrong field, row or value fails the whole ticket. A generation cutoff and an unfinished session are recorded separately.

### Verification after a repair

The [diagnostic studies](../interventions/diagnostic-planning/README.md) tested whether inexpensive probes could guide the next action. Information gain per unit cost tied the cheapest distinguishing probe. Output length alerts missed all three incorrect answers among 240 replication calls in the earlier 400-call dataset. Neither result supports adding a reminder.

On simulated repairs, adding tests for each known fault to replay caught 23 incomplete repairs that replay missed. The combination matched full verification at 72% lower synthetic cost. On ten synthetic tickets run through Casework, a two-ticket subset caught all four faults used to choose it and only one of four unfamiliar faults. Keep reduced checks for early feedback. Run the complete declared checks for acceptance and report any limits on coverage.

## Reproduce from the Modulator root

The score reports use committed measurements and make no model requests.

```sh
node research/trials/registry.mjs
for id in build-preview build-columns build-copy build-transfer; do
  node research/trials/casework-builds.mjs "$id"
done
```

For the CLI probes, build [Casework at the tested revision](https://github.com/PathGuided/casework/tree/9eb65914773c361ccaf94f64881e6c839227be06) with `cargo build --locked` in that checkout. Export `CASEWORK_BIN` as the absolute path of the resulting executable. The harness starts it from private temporary directories, which it removes after each session.

```sh
node research/trials/casework-integration.mjs
node research/interventions/diagnostic-planning/unmodeled.mjs
```

For a new paid run, register a fresh plan with the [trial framework](README.md). The [batch runner](../interventions/batch-edits/build.mjs) exports `build` for the selector study and `catalogBuild` for column summaries. The [copy runner](../interventions/reference-edits/build.mjs) exports `build` for the first set and `transferBuild` for the replication. Call the selected function with a scheduled job and a callback receiving the conversation so far. The callback submits one turn and returns `{text, cutoff}`. Use independent conversations per assignment. Apply the registered routes, sampling, limits and stop conditions. Verify actual route and charges on every call and reserve for calls in flight before dispatch. Keep raw replies private. Record the returned mark and events alongside the job, charge, time and per-call usage as in each trial's `charges.json`.

All tasks are synthetic development files. The harness supplies a fixed action menu, handles snapshots, invokes the executable and grades the output. No arbitrary shell access, repository navigation, autonomous tool discovery or deployment was tested. The studies use one draw per model, ticket and arm. Provider cost excludes local computation and integration. The additional comparisons increase the chance of a favorable result. No default or model profile changed.
