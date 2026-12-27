# When can a Ruff inspection rewrite the project?

**Observed failure.** In the [earlier model calibration](../ruff-write-mode/README.md), some builders wrote files during requested inspections even with explicit flag guidance. On Ruff 0.14.10 a single `--no-fix` can still permit an edit when the effective configuration enables [fix-only](https://docs.astral.sh/ruff/settings/#fix-only). The [current file detector](../../../src/adapters/build-tool-signals.mjs) recognizes explicit values when reading source. It deliberately abstains on inheritance and does not see the eventual invocation.

**Transfer and host boundary.** In [process control](https://www.hse.gov.uk/comah/sragtech/techmeascontsyst.htm), an interlock can check conditions at the point of actuation. Here the proposal is to detect a conflict between a read-only flag and the actual command mode before [running the shell call](../../../src/harness/session.mjs). For a supported direct Ruff lint command containing an explicit no-fix request, compare file ownership evidence, a rule that treats an omitted second flag as unsafe, and Ruff's own reported settings for the same invocation. Model permission to change source cannot be inferred from a configuration file. Measure the conflict only. No automatic command rewrites or production invocations.

**Observable trigger and controls.** The invocation directory, literal arguments, configuration, file read and tool output are visible before project mutation. Use only a trusted versioned executable, fixed arguments and synthetic projects. Keep the executable, checkout, working directory and exact proposed command constant for each comparison. Check real mutations in a disposable copy and record exit status and diagnostics. No generated code runs.

**Prediction and reversal.** Resolving effective settings could catch inherited writes without blocking unrelated inspections or requested fixes. Settings for the target file could disagree with the command's actual write mode. An extra process could be unnecessary if working-directory evidence suffices. A hidden setting that permits writing is distinct from a demonstrated edit. Use a known fixable import plus a non-fixable defect for the comparison and keep a clean-file reversal separate.

## Discovery

Ruff 0.14.10, 0.15.13 and 0.17.8 each reproduced both directions of the disagreement on two nested projects. With fix-only enabled at the root and disabled under lib, checking the file under lib from the root with `--no-fix` removed the import and returned success. The target's own `--show-settings` said both fix options were false. With the two configurations exchanged, the check left the source alone, reported both defects and returned 1 while the target settings implied a write. These are exploratory cases only.

The follow-up uses a second regular source in the process working directory as a control. Ask the same trusted executable about that file with the same options and `--show-settings`. Test whether that predicts actual writes better than asking about the intended target. Compare the current detector at each location, without treating its broad warning as a claim that a specific command will write. No model needs to read the settings dump. If the control requires a trustworthy executable or a nearby file that is unavailable, abstain.

## Results

**Advance the working-directory query to feasibility testing only.** Each of Ruff 0.14.10, 0.15.13 and 0.17.8 gave the same marks on the same 18 [commands](cases.mjs). Treat these as 18 scenarios. The [plan](trials/modes/plan.json) fixes the cases by digest. The [results](trials/modes/result.json) contain measurements and policy marks in plan order.

| Rule | Correct per version | Missed edits | False alarms |
|---|---:|---:|---:|
| Target read signal | 5/18 | 6 | 7 |
| Working-directory read signal | 9/18 | 5 | 4 |
| Flag every missing second switch | 11/18 | 0 | 7 |
| Target settings | 14/18 | 1 | 3 |
| Working-directory settings | 18/18 | 0 | 0 |

Nine of the seventeen inspection commands removed an import, hid the remaining undefined name and exited zero. Eight left both findings visible. The eighteenth command was an authorized repair. It removed the import and reported the remaining defect. The static comparisons reuse the real detector on each read with the stack rule enabled. They measure the value of those signals as predictors. The shipped guidance asks for a permission check and does not promise to classify a command.

For the dynamic comparison, run the same executable with `--show-settings` and the original options against an existing regular source directly in the command's working directory. Extract only the two general booleans `fix` and `fix_only`. In the nested child-off case the target settings missed a real write. In child-on, shadow and foreign they raised false alarms. No planning or model calls were required. Both probes preserved all files. The study uses one known source in the working directory and one explicit target. Do not extrapolate to directories without a usable control, commands spanning several projects, wrappers, or untrusted binaries.

## A simpler option for a dedicated inspection

In an [exploratory comparison](alternative.mjs), giving the inspection both `--no-fix` and `--no-fix-only` preserved the files and reported both diagnostics on all 17 inspection cases for every tested version. If a tool owns the invocation, prefer that interface. It requires no settings subprocess. The experiment does not justify silently changing a requested command or restricting approved repairs. A separate clean-file probe confirmed that a write-enabled mode may have nothing to fix.

## Reproduce

Run `node analyze.mjs` in this directory to verify the recorded decisions without Ruff. To run fresh checks, set `RUFF_014`, `RUFF_015` and `RUFF_017` to absolute paths to trusted executables of versions 0.14.10, 0.15.13 and 0.17.8 respectively. Set `TMPDIR` to private scratch storage. Run `node check.mjs`, `node analyze.mjs --replay`, then `node alternative.mjs`. The two separate calibration projects use a shared pyproject with either fix or fix-only enabled. The target signal scores one of two on each version. The grader accepts both references and rejects five mutated inspection outcomes. Each command uses one thread and disables the lint cache. No generated Python code executes.
