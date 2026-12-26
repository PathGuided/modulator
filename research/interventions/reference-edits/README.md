# Transfer a value by reference

A [study of bar-code verification](https://doi.org/10.1056/NEJMsa0907115) investigated transcription mistakes during medication administration. The transferable idea is to let a person select an item and have a system carry its identity across the handoff. A coding agent often has the right value in view and still has to reproduce every character in a tool call.

The [editor](editor.mjs) assigns field numbers to a snapshot of JSON documents. Both tools can write a string to a numbered field. The experimental tool also accepts a source number, so `[[4,7]]` writes the original contents of field 7 into field 4. The agent still has to pick both fields correctly. Misreading a number can transfer a perfectly spelled value to the wrong place.

The [pilot](trials/manifest-copy/plan.json) measures complete configuration patches. The grader receives the final documents without tool metadata. Costs include failures. The registry assesses accuracy gains. The plan also tests a separate efficiency hypothesis because even a perfect control can be expensive. A lower bill alone cannot advance a runtime profile.

This prototype receives flat, already visible string fields. It cannot fetch files, execute replies or access another snapshot. An interactive editor would also need to reject stale snapshots and respect read and write permissions.

## Results

Both models spent less per correct patch on the [pilot](trials/manifest-copy/result.json) and the [replication](trials/project-copy/result.json). The replication tasks were written independently and frozen before pilot calls. They cover 65 field updates, from a short theme color to localized text and escaped patterns. Both tools produced the exact requested documents on all twelve tasks for both models.

| Replication | Literal cost per pass | With references | Reduction | Cheaper paired passes |
| --- | ---: | ---: | ---: | ---: |
| Muse Ember 1.1 | $0.000389 | $0.000197 | 49.2% | 11/12 |
| HY4.1 Flash | $0.000189 | $0.000099 | 47.5% | 11/12 |

Both met the prespecified efficiency rule. Each route spent more on one of the two short tasks. The [individual charges](trials/project-copy/efficiency.json) follow plan order. Accuracy remains on hold in the registry. The pilot had one correction on Ember and the replication had no discordant passes. These results compare single-turn edit interfaces, with no measurement of end-to-end savings in a coding session that can also use scripts.

Removing any one task from the replication still leaves savings of at least 40.0% on Ember and 44.0% on Flash. This is an additional sensitivity check. It cannot measure variation between draws on the same task.

## Mixed edits

The [third trial](trials/mixed-edits/plan.json) used real rule text from twelve public Modulator packs. In a simulated publishing task each model had to copy four values, skip a protected rule and write two new labels. Neither route met the efficiency rule. Ember exchanged a gain on Rails for a regression on React, leaving both tools at 11/12. Flash improved from 11/12 to 12/12 but saved only 12.2% per pass. See the [scores](trials/mixed-edits/result.json) and [charges](trials/mixed-edits/efficiency.json).

## Reproduce the comparison

From the repository root, run `node research/interventions/reference-edits/efficiency.mjs` to check each task's charges against the registry totals and report both the cost threshold and the sensitivity check. Run `node --test research/interventions/reference-edits/editor.test.mjs` to check the editor offline.

For a fresh trial, follow the [paired protocol](../../trials/README.md). Use the root screen.mjs for the pilot and each trial's own screen.mjs for the later studies. The mixed cases require the pack revision listed in their plan. Submit `messages(job.task, plan.arms[job.arm])` to the specified model. Count any cutoff as C. Otherwise call `compile(job.task, reply, job.arm)`, then pass just the task ID and returned documents to `grade`. Preserve the result, billed cost and elapsed milliseconds for every job. Reconcile charges and output tokens in task order before interpreting savings. Never replace a previous trial's measurements.

## File exports

The [Casework build trials](../../trials/casework-builds.md) include preview, authorization and a separate check of the exported file. The earlier single-turn efficiency gains did not replicate at the registered threshold in this workflow.
