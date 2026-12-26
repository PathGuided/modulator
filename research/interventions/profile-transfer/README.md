# Can a tool choice transfer from one model to another?

The [tool comparisons](../../trials/tool-comparisons.md) found different pilot results on the two routes. A model-specific profile could avoid exposing a model to a tool it used badly. But eight noisy observations could also rule out a useful tool. The question follows [transfer learning](https://doi.org/10.1109/TKDE.2009.191). How well does a decision learned on a source population apply to a target population?

Keep the model fixed for every task. Change only which interface is offered for its task family. Compare the original efficiency criterion fitted on the model's own pilot against adopting a tool if either model passed, adopting only if both passed, or using the other model's choices. Include always and never offering tools. No routing or runtime behavior changes.
