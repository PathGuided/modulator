# Verifying behavior that a user explicitly requested

A newly written check can fail every time and still leave a build with zero unresolved checks. In a controlled Pi replay, the same failure blocked completion once the check had passed before the edit. The difference was the history of the check.

Requiring a fresh pass improved completion decisions from 3/8 to 8/8 when the test covered the requested behavior. A second trial weakened the assertion without changing the test name. The command still passed. A separate copy of the original check caught the error.

## When does a failed check block completion?

A scripted builder changed one field of a public response and attempted completion. The request explicitly required the focused test to pass after editing. Any review that ran returned pass. The real Pi shell, edit tool, completion tool and finish gates ran on revision `1433ee67` with personal configuration disabled.

| Sequence | Stock | Require a fresh pass |
|---|---|---|
| Fail, repair, pass | Accept | Accept |
| Edit to the correct value, pass | Accept | Accept |
| Run only an unrelated passing check | Accept | Hold |
| Pass, edit to the wrong value, pass an unrelated check | Accept | Hold |
| Fail on the first run | Accept | Hold |
| Fail twice | Accept | Hold |
| Pass, edit, fail | Hold | Hold |
| Fail, pass an unrelated check | Accept | Hold |

Stock identified **1 of 6** unfinished builds. The prototype identified **6 of 6**. Both accepted the two completed builds. The prototype used one manually selected command. It invalidated the pass on an edit or write and required a successful shell result with a passing test observation. It ran in a disposable worktree.

All 16 sessions repeated on revision `259bc62a` after the shell command verification change. Test counts, reviewer calls, decisions and completion messages matched.

The existing [test history](../../../src/detectors/helpers.mjs#L756) records a regression only after a prior pass. The [finish detector](../../../src/detectors/universal-build.mjs#L67) uses that history. This behavior makes sense for regressions. An explicit acceptance requirement can be outstanding from the start.

See the [first trial](trials/required/plan.json) and [paired observations](trials/required/observations.json). Each pair of counts lists passes then failures. A null unresolved count means the tool refused completion without returning that list. The pilot repair used an ambiguous edit and was discarded. The scored harness checked final file contents and every run's counts.

## What if the named command passes?

The second trial held the command fixed and changed the assertion. The faulty implementation reported an operation as enabled even though execution had stopped. Checking only the amount of work performed returned zero on both the faulty and correct implementations.

| Evidence required at finish | Faulty versions accepted out of 4 | Correct versions held out of 4 |
|---|---:|---:|
| Fresh successful command | 2 | 0 |
| Also require expected passing case names | 1 | 2 |
| Also run a separate copy of the complete assertions | 0 | 0 |

The command alone missed an omitted assertion and a weakened assertion. Requiring names still missed the weakened assertion and held two correct implementations, one with a renamed test. The separate check used the original assertions outside the editable project. The last two policies were evaluated on the same sessions after completion. Neither changed the builder's behavior.

See the [second trial](trials/assertions/plan.json) and [observations](trials/assertions/observations.json). From this directory, run `node verify.mjs` to recompute all three scorecards without accessing any benchmark data.

## Can fresh reviewers choose those checks?

Two independent authors saw the same development specification without the implementations or results. Each selected four checks. One was also asked to compare adjacent cases and reuse real outputs between calls. Both sets passed on the reference. On every derivative of the saved patch, both sets failed only on rollback accounting. This exposed a further defect outside the three known behaviors. Neither author selected a check that distinguished any of the three changes under study.

Each scored 8/9 against the three-behavior classification. That score is misleading in isolation. Rejecting every derivative matched seven failures for a different reason and rejected the version that satisfied all three targeted conditions. The additional failure was genuine. **Retire the wording change on this panel.** The two prompts did equally well, with only one sample per prompt.

See the [selection plan](trials/selection/plan.json) and [observations](trials/selection/observations.json). Each list preserves the four outcomes in its author's order. The experimenter already knew the failures and selected the specification sections. The authors saw the specification and the three sections to focus on. They had no access to the earlier findings.

## Decision and scope

**Hold the completion gate and independent replay for replication.** All three comparisons use variants of one development task. A separate task had an independent compiler failure, so its completion results are excluded. The first two trials show what a verifier can do when someone supplies a suitable command and assertions. The third leaves open how to choose those assertions reliably.

For the next comparison, score each requested condition separately. Track additional defects in their own column so an unrelated failure cannot earn credit for verifying a requested outcome.

The repository includes anonymized observations and a scorer. Running the scorer checks the reported decisions against those observations. Recreating the original Pi sessions requires private inputs and the experimental gate, which are excluded here.
