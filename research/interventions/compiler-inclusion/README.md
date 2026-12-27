# Can one compiler run tell whether a passing check reached both edits?

## Transfer gate

**Failure and simpler alternatives.** [Pi's coverage observation](../../../src/adapters/pi/observations.mjs) tests paths against configuration roots. A transitive import can pull an excluded module into the program. A leading directive or an ignored edited line can have the opposite effect. A [flag filter](../../../src/detectors/helpers.mjs) also rejects an explicit `--noCheck false`. A separate development study at revision 25de2945 challenged coverage by adding a contradiction to each changed file in a disposable copy. That costs another compiler run and a trailing line directive can affect the added statement. Compare with a local roots-only rule and the compiler's own `--showConfig` before incurring that cost.

**Mechanism.** Borrow the distinction between membership and exposure from cohort studies. A host-owned, direct `tsc --noEmit` check can request `--listFiles` in the same process. Match complete compiler output to the exact changed paths. Separately read local project settings and ordered invocation overrides and inspect source directives. Test whether accounting for the location of an edited line changes the inference. `--listFilesOnly` cannot replace a successful check.

**Transfer.** Use [Pi's actual event adapter](../../../src/adapters/pi/observations.mjs), stable Git input digests, two trusted compilers and fresh multi-file projects. Keep compiler, settings and edits paired within each project. A host would have to request and capture the list before clipping. A plain successful shell exit supplies no such list. No shell rewrites, changed runtime gates or model prompts are proposed.

**Reversal.** Path lists add output. Source scans can misinterpret an inactive directive, and a compiler may suppress the particular edited line even though it checks its file. A false positive here would excuse missing evidence. Independently mutate each edited expression to measure whether the compiler catches that particular error. Score full credit only when the prediction for both edits together agrees with this result. No application code is executed.

## Decision

**Advance only to further offline validation on both compilers.** Multiline comments broke the scanner in two additional probes after registration. The host would need reliable parsing or a way to leave ambiguous edits unverified. The [earlier challenge study](https://github.com/PathGuided/modulator/pull/671) asked about file coverage. This experiment asks about a specific changed expression. A valid check elsewhere in a module can miss that expression.

The [plan](trials/one-pass/plan.json) freezes 20 configurations of a new multi-file project family. Two edits each replace one line. We recorded Pi's classification after a real passing compiler command with identical start and end digests. The direct listing command also had to succeed and leave Pi's classification unchanged. For each edit separately, a disposable validation copy replaced a numeric property with a string. Only TS2322 at that exact path and line established detection. The plain and listing commands agreed on the status and detection of all 40 mutants per compiler. The challenge added a wrong argument to a new call in each file and looked for TS2345 on both appended lines.

| Evidence | 5.9.3 correct / 20 | 7.1.2 correct / 20 | False approvals per version |
| --- | ---: | ---: | ---: |
| Shipped Pi | 10 | 10 | 3 |
| Assume membership, apply flags and both source checks | 19 | 19 | 1 |
| Local roots, flags and both source checks | 14 | 14 | 0 |
| Compiler configuration roots, flags and both source checks | 14 | 14 | 0 |
| Listed paths alone | 13 | 13 | 7 |
| Listed paths and effective settings | 15 | 15 | 5 |
| Also inspect leading file pragmas | 17 | 17 | 3 |
| Also inspect edit-line suppression | 20 | 20 | 0 |
| Separate appended challenge | 15 | 15 | 3 |

For each compiler [the one-pass rule](predict.mjs) gained ten classifications and lost none against Pi. Checking membership contributed only one decision over assuming complete membership. That decision prevented approving the unreachable edit. Direct or transitive imports, including a path alias, accounted for all six misses using compiler configuration roots. Local settings agreed with the compiler on `noCheck` throughout. Both declaration overrides and file directives can reverse the effect of a previous value. Three local suppressions let the appended challenge approve an unchecked edit. Two trailing comments hid only the challenge itself.

## Cost and exposure

[Timings](trials/one-pass/result.json) sum process wall time in milliseconds across the 20 settings. We alternated the plain and listed runs' order. The other commands ran afterward. These are single observations including startup and excluding copying, source scans and Git. All 180 classifications per compiler were valid with zero cutoffs. No model turns, provider latency or charges occurred. Cost per correct classification was $0.

| Compiler | Plain | With file list | Extra configuration run | Plain plus challenge | File list bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| 5.9.3 | 3,158 | 3,510 | 2,052 | 6,554 | 388–591 |
| 7.1.2 | 1,712 | 1,630 | 1,558 | 3,352 | 463–666 |

The single listed run took about half as long as plain plus challenge here. Small differences between plain and listed runs may reflect scheduling. Collecting the list requires choosing the compiler invocation before it runs. A retrofit that reruns the compiler after an ordinary check would lose this advantage.

## Outside the scored projects

[Separate adverse probes](adverse.mjs) on both versions produced two false approvals by the one-pass rule. A multiline license before a real `// @ts-nocheck` stopped the file scan early. A multiline block ending with `@ts-ignore */` hid the edited line. The appended challenge missed the latter too. Mentioning the directive in the middle of ordinary prose did not suppress the edit. Keep the [registered scores](trials/one-pass/result.json) separate from these controls.

The same script listed 1,600 small generated modules and ran the identical command through [the harness shell](../../../src/harness/bash.mjs). Only 520 file names survived in the captured text on each local run. The middle path disappeared. Exact counts depend on absolute path length. A production implementation would need to collect paths before truncation and to handle compiler errors separately. Nothing here supports granting credit from clipped output, arbitrary shell commands, complex configuration inheritance, generated sources or edits spanning multiple lines.

## Reproduce

Set `TS_FIVE` and `TS_SEVEN` to absolute trusted local compiler executables for 5.9.3 and 7.1.2. Use Node 24 and Git. The two calibration projects are outside the scored family. Pi classified one correctly and the complete rule classified both for each compiler. The check rejects wrong-path, wrong-line, wrong-code and successful-status diagnostic mutations. Only the transport probe uses the harness shell's 120-second command guard.

```sh
cd research/interventions/compiler-inclusion
node check.mjs
node analyze.mjs            # verify saved marks and decisions
node analyze.mjs --replay   # rerun the compiler measurements
node adverse.mjs
```
