# Does the stored file still contain the rest of the output?

## Transfer gate

1. **Failure.** [Shell capture trials](../stream-buffer/README.md) found missing diagnostics even when Pi stored the tool result successfully. A [Go development replay](../go-failure-history/README.md) recovered complete locations for only one of ten changes with stock capture. A pointer can still tell the builder to read the file for the rest. Repeated searches cannot recover text discarded before storage.
2. **Mechanism.** Carry a loss flag from the collector to the pointer, as a truncated datagram carries a flag to the reader. Replace the usual note when the shell itself omitted output. Keep the path, exit status, hash, stored bytes and preview budget fixed. Do not prescribe a rerun, infer what is missing or authorize another action.
3. **Observable signal.** `src/harness/bash.mjs` keeps the first and last 32,768 UTF-16 code units. `src/harness/session.mjs` sends the actual omission bit in the tool result details. At `src/adapters/pi/pi-hooks.mjs`, carry it through the delivery context and `src/adapters/pi/adapter.mjs` into `src/transforms/store-and-reference.mjs`. Compare the shipped note, the event excerpt flag, looking for the shell's visible omission marker, and two lengths of note using the dedicated bit. This measures the first pointer delivered to a scripted model.
4. **Prediction and harm.** The event excerpt may be shortened at 16,384 characters even when the stored file is complete. A tool may print a real-looking omission marker. A larger warning can displace a useful diagnostic. Check these alongside a real missing middle, successful commands and non-ASCII output. Test reference and faulty deliveries on separate calibration cases.

## Results

**Advance the short notice to a model decision study.** It corrected all six incomplete captures without raising an alarm on the five complete captures. Every pointer stayed within 4,096 bytes. A hash comparison verified the stored file against the expected shell output in all 55 sessions, including the original omission marker and any exit status.

| Signal for the notice | Correct | False warnings | Partial captures missed | Other preview text changed |
| --- | ---: | ---: | ---: | ---: |
| Stock | 5/11 | 0 | 6 | 0 |
| Event excerpt truncated | 7/11 | 4 | 0 | 0 |
| Omission sentence in output | 10/11 | 1 | 0 | 0 |
| Shell bit, longer notice | 11/11 | 0 | 0 | 4 |
| Shell bit, equal-byte notice | 11/11 | 0 | 0 | 0 |

The harness sent `details.truncation.truncated` to Pi. The event's own `truncated` flag described the excerpt saved for rule evaluation. For 16,385 characters, the event excerpt was shortened but the file contained everything. Exactly 65,536 input characters also survived. At 65,537 the file lacked one character. A complete log containing a copied omission sentence fooled the text matcher.

On a partial capture, the candidate replaces the stock note with this 62-byte notice.

> [Partial capture. Stored file also omits some command output.]

After normalizing the random artifact path, every other byte of the pointer matched stock. The longer notice added up to 70 bytes to delivered text and changed other content in four previews. [Preview measurements](trials/partial/result.json) give signed byte differences in task order.

**Post hoc diagnostic recount.** The original secondary counter expected lines starting with `Error:` and missed the line-number labels added by the compactor. The [analysis](analyze.mjs) repeats stock and the longer notice with only that matcher corrected in memory. It verifies identical stored hashes, notice, excerpt flag, pointer length and remaining text against the registered runs. The longer notice displaced two of 43 visible error lines on one dense report and one of 14 on the other. The primary score and comparison of all remaining text used separate checks. The equal-byte notice preserved both complete previews outside the note.

## Scope

The [plan](trials/partial/plan.json) uses 11 controlled reports with five different delivery policies. Each runs in a fresh Git repository containing a report and a program that prints it, under the active bash-only harness. The second scripted request inspects the actual tool output. The [worker](worker.mjs) loads one variant per process through in-memory Node hooks and deletes the temporary workspace. No runtime source file changes. Four calibration and 22 recount sessions are separate from the 55 scored sessions.

The flag describes whether the harness discarded part of the stream it saw. A program can suppress its own output or a pipe can filter it earlier. Other hosts may truncate the opposite end, provide a separate full file or omit metadata. This experiment makes no claim about those hosts. A warning might encourage needless reruns even when the existing evidence is enough. Rerunning a command can have side effects. No rerun is proposed or performed by the intervention.

The trial measures presentation, with zero model calls and $0 spend. Equal byte counts do not establish equal token counts. Neither the incidence of lost context in ordinary builds nor its impact on agent choices is known.

## Reproduce

Use Node 24 and Git on a POSIX host. Set `TMPDIR` to a short disposable scratch path outside the checkout. Run from the repository root.

```sh
d=research/interventions/capture-status
node "$d/check.mjs"
node research/trials/paired.mjs schedule "$d/trials/partial/plan.json"
node "$d/analyze.mjs" --check
```

Calibration gave stock 1/2 and the host bit 2/2. The grader rejected an incorrect alert, a false clean notice, an absent notice and an altered file.
