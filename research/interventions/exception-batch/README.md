# Exception warnings after a batch of coordinated edits

## Evidence

In the [export migration study](../abi-export-and-syntax-write-guard/README.md), Mistral low passed 10/10 with both stock and an experimental ABI guard. The guard fired 13 times on nine jobs. Eight of those nine used both more reasoning tokens and more money than stock. Across all ten, mean reasoning tokens rose from 1,306 to 2,618. The authors observed warnings about callers repaired later in the same batch. A few expensive jobs dominate, the evidence is synthetic, and the saved aggregates do not show which firings were premature.

Here the target is a different, shipped detector. Successful producer edits can queue warnings naming a caller before another edit in the batch repairs it. The builder gets the warning only when the batch ends. This differs from [failed-edit excerpts](../edit-batch-freshness/README.md), where a failed tool call needs a new anchor in the same file.

## Transfer gate

- Borrow debouncing from signal processing. Sample at a stable boundary. In active Pi builds using the default steering channel, `src/adapters/pi/pi-hooks.mjs` could defer `buildExceptionContractNote` from successful edit completion to `onTurnEnd`, just before formatting pending messages. Keep the first pre-edit snapshot per producer. Read its final content and current importers. Preserve `src/adapters/pi/exception-contract-guard.mjs`, original call IDs, text, deduplication and four-note limit.
- Trigger only on successful native edits in the current batch. Use bounded snapshots and the actual changed contract and callers. No task labels, model judgments, test outcomes, new tools or extra provider requests. Measure bookkept deliveries separately from warnings present in the next Pi request.
- Use real active Pi and native tools on disposable services with error-class migrations and nullable returns becoming exceptions. Script multi-file edits, including partial repairs, reversals, unrelated writes, aliasing, failed attempts, and a later unresolved migration after the limit. A separate sequential edit tests delivery before an agent has chosen its next action. Compare shipped, dropping warnings after a later edit, refreshing already allocated notes and allocating only at turn end.
- Check exactly which affected paths and lines remain unresolved at delivery. Verify the reference behavior and three independent mutants before freezing a schedule. Include deceptive cases where merely mentioning the new class or wrapping the call can suppress a useful warning. A reduction in stale evidence is not worthwhile if it loses real warnings. No extrapolation from scripted sessions to cost or model success.

## [Ordered results](trials/ordered-edits/result.json) · hold

The headless harness reproduced every stock exception warning in the 16 ordered histories. Deferring the decision improved exact histories from **5/16 to 12/16** with nine gains and two losses. Both losses hid a broken handler that stock had correctly located. Keep the current rule until the detector can distinguish genuine repairs from incidental edits.

| Policy | Exact histories | Slots charged | Warnings in next input | With stale locations | Broken paths omitted / 33 | Warning bytes |
|---|---:|---:|---:|---:|---:|---:|
| Stock | 5 | 24 | 24 | 16 | 8 | 9,891 |
| Drop after another edit | 5 | 24 | 5 | 0 | 23 | 2,268 |
| Refresh allocated warnings | 10 | 24 | 16 | 0 | 10 | 5,817 |
| Defer allocation | 12 | 18 | 18 | 0 | 6 | 6,588 |

- **Two real losses.** In `memo`, the new error class appeared only in a comment. In `portal`, the added catch rethrew the error. Both handlers still failed at runtime. The detector skips a file that mentions the added class in the first mode and a call inside any try block in the second. In both cases refreshing the alert erased a useful location. Stock got the path and line right even though the quoted code could be stale.
- **Why charging matters.** With four fully repaired batches and a fifth broken service (`slot`), refreshing hid four stale warnings but still exhausted the budget. Deferring preserved the fifth warning. After an edit was undone in its own batch (`key`), deferring prevented a stale key from suppressing a later genuine change. The four other path omissions under deferral came from two sequences of five services where the first four warnings remained justified.
- **Reading the counts.** A warning names up to two paths here. Any incorrect location makes the warning stale. The 33 expected paths include repeated service checks at distinct batch boundaries. Stock also pointed to the wrong line in one case (`route`), despite naming the right path. Bytes count formatted exception warnings alone. No invalid sessions, cutoffs or provider spend in the completed comparison. No model quality, latency or cost effect measured.

## Scope and scoring

The [registered comparison](trials/ordered-edits/plan.json) follows the execution order of the headless harness with native Pi tools. Its `runCalls` loop in `src/harness/session.mjs` awaits each result. The Pi SDK also supports ordered tool calls. In calibration, stock named two fixed handlers after an ordered edit batch and correctly warned about two unfixed handlers in a separate service. **Default parallel Pi can already see the fixed state.** We keep that challenge separate.

- Run Pi 1.10.0 through its installed SDK and the active Modulator extension. Use a new checkout and in-process scripted provider per schedule. The Mistral label selects the host policy only. No inference. Compare stock warning content with an independent `runSession` pass on every case.
- For stock, mirror budget allocation in a sidecar. For the three alternatives, switch off just the shipped exception guard and use that extension to send the same style of custom reminder. Require each predicted note to be present verbatim in the next provider input and check for unexpected notes. Count only new input after the last assistant message. Steers are visible to the builder and hidden from the human UI.
- The first run stopped on an unplanned extra request. On a failed final edit Pi queued its mismatch cue separately from the study message. Discard that partial run. Use Pi's `all` steering mode in **every** ordered cell to deliver both together, matching the single combined Modulator delivery point. The parallel stock challenge uses default settings without a sidecar.
- Run the authored handlers independently on success and missing-resource inputs. Check Pi's resulting source against each expected snapshot. Score a case only when every affected caller and current line is identified exactly after each producer batch. Count an omitted path separately from a wrong line. A no-op consumer change should not silence a defect. Check locations only. A warning can cite a good location and still quote outdated text or give poor advice.
- The two-handler services vary the edit order, error-class changes, nullable returns, aliased imports and later caller behavior. Five-service sequences test the four-warning cap. Repeating a reverted change tests deduplication. The cases share a template. No estimate of prevalence follows from this design.

Reproduce from the repository root using Node 24, Pi 1.10.0 on PATH, Git and a disposable directory configured as `TMPDIR`.

```sh
node research/interventions/exception-batch/check.mjs
node research/interventions/exception-batch/analyze.mjs
```

## Does default Pi have the same problem?

In the separate stock challenge, default parallel Pi was correct on all three runs each of `parcel`, `freight`, `ticket` and `grant`. Each caller had just one edit. The harness results apply to native file tools enabled with `--pi-tools`. Its bash-only default cannot trigger this guard.

In a **post hoc** variant of `ticket`, the builder adds an import and updates a catch in separate edits to each handler. Pi serializes edits to the same file even in a parallel batch. With no added delays, three repeats reported **0, 2 and 1** stale locations respectively. Both final handlers passed the response checks. Run `node research/interventions/exception-batch/parallel.mjs` to probe that race. Counts can vary with scheduling. This demonstrates reachability on one layout and does not measure real-session frequency.
