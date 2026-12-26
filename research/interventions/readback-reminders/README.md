# Ask the agent to answer a reminder, and repeat it

The universal pack reminds a model to batch independent tool calls after four single-call turns, at most twice in a session. In build sessions of HY4.1 Flash and Muse Ember 1.1 about nine turns in ten still carried one call. A [micro-randomized trial](../../trials/micro-randomized.md) withheld or sent that reminder by a seeded draw at each moment it was due. The shipped text did not change the next three turns on either model (first table below). The result cannot say why: the model may not read text added to a tool result, or the moment may offer nothing to batch.

Two practices from other fields suggest a different reminder. In aviation and anaesthesia the receiver [reads an instruction back](https://doi.org/10.1136/bmjqs-2014-003096) before acting, which shows the sender whether it arrived. In pharmacology a maintenance dose repeats at an interval because the effect of one dose fades. Both are analogies. Neither is evidence about a language model, and clinical alert studies warn of the opposite risk: [each repeated alert is accepted less often](https://doi.org/10.1186/s12911-017-0430-8).

The reminder changes in two ways. Its text asks for one visible line before the next call:

> You have been making one tool call per turn. Before your next call, write one line that names every file you still need to read and every search or check you still need to run. Then send all of them together in that same turn.

It also repeats: it is sent at every trigger with six turns between reminders, where the shipped rule stops after two. The trigger (four single-call turns), the expectation (a turn with two or more calls within three turns), every other rule, the tasks and the model settings stay fixed.

The prediction is more batched turns after a reminder and, over a session, fewer turns and a lower cost with no fewer accepted builds. The line itself measures receipt: a model that writes it has read the reminder. The change could do harm in three ways. A model may send calls together that depend on each other; Pi starts the calls of one turn without waiting for the previous one, so an edit and its check can race. The line costs output in every reminded turn. A model may stop responding to a reminder it has seen many times.

## Each reminder randomized

[Record](trials/first-firings/history.md). Six private build tasks, one session per task on HY4.1 Flash and three on Ember, with the session limit raised to 60 so that one session gives many decision points. Each decision point drew one of three arms with equal chance. The table counts points followed by a batched turn within three turns.

| Model | Withheld | Shipped text | Readback text | Readback − withheld |
| --- | ---: | ---: | ---: | ---: |
| HY4.1 Flash | 1/36 | 1/32 | 3/22 | +11 points, p = 0.13 |
| Muse Ember 1.1 | 3/48 | 8/54 | 15/46 | +26 points, p = 0.001 |

The p-values come from re-drawing the arms 10,000 times. For Ember the interval that treats its 18 sessions as the unit runs from 12 to 41 points. The plan required the readback text to beat the shipped text by 10 points with p below 0.05. Ember gave +18 points with p = 0.07, so that comparison is not shown.

Ember's next message listed its pending work after 19 of 48 readback reminders and after 1 of 53 withheld ones (p below 0.001). HY4.1 Flash did so after 0 of 24. Ember reads reminders in tool results. This trial gives no sign that HY4.1 Flash does.

Ember's response faded with repetition: 11 of 26 points with at most two earlier reminders, 4 of 14 with three to five, and 0 of 6 after six or more. Withheld points late in a session follow earlier reminders, so the differences understate the effect against a session that is never reminded.

When Ember batched after a readback it sent writes, edits and checks together. Lookups were rarely left to batch. In saved sessions without Modulator, two lookups followed within three turns at 3 of 24 moments where the shipped trigger would have fired on HY4.1 Flash and at 0 of 12 on Ember.

The 24 sessions cost $0.92 on OpenRouter.

## Whole sessions with the repeating reminder

Records: [Ember plan](trials/repeated-ember/plan.json) and [result](trials/repeated-ember/result.json), [HY4.1 Flash plan](trials/repeated-hy41/plan.json) and [result](trials/repeated-hy41/result.json). The same six tasks, two sessions per task and arm on Ember. One arm ran the shipped rule, which sends at most two reminders. The other sent the readback text at every trigger, about nine times a session. The plan called the repeating reminder supported when its mean cost was at least 10% lower with at most one fewer accepted build.

| Muse Ember 1.1, 12 sessions per arm | Shipped rule | Repeating readback |
| --- | ---: | ---: |
| Cost per session | $0.0486 | $0.0424 |
| Turns with tool calls | 89.9 | 69.4 |
| Turns with two or more calls | 9.1% | 12.6% |
| Accepted builds | 6/12 | 9/12 |

Cost fell 13% and turns fell 23%, which meets the registered rule. Shuffling the arm labels within each task gives p = 0.07 for cost and p = 0.01 for turns. The repeating reminder was cheaper on five of six tasks. On the sixth, one session in each arm hit the 22-minute limit, which cuts its cost short; without that task the cost difference is 18%. The difference in accepted builds was not a registered test and is within chance (p = 0.25).

The share of batched turns rose by less than four points, too little to explain twenty fewer turns. Writing down the pending work may shorten a session by itself. This study cannot separate the two effects.

HY4.1 Flash ran one session per task and arm as a check on session noise. Cost per session was $0.0265 with the shipped rule and $0.0274 with the repeating reminder, turns were 89 and 95, and accepted builds were 2 of 6 and 3 of 6. That agrees with the first trial: HY4.1 Flash does not respond to this reminder. One session in each arm hit the time limit.

The 36 sessions cost $1.42 on OpenRouter. Other work loaded the machine during part of the run. Sessions took longer, and some grader runs had to be repeated from the saved patches.

## Next

Ember advances to a replication and HY4.1 Flash is retired for this reminder. The session study is one small batch on tasks used to develop the idea. A follow-up needs fresh tasks, the accepted-build rate as a registered outcome, and a model profile as the delivery route ([model-specific decisions](../../trials/model-profiles.md)). The variant below is the tested reminder in that format. A cap near five reminders per session matches where Ember stopped responding.

```json
{
  "id": "batch-readback",
  "version": "1",
  "formulation": "readback",
  "when": { "event": "tool_result", "detector": "single_call_streak", "params": { "min": 4 } },
  "tell": "You have been making one tool call per turn. Before your next call, write one line that names every file you still need to read and every search or check you still need to run. Then send all of them together in that same turn.",
  "limit": { "per_session": 60, "cooldown_turns": 6 }
}
```
