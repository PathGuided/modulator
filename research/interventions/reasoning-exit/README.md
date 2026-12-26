# When does less reasoning improve TypeScript repair?

**Hold both routes.** HY4.1 Flash finished far more repairs with reasoning off. Some completed changes damaged correct types. Letting the model explicitly keep the original did not fix that problem.

## Same prompt and allowance

HY exhausted its response allowance on 54 of 56 [earlier calls](../consumer-triage/README.md). Under a fixed allowance, time spent reasoning can leave insufficient room for the final declaration. The [new study](trials/types/plan.json) changes reasoning effort while keeping the direct review prompt, output format and 1,536-token limit fixed. Both settings get fresh draws. Only HY and DeepSeek support disabling reasoning among the pinned routes.

| Route | Low / 28 | Off / 28 | Cutoffs, low → off | Escalate on local failure / 28 | Correct drafts preserved by escalation / 10 |
| --- | ---: | ---: | ---: | ---: | ---: |
| HY4.1 Flash | 3 | 24 | 25 → 0 | 24 | 8 |
| DeepSeek V4.1 Flash 1214 | 22 | 20 | 5 → 1 | 25 | 9 |

The [escalation replay](trials/types/result.json) uses the low-effort answer only when the off answer was missing, failed the type-only filter or failed visible compilation. It charges both calls on those projects. The matched random estimate replaces as many answers at random. Missing submissions always fail.

On HY the model bill fell from $0.005984 to $0.000322 with reasoning off. Both escalations hit the cap. On DeepSeek escalation improved acceptance at about one third of the cost per pass of low reasoning. It still lost the flight-seat project because a local check cannot see every external caller. A [supplementary audit](trials/types/sensitivity.json) of 14 submitted modules using [stronger consumer tests](../consumer-triage/sensitivity.mjs) changed no grade.

## Does an explicit KEEP option help?

The [factorial study](trials/retention/plan.json) crosses the two reasoning settings with a full rewrite or permission to return KEEP. It uses 12 [different projects](../incremental-types/README.md) with [strengthened checks](../incremental-types/sensitivity.mjs) from the start. Every local draft compiles. Six need a change and six already forbid unintended combinations. The response allowance remains 1,536 tokens in every cell.

| Route | Low, full | Off, full | Low, KEEP allowed | Off, KEEP allowed |
| --- | ---: | ---: | ---: | ---: |
| HY | 2 | 7 | 3 | 5 |
| DeepSeek | 8 | 9 | 6 | 7 |

The [results](trials/retention/result.json) show that with reasoning off and KEEP allowed, each model passed only one of six originally correct projects. Neither returned an unchanged module. A compiling output can erase a restriction on a stored object. The [follow-up](../constraint-loss/README.md) tests whether the host can observe that change itself.

These are short synthetic declaration edits with one response per condition. The route choice was motivated by earlier cutoffs. No defaults changed. Run `node replay.mjs` from this directory for both scorecards. The normalized review records support scoring and cost checks. They omit raw code.
