# Which CI edits need another model call?

In [the random audit study](https://github.com/PathGuided/modulator/pull/353), a permitted edit with 100% reported confidence escaped review. Can conservation laws supply an independent warning on each edit? Moving jobs between test shards preserves every job exactly once. Permuting destinations within each service also preserves one job per service per shard. A cheap check can test those properties without interpreting the migration rules. A wrong permutation can satisfy both.

**The balance check missed every natural error.** A different intervention helped Muse Ember 1.1. Let the model specify conditional swaps and rotations while a small executor moves the individual IDs. Ember went from 9/16 to 16/16 correct migrations. The accuracy gain did not repeat on priority lists, where all direct answers already passed. Costs fell on both workloads. These are research tools. No model profile or runtime behavior changes.

## How the executor works

Consider a request to exchange A and D on hot services, and B and C elsewhere. Listing 32 final job IDs requires applying the rule repeatedly. Writing a table requires calculating the final slot of each job class. The [move interpreter](moves.mjs) accepts the two actions directly.

```json
{"moves":[["hot","AD"],["!hot","BC"]]}
```

The executor accepts up to eight conditions and moves, validates the vocabulary and applies them to each matching row in order. Only the harness writes a fixed file in a disposable directory. No model text runs as code. The executor sees the input records and requested moves. It has no access to the intended result. A mistaken instruction can still affect every matching row.

Advance this interface to a trial on unfamiliar repository edits that can be described using existing tool operations. Compare against the easiest direct representation and include cases the vocabulary cannot express. The first useful question is whether Ember can recognize when to fall back. HY4.1 Flash has no measurements for conditional moves.

## Results

The five trials used 233 OpenRouter calls costing $0.110543. Cost per pass divides total billed model charges, including failures, by correct files. The executor's local work and engineering costs are excluded. Each prompt received one draw. Every comparison below is within a trial.

| Trial | Route | Reference | Alternative | Correct files | Change in cost per pass |
| --- | --- | --- | --- | ---: | ---: |
| [Conservation](trials/shards/result.json) | Ember | Full review | Review on imbalance | 17 → 18 of 24 | −53.7% |
| Conservation | Flash | Full review | Review on imbalance | 5 → 5 of 24 | −7.3% |
| [Permutation table](trials/permutations/result.json) | Ember | Job lists | Four permutations | 11 → 11 of 16 | −19.7% |
| Permutation table | Flash | Job lists | Four permutations | 11 → 1 of 16 | +969.3% |
| [Operations](trials/operations/result.json) | Ember | Job lists | Conditional moves | 9 → 16 of 16 | −73.0% |
| [Priorities](trials/priority/result.json) | Ember | Project rows | Conditional moves | 12 → 12 of 12 | −19.3% |
| [Output layout](trials/layout/result.json) | Ember | Priority columns | Conditional moves | 12 → 12 of 12 | −36.1% |
| Output layout, secondary | Ember | Project rows | Conditional moves | 12 → 12 of 12 | −25.7% |

### 1. Can a conservation check select the right reviews?

The [first plan](trials/shards/plan.json) kept all inputs unchanged. Each service contributed one job per shard. A monitor saw only the proposed IDs and their service groups. It checked for missing, duplicated or unknown IDs and for uneven service coverage. It could never distinguish two legal permutations of the same service. The [grader](shards.mjs) independently checked the saved JSON against a hand-calculated destination table. A second implementation checked that table by applying the slot operations.

Every valid first proposal received a fresh review without confidence or alarm information. Replaying [the same responses](trials/shards/observations.json) allows a policy to skip the second call and its cost. The inventory-only and combined checks never fired. Adding the same six randomly sampled tickets as the random control produced identical decisions to random review alone.

**Hold both models.** All six wrong Ember selections passed both checks. One had 90% reported confidence. Full review corrected none and spoiled a correct answer on `move-12`. Random review gave 18 passes. Flash hit the 4,096-token limit on 19 initial calls. The five completed proposals were correct. Only two randomly selected tickets had reviewable answers. There were no full-review rescues on either route. The savings came entirely from skipping review.

### 2. Does asking for a transformation help?

The [permutation trial](trials/permutations/plan.json) used a new task set and raised the limit to 8,192 tokens in both arms. Both models saw the same input rows. One arm listed final IDs by shard. The other described the source slots for each flag combination. The [executor](permutation.mjs) substituted IDs, while the grader moved each original job forward independently. Both arms were billed separately.

**Hold both models.** Ember failed the same five tickets both ways, including all four cases in the first two conditional swap families. Maps were cheaper on all eleven joint passes but missed the 25% savings threshold. Flash produced eight invalid map responses and seven cutoffs. The direct control had five cutoffs. The [grades](trials/permutations/observations.json) retain failure categories, without raw responses to diagnose individual formatting errors.

### 3. Can the model describe actions instead of computing destinations?

The [Ember follow-up](trials/operations/plan.json) emphasized conditional swaps on eight new rules with two inventories each. The [grader](operations.mjs) used hand-specified source slots. The [move programs](check-operations.mjs) check every task independently. Both arms saw the same service rows and rule. The response format and executor differed.

**Advance to replication.** Moves corrected seven permitted errors, lost no passes and cost less on all nine joint passes. No cutoffs or invalid responses contributed. Six gains arose from just three rule templates. Model spend fell from $0.009329 to $0.004483. The [paired observations](trials/operations/observations.json) support a narrow result on these edits. This trial cannot isolate the effect of shorter answers from avoiding a change in output orientation.

### 4. Does it transfer to priority lists?

The [priority replication](trials/priority/plan.json) replaced four shards with five ordered fallbacks, changed flag names and used twelve new instructions. Direct answers kept the original project order. The [grader](priority.mjs) checked the entire ordered file. Both arms scored 12/12. Moves cost less on 11 cases, saving 19.3% per pass. **Hold under the registered rule.** There was no accuracy improvement and savings fell short of 25%.

The [layout comparison](trials/layout/plan.json) reused these twelve instructions with fresh project order and IDs. Three separate calls per ticket gave the same correct result. Writing project rows saved 14.1% over writing priority columns. Conditional moves were cheaper on all twelve tickets against both controls. They saved 36.1% against columns and 25.7% against rows. **The primary cost comparison passed.** This is a sensitivity check on the same instructions. The [priority](trials/priority/observations.json) and [layout](trials/layout/observations.json) results show that the savings depend on the control and sample. They do not establish a general accuracy gain.

## Reproduce offline

Run these commands from this directory.

```sh
node check.mjs
node check-permutation.mjs
node check-operations.mjs
node check-priority.mjs
node analyze.mjs
node compare.mjs
node compare.mjs --operations
node compare.mjs --priority
node compare.mjs --layout
```

The checks verify the grading tables, executor vocabulary, orientation and known blind spots. The [review replay](analyze.mjs) and [paired comparisons](compare.mjs) validate routes and charges, reconstruct the scorecards from saved grades and verify per-model decisions. Replays cannot regrade discarded text. For a new collection use the [trial framework](../../trials/README.md) with the appropriate module's `collect(job,dir,reply)`. Supply an isolated empty directory per worker. The callback accepts a model and a user message and returns text, cutoff and a verified call record with provider, model, input and output counts, milliseconds and USD. Enforce the plan's route and budget before dispatch. For the review study collect only the full jobs. For the other studies run every assignment.
