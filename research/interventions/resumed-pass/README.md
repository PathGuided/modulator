# Can a saved green test conceal a fresh failure?

- **Failure to probe.** [failedChecksAtFinish](../../../src/detectors/universal-build.mjs) skips a failing check if a past pass has the current Git revision. Its sibling expectation can also clear a refusal for this reason. A test can read an ignored configuration. [Drift attribution](../drift-attribution/README.md) found an ignored input could make an edit hint misleading. Test the actual finish here, with a complete saved turn, the same exact test command on both sides of a pause and no sibling test. Check untracked and ignored inputs separately.
- **Transfer.** [Cache validation](https://www.rfc-editor.org/rfc/rfc9111.html#section-4.3) requires a representation to be fresh enough for reuse. An explicit change to a previously read file could contradict the assumption that identical Git snapshots represent identical test inputs.
- **Trigger.** On a resumed active session, inspect a failure after an earlier pass. Compare stock with denying the revision exception on all such regressions and with requiring observed file drift before denying it. Use only existing session events. Do not read paths from a log, restore test results in new positions or execute commands from model output.
- **Risk.** A genuine transient failure with no input change should retain the current exception. Unrelated file changes can coincide with flakiness. And some inputs are never read by a builder. A probe should find whether a wrong finish actually occurs before expanding. Independent command reruns on disposable synthetic projects define the outcome.

## Probe and decision

[The pilot](pilot.mjs) read a fee of 200 cents, ran a real Node test, saved after both complete turns, changed only that fee to 300, read again and ran the same test. With an ignored file the harness reported finished after a scripted passing review despite the new failed check. A separate process reproduced the failure. With an untracked file the same session stopped at green-checkpoint before review. This can also happen without a pause. The question here is whether the exception should trust a pass from an earlier run.

Try an in-memory change to both finish comparisons. For one direct Node test, withhold the exception after a resumed failure if two successful native reads of the same relative file differ. Require the reads before their respective checks. Compare with always withholding that exception on this pass/fail sequence. Include missing reads, unrelated changed files, successful rechecks and actual transient failures with a clean independent rerun. An unrelated change can mimic a test dependency. Blocked correct builds are a veto on advancing. Two new calibration projects must show 1/2 stock and the grader must reject incorrect decisions before registration.

## Result • hold

A saved pass can still excuse a fresh failure of the same command in a resumed build. **An unchanged Git revision is insufficient to tell whether the test inputs stayed the same.** The [registered comparison](trials/exception/plan.json) covers 15 controlled histories. Every policy received the same saved prefix and file bytes for each history. The [scores](trials/exception/result.json) cover 45 continuations.

| Policy | Correct decisions | Wrong finishes / 9 broken | Wrong blocks / 6 working | Reviewer calls |
| --- | ---: | ---: | ---: | ---: |
| Stock | 8/15 | 7 | 0 | 13 |
| Always withhold the same-revision exception after a resumed failure | 11/15 | 0 | 4 | 2 |
| Withhold it only on differing reads | 7/15 | 5 | 3 | 8 |

- The two ignored inputs with ordinary paired reads exposed a wrong finish on both changed and missing capacity. The read check caught both. Stock already blocked the tracked and untracked controls.
- In five broken histories there was no qualifying pair of reads. One was missing, after the check, or limited. The new failure again reached a passing reviewer and the harness finished.
- The read check allowed a true transient failure with identical reads. It blocked two transient failures with a coincidentally changed read, one involving unrelated notes and the other a formatting-only change. It also blocked a working configuration restored after the failure without another in-session test. Every arm allowed a repair followed by a passing retest.
- Always withholding the exception avoided every wrong finish, at the cost of four wrong blocks. The fewer reviewer calls include those withheld on correct builds. A builder might recover after a refusal. These scripts deliberately repeat the finish attempt without taking corrective action.

Keep the existing gate. A changed read alone cannot establish dependency or current failure. A safer experiment could present the contradiction and let the builder decide whether to rerun the exact check before review. No automatic execution of a historical command.

## What the measurements mean

The [workspace](workspace.mjs) runs trusted, fixed test code on a small synthetic project. A completed read and check normally precede a scripted pause. A tracked comment stays unchanged throughout, so there is always work for review. The resumed failure is the first and only failure of the command in each affected history. There is no different test name, sibling command, partial turn or saved verdict. The passing reviewer isolates the finish decision. The pilot leaves the detector entirely unmodified.

[The comparison](exception.mjs) uses a Node module hook in memory at both same-revision exceptions. The stock path preserves the comparison result. The experimental paths consult only the current request and the already validated saved messages. The experiment compares the first text block of successful, unrestricted native JSON reads up to 4 KiB, using simple root names. It recognizes the exact direct Node command and its tool error status. A real implementation would need per-session state and support for multiple checks. This single-command observer can miss aliased or omitted reads, and output transforms could obscure a change. It does not open paths from the conversation.

At the end, the fixture's capacity value and a fresh process running the same test must agree. An intentionally transient fixture outage leaves the capacity intact and clears itself before that independent run. We grade correctness on the final state. A product requirement to demand fresh proof after every failure would value the extra refusals differently. The screen does not estimate prevalence, autonomous repair, reviewer accuracy or provider cost.

The first comparison attempt imported the registry before the detector hook, so all arms used stock. That setup failure is excluded. The runner now installs the hook first and asserts it loaded the target module. The plan hash and cases stayed fixed. The comparison and subsequent replay used that correction.

## Reproduction

From this directory use repository dependencies, local Git, Pi 1.10.0, Node 24.9.0 and a disposable temporary directory outside the checkout. Each script creates fresh projects and a disposable home. The scripts make no provider calls.

```sh
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node pilot.mjs
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node check.mjs
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node analyze.mjs --replay
```

[Calibration](check.mjs) uses two separate projects and rejects five incorrect decisions. [Analysis](analyze.mjs) without `--replay` checks the frozen schedule and saved result offline. Each digit in the result follows plan order. `valid` is final correctness, `same` is equality of the first and second test revisions and `drift` indicates a qualifying difference in reads at finish. The per-policy fields count reviews, blocks naming green-checkpoint and reported finishes.
