# Can search trimming save money without delaying the normal reset?

## Failure

The [prior search replay](https://github.com/PathGuided/modulator/pull/609) preserved literal edit evidence but raised estimated cost across all four price scenarios. Partial reductions postponed full resets. Even free reloads would have left this policy more expensive at unchanged decisions. Repeated file prefixes alone are too small a target here. Adjacent identical paths account for less than 4% of all initial tool text even in the higher-overlap build.

## Transfer

A shadow simulation keeps a control signal independent of the intervention it governs. The [cache simulation literature](https://doi.org/10.1147/sj.92.0078) motivates keeping a parallel counter for a different capacity policy. Here the counter tracks context size without prior search reductions. This is an analogy. A shorter conversation can change future actions, so the counter cannot reconstruct the real alternative history.

## Mechanism and controls

In the request loop in `src/harness/session.mjs`, add back estimated token reductions only when checking the normal capacity threshold. Clear the counter at full reset. Keep the cost of the actual shortened prefix. Cross this change with a simple payback condition that checks if a rewrite can recover a full reload premium before the next expected reset. Both controls use observed growth, previous usage and the same candidate search rows. Future actions, tasks and grades are invisible to the policy.

## Prediction and risk

Keeping normal cleanup on time should protect the benefit of smaller search results. Frequent resets and short sessions may still lose. An additional profitability test could select high-value rewrites or miss the best opportunities. Never let a cost test block a required capacity reset.

## Evaluation

Reuse the public PG17 tool sequences, cache assumptions, compactor and literal edit probes from the prior study. This is a follow-up on known data. Test the trigger on disjoint generated workspaces with many searches and late edits. Grade against exact visible source text, an independent schedule and a cost calculation with deliberately faulty variants before registration.

## Archived schedules

**Hold the combination at Mistral prices and retire it for the other three schedules.** The [predeclared comparison](trials/timing/plan.json) required both switches to beat each switch alone. With Mistral prices the counter alone did slightly better than the combination under every sensitivity check. Under DeepSeek and Ember prices the payback test declined every rewrite. Under Tencent prices it admitted one in the base case, raising estimated cost.

| Prices | Capacity | Trim | Trim + clock | Trim + payback | Both |
| --- | ---: | ---: | ---: | ---: | ---: |
| DeepSeek | $0.5361 | $0.7172 | $0.5860 | $0.5361 | $0.5361 |
| Mistral | $1.2377 | $1.4934 | $1.1140 | $1.3833 | $1.1196 |
| Tencent | $0.5095 | $0.6475 | $0.5354 | $0.5496 | $0.5141 |
| Ember | $0.8705 | $1.0952 | $0.9350 | $0.8705 | $0.8705 |

Only Mistral prices produced a saving with the clock alone. At those prices both counter policies restored the original capacity resets before requests 177 and 125 and retained exactly the same 147 of 152 eligible literal fragments as stock. The combination saved 9.5%, against 10.0% with the clock alone. A price schedule does not describe how that model would have used tools.

The [result](trials/timing/result.json) reuses all 606 turns from the same four segments. The baseline and earlier numbered policy must reproduce the prior costs, missing counts and exact reset and rewrite turns in all three settings. Model and task names index the same historical data. There is no independent build replication.

## Stress test question

A sequence can end before a fresh prefix pays back. A single numbered result might be the only visible copy of a field. Vary the proportion of search turns, lifespan and presence of a recent source reread in generated projects. Test the simpler counter on the Mistral price schedule with a matched placement of the same later edit. Compare costs and retention separately. Termination and evidence are evaluation labels only.

## Stress result

**Retire the simpler counter as well.** It saved 18.8% in aggregate under Mistral prices ($3.8567 vs $4.7503) but lost seven additional edit fragments. The most expensive reversal cost 16.9% extra. All 12 recent rereads retained the target. The other 12 had only the original search result. Stock lost the three oldest of those at normal compaction. The counter policy lost those three and seven more.

| Search every | 36 turns | 68 turns | 144 turns | 256 turns |
| --- | ---: | ---: | ---: | ---: |
| Turn | 100% | 76% | 49% | 46% |
| Third turn | 117% | 96% | 97% | 91% |
| Eighth turn | 100% | 100% | 99% | 100% |

Figures are counter cost as a percentage of stock on histories with a sole result, rounded to whole percentages. Each has a paired variant with a fresh reread. Two 100-line outputs per exploration turn stay below the normal Bash compaction limits. The declared turn counts and search periods in the [plan](trials/stress/plan.json) are controlled stresses. The [results](trials/stress/result.json) measure availability, without claiming a rate of actual agent errors.

## Reproduction

Run from the repository root with Node 24. Set `DATA` to the archive directory described in the [prior study](../context-inventory/README.md).

```sh
D=research/interventions/capacity-clock
node "$D/check.mjs"
node "$D/analyze.mjs"
node "$D/analyze.mjs" "$DATA"
node "$D/analyze.mjs" stress
node "$D/analyze.mjs" stress calculate
```

The archive and generated replay commands emit reconstructed scores and panels on their first line. Panel arrays follow plan task and arm order. A pass means no extra fragment loss and cost within 2% of the least expensive safe candidate on that history. Each comparison uses the same recorded actions, so any expense of recovering lost source or adjusting future behavior is unknown. No provider calls.
