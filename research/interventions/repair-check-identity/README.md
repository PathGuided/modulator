# Does a repair reminder identify the same test?

A developer fixes a package, runs its tests, then moves to a sibling package.
Both suites call a test “rejects expired entries”. If the second fails for
the first time, a reminder that it *regressed* can send the builder back to
the working package. This study asks whether the host can avoid that false
alarm without losing genuine warnings.

## Evidence and mechanism

The [Pi hook](../../../src/adapters/pi/pi-hooks.mjs) introduced in
[the repair ledger](https://github.com/PathGuided/modulator/pull/517)
records prior passes by test name alone. It also uses failed names to
recognize repeated failures. A case name need only be unique within one
suite. This is the same identity problem addressed by the composite key
in [the existing regression detector](../../../src/detectors/helpers.mjs)
and its [tests](../../../test/test-runs.test.mjs). Whether that key is
appropriate here is an open question. The earlier
[repair study](../glover-tabu-repair-memory/README.md) studied what happens
after a failed attempt, without isolating collisions between test commands.

## Transfer gate

- **Where and when.** At the successful edit and subsequent failed shell
  check in a Pi build, compare the current reminder with a shadow decision
  keyed by the pair of [testCheckKey(command)](../../../src/shell-command.mjs)
  and case name. Both pass history and repeated failures use this key.
  The integration point is the ledger in `src/adapters/pi/pi-hooks.mjs`.
- **Signals.** The host already observes edits, the shell command (including
  explicit directory changes), the result and named tests. No project
  metadata, model inference or reference implementation is required.
- **Realism and controls.** Run Node tests against two sibling packages with
  separate implementations and test files. Replay the resulting output
  through the real Pi hook across turns. Keep commands, edits, policy and
  parsed results fixed. Include repeated failures, directory changes, and
  different invocations that actually run the same test.
- **Audit.** Require the tests to pass a correct implementation and reject
  three faulty variants. Check the reminder grader separately against
  known decisions. Use two disjoint calibration sessions before registration.

**Prediction.** The scoped key should prevent mistaken warnings across
packages. Switching runner flags or invocation paths could hide real
regressions. A lost true warning would block recommending a direct swap.
This is a detector study. It cannot measure prevalence or build acceptance.

## Findings

**Hold the command key.** In the [paired replay](trials/paired-commands/result.json)
the two methods each classified 6 of 10 traces correctly. They agreed on
just two traces. The current ledger sent four false alerts when packages
changed. The scoped key removed all four but missed four genuine alerts
when the invocation changed.

| Second invocation | Expected after pass / after edited failure | Pi ledger | Scoped key |
| --- | --- | --- | --- |
| Another package by file path | quiet / quiet | regression / repeat | quiet / quiet |
| Another package via `cd` | quiet / quiet | regression / repeat | quiet / quiet |
| Same file and command | regression / repeat | regression / repeat | regression / repeat |
| Same file with `--test-concurrency=1` | regression / repeat | regression / repeat | quiet / quiet |
| Same file via `cd` | regression / repeat | regression / repeat | quiet / quiet |

For instance, `node --test --test-reporter=spec reports/expiry.test.mjs`
and `cd reports && node --test --test-reporter=spec expiry.test.mjs`
run the same test here, but have different command keys. A follow-up
could use a resolved suite path when the runner identifies it. It should
include ambiguous cases such as two equal labels within one file.

## Scope and reproduction

The [plan](trials/paired-commands/plan.json) scores two classifications per
invocation pattern. In each fresh workspace the last edit introduces a
failure. The preceding run either passed or already failed after an earlier
edit. No third attempt, cooldown or inline script can trigger a reminder.
The cases were chosen to expose conflicting behavior. They say nothing about
how often this happens in a real session.

The replay captures real Pi hook messages and feeds the same parsed events
to a shadow calculation. Mistral 5 Nano and DeepSeek V4.1 Flash are policy
labels only. They agreed on every trace, so each trace counts once.
No provider calls, build outcomes, or runtime changes are involved.

With Node 24 in the repository root, run the following commands at this
study's revision. The first recreates the fixtures, checks the correct
implementation and three faulty versions, rejects three incorrect reminder
policies, and verifies the saved decisions. The second scores saved alerts
without executing the hook.

```sh
node research/interventions/repair-check-identity/check.mjs
node research/interventions/repair-check-identity/analyze.mjs
```
