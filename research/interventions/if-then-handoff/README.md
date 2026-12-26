# Link the handoff decision to a specific condition

[Earlier handoff studies](../../behavior/verification/findings.md#why-the-agent-kept-working) found that agents often ordered another job when the dependency or migration was already present. Blanket encouragement to stop could cause an agent to skip a required change.

[Implementation intentions](https://doi.org/10.1037/0003-066X.54.7.493) link an anticipated situation to a response. This work in human psychology suggests an experiment with instruction wording. It does not establish how a coding model makes decisions.

After the final observation, give the agent an explicit if–then rule for deciding whether to finish. Compare it with equivalent advice in prose and with silence. Keep the task, history, permissions, grader and output format fixed. The prediction is fewer redundant actions without more premature finishes.

## First decision study

The [plan](trials/required-work/plan.json) required both models to finish correctly more often with conditional wording than with prose. Only Ember did. The [decision is to hold](trials/required-work/result.json).

| Model | Silence | Prose | If–then |
| --- | ---: | ---: | ---: |
| Muse Ember 1.1 | 0/4 | 1/4 | 3/4 |
| HY4.1 Flash | 1/4 | 3/4 | 3/4 |

The table counts **correct finishes when the work was already complete**. Each column includes two repetitions each of a dependency and a migration. HY4.1 Flash hit the output limit once under each reminder on the dependency. The other misses were unnecessary commands.

On the two companion tasks where a change was required, both models proposed an accepted command every time (24/24 across all conditions). No proposed commands ran. The 48 OpenRouter requests cost $0.025415056 on Meta and Tencent. These are repeated decisions on public examples, with no evidence about the quality of finished patches.

## Replication on fresh handoffs

The [replication plan](trials/fresh-handoffs/plan.json) required two corrections over prose per model. With each reminder, both models finished all four completed tasks correctly and chose all four required commands. Prose left no room to improve, so [both models remain on hold](trials/fresh-handoffs/result.json).

With silence, Ember proposed one unnecessary command on the completed migration and Flash passed all eight cases. These tickets supplied the exact authorized command, which may have made the decisions easier. A follow-up could leave command selection to the agent. The 48 OpenRouter requests cost $0.0077319675.
