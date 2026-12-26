# Do same-moment pairs find the rules behind rejected builds, and do their rows separate the builds?

Retrospective offline check · three development tasks, saved builds of two (`dev-ts-2` and `dev-js-1`, a package validator) · 10 model calls, $0.07

**Problem.** The tables of the earlier trials came from pairs of lines at least 15 lines apart. On `dev-ts-2` the rows of a repeated-measures panel flagged one of 17 rejected builds, and three of four sessions that worked from the distance tables did not repair their build. The pair of rules behind the rejected builds of that task is 13 lines apart and both apply at one moment, the commit of the last unresolved command.

**Intervention.** None was run on a builder. For each of three tasks, `openrouter-meta/meta/muse-ember-1.1` and `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214` each listed up to 15 moments at which two lines both decide the result, in one call. For the first six pairs of the first model on `dev-ts-2` and `dev-js-1`, two more calls wrote a factorial table per pair, 36 and 34 rows. A separate session made the rows executable through the interfaces the specification defines and ran them on the reference solution; rows that fail there were left out. The rest ran on every saved build.

**Evidence.**

| Task | Known pair in the list | Rows that agree with the reference solution |
|---|---|---|
| `dev-ts-2` | first of 15 for the first model, fifth of 15 for the second | 30 of 36 |
| `dev-js-1` | fourth of 14 for the first model, absent for the second | 28 of 30; a sixth table was marked as not determined |

| Builds made from scratch, several models | Rejected, a row fails | Accepted, a row fails |
|---|---|---|
| `dev-ts-2`, 50 builds | 21 of 22 | 0 of 28 |
| `dev-js-1`, 48 builds | 6 of 39 rejected on the known check, 1 of 3 rejected otherwise | 0 of 6 |

On `dev-ts-2` one row of the table for the known pair fails on 20 of the 21 flagged builds: the last command committed with a result whose parts are equal to the visible ones but new objects. On 20 further patches of that task that second sessions left, the rows fail on all seven the grader rejects and on none of the 13 it accepts.

On `dev-js-1` the list has the known pair, and the new table for it does not find the defect: its rows fail on three of the 39 builds, where the rows of the earlier table for the same two lines fail on all 39. The two tables vary the same two counts at different levels, and the earlier inputs also contain entries whose problems are left out of the report, which the new inputs do not.

The lists for the third task, a durable outbox, were not evaluated because its rows are not executable yet.

**Limits.** One draw of the list and of the tables per task. The rows were made executable by a session that could read the reference solution's repository, and rows that fail on the reference solution were left out with its help; a builder's session has neither. The builds are the saved ones of earlier studies, by several models.

**Decision.** Run a repair trial on `dev-ts-2` with these tables. Do not run one on `dev-js-1` with the new table: its rows pass on the builds it would have to repair. Whether a table for the right pair finds the defect depends on the inputs its rows happen to use, so more than one draw per pair is the next thing to measure.
