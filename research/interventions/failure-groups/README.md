# Group identical failure records

In the [diagnosis trial](../diagnosis-reset/trials/next-probe/result.json), both models solved every short scenario without guidance. With targeted guidance, one Flash response hit the token limit. Can a tool lower the cost of working through more evidence while preserving details that change a decision?

[Prometheus Alertmanager](https://prometheus.io/docs/alerting/latest/alertmanager/#grouping) groups related alerts so responders can see what was affected without reading a flood of separate notifications. Here the [tool](screen.mjs) groups only identical observations. Every lane, platform, check and error code remains visible with its exact multiplicity. This preserves the multiset of runs. It discards chronology, which matters for other questions such as whether a failure is still happening.

Before a rollout decision, the agent receives either one row per failed run or a histogram of the same log. The tool has no thresholds and filters nothing. The agent must isolate the requested lane, identify signatures frequent on enough platforms and check the overall total. A rare platform can push a signature over the total threshold. A burst on one platform alone can still fall short.

The [pilot](pilot.mjs) builds eight synthetic logs with interleaved lanes, overlapping names and close calls on both thresholds. The grader recomputes the blocking set from individual runs. It ignores ordering, repeated answers, surrounding whitespace and JSON fences. An extra or missing signature fails the entire decision.

We expect fewer counting errors or cutoffs on long logs. A model that interprets one histogram row as one run could instead miss blockers. No real rollout depends on these decisions.

## Results

Grouping met the efficiency threshold for Ember in both phases. Ember corrected two errors on each set and lost no correct decisions. That fell short of the five corrections required for replicated accuracy. Flash saved money in both phases, but lost a correct decision in the pilot.

| Phase | Model | Control | Tool | Losses | Cheaper joint passes | Cost per pass change |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [pilot](trials/pilot/result.json) | Ember | 6/8 | 8/8 | 0 | 6 | −64.8% |
| [pilot](trials/pilot/result.json) | Flash | 4/8 | 6/8 | 1 | 3 | −76.7% |
| [replication](trials/replication/result.json) | Ember | 10/12 | 12/12 | 0 | 10 | −63.4% |
| [replication](trials/replication/result.json) | Flash | 11/12 | 12/12 | 0 | 11 | −70.6% |

A cheaper joint pass means both answers passed and the tool cost less on that task. Cost per pass includes charges for misses. The registry evaluates accuracy. The plans separately specify the efficiency and completion thresholds. See the per-task charges in [pilot order](trials/pilot/charges.json) and [replication order](trials/replication/charges.json).

The evidence supports an Ember efficiency result on repeated records. The total counts and platform distribution matter here, so no signature or low-frequency platform can be dropped. Test sparse logs separately before using this view by default.
