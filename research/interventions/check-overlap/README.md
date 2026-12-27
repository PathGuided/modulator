# Is a green check fresh when Pi returns an edit first?

## Transfer gate

1. **Observation.** [Ember batched edits and checks](../readback-reminders/README.md) under the repeated reminder. Its 12.6% multi-call turn rate does not tell us how many were dependent or raced. [The earlier scheduling study](../verification-order/README.md) examined sequential headless delivery. Here native Pi executes tool calls in parallel. [Its finish state](../../../src/adapters/pi/pi-hooks.mjs) can credit a green Bash result against every earlier edit result, even if the process loaded an older module.
2. **Mechanism.** Borrow event-time processing from stream systems. In Pi, a `tool_execution_update` can show TAP successes while an edit is still pending. Record one bit for that Bash call when a complete passing test line has appeared and the file is still on the pre-edit bytes. If the overlapping edit succeeds before the green result, compare flagging that check for a rerun with flagging any overlap, flagging any nonempty earlier output and trusting stock completion order. Use only Pi tool lifecycle events, the file snapshot and actual output. No content or test names are injected. No command runs automatically.
3. **Exposure.** Exercise the real Pi SDK and active extension with scripted tool choices on fresh multi-file services. During controlled histories delay the native edit until a real test has reached a specified phase. Include an already captured module with buffered output, an unrelated test reporting early and ungated parallel sessions. Hold the actual calls and their results fixed across detectors. The private synchronization signal and observed service value are for ordering and grading only.
4. **Harm.** A successful test can load the edited module after another test prints a pass. An import can also happen before any useful output. Grade whether the test observed the same behavior as the final service. Record final check failures separately. Require an independent service probe with a clean reference and at least three rejected mutants, two disjoint calibration histories and a frozen panel. A missed stale pass or a needless rerun would weigh against a blocking policy.

## Results

**Hold.** All six unforced batches tested the final service. No rerun was needed. Under controlled ordering, 10 of 18 batches passed on older code. In six of those ten a fresh run of the very same test failed. The other four still passed after the edit. Stock Pi let each batch finish without a post-edit refusal.

| Rerun decision | Correct out of 24 | Missed stale checks | Missed final failures | Unnecessary flags |
| --- | ---: | ---: | ---: | ---: |
| Stock | 14 | 10 | 6 | 0 |
| Any overlap | 10 | 0 | 0 | 14 |
| Any early output | 16 | 0 | 0 | 8 |
| Early TAP success | 16 | 4 | 2 | 4 |

A flag is graded against whether the assertion saw the final service limit. It is possible for an earlier revision and the final one to pass the same test. The [registered TAP policy](trials/mixed/plan.json) gained six decisions and lost four against stock. It tied the simpler partial-output check while missing two final failures. Reversing the model's tool order changed no decisions.

### A passing line does not identify the code under test

A test can load the module and then wait before making the assertion. Conversely an unrelated test can print a success before the target module is loaded. Grouping the [observations](trials/mixed/observations.json) after scoring makes the ambiguity visible. All batches overlapped and none triggered the stock refusal.

| Output observed while the file held old bytes | Stale | Fresh | Final failures |
| --- | ---: | ---: | ---: |
| No nonempty output | 0 | 6 | 0 |
| Output but no TAP success | 4 | 4 | 2 |
| TAP success | 6 | 4 | 4 |

Even choosing the larger class in each row after seeing the labels gets only 16 of 24 right. That bound applies only to these four binary observations on this sample. It says nothing about richer traces or how often builders encounter the race.

## How the screen worked

[The driver](pi.mjs) used the active extension at `a83e8de9` and the Pi 1.10.0 SDK with review disabled. A scripted provider requested a native edit and `node --test --test-reporter=tap test/order.test.mjs` in one parallel turn, then answered that it was done. The driver checked both results, observed Bash updates against the pre-edit bytes and examined the next model input for a scope refusal. All 24 sessions completed in two assistant turns. Alternative decisions were computed on those streams. They did not alter the runtime or deliver extra prompts.

[The fixtures](fixture.mjs) vary a quantity limit in a separate module imported through an order service. A private receipt records the actual limit the passing assertion observed. A fresh process queries that service after the batch and a fresh test run confirms whether the final code passes. The [policies](policy.mjs) receive only four indicator values. They never see this receipt, the test names or the grading results.

In nine controlled histories a wrapper held the native edit until the test process signaled its phase. The wrapper allowed two Bash output intervals before releasing the edit. The test waited for the file change either after a successful assertion, after importing the service, after another test passed, or before importing the service. A synchronization failure aborts collection. The three free histories used the standard edit tool without any wait. Two tool orders yield 24 sessions on one project template. All six stale cases that failed at the end were intentionally exposed by controlling the order. This is a demonstration of a possible failure and its measurement limits. The study supplies no natural rate.

The [result](trials/mixed/result.json) records $0 total spend, no cutoffs or invalid sessions, and 40.475 seconds of shared local replay time including setup, synchronization and independent grading. There were no network model calls.

## Reproduction

Use Node 24, Git, Pi 1.10.0 and project dependencies. From the repository root set `TMPDIR` to scratch outside the checkout. Run the two calibration histories and four rejected mutants, then rescore the published panel.

```sh
d=research/interventions/check-overlap
node "$d/check.mjs"
node "$d/analyze.mjs"
```

Stock scored 1/2 in calibration and TAP scored 2/2. For a fresh panel, `node "$d/collect.mjs"` prints a scratch directory and writes a checkpoint and completed observations there. Actual event order and partial output delivery can vary.
