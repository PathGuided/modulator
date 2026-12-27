# Can a builder insert one line at several sites without copying source?

## Evidence and transfer gate

The [historical multiline comparison](https://github.com/PathGuided/modulator/pull/574) reproduced transcription harm in deliberately altered context. The [published PG17 replay](../../../docs/replay/pg17-v2-replay.md) also contains 50 multi-replacement calls in 95 native edits, four of which failed. These observations do not establish how often a model would choose an insertion tool. A previous [reference editor](../reference-edits/README.md) copied values between JSON fields. Here the agent supplies new source once and chooses insertion positions in the lines it has seen.

- Transfer indirect addressing to edits. Number the lines delivered by a successful read. Offer an optional operation to insert the same new line after multiple existing lines that exactly match a supplied string. Require an unchanged source snapshot. Test against Pi and against numbering alone. Existing edit remains available. The risk is selecting a wrong repeated line or paying for numbers without using them.
- The headless integration points are `openPiFileTools` in `src/harness/pi-model.mjs` and `runFileCall` in `src/harness/session.mjs`. In the trial expand the operation into an ordinary native edit using exact original source before and after, then verify the staged bytes. A production implementation would need normal edit approval and evidence hooks and commit-time revalidation. Revoke positions on context loss. The trial uses only small complete reads and single-line insertions. No parser, stack knowledge or oracle data in the operation.
- Use generated multi-file application workflows with repeated statements. Each scripted initial read goes through the native tool. Let the model choose repeated reads or edits, then finish. Run only in-memory tools, never candidate code. Compare exact resulting files, first-batch recovery, edit failures, tool uptake, usage and total spend. A narrow edit contract makes exact preservation a testable user request.
- Check both reference paths. Reject at least three distinct mutations including extra instrumentation, omissions and unrelated changes. Include stale snapshot, wrong line and duplicate-address controls. Two disjoint tasks calibrate each route. A saturated control can rule out a quality screen even if costs change.

## [Calibration](trials/calibration/result.json)

**Hold both routes.** Neither model used the additional operation, even on the six-site task. All 12 sessions reached the exact target on the first model response and kept it through finish. There were no rejected operations, invalid sessions or length cutoffs. Every row covers the same two tasks. Each row used four ordinary edit calls. The insertion declaration and numbered lines had costs even without uptake.

| Model | Arm | P/F/I/C | Billed turns | Extra reads | Input / output tokens | USD | USD/pass | Elapsed ms |
| --- | --- | --- | ---: | ---: | --- | ---: | ---: | ---: |
| DeepSeek | Stock | 2/0/0/0 | 5 | 2 | 9,051 / 1,005 | .000470 | .000235 | 9,686 |
| DeepSeek | Numbered | 2/0/0/0 | 6 | 4 | 12,414 / 1,156 | .000570 | .000285 | 9,322 |
| DeepSeek | Insert | 2/0/0/0 | 6 | 4 | 13,406 / 1,181 | .000596 | .000298 | 12,133 |
| Mistral | Stock | 2/0/0/0 | 4 | 0 | 5,074 / 814 | .000311 | .000155 | 4,313 |
| Mistral | Numbered | 2/0/0/0 | 5 | 2 | 8,585 / 868 | .000465 | .000232 | 5,529 |
| Mistral | Insert | 2/0/0/0 | 4 | 0 | 6,413 / 848 | .000371 | .000186 | 5,039 |

Total $0.002782606668 for 30 billed turns. The scripted prefix read both files with native Pi operations backed by memory. Extra reads exclude those two initial calls. The model could edit and inspect these two files until finish. In the optional operation a single line of new text is shared across the selected line numbers. Its exact precondition covers the entire file in this prototype. Edits cannot change a file through a stale address. A repeated matching line at the wrong address can still receive a valid but incorrect edit. The oracle checks every resulting byte independently of the editing method. The fixtures import helpers but require no runtime and do not exercise behavior outside the requested textual changes.

Neither route had enough baseline failures to warrant a scored study. The cost differences include different follow-up reads and sampling variation. This cannot tell us how much the operation would cost if used, or whether a different kind of change would prompt uptake.

## Reproduce

From the repository root with Node 24 and Pi 1.10.0, run the offline checks.

```sh
study=research/interventions/line-scoped-edit
node "$study/check.mjs"
node "$study/analyze.mjs"
```

The check also applies reference edits through the optional operation. The analyzer verifies the saved report in task order. To collect a new billed calibration, set `OPENROUTER_API_KEY` in the environment and pass `calibration` and a fresh private JSONL path outside the checkout to `node "$study/run.mjs"`. Pass just that path to the analyzer to reconstruct the aggregates.
