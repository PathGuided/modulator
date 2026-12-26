# Can the builder's model write the row checks, and do the rows carry to a second task?

Retrospective offline check · saved from-scratch builds of two development tasks (`dev-ts-2`, `dev-js-2`) · 12 sessions, $0.29

**Problem.** The [check without the reference solution](../row-checks-without-reference/history.md) had a stronger model write the row checks, and covered one task. A procedure for a builder's model needs that model to write them, and needs the rows to find defects on another task.

**Intervention.** None was run on a builder. On `dev-ts-2`, twelve sessions of `openrouter-meta/meta/muse-ember-1.1` each wrote a script with one check per stated part of each of the 36 rows, with the instruction to observe indirectly what no call returns. Three sessions started beside a rejected build, three beside an accepted one, and six from the repository without an implementation, where the script could not be run. Each script then ran on 48 other from-scratch builds, 27 accepted and 21 rejected. The rule was set before the sessions: a script works when, with rows left out that at least half of the builds fail, it finds a failing row on at least 15 of the 21 rejected builds and on at most two accepted ones. On `dev-js-2` a stronger model wrote the checks for the 34 rows of that task's tables from the specification, the tables and one rejected build.

**Evidence.** Two of the twelve scripts work. All twelve run on all 48 builds without an error.

| Written | Scripts | Work | Take the rejected builds' behaviour as required | Do not test the deciding part |
|---|---|---|---|---|
| Beside a rejected build | 3 | 0 | 2 | 1 |
| Beside an accepted build | 3 | 2 | 0 | 1 |
| With no implementation in view | 6 | 0 | 1 | 5 |

The deciding row says that two objects are the same object. Its check splits the 48 builds into the same two groups, to within one build, in every script that tests it: 27 accepted and three rejected builds on one side, 18 rejected builds on the other. Which side a script calls wrong follows the build beside it in four of four cases. The two working scripts find a failing row on 20 of 21 rejected builds and on no accepted one. The three that take the other side fail their first two rows on all 27 accepted builds.

On `dev-js-2` all 34 rows pass on the rejected build that the session saw. On 48 other builds a row fails on 15 of 33 rejected builds and on six of 15 accepted ones.

**Limits.** One task for the builder's model, one draw of the tables, twelve sessions. The groups of builds are saved builds of four models. The `dev-js-2` checks were written by a stronger model and were not repeated.

**Decision.** Do not build a procedure on row checks written by the builder's model: it writes the measurement and gets the expected value wrong. The same-moment rows of `dev-js-2` do not separate its builds. The measurement without the expected value is taken up in [discordance arbitration](../../../discordance-arbitration/README.md).
