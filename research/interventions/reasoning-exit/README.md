# When does less reasoning help a coding agent?

**Replicate low reasoning with shorter review prompts on HY and DeepSeek.** Earlier trials also support replicating minimal reasoning on Ember for both workloads and on Nano for declaration edits at 1,536 tokens. See the [model and task report](../../trials/effort.md).

## Can a shorter prompt pay for more reasoning?

Partially. Low reasoning alone reached 18/18 on HY and DeepSeek. Removing predictions already satisfied by the implementation preserved both scores. It saved 3,572 of the extra 15,574 tokens on HY (23%) and 2,304 of the extra 3,558 on DeepSeek (65%). Both combinations still cost more than the original. The [registered rule](trials/combined/plan.json) allows that increase for a meaningful quality gain.

The [four-arm comparison](trials/combined/result.json) starts with all six examples at the lowest supported effort. The two single changes are low reasoning and showing only the three disagreements. The last three columns compare both changes together against the original. Dollar and time differences are means per review.

| Route | Original | Low alone | Filter alone | Both | Net tokens over 18 | Extra USD | Extra seconds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| HY4.1 Flash | 3 | 18 | 8 | 18 | +12,002 | +0.00009875 | +4.42 |
| DeepSeek V4.1 Flash 1214 | 2 | 18 | 3 | 18 | +1,254 | +0.00001844 | +0.86 |
| Ember 1.1 | 18 | 18 | 18 | 18 | +3,063 | +0.00007163 | +0.39 |
| Mistral 5 Nano | 18 | 17 | 14 | 11 | −3,660 | −0.00002091 | −0.44 |

HY corrected 15 wrong verdicts. DeepSeek corrected 11 and recovered five invalid responses. Those five long responses inflate the original token count. As a post hoc sensitivity check, the 13 reviews with valid original replies used 2,575 tokens originally, 6,695 with low reasoning and 5,249 with both changes. That gives a 35% offset on this selected subset. All 18 count toward the decision. Ember already passed every review. Nano saved tokens but missed seven faulty implementations that the original caught. Hold the combination on those two routes.

Nine new contracts contributed one clean and one faulty review each. The 288 calls cost $0.02384. The response cap was 1,536 tokens throughout. Timing includes network and concurrent provider load, excluding setup and grading. The examples were constructed and each condition had one draw. The paired intervals treat the two implementations of a contract as separate tasks even though they share inputs. Replication should use natural proposals and measure whole sessions.

## Comparing tasks at the same allowance

The [declaration study](trials/declarations/result.json) repeats [twelve public type edits](../constraint-loss/README.md) without the veto. The [review study](trials/contracts/result.json) repeats [twelve historical reviews](../test-recognition/README.md#historical-transfer) with only disagreeing examples. Each compares low reasoning against the lowest supported effort. Both requested 1,536 tokens at temperature 0.3. We randomized calls within model and trial, held the user message fixed within each pair and charged every attempt.

The [larger allowance study](trials/headroom/result.json) repeats the declaration comparison at 3,072 tokens on the two routes that recovered every cutoff. Nano passed every task at both settings there. Its minimal calls used 9,864 reported reasoning tokens in total against 8,504 for low. A lower requested level can consume more tokens.

Run `node research/interventions/reasoning-exit/replay.mjs` from the repository root to check all six scorecards. Replay reconstructs requests, checks normalized compiler outcomes and regrades retained review digits for the four most recent trials. Raw source replies are omitted.

## Earlier studies on routes supporting reasoning off

**Hold both routes.** HY4.1 Flash finished far more repairs with reasoning off. Some completed changes damaged correct types. Letting the model explicitly keep the original did not fix that problem.

### Same prompt and allowance

HY exhausted its response allowance on 54 of 56 [earlier calls](../consumer-triage/README.md). Under a fixed allowance, time spent reasoning can leave insufficient room for the final declaration. The [new study](trials/types/plan.json) changes reasoning effort while keeping the direct review prompt, output format and 1,536-token limit fixed. Both settings get fresh draws. Only HY and DeepSeek support disabling reasoning among the pinned routes.

| Route | Low / 28 | Off / 28 | Cutoffs, low → off | Escalate on local failure / 28 | Correct drafts preserved by escalation / 10 |
| --- | ---: | ---: | ---: | ---: | ---: |
| HY4.1 Flash | 3 | 24 | 25 → 0 | 24 | 8 |
| DeepSeek V4.1 Flash 1214 | 22 | 20 | 5 → 1 | 25 | 9 |

The [escalation replay](trials/types/result.json) uses the low-effort answer only when the off answer was missing, failed the type-only filter or failed visible compilation. It charges both calls on those projects. The matched random estimate replaces as many answers at random. Missing submissions always fail.

On HY the model bill fell from $0.005984 to $0.000322 with reasoning off. Both escalations hit the cap. On DeepSeek escalation improved acceptance at about one third of the cost per pass of low reasoning. It still lost the flight-seat project because a local check cannot see every external caller. A [supplementary audit](trials/types/sensitivity.json) of 14 submitted modules using [stronger consumer tests](../consumer-triage/sensitivity.mjs) changed no grade.

### Does an explicit KEEP option help?

The [factorial study](trials/retention/plan.json) crosses the two reasoning settings with a full rewrite or permission to return KEEP. It uses 12 [different projects](../incremental-types/README.md) with [strengthened checks](../incremental-types/sensitivity.mjs) from the start. Every local draft compiles. Six need a change and six already forbid unintended combinations. The response allowance remains 1,536 tokens in every cell.

| Route | Low, full | Off, full | Low, KEEP allowed | Off, KEEP allowed |
| --- | ---: | ---: | ---: | ---: |
| HY | 2 | 7 | 3 | 5 |
| DeepSeek | 8 | 9 | 6 | 7 |

The [results](trials/retention/result.json) show that with reasoning off and KEEP allowed, each model passed only one of six originally correct projects. Neither returned an unchanged module. A compiling output can erase a restriction on a stored object. The [follow-up](../constraint-loss/README.md) tests whether the host can observe that change itself.

These are short synthetic declaration edits with one response per condition. The route choice was motivated by earlier cutoffs. No defaults changed.
