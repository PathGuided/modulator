# Which proposal should be reviewed first?

**Advance to a live queue experiment on both models.** Giving priority to proposals affected by a change cut the time wrong proposals awaited correction by 31.0% to 47.8% in replay. The tradeoff is substantial. **Each second saved on wrong proposals added 1.02 to 1.17 seconds of waiting on correct ones.** If a second costs the same for both groups, keeping arrival order wins on total time spent waiting in every comparison with tiered priority.

For example, with four reviewers on the Flash replication, a wrong proposal took 14.65 seconds on average to correct, down from 21.24. An already correct proposal took 28.82 seconds to confirm, up from 21.19. These are simulated completion times including service. All proposals were held until review. No wrong edit was executed.

## How triage transfers

In a queue where every case needs attention, an observable warning can put an urgent case first. The [original studies](../review-allocation/README.md) used a refresh of the inventory to identify row edits that might affect unexpected IDs or whose eligibility flags had changed. They tested which reviews to omit and explored a fixed ranking for six available reviews. Here every proposal gets the same review regardless of the signal.

The [retrospective plan](trials/queue/plan.json) compares three orders. FIFO processes the queue as received. Flagged puts either signal first. Tiers prioritizes changed IDs, then changed flags, then everything else. Both retain queue order within each group. The dispatcher sees neither grades nor durations.

Each batch contains 24 ready proposals on one route. Twelve are wrong before review and all 24 are correct afterwards. The [replay](replay.mjs) assigns the next job to the first free reviewer, using the original second-call duration. A wrong proposal stays unresolved until its review finishes. Summing those completion times measures the area under the count of unresolved wrong proposals. The count halfway through the nominal review work uses a common time for all policies, total service time divided by twice the number of slots.

## Results

The table compares averages across 4,096 paired queue shuffles per scenario against FIFO. The two savings columns measure the reduction in summed correction time. The last three columns use tiers. Pending counts are out of 12 initially wrong proposals. Correct delays include service and are relative to FIFO.

| Batch | Slots | Flagged saving | Tiers saving | Pending FIFO → tiers | Correct p90 increase | Correct mean increase |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ember first | 1 | 46.0% | 42.6% | 6.25 → 1.00 | 8.8% | 49.7% |
| Ember first | 2 | 44.3% | 41.0% | 6.52 → 1.50 | 8.7% | 48.1% |
| Ember first | 4 | 41.1% | 38.1% | 6.99 → 2.45 | 8.6% | 45.2% |
| Ember repeat | 1 | 30.3% | 35.8% | 6.28 → 3.28 | 9.3% | 39.7% |
| Ember repeat | 2 | 29.1% | 34.4% | 6.57 → 3.62 | 9.3% | 38.4% |
| Ember repeat | 4 | 27.0% | 31.9% | 7.14 → 4.35 | 9.2% | 36.0% |
| Flash first | 1 | 46.7% | 47.8% | 6.26 → 1.00 | 8.7% | 49.0% |
| Flash first | 2 | 44.9% | 46.0% | 6.49 → 1.25 | 8.6% | 47.2% |
| Flash first | 4 | 41.6% | 42.6% | 6.96 → 2.18 | 8.6% | 44.1% |
| Flash repeat | 1 | 30.4% | 34.3% | 6.26 → 3.33 | 9.2% | 39.9% |
| Flash repeat | 2 | 29.3% | 33.1% | 6.52 → 3.70 | 8.9% | 38.5% |
| Flash repeat | 4 | 27.4% | 31.0% | 6.98 → 4.23 | 8.0% | 36.0% |

Both priority rules passed all six scenarios per model. Passing required at least 20% less summed correction time, at most 20% higher 90th percentile for correct proposals and at most 5% higher batch completion time. Summed correction time also had to stay at or below FIFO in the original assignment order. The [scorecard](trials/queue/result.json) grades these comparisons, so FIFO itself cannot pass the relative improvement threshold. The simpler flagged rule did better on the first Ember batch. Tiers led in both replications.

**Exploratory check after scoring.** The 90th percentile here is the eleventh of twelve correct proposals to finish. That proposal can already be close to the end of the queue in FIFO. We therefore also calculated the mean for correct proposals. Multiplying its increase in milliseconds by 12 and dividing by the reduction in summed correction milliseconds gives the tradeoff in the opening paragraph. Neither the mean nor the ratio changed the registered decision.

## Scope and replay

The prior 96 review calls cost $0.023932524 once across both studies and models. Every policy uses the same calls, with zero new spend. There is no final accuracy or charge improvement. These synthetic batches concentrate inventory changes, and the priority signals already had known predictive value on them. Reordering fixed durations cannot measure concurrency effects, continuing arrivals or actual production latency. Shuffles add no new model observations.

Before considering a default, measure real arrival patterns and put a limit on average delay to correct proposals. Prioritizing correction assumes a higher cost for leaving a mistaken proposal unresolved, even when execution is blocked.

From this directory run `node check.mjs` for dispatch and timing examples and `node replay.mjs --check` to verify the saved measurements, scorecard and decisions using the original [first](../review-allocation/trials/surprise/traces.json) and [repeat](../review-allocation/trials/surprise-replication/traces.json) traces.
