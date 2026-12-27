# Factorial acceptance grids for rules that interact

On one development task, a package validator, most rejected builds fail one hidden check, and they fail it where two rules meet: a limit of 100 problems, and a rule that drops some rows when the package changed during validation. Each build implements both rules. The builds count rows toward the limit before they drop them, so dropped rows use up the limit. [Copying the second rule next to the first](../rule-proximity/README.md) did not change this, and neither did worked cases that vary one thing at a time.

Fisher argued in [The arrangement of field experiments](https://doi.org/10.23637/rothamsted.8v61q) that an experiment which varies one factor at a time cannot show how factors act together, and that crossing the levels of several factors can. Software testing reached a similar position from fault reports: [Kuhn, Wallace and Gallo](https://doi.org/10.1109/TSE.2004.24) studied how many conditions have to coincide to trigger a fault. Both sources are about experiments and tests designed by people. Using a factorial layout to write down what a specification requires where two of its rules meet is an analogy.

Before the build, one model call lists pairs of lines in the specification where one line changes how the other must be implemented. A second call takes each pair and names two or three quantities that an input can vary and that both lines depend on, gives each quantity levels just below, at and above the point where the result changes, and states the exact result for every combination of levels. A script writes each table under the rule it belongs to. The specification text itself is unchanged, and a note says the text decides when a row disagrees with it. The tables can be given to the builder inside the specification, or to a second session that turns the rows into tests.

The [replay on saved builds](trials/saved-builds-replay/history.md) is the evidence so far: the tables one model wrote for about one cent flag 42 of the 43 builds that the hidden grader rejects on that check and one of six accepted builds. The prediction is that a builder or a second session given the tables produces more accepted builds. Possible harms: a wrong row makes the builder implement the wrong behaviour, the tables nearly double a long specification, and time spent on table rows is taken from rules that have no table.

## Result

The first seven trials used one model, `openrouter-meta/meta/muse-ember-1.1`. The last ran the second session on the three other pinned routes. Counts are builds the hidden grader accepted.

| Trial | With tables | Comparison | Decision |
|---|---|---|---|
| [Validator, tables in the specification](trials/validator-spec-ember/result.json) | 3 of 3 | 0 of 3 from the original | Advance |
| [Validator, second session works only from the tables](trials/validator-repair-ember/result.json) | 6 of 6 | 2 of 6 after a review | Advance |
| [Validator, six builds from other trials receiving their first repair session with tables](trials/validator-repair-ember-new-builds/result.json) | 4 of 6 | 1 of 6 after a review | Advance |
| [Four other tasks, tables in the specification](trials/other-tasks-spec-ember/result.json) | 5 of 12 | 11 of 12 from the original | Retire |
| [Four other tasks, second session works only from the tables](trials/other-tasks-repair-ember/result.json) | 0 of 11 | 6 of 11 after a review | Retire |
| [Five tasks, review with the tables added](trials/review-plus-grid-ember/result.json) | 8 of 16 | 7 of 16 after a review | Hold |
| [Five tasks, tables in a file beside the specification](trials/side-file-spec-ember/result.json) | 8 of 15 | 9 of 15 from the original | Retire |
| [Validator, second session by three cheaper models](trials/validator-repair-cheaper-models/result.json) | 30 of 30 | 10 of 30 after a review | Advance for each model |

All three validator builds passed with tables in the specification. The first two repair trials used the same five rejected validator builds. In each trial, sessions with tables repaired all five and plain review repaired one. A third trial used six other builds. A script first ran the rows of the tables on them: a row fails on three of the five rejected builds and on neither the other two nor the accepted one. The table session repaired those three and the review session none; the two builds rejected on another check stayed rejected in both arms and the accepted build stayed accepted. Run afterwards on the builds of the first two trials, the same script finds a failing row on each of the five rejected builds and none on the accepted one. Over the three trials a table session repaired eight of eight distinct rejected builds on which a row fails, and a review session repaired one of the first five in each trial and none of the last three. The gain did not carry to four tasks that were not used to write the prompts. Their rejected builds fail for other reasons than two rules combined in the wrong order, and the tables do not cover those. There the tables cost accepted builds when they sat in the specification and cost repairs when they were added to a review.

Two properties of the tables held on every task where they were checked. The rows are mostly right: 36 of 42 on the validator and 53 of 59 on `dev-ts-2` agree with the reference solution. And a builder reads them once, at the start, wherever they are: no side-file session returned to the file while it worked on a rule.

In the third validator repair trial, the three builds that failed a table row were exactly the three the table session repaired. Across all six builds, table sessions took 2.3 to 4.5 minutes and cost $0.021 to $0.041 per build. The earlier [replay on saved builds](trials/saved-builds-replay/history.md) measured flags alone. It flagged 42 of 43 builds rejected on the changing-package check and one of six accepted builds.

The last trial gave the same eight rejected builds, and two accepted ones, to a second session by each of the three other pinned models. The builds and the tables were still those of `openrouter-meta/meta/muse-ember-1.1`.

| Model of the second session | Rejected builds repaired from the tables | Repaired by a review | Cost per accepted build, tables | Cost per accepted build, review |
|---|---|---|---|---|
| `openrouter-tencent/tencent/hy4.1-flash` | 8 of 8 | 0 of 8 | $0.016 | $0.154 |
| `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214` | 8 of 8 | 2 of 8 | $0.022 | $0.127 |
| `openrouter-mistral-contributor/mistralai/mistral-5-nano` | 8 of 8 | 2 of 8 | $0.026 | $0.254 |

Both accepted builds stayed accepted in every arm. Each model met the rule registered in the plan. The plan first copied the 15-minute session limit of the earlier trials. Every finished review session of the DeepSeek route reached it, four before changing the build, so the limit was removed and those sessions were run again; without it the DeepSeek review sessions took 19 to 31 minutes and repaired two builds.

The six-build trial and the last trial used a script written against the reference solution to check the rows before the sessions. In practice the session would have to write its own tests to find failing rows. The repair result holds for a second session by any of the four pinned models, on one validator task, with tables and builds from one model. It does not support giving tables to every build.
