# Review the section a forecast ranks as most likely to be built wrong

Across five development tasks, 104 saved builds from several models were rejected by the hidden grader. Their failures are not spread over the specification. On each task one or two hidden checks account for most rejections, and those checks test one section: the section on packages that change during validation for a package validator, the section on unresolved commands for a client store, the `collect` section for a durable outbox. A second session that reviews the whole specification requirement by requirement repaired seven of sixteen such builds in [an earlier trial](../factorial-grids/trials/review-plus-grid-ember/result.json), and one of five on the validator task, where the defect sits in the section that fails most.

[Fenton and Ohlsson](https://doi.org/10.1109/32.879815) measured where faults were found in a large telecommunications system and reported that a small share of the modules held most of the faults found before release. Inspection practice in engineering spends effort where failure is most likely instead of evenly. Those results are about systems built by people and inspected by people. That a model can say, from the specification alone, which section builds will get wrong is an assumption this entry tests first; that a review limited to that section repairs more builds is the second.

Before any build, one model call reads the specification with a list of its sections and gives, for each section, the probability that a finished implementation violates a rule in it while its own tests pass. Nothing else about the build changes. After the build session ends, a second session of the same model is told the title of the section ranked highest and reviews only that section, one sentence at a time, against the code. The comparison is a second session that reviews the whole specification.

The [forecast scored on saved builds](trials/saved-builds-forecast/history.md) is the evidence so far. The prediction is that the review of one section repairs more rejected builds than the review of everything, because the same session time goes to fewer rules. It can do harm in two ways: a build whose defect lies in another section gets no review of that section, and the forecast is not reliable enough to trust one section from any model. One model named the failing section first on four of five specifications; a second model did so on two of five and needed its first two choices to reach the same coverage.

## Result

[One trial](trials/top-section-review-ember/result.json) on `openrouter-meta/meta/muse-ember-1.1`, fourteen rejected builds of four tasks:

| Second session | Rejected builds accepted afterwards | Cost per session |
|---|---|---|
| Review of the section ranked first | 9 of 14 | $0.033 |
| Review of the whole specification | 5 of 14 | $0.041 |

The gain is on the two tasks where the whole review repaired nothing: two of five validator builds and two of four outbox builds. On the other two tasks both sessions repaired every build. Four accepted builds stayed accepted after the one-section session. Advanced by the rule in the plan.

The difference is four builds on one model. The whole review repaired seven of the same fourteen builds in an earlier trial, so its five here is on the low side of what it does. Two builds were left out because the forecast named the wrong section for their task; a user cannot know that beforehand, and on such a specification the one-section review is a session spent in the wrong place. The forecast was scored on the same five specifications the builds come from.
