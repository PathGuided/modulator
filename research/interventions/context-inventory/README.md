# When is carrying the conversation more expensive than shortening it?

## Failure and evidence

The public [PG17 transcripts](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) report 214,544,256 cached input tokens across the profiled stream and 165,636,864 across vanilla. Even a cache hit has a price. The [harness](../../../src/harness/session.mjs) normally starts shortening at 80% of the model window. That protects capacity. It takes no account of the price of carrying a large prefix through further turns.

## Transfer

[Inventory lot sizing](https://ocw.mit.edu/courses/15-772j-d-lab-supply-chains-fall-2014/b0b41cc09a83ffa4cf1335ac65f5f9ab_MIT15_772JF14_Lec13.pdf#page=26) trades the cost of holding inventory against the cost of placing another order. For a conversation, a fresh prefix after compaction and the cost of requesting a note play the part of setup cost. Cached tokens carried from one turn to the next play the part of inventory. The analogy assumes steady demand. Late bursts of tool output and long-lived edit requirements can break it.

## Intervention and controls

Before each request in `src/harness/session.mjs`, compare newly accumulated context with the square root of twice the cost of resetting times recent growth divided by the cache price. Shorten earlier only after enough growth. Use the existing `compact` from `src/harness/compaction.mjs`. Hold the transcript, role, note allowance, cache assumptions, task text and compactor fixed. Compare against normal capacity scheduling and a simple fixed interval.

## Prediction and reversal

Reducing the prefix could help in long builds, especially when cached input is relatively expensive. A reset close to completion can waste its entire setup cost. A cheaper replay can also erase the exact text of a later edit. Measure both risks before considering a live trial. Frozen future commands grade information retention and never select a reset.

## Grading

Use disjoint synthetic multi-file histories to exercise cheap and expensive resets, and audit an accounting reference against missing warmup, omitted output, false retention and altered task text. Replay only published messages, without running recorded commands. A replay estimates costs and preserved evidence at fixed future actions. It cannot establish session quality or actual savings.

## Timing replay

**Retire early full compaction under all four schedules.** Earlier shortening re-priced the same turns 25–57% cheaper than capacity scheduling. It also removed at least one previously visible exact fragment for 20 to 22 of 59 eligible edit calls. The capacity control lost fragments on five calls. A later edit could still succeed by rereading, using the note or writing a different patch. No such recovery or actual failure is observed here.

| Price schedule | Capacity | Fixed interval | Inventory | Additional lost fragments vs capacity | Inventory notes |
| --- | ---: | ---: | ---: | ---: | ---: |
| DeepSeek | $0.5361 | $0.4225 | $0.4017 | 28 | 15 |
| Mistral | $1.2377 | $0.6800 | $0.5261 | 34 | 19 |
| Tencent | $0.5095 | $0.3466 | $0.3079 | 35 | 17 |
| Ember | $0.8705 | $0.6581 | $0.6217 | 28 | 17 |

Each row prices the **same** 606 archived turns in four nonoverlapping segments. The two initial builds stop at their first recorded compaction. The review and repair come from the profiled stream, counted once. The archive used another model and host. Only the initial profiled segment and repair have successful native edits. Of 202 nonblank edit fragments on successful calls, 152 appeared in text returned by earlier successful tools. Of those, 65 were at least 32 characters and appeared in only one earlier result. The capacity control lost two of these 65, the inventory schedules lost 30 to 34. The [frozen plan](trials/cost/plan.json) and [scores](trials/cost/result.json) retain the separate segments.

Apply the last observed usage plus the pending tool estimate before each decision. After a hypothetical reset subtract the difference between the original prompt and reconstructed context from later reported prompt sizes. Charge the old request for the note, add the question and note output, then charge the new prefix at the full input rate. Preserve the recorded cost of the ordinary reply under the [price snapshot](../../../docs/current-pinned-providers.md). Use a placeholder of the specified length for notes, with no assumed recovery of exact text. Exclude system and custom messages from the reconstruction. No later Git snapshot is available. Repeating with 90% of the rebuilt size or with 1,500 output tokens per note left all four decisions unchanged.

## Follow-up question

Could smaller reductions protect literal text? Combined shell commands commonly print both numbered search hits and the source itself. In the two initial builds, roughly 1.8 million characters in large successful grep-led responses looked like numbered hits. Consider shortening **only the numbered runs** in older successful search output at the same economic trigger, without removing messages. Compare against dropping whole search results, capacity scheduling and the earlier full compaction. Preserve recent turns and never substitute a search trim for mandatory capacity handling. Measure prefix reload cost. Rewriting the prefix too often could cost more than leaving it alone. Numbered matches can also be the only record of a path or symbol, even if no later edit uses one verbatim.

## Search replay

**Retire the partial rewrite too.** The [follow-up](trials/search/plan.json) uses exactly the same segments. Trimming numbered runs preserved 152/152 literal fragments under each base price scenario. Removing entire grep-led results missed eight. The [replay](trials/search/result.json) does not test whether losing numbered paths would hurt a later search or review.

| Price schedule | Capacity | Whole result | Numbered runs | Rewrites | Numbered cost excluding net rewrite surcharges and note overhead |
| --- | ---: | ---: | ---: | ---: | ---: |
| DeepSeek | $0.5361 | $0.6254 | $0.7172 | 8 | $0.5678 |
| Mistral | $1.2377 | $1.3228 | $1.4934 | 10 | $1.3722 |
| Tencent | $0.5095 | $0.5877 | $0.6475 | 9 | $0.5458 |
| Ember | $0.8705 | $1.0539 | $1.0952 | 8 | $0.9231 |

The last column removes the net surcharge for each rewrite and the overhead of each full reset. At a trim this restores the original input charge for that turn, including the removed rows. The adjusted cost remains above the capacity control. Shortening the prefix delayed or prevented much deeper normal compactions. Stock reset once in each initial build. With numbered trimming only Tencent still reached one of those resets. Deducting search rows from the context without modeling the next capacity decision would overstate the benefit.

## Replay offline

Use Node 24 and Git. From the repository root, set `DATA` to the directory containing both original `pg17-sysver-{profiled,vanilla}-transcript.zip` assets from the linked release. The reader checks archive digests, ignores embedded copies of review and repair and never executes commands from the transcripts.

```sh
D=research/interventions/context-inventory
node "$D/check.mjs"
for study in cost search; do
  node "$D/analyze.mjs" "$study"
  node "$D/analyze.mjs" "$study" "$DATA"
done
```

The first analysis checks the saved decisions. The archive replay also prints reconstructed scores and panels on its first line. Each panel is ordered by the tasks then the arms of its own plan. The USD field in the framework is zero, since replay itself makes no requests. The modeled costs appear under `panels`. The marks combine proximity to the cheapest same-segment schedule and preservation of **all** eligible literal text. A failed mark is not a failed build.
