# Does the call still decide correctly when a script writes the dispute?

Retrospective offline check · saved builds of two development tasks (`dev-ts-2` and `dev-js-2`, a durable outbox) · 132 model calls, $0.20

**Problem.** The [six disputes](../check-against-returned-result/history.md) on which the call decided correctly in 83 of 96 cases were worded by hand, with the difference already known. In use, a script produces the dispute: the row's text from the table, the name of the assertion that failed, and the value the check recorded.

**Intervention.** None was run on a builder. The checks that a stronger model [wrote without the reference solution](../../../same-moment-tables/trials/row-checks-without-reference/history.md) were run on all 50 saved from-scratch builds of `dev-ts-2`, 28 accepted by the hidden grader and 22 rejected, and every failed assertion was kept with its recorded value. That gives 35 distinct disputes. By the builds, 31 are failed by no accepted build, two are failed by every build, and two are failed by 21 of the 28 accepted builds. Eleven were put to the four models three times each: the three that most rejected builds fail, the two that every build fails, the two that most accepted builds fail, and four of the 28 that only one build fails. Each call received the specification, the row's input and stated result, the script's own note on how it observes what no call returns, the assertion's name and the recorded value as JSON. A model enforces an assertion when at least two of its three calls find the implementation at fault, and a build is flagged when it fails an enforced assertion.

The rule was written down before the calls: the call is usable for a model that flags at least 17 of the 22 rejected builds and at most three of the 28 accepted ones. Without any filter every accepted build is flagged, because of the two assertions every build fails.

**Evidence.** No model meets the rule. Each flags 21 of 22 rejected builds and 21 of 28 accepted ones.

| Disputes | By the builds | Calls that find the implementation at fault |
|---|---|---|
| Three that most rejected builds fail | Implementation at fault | 30 of 36 |
| Four that only one build fails | Implementation at fault | 48 of 48 |
| Two that every build fails | Check at fault | 1 of 24 |
| Two that 21 of 28 accepted builds fail | Not required by the grader | 23 of 24 |

On the nine disputes with a clear answer the majority of three calls is right in 35 of 36 pairs of model and dispute; `openrouter-tencent/tencent/hy4.1-flash` does not enforce one of the three deciding assertions. The two assertions that sink the rule say that after a rollback the store holds the original object again, not an equal one. All four models enforce them and cite the same two sentences of the specification. Most accepted builds return an equal object and the grader accepts that.

On `dev-js-2` no call was made. A free replay of that task's checks on its 48 saved builds shows what a perfect filter could reach: 63 distinct failed assertions, 30 of them failed by no accepted build, and nine of 33 rejected builds fail one of those. Three accepted builds fail about 30 assertions each because the check reads state where those builds do not keep it, and the recorded value is then only the expected number. Nothing in such a dispute tells the reader that the check looked in the wrong place.

**Limits.** One set of checks on one task for the calls, and eleven of 35 disputes. The label "not required by the grader" comes from the accepted builds; by the text of the specification the two assertions can be defended, so the calls that enforce them are not shown to misread it. Three of the four single-build disputes concern one behaviour.

**Decision.** Held, and no build-stage trial. A dispute that a script writes is readable: where the builds give a clear answer, the call agrees with them. What it cannot do is tell a requirement the grader does not check from one it does, and on this task that alone would send most accepted builds to a repair. A repair trial here could show one more repair at most, since a plain review already [repairs four of five](../../../same-moment-tables/trials/store-repair-ember/result.json) rejected builds. For choosing among several builds, dropping an assertion that every build fails changes nothing, because it does not change which build fails fewest; one model also dropped a deciding assertion that only some builds fail, which would.
