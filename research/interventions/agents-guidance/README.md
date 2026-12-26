# When does a reminder from AGENTS.md change the next action?

Maintainers often ask for verification before completion. An agent following that advice can still repeat a successful job or stop after a pass made stale by an edit. The [corpus study](../../behavior/findings.md) identifies concerns worth testing. The [decision studies](../../behavior/verification/findings.md) check what the model actually chose.

An instruction at the moment of a choice can make a project condition easier to notice. Compare that reminder with silence, earlier wording or a neutral note while holding the task fixed. A useful cue should reduce mistakes without blocking authorized work. A menu can also make the correct response obvious, and a longer message can change the chance of finishing within the token limit.

## Prior decisions

| Question | Evidence | What happened |
| --- | --- | --- |
| Can the model infer local policy? | [Luna pilot](trials/first-choices/history.md) | Guidance exposed information the baseline lacked. No refusal was needed. |
| Did reminders help across stacks? | [Menu screen](trials/menu-screen/history.md) | Both models were already near perfect on valid choices. |
| Would the agent stop on completed work? | [Open handoffs](trials/handoffs/history.md) and [pnpm and Django rewrite](trials/remaining-work/history.md) | Neither model beat silence on the handoffs. The proposed rewrite suppressed a required migration on Flash. |
| Should it order another verification job? | [Commands](trials/commands/history.md), [longer Flash run](trials/commands-long/history.md), [Go and Rust clarification](../stopping-criteria/trials/check-freshness/history.md) and [Cargo examples](trials/cargo-actions/history.md) | Clarifying when an existing pass counted helped Flash on selected tasks. The later Cargo example did not add a measured benefit. |
| Did approval and scope wording matter? | [Terraform](trials/terraform-approval/history.md), [8,000-token follow-up](trials/terraform-approval-long/history.md) and [Tailwind](trials/theme-revision/history.md) | The Terraform difference disappeared at a higher output cap. Both models passed the Tailwind decisions in silence. |
| Did the next edit improve? | [Go and Prisma](trials/edits/history.md), [longer Flash run](trials/edits-long/history.md) and [fragments](trials/fragments/history.md) | At the higher cap Flash passed every eligible Go and Prisma edit either way. The fragment reminders tied silence. |

## Check what the model receives

The [Pi read check](trials/pi-read-delivery/history.md) traced how guidance reached the request on 20 rules in 17 packs. Pi joined each reminder to the contents of the file. Scripted responses isolate delivery without measuring model behavior. The [live uv comparison](../uv-environment/host/README.md) separately measures execution and reports an exploratory review of source errors.

## What happens if the agent ignores the reminder?

The [Pi finish checks](trials/pi-finish-checks/history.md) kept AGENTS.md fixed and varied the response to a premature stop. With a stale pass, all seven completion checks reopened the session. In three projects with real tests, only the gate gave the script an opportunity to fix the failing change. These results describe the host. The next model comparison should measure how often the agent takes that opportunity, preserves the requested behavior and finishes without repeating valid work.

## Reading the records

The decision studies above are retrospective summaries. Dates refer to the source report. The Luna report gives no date or precise model route. The other studies used Muse Ember 1.1 via Meta or HY4.1 Flash via Tencent with low reasoning effort and temperature 0.3. No immutable model revision was available. See the [schedule](../../behavior/verification/schedule.tsv) for repetitions, limits and controls.

For each decision study, `history.md` describes the question and result. Its neighboring `agents.json` records the control, candidate, scope, source, limits and next step by model. The model decisions summarize what the earlier reports support. Gains include passes recovered from cutoffs. Missing counts and study costs are unknown. Group totals belong to the whole comparison. The same cases can appear in the menu screen, wording checks and follow-ups. Do not add them to estimate independent evidence or spending. Keeping a clarification records an editorial choice. No entry authorizes activation.

Follow the [verification study](../verification-readback/README.md) for an alternative way to check freshness and [stack trials](../../trials/stack-effects.md) for results on delivered work.
