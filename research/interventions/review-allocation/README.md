# Which edits need a second model call?

The [preview studies](../../trials/casework-builds.md) found very few corrections. They left open how a review policy would behave when the inventory actually changed between turns. Here the editor simulates the result on a fresh copy. It never writes to a real service.

The first policy borrows a prediction error signal from [predictive coding](https://www.nature.com/articles/nn0199_79). Compare the identities affected by a proposed edit with those affected by the same positions after refresh. A match can hide altered eligibility. A separate combined policy also checks for changed flags.

The second policy borrows from [information value theory](https://doi.org/10.1109/TSSC.1966.300074). Estimate how often reviewing a proposal improves the decision, subtracting spoiled correct answers, and divide by mean second-turn cost. Allocate a limited number of calls to the highest estimates. A rare signal may be overvalued or absent from the training examples.

## How the two policies were measured

Each model first submitted one list of positions for an inventory. After a simulated refresh it received the current table and a preview showing which IDs the proposed action would change. It could accept or replace that proposal. For example, two queues can trade priority flags while keeping their IDs. The same positions still refer to the same queues but the correct selection has changed.

The [first set](screen.mjs) and an [independently authored replication](replication.mjs) each include four families of six tickets. Each has twelve cases per model in which correct original positions need revision. The second set introduces harmless flag changes, changes the order and varies the number of rows. Family names and change labels stay out of the prompts. A separate truth table specifies the required final inventory.

Each first action and its review were generated once. For a policy skipping a review, the analysis uses the original action on the refreshed table and charges only the first call. It uses both calls otherwise. This lets us compare the same proposed edits. The policies were simulated from live responses. Neither policy was allowed to write a file or approve a real operation. Across both studies and both phases the actual bill was $0.040379 for 192 calls. Summing policy scorecard charges would count some calls multiple times.

## 1. Respond to unexpected observations

The [initial plan](trials/surprise/plan.json) and [replication](trials/surprise-replication/plan.json) require 25% lower cost per pass, no lost passes and no extra wrong decisions versus reviewing every valid edit.

| Policy | Initial passes per model | Reviews per model | Ember / Flash savings | Replication passes per model | Reviews per model | Ember / Flash savings |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Always review | 24/24 | 24 | baseline | 24/24 | 24 | baseline |
| Changed IDs | 16/24 | 4 | 15.6% / 30.4% | 16/24 | 4 | 20.7% / 30.5% |
| Changed IDs or flags | 24/24 | 12 | 26.3% / 31.0% | 24/24 | 16 | 18.5% / 20.5% |
| Never review | 12/24 | 0 | — | 12/24 | 0 | — |

**Hold on both models.** Comparing IDs alone skipped eight wrong proposals in each set per model. The combined rule retained every pass and cleared the first screen. Four harmless flag changes per model triggered additional reviews in the replication. The savings stayed positive but fell below the registered target. Neither set exposed a wrong initial interpretation on an unchanged inventory. This limits what the perfect full-review and combined scores can establish.

## 2. Allocate six reviews by estimated value

For each model and phase, fit on the first twelve tasks and evaluate on the last twelve. Group signals by changed IDs, otherwise changed flags, otherwise neither. Estimate the net corrections per review, shrinking each group toward zero with two neutral examples. Divide by the mean observed review charge in that training group. Allocate six calls to the highest estimates, breaking ties by ticket order. See the [first plan](trials/value/plan.json) and [replication plan](trials/value-replication/plan.json).

| Phase | Never | Alternate six | Random six, expectation | Ranked six | All twelve | Ranked savings vs all, Ember / Flash |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| First | 6 | 8 | 9 | 12 | 12 | 24.6% / 29.1% |
| Replication | 6 | 10 | 9 | 10 | 12 | 14.3% / 18.6% |

**Hold on both models.** Counts are correct decisions out of twelve for each model. The first study met the two-pass improvement, no-loss and 15% savings criteria. In the replication, both models spent their slots on six flag changes including two harmless ones. Two identity changes went unchecked. Ranking tied alternating and missed two decisions that full review recovered.

An exploratory comparison put ID changes first, then flag changes, then quiet tickets. It chose the same six tickets as the learned ranking in the first set. It chose different tickets but reached the same score in the second. Of the 924 ways to choose six tickets, one matched or exceeded the ranked result in the first set and 262 did so in the second. These are conditional counts on these traces. The test families share the same change mechanisms as training, model calls were sampled once, and a new run could produce different errors or charges. Ranking costs exclude collecting the training examples.

## Reproduction

From this directory run the following offline.

```sh
node analyze.mjs --check
node analyze.mjs --check --replication
node check.mjs
```

The [analysis](analyze.mjs) checks charges, recomputes each policy from [first](trials/surprise/traces.json) and [replication](trials/surprise-replication/traces.json) observations, and verifies all four saved scorecards. The [fixture checks](check.mjs) independently derive the intended rows and verify that changing test labels and realized review costs leaves ranking intact.

For a new study, follow the [paired protocol](../../trials/README.md). Use the corresponding surprise plan's shuffled jobs, retaining only the `always` assignments. Call `run(job, reply)` with a callback that sends the supplied messages to the registered route and returns `{text, cutoff}`. Save the returned fields alongside the job and verified call charges, counts and timing. Keep raw model text private. Report each policy against its own plan, with the same actual charges counted only once in aggregate spend.
