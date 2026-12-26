# Putting permissions first coincided with fewer Terraform cutoffs on Flash

Retrospective decision study · [Findings](../../../../behavior/verification/findings.md#how-this-affected-the-packs) · [Schedule](../../../../behavior/verification/schedule.tsv) · [Project policies](../../../../../src/eval/stack-scenarios.mjs)

`plan-original` and `plan-revision` compared the original Terraform plan reminder and a revision that puts project permissions first. Each had two decisions repeated ten times with a 1,200-token limit. Ember went from 18/20 to 20/20. Flash went from 12/20 to 19/20.

Retain the permission condition. Flash cutoffs fell from eight to one. The [8,000-token follow-up](../terraform-approval-long/history.md) left no room for improvement. The short runs cannot establish a benefit over silence or a gain on finished Terraform changes.
