# Do other models' verdicts on table rows pick out the rows that mislead a session?

Retrospective offline check · acceptance tables of two development tasks (`dev-ts-2` and `dev-js-1`, a package validator) · 8 model calls, $0.04

**Problem.** In the [three-task trial](../three-tasks-ember/result.json) the session that works from the acceptance tables changed a `dev-ts-2` build the hidden grader accepted, and the build was rejected afterwards. The notes of all four table sessions on that task describe the same change: when the last pending command is committed, the visible snapshot has to be the confirmed object itself. Two rows state that, and they are among the six of that task's 59 rows that do not agree with the reference solution. A condition for starting the session needs a way to remove such rows without the reference solution.

**Intervention.** None was run on a builder. Each of four models read the numbered specification and every row of the tables once, and gave each row a verdict from the text alone: right, wrong, unreachable, or not determined. The models were `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214`, `openrouter-tencent/tencent/hy4.1-flash`, `openrouter-mistral-contributor/mistralai/mistral-5-nano`, and `openrouter-meta/meta/muse-ember-1.1`, which wrote the tables. A row is kept when the three models that did not write it all answer right.

**Evidence.** The comparison is with an earlier run of every row against the reference solution.

| Rows, by agreement with the reference solution | Kept | Dropped |
|---|---|---|
| `dev-ts-2`: 53 agree | 48 | 5 |
| `dev-ts-2`: 2 disagree | 2 | 0 |
| `dev-ts-2`: 4 that the reference solution cannot reach | 1 | 3 |
| `dev-js-1`: 36 agree | 32 | 4 |
| `dev-js-1`: 6 disagree | 6 | 0 |

All four models call all eight disagreeing rows right. The two on `dev-ts-2` state that the visible snapshot is the same object as the confirmed one; the reference solution stores an equal copy. The six on `dev-js-1` use a folder name that another rule of the specification does not allow. Eight of the nine agreeing rows that were dropped come from one model answering "not determined". The three rows that find the defect of the validator builds are kept. Adding the verdict of the model that wrote the tables changes no row.

**Limits.** Two tasks and one set of tables. A row that disagrees with the reference solution is not always wrong by the text of the specification; the two `dev-ts-2` rows can be defended from it. The same two rows led to four outcomes on four `dev-ts-2` builds: one rejected build became accepted, one stayed rejected on the same check, one gained a second failing check, and the accepted build was rejected afterwards on a check of another rule that applies at the same moment. So the rows point at the place where builds of this task fail, and what goes wrong is a repair that satisfies them and breaks the other rule.

**Decision.** Do not use these verdicts as the condition for starting a table session: they remove none of the rows that disagree with the reference solution. They are a cheap way to drop rows whose input cannot occur, three of four here. For the loss on `dev-ts-2`, removing rows is the wrong remedy in any case: the table has no row in which both rules apply at once, and that is the row a repair would have had to keep.
