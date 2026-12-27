# Does showing the applied diff help builders catch a silent change?

## Evidence and transfer gate

A [native Pi replay](https://github.com/PathGuided/modulator/pull/571) showed that a successful edit can also change punctuation in an unrelated expression. The details recorded the difference. Pi 1.10's text block reported only success and the number of replacements. In the headless harness `runFileCall` in `src/harness/session.mjs` passes the native result on with its structured details. Test a route where the provider receives text only. A previous [multiline experiment](https://github.com/PathGuided/modulator/pull/574) prevented certain changes before the write. This study instead leaves the editor unchanged and asks if a builder can identify and correct a mistake after it happens.

- Borrow feedback from closed-loop control. At the native tool-result boundary, show the bounded diff the editor computed from the actual before and after text. Preserve the successful status. In production check for an active build and a small complete native diff, and leave the original result alone if unavailable. No task-specific knowledge, file classifiers, command execution or change to edit permissions.
- Replay two reads and two native edits in one small workspace, then let a builder inspect and edit until finish using the native tools. Include an unrelated change caused by a fuzzy match and an ordinary edit where no recovery is needed. Compare the same history with and without the diff. More information may distract the builder or cost more than a reread.
- Require exact final bytes in both files. Check correct native repairs and four independent faulty outcomes before freezing a paired plan. Distinguish initial matcher damage from model behavior and record extra reads, edits, costs and final errors.
- This conditions on an unusual failed outcome from a successful tool call. It gives no incidence estimate. A visible diff can be necessary without being sufficient. An automatic write guard would still need separate evaluation.

## [Recovery calibration](trials/calibration/result.json)

**Hold both models.** Each builder repaired the bad label in both arms. Neither disturbed the clean workspace. No route had room for a quality gain.

| Model | Success text | P/F/I/C | Turns | Reads | Edits | Input / output tokens | Total USD | USD/pass | Elapsed ms |
| --- | --- | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| DeepSeek | Stock | 2/0/0/0 | 6 | 5 | 1 | 9,871 / 1,199 | .000571 | .000286 | 12,166 |
| DeepSeek | With diff | 2/0/0/0 | 5 | 3 | 1 | 8,056 / 511 | .000245 | .000122 | 6,272 |
| Mistral | Stock | 2/0/0/0 | 6 | 5 | 1 | 5,909 / 185 | .000270 | .000135 | 3,713 |
| Mistral | With diff | 2/0/0/0 | 6 | 5 | 1 | 7,145 / 341 | .000341 | .000171 | 4,894 |

The two tasks are shared across four rows. Turns and operations exclude the scripted prefix. The 23 billed turns cost $0.001427050476 in all. There were no rejected operations or cutoffs. The result records per-task values in plan order. Each `clean` flag describes the state immediately after the scripted edits.

For the carrier task, an ASCII dash in a search string made Pi normalize another line when applying two replacements. The client edit succeeded without collateral changes. The server label changed from `3–5 business days` to `3-5 business days`. Both routes used three reads and one repair in each arm. On the clean quota change only DeepSeek with the diff skipped both additional reads. The task explicitly required label preservation. These sessions cannot tell us if a builder would have noticed without that requirement.

DeepSeek spent 57% less with the diff, while Mistral spent 26% more. One sample per cell, unequal generated token counts and possible differences in cache use make this descriptive only. DeepSeek's most expensive stock turn generated 641 tokens. The calibration tests exact recovery, without a cost-based promotion rule.

## Reproduce

With Node 24 and Pi 1.10.0, run these checks from the root. They use no paid calls.

```sh
study=research/interventions/native-edit-diff
node "$study/check.mjs"
node "$study/analyze.mjs"
```

The first replays the prefix, compares the text sent to each arm and checks the reference repair and mutations. The second verifies the registered summary. For a fresh billed run, set `OPENROUTER_API_KEY` in the environment and pass `calibration` and an unused private JSONL path outside the repository to `node "$study/run.mjs"`. Pass the private path alone to the analyzer to reconstruct the aggregates.
