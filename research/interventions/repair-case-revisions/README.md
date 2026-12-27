# Can Pi remember a regression across a passing check without losing direct alerts?

[The Pi ledger](../../../src/adapters/pi/pi-hooks.mjs) forgets an edit as
soon as any check returns. [Keeping pending files per suite](../interleaved-checks/README.md)
recovered four missed reminders but implicated an unrelated file. Even
[matching Git snapshots](../drift-attribution/README.md) cannot establish
which edit broke a check. Separately, [directory-aware keys](../test-file-identity/README.md)
distinguish packages with equal test names but can split one test's history.
Does combining these changes preserve what already works?

## Transfer and harm checks

1. At a failed named check in the active Pi build hook, compare the last
   observed edit number for that case with the current counter. An intervening
   successful check can settle its own cases. A different case can still
   regress or repeat after the edit. For these recovered failures, omit
   filenames. Keep the same cooldown and attempt limits. Compare this change
   alone, directory scoping alone, their combination and the shipped hook.
2. Use successful edit/write events, commands, parsed names, results and turn
   order. Scope a single explicit Node test by directory, resolved target and
   name using the earlier study's key. Keep environment and unrecognized flags
   in command identity. Preserve inline error signatures. No project conventions
   or new shell calls enter the decision.
3. Feed real Node results from sibling packages and actual Pi tool turns
   through the hook. Check genuine regressions, repeated failures, identical
   labels, a working directory change that matters, one that does not,
   unobserved edits, and inline scripts. Separately replay frozen development
   sessions from [the live repair pilot](https://github.com/PathGuided/modulator/pull/517)
   to detect displaced deliveries. A fixed trace cannot tell us how builders
   would react to a changed reminder.
4. Before registration, verify a clean implementation and three faulty ones,
   reject incorrect deliveries and calibrate shipped behavior on two separate
   sequences. Predict more timely alerts, but reject a variant that loses
   correct direct warnings, adds a false association or displaces a recorded
   delivery. Distinguish a true regression from its cause throughout.

The observation counter borrows the [per-reader invalidation idea](../interleaved-checks/README.md).
The new decision is whether to report a named case without a pending file.
The replay tests delivery only. It cannot justify enabling a default by itself.

## Follow-up on mixed pass and fail histories

In the [first replay](trials/sibling-pass/result.json) the revision arm
recovered six deliveries with no observed losses. It uses the scoped counter
to admit a new attempt, then consults the original shared name history.
If the same case has only failed, a sibling's matching label could turn
that old failure into a false regression. The first panel never combined
these conditions.

Test one narrower alternative in the same Pi hook. Allow recovery only
when every failed label on a single explicit Node target has a previous
pass for that directory and target, with a later edit. Consume the record
on failure. Keep direct triggers and their keys as shipped. Use only the
same command, parsed output and edit sequence. Reuse the paired hook
runner, with new sequences that mix sibling failures, prior passes and
known defects. Recheck reference, mutants and two disjoint calibration
cases before registration. The narrower rule may miss genuine repeats
without a prior pass. Reject any variant that adds false labels or loses
existing correct warnings. Drop the full identity replacement that
already lost direct alerts in the first panel.

## Results

The two Pi policy labels exercise the same hook. Each column below counts
the same scripts once per policy. No trial made inference calls. New
charges and cost per accepted script were $0 in every arm, with no invalid
or cut-off assignments. The first two panels score complete delivery
sequences. The safety check scores only the final direct alert. Build
acceptance, model turns, latency and cost per repair are unmeasured.

### [Sibling checks](trials/sibling-pass/plan.json)

| Arm | Mistral | DeepSeek | Gains / losses vs shipped per policy |
| --- | ---: | ---: | ---: |
| Shipped | 8/19 | 8/19 | — |
| Directory keys for all alerts | 9/19 | 9/19 | 4 / 3 |
| Revision recovery | 14/19 | 14/19 | 6 / 0 |
| Both | 15/19 | 15/19 | 10 / 3 |

**Retire the combined change and the global key replacement.** The
[marks](trials/sibling-pass/result.json) show four corrected false
associations. But moving into a package hid a genuine regression.
Narrowing a two-file run to the single failing file lost both a regression
and a repeated failure. Preserving those alerts was mandatory.

The six gains from revision recovery include the external edit. The
price of omitting filenames is losing a possible lead, but the hook can
accurately say that a named check regressed. All four arms delivered the
inline reminder on time. The first captured error line was
`triggerUncaughtException(` on Node 24.9.0. All four failed the planned
assertion-content check. This common miss has no effect on paired gains.

### [Mixed histories](trials/mixed-history/plan.json)

| Arm | Mistral | DeepSeek | Gains / losses vs shipped per policy |
| --- | ---: | ---: | ---: |
| Shipped | 7/10 | 7/10 | — |
| Revision recovery | 7/10 | 7/10 | 3 / 3 |
| Require a scoped prior pass for recovery | 9/10 | 9/10 | 2 / 0 |

**Retire recovery from any prior observation.** Three scripts exposed the
same mistake. A failing test ran before an edit. A different package's test
with the same name passed. The failing test failed again and the revision
arm called it a regression. Its [three gains](trials/mixed-history/result.json)
hid these false alerts in the total. The narrower rule recovered two real
regressions and kept all seven correct shipped decisions. It stayed silent
on a genuine repeated failure with no prior pass, as did the shipped hook.

### [Archived delivery check](saved.mjs)

The two prospective trials share a check on ten development builds
with the prototype enabled, five per family. The replay preserves the original
turn order and bash results, anonymizes edit paths and uses empty checkout
directories. A reminder queued at turn end appears as a custom message on
the next turn. Compare trigger turns first, then compare the variants with
the current hook only on matching sessions.

| Policy | Original turns | Matching sessions | Original alerts on matched sessions | Changes under restricted recovery |
| --- | ---: | ---: | ---: | ---: |
| Mistral | 418 | 4/5 | 6 | 0 |
| DeepSeek | 235 | 5/5 | 1 | 0 |

The excluded Mistral session had two alerts. Its original first ledger
included a failure before any edit. Today's hook requires an edit to start
an attempt and reproduced only the later alert. The recorded logs had no
authentication failures. On the nine matching sessions, global scoping
alone left messages unchanged. Revision recovery, alone or combined with
scoping, added two DeepSeek alerts and changed one. We cannot infer whether
those would improve the patch.

**The mixed panel qualified only prior-pass recovery for a pilot.**
The [delivery check](#safety-check-before-a-live-pilot) below vetoed it.
The [command inventory](encounters.mjs)
found an explicit target within the rule's grammar on 19 of 214 Mistral
bash results across three builds and 0 of 269 DeepSeek results. No new
delivery occurred under the restricted rule. Repeating the archived
workload would provide little evidence about its value.

The scoped rule cannot distinguish same-name tests within a single target
or infer whether a directory change alters inputs. Broader invocations,
non-Node runners and the 500-case eviction boundary remain untested.
The restricted arm leaves existing false positives on direct checks untouched.

### Safety check before a live pilot

The active hook in `src/adapters/pi/pi-hooks.mjs` limits all repair notes
to three per session and requires two turns between deliveries. A correct
recovered alert can therefore suppress a different direct alert. Use the
same native Node fixture and hook as above, with no changes to either
policy. First pass two targets, break one and run a passing sibling check
before checking the broken target. Then break the other target. Try both
a batched edit and check on the next turn and an ordinary sequence with
two intervening direct failures. Require the shipped warning for the new
target on the same turn, with its file and case intact. Also separate the
edit and check without intervening failures as a control. A single
displacement vetoes the pilot. This safety check is separate from both
earlier panels. Its [scorecard](trials/direct-alerts/result.json) is
retrospective. It counts only delivery of the final direct alert.

| Sequence | Shipped alert turns | Recovery alert turns |
| --- | --- | --- |
| Separate edit and check | 7 | 5, 7 |
| Edit and check in the same turn | 6 | 5 |
| Two intervening direct failures | 7, 9, 11 | 5, 7, 9 |

**Retire the prior-pass variant under both policies.** Its turn 5
message correctly reported the shop regression. In the batched case the
cooldown suppressed the audit regression on turn 6. In the longer case
the third message exhausted the session limit on turn 9. The audit
regression on turn 11 never reached the builder. Both policies dropped
from 3/3 to 1/3 on this check. The traces share a prefix and deliberately
exercise these limits, so they cannot measure how often alerts compete.
Keep the shipped hook. No paid pilot ran.

## Reproduction

Run from the repository root with Node 24.9.0, POSIX sh, trial dependencies
and Git history covering `dd92b8df` and `95a06297`. Each checker removes
its temporary projects. The analyzer verifies both prospective plan hashes
and source digests using the original Pi hook from `dd92b8df`. All arms
replay the checkout’s hook. The analyzer also accepts the version from
`95a06297`, which passes along earlier failures for truncated Bash output.
These fixtures supply no truncated output. The delivery check verifies the
separate retrospective scorecard. Use `--details` to inspect misses.

```sh
d=research/interventions/repair-case-revisions
node "$d/check.mjs"
node "$d/analyze.mjs"
node "$d/delivery-limits.mjs" --details
```

With authorized access to the ten historical intervention event files,
pipe their concatenated JSONL streams into `node "$d/saved.mjs"` and
separately into `node "$d/encounters.mjs"`. Both read data from stdin.
Neither executes the recorded shell commands.
