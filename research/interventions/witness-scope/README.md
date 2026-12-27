# What does the first witness know after the second repair?

## Evidence and transfer gate

**Failure.** The [cross-family witness trials](../executable-witness/README.md)
give a reason to preserve working repairs. In the [existing harness tests](../../../test/harness-witness.test.mjs)
a single witness catches a regression during a second repair by replaying
both probes. The two-model test instead checks two successful repairs.
[The harness](../../../src/harness/witness.mjs) disposes the first set
of frozen probes before the second search. The first result describes
the earlier revision. It has no indication of whether that revision is
still current. This is a risk in the documented two-model mode, with no
known prevalence in live builds. [Invalid replay reporting](https://github.com/PathGuided/modulator/pull/664)
concerns the currently running probe. [Sibling checks](../interleaved-checks/README.md)
concern ordinary shell tests.

**Mechanism.** Borrow the question of which tests need repeating from
[Rothermel and Harrold on regression test selection](https://www.cs.purdue.edu/homes/xyzhang/spring07/Papers/p173-rothermel.pdf).
A changed file can affect another module that consumes it. A cheap
candidate at the end of `createWitnessCheck.check` in
`src/harness/witness.mjs` marks earlier results as historical when
their observed Git diff identity differs. Compare using changed paths
to narrow that signal. Neither approach repeats an arbitrary probe,
changes the builder's instructions or holds the build open.

**Trigger and controls.** Only the order of delivered witness checks,
per-revision file changes, the current diff identity and the recorded
outcome enter these decisions. Keep each actual harness session, two
independent searches, JSON edits, checks and verdicts fixed across
policies. Exercise a public shipping API backed by multiple files.
One repair can alter a shared default, add a higher-priority setting,
touch the same file for unrelated reasons or leave it alone.
As a separate benchmark run only the first hand-authored probe once
on the final copy. This is a trusted experiment, never a recommendation
to execute an arbitrary verifier's command later.

**Prediction and harms.** Historical successes can hide regressions.
Historical failures may have been fixed. Revision labels could lead to
unnecessary rechecks. A replay can still reject a correct repair when
a probe demands more than the user requested. Measure changed evidence
separately from whether a new check actually helps. Use independent
contract checks, two disjoint calibration projects and at least three
faulty grader inputs before registering the scored panel.

## Calibration

Two separate shipping projects used different thresholds and express
prices. On `city`, the first repair made standard shipping free at 30.
The express repair raised the threshold to 31. Both historical outcomes
said `passed`, but standard shipping now cost 5. On `island`, changing
only the regional express price preserved free shipping at 75.
Stock identified neither reversal nor risk and was correct on 1/2.
Path overlap and the trusted comparison were correct on 2/2.
The [grader check](check.mjs) accepts both allowed prices below the
threshold, rejects three faulty price pairs and checks the direction
of an unnecessary alert and a missed regression. Neither calibration
was cut off.
