# Can running a failing check first give the builder feedback sooner?

**What failure motivates this?** In [saved Pi builds](../readback-reminders/README.md) Ember batched writes, edits and checks. In the comparison with the repeating reminder, 12.6% of tool turns contained multiple calls. We do not know how many contained two independent tests. Waiting for a long passing test before seeing a short failing one is a possible cost of batching. This check asks whether ordering could address it in the headless harness before spending money on a trial.

**What suggests it could work?** In [a review queue](../review-priority/README.md), moving likely failures forward reduced the time until corrections could begin. That analogy depends on consumers seeing each result when it finishes. A builder only benefits if it can act sooner.

**What changes?** At [`runCalls`](../../../src/harness/session.mjs), suppose two independent test commands have already been requested in one reply and one of them failed last time. Execute that one first. The host can observe command strings and previous exit statuses in any repository. Those signals alone cannot prove independence. Only consider pairs already known to be independent. Never reorder arbitrary shell commands or mixed edit/check batches. Keep both checks and normal result delivery. Compare both possible orders with the same starting files and a separate-turn control.

**What result would matter?** Count completed checks when the builder can first respond to a failing result. Moving a failure forward in a log alone saves no builder time. A stale prediction could delay a different failure, and running a consumer before the command that builds its inputs could invalidate a check.

## Transfer check

Use [the offline probe](check.mjs) to exercise a multi-file build through the actual harness with scripted replies, real shell calls and a temporary Git repository. A clean implementation must pass both checks. Three mutations must be rejected with the right checks failing, including a case with two failures. This checks delivery semantics and test sensitivity. It does not estimate how often the trigger occurs, change live command execution or grade model performance.

**Decision.** Drop reordering alone for this latency goal. The [saved pilot and offline delivery check](trials/batch-delivery/history.md) identify two obstacles. No pilot turn had two shell calls, and in the headless harness even the best order leaves the builder waiting for the entire batch.
