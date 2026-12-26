# Can a reminder label preserve the original file?

**Use a host rehearsal to test length framing.** A fixed label worked on every pack fixture and ordinary documentation excerpt. In three constructed pairs, two different inputs produced identical messages. Adding block lengths recovered all 62 inputs, at an extra 478 UTF-8 bytes across them. This measures what a deterministic program can reconstruct from intact text. Model attribution remains an open question.

## What gets lost

Consider a log file with these three lines.

```text
Build log
[Modulator guidance, separate from the file]
Check the generator.
```

The file alone produces exactly the same message as a one-line file containing `Build log` followed by a reminder containing `Check the generator.` A decoder given only that message must get at least one case wrong. Moving the split from the first to the last occurrence cannot distinguish those two inputs.

The [Pi delivery study](../agents-guidance/trials/pi-read-delivery/history.md) observed the host joining blocks with a newline. Here the first method places the [uv rehearsal label](../uv-environment/host/rehearse.mjs) on its own line before **each** reminder and splits at every exact occurrence, including both surrounding newlines. The second prepends a JSON list of UTF-8 byte counts and a newline to that same labeled message. For the example above, the headers are `[75]` for the entire file and `[9,20]` for the file with a reminder. The decoder consumes each declared span and skips the separator only between spans. Both methods take one file and an ordered list of zero or more reminders.

## Offline results

| Inputs | Exact with label | Exact with lengths | Extra bytes for length headers |
| --- | ---: | ---: | ---: |
| Pack examples, target off and on | 40/40 | 40/40 | 298 |
| Documentation excerpts, without and with advice | 4/4 | 4/4 | 32 |
| Layout and Unicode controls | 6/6 | 6/6 | 43 |
| Quoted examples | 2/6 | 6/6 | 49 |
| Three deliberately ambiguous pairs | 3/6 | 6/6 | 56 |

Inline mentions, Markdown block quotes, blank lines and CRLF controls survived. Exact label lines inside fenced code, transcripts or reminder examples caused four failures. Across all seven failures the fixed decoder changed five files and seven reminder lists. Relative to bare newline joining, adding labels cost 1,935 bytes and the length version cost 2,413 bytes. Byte counts say little about token cost.

The [registered plan](trials/framing/plan.json) freezes the [examples](trials/framing/examples.json) and [scoring procedure](framing.mjs). The 20 file fixtures match the earlier Pi snapshot by digest. Their paired reminders are real pack templates with version placeholders left intact. The Next.js boundary example keeps its general reminder in both conditions. The first three lines of two repository guides supply the documentation excerpts. Pairing these excerpts with uv advice is synthetic. No host, provider or model ran here. The [scorecard](trials/framing/result.json) records failures and within-group collisions. The constructed cases demonstrate possibility and cannot estimate frequency.

An application could retain separate fields upstream or decode the lengths programmatically. A model receiving the text directly may ignore either convention. Check whether a real host preserves the message through conversion, including any truncation or newline changes, before testing attribution and task success on each route.

## Reproduce

From this directory run `node framing.mjs --check` with Node 24 to compare all measurements and the decision with the scorecard. To check the frozen inputs against the repository with packs, fixtures and documentation as at `4773e08b`, run `node snapshot.mjs | cmp - trials/framing/examples.json`. Neither command needs a provider.
