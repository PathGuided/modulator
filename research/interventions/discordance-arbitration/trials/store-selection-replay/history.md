# Does a blind vote on the differences between builds keep the accepted build?

Retrospective offline check · saved from-scratch builds of one development task (`dev-ts-2`) · 6 sessions and 540 calls, $0.75

**Problem.** The [forced choice](../store-forced-choice/history.md) was right on a difference that a person had written down. A procedure has to find the differences itself, and most differences between two builds are choices the specification leaves open.

**Intervention.** None was run on a builder. Six sessions of `openrouter-meta/meta/muse-ember-1.1` each wrote a probe: for the input of each of the 36 rows of the [same-moment tables](../../../same-moment-tables/README.md) it runs the operations and records values, with no expected results. Three sessions worked beside a rejected build and three beside an accepted one. Each probe ran on 48 other from-scratch builds. Among the 22 builds by that model, 11 accepted and 11 rejected, every distinct way in which the recorded values of a row divide the builds became one question, 180 over the six probes. Three models (`muse-ember-1.1`, `hy4.1-flash`, `deepseek-v4.1-flash-1214`) each answered every question once. They saw the specification, the probe's function for the row and the two sets of values as "Implementation 1" and "Implementation 2", and could answer that the specification allows both. A question counts when two of three choose the same side. Then 20,000 groups of builds were drawn from the 22; in each group a build lost one point for every counted question on which the group differed and it was on the losing side, and the build with the fewest points was kept.

The first plan had one question per recorded value. Before any vote it was changed to one question per distinct division of the builds within a row, to keep the cost of the votes under the limit set beforehand. The rule was set before the sessions: the procedure works offline when the kept build is accepted in at least 80% of groups of three, averaged over the six probes.

**Evidence.** The average is 76%, under the rule. The probes fall into two kinds.

| Probe written beside | Probes | Kept build accepted, two builds | Kept build accepted, three builds |
|---|---|---|---|
| A rejected build | 3 | 76.0% | 88.9% |
| An accepted build | 3 | 56.7% | 63.7% |
| One of each, values pooled (nine pairs) | | 76.0% | 89.0% |
| A build picked at random | | 50.0% | 50.0% |
| The group contains an accepted build | | 76.0% | 88.9% |

The three probes written beside a rejected build record whether the object that the store keeps is the object it shows; the three written beside an accepted build do not. With that observation recorded, the accepted build was kept in every group that had one. With the two kinds pooled, as when every build of a group gets a probe, the result is the same for all nine pairs.

The voters answered that the specification allows both in 307 of 540 answers, and 76 of 180 questions counted. Some counted questions go against accepted builds: eight of the 11 accepted builds lose a question about the object returned after a rollback, and the grader accepts builds on either side of it. Rejected builds lost 29 questions on average and accepted builds 17, for one pair of probes.

**Limits.** One task, one model's builds, and groups drawn from 22 saved builds, so the same builds recur. The inputs come from tables that were made for this task with the known defect among their pairs. The points are a plain count, and one difference recorded in many rows counts many times. On this task one review session repairs four of five rejected builds at lower cost than a second build. A [side-by-side comparison](../../../n-version-differential-crossover/README.md) with probes that state expected results chose the wrong build on this task.

**Decision.** Repeat the replay on two more tasks before any build trial.
