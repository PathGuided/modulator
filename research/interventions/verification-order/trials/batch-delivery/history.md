# A faster first failure stays inside the batch

**Decision.** Drop a paid comparison of execution order alone for earlier feedback in `modulator-harness`. Even if the host knew which independent command would fail, it would still deliver the failure to the builder only after both checks. This is a feasibility result. No model profile changed.

## How often could the order change?

We replayed the [public development pilot](../../../../../docs/evaluation/independent-pilot.md) at revision `0a1c5fde`. Its saved Pi events cover two JavaScript tasks once per setup, eight builds in all, using the historical `opencode-go/hy4-flash` route. The reported cost across these builds was $0.017558. This analysis incurred $0 in new charges.

Each row counts completed tool turns from the two builds in that setup. We count calls in `turn_end.toolResults`. Even a pair of unrelated shell commands counts toward the upper bound, since a pair of independent test commands requires at least two shell calls. Shell expressions joined inside one command stay intact.

| Setup | Tool turns | Multiple calls | Any bash | At least two bash |
| --- | ---: | ---: | ---: | ---: |
| Stock Pi | 16 | 1 | 9 | 0 |
| Static guidance | 14 | 3 | 8 | 0 |
| Rules only | 22 | 2 | 10 | 0 |
| Default pack | 18 | 3 | 9 | 0 |

None of the nine multi-call turns offered a pair. Six of eight original builds passed. There was no treatment on these builds, so no paired gains or losses to score. This small Pi pilot cannot establish batch frequency in the headless harness or on current providers.

## Would the builder see an earlier failure?

In [the headless session loop](../../../../../src/harness/session.mjs), `runCalls` awaits each tool in sequence and appends the results to the conversation together. The builder gets its next request after the batch. For independent checks of fixed durations A and B, the wait for both is A + B in either order. This says nothing about order effects on caches, output interpretation, or tools that share state.

[The probe](../../check.mjs) verified delivery in 48 scripted build sessions at `46d8f519`. Each of the three modes (active, silent and off) ran both orders with both delivery schedules on four versions of a small project. Two real Node checks passed on the clean version. Dropping the order quantity, stripping a leading postal zero and introducing both bugs failed exactly the expected checks. The script asks for no edits, so the normal no-change finish refusal is expected. It measures the tool results visible before that refusal.

| Schedule | Sessions | Results at first reply opportunity | Requests after submitting the first check through seeing both |
| --- | ---: | ---: | ---: |
| Both calls in one turn | 24 | 2 | 1 |
| One call per turn | 24 | 1 | 2 |

The separate-turn control exposes a tradeoff. If the first test fails, the builder can respond before the second. If only the second fails, the split adds a request before the failure is visible. Both commands still run. These sessions repeat one fixture design. They establish when results arrive. They cannot establish savings in time or tokens.

## Next decision

Consider early return on a failure only if a larger trace sample shows frequent independent batches with substantial work after the failure. A separate study would need to record every deferred check, rerun all required checks on the final revision, and charge the extra model requests and repeated work. Include all-pass batches, wrong predictions and independent simultaneous failures. Never reorder mixed edits and checks or rewrite shell chains.

From the repository root run `node research/interventions/verification-order/check.mjs`. With the original private pilot directory available, run `node research/interventions/verification-order/analyze.mjs "$PILOT"` to recount the first table. The scripts make no provider requests.
