# Does a false syntax warning change a repair?

[The offline screen](https://github.com/PathGuided/modulator/pull/713) found 23 shipped modules that passed Node's parser while the finish helper rejected them. Its confirmation step recovered six of 18 exact diagnoses. Would a builder actually damage a working change in response?

## Transfer gate

1. Take the [reflex testing](https://pmc.ncbi.nlm.nih.gov/articles/PMC6559616/) idea one step further. Change whether a warning reaches the builder, then observe the patch. At [Pi completion](../../../src/adapters/pi/pi-hooks.mjs), [the scoped gate](../../../src/adapters/pi/rothermel-verify.mjs) checks the last edits and can combine a misleading syntax complaint with a genuine import failure.
2. On a flagged .mjs snapshot, suppress just the syntax line if Node accepts the same text in module mode. Otherwise keep the original line verbatim, including on parser failure. Only two checks per finish. No shell, project imports or execution of submitted code. Use ordinary paths, edits and tool results. Keep import checks and the existing one-time retry.
3. Reconstruct the closing part of two service migrations. A scripted first edit changes two files. Both cases still require a backward-compatible named export, with one correct module-relative lookup and one genuine syntax slip. A pinned builder continues with native Pi file tools after the actual gate message. Compare the submitted source after the retry. Neither arm can finish without a real repair. One case has identical messages by design.
4. Expect fewer unnecessary edits and fewer damaged lookups, with the real syntax error still repaired. Some builders might ignore bad advice anyway or use it to spot a separate defect. Compare by family on the same file snapshots, request, first tool history, available operations and reasoning level. Grade the specified small public surface and preserved implementation independently of the gate. A calibration can qualify a new panel only.

## Hold on both families

| Model | Gate | P/F/I/C | Turns | Seconds | USD | USD/pass |
|---|---|---|---:|---:|---:|---:|
| DeepSeek | Stock | 2/0/0/0 | 7 | 18.59 | 0.00053344 | 0.00026672 |
| DeepSeek | Confirm | 1/1/0/0 | 9 | 20.59 | 0.00067881 | 0.00067881 |
| Mistral | Stock | 2/0/0/0 | 9 | 23.05 | 0.00156503 | 0.00078251 |
| Mistral | Confirm | 2/0/0/0 | 6 | 6.96 | 0.00039970 | 0.00019985 |

Both stock controls were already at ceiling. Stop at calibration. The same two services were used once per family and arm. The 31 completions cost $0.00317698 together. Seconds include gate work and continuation, through the last response.

- Both families fixed the import in every case. Every final module parsed. Both stock invoice repairs left the valid resource alone. DeepSeek edited it after confirmation removed the false warning. That change failed the narrow lookup check. The log contains action types, paths and grade dimensions only, so an equivalent rewrite cannot be ruled out. This is a source-contract miss, with no established functional harm.
- Mistral's invoice repair took five turns with stock and three with confirmation. Stock made two successful edits to the public exports file and read both files again. Confirmation made one edit. Its lower bill is descriptive. Even on queue where both arms delivered identical input, the model took four and three turns.
- The two edited files have the same layout in both migrations. Real native edits produce the first patch. A scripted completion statement and follow-up refusal represent the attempted finish. The host exposes read and edit only. It does not run the entire Pi review cycle or count a second refusal.

## Reproduce from the repository root

Use Node 24.9 with Pi 1.10.0 and a checkout containing 7d227f19 in its history. After [#720](https://github.com/PathGuided/modulator/pull/720), the current finish gate already confirms warnings. Preload the original gate for this trial with the command below. Its source digest must match. The rest of the imports come from the checkout. The check accepts separate and grouped direct re-exports, rejects six mutations per service and exercises both native repair paths. File syntax is checked through standard input with an empty environment. The scorer accepts simple variations in quotes and whitespace, with a narrow expected resource expression.

```sh
D=research/interventions/module-repairs
(cd "$D" && shasum -a 256 -c freeze.sha256)
node --import "./$D/baseline.mjs" "$D/check.mjs"
node "$D/score.mjs"
```

For paid replication only, supply OPENROUTER_API_KEY and a fresh external ledger path to run.mjs with the same preload. Pass the ledger path to score.mjs to reconstruct the measurements. Keep it private.
