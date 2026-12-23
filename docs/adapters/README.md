# Adapter capabilities and rule activation

A v2 adapter declares seven flags in its [capability manifest](../../schema/adapter-capabilities.schema.json). Under Guarantee 2, **the entire activation fails** if an enabled rule requires a flag the adapter lacks. A refusal never silently becomes a reminder.

## Pi, OpenCode and DeepSeek Harness (`dsh`)

The Pi column shows the target contract in the [v2 test fixture](../../test/fixtures/adapter-capabilities.valid.json) and [Pi adapter](../../src/adapters/pi/index.mjs) (`src/adapters/pi/`). The [Pi extension](../../extensions/modulator.ts) uses `before_agent_start` for prompt sections, `tool_call` to block calls, `tool_result` for notes and `agent_before_settle` to continue a turn. The fixture alone cannot establish runtime support for all seven guarantees.

The [OpenCode adapter guide](./opencode-adapter.md) documents the zero-dependency plugin in [`src/adapters/opencode/plugin.mjs`](../../src/adapters/opencode/plugin.mjs) (`src/adapters/opencode/`). Its capability manifest follows the [OpenCode spike](./opencode-spike.md) (comparing CLI 1.18.31 source with plugin and SDK 1.3.14 declarations) and [headless runtime results](./opencode-probe-results.md) on `opencode run` with a local mock model: only `tell` and `refuse_call` passed for that surface, the other five flags remain `false`, and the TUI remains unverified.

The [DeepSeek Harness (`dsh`) adapter guide](./dsh-adapter.md) documents the zero-dependency Cordis plugin in [`src/adapters/dsh/plugin.mjs`](../../src/adapters/dsh/plugin.mjs) (`src/adapters/dsh/`). Its capability manifest follows the [`dsh` spike](./dsh-spike.md) and [headless runtime results](./dsh-probe-results.md) on `@deepseek-ai/dsh@0.3.0-rc.4` in `dsh --profile headless` with a local mock model: `tell`, `change_output`, `refuse_call` and `refuse_finish` passed for headless native tool calls, `change_input`, `isolated_review` and standalone plugin `cancel_observation` remain `false` (`SIGINT` and `SIGTERM` emit identical `aborted/disposed` events and `SIGTERM` exits `0`), and TUI, Web, SDK and PTC modes remain unverified.

| Flag | When a rule needs it | Required behavior | Pi fixture | OpenCode 1.18.31 headless | `dsh` 0.3.0-rc.4 headless |
| --- | --- | --- | --- | --- | --- |
| `tell` | `do.tell` on `start`, `tool_call` or `tool_result` | Keep the start prefix stable and deliver later messages at the turn tail, including after errors | `true` | `true` with experimental hooks | `true` (native headless; producer-owned `source.kind`) |
| `change_input` | `do.change` on `tool_call` | Apply the same approval checks to transformed and direct calls | `true` | `false` | `false` |
| `change_output` | `do.change` on `tool_result` | Preserve errors and store offloaded output outside the checkout | `true` | `false` | `true` (native headless; 64 KiB `bash` buffer caveat) |
| `refuse_call` | `do.refuse` on `tool_call` | Stop execution and return a reason | `true` | `true` for parent and `task` sessions | `true` for parent and `subagent` sessions |
| `refuse_finish` | `do.refuse` on `finish` or any `if_ignored.refuse` | Block settlement and give the agent a reason to continue | `true` | `false` | `true` via `agent/turn-stopping` + `steer()` (headless) |
| `isolated_review` | `do.review` on `finish` | Run a same-model review of a frozen snapshot or isolated worktree without changing the builder checkout | `true` | `false` | `false` |
| `cancel_observation` | Session tracing, independent of rule actions | Distinguish cancellation and timeout from an accepted finish | `true` | `false` for the standalone plugin | `false` for the standalone plugin |

The [limited test fixture](../../test/fixtures/adapter-capabilities.limited.json) has a different capability set from the OpenCode and `dsh` manifests. Use the [OpenCode spike manifest](./opencode-spike.md#candidate-manifest) or [`dsh` manifest](./dsh-spike.md#candidate-manifest) to reproduce each comparison.

## How activation fails closed

The [validators](../../src/contracts/validators.mjs) answer two different questions.

- **Can the adapter support this rule?** `requiredCapabilitiesForRule(rule)` combines the action and any escalation. For example, `ts-typecheck-after-edit` uses `do.tell` and `if_ignored.refuse`, so it needs both `tell` and `refuse_finish`. `checkRuleCapabilities(rule, manifest)` returns `required`, `missing`, `issues` and `ok`. Each required flag must be exactly `true`.
- **Can these packs run together?** `validateRulePacksForActivation(packs, options)` checks team approval, validates definitions against the registry and rejects duplicate IDs within a layer. It resolves whole-rule overrides and disables in order from universal to stack to team, then checks capabilities for the remaining enabled rules.

A missing capability produces an `UNSUPPORTED_CAPABILITY` issue with the rule ID. The `explain` array shows the first reason for each rejected rule. Use `issues` for every missing capability. When `ok` is `false`, `activeRules` is empty even if some rows in `explain` say `active`.

## Choosing a compatible subset

A pack can disable its own rules or rules from lower layers. In the [fixture example](./opencode-spike.md#fixture-results), adding the five rejected IDs to the [team pack](../../test/fixtures/pack.team.valid.json)'s existing `disabled_rules` leaves three active rules after the updated digest is approved. This deliberately removes enforcement, including the typecheck and rollback obligations.

To keep the typecheck reminder, leave `ts-typecheck-after-edit` out of `disabled_rules` and replace the entire stack rule in the team pack with a `tool_result` rule that uses only `do.tell`. The [event and action table](../../src/contracts/constants.mjs) prohibits a similar `tell` replacement on the `finish` event of `fresh-self-review`.

The team pack already owns `migration-needs-rollback`. A second team pack cannot disable it, and defining the same ID twice in the team layer fails validation. Make changes in the owning pack, review and approve its new digest, then validate the full set again. See the compatible-subset setup instructions in [`dsh-adapter.md`](./dsh-adapter.md#compatible-subset-and-configuration) and [`opencode-adapter.md`](./opencode-adapter.md#compatible-subset-configuration) for each host's exact disablement lists.

## Repository layout

All three zero-dependency ESM adapters—[Pi](../../src/adapters/pi/index.mjs) (`src/adapters/pi/`), [DeepSeek Harness (`dsh`)](../../src/adapters/dsh/index.mjs) (`src/adapters/dsh/`), and [OpenCode](../../src/adapters/opencode/index.mjs) (`src/adapters/opencode/`)—live in the flat root package using only Node.js built-ins. Neither the `dsh` Cordis plugin (`src/adapters/dsh/plugin.mjs`) nor the OpenCode plugin (`src/adapters/opencode/plugin.mjs`) adds runtime npm dependencies, so the repository stays flat without npm workspaces while preserving root `pi install` and agent-independent `.modulator/` paths. Introduce npm workspaces only if an adapter later ships runtime npm dependencies of its own.
