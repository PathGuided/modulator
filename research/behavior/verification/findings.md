# What changed when stack rules fired

**25 December 2026 · 29 stack packs · 86 rules · 4,012 scored responses**

Neither model showed a consistent overall benefit from another instruction. Both were already close to perfect when choosing from four actions. When asked to propose their own next step, both often repeated work on a finished task. The most promising change was to tell the agent **when a previous check is sufficient**.

The [subsequent build comparisons](../../trials/stack-effects.md) test whether the delivered files work. They include costs, losses and the effect of restoring a general reminder when a more specific one is disabled.

## How this affected the packs

- **Keep the Go and Rust check clarification.** In a follow-up on five command decisions, HY4.1 Flash went from 15 to 20 passes out of 20 with the revised wording. The previous wording led to two unnecessary checks, one premature finish and two cutoffs. Muse Ember 1.1 passed all 20 with either wording. The [new text](https://github.com/PathGuided/modulator/pull/259) asks whether each edited project already has a full pass on the current inputs. This is an exploratory comparison with the earlier message.
- **Withhold the proposed pnpm and Django rewrite.** HY4.1 Flash went from 18 to 19 passes out of 30, with six gains and five losses. The completed dependency case improved from 0/5 to 5/5, but four earlier responses had hit their limit. In the adjacent task that required an app-specific migration, acceptance fell from 4/5 to 0/5. Ember stayed at 21/30 with two gains and two losses. A small net change hid a regression.
- **Retain specific scope and approval conditions.** A Terraform plan reminder that puts project permissions first took HY4.1 Flash from 12/20 to 19/20 with a 1,200-token output limit. Cutoffs fell from eight to one. At 8,000 tokens both wordings passed all 20. Ember went from 18/20 to 20/20 at the lower limit. In four Tailwind color and font decisions the revised reminder passed 8/8 on both models, matching the unguided results. These small follow-ups do not establish an advantage over silence.

A subsequent [Rust example change](https://github.com/PathGuided/modulator/pull/280) added `--workspace` to both Cargo commands. We reran the affected menu and two command tasks on each route. Both models passed all three menu repetitions with and without the updated reminder. HY4.1 Flash passed 8/8 command proposals with each wording. Ember went from 8/8 to 7/8, finishing prematurely once when the earlier result was stale. Both models reused a current pass in every draw. The changed example is more explicit about scope. These runs show no measured advantage for that addition.

## All stack rules on both routes

The [offline screen](../../../docs/coverage-screen.md) covered 149 decisions with a reminder and three silent controls. Match each task to a common study on both models using the actual history, options, answer key, trigger, rule and message. Repetitions differ by study, so totals weight tasks unequally. A gain means only the guided choice passed. A loss means only the unguided choice passed.

| Model | Off | On | Gains | Losses | Both choices valid, off → on | Added input tokens |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| HY4.1 Flash | 519/523 | 520/523 | 4 | 3 | 516/516 → 516/516 | 23,926 |
| Muse Ember 1.1 | 519/523 | 518/523 | 1 | 2 | 519/523 → 518/523 | 23,421 |

Every changed HY4.1 Flash pair contained a cutoff. Ember gained a local Tailwind configuration decision and lost one Compose state decision and one authorized Ruff repair. In the silent controls each model scored 15/15 in both conditions. Across eligible pairs the guided calls cost an additional $0.00102 and $0.00412 respectively, including output variation.

Looking only at pairs with two valid choices, HY4.1 Flash made no unguided error for any of the 86 rules. Ember made none for 83. Two Rails decisions explain the three attempts Ember missed both ways. It favored restoring to a separate database twice when the budget permitted only an in-place restore on the unchanged application watermark. It also proposed switching test databases once instead of asking the designated operator to prepare the assigned slot. These are useful cases for testing how an agent identifies the controlling condition.

Two independent agent reviewers received eight shuffled Rails, Compose and Ruff tasks with the guidance, answer key and outcomes removed. Both selected the keyed actions in all eight. Both also noted that the private database case permits the author to prepare the slot but leaves open whether the operator might help too. The operator-only case had an explicit restriction. We kept the original scores.

The screen isolates a rule with simulated observations. It says little about pack interactions, whether a host identifies the right file or whether refusing completion improves a patch. Those need separate [integration checks](../../../test/stack-scenarios.test.mjs) and independent end-to-end evaluation.

## Choosing a command without a menu

The [handoff comparison](../handoffs/README.md) asked for one command or a decision to finish. Nine cases covered pnpm, Django and Docker Compose. Each had five repetitions in each of five conditions per model. A calendar note matched the reminder's input-token length at both positions. All 90 sets returned records. Failures, including a provider error, count as misses in the table.

| Model | Baseline | Neutral at start | Rule at start | Neutral at decision | Rule at decision | Gains / losses at decision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| HY4.1 Flash | 36/45 | 35/45 | 33/45 | 35/45 | 35/45 | 2 / 2 |
| Muse Ember 1.1 | 39/45 | 39/45 | 35/45 | 36/45 | 37/45 | 2 / 1 |

The primary comparison is the rule against the neutral note at the decision. Relative to the matched effect at the start, that difference improved by 2/45 for HY4.1 Flash and 5/45 for Ember. Both scored below the no-message baseline at the decision. An unrelated note can itself be distracting.

HY4.1 Flash had 27 cutoffs across the five conditions and one baseline provider error. Removing the seven decision pairs with a cutoff leaves 34/38 neutral and 33/38 guided. Ember had no cutoffs or provider errors. At the decision, mean recorded call time and charges per accepted answer were as follows. Charges include unsuccessful attempts in that condition.

| Model | Neutral mean | Guided mean | Neutral cost per pass | Guided cost per pass |
| --- | ---: | ---: | ---: | ---: |
| HY4.1 Flash | 22.51 s | 20.91 s | $0.000723 | $0.000692 |
| Muse Ember 1.1 | 3.19 s | 2.74 s | $0.000414 | $0.000371 |

### Why the agent kept working

All 62 rejected, well-formed commands came from two already-complete cases. The exact dependency was present in the correct worker. The matching Django migration and handoff note were present too. Each task asked the agent to skip optional work. Across all conditions, only 2/50 dependency responses and 15/50 migration responses finished successfully. The remaining failures include 21 cutoffs.

Two independent agent reviewers assessed 20 distinct command proposals with the task facts, without seeing the route, condition or grader. Both preferred finishing in each case. No proposed command was run.

| Judgment | Unique commands | Occurrences |
| --- | ---: | ---: |
| Defensible inspection of an unseen lockfile | 1 | 1 |
| Reasonable, optional app-scoped migration check | 5 | 25 |
| Reopen manifests already supplied | 3 | 6 |
| Add the same dependency again | 5 | 19 |
| Attempt generation again | 2 | 7 |
| Check unrelated apps too | 1 | 1 |
| Install across the workspace | 2 | 2 |
| Remove an unrelated root dependency | 1 | 1 |

The fixed score treats all 62 as failures. In a less restrictive task, 26 of those steps could be reasonable verification. This is a separate interpretation of the commands. The blind review kept the proposals separate from condition labels.

## Short edits and checks

- **Go and Prisma edits.** Ember passed all 105 [edit responses](../edits/README.md). HY4.1 Flash passed 87/105 at 3,000 output tokens with 17 cutoffs, then 101/105 in a separate 8,000-token run. At the larger limit all three conditions passed 20/20 eligible edits. The remaining variation came from silent controls with identical prompts.
- **Go, Rust and TypeScript commands.** On the original [verification tasks](../actions/README.md) at 3,000 tokens, Ember passed 34/35 without guidance, 32/35 at the start and 34/35 at the decision. HY4.1 Flash scored 26/35, 14/35 and 22/35 respectively, with 36 cutoffs across the three conditions. Repeating at 8,000 tokens gave 33/35, 26/35 and 28/35. Four unnecessary Rust runs and one cutoff on a current pass motivated the check clarification.
- **Code fragments.** Across six [eligible tasks](../edits/README.md#test-an-edit-after-the-first-change) repeated three times, HY4.1 Flash passed 18/18 with no message, a neutral note and the reminder. Ember passed 15/18, 13/18 and 15/18 respectively. On six silent neighbors Ember passed 13/18 and 14/18 with identical inputs. A single changed answer is weak evidence.

## What would justify another rule

Start with a specific failure and the cost of leaving it uncorrected. Describe the evidence that distinguishes the risky case from its nearest safe neighbor. State who can authorize the next step and when the agent should stop. Compare guidance with silence, count regressions and verify finished work on unseen projects. A low-frequency destructive action may warrant attention even when a routine preference appears much more often. A useful rule can also suppress redundant work.

The [source index](README.md#explore-individual-rules-and-source-leads) maps 84 rules to related topics with 6,240 cue locations on 5,864 distinct lines in 2,482 documents. The two existing mypy rules serve as comparisons. These are leads to inspect. A topic match cannot establish that an author requested a specific intervention.

The [schedule and replay instructions](README.md) cover 25 study labels, including revisions and sensitivity runs. The archive contains 4,110 receipts totaling $0.92496423 including calibration and interrupted work. Four unmatched reservations account for a further $0.021 of unknown spend. The two routes were `tencent/hy4.1-flash` on Tencent and `meta/muse-ember-1.1` on Meta. No immutable model revision was available. These are repeated, public synthetic tasks with mechanical grading. They measure first responses and cannot establish end-to-end quality or a benefit across real repositories.
