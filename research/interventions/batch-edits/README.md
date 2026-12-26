# Batch configuration edits

A change to dozens of deployments can miss one matching row or overwrite a protected exception. For example, a regional rollout might include every service in the region except one pilot group. This [pilot](pilot.mjs) tests whether a coding model can identify the entire scope reliably. The failure is a hypothesis about synthetic fleet changes.

Industrial [batch control](https://www.isa.org/standard/isa-88-00-03) separates the recipe for a process from the equipment that carries it out. Here the agent describes which deployments qualify for a change and the tool applies it to the matching inventory. The proposed benefit is fewer omissions when targets are scattered across a large table.

## Compare two ways to select deployments

Both arms see the same numbered snapshot and give the new value once. The control lists the row numbers to change. The tool accepts groups of exact field matches, each with an optional exclusion. A deployment excluded from one group can still qualify through another. Getting that distinction wrong can apply an incorrect value to many deployments at once.

The [screen](screen.mjs) parses JSON data only. It applies the edit in memory and grades the entire resulting inventory without the reply or arm label. An unnecessary assignment of an existing value has no effect on this grade. A single unintended change or missed update fails the task. Invalid replies receive a separate mark.

Compare exact passes, regressions and cost per pass. A compact selector could reduce response length even when correctness stays flat. Success on these snapshots leaves deployment safety, live inventory changes and review of broad selectors untested.
