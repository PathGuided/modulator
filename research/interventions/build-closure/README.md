# Expand product requests into a build plan

[Earlier dependency checks](../../behavior/verification/findings.md#why-the-agent-kept-working) found that agents often proposed extra work when the required dependency was already present. The [pilot](pilot.mjs) asks whether delegating dependency expansion can prevent redundant builds without leaving out required work.

[Material requirements planning](https://docs.oracle.com/cd/A60725_05/html/comnls/us/mrp/phases.htm) works down a bill of materials, accounting for available inventory before planning new production. A build graph plays a similar role here. Unlike a consumable part, one ready artifact satisfies every consumer.

Both arms see the same request, prerequisite graph and list of cached artifacts. In the control, the model submits every action to run. In the tool arm, the model selects requested products and a [scheduler](screen.mjs) recursively adds their prerequisites. It stops at cached artifacts and schedules shared work once. For example, a cached theme needs no fonts rebuilt, but an uncached label printer can still need those fonts.

The grader compares the resulting action set with a hand-written answer key. It receives neither the arm nor the requested roots. Missing or extra actions fail. Order is irrelevant. A redundant root that adds no work has no effect on the grade.

A shorter response and automatic traversal might reduce omissions and cutoffs. Choosing a wrong product can still add a whole branch of unnecessary work. The study measures planning with an accurate graph and cache. It runs no builds and cannot establish build reliability with stale metadata.
