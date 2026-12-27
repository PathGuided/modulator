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

## Results

**Hold alerts based on a changed revision.** Of 12 scripted builds,
nine finished with two recorded passes. Five of those nine now failed
the first requirement. In `restored`, the second repair fixed a
previously recorded failure. All six reversals changed the Git diff.
Five other changes left the first outcome correct, exceeding the
[plan](trials/sequential/plan.json)'s limit of one false alarm.

| Signal for a reversed first outcome | Correct / 12 | Misses | False alarms | Extra probes under policy |
| --- | ---: | ---: | ---: | ---: |
| Stock, no new signal | 6 | 6 | 0 | 0 |
| Git diff changed | 7 | 0 | 5 | 0 |
| Later edit touched a file in the earlier diff | 6 | 3 | 3 | 0 |
| Trusted first probe changed verdict on overlapping edits | 8 | 3 | 1 | 6 |
| Trusted first probe changed verdict on any diff change | 11 | 0 | 1 | 11 |

Each row uses the same [12 histories](trials/sequential/result.json).
Stock records each outcome at its own revision. We measure whether
a consumer would notice if that outcome ceased to apply. We queried
the public shipping API at each revision. The first requirement was
free standard shipping at 50 and a fee of 5 or 6 at 49. Separately,
express shipping at 50 had to cost 12. File overlap missed a regional
override, a surcharge and a new seasonal file. Each changed standard
shipping without editing the original profile.

We collected one extra observation per build for the last two rows
using a trusted copy of the first probe on a fresh final checkout.
The table counts how many each policy would use. In `alternative`,
the stricter probe rejected a fee of 6 even though the user allowed it.
A new check can make the evidence current and still be wrong.
A disposable copy cannot contain arbitrary commands. This study only
runs fixed, hand-authored scripts. Never infer permission to repeat
a model's commands from these results.

A smaller follow-up could attach the observed revision to each witness
record and report unknown scope if unavailable. No alerts, automatic
rechecks or build gates ship here. These deliberately chosen variants
of one application do not establish frequency or model effectiveness.
There were no invalid runs, cutoffs or provider calls. Spend was $0.

## Reproduce

Use Node 24, Git and a POSIX shell with Pi 1.10.0 installed for native
file tools. Use a disposable temporary directory and a clean environment
without credentials. The runner substitutes a local scripted search for
Pi under a temporary PATH. Run from the repository root.

```sh
D=research/interventions/witness-scope
node "$D/check.mjs"
node research/trials/paired.mjs schedule "$D/trials/sequential/plan.json"
node "$D/analyze.mjs"
```

The last command verifies the registered hashes and recomputes scores
from saved observations. To run all 12 builds again, use
`node "$D/analyze.mjs" --run`. It prints the observations and scores
without the written interpretation.
