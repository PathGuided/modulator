# Does a passing-to-failing transition identify the faulty file?

## Observation and hypothesis

[Single-file replay](../counterfactual-replay/README.md) identified all eight planted faults on a shared JavaScript scaffold. Half the reversals discarded required behavior. The implementation also stops when a mixed revision cannot load the tests. In a Python development patch a new exception is imported by two other changed files. Removing its definition while retaining those imports produces a revision that the builder may never have written.

[Revision bisection](https://git-scm.com/docs/git-bisect) suggests a cheaper question to answer. Which two consecutive workspace states straddle a change in a test result? Searching recorded versions avoids constructing hybrids. A transition might identify a change that merely exposes an earlier mistake. We measure that risk before showing file suggestions to builders.

## Transfer gate

- In `src/harness/session.mjs`, capture source bytes around successful edits, keyed to the named checks recorded in `src/detectors/helpers.mjs`. At the regression detector in `src/detectors/universal-build.mjs`, look for the same command, directory and unchanged test going from green to red after multiple single-file edits. A future adapter needs complete history, isolation, fixed dependencies and an allowlisted reproducible check. Decline on missing history, test changes or external writes.
- Recreate an intermediate revision in a disposable copy. Bisect between known green and red checks. Recheck the failing endpoint, leaving the builder's files intact. Compare with reversing each file independently and with just looking at the latest edit. Test whether also reversing the nominated file at the final revision filters misleading transitions.
- Use a development repository, real project tests and feature patch, with scripted file writes and additional injected faults. The project, original tests, failing revision, edit order and test runner stay fixed across arms. Only the grader sees the planted change. First validate a clean reference and three distinct broken implementations and calibrate on two separate tests.
- Predict fewer invocations and more correct localizations when hybrids cannot import. A delayed fault can indict an innocent caller. An out-of-order edit may leave a prefix unbuildable. Count abstentions as misses and wrong paths separately. No automatic fix, no change to existing Pi reminders and no claim about how often builders encounter these situations.

## Outcome

[Plan](trials/python-transitions/plan.json) · [Recorded marks and probe counts](trials/python-transitions/result.json)

**Retire direct file attribution.** In cases 05 and 06 a faulty setting enabled error collection by default. Existing code ignored the new field. Both tests failed when a correct consumer started reading it. Replacing that consumer with its old version hid the error. The transition and the successful reversal pointed to the same innocent file for the same reason.

| Policy | Correct | Wrong | Abstained | Extra tests invoked | Collection failures |
| --- | ---: | ---: | ---: | ---: | ---: |
| Revert each file, stop on import failure | 2 | 0 | 6 | 16 | 6 |
| Bisect recorded edits | 5 | 2 | 1 | 19 | 1 |
| Also require a successful reversal | 4 | 2 | 2 | 25 | 2 |
| Revert each file, skip import failures | 5 | 2 | 1 | 34 | 6 |
| Latest edit | 0 | 8 | 0 | 0 | 0 |

The two 5/8 results differ. Bisection recovered case 03, where removing the exception definition broke an import. Skipping invalid reversals recovered 08, where an actual intermediate state could not import the new definition. The additional reversal check lost 03. Probes include invalid runs and confirmations. They exclude the two observed endpoints and fixture validation. The counts do not measure elapsed time.

Eight existing tests in **one** development checkout cover seven distinct mutations. Two cases reuse the same default. The edit sequences are scripted. None put the planted fault last, so the latest-edit score follows from construction. The prior study used static JavaScript imports. Here every changed Python module is a candidate. Bisection records a green-to-red boundary for the same test. It cannot establish the earliest failure in a nonmonotonic history or that two failures have the same cause. No agent received a hint. Model performance, real trigger frequency and the cost of retaining snapshots remain unknown.

## Reproduce offline

Set `DEV_PY` to the local development checkout at `04e1b809` with its pinned `../reference/solution.patch`. The runner verifies the patch digest and exports only source and tests via Git. It needs Python 3.11.4 or newer in the 3.11 series and pytest 9.2.0 in the local uv cache. Run from the Modulator root with temporary storage outside any checkout.

```sh
node research/interventions/edit-prefix-replay/check.mjs
node research/interventions/edit-prefix-replay/analyze.mjs
```

The first command checks two calibration nodes and a third mutant. The second reruns all five policies on fresh copies and checks the recorded marks. Neither modifies the development checkout or contacts a provider. Use trusted local fixtures only.
