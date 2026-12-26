# Panels for results that must stay the same and for what a failed step leaves behind

[Factorial acceptance tables](../factorial-grids/README.md) repair one kind of defect, two rules combined in the wrong order, and miss the defects that reject builds of other tasks. On `dev-ts-2` rejected builds fail a check on unresolved commands. On `dev-js-2`, a durable outbox, they fail after a write to a state folder failed once: the next collection does not stage both records. Neither is a matter of two quantities crossing a boundary.

Experimental design has layouts for exactly these questions. A repeated measurement on the same unit shows whether a result is stable when nothing relevant changed. A crossover layout applies treatments in sequence and, as in [Williams's designs](https://doi.org/10.1071/CH9490149), is built to show what one treatment leaves behind for the next. Those layouts were made for field and laboratory experiments. Using them to write down what a specification requires across two calls is an analogy.

Nothing changes for the builder in what was done so far. One model call per specification, given only the text, lists up to eight places where the specification requires stability or says what must happen for a particular order or after a failed step, and for each writes a small panel: two factors, one for what happens between or first and one for a condition, with the exact results for every combination. The panels would be used like the factorial tables, in a second session after the build.

The prediction was that these panels flag the rejected builds of the two tasks and leave accepted builds alone, as the factorial tables do on the validator task, and that a second session working from them repairs those builds. A panel that flags accepted builds would send that session to change correct code.

## Result

The [replay on saved builds](trials/saved-builds-replay/history.md) does not support a paid trial. The rows are right, 45 of 49 and 54 of 55 against the reference solutions, but they do not reach the defects: the repeated-measures panel flags one of 17 rejected builds, and the crossover panel flags two of the eight rejected builds a repair trial would have used and one of two accepted ones. No builder session was run.
