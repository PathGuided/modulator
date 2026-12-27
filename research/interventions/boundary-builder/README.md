# Can a resumed builder repair a missed requirement from a named failure?

## Transfer gate

1. [The delivery replay](https://github.com/PathGuided/modulator/pull/725) lost assertion names when a successful edit and its failed check aged out at different compactions in [the harness](../../../src/harness/compaction.mjs). Stock retained all required evidence on 3/11 histories. The first marker reached 10/11 and the existing test parser 11/11. A builder can rerun a check. Delivery scores alone cannot show that preserving the name helps.
2. Transfer source attribution from structured logging. In stepsOf, append at most 120 characters of quoted prior output to the failed Bash command whose long result would otherwise disappear. Compare the unchanged record, the first failure marker and the first named case from the existing parser. Reuse the exact excerpt policies. No private ledger, task-aware routing, fresh verification credit or instruction change.
3. In two new multi-file services, a scripted Pi edit and failed Node consumer check cross a shortening, save, resume and another shortening. Give the builder ordinary JSON reads and edits plus a literal, repeatable test command. A useful outcome is repairing the prior fault correctly without having to repeat the full check before changing anything. Count rechecks separately from repair acceptance. A raw marker could suggest a TODO instead. A mistaken change to another customer or the first edit is a failure.
4. Before registration, require correct reference patches, reject at least three distinct wrong service configurations, and test the native tool restrictions, grading and billing with mocks. The two live histories are calibration only. Require per-family evidence and spare fresh tasks for a separate study. No conclusions about prevalence, elapsed build speed or default behavior from calibration.

## Pilot result

**Both families qualify for fresh confirmation.** All twelve first changed batches and final services passed. Every builder ran a successful post-edit check. The primary measure separated the arms on dispatch only. Both stock builders ran the unchanged suite before editing. Both builders with a named failure read the supporting data and went straight to the repair.

| Model | Policy | Primary P/F/I/C | Checks before / after | Turns | Seconds | USD | USD per primary pass | USD per accepted service |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| DeepSeek | stock | 1/1/0/0 | 1 / 2 | 8 | 12.571 | 0.000588144 | 0.000588144 | 0.000294072 |
| DeepSeek | marker | 2/0/0/0 | 0 / 2 | 8 | 11.478 | 0.000521359 | 0.000260679 | 0.000260679 |
| DeepSeek | named | 2/0/0/0 | 0 / 2 | 7 | 10.317 | 0.000475322 | 0.000237661 | 0.000237661 |
| Mistral | stock | 1/1/0/0 | 1 / 2 | 7 | 11.114 | 0.000667446 | 0.000667446 | 0.000333723 |
| Mistral | marker | 1/1/0/0 | 1 / 2 | 7 | 15.688 | 0.001017986 | 0.001017986 | 0.000508993 |
| Mistral | named | 2/0/0/0 | 0 / 2 | 7 | 8.784 | 0.000768132 | 0.000384066 | 0.000384066 |

- DeepSeek also avoided the pre-edit run with the raw marker. The named case used one fewer turn overall and spent less than the marker. Both marker builders received one rejected tool call on dispatch. The runner recorded the rejection category only, so we cannot tell whether either attempted another check.
- Mistral ran the suite before editing with the marker. The named quote improved the primary score, yet increased total charges against stock. It had no cached input versus 4,224 cached tokens on stock and generated 1,639 output tokens versus 1,199. Those differences do not isolate the effect of the excerpt.
- The [recorded results](trials/pilot/result.json) follow plan order, returns then dispatch. The primary misses were completed and accepted repairs with extra checks. All 44 replies matched the pinned provider and model, with zero cutoffs or invalid sessions. Total charge was $0.004038388652. A single observation per cell gives no reliable estimate of latency or cache effects.

The [registered rule](trials/pilot/plan.json) selects the named policy for a separate confirmation panel on both routes. Preserve the raw marker comparator. Include a changed snapshot where rerunning the suite before editing would be prudent, record rejected call kinds, and require continued post-edit verification. No default or production change follows from this pilot.

## What the pilot measures

The return service converts a policy in hours into a customer deadline in minutes. The dispatch service moves a district to a new depot. Its partner registry and roster determine which handoff qualifies. A TODO for a future relay change appears before the active pickup failure. In both services an earlier edit updated the first JSON file and left the second one incomplete. Every builder can read the relevant data and rerun the same acceptance command. The named arm has no extra information source.

Each service starts with an active harness build using Pi edits and a fixed Node consumer suite. A script supplies two threshold crossings and empty notes. The first cut separates the edit from its check. After resuming through the saved session reader, the second cut drops the long result. The replay checks the stock record against the actual next request. All jobs for that service reuse the same messages, varying only the quote. The live phase uses a restricted tool loop and the repository's OpenRouter message adapter. It retains native Pi reads and edits on an allowlist of JSON files. The sole accepted Bash string maps to a fixed Node argument vector. Only authored scripts execute.

A primary pass requires a correct first batch that changes files, no requested suite run before the first effective edit, and an accepted final state. The independent JSON oracle checks all writable fields, including unaffected customers and the earlier change. Every accepted service also passes the actual consumer suite. A prudent rerun can fail this efficiency measure even when the final repair is correct. Compare final acceptance separately. Times include the live loop and tool calls, excluding the shared history and final check. Model spend uses provider-reported charges.

## Reproduce offline

Use Node 24, Git and the repository dependencies. The historical excerpt implementation comes from commit 6b7f40d3 in [the original PR](https://github.com/PathGuided/modulator/pull/725), with the stock compactor at 90703f06. Both commits must be available locally. The loader verifies the implementation hash and resolves module paths in this checkout. The standalone mocks use no credentials. Set TMPDIR to a disposable external scratch directory and use a clean environment with Git and Node on PATH.

```sh
D=research/interventions/boundary-builder
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/run.mjs" rehearsal.jsonl --mock
node "$D/score.mjs" "$TMPDIR/rehearsal.jsonl" --mock
node "$D/score.mjs"
```

Use a fresh checkpoint name for each rehearsal. Remove the scratch directory after verification. The two histories passed reference checks. Four different mistakes per service were rejected, including restoring the original setting and disrupting an unaffected customer. Additional checks reject unapproved paths and shell commands, changed model or provider, excessive charges and output cutoffs. A replay that reran first and then submitted a valid repair passed final acceptance and failed the primary measure.
