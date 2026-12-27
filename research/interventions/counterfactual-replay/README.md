# Can reversing a single file explain a regression?

## What failure is observable?

In the [earlier multi-file repair screen](../failing-test-hunk-attribution/README.md), ten tests that passed before the edits failed alongside an unrelated open requirement. The exception stack exposed the changed helper in every workspace. A wrong return value can instead put just the test assertion on the stack. The host has a diff and a failing example but may have no evidence distinguishing a changed caller from its changed dependency. This is a documented gap in the earlier method. Its frequency in ordinary builds is unknown.

## Why try a reversal?

[Delta debugging](https://doi.org/10.1109/32.988498) varies a failing input to localize a difference. Here the variable is which revision of a file the test executes. A change can be necessary for a regression in one configuration without being a safe rollback. The earlier [repair grader](../failing-test-hunk-attribution/check.mjs) specifically rejects restoring an old helper that loses a newly required option.

## What would the host do?

Use the per-command and named test records in `src/detectors/helpers.mjs` with the regression detector in `src/detectors/universal-build.mjs`. Capture restorable bytes alongside passing results in `src/harness/session.mjs`. The existing session-wide checkpoint in `src/hygiene-checkpoint.mjs` cannot identify which check passed at that snapshot. A digest alone cannot support replay.

After the same check in the same directory regresses on unchanged tests, compare its failing stack with the changed files and static dependencies. If several changed files could explain the failures, try the old versions separately in fresh disposable copies. Report a file only if exactly one reversal restores every formerly passing case and the failure reproduces with that file put back. Report the evidence beside the changed paths. Leave the builder's files alone.

## Transfer gate and possible harm

- The trigger uses command identity, test names and outcomes, file bytes and the diff. A live implementation would require an isolated, repeatable test command and unchanged dependencies. It must decline unsupported runners, outside effects and non-restorable snapshots.
- Compare the same failing check, changed files and import graph with and without extra executions. Keep the tests and unfinished requirement fixed. The offline adapter uses the trusted 13-file JavaScript workspaces and test runner from the prior study. Its static import parser only covers their relative imports.
- Before registration, grade the reference solution and all three existing partial repairs per workspace. Use separate calibration tasks. Test the replay rule against interactions, missing tests and unstable outcomes.
- Predict more correct file identifications when the stack is silent. A static graph may already suffice. Reruns can cost more than a manual diagnosis, and interactions may make several reversals work. Count abstentions as misses on single faults. No claim about repair success or model profiles follows from localization alone.

## What replay added

[Plan](trials/focused-regression/plan.json) · [Results](trials/focused-regression/result.json)

After a focused test failed, isolated reversals identified the changed file in **8 of 8** workspaces. Running the wider suite and using the same static ranking found **7 of 8**. The difference was one SKU parsing error. Two affected suites reached both the bin locator and its parser. Other clients of the parser kept passing, so static ranking favored the locator. Replacing just the parser restored the focused test.

| Evidence after the focused failure | Correct files | Extra suite runs |
| --- | ---: | ---: |
| Changed imports | 4/8 | 0 |
| All five suites and changed imports | 7/8 | 40 |
| Reversals of the two candidates and confirmation | 8/8 | 24 |

**Diagnosis and repair came apart.** With the independent feature completed, restoring the old caller passed the repair grader in all four caller cases. Restoring the old helper recovered the focused tests but removed support for a new option in all four helper cases. The tool should show the observed test transition and leave the repair decision open.

The study reuses ten workspace layouts from the earlier experiment. Two served only for calibration. Each of the eight others has one new wrong return value, an unrelated open requirement and three edited files. The focused command exercises one caller. Both changed candidates reach the same tests, so the static tie break always selects the caller. Its 4/8 score reflects the designed split, not a population estimate. All arms assume cached earlier outcomes. Widening could reuse the current focused result and run four additional suites per workspace (32 total). Suite counts do not measure elapsed time. Running five suites together might be faster than three separate starts.

The [shipped Pi repair ledger](../../../src/adapters/pi/pi-hooks.mjs) records past attempts. A future session study must leave that behavior enabled in both arms and compare the same before/after diff with and without observed reversal results. The offline study does not deliver messages or measure repairs by a model. The decision advances only to checking whether the trigger occurs often enough in real sessions.

## Reproduce offline

From the repository root with the trial dependencies installed, run

```sh
node research/interventions/counterfactual-replay/check.mjs
node research/interventions/counterfactual-replay/analyze.mjs
```

The checks use the trusted fixture runner in memory. No repository files are restored, no arbitrary shell commands are replayed and no provider is contacted.
