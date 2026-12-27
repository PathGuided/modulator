# Are queued edit excerpts still current when the builder gets them?

## Evidence and transfer gate

The [shingle recovery trial](../fuzzy-anchor-edit-recovery/README.md) gave the builder three initial failures. The active harness executes tool calls in order in `src/harness/session.mjs`. The Pi observer captures the current text when a call fails. The universal edit-mismatch rule has a two-turn cooldown. `src/adapters/pi/pi-hooks.mjs` delivers the selected text through user steering only after the entire batch. A local native Pi replay confirmed that another failed file gets no excerpt and a later successful edit can make the queued text stale. The detached excerpt does not identify its file.

- Borrow optimistic concurrency control. At the end of a batch validate the content hash of the captured excerpt before presenting it. Compare dropping changed snapshots with recapturing a new excerpt using the original attempted edit. Include path labels and compare splitting the first selected message across distinct failed files with leaving selection alone.
- Integration would be in the Pi hooks at `onToolResult` and `onTurnEnd`, reusing `captureEditTarget` in `src/adapters/pi/observations.mjs`. Use a selected native edit mismatch, observed call arguments and errors, checked paths, file excerpts and current checkout state. No language, expected answer, task label or model signal. Preserve the original failures. Never reapply an edit.
- Evaluate the actual next request in a multi-call build with native Pi edits on temporary application files. Keep the same one selected reminder and its byte allowance. A second failed file can use space inside that message only. Compare a single file, multiple files, later writes, successful fixes, unrelated mutations and repeated targets. Short excerpts may lose essential lines. A refresh may display text about a resolved failure. Report either harm.
- Grade necessary live lines against independently constructed final files. A resolved target must not receive a repair cue. Stale lines and cues for the wrong path fail. Validate the grader on clean and mutated deliveries before freezing the plan. This is a delivery study. It cannot establish failure incidence, adoption or patch success.

## [Scripted delivery](trials/delivery/result.json)

| One message per batch | Complete, current batches | Live target lines | Stale batches | Already fixed cues | Total bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Shipped | 3/16 | 12/23 | 6 | 3 | 28,170 |
| Split at failure | 9/16 | 21/23 | 7 | 3 | 27,054 |
| Drop changed snapshots | 11/16 | 18/23 | 0 | 0 | 18,046 |
| Refresh changed snapshots | 16/16 | 23/23 | 0 | 0 | 23,520 |

**The registered rule advanced refresh. A later challenge puts it on hold.** The same 16 scripted histories supply all four columns of marks. We copied callers from revision `e619bcbe` into temporary Git trees, supplied seven-line edits with an obsolete symbol and ran the installed Pi tools. A later successful call can fix one target, update the neighboring text or change another line. We checked every result and the complete resulting source before grading. The baseline is the actual next message. The other three are shadow renderings at the same point using the original failed calls, bounded captures, the shipped note formatter and no more bytes than that baseline. No delivery ledger or production behavior changed.

A batch passes when every unresolved target is visible with its current line number, all displayed lines are current and the message skips resolved files. The baseline gets credit for the first path even though it lacks the label. Stale and resolved counts overlap. Each path has only one intended location. Grouping by path can discard a different failed edit in the same file. An excerpt's midpoint can also miss the requested lines.

**Post-study challenge.** After an exact successful repair, change just the line above it (`aA+` in the offline check). The original seven-line replacement disappears as a substring even though the new call is still installed. Refresh then displays a resolved target. Invalidation correctly stays quiet. Exact text can also occur elsewhere. Keep this challenge separate from the 16 registered cases. A fresh excerpt does not establish that an edit still needs doing.

## Test the conservative option on actual edit requests

Test whether the simpler hash check and splitting policy enables the builder to repair all outstanding files in its first response. In the same Pi hooks revalidate selected excerpts at delivery and omit any changed file. Compare with stock under the original allowance. A held-out second excerpt may save a discovery round. Shorter first excerpts can lose essential context. Use historical package metadata changes, real Pi failures and the actual read and edit declarations. Accept a perfect whole-tree patch and reject an omission, stale overwrite and unrelated change. No submitted code runs. A request to inspect the file remains a legitimate strategy that misses this immediate endpoint.

### [Next-batch calibration](trials/calibration/result.json)

**Hold both models.** On the partial failure each model repaired the remaining file in both arms. On the double failure both models asked to inspect files without making an edit in either arm, even when both current versions were displayed. No route cleared calibration. The two histories are shared across arms and models. These eight responses do not estimate final success after inspection.

| Model | Arm | Exact patches | Total USD and USD per pass | Total provider ms |
| --- | --- | --- | ---: | ---: |
| DeepSeek | Shipped | PF | 0.0002328309 | 2,324 |
| DeepSeek | Split with invalidation | PF | 0.0002537478 | 3,142 |
| Mistral | Shipped | PF | 0.0001175700 | 1,368 |
| Mistral | Split with invalidation | PF | 0.0001282140 | 1,622 |

Each cell used two billed responses, one per task. No invalid calls or cutoffs. Total $0.0007323627. The staged prefix used old headers from the parents of commits `363e380c`, `193a55a3` and `4a721ccb` against the same pinned tree. One current Angular header made the successful sibling. The provider received the scripted request and tool calls, first text block from each Pi result and the shipped or shadow reminder. The full harness status and unrelated instructions were omitted. The two files were copied afresh per response. Only validated edit calls on those paths could change them. Read calls were validated without executing them because the endpoint ends at the first response. Models could not run commands. No file changed after its failed call, so only the splitting and formatting are exercised in calibration.

## Offline reproduction

Use Node 24 with Pi 1.10 and repository history including the listed commits. From the root run the following.

```sh
study=research/interventions/edit-batch-freshness
node "$study/check.mjs"
node "$study/analyze.mjs" --verify
node "$study/patch-check.mjs"
node "$study/patch-analyze.mjs"
```

The first two replay the native edits, the post-study challenge and the delivery scores. The latter two check the patch oracle and saved action categories. The result arrays follow task order, with input and output token totals for each paid row. A new paid run requires an OpenRouter key in the environment and `node "$study/patch-run.mjs" calibration "$privateLog"` with a fresh log outside the repository. Pass those two arguments to the patch analyzer for rescoring.
