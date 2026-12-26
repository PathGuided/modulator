# Group identical failure records

In the [diagnosis trial](../diagnosis-reset/trials/next-probe/result.json), both models solved every short scenario without guidance. With targeted guidance, one Flash response hit the token limit. Can a tool lower the cost of working through more evidence while preserving details that change a decision?

[Prometheus Alertmanager](https://prometheus.io/docs/alerting/latest/alertmanager/#grouping) groups related alerts so responders can see what was affected without reading a flood of separate notifications. Here the [tool](screen.mjs) groups only identical observations. Every lane, platform, check and error code remains visible with its exact multiplicity. This preserves the multiset of runs. It discards chronology, which matters for other questions such as whether a failure is still happening.

Before a rollout decision, the agent receives either one row per failed run or a histogram of the same log. The tool has no thresholds and filters nothing. The agent must isolate the requested lane, identify signatures frequent on enough platforms and check the overall total. A rare platform can push a signature over the total threshold. A burst on one platform alone can still fall short.

The [pilot](pilot.mjs) builds eight synthetic logs with interleaved lanes, overlapping names and close calls on both thresholds. The grader recomputes the blocking set from individual runs. It ignores ordering, repeated answers, surrounding whitespace and JSON fences. An extra or missing signature fails the entire decision.

We expect fewer counting errors or cutoffs on long logs. A model that interprets one histogram row as one run could instead miss blockers. No real rollout depends on these decisions.
