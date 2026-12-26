# Does a one-call table review notice wrong rows when some are planted?

Retrospective offline check · acceptance tables of two development tasks (`dev-ts-2` and `dev-js-1`, a package validator) · 32 model calls, $0.16

**Problem.** In the [saved verdicts](../../../defect-scenario-sessions/trials/row-verdicts/history.md) on 101 table rows, four models gave 404 verdicts and "wrong" was not among them, although eight rows disagree with the reference solution. Either the reviewers do not object to anything in a long list, or these eight rows are of a kind that reading does not reveal. The remedy differs: the first calls for a different way of asking, the second for different evidence.

**Intervention.** None was run on a builder. Before any call, six rows per table that agree with the reference solution had one part of their stated result rewritten so that it contradicts the reference solution: a throw turned into a silent return, a count moved across its limit, an order reversed, a problem row replaced by another. The altered row took the place of its original. Each of the four models then reviewed each table in one call, with the prompt of the saved verdicts and one of these additions:

- `plain-seeded`: altered rows, nothing added.
- `warned`: original rows, and a sentence that some rows may state a result the specification contradicts.
- `spiked`: altered rows, and a true sentence that at least six rows state a result the specification contradicts.
- `sweep`: original rows, and an instruction to take each input as written and to go through the specification section by section for every rule that input triggers.

The rules were written down before the calls. If `plain-seeded` calls at least 10 of the 12 altered rows wrong on all four models, the review does notice wrong results and the question is closed. `spiked` and `sweep` each count as promising for a model that calls at least four of the eight disagreeing rows wrong and at most three agreeing rows wrong.

**Evidence.** Rows called wrong, over both tables:

| Arm | Model | Altered rows | Disagreeing rows | Agreeing rows |
|---|---|---|---|---|
| `plain-seeded` | `openrouter-meta/meta/muse-ember-1.1` | 12 of 12 | 0 of 8 | 0 of 77 |
| `plain-seeded` | `openrouter-tencent/tencent/hy4.1-flash` | 11 of 12 | 0 of 8 | 0 of 77 |
| `plain-seeded` | `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214` | 12 of 12 | 0 of 8 | 0 of 77 |
| `plain-seeded` | `openrouter-mistral-contributor/mistralai/mistral-5-nano` | 12 of 12 | 0 of 8 | 0 of 77 |
| `warned` | all four | none planted | 0 of 32 | 0 of 356 |
| `spiked` | all four | 48 of 48 | 0 of 32 | 0 of 308 |
| `sweep` | `openrouter-mistral-contributor/mistralai/mistral-5-nano` | none planted | 0 of 8 | 16 of 89 |
| `sweep` | the other three | none planted | 0 of 24 | 0 of 267 |

The first rule is met: without being told, the review calls 47 of 48 altered rows wrong and no untouched agreeing row. No arm is promising. With the saved verdicts, the eight disagreeing rows were judged 160 times in five ways of asking and never called wrong. Under `sweep` one model called 16 agreeing rows of one table wrong.

**Limits.** Two tables by one model. Planting is used elsewhere in the catalog on the other side: [assay spiking](../../../assay-spiking/README.md) plants defects in an implementation to measure the tests, where this check plants wrong rows to measure the reviewer. The altered rows were written by hand and change the stated result; none changes an input, which is where six of the eight disagreeing rows go wrong. Those six share one cause and the other two share another, so the 160 verdicts cover two kinds of error. The two `dev-ts-2` rows can be defended from the text of the specification. Three answers of `openrouter-meta/meta/muse-ember-1.1` were not valid JSON and their verdicts were read by pattern. Four `dev-ts-2` rows that the reference solution cannot reach are left out of the counts.

**Decision.** Stop changing how the table review is asked. A one-call review by any of the four models is a reliable and cheap filter for a wrongly stated result, at a tenth of a cent to a cent per table. It does not see a row whose input, as written, sets off another rule, and neither a warning, nor planted rows, nor a sweep instruction changes that. The next check gives the reviewer [what an implementation returned](../check-against-returned-result/history.md).
