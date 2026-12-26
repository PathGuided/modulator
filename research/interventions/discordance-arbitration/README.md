# Record what several builds do, and put only the differences to a blind vote

A cheap model's builds of one specification differ, and on `dev-ts-2` the hidden grader accepts about half of them. The model does not know which. Asked to [write checks](../same-moment-tables/trials/row-check-writers/history.md) for the scenario that divides its builds, two of its twelve scripts had the right expected value, and three required what the rejected builds do. An earlier [side-by-side comparison](../n-version-differential-crossover/README.md) of two builds, with probes that state expected results, chose the wrong build on that task.

In breast cancer screening two radiologists read each mammogram independently, and in several programmes only the cases on which they disagree go to a third reader or a panel; [Duijm and others](https://doi.org/10.1148/radiol.2312030665) studied that arbitration in the Dutch programme. Systematic reviews extract data the same way, with two people working independently and a third settling the differences, and [single extraction left more errors](https://doi.org/10.1016/j.jclinepi.2005.11.010) than double extraction. Both are about human readers of a film or a paper. Treating builds as the readings and models as the arbiter is an analogy; the replays below are the evidence.

The specification is built two or three times. Beside each build one session writes a probe that runs a list of inputs and records values: returned data, errors, call counts, and whether two objects are the same object. A probe holds no expected results. Every probe runs on every build. Each row on which the recorded values differ becomes one question for three models, which see the specification, the probe's code for that row, and the two sets of values without knowing which build produced which. They may answer that the specification allows both. A build loses a point for each question that two of three decide against it, and the build with the fewest points is kept. Here the inputs were the rows of the [same-moment tables](../same-moment-tables/README.md).

The prediction was that the kept build is accepted about as often as the group contains an accepted build. It fails when all builds share a defect, since then nothing differs; when no probe records the behaviour that matters; and when the voters prefer the wrong side. The cost is the extra builds, about two cents per probe session, and about a tenth of a cent per vote.

## Result

Held. The prediction holds on one task and on neither of two others.

On `dev-ts-2`, [shown the two behaviours](trials/store-forced-choice/history.md) that divide the saved builds, four models chose the reference solution's in 16 of 16 answers. In the [selection replay](trials/store-selection-replay/history.md) on 22 saved builds of one model, half of them accepted, the kept build was accepted in 76% of groups of two and 89% of groups of three when a probe written beside a rejected build was among the probes. That is every group that held an accepted build; a random pick gives 50%. With probes written beside accepted builds only, the figures are 57% and 64%. Averaged over the six probes the result is 76% for groups of three, under the 80% set beforehand.

On a package validator and a durable outbox the [same replay](trials/second-tasks-replay/history.md) keeps an accepted build about as often as a random pick.

| Task | Kept build accepted, three builds | A build picked at random | The group contains an accepted build |
|---|---|---|---|
| `dev-ts-2`, one model's builds, probes pooled | 89% | 50% | 89% |
| `dev-js-1`, builds of all models | 10% | 11% | 30% |
| `dev-js-2`, builds of all models | 35% | 30% | 67% |

On those two tasks the probes do not record the behaviour that the grader rejects, and on `dev-js-1` the vote went against all accepted builds on seven questions. Given the rows of earlier tables that do reach the defect of `dev-js-1`, two further probes still record no value that divides its accepted builds from the rejected ones. The inputs for `dev-ts-2` came from tables that have its known defect among their pairs, so that result shows what the vote does once the right difference is recorded. It does not show that the procedure finds that difference.

All figures are replays over saved builds. No build was made or kept by this procedure in a session.
