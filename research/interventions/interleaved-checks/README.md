# Does a passing sibling check hide the next regression?

**What could go wrong?** The [Pi build hook](../../../src/adapters/pi/pi-hooks.mjs) records edited files until the next recognized test run. If an agent edits a pricing module, checks labels first and then breaks a formerly passing price test, the successful label run already cleared the edit. A missing repair reminder is the predicted consequence. [Saved Pi builds](../verification-order/trials/batch-delivery/history.md) show that separate shell calls occur across turns. They give no frequency estimate for this particular failure.

**Why might the remedy work?** In [cache invalidation](../stale-read-mental-model-sync/README.md) different readers can have different knowledge of a change. Here, each check command is a separate reader. Only its own result settles the edits it has seen. That is an analogy. The experiment measures the hook's actual output.

**What changes?** Within the existing active Mistral and DeepSeek build policy in `src/adapters/pi/pi-hooks.mjs`, keep pending file paths per previously seen suite command. Use ordinary successful edit or write events, the command and its parsed result. A single check consumes its own pending edits. An unseen check retains the shipped fallback. The branching point is when a recognized test command returns. Keep the same test output, file edits, policy, delivery limits, assertion names and turn order. Compare with the unmodified hook and the simpler rule that only a failure clears edits.

**What matters?** A builder should see the named regression and edited path after other suites pass. Retaining edits too long could attribute a later failure to an already verified change. We will also check a missing edit, a repeated failure and an all-pass run. A reminder cannot prove which file caused the failure.

## Transfer check

Use a disposable multi-file project with real Node test commands and separate Pi tool turns. Before freezing the plan, check a clean project, three distinct faulty implementations and the reminder grader. Calibrate on two separate command sequences. Use unique assertion labels to keep cross-suite name collisions outside this comparison. No provider calls, production edits or changes to the underlying test commands.

## [Offline results](trials/suite-edits/result.json)

**Hold for both policies.** The shipped hook missed a regression when a sibling check ran first. Tracking edits per suite recovered the missing reminders but introduced one new false association. The [plan](trials/suite-edits/plan.json) allowed no losses.

| Active Pi policy | Shipped | Clear on failure only | Per suite | Gains / losses against shipped |
| --- | ---: | ---: | ---: | ---: |
| Mistral 5 Nano | 7/11 | 9/11 | 10/11 | 4 / 1 |
| DeepSeek V4.1 Flash | 7/11 | 9/11 | 10/11 | 4 / 1 |

Scores measure exact reminder behavior on the same eleven [scripts](scenarios.mjs). These model labels enable the same code path. No model saw a prompt, and the two rows provide no independent evidence of model behavior. New charges were $0, with zero invalid runs and zero cutoffs. Model latency and cost per successful repair are unmeasured.

### Which checks changed the result?

- After a passing price test and a price edit, the shipped hook named the regression when the price test ran next. Inserting just one passing label test suppressed that reminder. Both alternatives recovered it. They also recovered a regression after two sibling checks, another after a previously seen sibling, and a repeated failure after a second edit.
- Clearing only on failures retained an edit after its own test passed. A later external change broke that test. The hook listed the old edit as a failed attempt. Tracking pending edits per suite prevented this.
- Both alternatives still associated an edit to `label.mjs` with a failure of the independent price test. The label test passed before an external price change that emitted no edit event. The price regression was real. The file association was wrong. In real work a changed file could affect a different test, so filtering on filenames alone would risk losing valid evidence.

### Scope and reproduction

[The replay](replay.mjs) runs actual Node tests on three independent modules in a temporary directory. It sends each tool result through the Pi controller and grades the delivered reminders against expected turns, files, failures and regression labels. A plus sign marks a correct edit, a minus sign a defect, and an exclamation mark an external change. [The variants](controllers.mjs) modify only the pending edits logic of two in-memory imports of the hook. They leave the working tree and production entry point unchanged. Per-suite tracking keeps up to six paths for each of the last 16 single-suite commands, keyed by exact command text. Wrappers, compound commands, changed paths, dependency graphs and capacity limits remain untested.

Both shipped policies scored 1/2 on separate calibration sequences. The fixture checks accepted the clean project and rejected all three mutants. The reminder grader rejected missing, duplicate, late or early, and wrongly attributed messages. A future pilot should first look for these sequences in saved builds and test whether reporting the regression alone is useful when the file association is uncertain.

Run from the repository root with Node 24 at this study's revision. The in-memory variants depend on the hook at `46d8f519` and stop if their insertion points change.

```sh
node research/interventions/interleaved-checks/check.mjs
node research/interventions/interleaved-checks/analyze.mjs --check
```
