# Which errors reach a limited audit?

**Retrospective decision — hold.** Reviewing the least confident quarter of patch verdicts found 4.72 of nine mistakes in expectation, compared with 2.25 for random auditing. The advantage reversed for DeepSeek. Even the best tie resolution missed at least two false accepts. Confidence alone cannot clear the other responses for use.

The [policy](protocol.md) was fixed after the original findings were public and before this replay. No thresholds were fitted to the observations. Each workload, model and delivery format got its own queue of n eligible answers and floor(n / 4) slots. The comparator sampled that many from the same queue uniformly without replacement.

## Errors entering the audit

The [source studies](../../../source-twins/README.md) asked how confident the model was about the origin of a line. Only wrong sources count here, regardless of proposed action. The [review study](../../../decision-sensitivity/README.md) asked about accepting or rejecting a proposed asset patch. Wrong verdicts count there. The false accept row describes the same audit of verdicts, without any extra slots.

| Question | Eligible | Slots | Errors | Random | Lowest confidence | Range across ties |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Source of approval | 141 | 35 | 23 | 5.61 | 5.87 | 4–8 |
| Source of inventory line | 124 | 29 | 11 | 2.46 | 3.57 | 3–5 |
| Source with balanced block lengths | 101 | 21 | 19 | 4.40 | 4.80 | 3–7 |
| Patch verdict | 180 | 44 | 9 | 2.25 | 4.72 | 4–7 |
| False accepts among those verdicts | 180 | 44 | 7 | 1.75 | 4.13 | 4–5 |

Random and ranked columns show expected counts. For example, if two slots remain for five tied decisions containing one error, the error enters with probability 2/5. The range shows possible totals under different choices among tied answers. It is not a confidence interval.

Only the first inventory study cleared the ten percentage point gain in recall without a loss on any model. Its gain was 10.1 points. On the follow-up that balanced which source was longer, the gain was 2.1 points. Other details also changed, so this comparison cannot isolate length.

## Why review results differ by model

| Review route | Errors | Random | Lowest confidence | Range across ties |
| --- | ---: | ---: | ---: | ---: |
| Muse Ember 1.1 | 4 | 1.00 | 3.13 | 3–4 |
| HY4.1 Flash | 0 | 0 | 0 | 0 |
| DeepSeek V4.1 Flash 1214 | 2 | 0.50 | 0.31 | 0–1 |
| Mistral 5 Nano | 3 | 0.75 | 1.29 | 1–2 |

Eight of nine mistakes carried at least 90% confidence. Ranking can still locate a 95% mistake among answers rated 100%. Ember accounts for most of the gain. Flash supplied no wrong verdicts to locate and had 12 cutoffs. The [saved breakdown](evidence.json) reports each route for all four workloads.

The 624 original OpenRouter calls cost $0.0639620795. They used Meta, Tencent, Pareto Inference and Mistral respectively, one draw per assignment. We excluded 77 cutoffs and one unknown source. The separate asset editing task supplied no confidence estimate. The replay used no additional calls. It validates records against earlier scorecards and cannot regrade discarded text.

The prompts share task families and some intentionally omit source information. A selection does not prove an auditor would repair a mistake. Before changing any default, test Ember on new patch families, keep the same capacity and count real corrections and regressions after review.

Run `node research/interventions/verifier-abstention/replay.mjs --check` from the repository root to verify the [replay](../../replay.mjs).
