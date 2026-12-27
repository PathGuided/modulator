# Lower reasoning until the first edit

DeepSeek V4.1 Flash builds at `max` reasoning often spend one planning turn of 5 to 8 minutes before they edit anything. Sessions with such a turn pass less often. This idea lowers reasoning for a build until its first successful edit, then restores the level the build would otherwise use.

## What failure did you observe, and where is the evidence?

An offline scan of 146 saved DeepSeek V4.1 Flash build sessions on private development tasks, all at `max` reasoning, counted turns with at least 40,000 reasoning tokens. 57 sessions had one. They passed 16 of 57, against 53 of 89 for the rest. The long turn is usually the planning step after the first file reads: median turn 6, about 60,000 reasoning tokens, 5 to 8 minutes. It is followed by an edit or a Modulator tool call, not by a loop.

Restricted to tasks that had sessions both with and without a turn over five minutes, sessions with one passed 6 of 34 and sessions without passed 17 of 38. This is a correlation. A harder task could cause both the long turn and the failure.

The shipped DeepSeek build policy is a floor (`deepseek-build-min-low`, `src/config/family-policy.mjs`). It does not limit `max`. Static low reasoning was as accurate as high on short tasks in [reasoning-exit](../reasoning-exit/README.md), but no study compared `max`, static `low` and a schedule that changes during a build.

## Which concept might explain the failure?

Planning before any feedback from the repository has little to check itself against. A long plan can commit the model to an early misreading that later turns must undo. Lower effort before the first edit gets the model to its first test run sooner; full effort afterwards is spent on turns that have tool feedback. This is a hypothesis, not established evidence.

## What exactly changes for the agent, at what moment, and what stays fixed?

- **Changes:** when a build starts, the reasoning level is set to `low`. After the first `edit` or `write` that succeeds, Pi's level returns to the level the build would otherwise use (`max` in this trial). Nothing is said to the model.
- **Trigger:** the build workload starts; the first successful `edit` or `write` tool result ends the low phase. Both are standard host signals in any repository.
- **Fixed:** task, prompt, Modulator packs and review settings (`p2-default-pack`), route, sandbox and grader.
- **Integration point if it advances:** a `target`-style entry in `src/config/family-policy.mjs` applied from `extensions/modulator.ts` (`syncRoleThinking`) and `src/harness/session.mjs`. The trial uses an environment variable on an experiment branch.

## What improvement do you predict? Where could the same intervention cause harm?

Prediction: same or more accepted builds than `max`, with less wall time and cost. Static `low` is the simpler competitor. If the schedule does not beat it, a ceiling is the better change.

Harm: tasks whose first edit needs a careful design may fail more often at low effort. A model that edits very early would see no change, and one that never edits successfully would stay at low effort throughout.

## Trials

- [ds-plan-low-screen](trials/ds-plan-low-screen/plan.json): DeepSeek V4.1 Flash, five private development tasks, `max` against `low` until the first edit, with static `low` as a third arm. [Result](trials/ds-plan-low-screen/result.json): advance to a replication.

| Arm | Passed | Cost | Wall time |
| --- | ---: | ---: | ---: |
| `max` | 3 of 5 | $0.63 | 216 min |
| `low` until the first edit, then `max` | 4 of 5 | $0.52 | 182 min |
| `low` | 3 of 5 | $0.34 | 122 min |

Each difference in passes is one task, with one attempt per arm. Long turns did not go away at `low`: the longest turn of each `low` session still produced 18,600 to 41,200 output tokens. The replication keeps all three arms, because static `low` also met the advance rule at about half the cost.
- [ds-plan-low-replication](trials/ds-plan-low-replication/plan.json): the same three arms, three attempts on each of four of the tasks.

  [Result](trials/ds-plan-low-replication/result.json): incomplete. The operator stopped the replication after 17 of 36 sessions, with too few attempts per arm to apply the rule, and no grades are recorded. Known charges were $1.61. The end-of-build self-review accounted for 43% of the cost of the finished sessions. A new plan should measure it separately from the build because static `low` can also lower the reasoning level inherited by self-review.
