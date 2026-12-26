# Both Terraform reminders passed at the higher output limit

Retrospective decision study · [Findings](../../../../behavior/verification/findings.md#how-this-affected-the-packs) · [Schedule](../../../../behavior/verification/schedule.tsv) · [Project policies](../../../../../src/eval/stack-scenarios.mjs)

`plan-original-long` and `plan-revision-long` repeated the two Terraform plan decisions ten times with an 8,000-token allowance on Flash. Both the original reminder and the revision putting permissions first passed 20/20.

The [difference at 1,200 tokens](../terraform-approval/history.md) disappeared. These cases cannot distinguish the two phrasings at the larger limit. A useful follow-up would compare against silence on unfamiliar policy conflicts.
