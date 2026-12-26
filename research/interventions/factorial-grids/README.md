# Factorial acceptance grids for rules that interact

On one development task, a package validator, most rejected builds fail one hidden check, and they fail it where two rules meet: a limit of 100 problems, and a rule that drops some rows when the package changed during validation. Each build implements both rules. The builds count rows toward the limit before they drop them, so dropped rows use up the limit. [Copying the second rule next to the first](../rule-proximity/README.md) did not change this, and neither did worked cases that vary one thing at a time.

Fisher argued in [The arrangement of field experiments](https://doi.org/10.23637/rothamsted.8v61q) that an experiment which varies one factor at a time cannot show how factors act together, and that crossing the levels of several factors can. Software testing reached a similar position from fault reports: [Kuhn, Wallace and Gallo](https://doi.org/10.1109/TSE.2004.24) studied how many conditions have to coincide to trigger a fault. Both sources are about experiments and tests designed by people. Using a factorial layout to write down what a specification requires where two of its rules meet is an analogy.

Before the build, one model call lists pairs of lines in the specification where one line changes how the other must be implemented. A second call takes each pair and names two or three quantities that an input can vary and that both lines depend on, gives each quantity levels just below, at and above the point where the result changes, and states the exact result for every combination of levels. A script writes each table under the rule it belongs to. The specification text itself is unchanged, and a note says the text decides when a row disagrees with it. The tables can be given to the builder inside the specification, or to a second session that turns the rows into tests.

The [replay on saved builds](trials/saved-builds-replay/history.md) is the evidence so far: the tables one model wrote for about one cent flag 42 of the 43 builds that the hidden grader rejects on that check and one of six accepted builds. The prediction is that a builder or a second session given the tables produces more accepted builds. Possible harms: a wrong row makes the builder implement the wrong behaviour, the tables nearly double a long specification, and time spent on table rows is taken from rules that have no table.

## Result

All trials used one model, `openrouter-meta/meta/muse-ember-1.1`. Counts are builds the hidden grader accepted.

| Trial | With tables | Comparison | Decision |
|---|---|---|---|
| [Validator, tables in the specification](trials/validator-spec-ember/result.json) | 3 of 3 | 0 of 3 from the original | Advance |
| [Validator, second session works only from the tables](trials/validator-repair-ember/result.json) | 6 of 6 | 2 of 6 after a review | Advance |
| [Four other tasks, tables in the specification](trials/other-tasks-spec-ember/result.json) | 5 of 12 | 11 of 12 from the original | Retire |
| [Four other tasks, second session works only from the tables](trials/other-tasks-repair-ember/result.json) | 0 of 11 | 6 of 11 after a review | Retire |
| [Five tasks, review with the tables added](trials/review-plus-grid-ember/result.json) | 8 of 16 | 7 of 16 after a review | Hold |
| [Five tasks, tables in a file beside the specification](trials/side-file-spec-ember/result.json) | 8 of 15 | 9 of 15 from the original | Retire |

On the validator task the tables repaired the defect they were written for every time they reached the builder inside the specification or in a second session: three builds of three, and in the two trials of a second session ten rejected builds of ten, where a review repaired two of ten. The gain did not carry to four tasks that were not used to write the prompts. Their rejected builds fail for other reasons than two rules combined in the wrong order, and the tables do not cover those. There the tables cost accepted builds when they sat in the specification and cost repairs when they were added to a review.

Two properties of the tables held on every task where they were checked. The rows are mostly right: 36 of 42 on the validator and 53 of 59 on a client store agree with the reference solution. And a builder reads them once, at the start, wherever they are: no side-file session returned to the file while it worked on a rule.

What is supported: for this model, a second session that works from factorial tables repairs a defect of the kind the tables describe, at about two minutes and $0.02 to $0.04 a build. What is not supported: giving the tables to every build. A way to tell beforehand whether a specification has a defect of this kind is missing; the [replay of the rows on a finished build](trials/saved-builds-replay/history.md) is one candidate, because rows that a build already satisfies start no session.
