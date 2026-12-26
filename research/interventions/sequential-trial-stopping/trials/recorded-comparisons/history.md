# Would a sequential test have shortened the recorded trials?

Retrospective offline replay · 37 scored model comparisons in this catalog at d74f974 · no model calls

**Problem.** Every planned pair runs before a trial is read, including trials where no pair differs.

**Intervention.** Apply the two sequential tests from the [idea](../../README.md) to each recorded comparison, pair by pair, in the recorded order and in 2,000 shuffled orders. Control: the full trial as run.

**Evidence.** In 26 of 37 comparisons no order reached a boundary: they hold 2 to 12 pairs and at most three pairs differ. Four comparisons saved 16% to 36% of their sessions and the rest under 12%. In 31% of orders the rule stopped one trial for futility that the catalog records as an advance (3 rescues in 12 pairs). A sign test on differing pairs alone did worse, because a trial with no differing pair never stops. Cost $0.

**Decision.** Retire for trials of this size. They are already near the smallest size that can decide anything. Revisit for a trial of 30 or more pairs.
