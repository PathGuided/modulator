# Batch configuration edits

A change to dozens of deployments can miss one matching row or overwrite a protected exception. For example, a regional rollout might include every service in the region except one pilot group. This [pilot](pilot.mjs) tests whether a coding model can identify the entire scope reliably. The failure is a hypothesis about synthetic fleet changes.

Industrial [batch control](https://www.isa.org/standard/isa-88-00-03) separates the recipe for a process from the equipment that carries it out. Here the agent describes which deployments qualify for a change and the tool applies it to the matching inventory. The proposed benefit is fewer omissions when targets are scattered across a large table.

## Compare two ways to select deployments

Both arms see the same numbered snapshot and give the new value once. The control lists the row numbers to change. The tool accepts groups of exact field matches, each with an optional exclusion. A deployment excluded from one group can still qualify through another. Getting that distinction wrong can apply an incorrect value to many deployments at once.

The [screen](screen.mjs) parses JSON data only. It applies the edit in memory and grades the entire resulting inventory without the reply or arm label. An unnecessary assignment of an existing value has no effect on this grade. A single unintended change or missed update fails the task. Invalid replies receive a separate mark.

Compare exact passes, regressions and cost per pass. A compact selector could reduce response length even when correctness stays flat. Success on these snapshots leaves deployment safety, live inventory changes and review of broad selectors untested.

## Results

Selectors met the efficiency threshold on both models in both phases. Both methods produced all twelve correct inventories per model on the fresh tasks. The selector cost less on every one of those comparisons.

| Phase | Model | Control | Tool | Losses | Cheaper joint passes | Cost per pass change |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [pilot](trials/pilot/result.json) | Ember | 8/8 | 8/8 | 0 | 8 | −53.3% |
| [pilot](trials/pilot/result.json) | Flash | 7/8 | 8/8 | 0 | 6 | −56.4% |
| [replication](trials/replication/result.json) | Ember | 12/12 | 12/12 | 0 | 12 | −56.8% |
| [replication](trials/replication/result.json) | Flash | 12/12 | 12/12 | 0 | 12 | −48.4% |

A cheaper joint pass means both answers passed and the tool cost less on that task. Cost per pass includes charges for misses. The registry evaluates accuracy. The plans separately specify the efficiency and completion thresholds. See the per-task charges in [pilot order](trials/pilot/charges.json) and [replication order](trials/replication/charges.json).

The benefit here is lower spend for the same observed result. The one additional pilot pass on Flash followed a cutoff. This does not establish a lower rate of mistaken edits.

## File exports

The [Casework build trials](../../trials/casework-builds.md) include preview, authorization and a separate check of the exported file. The earlier single-turn efficiency gains did not replicate at the registered threshold in this workflow.
