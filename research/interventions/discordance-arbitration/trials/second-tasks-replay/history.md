# Does the blind vote on differences keep the accepted build on two more tasks?

Retrospective offline check · saved from-scratch builds of two development tasks (`dev-js-1`, `dev-js-2`) · 8 sessions and 690 calls, $1.07

**Problem.** The [selection replay](../store-selection-replay/history.md) covers one task, and the inputs of its probes came from tables that have that task's known defect among their pairs.

**Intervention.** None was run on a builder. The same procedure ran on a package validator (`dev-js-1`, 30 rows in five same-moment tables) and a durable outbox (`dev-js-2`, 28 rows in five tables). Per task, four sessions of `openrouter-meta/meta/muse-ember-1.1` wrote a recording probe, two beside a rejected build and two beside an accepted one; the instruction is the earlier one with the words about that task's interface made general. Each probe ran on the other saved builds of its task. To stay inside the spending limit set beforehand, only the first probe of either kind was put to the vote, 230 questions over the builds of all models, three voters each, and the two probes of a task were pooled. Groups were drawn as before.

The rule was set before the sessions: the procedure carries over when, on at least one of the two tasks, the kept build is accepted at least 15 points more often than a random pick in groups of three, and on neither task less often.

**Evidence.** It does not carry over.

| Task | Builds | Kept build accepted, three builds | A build picked at random | The group contains an accepted build |
|---|---|---|---|---|
| `dev-js-1`, all models | 46, 5 accepted | 9.5% | 10.9% | 30.0% |
| `dev-js-1`, Muse Ember 1.1 | 20, 1 accepted | 6.8% | 5.0% | 15.1% |
| `dev-js-2`, all models | 47, 14 accepted | 34.9% | 29.8% | 66.7% |
| `dev-js-2`, Muse Ember 1.1 | 21, 6 accepted | 24.3% | 28.6% | 65.9% |

All eight probes return values for every row and run on every build. On `dev-js-1` no question divides the accepted builds from most of the rejected ones: the probes do not record the behaviour that the grader rejects. On four questions of the first probe and six of the second the vote goes against an accepted build, and on seven of those ten all five accepted builds are on the losing side together with 36 or more of the rejected builds: the vote chose what a few builds do over what nearly all do. A majority chose a side on every one of the 139 questions of that task; on `dev-ts-2` 76 of 180 questions had one, and the rest were left open. On `dev-js-2` accepted and rejected builds lose about the same number of questions, 13.7 and 15.3 on average.

**Limits.** One pair of probes per task and one draw of the tables. `dev-js-1` has five accepted builds among 46, so a group of three holds one in 30% of draws at most. The inputs are the same-moment rows, which did not find the defects of these two tasks when they were [checked as stated](../../../same-moment-tables/trials/row-check-writers/history.md) either.

**Decision.** Hold. The vote keeps the accepted build only where a probe records the behaviour that matters, which so far is one task. No build trial follows from this.
