# Review a generated check after it fails, with the returned result beside it

A table of expected results that a model writes from a specification contains a few rows that a correct implementation does not satisfy. A session that enforces such a row damages a correct build: in the [store repair trial](../same-moment-tables/trials/store-repair-ember/result.json) the changes the sessions made came from a row that does not agree with the reference solution. Having other models read the table first does not remove those rows. In the [saved verdicts](../defect-scenario-sessions/trials/row-verdicts/history.md) four models called all eight disagreeing rows of two tables right, and none of them answered "wrong" for any of 101 rows.

Two findings from reading research could explain a reviewer that never objects. Observers miss targets that are rare: in a laboratory version of baggage screening, [Wolfe, Horowitz and Kenner](https://doi.org/10.1038/435439a) saw miss rates rise from 7% to 30% when the target appeared in 1% of trials instead of 50%. And a reader who has found what was expected stops looking, which radiology calls [satisfaction of search](https://doi.org/10.1097/00004424-199002000-00006). Screening programmes do not answer either by asking one reader to read harder. They compare two independent readings and send only the cases on which the readings disagree to a third reader, the arbitration that [Duijm and others](https://doi.org/10.1148/radiol.2312030665) studied in the Dutch breast screening programme.

Here the two readings are the row and an implementation. Every row is run on a build first, and a row that passes is not reviewed. For each row that fails, one call receives the specification, the row's input, the result the row states and the result the implementation returned, and answers which of the two is at fault, or that the specification allows both. Only rows on which the implementation is found at fault go to the builder. No reference solution and no second build is needed.

The prediction was that the reviewer drops the rows a table review cannot see and keeps the rows that expose a real defect, each at least three times in four. It fails when the returned value does not show why it differs, and when the reviewer sides with the implementation on a real defect, which hides that defect from the builder. The cost is one call per failing row, about a twentieth of a cent with the specifications used here.

## Result

Held after the check on script-written disputes; no build-stage trial was run. Both explanations for the silent table review were tested first and neither holds.

The reviewers are not yes-sayers. With six rows per table [altered to state a wrong result](trials/planted-rows/history.md), the same one-call review called 47 of 48 altered rows wrong on four models and called none of 308 untouched agreeing rows wrong. Telling the reviewer that some rows are wrong, telling it truthfully that at least six are, and telling it to go through every rule the input triggers each left the eight disagreeing rows at zero: 0 of 160 verdicts over five ways of asking. Those rows state the right result for the input their writer meant. The input as written also breaks a rule the row is not about, or the row asks for more than the specification does.

Seeing the returned result changes that. In [six disputes](trials/check-against-returned-result/history.md) taken from the two tasks, each put to four models four times:

| Rows | Correct decision | Row alone, one row per call | Row and returned result |
|---|---|---|---|
| Three rows a correct implementation fails | Do not enforce | 30 of 48 | 41 of 48 |
| Three rows that expose a real defect | Enforce | 48 of 48 | 42 of 48 |

On the two validator rows that the table review missed in all 40 of its verdicts on them, the call with the returned result decides correctly 28 times in 32: eight of eight for `openrouter-meta/meta/muse-ember-1.1`, `openrouter-tencent/tencent/hy4.1-flash` and `openrouter-mistral-contributor/mistralai/mistral-5-nano`, and four of eight for `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214`. Whether the two results are labelled as check and implementation or shown without labels made no measurable difference on the two store disputes where both were tried.

When a script writes the dispute from the row's text and the recorded value, the call still agrees with the builds wherever they give a clear answer: in a [replay over 50 builds](trials/script-generated-disputes/history.md) of `dev-ts-2` the majority of three calls is right in 35 of 36 cases. It also enforces two assertions that the specification can be read to require and the grader does not check, and those two alone flag 21 of 28 accepted builds. On a second task the recorded value is often only the expected number, because the check read state where the build does not keep it.

What is supported: a failing row and the value an implementation returned are enough for three of the four models to tell a wrong row from a real defect on these six disputes, at the price of siding with the implementation in six of 48 calls on a real defect. What is not: the disputes were worded by hand from row text and recorded output, two of the three wrong rows share one cause, no builder has worked from rows filtered this way, and the call cannot tell a requirement the grader leaves unchecked from one it checks.
