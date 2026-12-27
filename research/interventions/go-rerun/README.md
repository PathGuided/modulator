# What does a passing subset establish after a repair?

## Transfer gate

The [earlier Go study](../go-diagnostic-repair/README.md) checked real
development builds where independent faults broke disjoint groups of
tests. Its agents could submit one patch with no post-edit feedback.
Mistral passed both native-read stock assignments. DeepSeek passed one
and hit the response limit on the other. Neither result tells us how
builders react to a green rerun that covers only part of an earlier
failure.

A concrete gap exists in the [shipped detector](../../../src/detectors/helpers.mjs).
The green checkpoint tracks regressions of previously passing tests.
Some repairs start with two failures and no previous success.
The disabled verify-after-edit rule counts any attempted check. The
[optional protocol](../../../src/harness/behavior-protocol.mjs) can credit
a passing command on the right revision without knowing which previous
failures it covered. The [selective verification study](../post-edit-unchecked-finish-gate/README.md)
asked about unchecked edits, and the [Pi repair study](../repair-case-revisions/README.md)
asked when to intervene on a new failure. Here the latest result is an
actual success with at least one executed test.

Borrow the idea of reconciling a checklist item by item. In an active
build with a complete Go JSON run, remember the package and failed
top-level tests from that run. At the first finish after an edit, check
whether successful reruns on the final revision confirm every item.
Compare the shipped finish, asking for the same command again and a
case-specific reminder in shadow. Use only observed command output and
Git evidence. Never execute an inferred command. Do not override any
existing refusal. A production implementation would observe results
before offload and issue at most one request at the finish hook.

A test may be renamed, intentionally skipped or already fixed without
being rerun. A later edit can invalidate earlier evidence. Use the real
active Pi controller and the development package in an isolated WASI
guest. Hold the source, runs and turn sequence fixed. Score whether a
reminder would find a remaining failure by independently exercising the
original full test selection. Report unnecessary reminders even when
the named gap is real. Calibrate on two separate histories and verify
independent mutations first. No provider calls or code from models.
