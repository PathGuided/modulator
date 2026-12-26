# Can a tool choice transfer from one model to another?

The [tool comparisons](../../trials/tool-comparisons.md) found different pilot results on the two routes. A model-specific profile could avoid exposing a model to a tool it used badly. But eight noisy observations could also rule out a useful tool. The question follows [transfer learning](https://doi.org/10.1109/TKDE.2009.191). How well does a decision learned on a source population apply to a target population?

Keep the model fixed for every task. Change only which interface is offered for its task family. Compare the original efficiency criterion fitted on the model's own pilot against adopting a tool if either model passed, adopting only if both passed, or using the other model's choices. Include always and never offering tools. No routing or runtime behavior changes.

## Hold model-specific selection on this sample

The [replay](replay.mjs) applies the [efficiency criterion](../../trials/tool-comparisons.md) separately to the original eight pilot tickets per tool and route. It then reads the twelve different replication tickets per family to compare the decisions. The original results were already public and known when defining this [retrospective study](trials/interfaces/plan.json).

| Which pilots qualify a tool? | Ember passes | Ember USD per pass | Flash passes | Flash USD per pass |
| --- | ---: | ---: | ---: | ---: |
| Either | 60 | 0.000319 | 60 | 0.000248 |
| Own | 60 | 0.000319 | 59 | 0.000409 |
| Other | 58 | 0.000492 | 60 | 0.000248 |
| Both | 58 | 0.000492 | 59 | 0.000409 |
| Always offer | 60 | 0.000336 | 60 | 0.000276 |
| Never offer | 58 | 0.000552 | 59 | 0.000443 |

Each route has 60 assignments. Both pilots qualified batch selection. Only Ember qualified failure grouping, product catalogs and unit normalization. Neither qualified build closure. Dropping one matched pilot pair at a time changed just one of 80 decisions, on Flash for unit normalization. The deletion check preserves an allowance of one failed task and two pairs without cheaper joint passes.

Flash lost one correct log decision under its own choices. Its cost per pass rose 64.7% relative to the union. Transferring in the other direction would lose two Ember passes. Every tool enabled under the union had already qualified on Ember, so these observations cannot distinguish a union rule from always following Ember. The comparison covers all five families in the published tool studies. The [product catalog](../product-catalog/README.md) followed the build-closure pilot, so the studies include related ideas developed over time. This sample cannot estimate transfer to an untested model or another workload.

If starting with only Ember's pilot, obtaining target-specific Flash pilot evidence would have cost another $0.038142 across these five families. Starting with only Flash's pilot, the incremental Ember pilot cost was $0.039505. These totals include both interfaces. The union requires both pilots too. The table excludes that collection cost and reuses the charges of each selected observation, including failures. The [scorecard](trials/interfaces/result.json) records zero new spend.

Use an improvement on one route to **nominate the tool for testing on another**. A failed pilot on the second route still matters. The full study reports a Flash regression on three pilots and no such losses on the corresponding replications. These results justify a new test before making a model-specific exclusion permanent.

Run `node replay.mjs` here to verify pilot and replication plan hashes, disjoint task names, recorded charges and the six policy scorecards for each route. The [original results](../../trials/tool-comparisons.md) preserve the pilot losses.
