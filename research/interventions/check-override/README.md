# Does a passing compiler actually check every changed file?

**Observed gap.** A direct probe of [Pi's command classifier](../../../src/adapters/pi/observations.mjs) at 25de2945 recognized `tsc --noEmit` and returned no typecheck for `tsc --noEmit --noCheck false`. The [shared flag list](../../../src/detectors/helpers.mjs) treats noCheck as disabling checking. A false value could instead re-enable it. In the other direction a command can check a project even when a directive or target selection excludes one file. Test both errors against the compiler before changing any inference.

**Transfer.** Use positive controls from assay validation. Existing [mutation checks](../assay-spiking/README.md) measure the ability of tests to catch altered behavior. Here we challenge the compiler's reach. In a disposable copy, append a distinct, well-formed type contradiction to each edited source. Count evidence only if an otherwise passing compiler specifically diagnoses each addition. No test authorship, application execution or model-facing suggestions.

**Trigger and controls.** The integration target is the typecheck coverage observation in `src/adapters/pi/observations.mjs`. Compare existing verification, a narrow static interpretation of the explicit false flag, and an isolated compiler challenge. Require the same successful direct no-emit invocation, stable Git inputs and an inventory of changed TypeScript sources. The host would need a trusted compiler and an equivalent disposable project. Reject unsupported commands. Do not change the user's checkout, issue package manager commands or make probes count as builder failures. The experiment uses small authored multi-file Git projects only.

**Prediction and reversal.** One extra compiler run may recover a valid check and expose omissions in an apparent pass. Extra compiler latency, incomplete copies, cached results, ignored diagnostics and files that cannot accept a statement can defeat the probe. A static rule that yields the same decisions is preferable. A separate independent set of seeded mistakes will grade the returned evidence. No weakening of runtime gates follows from a study.

## What each check measures

Use a fresh Git repository with two edited source files. Keep the original command and successful exit fixed. Ask the real Pi observer whether the command verified the change, with the original pre-command digest. A parser comparison removes a single explicit false pair for classification only. A selective policy challenges only results that Pi withheld. The final policy challenges every case.

For a challenge, run the same direct no-emit compiler arguments once more in a separate copy with one assignment of a number to `never` appended per changed file. Require TS2322 at both added locations. For the independent reference, pass a string instead of a number to an existing call at the edit site in two other copies, one at a time. Require TS2345 in the corresponding file and line for each. These four compiler executions per case are shared across policies. The two grading runs would be unnecessary at runtime.

## Registered comparison

**Advance only to further research.** The [plan](trials/reach/plan.json) and [scores](trials/reach/result.json) cover the same sixteen cases on both TypeScript versions. Both produced the same classifications. The results below apply to each compiler separately.

| Policy | Correct | Incorrect refusal | Incorrect approval |
|---|---:|---:|---:|
| Current Pi observation | 9/16 | 6 | 1 |
| Drop one false pair | 9/16 | 5 | 2 |
| Challenge refusals only | 15/16 | 0 | 1 |
| Challenge every check | 16/16 | 0 | 0 |

The original observer withheld four checks with an effective false option and two where an import brought a source into the program despite file selection. It approved a check that skipped one modified file because of a file directive. Removing one false pair recovered a valid check but added a wrong approval on a file with the directive. A second run only on refusals inherited the original approval error.

| Compiler | Original time | Additional challenge time |
|---|---:|---:|
| 5.9.3 | 2.440 s | 2.495 s |
| 7.1.2 | 1.296 s | 1.212 s |

These totals include process startup and exclude checkout copying, Git and grading time. The challenge roughly doubled compiler time on these tiny projects. No builds paid a provider or involved a live model.

## A counterexample after the trial

An [unscored reversal](edge.mjs) exposed the difference between testing a file and testing an edit. Both compilers accepted a wrong argument beneath a line-specific ignore directive while still diagnosing the appended assignment. Moving the directive to the end of the file reversed the disagreement. Both compilers caught the broken argument but ignored the appended assignment.

Do not use this probe to certify all edited lines. A follow-up should handle local suppressions, establish that copied projects behave like the original and compare cheaper compiler-derived evidence before adding work to a build.

## Reproduction

Use Node 24 and Git. From this directory run `node analyze.mjs` to recompute policy outcomes from recorded observations. Set `TS_FIVE` and `TS_SEVEN` to absolute paths of trusted tsc executables at 5.9.3 and 7.1.2 respectively, with `TMPDIR` in private scratch storage. Run `node check.mjs` for calibration and five diagnostic attribution mutations, `node analyze.mjs --replay` for the registered panel and `node edge.mjs` for the two independent directive probes. Compare decisions and diagnostics separately from timing.
