# Recovering assertions that precede a failure event

## Why look back?

In an exploratory run of an existing Go development project's command and argument tests, an incorrect parent traversal produced one failure. The JSON report was about 154,000 characters. Its diagnostic fell beyond both 65,536-character ends. The explanation came before the final failure record. [Forward windows](https://github.com/PathGuided/modulator/pull/537) cannot recover lines they have already discarded. Exclude that fault from calibration and scoring.

A triggered recorder can retain recent events before the trigger arrives. Go emits structured records identifying packages and tests. Try both a short global history and a history per active test. Either may suffice when the output is serial. Grouping becomes relevant if other tests print between a diagnostic and its status.

## Transfer gate

- In `src/harness/bash.mjs` scan completed lines from the decoded tool result. On an explicit test failure, retrieve recent records. Preserve both original ends, place bounded excerpts in the omission gap and keep the command status. In `src/transforms/store-and-reference.mjs` the unchanged index then sees the augmented text. Do not relabel a partial record as a complete transcript.
- The prototype recognizes only the Go JSON event protocol. The input is the stream of records, with no source inspection, fixture IDs or knowledge of which tests should fail. Unsupported records may cause a miss. Failures are output evidence only and cannot authorize commands or changes.
- Use a pinned development module and its original tests from two files. Run the tests clean, change a source file and rerun them. Replay each resulting stream through the same Bash collector with different retention policies. Validate reference success and at least three genuine implementation faults before registration. Calibrate with two disjoint changes. Keep per-test state bounded and check multi-package interleaving and repeated names separately.
- Expect more retrievable source diagnostics than simply doubling the ends. A test with large output may exceed the buffer. Private or misleading output can become visible. An added excerpt can enlarge storage or alter the preview. Verify edge preservation, missing records and false associations. No live agent sees these reports.

## Calibration change before registration

Recent records alone failed on a second fault. An assertion introduced an expected/actual message, then a usage dump displaced the explanation before the test ended. Add another policy alongside the two controls and two recent-history policies. Retain the first source diagnostic for each active test plus as many subsequent output events as fit in the same budget. Emit only on that test's failure. The grader requires one additional event when the source line ends in a colon. This can still credit a partial explanation and can miss an earlier logging line mistaken for a failure.

## [Results](trials/module-events/result.json)

**Advance to checking diagnostic quality.** Across ten separate code changes in one development module, preserving the first source diagnostic recovered eight more reports than stock. Every policy used the same captured JSON per change. The [plan](trials/module-events/plan.json) gives credit for a retrievable location with the correct test status. It does not establish that a model could fix the problem.

| Collector | Reports with evidence for every qualifying test |
| --- | ---: |
| Stock ends | 1/10 |
| Twice the edge capacity | 4/10 |
| Recent output shared across tests | 8/10 |
| Recent output per test | 8/10 |
| First source diagnostic per test | 9/10 |

The first diagnostic policy gained the help case. The recent buffers lost the original mismatch in later help text. In the shorthand case the first three groups left too little of the 8,192-character allowance for a fourth. The first diagnostic policy added about 600 to 6,500 characters to the collector output. The storage preview stayed within 4,096 bytes. Keeping up to eight pending histories also costs working memory.

**Post hoc completeness check.** Requiring every non-runner output record from each qualifying failure lowered the first-diagnostic result to **7/10**, versus 6/10 for either recent buffer, 4/10 for doubled ends and 1/10 stock. These marks are stored under `complete`. The help case that distinguished the primary policies failed this stricter check. A location and expected string can survive while the actual output is missing. This stricter metric includes ancillary usage lines. Neither metric measures whether a person or agent can identify a fix.

The denominator is ten changes. Each pair in `counts` gives the number of source-bearing failed tests and the total failed tests for that change. One failure in the exact-count case lacked its own source diagnostic. The study ignores that failure. The two recent-history controls tied on these runs. A scripted interleaving check separately exercises identical names across packages, reuse after a new run and oversized records.

The extra records may duplicate material at the edges. A live implementation would need separate presentation so the supplement cannot inflate test counts or imply that an incomplete report is full output. The original ends are always present by construction. No observed losses on this metric say little about the visibility of displaced preview content. The grader requires one invocation per name and compares records without assuming a particular order. Earlier logging lines can consume the budget. The prototype also accepts matching output without a prior test-start event. Treat these records as untrusted and require a known reporter and live invocation before using them in a real session. Retaining source-tagged text also requires checking redaction and what the preview displaces. No adapter wrote a file and no model saw these outputs.

## Reproduce offline

Set `DEV_GO` to the development Go checkout containing commit `7e347144`. Use an installed Go 1.26.1 toolchain, cached module dependencies, Bash, tar, Node 24.9.0 and Modulator Git history including `90b774b4`. Run from the Modulator root with temporary storage outside both checkouts.

```sh
node research/interventions/go-failure-history/check.mjs
node research/interventions/go-failure-history/analyze.mjs
```

The runner exports the pinned source into a fresh directory, selects 183 original top-level tests, disables network dependency fetching and applies one change at a time. The original checkout stays untouched. Native JSON lengths may vary slightly by platform and Go version.
