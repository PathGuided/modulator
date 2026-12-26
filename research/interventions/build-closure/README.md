# Expand product requests into a build plan

[Earlier dependency checks](../../behavior/verification/findings.md#why-the-agent-kept-working) found that agents often proposed extra work when the required dependency was already present. The [pilot](pilot.mjs) asks whether delegating dependency expansion can prevent redundant builds without leaving out required work.

[Material requirements planning](https://docs.oracle.com/cd/A60725_05/html/comnls/us/mrp/phases.htm) works down a bill of materials, accounting for available inventory before planning new production. A build graph plays a similar role here. Unlike a consumable part, one ready artifact satisfies every consumer.

Both arms see the same request, prerequisite graph and list of cached artifacts. In the control, the model submits every action to run. In the tool arm, the model selects requested products and a [scheduler](screen.mjs) recursively adds their prerequisites. It stops at cached artifacts and schedules shared work once. For example, a cached theme needs no fonts rebuilt, but an uncached label printer can still need those fonts.

The grader compares the resulting action set with a hand-written answer key. It receives neither the arm nor the requested roots. Missing or extra actions fail. Order is irrelevant. A redundant root that adds no work has no effect on the grade.

A shorter response and automatic traversal might reduce omissions and cutoffs. Choosing a wrong product can still add a whole branch of unnecessary work. The study measures planning with an accurate graph and cache. It runs no builds and cannot establish build reliability with stale metadata.

## Results

Both interfaces produced the exact set of actions on all twenty tasks per model. Asking only for the products while leaving the whole graph visible increased cost per pass on both models in both phases.

| Phase | Model | Control | Tool | Losses | Cheaper joint passes | Cost per pass change |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [pilot](trials/pilot/result.json) | Ember | 8/8 | 8/8 | 0 | 2 | +21.6% |
| [pilot](trials/pilot/result.json) | Flash | 8/8 | 8/8 | 0 | 2 | +37.7% |
| [replication](trials/replication/result.json) | Ember | 12/12 | 12/12 | 0 | 5 | +38.3% |
| [replication](trials/replication/result.json) | Flash | 12/12 | 12/12 | 0 | 3 | +70.0% |

A cheaper joint pass means both answers passed and the tool cost less on that task. Cost per pass includes charges for misses. The registry evaluates accuracy. The plans separately specify the efficiency and completion thresholds. See the per-task charges in [pilot order](trials/pilot/charges.json) and [replication order](trials/replication/charges.json).

The model could still spend time checking the entire graph. The timing and charges do not identify why it did so. A follow-up can hide the edges when choosing products requires only the ticket and cache status.
