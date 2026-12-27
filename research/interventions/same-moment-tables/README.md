# Link rules that decide the same moment, and write the table for the two together

[Factorial acceptance tables](../factorial-grids/README.md) repair a defect that comes from two rules combined wrongly, when a table exists for the right pair of rules. Those tables were made for pairs of lines at least 15 lines apart, on the idea that a builder forgets a distant rule. On `dev-ts-2` the pair behind every traced rejected build is 13 lines apart: one line says that the visible state is the confirmed object itself once no command is unresolved, another that parts of the state which did not change keep their identity and no listener is called. Both apply when the last unresolved command is committed. Builds keep one and break the other, and so did [three of four sessions that worked from the distance tables](../defect-scenario-sessions/README.md), because no table had a row with both.

Telephone software met this as the [feature interaction problem](https://doi.org/10.1109/32.729680): features specified one at a time, each correct alone, that conflict when one event triggers both. The methods that came out of it [look for interactions by the event the features share](https://doi.org/10.1016/S1389-1286(02)00352-3), not by where the features are described. That work is about telephone services analysed by people or model checkers; whether a language model can list such moments from a specification, and whether a table for them repairs a build, is the question here.

Before the build, one call asks for the moments at which two rules both decide the result: an operation in a state where one line requires one thing and another line requires another, any distance apart. A second call writes a factorial table for each of the first six pairs. Each row gives an input and the result, and where both lines apply the result states what each of them requires. The tables go into a copy of the specification under the lines they belong to. After the build, a second session writes one test per row and repairs what fails, as in the trials of the factorial tables.

The prediction is that the rows fail on rejected builds and pass on accepted ones, and that the session repairs the rejected builds without breaking the accepted ones. What could go wrong: the list misses the pair that matters, the table for the right pair has no row that exposes the defect, a row states something the specification does not, and a repair satisfies the rows and breaks something else.

## Result

The first half of the prediction held on one task and the second half did not.

In the [offline check](trials/pairs-and-replay/history.md) the list of same-moment pairs put the known pair of `dev-ts-2` first, and a script that runs the rows of its table found a failing row on 21 of 22 rejected from-scratch builds and on none of 28 accepted ones. On the validator task the list also has the known pair, and the new table for it finds the defect on three of 39 builds where an earlier table for the same two lines finds it on all 39. So the pairs are found, and whether a table's rows expose the defect varies from one draw of the table to the next.

In the [repair trial](trials/store-repair-ember/result.json) on ten `dev-ts-2` builds, a session that works from the tables repaired none of five rejected builds; a requirement-by-requirement review repaired four. Both left all five accepted builds accepted. The idea as tested is retired.

| Second session | Rejected builds repaired | Accepted builds kept | Cost of ten sessions |
|---|---|---|---|
| Review | 4 of 5 | 5 of 5 | $0.37 |
| Same-moment tables | 0 of 5 | 5 of 5 | $0.23 |
| Distance tables | 1 of 5 | 4 of 5 | $0.25 |

The table had the right row, and the sessions that were read tested half of it. The row states that the earlier visible object is returned again and that the visible object is the confirmed one. The tests of that row were read for two of the five sessions: both assert the first, which the rejected builds satisfy, and have no assertion for the second. No call returns the confirmed object; the script reaches it through a call that receives it. After every one of the five sessions the scripted row still fails. Over the 30 patches that the three arms left, the scripted row fails on all eleven the grader rejects and on none of the 19 it accepts.

A [second repair trial](trials/store-repair-every-part-ember/result.json) kept the tables and builds and added three sentences that ask for one assertion per stated part of a row. That session repaired three of the five rejected builds. The earlier instruction, run again beside it, repaired two of the same five, after none in the first trial. The result is held, and a difference of one build is inside the spread between two runs of one instruction.

The rows do not need the reference solution to be made executable. In a [second offline check](trials/row-checks-without-reference/history.md) a separate session wrote the checks from the specification, the tables and one rejected build. Two rows fail on most builds; with rows left out that at least half of the builds fail, a row fails on 20 of 21 rejected builds and on none of 28 accepted ones. Among groups of three builds by one model, keeping the build with the fewest failing rows gives an accepted build 91% of the time, against 52% for a build picked at random.

The builder's model does not write those checks itself. Of [twelve scripts](trials/row-check-writers/history.md) by `openrouter-meta/meta/muse-ember-1.1` two work, and each script that tests the deciding part takes the behaviour of the build beside it as the required one. On a second task, `dev-js-2`, the rows written as checks by a stronger model fail on 15 of 33 rejected builds and on six of 15 accepted ones, which separates nothing. Recording values without expected results and voting on the differences is tried in [discordance arbitration](../discordance-arbitration/README.md).

A [third repair trial](trials/store-row-checks-cheaper-models/result.json) gave the second session the script itself, with what the code returned for each failed assertion, on the same ten builds. The second session was by a cheaper model, where the review's repair rate on these builds was not known.

| Model of the second session | Arm | Rejected builds repaired | Accepted builds kept | Cost of ten sessions |
|---|---|---|---|---|
| `openrouter-tencent/tencent/hy4.1-flash` | Review | 4 of 5 | 5 of 5 | $0.20 |
| `openrouter-tencent/tencent/hy4.1-flash` | Row checks | 3 of 5 | 3 of 5 | $0.04 |
| `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214` | Review | 4 of 5 | 4 of 5 | $0.20 |
| `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214` | Row checks | 2 of 5 | 3 of 5 | $0.09 |

Retired for both models. The sessions acted on the deciding assertion: it passes after 19 of the 20 row-checks sessions, and nine of the ten rejected builds lost their original failure. The loss comes from one row the reference solution fails, which expects the original object after a rollback. It failed on eight of the ten builds, and all 16 sessions on those builds made the code satisfy it; eight of them ended rejected on one other hidden check, and none of the four sessions on the other two builds did. The two assertions of the row that expects a new value on every read were left alone in all 20 sessions. A third route was removed from the plan before any of its sessions, after the first model's result.

What is supported: on this task, executable rows from a same-moment table tell rejected builds from accepted ones, also when a stronger model writes them without the reference solution, and a session handed a failing row makes the code pass it. What is not: that a session can tell a right row from a wrong one that the text can be read to support, that the builder's model, given the rows as text, repairs its build from them, or that the rows find defects on a second task; on `dev-js-2` they do not. On this task a plain review by either cheaper model already repairs four of five rejected builds.
