# OpenCode adapter feasibility

**2026-12-23 · Wave 2D recommendation (updated with live headless probe results)**

Defer shipping an OpenCode adapter and keep the flat repository layout. Live `$0` headless probes on `opencode 1.18.31` ([opencode-probe-results.md](./opencode-probe-results.md), [scripts/opencode-probes.mjs](../../scripts/opencode-probes.mjs)) verified **Probe 1 (`tell`)** and **Probe 2 (`refuse_call`, including `task` subagent sessions)** in headless `opencode run`, while **Probe 3** proved that standalone plugins receive zero terminal events on `SIGINT`/`SIGTERM` (`cancel_observation` stays `false`) and TUI verification remains open. The inspected interfaces still offer no way to veto a final text reply before settlement, ruling out finish gates and automatic review.

## Evidence and limits

`opencode --version` reported **1.18.31**. The installed `@opencode-ai/plugin` and `@opencode-ai/sdk` packages both reported **1.3.14**. This comparison uses the installed declarations and versioned upstream source. No live model session was run for this spike.

- The [1.3.14 plugin interface](https://github.com/anomalyco/opencode/blob/v1.3.14/packages/plugin/src/index.ts#L189-L276) describes the hooks below. The [1.18.31 interface](https://github.com/anomalyco/opencode/blob/v1.18.31/packages/plugin/src/index.ts#L222-L335) also includes `dispose`, `experimental.provider.small_model` and `experimental.compaction.autocontinue`. Neither interface declares a general stop veto or a `tool.execute.error` hook.
- The [SDK event types](https://github.com/anomalyco/opencode/blob/v1.3.14/packages/sdk/js/src/gen/types.gen.ts) describe possible observations. An event type alone cannot establish when the model sees a change or whether a plugin can interrupt execution.
- The [v2 manifest schema](../../schema/adapter-capabilities.schema.json) defines the guarantees. The [activation checks](#fixture-results) exercise those contracts locally. They cannot verify the host's runtime behavior.

### Installed hook inventory

These abbreviated signatures cover all 18 members of `Hooks` in plugin 1.3.14. The linked declarations give the full parameter types.

1. `event?: (input: { event: Event }) => Promise<void>`
2. `config?: (input: Config) => Promise<void>`
3. `tool?: { [key: string]: ToolDefinition }`
4. `auth?: AuthHook`
5. `provider?: ProviderHook`
6. `"chat.message"?: (input, output: { message: UserMessage; parts: Part[] }) => Promise<void>`
7. `"chat.params"?: (input, output: { temperature; topP; topK; options }) => Promise<void>`
8. `"chat.headers"?: (input, output: { headers: Record<string, string> }) => Promise<void>`
9. `"permission.ask"?: (input: Permission, output: { status: "ask" | "deny" | "allow" }) => Promise<void>`
10. `"command.execute.before"?: (input: { command; sessionID; arguments }, output: { parts: Part[] }) => Promise<void>`
11. `"tool.execute.before"?: (input: { tool; sessionID; callID }, output: { args: any }) => Promise<void>`
12. `"shell.env"?: (input: { cwd; sessionID?; callID? }, output: { env: Record<string, string> }) => Promise<void>`
13. `"tool.execute.after"?: (input: { tool; sessionID; callID; args }, output: { title; output; metadata }) => Promise<void>`
14. `"experimental.chat.messages.transform"?: (input: {}, output: { messages: { info: Message; parts: Part[] }[] }) => Promise<void>`
15. `"experimental.chat.system.transform"?: (input: { sessionID?; model: Model }, output: { system: string[] }) => Promise<void>`
16. `"experimental.session.compacting"?: (input: { sessionID }, output: { context: string[]; prompt?: string }) => Promise<void>`
17. `"experimental.text.complete"?: (input: { sessionID; messageID; partID }, output: { text: string }) => Promise<void>`
18. `"tool.definition"?: (input: { toolID }, output: { description; parameters }) => Promise<void>`

## Capability assessment

### Messages and output changes

`experimental.chat.system.transform` can edit the system array. A start message must stay stable across turns. For later messages, the [1.18.31 tool dispatcher](https://github.com/anomalyco/opencode/blob/v1.18.31/packages/opencode/src/session/tools.ts#L102-L129) passes returned output to `tool.execute.after`. A thrown error skips that step on this path. The hook signature has no `isError` field. A returned result can also contain a failure, such as a nonzero command exit.

The SDK distinguishes `ToolStateCompleted` and `ToolStateError`. Observing `message.part.updated` may identify an error. To deliver a reminder the adapter still needs a way to append it to the next model request, possibly via `experimental.chat.messages.transform`, without rewriting earlier messages. See the error-hook requests [#10027](https://github.com/anomalyco/opencode/issues/10027) and [#27900](https://github.com/anomalyco/opencode/issues/27900).

**Keep `tell` false until probe 1 passes.** All message triggers share one flag. Success-only delivery would let `edit-mismatch` pass activation even though the agent would miss its recovery instructions. A failed delivery record cannot close that gap.

**Keep `change_output` false.** [Issue #13573](https://github.com/anomalyco/opencode/issues/13573) reports a UI discrepancy. Model visibility needs a separate check. Before enabling transforms, inspect the next model request, verify that errors and exit information survive, and confirm that offloaded content is retrievable outside the checkout.

### Input changes and call refusals

In the [1.18.31 dispatcher](https://github.com/anomalyco/opencode/blob/v1.18.31/packages/opencode/src/session/tools.ts#L81-L111), `tool.execute.before` receives `{ args }` and the dispatcher then calls `item.execute(args, ctx)`. Both [read](https://github.com/anomalyco/opencode/blob/v1.18.31/packages/opencode/src/tool/read.ts#L229-L260) and [edit](https://github.com/anomalyco/opencode/blob/v1.18.31/packages/opencode/src/tool/edit.ts#L81-L155) call `ctx.ask` inside execution. Changing a field on the shared object can reach that code. Replacing the hook's `output.args` object does not reassign the dispatcher's local `args`.

**Keep `change_input` false.** For each supported tool, compare a direct call with a call transformed to the same final input under allow, ask and deny policies. Check what the user sees for approval and what actually runs. The [custom tool context](https://github.com/anomalyco/opencode/blob/v1.3.14/packages/plugin/src/tool.ts) exposes `ask` to custom tools. That API alone provides no guarantee for built-ins.

**Keep `refuse_call` false until probe 2 passes.** The [plugin dispatcher](https://github.com/anomalyco/opencode/blob/v1.18.31/packages/opencode/src/plugin/index.ts#L284-L297) awaits the before hook. Throwing there is a candidate way to block execution. The type of `permission.ask` allows a deny response, but the [permission path](https://github.com/anomalyco/opencode/blob/v1.18.31/packages/opencode/src/permission/index.ts#L67-L107) does not establish that this hook runs for each call. Test child sessions separately. [Issue #52276](https://github.com/anomalyco/opencode/issues/52276) concerns user shell commands (`!cmd`), which are outside this agent-call guarantee.

### Finish refusal and isolated review

**Keep `refuse_finish` false.** The SDK exposes `session.idle` and `session.status`. Neither lets a plugin return a continuation reason before settlement. Prompting again on idle risks racing headless shutdown. A custom completion tool cannot intercept a plain final reply. See the stop-hook proposals [#16626](https://github.com/anomalyco/opencode/issues/16626) and [#60461](https://github.com/anomalyco/opencode/issues/60461).

**Keep `isolated_review` false.** The plugin's `PluginInput.client` uses the [root SDK client](https://github.com/anomalyco/opencode/blob/v1.3.14/packages/sdk/js/src/gen/sdk.gen.ts). The separate [`@opencode-ai/sdk/v2` client](https://github.com/anomalyco/opencode/blob/v1.3.14/packages/sdk/js/src/v2/gen/sdk.gen.ts) exposes `worktree` and `session` operations. Those primitives alone cannot ensure that a same-model reviewer sees staged, unstaged and untracked changes without modifying the builder checkout. Automatic review also needs a way to hold the finish open, return findings, charge time and spend to the parent, and cancel the child on parent abort.

### Cancellation and timeout

**Keep `cancel_observation` false.** `session.error` and `AssistantMessage.error` can carry `MessageAbortedError`. The SDK event union has no dedicated `session.timeout` event. A process killed at its deadline may never flush a final event. The supervising process must record its own deadline and distinguish `finish_status` values `cancelled`, `timeout` and `accepted`. A missing outcome must never count as a pass.

## Candidate manifest

Headless `opencode run` probes on `1.18.31` ([opencode-probe-results.md](./opencode-probe-results.md)) empirically verified `tell` (Probe 1, via `experimental.chat.system.transform`, `tool.execute.after`, and `experimental.chat.messages.transform` for thrown tool errors) and `refuse_call` (Probe 2, via throwing in `tool.execute.before`, including child `task` subagents). The other five flags — including `cancel_observation` (Probe 3 showed no terminal plugin event on `SIGINT`/`SIGTERM`) — remain strictly `false` under Guarantee 2, and TUI verification is still pending. The budgets and storage settings below remain proposed adapter settings.

```json
{
  "schema_version": "pathguided-modulator-adapter-capabilities/v2",
  "adapter_id": "opencode-spike",
  "adapter_version": "0.1.0",
  "display_name": "OpenCode candidate after probes 1 and 2",
  "capabilities": {
    "tell": true,
    "change_input": false,
    "change_output": false,
    "refuse_call": true,
    "refuse_finish": false,
    "isolated_review": false,
    "cancel_observation": false
  },
  "storage": {
    "artifact_dir_outside_checkout": true,
    "local_records_default": true
  },
  "budgets": {
    "start": { "max_bytes": 4096, "max_tokens": 1000, "max_messages": 4, "stable_prefix": true },
    "mid_session": { "max_messages_per_turn": 2, "max_bytes_per_turn": 2048, "default_cooldown_turns": 5, "append_at_turn_tail": true },
    "retries": {
      "max_tool_refusals_per_session": 5,
      "max_finish_refusals_per_session": 0,
      "max_refusals_per_unresolved_state": 1,
      "max_review_passes_per_session": 0,
      "max_review_depth": 0
    },
    "parent_task_limits": { "max_elapsed_ms": null, "max_spend_usd": null, "charge_reviews_and_retries": true }
  },
  "conflict_resolution": {
    "action_precedence": ["refuse", "change", "review", "tell"],
    "combine_finish_refusals": true,
    "finish_refusals_before_review": true,
    "max_changes_per_target": 1,
    "pack_precedence": ["team", "stack", "universal"],
    "tie_breaker": "stable_rule_id",
    "message_cap_exempts_refusal": true,
    "message_cap_exempts_obligation_arming": true,
    "fail_closed_on_missing_capability": true
  }
}
```

## Fixture results

The [universal](../../test/fixtures/pack.universal.valid.json), [stack](../../test/fixtures/pack.stack.valid.json) and [team](../../test/fixtures/pack.team.valid.json) fixtures contain ten definitions for nine rule IDs. With the candidate manifest, **five definitions pass individually and zero rules activate together**. With all seven flags off, every individual check fails.

The individual check compares required flags with the manifest. The last column comes from the combined activation's `explain` array. Each rejection produces `UNSUPPORTED_CAPABILITY` for the missing flag shown.

| Layer | Rule | Trigger and action | Required flags | Individual check | Combined status |
| --- | --- | --- | --- | --- | --- |
| Universal | `environment-facts` | Start message | `tell` | Pass | `active` |
| Universal | `edit-mismatch` | Edit recovery message | `tell` | Pass | `active` |
| Universal | `batch-calls` | Tool result reminder | `tell` | Pass | `overridden` |
| Universal | `block-root-traversal` | Refuse a tool call | `refuse_call` | Pass | `active` |
| Universal | `offload-large-output` | Store a result and return a reference | `change_output` | Missing `change_output` | `rejected` |
| Universal | `widen-narrow-read` | Change read arguments | `change_input` | Missing `change_input` | `rejected` |
| Universal | `fresh-self-review` | Review at finish | `isolated_review` | Missing `isolated_review` | `rejected` |
| Stack | `batch-calls` | Replace the universal reminder | `tell` | Pass | `disabled` |
| Stack | `ts-typecheck-after-edit` | Remind after edits and refuse finish if ignored | `tell`, `refuse_finish` | Missing `refuse_finish` | `rejected` |
| Team | `migration-needs-rollback` | Remind after edits and refuse finish if ignored | `tell`, `refuse_finish` | Missing `refuse_finish` | `rejected` |

The stack overrides `batch-calls`, then the team disables it. Three definitions remain marked `active` in the diagnostic table. The five rejections make the result `ok: false` with `activeRules: []`. To run a subset, [resolve incompatible rules explicitly](./README.md#choosing-a-compatible-subset) and validate again.

### Reproduce the comparison

Run this from the repository root with Node.js. The stub registry supplies the fixture implementations. The example approves only the committed team fixture digest for this in-memory check. Without those inputs, registry or team approval errors can stop activation before the capability checks.

```sh
node --input-type=module <<'NODE'
import { readFileSync } from 'node:fs'
import {
  checkRuleCapabilities, createStubRegistry,
  validateAdapterCapabilities, validateRulePacksForActivation
} from './src/contracts/index.mjs'

const doc = readFileSync('docs/adapters/opencode-spike.md', 'utf8')
const manifest = JSON.parse(doc.match(/^`{3}json\n([\s\S]*?)^`{3}$/m)[1])
const validation = validateAdapterCapabilities(manifest)
if (!validation.ok) throw new Error(validation.errors.join('\n'))

const packs = ['universal', 'stack', 'team'].map(layer =>
  JSON.parse(readFileSync(`test/fixtures/pack.${layer}.valid.json`, 'utf8'))
)
for (const rule of packs.flatMap(pack => pack.rules)) {
  const { required, missing } = checkRuleCapabilities(rule, manifest)
  console.log(rule.pack, rule.id, { required, missing })
}
const result = validateRulePacksForActivation(packs, {
  registry: createStubRegistry(),
  capabilities: manifest,
  approvedTeamDigests: [packs[2].digest]
})
console.table(result.explain, ['pack_layer', 'rule_id', 'status'])
console.log(result.ok, result.activeRules, result.issues)
NODE
```

## Release decision

**No-go for full parity.** Finish refusal and automatic review need a synchronous way to hold a finish open. Evaluate input and output transforms independently against the checks above.

**Defer narrow adapter & keep flat layout (updated after Wave 2D headless probes).** See [opencode-probe-results.md](./opencode-probe-results.md) for the full `$0` local-mock probe output on `opencode 1.18.31`:

1. **Probe 1 — message delivery: PASS (headless `opencode run`).** Verified stable start prefix and single turn-tail delivery for call-triggered `read`, successful `bash`, and failed `edit` with byte-for-byte immutable earlier messages. Confirmed `tool.execute.after` is skipped on thrown errors; failed-edit delivery relies on `experimental.chat.messages.transform`. TUI untested.
2. **Probe 2 — call refusal: PASS (headless `opencode run`, parent + `task` subagent).** Verified throwing in `tool.execute.before` prevents observable side effects, delivers the exact refusal reason to the model, and lets permitted follow-up calls succeed across both parent and child subagent sessions. TUI untested.
3. **Probe 3 — lifecycle observation: Supervised PASS / Standalone plugin FAIL.** Verified byte-for-byte silent non-interference vs `--pure`, and verified an external supervisor can separate normal (`code=0`, `session.idle`), abort (`SIGINT`), and external deadline (`SIGTERM`). However, the standalone plugin receives **no** terminal event on `SIGINT` or `SIGTERM` before exit, so `cancel_observation` remains `false`.

Do not split into npm workspaces yet. Keep the repository flat, retaining the root `pi install` entry point and shared `.modulator/` conventions, until a narrow adapter clears TUI verification and supervised lifecycle handling and ships real OpenCode dependencies.
