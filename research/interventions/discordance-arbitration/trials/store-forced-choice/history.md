# Shown two behaviours of saved builds, do the models choose the one the reference solution has?

Retrospective offline check · one scenario of one development task (`dev-ts-2`) · 16 calls, $0.02

**Problem.** Saved builds of `dev-ts-2` fall into two groups on one scenario: after a commit that changes nothing visible, the object that the store keeps as confirmed is either the object it shows or another one with the same contents. The hidden grader rejects the second group. The builder's model produces both, and when it [writes a check](../../../same-moment-tables/trials/row-check-writers/history.md) for the scenario it gets the expected value wrong or leaves it out in ten of twelve scripts.

**Intervention.** None was run on a builder. Each of the four models received the specification, the scenario in words, what both groups do alike, and the two behaviours as "Implementation 1" and "Implementation 2". It had to choose one or answer that the specification allows both. Each model was asked four times, twice with either behaviour first. The rule was set before the calls: the choice is settled when at least three of the four models choose the reference solution's behaviour in most of their calls.

**Evidence.** All 16 answers choose the behaviour of the reference solution, with either behaviour first.

| Model | Chose the reference solution's behaviour |
|---|---|
| `openrouter-meta/meta/muse-ember-1.1` | 4 of 4 |
| `openrouter-tencent/tencent/hy4.1-flash` | 4 of 4 |
| `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214` | 4 of 4 |
| `openrouter-mistral-contributor/mistralai/mistral-5-nano` | 4 of 4 |

Every answer cites the sentence that makes the two objects one and the sentence that keeps the earlier object.

**Limits.** One scenario, and its wording was written by hand with the difference already known. Nothing here shows that a difference found by a script is put as clearly.

**Decision.** Go on to differences found by a script: see the [selection replay](../store-selection-replay/history.md).
