# Predict a rejected build from how its session ran

A build session ends and nothing says whether the hidden grader will accept the result. A second session costs about as much as the first, so a user would like to spend it only on builds that are likely to be rejected. The session itself leaves a record: how long it ran, how many tests it ran and how many of those failed, how often it edited, whether it hit the time limit.

A case-control study compares people who have a disease with people who do not, inside groups matched on what would otherwise explain the difference, and asks which earlier exposures differ. [Mantel and Haenszel](https://doi.org/10.1093/jnci/22.4.719) set out the analysis within matched strata. Here a rejected build is a case and an accepted build a control, the stratum is the task and the model, and the exposures are features of the session.

Nothing changes for a builder. If some features separated rejected from accepted sessions within strata, a score from them could decide after a build whether to start a review.

The prediction was that rejected sessions show more failing runs of the builder's own tests and stop closer to the limit. With many features and few sessions a difference can be chance, and a feature that follows the task and not the outcome is removed by the matching.

## Result

The [check on saved sessions](trials/saved-sessions/history.md) gives no basis for a score. Three of 25 features differ at the 5% level, about what 25 comparisons produce by chance once or twice, and none was tested on new sessions.
