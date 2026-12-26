# After finding a wrong review, should we check a similar one next?

**Hold on all four models.** Feedback helped on Mistral 5 Nano, where it brought 10.17 expected errors to audit in twelve slots, up from 8 when selecting by confidence. Simply staying with the same proposed patch regardless of the last audit found 9.5. The additional 0.67 from feedback fell short of the [registered](trials/neighbors/plan.json) one-error gain over each control. The other three models tied confidence ranking.

## Why cluster around a finding?

In ecological surveys, finding a rare species at one site can trigger sampling nearby. We borrowed this part of adaptive cluster sampling for review queues. The question is whether an auditor who confirms a wrong verdict should spend the next slot on another verdict about the same proposed patch. The underlying file and guidance can differ.

The [original study](../verdict-controls/README.md) used the other three calls to flag mistakes on the original prompt. This retrospective replay treats each condition as its own queue. Original, repeat, changed guidance and changed file are four separate batches per model. Each has twelve distinct prompts and three proposed lists of assets to add. A verdict never competes with an identical prompt. No feedback crosses batches.

Each policy gets exactly one quarter of the valid verdicts in a batch, rounded down. An audit reveals whether that verdict was wrong. The next choice can use only that feedback, the proposed asset lists and reported confidence. Sampling is without replacement. The [scorer](sample.mjs) enumerates every random draw and tied choice with its probability. Fractional counts are expectations over choices on fixed replies.

- **Uniform** draws randomly. **Random expansion** draws randomly within the previous neighborhood after an error.
- **Confidence** takes the lowest confidence first. **Blind clustering** takes the lowest confidence within the previous neighborhood regardless of the audit result.
- **Adaptive** takes the lowest confidence within the previous neighborhood only after an error. A correct verdict returns the next choice to global confidence ranking.

Every policy starts globally and falls back to the global pool if a neighborhood is empty.

## How many errors reached an audit?

Each row sums four separate batches. All columns use the same number of slots within a row. An error can be a false approval or a false rejection.

| Model | Errors / valid | Slots | Uniform | Random expansion | Confidence | Blind clustering | Adaptive |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ember 1.1 | 13/48 | 12 | 3.25 | 3.30 | 5.50 | 6.06 | 5.50 |
| HY4.1 Flash | 2/29 | 5 | 0.39 | 0.39 | 1.33 | 1.33 | 1.33 |
| DeepSeek V4.1 Flash 1214 | 7/46 | 10 | 1.55 | 1.47 | 2.00 | 0.83 | 2.00 |
| Mistral 5 Nano | 16/48 | 12 | 4.00 | 4.70 | 8.00 | 9.50 | 10.17 |

| Model | False approvals | Reached by confidence | Reached by blind clustering | Reached by adaptive | Adaptive slots on correct verdicts |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ember 1.1 | 12 | 4.50 | 6.06 | 4.50 | 6.50 |
| HY4.1 Flash | 2 | 1.33 | 1.33 | 1.33 | 3.67 |
| DeepSeek V4.1 Flash 1214 | 4 | 0 | 0.17 | 0 | 8.00 |
| Mistral 5 Nano | 12 | 7.00 | 6.83 | 7.50 | 1.83 |

DeepSeek illustrates the risk of counting both kinds of error together. Confidence and adaptive sampling each reached two incorrect rejections and missed every false approval. HY had 19 cutoffs and DeepSeek had two. No verdict was malformed. Cutoffs yielded nothing to audit and cannot be treated as approvals. HY had only one batch with enough slots to act on feedback.

### What changed on Nano?

In the original batch three verdicts tied for lowest confidence at 95%. Two were wrong sprite reviews and one was a correct theme review. Starting with either sprite led to three sprite errors. Starting with the theme led to two sprite errors. Adaptive sampling therefore found 8/3 errors in expectation, compared with two by confidence. Both policies found two false approvals. The extra detection was a false rejection.

Nano gave wrong verdicts on three of four sprite decisions in every batch. This concentration helps explain why the blind control was competitive. All four batches reuse the same prompt set in different assignments. They supply repeated calls on known difficult cases, so this comparison cannot establish that the effect transfers to fresh proposals.

## Limits and replay

The [scorecard](trials/neighbors/result.json) gives a batch a pass for beating uniform yield without losing false approval detections. The stricter model decision requires one extra expected error above each of uniform, confidence and blind clustering, no decrease in false approvals detected against any of them and at least one expected opportunity to use feedback. An opportunity means an audit found an error with a slot left and a remaining neighbor.

The [192 source calls](../verdict-controls/trials/patch/observations.json) cost $0.0158946059 once. This replay incurred no additional charges. It assumes immediate and accurate audit feedback. It measures cases reaching review, without evidence that anyone corrected them or that audits cost the same. A follow-up needs independent batches with varied error concentration and measured adjudication cost.

From this directory run `node check.mjs` for controlled feedback, tie and capacity examples and `node sample.mjs --check` to regrade the source verdicts, verify the scorecard and print model totals.
