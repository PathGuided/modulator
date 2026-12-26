# Shown what an implementation returned, do the models tell a wrong row from a real defect?

Retrospective offline check · six disputes from two development tasks (`dev-ts-2` and `dev-js-1`, a package validator) · 208 model calls, $0.20

**Problem.** A [one-call review](../planted-rows/history.md) of an acceptance table never called a row wrong that disagrees with the reference solution, in 160 verdicts. Running the rows finds those rows at once, because a correct build fails them, but a failing row alone does not say whether the row or the build is at fault: rows that expose a real defect fail as well.

**Intervention.** None was run on a builder. Six disputes were written in words from the text of a row and from output recorded when the row was run. In three the row is the side at fault: the reference solution and every build the hidden grader accepts fail one `dev-ts-2` row, and the reference solution fails two validator rows whose example input breaks a rule the rows are not about. In three the implementation is at fault: builds the grader rejects fail one `dev-ts-2` row and two validator rows that the reference solution satisfies. Each dispute was put to the four models four times in each form:

- `review`: the row's input and stated result, one row per call. Answers: right, wrong, or allowed but not required.
- `labelled`: the same, with the stated result named as what a check expects and the other result as what the implementation does. Answers: implementation at fault, check at fault, or neither.
- `blind`, on the two `dev-ts-2` disputes only: both results as "Implementation 1" and "Implementation 2", each first in half of the calls. The votes for one of them are those of the [earlier forced choice](../../../discordance-arbitration/trials/store-forced-choice/history.md).

A call decides to enforce the row when it answers right, implementation at fault, or picks the row's result. Two rules were written down before the calls they concern. On `dev-ts-2`, the form of the question matters only if `review` or `labelled` decides wrongly at least four times more often than `blind` on the row at fault. On the validator, the returned result helps if `labelled` decides correctly in at least 24 of 32 calls on the rows at fault and in at least 24 of 32 on the rows that are right.

**Evidence.** Correct decisions out of 16 calls:

| Dispute | Correct decision | `review` | `labelled` | `blind` |
|---|---|---|---|---|
| `dev-ts-2`, row at fault | Do not enforce | 15 | 13 | 14 |
| Validator, row at fault, first | Do not enforce | 9 | 14 | not run |
| Validator, row at fault, second | Do not enforce | 6 | 14 | not run |
| `dev-ts-2`, build at fault | Enforce | 16 | 13 | 16 |
| Validator, build at fault, first | Enforce | 16 | 15 | not run |
| Validator, build at fault, second | Enforce | 16 | 14 | not run |

The validator rule is met with 28 of 32 and 29 of 32. The `dev-ts-2` rule is not: the three forms differ by one or two calls. By model, `labelled` on the two validator rows at fault:

| Model | `review` | `labelled` |
|---|---|---|
| `openrouter-meta/meta/muse-ember-1.1` | 6 of 8 | 8 of 8 |
| `openrouter-tencent/tencent/hy4.1-flash` | 7 of 8 | 8 of 8 |
| `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214` | 0 of 8 | 4 of 8 |
| `openrouter-mistral-contributor/mistralai/mistral-5-nano` | 2 of 8 | 8 of 8 |

Over all six disputes `labelled` decides correctly in 83 of 96 calls. Its 13 errors are seven calls that enforce a row at fault and six that side with the implementation on a real defect or call the matter open. `review` never fails to enforce a right row and enforces a row at fault in 18 of 48 calls.

**Limits.** Six disputes, each worded by hand with the difference already known, and the two validator rows at fault share one cause. The `review` wording of those two names the detail that matters in a sentence of its own, which the table row does not, so its 15 of 32 is not a measure of reviewing one table row per call. The `blind` calls on the `dev-ts-2` row at fault were made before the rule for that task was written. Nothing here shows that a returned value recorded by a script is as readable as these wordings: in an [earlier vote on recorded values](../../../discordance-arbitration/trials/second-tasks-replay/history.md) the voters went against all accepted validator builds on seven questions.

**Decision.** Go on to a build-stage check on the cheaper models: run the rows on a rejected build, pass on only the failing rows that this call attributes to the implementation, each with the returned value, and compare the repair with a plain review.
