# Which source lines in a shell preview will a builder edit?

## Evidence and transfer gate

The [published PG17 traces](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) contain real long builds. In the first 100 turns of the profiled build, 113 Bash commands included `sed -n`. Twenty-six combined at least two simple source ranges. The stored-output index uses diagnostic flags or regular intervals. Source requests often lack headings. Test what the shortened message would preserve of the code a builder subsequently changes. The earlier [shell window study](../shell-report-window/README.md) instead changed the suggested command for reading a stored report.

- Borrow temporal locality from working-set management. Reappearance of a distinctive source line in earlier successful shell results may indicate a point of interest. Prefer those lines inside a fixed preview. A competing hypothesis is novelty. Familiar lines can be boilerplate or something the agent has finished inspecting. Compare first and last lines, uniform spacing, repeated lines and new lines.
- At `src/adapters/pi/pi-hooks.mjs` track only fingerprints of complete lines from recent successful Bash output. At `src/transforms/store-and-reference.mjs` use an ordered subset of the current text when the command is a successful request for explicit source ranges. Preserve the stored file, pointer, existing sparse index, exit status and size limit. Do not claim that the tool's text is trusted source. The selector sees no edits, project-specific names or future calls.
- Replay real commands and returned text as data only. Never execute recorded commands. Use a subsequent successful native edit to identify an actual target independently. Count separately eligible commands, labelled examples, distinct edits and failures. Historical actions came from a different system. Changing the preview could change those actions.
- Test two disjoint controlled source requests and reject at least three bad line matches before registration. Grade only exact complete changed lines. A copy visible earlier may already suffice. The outcome can nominate an experiment on source navigation but cannot prove improved patches.

## Label availability before registration

The planned short horizon had too few labels. With the discovery prefix removed, none of the 53 eligible results had an exact distinctive old line deleted by a successful edit to the named file in the next 25 turns. In the build, only 72/200 hunks even had such a deleted line. Allowing an unchanged anchor matched five hunks in one call to one page. Do not claim a 25-turn effect.

Before comparing preview policies, switch to the full remaining history and require an entire contiguous `oldText` match. An insertion can use context that never disappears. Count only an occurrence on complete lines, with at least one distinctive line. Use the most recent matching page per hunk and evaluate that page once, on the first matching hunk. This secondary analysis is exploratory even with the comparison fixed before rendering. The reference is the shipped preview. Allow each alternative at most 1,024 additional bytes in unused pointer space, preserving every stock byte. Add a context window around a repeated line or a new line. Compare with a centered window and additional edge context at the same cap. Never grade a later edit as evidence that the agent needed the preview to make it.

## [Results](trials/history/result.json)

**Retire recurrence.** With history reset between sessions, the shipped preview and all three interior selectors showed zero of six complete anchors. More edge context showed one. No evidence supports a paid study.

I initially treated the build and repair logs as separate histories. The archive's `events.jsonl` actually concatenates three sessions. All 216 tool calls in `repair-events.jsonl` already occur there. The [frozen plan](trials/history/plan.json) therefore overcounts repair. The twelve task IDs retain the original assignment order for audit only.

| Preview | Main log | Separate repair log (duplicates) | Unique text and anchor | Within one session |
| --- | ---: | ---: | ---: | ---: |
| Shipped | 0/7 | 0/5 | 0/7 | 0/6 |
| Repeat | 0/7 | 0/5 | 0/7 | 0/6 |
| Novel | 0/7 | 0/5 | 0/7 | 0/6 |
| Center | 0/7 | 0/5 | 0/7 | 0/6 |
| Edge | 1/7 | 1/5 | 1/7 | 1/6 |

The last column is the more useful estimate. We reselected labels and reset the twelve-result working set at every session boundary. Of 240 successful numeric range commands after the first 100 turns, 37 reached the storage threshold. Eleven hunks from seven successful edits matched six of these results. Multiple ranges, fragments and reused lines make source attribution uncertain. The command must contain the path as a substring, so a hit does not prove which file supplied a line.

The audit also shows why the idea had little room to work. Of the seven unique original examples only one anchor had a distinctive line seen in the recent history, one exceeded the entire extra byte allowance, and choosing a novel line gave the exact same preview as centering on all seven. A matching old block could still be an unnecessary duplicate. No conclusions about actual agent costs or reliability follow from this replay.

## Reproduce

Download the public `pg17-sysver-profiled-transcript.zip` asset from the release above outside the checkout. Set `archive` to that file. From the root with Node 24 and `unzip` on PATH, run the following.

```sh
study=research/interventions/shell-range-map
node "$study/check.mjs"
node "$study/analyze.mjs"
node "$study/analyze.mjs" --verify "$archive"
```

The verifier checks the archive digest and streams the recorded events without unpacking files. The shipped transform uses its relative path and the captured text as input. This leaves more spare space than a longer host path would. Extra bytes are in task order. The support table rows cover deleted lines and all anchors at 25 turns, then the same pair without a turn limit and finally full raw blocks. Columns count hunks, usable hunks, matches, distinct edit calls and distinct pages. The final matching pass normalizes line endings and enforces full line boundaries. No provider calls or runtime changes.
