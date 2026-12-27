# Will a cache hit survive an interrupted repair?

Short-gap measurements in the [resume-prefix study](https://github.com/PathGuided/modulator/pull/730) recovered previously cached input for DeepSeek across six clean or already-dirty continuations. A second request was cheaper each time. Those responses never affected the projects. One additional turn or a missed repair could wipe out the saving.

## Transfer gate

1. Use the same late binding as the [harness](../../../src/harness/session.mjs) experiment, replacing only the per-run transcript filename with a quoted shell reference. Bind the filename per command with the export flag removed in [runBash](../../../src/harness/bash.mjs). The resumed run gets its own transcript. Keep the actual project state, system instructions and tool declarations visible.
2. The trigger is an active build with Bash and a new run directory after a prior saved turn. Only test DeepSeek on the route where both the uninterrupted control and short continuations exhibited reuse. Mistral's uninterrupted controls had zero observed hits. Reserve any runtime recommendation for separate compatibility testing.
3. Start with an ordinary routing catalog read. Record a live builder request, dispatch its real tool calls, pause for one minute, then let the builder finish using the saved history. Compare with a paired uninterrupted task. Keep workspace contents, permitted inputs, tools and grading fixed within each pair. Restrict edits to JSON data and command execution to trusted literal operations. A scripted reviewer leaves final behavior to an independent matrix.
4. Expect higher reported cache reuse on the first continued request without losing any accepted repairs. The delay can erase cache entries. Different first actions can alter Git state or the length of the continuation. Measure useful completion, time, reported cache reads and the complete provider bill separately. Do not infer a whole-build saving from one request.

## Advance to a safer implementation study

DeepSeek V4.1 Flash passed the service grade in all four builds. Each first response requested three reads. Only outbound paused. Its stable reference preserved the system message on resume and the provider reported 3,712 cached input tokens. Stock changed the system message and reported zero. On returns, both second requests reused 3,712 tokens.

| Task | Reference | Service | Joint mark | Calls | Gap seconds | Second USD | Full USD | Wall seconds |
|---|---|---|---|---:|---:|---:|---:|---:|
| returns | Stock | Pass | P | 7 | 0.009 | 0.000073469 | 0.000561060 | 15.46 |
| returns | Local | Pass | P | 13 | 0.016 | 0.000130236 | 0.000735399 | 22.09 |
| outbound | Stock | Pass | F | 16 | 65.010 | 0.000297119 | 0.000983222 | 110.84 |
| outbound | Local | Pass | P | 14 | 60.627 | 0.000102237 | 0.000738212 | 82.32 |

Each row covers one live build starting after scripted reads. Wall time includes the pause, local harness work and final scripted review. The joint grade requires a reviewed correct build plus cached input on the next request equal to at least 60% of the first prompt. Stock lost that cache criterion on outbound. Both services kept the manual overrides and passed every supported SKU. The initial request on each arm used the same serialized tools and context after normalizing the advertised reference. Later model actions were free to differ.

On outbound, the second request cost 65.6% less and the complete bill fell 24.9%. On returns, the local arm took six more calls and cost 31.1% more. Across both tasks the full bill fell just 4.6%. Stock cost $0.001544282 for two accepted services and local cost $0.001473610. Total provider charges across 50 calls were $0.003017893. The repeated prompt effect is consistent with the earlier replays. One delayed pair cannot separate whole-build effects from variation in model actions.

Use care with timing. The host was under memory pressure and the process received lower CPU priority during the first pause. No speed recommendation follows. These were isolated fixtures with a clean environment. The experiment deliberately retains the original binding for comparison. Its environment assignment can affect shell startup, including visibility to child processes before the export flag is cleared. Keep it out of defaults. Test [explicit access and fallback on conflicting shell settings](https://github.com/PathGuided/modulator/pull/733) next.

## Reproduce from the repository root

Use Node 24.9 and Pi 1.10.0 with 70e8804a available in Git history. The host checks the session and Bash sources by digest. The other modules come from the checkout. The preflight validates reference configurations, five mutations on each task, denial of source writes, uninterrupted and resumed native repairs, and the expected message difference. The complete mock schedule also exercised both one-minute pauses before the paid run.

```sh
D=research/interventions/delayed-prefix
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/score.mjs"
```

For a paid rerun only, provide OPENROUTER_API_KEY in an otherwise clean environment, an external TMPDIR and a fresh external ledger path to run.mjs. Pass that path to score.mjs to check pins and reconcile charges. Keep the ledger private.
