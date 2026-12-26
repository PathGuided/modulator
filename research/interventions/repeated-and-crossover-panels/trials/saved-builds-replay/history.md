# Do repeated-measures and crossover panels flag the builds a hidden grader rejects?

Retrospective offline check · saved builds of two development tasks (`dev-ts-2` and `dev-js-2`, a durable outbox) · 4 model calls, $0.02

**Problem.** Factorial acceptance tables flag 42 of 43 rejected builds of a validator task and do not cover the defects of other tasks. Before paying for a second session that works from panels of another layout, the panels should separate rejected builds from accepted ones on saved builds.

**Intervention.** None was run on a builder. `openrouter-meta/meta/muse-ember-1.1` read each numbered specification once per layout and wrote the panels: a repeated-measures panel for `dev-ts-2` (8 places, 49 rows) and crossover panels for `dev-js-2` and two other tasks (8 places each, 38 to 55 rows). A separate session turned the rows for `dev-ts-2` and `dev-js-2` into a script that runs each row against a repository through the interfaces the specification defines, and ran it on the reference solution. The script was then run on every saved build. Rows that fail on the reference solution were left out.

**Evidence.** Against the reference solution 45 of 49 repeated-measures rows and 54 of 55 crossover rows agree. Of the five rows that do not agree, two concern whether a result is the same object or an equal copy, two state a result the specification does not support, and one states nothing that can be checked.

| Panel and task | Rejected builds flagged | Accepted builds flagged |
|---|---|---|
| Repeated measures, `dev-ts-2`, 40 builds of several models | 1 of 17 | 0 of 23 |
| Crossover, `dev-js-2`, 39 builds of several models | 19 of 28 | 6 of 11 |
| Crossover, `dev-js-2`, the eight rejected and two accepted builds of the model a repair trial would use | 2 of 8 | 1 of 2 |

On `dev-ts-2` the hidden assertion fails inside a provider that was given a runtime whose two access methods were replaced; the builds do not use the methods they were given. That is not a question of stability, and no row asks it. On `dev-js-2` the rows about a failed commit and a retry fail on some rejected builds, but six of the eight builds that a trial would use pass every row, including builds that fail the hidden check for a write that failed once. The rows inject a failure at the points the specification names; the hidden check makes a write to a state folder fail, which the rows do not do.

**Limits.** One model wrote the panels, with one prompt per layout that was not revised. The scripts were written once and checked against the reference solution and against deliberately broken copies, not reviewed by a second reader. An accepted build that a row flags may break a rule the hidden grader does not test, so the right-hand column is an upper bound on false alarms. The panels for the two other tasks were not replayed.

**Decision.** No paid trial. A second session can repair only what its panel flags, and on the builds available the panels flag too few. Retire these two layouts as written; a panel that injects a failed write at each state-changing call is the [fault sweep](../../../fault-sweep/README.md), which was tested separately.
