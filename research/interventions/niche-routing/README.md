# Does a task family predict which model to use?

The [tool comparisons](../../trials/tool-comparisons.md) recorded some correct decisions on one model that the other missed. Could an agent predict which route to use before seeing an answer?

Ecology describes a [niche along multiple environmental dimensions](https://doi.org/10.1111/ecog.03187). The analogy here is conditional performance. A model may have an advantage only for a particular task family and interface. A model that saves money when presented with a rule could perform worse when asked to enumerate every item. Choosing a specialist based on too few examples risks learning noise.

Fit a routing table once on pilot tickets. Keep the task, interface, decoding settings and grader fixed. At dispatch, look up the route by family and interface. A useful policy should make fewer mistakes or reduce cost per correct outcome without losing passes relative to either fixed route. The [decision replay](trials/decisions/plan.json) and [file export replay](trials/exports/plan.json) test this against earlier observations on separate tickets. Neither changes a live route.
