# Does selecting failure locations transfer to SemVer?

## Observed problem

In [the Cobra screen](https://github.com/PathGuided/modulator/pull/548), choosing a second source location covered both faults in 8/8 previews. Taking the first and last distinct tests covered 7/8 and preserved both faults on a separate reversal probe. One more project can challenge the proposed selection rule before spending on a builder trial.

## Mechanism and controls

SemVer has a natural reversal risk. Its unchanged overflow subtests report different increment errors through the same helper. A separate test exercises a patch increment on parsed input. Seeing two locations could show the patch bug twice while hiding the minor bug.

Use the complete `go test -json` output when it triggers [external storage](../../../packs/universal/pack.json) but still fits both [shell windows](../../../src/harness/bash.mjs). The [preview](../../../src/transforms/store-and-reference.mjs) can choose two confirmed failures using only reporter events. Compare the first two distinct failed tests, the first and last distinct tests, and the first followed by another test in a different file or line. Keep the same body and number of bytes. Also measure stock. No changes to production.

## Transfer gate

On a fresh public development checkout, verify a clean reference and run each fault on its own. Pair faults without editing tests or reordering records. Require an original test location unique to each independent component in the first preview. The grader sees the full native test results. The selector sees no source, task labels or mutations. Grade only the rendered text. The question concerns selection inside a preview when all records survive capture. It cannot replicate the earlier collector or establish model performance.

## What would change the decision?

A useful location rule should recover a fault in the middle of a report while preserving both failures when tests share a helper. Compare against first and last as the primary control. A reversal would argue against prioritizing location by default. Multiple pairs from one project are dependent observations.

## Findings

**Retire the general preference for a different source location.** The location rule beat first and last by four gains and one loss. All four gains involved the same family of overflow tests. It tied the first two distinct tests, winning one report and losing another. Both losses violated the [registered decision rule](trials/transfer/plan.json).

| First preview | Overflow pairs | Other pairs | Both faults visible |
| --- | ---: | ---: | ---: |
| Stock | 0/5 | 0/5 | 0/10 |
| First two distinct tests | 5/5 | 3/5 | 8/10 |
| First and last distinct tests | 0/5 | 5/5 | 5/10 |
| Prefer a new file or line | 4/5 | 4/5 | 8/10 |

A pass required an explicit failure event and a diagnostic location, or a labeled failure row carrying that information, for both independently verified faults. The [results](trials/transfer/result.json) give one bit per component in [pair order](projects.mjs). Stock still provided useful clues. A post hoc check that ignored terminal status found both locations with the corresponding test names on 6/10 stock previews, including all five overflow reports. All reports fit the shell capture.

**Counting Go's ordinary failure text reversed the primary comparison.** Go emits a human-readable `--- FAIL: TestName (...)` marker as well as a terminal JSON event. A second post hoc check allowed either form alongside the source diagnostic for the same named test in this single package. Stock covered 6/10 reports, first and last covered 10/10, and first distinct and location priority each covered 9/10. The five overflow reports already showed both failures in the ordinary text. A reader could use those clues even where the registered grader denied credit. We would count both forms in a new trial.

### Why the controls reversed

- On `dev-go-03`, the patch and minor overflow checks both failed at `version_test.go:846`. A second patch check on parsed input failed at line 887. Both location priority and first and last showed the patch problem twice. The first two distinct tests showed both faults.
- On `dev-go-10`, two different assertions in `TestInc` and `TestIncE` reported the same incorrect patch number after a minor increment. The last failing test reported a separate metadata error. Only first and last covered both.
- On `dev-go-11`, separate range failures in one file competed with a version comparison failure in another. Preferring a new file covered both faults. First and last did too.

These are stress cases, with eleven source changes reused in ten pairs. The overflow cases deliberately test a shared helper. No estimate of typical incidence follows from the split. Do not combine the scores with Cobra or assume a model would have submitted a better repair.

## Reproduction

From the repository root, set `DEV_SEMVER` to a development checkout containing Git revision `dd2b995c61c39ddd668b23ac919b04d607be35ab`. Use installed repository dependencies, Node 24.9.0 and Go 1.26.1. Both commands extract a trusted copy into a temporary directory and run its original tests offline. No provider calls or production changes.

```sh
node research/interventions/semver-panel/check.mjs
node research/interventions/semver-panel/analyze.mjs
```

The first command checks calibration, package mismatches and incorrect locations. The primary control covered one of the two calibration reports. The second command recomputes all marks from fresh native reports. All three panels reserve two 192-byte rows within a 4,096-byte ceiling, including unused space. The rest of their preview is identical. The transform uses its default relative pointer. This screen stops before actual storage or delivery to a model.
