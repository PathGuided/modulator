# Can a passing sibling test clear another file’s regression?

In a four-file build at `0824309f`, two Node tests checked the limits of different subscription plans. Both tests used the name “accepts limit”. One passed before an edit and failed once after. If the other file passed last, the harness called its scripted reviewer and finished. Reversing those two checks blocked the same broken code without calling the reviewer. The original test still failed on an independent rerun. This is exploratory evidence only.

## Transfer check

- **Where.** [recordTestRun](../../../src/detectors/helpers.mjs) lets another passing command cover a failing check when every known case name appears. That can clear the [green-checkpoint](../../../packs/universal/README.md) finish refusal before an isolated review runs. Earlier [file identity](../test-file-identity/README.md) and [interleaving](../interleaved-checks/README.md) studies changed repair reminders. This experiment changes the actual finish decision.
- **Trigger.** Treat a name as local to a test file, as a database key can be local to its table. Only compare two direct `node --test` commands with single, distinct literal relative file operands. Keep the existing exception for whole suites, unknown commands and the same path with an optional leading `./`. Compare that simple restriction with one requiring the observed Git revision to match the failing run. Both use only facts already in the event stream.
- **Workload.** Run multi-turn builds in fresh Git repositories. A real test passes, an edit breaks it, and the agent checks another file. Include a whole suite, a repaired target, an importing wrapper, a symlink, and ignored build output. The scripted reviewer always passes so an unnecessary review cannot mask a broken build by asking for repairs.
- **Grader.** Rerun the original test independently at the end. Check the exit status and number of reviewer requests against the final outcome. Before scheduling, require a clean reference and rejection of at least three faulty implementations in a separate calibration project. A newly blocked working build vetoes deployment even if more broken builds are caught.

The [Go rerun study](../go-rerun/README.md) started from failures without a previous pass. Here, the original command passed before a regression, so the shipped finish rule applies. All model calls are scripted. These cases measure the decision, without estimating prevalence, autonomous repair quality or provider savings.

## Results

**Hold both restrictions.** Across 11 variants of one pricing project, matching revisions prevented two unnecessary reviews but blocked two correct builds. The simpler path rule blocked four. Neither met the [plan](trials/commands/plan.json) requirement of at least two net gains and zero losses.

| Rule | Correct finish decisions | Reviews of broken code | Correct builds blocked | Builder turns |
| --- | ---: | ---: | ---: | ---: |
| Current name match | 8/11 | 3 | 0 | 64 |
| Distinct literal paths | 7/11 | 0 | 4 | 71 |
| Distinct paths and equal revision | 8/11 | 1 | 2 | 68 |

The [marks](trials/commands/result.json) cover 33 separate scripted builds. The original test and a five-input check agreed in every run. There were no invalid runs or cutoffs. Provider spend and cost per passing decision were $0. No inference latency was measured.

- With unrelated tests sharing a name, both restrictions prevented a spurious review for `sibling` and `relative`. Running the sibling first or giving it a different title kept all three rules from launching a review. In `unrelated`, a comment in the other module changed the Git revision and defeated the revision rule.
- After an actual fix, a direct rerun with `./` and a full suite both worked in all arms. A wrapper that imported the original test and a symlink to it also exercised the original test. The path rule rejected both. The revision rule allowed them because the fix changed tracked source.
- In `generated` and `linked`, the edited source loaded its rate from a Git-ignored JSON file. Correcting that rate repaired the build without changing the Git diff. The same wrapper and symlink then ran the repaired test. Both restrictions held the build even though the original command independently passed.

The Git revision describes tracked evidence. It cannot tell whether the inputs to a test changed or whether a differently named file exercised that test. Keep the existing behavior. A future experiment could use runner-reported source locations when available. The default passing lines in these runs contained only a label and timing.

## Reproduce

Use Node 24.9.0 and Git on a Unix system supporting symbolic links, at this study’s revision. The [runner](replay.mjs) loads the shipped detector or a modified copy in a fresh process for each assignment and checks the insertion points. It leaves the installed runtime unchanged.

```sh
d=research/interventions/green-sibling
node "$d/check.mjs"
node research/trials/paired.mjs schedule "$d/trials/commands/plan.json"
node "$d/analyze.mjs" --check
```
