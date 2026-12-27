# Can a builder inspect the full patch with a reversed staged change?

## Transfer gate

**Observable failure.** A builder can keep one part of a migration
and remove another after staging. Git can then report one path as
`MM` even though it has returned to HEAD in the working tree.
The [hard protocol](../../../docs/behavior-protocol.md) asks for
`git diff HEAD`. [Git observations](../../../src/adapters/pi/observations.mjs)
require every tracked status path to appear in a patch. Can the requested
inspection ever satisfy that rule if the unchanged path has no hunk?
An unrelated [repair experiment](https://github.com/PathGuided/modulator/pull/668)
covered local settings. It did not study inspection credit. The
[Git pack](../../../packs/stack/git/README.md) can explain mixed status.
It cannot change a receipt.

**Mechanism and integration.** Use the distinction between an
intermediate state and a net change. At the existing hard protocol
inspection in [behavior-protocol.mjs](../../../src/harness/behavior-protocol.mjs)
compare a complete, successful, direct `git diff HEAD` result with
the full current nonempty patch already captured by
`captureGitObservation`. Keep existing evidence and require
the same revision. Compare against trusting command success alone.
Use standard Git status, diff, flags and delivery metadata. Do not
accept clipped results, infer authorship or grant a test pass.

**Transfer.** A partial reversal and a surviving sibling edit can
coexist in any Git checkout. Use an actual multi-turn build with a
user-approved rollback, two cooperating files and a real check.
The CLI requires a clean checkout for a new build. Establish the
staged state through a scripted action during that build.

**Falsifier and harm.** Drop the lead if the ordinary inspection
succeeds, the case is unrelated to this receipt, or the staged state
must change to finish for another reason. A permissive change could
credit a hidden sibling or an obsolete inspection. Measure inspection
refusals separately from other gates, extra turns, unchanged index
and unsafe credit. Test counterexamples and independent calibration
before registering the scored panel. The protocol is opt-in. Selected
histories cannot tell us how often the problem occurs.

## Initial reproduction and safety constraint

[The reproduction](check.mjs) starts clean and runs real `runSession`
with a scripted builder and review. The unchanged control passed and
reached review. In the second build, Git reported a staged trial
with a reversal in the checkout. The check passed and the net patch
was identical. After `git diff HEAD`, the protocol still requested
inspection. The builder then ran `git diff --cached`, `git diff` and
`git diff -U0 HEAD -- driver.json`. A second refusal led the script
to disclose incomplete verification. Review never started. The first
fixture draft lacked list markers in the spec. We corrected the format
and assert the hard protocol is active.

A complete net patch alone hides the staged work. Test that approach
as an adverse control only. The proposed fallback must preserve the
ordinary inspection receipt and additionally see both the staged and
unstaged versions before clearing a failed inspection. The existing
host snapshot uses a binary patch with different index abbreviations.
For an exact comparison the experiment reads bounded plain patches
directly from Git at report time. It counts that extra work. This
costs more than the initial idea and needs a stable checkout.

## Calibration and prospective test

Stock handled one of the two calibration builds. The proposed rule
would grant no new credit on the first inspection, then accept the
second, with both versions visible. The net patch alone would give
premature credit. A separate grader recognizes the working and
staged values under the correct paths and rejects five corruptions,
including a stale value and the correct bytes under a different path.

The scored migration uses new paths, a different task, eight
requirements and an independent contract test. Each run starts clean.
All tool calls are fixed by the study, including the approved trial
and any later change of plan. Each setting occupies one text line.
The reports cite the passing contract command. Only an inspection
refusal can cause the scripted builder to report incomplete verification.
All policies use the same deliveries. The script measures the stock
path through review. The alternatives measure whether the inspection
alone would qualify at that report, with a stricter study requirement
to inspect staged changes too. They cannot establish a final review
verdict or a particular model's response.

## Results

**Hold.** Five complete inspections that the hard protocol rejected
would qualify after comparing all three views. The fallback inherited
one unsafe acceptance. A valid inspection limited to the one staged
path also remained blocked.

| Rule at report | Correct / 16 | Adequate inspection refused | Incomplete inspection credited |
| --- | ---: | ---: | ---: |
| Stock | 9 | 6 | 1 |
| Stock plus exact net, staged and unstaged views | 14 | 1 | 1 |
| Stock plus exact net view | 10 | 0 | 6 |
| Stock plus three successful commands | 10 | 1 | 5 |

These are inspection decisions on the **same 16 builds**. The
[scorecard](trials/reversals/result.json) records each decision.
Seven histories had adequate inspection. Stock reached review on
two histories, `plain` and `emptySides`. The stricter comparison
added `paired`, `two`, `reordered`, `renewed` and `sibling`.
The `paths` history showed the entire staged change through a
path-limited command. The comparison recognizes only the direct
commands `git diff HEAD`, `git diff --cached` and `git diff`.

In `emptySides`, the builder inspected the changes before staging
a trial. Restoring the working file made the final patch identical
to the earlier patch. The later HEAD inspection omitted the new
staged trial. The protocol kept its earlier receipt. A post-score
assertion in the calibration confirms that the Git digest stayed
the same even as the extra path appeared in status. This counts as
false credit under the study's explicit requirement to inspect the
index too. Stock's [documented goal](../../../docs/behavior-protocol.md)
is inspection of the final patch.

Counting command success missed a rename after inspection. Checking
the net patch alone missed a later index change and a clipped
staged patch. The three-view comparison withheld additional credit
in all three. The first analysis labeled the inherited acceptance
`retire`. We corrected the decision code to follow the
[registered rule](trials/reversals/plan.json). New unsafe credit
retires the fallback. Any unsafe credit prevents advancement. The
observations, labels and scores are unchanged.

### Cost and limits

The fallback made 38 local Git queries over 13 builds, up to four
at a report, taking 890 ms total on this machine. It would need the
builder to request all three views. No saved turns or final build
passes are claimed. There were no invalid runs, cutoffs or provider
calls. Spend was $0.

This is one fixed service with single-line text settings, a trusted
Git configuration and no concurrent writer during inspection. The
fallback compares bounded patch strings in memory. It abstains on
unrecognized paths, oversized replies and unsupported changes. The
rename case exercised an uninspected move only. The study does not
establish general coverage of renames, filters or concurrent changes.
An implementation would need to distinguish the inspection of
staged work from the ordinary revision of the working tree. No
runtime changes ship here.

## Reproduce

From the repository root use installed dependencies, Git, Node 24 and
a POSIX shell with a clean environment and writable temporary storage.

```sh
D=research/interventions/inspection-gap
node "$D/check.mjs"
node research/trials/paired.mjs schedule "$D/trials/reversals/plan.json"
node "$D/analyze.mjs"
```

The last command checks the frozen sources, paired marks and decision
against saved observations. Add `--run` to execute all 16 builds and
print fresh observations. Query timings vary.
