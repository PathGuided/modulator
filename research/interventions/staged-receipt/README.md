# When should staging invalidate a previous patch inspection?

## Transfer gate

**Observed failure.** In the
[reversed-file study](https://github.com/PathGuided/modulator/pull/698),
a builder inspected its patch and later staged a trial with a different
value. It put the original back in the checkout. The hard protocol
kept its earlier inspection and accepted a report without evidence of
the new staged value. That study considered extra credit after refusals.
This one asks when to withdraw existing credit. The
[Git stack](../../../packs/stack/git/README.md) can remind a user who
runs status. It does not track inspection. A [location study](https://github.com/PathGuided/modulator/pull/669)
concerns finding a lost value in the index.

**Mechanism.** At `after` and `assess` in
[the hard protocol](../../../src/harness/behavior-protocol.mjs), try
optimistic validation of inspected versions. Keep the current patch
requirement. When a staged file differs from both HEAD and the working
file, also require inspection of both transitions. Key those inspections
to Git's existing working revision and the path, mode and blob identity
of each such index entry. Compare requiring the same for any staged
change and remembering only the paths. Never grant missing stock
credit, change a test outcome, run a suggested command or edit the index.

**Observable signals.** Use the host's ordinary Git digest, successful
direct full diff deliveries and one bounded read of porcelain v2
status at each relevant observation. A full-file stage of an already
inspected working copy introduces no third value. Replacing just the
staged proposal on the same path can introduce one. No file keys or
model-specific guesses enter the rule.

**Transfer and harm.** A release can update both ends of a service
while staging a candidate setting for later. Require the builder to
inspect any distinct staged proposal from both sides. This requirement
is stronger than the usual [hard protocol](../../../docs/behavior-protocol.md).
Use real clean-start sessions and a passing contract test. Preserve
credit for ordinary staging and independently exercised untracked
files. Fail the proposal if it harms those cases or lets a newly
unseen proposal through. Measure extra host queries and refused
reports separately. No live frequency or saved turns can be estimated
from deliberately selected histories.

The narrow candidate keeps one pair of receipts per mixed path.
[Git observations](../../../src/adapters/pi/observations.mjs) already
compute a digest and mode for each changed regular file. The experiment
reads bounded fixture files separately to reproduce that input. In the
production host it could remain private to the inspection check.
Compare using the global working revision for the whole group. It may
discard useful evidence after a change in a different file.

## Calibration

Two active builds used separate producer and consumer files. Staging
the inspected version left the inspection sufficient. Staging a
different proposal and then restoring the inspected version left it
insufficient. Stock accepted both. The per-file rule distinguished
them. Treating any staged work as new evidence to inspect would
request both again. The [independent grader](oracle.mjs) accepted
both complete views and ordinary staging. [Mutation checks](check.mjs)
rejected each missing view, the right values under another path, a
different staged value and a stale untracked note.

## Prospective test

Use new writer and reader endpoints plus a schedule and an optional
untracked note. Scripts start clean. A builder makes an approved
migration, inspects the net patch, optionally stages additional work
or changes a note, runs a real test and reports. An explicit user
requirement asks for both transitions of any distinct staged value.
In the fixtures every setting is a single line. The grader compares
actual added and removed values under the correct path with the
checkout, the known base and the stage-zero blob. It can recognize
an earlier valid view even after an intervening change. For the note
it checks a separate file read. The rule does not see this grader.

For the same builder deliveries, measure whether the stock report was
accepted and whether each alternative would still admit it. There
is no extra credit after a refusal. The scripted reviewer approves
reports that reach it. No model chooses whether to ask for another
view. Commands, index operations and file contents come from fixed
fixtures. No proposed intervention executes a builder command.
