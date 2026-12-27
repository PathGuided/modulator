# Can a change made during review count as a repair?

## Transfer gate

1. **Risk.** The [passing verdict regression](../../../test/pi-adapter.test.mjs) changes the builder checkout while an isolated review is running. [The runner](../../../src/adapters/pi/isolated-review.mjs) guards a pass against that change. For a blocking verdict [Pi](../../../src/adapters/pi/pi-hooks.mjs) instead records the original revision. With one open finding, [any new diff](https://github.com/PathGuided/modulator/pull/176) can implicitly answer it. An unrelated edit made before the builder even heard the finding could satisfy that condition. This question precedes explicit rejection or verification of its citation.
2. **Transfer.** Use a delivery checkpoint, following the principle of recording a baseline at the start of an intervention. At `attemptFinish` when recording a single blocking verdict, capture the current [review scope](../../../src/adapters/pi/session-commits.mjs). Set only the last-seen revision for inferring an implicit repair. Preserve the original reviewed revision, explicit answers and ordinary refusal limit. Compare stock, requiring a change to the cited file, always moving the checkpoint and moving it only if the cited file remains unchanged. Fall back to existing behavior on missing observations.
3. **Observations.** Use the isolated review snapshot, finding file, current tree and review delivery boundary only. Script operator edits to the builder checkout while the reviewer still holds its isolated snapshot and genuine later repairs. Exercise active Pi with both clean committed and dirty uncommitted changes in multi-file repositories. Use real native tools and Git. Keep review budget and builder actions fixed. No model or project command controls the detector.
4. **Reversals.** An operator might actually fix the service before delivery. A caller can fix the problem without touching the cited file. A later unrelated edit can still count. Test all three. Compare whether the next finish accepts against independent service probes. Check two disjoint calibration histories, a clean service and at least three incorrect services before freezing the schedule. Do not infer spontaneous rates or recommend stricter blocking with any regression.

## What the driver exercised

Each [history](cases.mjs) starts in a fresh Git repository with a label formatter, shipment code normalizer, independent queue worker and smoke test. A native Pi edit trims a shipment code but also lowercases it. The smoke test checks a lowercase label. A scripted reviewer checks its isolated copy and reports one blocking finding about case preservation. Some builds commit their work before requesting a review. The rest leave the work uncommitted.

For a concurrent operator change, the [driver](replay.mjs) writes only in the builder checkout after the review workspace already exists. It confirms that the isolated normalizer is unchanged. The builder then receives the finding, optionally makes one native edit and runs the smoke test, and attempts completion again. The operator edits and commit boundaries are scripted. They are separate from builder turns. The driver verifies that the controller either refuses with the original finding or accepts and reports it fixed. An independent probe exercises the public label function with mixed case, padding and an internal space. A pass in this study means the finish outcome agrees with those probes.

[The experiment](policy.mjs) instruments a private Pi module import in memory. Stock uses the ordinary controller. The path comparison uses a bounded checkout read captured on the isolated copy before disposal. A delivery checkpoint takes a fresh Git observation and computes the current revision against the same build start. Only the baseline for inferring a change moves. The reviewed revision and handling of explicitly listed fixes remain intact. The conditional method takes that checkpoint only if the isolated and current versions of the cited file still agree. This implementation assumes a single finding and a complete Git observation. Another checkout change during capture remains possible.

## Results

**Hold all three automatic restrictions.** On `readme` the submitted change was already committed. During its isolated review the operator edited only the README. The builder received a blocking finding, then immediately attempted completion without changing a file or claiming a fix. Stock Pi accepted and returned `reportedFixes: [1]`. The label still lowercased mixed-case shipment codes.

| Method | Correct decisions | Accepted broken | Refused working | Gains / losses vs stock |
| --- | ---: | ---: | ---: | ---: |
| Stock | 8/14 | 6 | 0 | — |
| Cited file must change for implicit credit | 10/14 | 1 | 3 | 5 / 3 |
| Delivery checkpoint | 11/14 | 1 | 2 | 5 / 2 |
| Checkpoint if cited file unchanged | 11/14 | 2 | 1 | 4 / 1 |

The [conditional checkpoint](trials/settle/plan.json) blocked spurious reports on `readme`, `added`, `unrelated` and `recorded`. Those histories changed documentation, added notes, modified the independent queue or committed documentation with the initial work during review. Both clean and dirty submissions were affected. Committing the reviewed bytes alone (`unchangedCommit`) correctly earned no repair credit under every method.

The [observations](trials/settle/observations.json) show why the conditional check cannot safely decide whether the issue is fixed.

- In `upstream` the operator bypassed the faulty normalizer in the caller while the review was running. The service worked. Every alternative refused the next finish. In `declared`, submitting `fixed_findings: [1]` along with that finish preserved the working repair.
- The conditional checkpoint accepted an unrelated comment in the cited file during review (`adjacent`). The unconditional checkpoint refused that change but also refused a genuine simultaneous repair to that file (`together`).
- Both checkpoints missed an unrelated documentation change after review (`lateNoise`). The file restriction caught it but refused two valid post-review caller repairs (`later` and `peer`).

The [scored panel](trials/settle/result.json) covers fourteen controlled histories of one service template on `ab94b84e`. Each arm exercised 64 scripted builder turns, including the two finish attempts in each history. All arms cost $0. Saved elapsed times cover full replays including Git setup, isolation, smoke tests, probes and cleanup. No provider ran. The frequency of these histories in ordinary builds and the outcome after another repair turn remain unknown.

## Reproduce

With Git, Node 24, Pi 1.10.0 and project dependencies, set `TMPDIR` to scratch outside the checkout. From the repository root check the two disjoint calibration histories and the service grader, then rescore the frozen panel.

```sh
d=research/interventions/review-arrival
node "$d/check.mjs"
node "$d/analyze.mjs"
```

Calibration scored 1/2 on stock and 2/2 on each alternative. The grader accepted the reference and rejected four mutants. For a fresh replay on the current checkout, `node "$d/collect.mjs"` prints the scratch directory. Compare its observations with the published ones, omitting the date and elapsed times.
