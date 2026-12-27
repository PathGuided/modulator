# How do the eight engines build in one turn at high reasoning?

Retrospective offline check · the eight tasks of this idea's screen, `smoke-gate` prompt, three models · 24 calls, $0.08

**Problem.** The [build trial](../stateful-engines/result.json) of this idea ran its control with reasoning off or minimal and up to two turns, and passed two, five and seven of eight tasks on the three cheaper routes. Before using the screen for another idea, the question was where its builds fail when the model reasons.

**Intervention.** None was compared. Each model received the `smoke-gate` prompt of each task once, through plain Pi with no tools and high reasoning, with no second turn. The reply was graded with the screen's own 40-sequence oracle and its finish gate. No rule was set beforehand; this was a diagnosis.

**Evidence.**

| Model | Pass the oracle | Fail their own self-test while passing the oracle | Cost |
|---|---|---|---|
| `openrouter-tencent/tencent/hy4.1-flash` | 5 of 8 | 2 | $0.025 |
| `openrouter-mistral-contributor/mistralai/mistral-5-nano` | 7 of 8 | 2 | $0.033 |
| `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214` | 7 of 8 | 1 | $0.027 |

Of the five failed builds, three return a list where the oracle returns a count: `removedPacks`, `reboundUsers` and `suspendedUsers` in `subscription-seat-packs` (two models) and `removedAliases` in `alias-tag-index` (one model). The specification names these fields and does not state their type. One build rejects the configuration object of `org-budget-tree` and one does not load.

**Limits.** One build per model and task. Reasoning level, the number of turns and the client all differ from the build trial, so the higher pass counts cannot be assigned to one of them. The count of self-test failures on correct builds repeats what [the finish-gate trials](../../../duhem-quine-finish-gate/README.md) measured with more cases.

**Decision.** The screen was not used for another idea. At high reasoning most remaining failures are fields whose type the specification leaves open, which measures a guess at the author's choice. Stating the type of those three results in the task text would remove them.
