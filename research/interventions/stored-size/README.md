# Does a stored file need paging?

[The storage transform](../../../src/transforms/store-and-reference.mjs) tells builders to read a stored copy in parts. A [Pi integration test](../../../test/v2-e2e.test.mjs) shows the same artifact fits one ordinary read. In the [JSON navigation study](../json-navigation/README.md) several builders used three consecutive ranges around 200 lines each on inputs below the native limit. Some calls shared a turn. The records cannot always distinguish a second source read from a stored copy. The same study shows a focused read can retrieve less than half the file. Removing paging as an option would be a mistake.

## Transfer gate

1. Borrow the query planner's choice between fetching a range and scanning a small relation. Once Pi successfully stores a complete text result, use the actual line and UTF-8 byte counts with the known installed reader's capacity. Compare the existing pointer, removing its paging advice, and indicating both a full read and a range are possible. Only alter the pointer for eligible stored text. Preserve exact paths, permissions, values, offsets and all requested limits.
2. Apply it to successful complete native reads. The [Pi adapter](../../../src/adapters/pi/adapter.mjs) already exempts the current session's stored copy from recursive storage. Leave ineligible messages, partial source captures and large results alone. No source-aware indexing, query inference or new tools. This depends on the host's known tool configuration and successful storage.
3. A builder updates two small service configuration files from one long registry. Use real native read and edit operations and the existing size detector and pointer. Distinguish the source and immutable copy for every read. One localized change and one exhaustive cross-service reconciliation exercise both retrieval regimes. Both arms can read everything. No model code executes.
4. Compare exact finished changes, read turns, requested limits, repeated pointers, bytes, prices and latency. A full read can waste input or dilute attention when only a few lines matter. Check clean references, mutants, actual full reads, conservative boundaries and pointer equality outside the option text before registration. These two calibration tasks cannot establish a rate of naturally occurring large reads.

## Hold for both models

Every submitted configuration was correct. Neither model achieved fewer read turns when told about both choices. The extra option increased DeepSeek's read turns and both models' delivered bytes. In this calibration a smaller bill alone cannot justify changing the pointer.

| Model | Cue | P/F/I/C | Turns | Read turns | Read bytes | Seconds | USD | USD/pass |
|---|---|---|---:|---:|---:|---:|---:|---:|
| DeepSeek | stock | 2/0/0/0 | 11 | 7 | 16155 | 24.27 | 0.0014424 | 0.0007212 |
| DeepSeek | neutral | 2/0/0/0 | 14 | 10 | 16155 | 25.28 | 0.0012500 | 0.0006250 |
| DeepSeek | fit | 2/0/0/0 | 14 | 10 | 20328 | 29.93 | 0.0013270 | 0.0006635 |
| Mistral | stock | 2/0/0/0 | 8 | 4 | 25168 | 6.93 | 0.0008998 | 0.0004499 |
| Mistral | neutral | 2/0/0/0 | 12 | 8 | 22860 | 9.70 | 0.0009941 | 0.0004971 |
| Mistral | fit | 2/0/0/0 | 8 | 4 | 25688 | 8.10 | 0.0008844 | 0.0004422 |

A read turn contains one or more successful reads, including a returned pointer, even when batched with edits. Read bytes count the tool text from those calls. They exclude the fixed initial pointer. The 67 completions across all twelve sessions cost $0.00679772. Each model and arm used the two independent catalogs once. No cutoff or invalid session occurred.

On renew, DeepSeek requested the same four 200-line pages from the source in each arm. Stock batched the last three in one turn. The alternatives spread the four requests across four turns. On dispatch, DeepSeek's stock arm used 120 lines followed by 40 around the target. Fit used two requests of 200 lines each. Mistral used the stored copy on both stock tasks and also on dispatch with the cue. It used three source ranges in the same turn on renew with the cue. The field whole means byte equality to the raw native result. An explicit 716-line request can cover all records without returning the final newline.

## Reproduce

From the repository root at 77343c4d with the study added, use Node 24.9 and Pi 1.10.0. The runner exercises Pi file tools with a controlled storage map and no shell or review. The calibration checks actual full and partial responses, requested limits, unchanged ineligible pointers, reference edits, and five mutations per project. The study uses conservative limits of 1,900 lines and 48 KiB, below the tested native limits.

```sh
D=research/interventions/stored-size
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/score.mjs"
```

Use OPENROUTER_API_KEY and pass a new external log path to run.mjs only for a paid replication. Pass that path to score.mjs to reconstruct measurements. Keep the ledger private.
