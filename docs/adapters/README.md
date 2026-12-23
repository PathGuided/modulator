# Adapter capabilities and rule activation

A v2 adapter declares seven flags in its [capability manifest](../../schema/adapter-capabilities.schema.json). Under Guarantee 2, **the entire activation fails** if an enabled rule requires a flag the adapter lacks. A refusal never silently becomes a reminder.

## Pi and OpenCode

The Pi column shows the target contract in the [v2 test fixture](../../test/fixtures/adapter-capabilities.valid.json). The [Pi extension](../../extensions/modulator.ts) uses `before_agent_start` for prompt sections, `tool_call` to block calls, `tool_result` for notes and `agent_before_settle` to continue a turn. The fixture alone cannot establish runtime support for all seven guarantees.

The [OpenCode spike](./opencode-spike.md) compares CLI 1.18.31 source with plugin and SDK 1.3.14 declarations, and [opencode-probe-results.md](./opencode-probe-results.md) records the live `$0` headless `opencode run` verification ([scripts/opencode-probes.mjs](../../scripts/opencode-probes.mjs)). Only capabilities empirically verified by Probes 1 and 2 in headless mode are marked `true` below; all unverified or failing capabilities — including `cancel_observation` after Probe 3 showed no terminal plugin event on `SIGINT`/`SIGTERM`, and all TUI paths — remain strictly `false` under Guarantee 2.

| Flag | When a rule needs it | Required behavior | Pi fixture | OpenCode 1.18.31 (headless probes) |
| --- | --- | --- | --- | --- |
| `tell` | `do.tell` on `start`, `tool_call` or `tool_result` | Keep the start prefix stable and deliver later messages at the turn tail, including after errors | `true` | `true` *(headless Probe 1 PASS; relies on `experimental.*` hooks; TUI untested)* |
| `change_input` | `do.change` on `tool_call` | Apply the same approval checks to transformed and direct calls | `true` | `false` *(unverified)* |
| `change_output` | `do.change` on `tool_result` | Preserve errors and store offloaded output outside the checkout | `true` | `false` *(unverified)* |
| `refuse_call` | `do.refuse` on `tool_call` | Stop execution and return a reason | `true` | `true` *(headless Probe 2 PASS incl. `task` subagent; TUI untested)* |
| `refuse_finish` | `do.refuse` on `finish` or any `if_ignored.refuse` | Block settlement and give the agent a reason to continue | `true` | `false` *(no synchronous stop veto in 1.18.31)* |
| `isolated_review` | `do.review` on `finish` | Run a same-model review of a frozen snapshot or isolated worktree without changing the builder checkout | `true` | `false` *(no finish hold / worktree snapshot guarantee)* |
| `cancel_observation` | Session tracing, independent of rule actions | Distinguish cancellation and timeout from an accepted finish | `true` | `false` *(Probe 3: standalone plugin receives no terminal event on `SIGINT`/`SIGTERM`; supervisor-only; TUI untested)* |

The [limited test fixture](../../test/fixtures/adapter-capabilities.limited.json) has a different capability set from the OpenCode candidate. Use the [spike manifest](./opencode-spike.md#candidate-manifest) to reproduce the comparison.

## How activation fails closed

The [validators](../../src/contracts/validators.mjs) answer two different questions.

- **Can the adapter support this rule?** `requiredCapabilitiesForRule(rule)` combines the action and any escalation. For example, `ts-typecheck-after-edit` uses `do.tell` and `if_ignored.refuse`, so it needs both `tell` and `refuse_finish`. `checkRuleCapabilities(rule, manifest)` returns `required`, `missing`, `issues` and `ok`. Each required flag must be exactly `true`.
- **Can these packs run together?** `validateRulePacksForActivation(packs, options)` checks team approval, validates definitions against the registry and rejects duplicate IDs within a layer. It resolves whole-rule overrides and disables in order from universal to stack to team, then checks capabilities for the remaining enabled rules.

A missing capability produces an `UNSUPPORTED_CAPABILITY` issue with the rule ID. The `explain` array shows the first reason for each rejected rule. Use `issues` for every missing capability. When `ok` is `false`, `activeRules` is empty even if some rows in `explain` say `active`.

## Choosing a compatible subset

A pack can disable its own rules or rules from lower layers. In the [fixture example](./opencode-spike.md#fixture-results), adding the five rejected IDs to the [team pack](../../test/fixtures/pack.team.valid.json)'s existing `disabled_rules` leaves three active rules after the updated digest is approved. This deliberately removes enforcement, including the typecheck and rollback obligations.

To keep the typecheck reminder, leave `ts-typecheck-after-edit` out of `disabled_rules` and replace the entire stack rule in the team pack with a `tool_result` rule that uses only `do.tell`. The [event and action table](../../src/contracts/constants.mjs) prohibits a similar `tell` replacement on the `finish` event of `fresh-self-review`.

The team pack already owns `migration-needs-rollback`. A second team pack cannot disable it, and defining the same ID twice in the team layer fails validation. Make changes in the owning pack, review and approve its new digest, then validate the full set again.

## Repository layout

Keep one repository, a flat root package and the existing `pi install` entry point while Pi is the only shipping integration. Keep `.modulator/` paths independent of the agent. Introduce npm workspaces only when a second adapter meets its [release criteria](./opencode-spike.md#release-decision) and ships dependencies of its own.
