# Can an irrelevant change tell us where to audit?

**Nominate disagreement followed by confidence for a fresh comparison.** The combined ranking sent all nine wrong verdicts to audit using 44 slots. In a separate replay where only the original answers could be audited, it missed one false approval. The extra model call needed to obtain a partner could outweigh the benefit.

The [source study](../../../decision-sensitivity/README.md) asked a model to review a proposed index. Changing an example in the reminder from a note to an asset should leave the verdict unchanged. The saved file and proposed patch stay fixed. A disagreement tells us one of two completed binary verdicts must be wrong. Agreement gives no such assurance.

## Fixed comparison

This [retrospective protocol](protocol.md) uses the same four pinned routes, two delivery formats and capacity as the [confidence audit](../quarter/history.md). For each model and format, inspect one quarter of eligible verdicts rounded down. Both members of a disagreeing pair go to the front. Within each group take lower confidence first. Count one slot per verdict. Average residual ties uniformly.

The [192 source calls](../../../decision-sensitivity/trials/asset-review/observations.json) include 12 HY4.1 cutoffs, leaving 180 verdicts. The [replay](../../reminder.mjs) compares all methods on the same queues. The intervals below cover all ways of resolving ties. False approvals are a subset of errors in the same audit.

| Order | Expected errors out of 9 | Range | Expected false approvals out of 7 | Range |
| --- | ---: | ---: | ---: | ---: |
| Random | 2.25 | 0–9 | 1.75 | 0–7 |
| Low confidence | 4.72 | 4–7 | 4.13 | 4–5 |
| Disagreement, random ties | 7.36 | 7–9 | 5.36 | 5–7 |
| Disagreement, then low confidence | 9 | 9–9 | 7 | 7–7 |

| Model | Slots | Errors | Low confidence | Combined |
| --- | ---: | ---: | ---: | ---: |
| Ember 1.1 | 12 | 4 | 3.13 | 4 |
| HY4.1 Flash | 8 | 0 | 0 | 0 |
| DeepSeek V4.1 Flash 1214 | 12 | 2 | 0.31 | 2 |
| Mistral 5 Nano | 12 | 3 | 1.29 | 3 |

Seven disagreeing pairs put 14 verdicts at the front. Ember approved an incomplete sprite index on both versions of the reminder at 92% confidence. Its two agreeing mistakes still entered the audit because their confidence ranked low enough among the remaining answers. The combined rule met the ten percentage point recall improvement threshold with no loss on any route. HY had no completed errors to detect.

## What if only the original answer matters?

This exploratory check makes only one side eligible and uses the other as a signal. Each direction has 96 original calls and 96 partner calls. The two directions reuse the same observations.

| Original example | Eligible | Slots | Errors | Low confidence | Combined | Partner cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Note | 92 | 22 | 3 | 3 | 3 | $0.00705 |
| Asset | 88 | 22 | 6 | 1.45 | 5 | $0.00636 |

With asset examples, the combined rule found three of four false approvals. A real reviewer starting with a single answer would have to fund the extra calls or use a cheaper signal. The archived pairs cost $0.0134132752 in total. This replay incurred no new charges.

All errors came from two related families with copied guidance labels. The original outcomes were public when the comparison was designed. Repeated sampling alone could change a verdict. A prospective test should compare the edited reminder with an identical second call and with directly spending the same budget on independent review. Measure actual repairs and total charges before using the rule to skip any check.

Run `node reminder.mjs --check` in the intervention directory to verify the [evidence](evidence.json), reproduce the original grades and match the confidence and random baselines by model.
