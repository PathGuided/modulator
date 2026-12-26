# Review the section a forecast ranks as most likely to be built wrong

Across five development tasks, 104 saved builds from several models were rejected by the hidden grader. Their failures are not spread over the specification. On each task one or two hidden checks account for most rejections, and those checks test one section of the specification. A second session that reviews the whole specification requirement by requirement repaired seven of sixteen such builds in [an earlier trial](../factorial-grids/trials/review-plus-grid-ember/result.json), and one of five on the validator task, where the defect sits in the section that fails most.

[Fenton and Ohlsson](https://doi.org/10.1109/32.879815) measured where faults were found in a large telecommunications system and reported that a small share of the modules held most of the faults found before release. Inspection practice in engineering spends effort where failure is most likely instead of evenly. Those results are about systems built by people and inspected by people. That a model can say, from the specification alone, which section builds will get wrong is an assumption this entry tests first; that a review limited to that section repairs more builds is the second.

Before any build, one model call reads the specification with a list of its sections and gives, for each section, the probability that a finished implementation violates a rule in it while its own tests pass. Nothing else about the build changes. After the build session ends, a second session of the same model is told the title of the section ranked highest and reviews only that section, one sentence at a time, against the code. The comparison is a second session that reviews the whole specification.

The [forecast scored on saved builds](trials/saved-builds-forecast/history.md) is the evidence so far. The prediction is that the review of one section repairs more rejected builds than the review of everything, because the same session time goes to fewer rules. It can do harm in two ways: a build whose defect lies in another section gets no review of that section, and the forecast is not reliable enough to trust one section from any model. One model named the failing section first on four of five specifications; a second model did so on two of five and needed its first two choices to reach the same coverage.

## Result

Two trials on `openrouter-meta/meta/muse-ember-1.1`. Counts are rejected builds that the hidden grader accepted after the second session.

| Trial | Review of the section ranked first | Review of the whole specification | Decision |
|---|---|---|---|
| [Fourteen builds of four tasks](trials/top-section-review-ember/result.json) | 9 of 14 | 5 of 14 | Advance |
| [Eleven new builds of three tasks](trials/top-section-review-ember-2/result.json) | 4 of 11 | 4 of 11 | Retire |
| Both | 13 of 25 | 9 of 25 | |

The first trial's difference did not repeat on new builds, and its whole-review arm was on the low side: the same review repaired seven of those fourteen builds in an earlier trial. Taken together the one-section review is not shown to repair more builds. It repaired as many at about a quarter less cost per session, $0.033 against $0.041 to $0.048, and none of seven accepted builds given the one-section session was broken.

The forecast is the part that held. On 104 rejected saved builds the section ranked first holds a failed hidden check in 83%, and of twelve new rejected builds eleven fail there. Knowing where a build fails did not make the repair more likely: on the validator task the one-section sessions read the section that holds the defect and four of ten found it.

Three builds were left out of the two trials because the forecast named a section in which they do not fail, so neither trial measures what a wrong forecast costs. The forecast was scored on the same five specifications the builds come from.
