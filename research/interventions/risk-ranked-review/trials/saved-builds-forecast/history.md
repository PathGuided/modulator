# Does a forecast from the specification point at the section builds get wrong?

2026-12-26. Offline, on saved builds. Two model calls per specification, about $0.002 each; no build session.

**Question.** Before paying for a targeted review: can a model rank the sections of a specification by how likely a build is to violate them, using the text alone?

**Method.** Each of five development specifications was split at its headings into 14 to 24 sections. One call of `openrouter-meta/meta/muse-ember-1.1` and one of `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214` received the specification and the section list and returned a probability per section. The calls saw no code, no build and no grader. Separately, each hidden acceptance check was mapped to the sections whose rules its assertions test, by reading the check, in a separate model session that did not see the forecasts. The outcome data are 200 saved builds of the five tasks from several models, 104 of them rejected. 

**Result.** Share of rejected builds that fail a hidden check of the chosen section:

| Section chosen | All 104 rejected builds | The 32 rejected builds of the first forecasting model |
|---|---|---|
| Ranked first, first model's forecast | 83% | 91% |
| Ranked first or second, first model's forecast | 84% | 91% |
| Ranked first, second model's forecast | 45% | |
| Ranked first or second, second model's forecast | 84% | |
| Longest section | 55% | 50% |
| Longest two sections | 75% | 75% |
| One section at random | 11% | 7% |

The two models agree on the first section for two of the five specifications. On two others the second model ranks a section first that the builds do not fail in, a summary of the acceptance criteria in one case, and ranks the section that fails second. Taking two sections gives 84% with either forecast. The 72 rejected builds that the first model did not write fail in its first-ranked section in 79% of cases.

By task, for the section ranked first: `dev-js-1` 33 of 34, `dev-js-2` 23 of 28, `dev-ts-2` 17 of 17, `dev-js-3` 12 of 14, `dev-ts-1` 1 of 11. On `dev-ts-1` the forecast ranked the cancellation section first and the rejected builds fail in the section on the resource governor, which is the longest.

The probabilities themselves are not usable. The mean forecast is 0.62 and the observed share of builds that fail a section is 0.10. Over the 59 sections that a hidden check tests, the rank correlation between forecast and observed failure share is 0.41 for one model and 0.33 for the other. The forecast finds the worst section among its first two and says little about the order of the rest. Its margin over taking the two longest sections is nine points.

**Limits.** Five specifications, written in one style, each with one dominant failure. The mapping of checks to sections was done once and not reviewed by a second reader. A section counts as hit when any of its checks fails, so a long section with many checks is easier to hit; the longest-section row shows how much of the result that explains. The saved builds include builds from the model that made the forecast.

**Decision.** Test a second session that reviews only the section ranked first against a second session that reviews everything, with the first model's forecast and its own builds. The second model's forecast was scored after that test had started; for a model whose first choice is less reliable, two sections are the safer unit.
