# Flash still chose fewer correct verification actions with the reminder at 8,000 tokens

Retrospective decision study · [Findings](../../../../behavior/verification/findings.md#short-edits-and-checks) · [Schedule](../../../../behavior/verification/schedule.tsv) · [Command design](../../../../behavior/actions/README.md)

`commands-long` repeated the seven verification handoffs five times per condition on Flash with an 8,000-token limit. Flash scored 33/35 without guidance, 26/35 with the reminder upfront and 28/35 with it at the decision.

Four unnecessary Rust checks and one cutoff on a current pass motivated a [Go and Rust wording comparison](../../../stopping-criteria/trials/check-freshness/history.md). The result covers proposed actions across three languages. No command ran.
