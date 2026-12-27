# Can a builder see the actual search matches before reading again?

**Hold the match list.** In 23 multi-file searches, it raised the number of first results with every matching line from 5 to 16. But adding just the matches recovered only four complete three-line excerpts, compared with 57 when showing neighboring rows with each match. The [registered threshold](trials/source/plan.json) required at least half that gain.

## Transfer gate

- **Failure.** In the [public PG17 logs](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1), the profiled repair searches for `relation_expr_opt_alias` on turns 39 and 40. Replaying the earlier output under today's compact limits hides some numbered matches that appear again on turn 40. The earlier [search reduction](../context-inventory/README.md) changed existing history and paid for new prefixes. [Choosing lines by recurrence](../shell-range-map/README.md) recovered no additional complete edit anchors. Neither study used a successful search's own distinction between hits and surrounding context on first delivery.
- **Where and when.** At [Pi output transformation](../../../src/adapters/pi/adapter.mjs), after [compactOutput](../../../src/transforms/compact-output.mjs) and before returning the first result. [Pi hooks](../../../src/adapters/pi/pi-hooks.mjs) supply the Bash command and status on the result event. Keep every stock byte. Add a short appendix only to ordinary compacted successes, never stored artifacts, raw deliveries or errors.
- **What the host knows.** Borrow relevance ranking from information retrieval. In numbered grep output, colons usually mark matching rows and dashes mark context. Require a numbered context search and compatible output throughout. A shell pipeline can produce misleading text. Quote literal rows by their output position, never claim a source location or interpret a row as an instruction. No command replay, disk reads, task text or future actions inform ranking.
- **Test and harm.** Use independent Git searches across actual modules and active Pi delivery. Compare against evenly distributed fill and proportional sampling of local neighborhoods under the same line and byte caps. A list of isolated matches might leave out nearby predicates or make reading more expensive. Measure exact hit coverage, complete adjacent context, and additional estimated input tokens. Test unchanged outputs, oversized rows and the grader against mutations before registration. This can establish visibility only.

## Discovery

The [archive replay](archive.mjs) uses the same 606 pre-compaction turns as the [context study](../context-inventory/README.md), separating the build, review and repair sessions. It selects successful Bash commands beginning with `grep` and containing a context flag, with output consisting entirely of numbered rows and separators, in the size range for ordinary compaction. Replay uses the current pure transform at 120 lines and 8,192 bytes. This estimates today's formatting of archived text. The archive cannot tell us whether the original model saw the same preview.

Of 65 results, 50 would omit at least one numbered match, a total of 303 omitted rows out of 823. The candidate would leave 99 missing across four results. In six stock cases, a missing line appeared again in another Bash result within eight turns. We counted lines longer than 15 characters after removing the line number and trimming whitespace. The candidate showed the repeated text earlier in five of the six cases. A common string could appear in a different file, and the second search could serve another purpose. The count does not estimate avoidable calls.

## Prospective comparison

[Scored outcomes](trials/source/result.json) · [Grader and queries](grade.mjs) · [Selection rules](preview.mjs)

Run literal `git grep` with context at [the pinned revision](https://github.com/PathGuided/modulator/tree/60e9fc929fabc3dd6ee3d6fb8c089dcc0fab0a1f). Remove the revision prefix from each row to mimic checkout output. Each search spans at least two files. Select terms using counts and file coverage before registration. The [Pi replay](../compiler-source/adapter.mjs) uses active universal build rules with isolated self-review disabled. It verifies stored artifacts against the original output. Five results were stored, four arrived intact, and 14 underwent ordinary compaction. Only 13 gained rows. The calibration searches (`core/create`, `core/model`) and the archive are outside these scores.

Every strategy retains the stock preview byte for byte at the front. Each can spend up to 1,536 extra bytes and 16 extra rows within the stock limits, capped at three rows per omitted match. A short heading separates the appendix and each row carries its output line number. Breadth-first bisection spreads the budget across a list. Plain fill samples all omitted rows. Grouped context samples matches and spends on their adjacent context immediately. Layered delivery adds context only after considering every match.

| First preview | All matches / 23 | Rows / 478 | Hit files¹ | Intact triples / 477 | Extra tokens² |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock | 5 | 206 | 64 | 190 | 0 |
| Plain fill | 5 | 228 | 66 | 190 | 5,062 |
| Grouped context | 11 | 275 | 69 | 247 | 5,297 |
| Matches alone | 16 | 310 | 69 | 194 | 3,830 |
| Layered | 16 | 310 | 69 | 230 | 5,363 |

¹ Sum of distinct files per query with at least one visible match. A second Git search without context supplies the reference matches including paths and line numbers. A triple requires the exact match and both immediate same-file neighbors when available. Rows may occur in separate parts of a preview.

² Sum of differences from the harness [token estimate](../../../src/harness/compaction.mjs) across first packets. All 115 assignments were deterministic, with no invalid results, cutoffs, model turns or charges. The mean increase of 167 tokens per query for matches alone includes ten unchanged queries. It rises to 295 on the 13 affected queries. No tokenizer, later cache effects or time savings were measured.

No strategy lost a stock match or triple. Relative to grouped context, matches alone lost 55 triples and gained two. For example, the `core/cost` search showed 31 of 33 hits and 14 triples with matches alone, versus 21 hits and 19 triples grouped. Layered delivery lost 21 triples and gained four relative to groups. It preserved the same match count as hits alone at 233 extra tokens per query over stock. That exploratory choice also exceeds the 180-token mean set for the primary candidate.

These are selected and correlated searches from one project. Adjacent text can be irrelevant. Test edits that independently require a particular caller or nearby condition before deciding whether the added text earns its cost. No runtime or profile change.

## Reproduce

Use Node 24 and Git from the repository root with the pinned commit available and `TMPDIR` set to scratch storage. The check exercises a complete reference, six mutations and negative controls. The analysis verifies the frozen hash, replays the search panel and checks the saved scores. For optional discovery only, point `DATA` to both original transcript ZIPs from the public release. The archive reader verifies both digests and never executes recorded commands.

```sh
D=research/interventions/grep-hits
node "$D/check.mjs"
node "$D/analyze.mjs"
node "$D/archive.mjs" "$DATA"
```
