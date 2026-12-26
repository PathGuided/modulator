# Can completion length flag an unreliable answer?

**Retrospective analysis.** The [five tool comparisons](../../../../trials/tool-comparisons.md) supply 400 OpenRouter calls on Meta Muse Ember 1.1 and Tencent HY4.1 Flash. Each model has ten combinations of task family and arm. Within each combination, eight pilot completions set the threshold and twelve different replication completions supply observations. There was one draw per task and arm. Reusing the original $0.17255 of calls cost nothing extra.

NIST describes [estimating control limits from historical data](https://www.itl.nist.gov/div898/handbook/pmc/section1/pmc12.htm). The [replay](replay.mjs) explores whether two simple upper limits on output tokens could trigger review of answers likely to miss the task. The limits are the pilot maximum and the pilot mean plus three sample standard deviations. Each rule flags lengths strictly above its limit. Silence flags nothing.

| Model | Replication misses | Maximum, misses flagged | Maximum, passes flagged | Three deviations, misses flagged | Three deviations, passes flagged |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ember | 2/120 | 0 | 4 | 0 | 2 |
| Flash | 1/120 | 0 | 4 | 0 | 1 |

**Hold both routes.** Neither rule caught any of the three misses. Four of ten Flash limits for each rule were at least the 8,000-token cap, making a flag impossible in those groups. These analyses share observations and were chosen after seeing the original results. The few misses, short baselines, censored output and changing tasks prevent estimating a stable process or a general false alarm rate.

This proxy measures length at the end of a call. It cannot detect a stalled repair in progress. A future trial should collect successive check outcomes and progress toward fixing the same requirement on comparable tasks. Measure how often an alert interrupts productive work as well as how often it precedes a failure. The existing logs cannot tell whether acting on an alert would help.
