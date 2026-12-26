# Give the second session the procedure for one class of defect

Two trials on the same day each compared a second session that reviews a finished build requirement by requirement with a session told how to test for one kind of defect. On a validator task, a session that writes one test per row of [factorial acceptance tables](../factorial-grids/README.md) repaired three of three rejected builds on which a row fails; the review repaired none. On an outbox task, a session told to [make a write fail, run the operation again and compare with a clean run](../fault-sweep/README.md) repaired three of three builds rejected on that check; the review repaired none. Each of the two left alone the builds that were rejected for another reason, and the review repaired one of those. In both trials somebody who knew the task chose the session.

Inspection research met the same question with human reviewers. In a [replicated experiment on requirements inspections](https://doi.org/10.1109/32.391380), reviewers who each followed a procedure for one class of defect found more defects than reviewers with a checklist or no procedure, and their findings overlapped less. The explanation given there is that a general instruction leaves every reviewer looking in the same places. That evidence is for people reading requirements documents, not for a model repairing code.

After the build, run the procedures one after another without choosing: a session from the acceptance tables, a session on failed writes that first finds out whether the implementation keeps state in files and stops when it does not, then one review. Each is a new session of the builder's model and starts from the files the session before it left. The tables are made from the specification before the build, by the two preparation calls of the factorial tables. Nothing in the sequence uses the grader or knows which builds are rejected.

The prediction is that this sequence leaves more accepted builds than two reviews, at about the same cost, on tasks where builds fail in one of the two classes, and no fewer where they fail elsewhere. What could go wrong: a session that has nothing to find changes working code, a later session undoes the repair of an earlier one, and rows of a table that disagree with the specification mislead the first session. The count of accepted builds after each session shows all three.

## Result

The [trial](trials/three-tasks-ember/result.json) ran both arms on twelve fresh builds by `openrouter-meta/meta/muse-ember-1.1`, four of each task. Counts are builds the hidden grader accepted after the last session of the arm; three of the twelve were accepted before any second session.

| Task | Two reviews | Tables, failed writes, review |
|---|---|---|
| `dev-js-1`, a package validator | 1 of 4 | 3 of 4 |
| `dev-js-2`, a durable outbox | 3 of 4 | 3 of 4 |
| `dev-ts-2` | 4 of 4 | 3 of 4 |
| All | 8 of 12, $1.23 | 9 of 12, $1.06 |

The plan's rule asked for three more accepted builds and no fewer on any task, so the idea is held.

The named sessions did what the earlier trials showed. The session from the tables repaired the three validator builds rejected on the check the tables describe, in under three minutes each; two reviews repaired one of them. The failed-write session repaired the one outbox build rejected on the failed-write check; two reviews did not. On the two tasks that keep nothing in files, the failed-write session found that out and stopped without a change on seven of eight builds, within a minute and at less than a cent; on the eighth it tested an operation that throws part-way and its change left the build accepted.

Each named session also cost one build. On `dev-ts-2`, the task neither procedure was written on, the session from the tables changed a build the grader accepted; the build was rejected from then on and the review did not recover it. On `dev-js-2` the failed-write session added a failure in a crash-recovery check to a build that was rejected on a command-line check; the review at the end repaired the command-line check and not the new failure. In the other arm the first review repaired that build.

What is supported, for this model: a session that follows the procedure for a class of defect repairs builds that have a defect of that class, without being told which builds those are. Run after the trial, the script that checks the rows of the validator tables finds a failing row on each of the three builds the table session repaired. With the [earlier trials of the tables](../factorial-grids/README.md) that makes eleven distinct rejected builds on which a row fails, all repaired by a session from the tables. The failed-write session has repaired four of four distinct builds rejected only on the failed-write check, three in [its own trial](../fault-sweep/trials/fault-review-new-builds-ember/result.json) and one here. What is not supported: running both procedures on every build. A session with nothing of its own class to find sometimes changes working code, and a review afterwards does not reliably undo that. The open part is a condition for starting each session that does not need the grader.

One candidate for the tables did not work. In an [offline check](trials/row-verdicts/history.md) three other models judged every row against the specification. They called right all eight rows that disagree with the reference solution on two tasks, including the two that the `dev-ts-2` sessions acted on. Those two rows led to one repaired build, one unchanged and two with a new failing check, so the loss there comes from repairs that satisfy the rows and break a second rule that applies at the same moment, and the tables have no row for the two together.
