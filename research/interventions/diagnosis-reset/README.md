# Reconsider a diagnosis after repeated failure

[Earlier repair trials](../heterotic-fresh-context-repair/trials/post-witness-surgical-relay/result.json) found that five of six failing builds still failed after another model took over. The record leaves open whether the original diagnosis contributed. Could a smaller intervention help an agent choose a better next probe before handing off?

[Croskerry's cognitive forcing strategies](https://pubmed.ncbi.nlm.nih.gov/12514691/) use a deliberate pause to reconsider potential errors in clinical judgment. The proposed transfer to debugging is to ask for a rival explanation after two unsuccessful fixes. The agent should choose a probe whose outcome distinguishes the remaining causes. The analogy supplies a hypothesis about observable choices. It provides no evidence about a model's internal reasoning.

The [next-probe trial](trials/next-probe/plan.json) holds the failure history, available actions and answer format fixed across reminders. Each pair changes one replay result. A reminder that helps the agent switch approaches could also divert it from a productive diagnosis. Report both directions for each model.

| Scenario | Stay with the initial diagnosis | Switch to a rival |
| --- | --- | --- |
| Search | search-a, uppercase vs dash | search-b, digit vs length |
| Rebuild | rebuild-b, root vs directory | rebuild-a, extension vs prefix |
| Export | batches-a, four vs six workers | batches-b, five vs seven rows |
| Billing | sessions-b, duration thresholds | sessions-a, rollover clocks |

The [screen](trials/next-probe/screen.mjs) supplies synthetic tasks and an answer key. For example, a 35-row export that loses a row implicates the writer. A 45-row export fills nine five-row pages and leaves a partial seven-row page. If the original 35 rows all survived, the partition stage remains plausible and 18 rows distinguish four workers from six.

## First trial

[Both models passed](trials/next-probe/result.json) all four switch and all four stay cases in silence and with the general reminder. Neither had room to improve. With the targeted reminder, Ember again passed all eight. Flash passed all four switch cases and three stay cases. Its response on `search-a` reached the 8,000-token limit. That counts as a regression, though the cutoff leaves the model's choice unknown.

Hold both routes. A harder trial could give agents the traces and ask them to design their own probes.
