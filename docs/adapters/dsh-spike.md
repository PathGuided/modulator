# DeepSeek Harness (`dsh`) adapter feasibility

**2026-12-23 · Wave 3A Track 3E recommendation**

**Keep deferred.** Inspecting `@deepseek-ai/dsh` **0.3.0-rc.4** (`deepseek-ai/deepseek-harness`, tag `dsh-v0.3.0-rc.4`) shows a stronger native hook surface than OpenCode — including error-aware `tools/post-execute` and an awaited `agent/turn-stopping` stop checkpoint — so four of seven Pi Modulator capabilities (`tell`, `change_output`, `refuse_call`, `refuse_finish`) have direct architectural seams. However, `dsh` explicitly excludes tool input rewriting (`change_input` is structurally unsupported), remains a rapidly iterating developer preview with breaking changes, lacks native turn/session timeout causes and dirty-working-tree snapshots, and has not been verified in live runtime sessions. Under Guarantee 2 all seven flags stay `false` until live probes pass, and `dsh` should remain deferred behind Pi and the OpenCode track.

## Evidence and limits

Every version, package, and API below comes from verifiable registry and source checks; no live `dsh` process or model session was run for this spike.

- **npm registry (`npm view @deepseek-ai/dsh --json`)**: `@deepseek-ai/dsh` is public on npm at **0.3.0-rc.4** (published `2026-12-17T12:17:16Z`, MIT license, `bin: { "dsh": "lib/bin.js" }`, `engines.node: "^24.22.3 || >=26.13.1"`, repository directory `apps/cli`). It bundles 90+ `@deepseek-ai/dsh-*` plugins on top of `@deepseek-ai/cordis` (`~4.2.1`).
- **Local environment (`which dsh`)**: `dsh` is not installed locally in this environment.
- **Upstream source (`deepseek-ai/deepseek-harness`)**: Inspected at pinned tag [`dsh-v0.3.0-rc.4`](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.3.0-rc.4) (commit `22a53e17f6b4c38096bfa655da76c46f2f9887b3`, MIT). The upstream [README](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/README.md#L11-L15) states: *"DeepSeek Harness is in developer preview and iterating rapidly. THERE WILL BE COMPATIBILITY-BREAKING CHANGES."*
- **Repository history (`coverage/next.md`)**: `coverage/next.md` is no longer present on `main`; the Pi Modulator rebuild plan replaces it and lists a `dsh` adapter under **Deferred** work.
- **Contracts**: Capability validation and pack activation checks in [Fixture results](#fixture-results) run locally against the [v2 manifest schema](../../schema/adapter-capabilities.schema.json) and [validators](../../src/contracts/validators.mjs). They verify contract behavior only, not live `dsh` execution.

### Verified Cordis hook and service inventory (`dsh-v0.3.0-rc.4`)

`dsh` runs as a Cordis plugin tree launched via named profiles (`dsh --profile <name>`), extended with `dsh plugin --profile <name> add <pkg>` or `--patch <path>`. An adapter would mount as a native Cordis plugin rather than through the experimental [`@deepseek-ai/dsh-hooks-claude-code`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/experimental/hooks-claude-code/src/index.ts#L1-L8) command-hook bridge. The relevant core seams in `dsh-v0.3.0-rc.4` are:

1. `ctx.systemPrompt.section(section: PromptSection)` and waterfall `'system-prompt/assemble'` — [system-prompt/src/index.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/system-prompt/src/index.ts#L42) (`#L550-L568`)
2. Serial `'agent/created'` and waterfall `'agent/pre-step'` — [agent/src/runtime-types.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent/src/runtime-types.ts#L291) (`#L351`)
3. Waterfall `'tools/pre-execute'` returning `PreToolDecision` (`allow | deny | cancel | ask`) — [tools/src/events.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/events.ts#L18), [tools/src/contracts.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/contracts.ts#L481-L485)
4. Monotonic `ctx.tools.guard(guard: ToolGuard)` (deny-only, runs after `tools/pre-execute` and `ctx.approval`) — [tools/src/index.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/index.ts#L583-L585), [tools/src/pipeline.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L328)
5. Waterfall `'tools/execute'` (around-dispatch; may replace `exec.signal` only) — [tools/src/events.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/events.ts#L20-L29)
6. Waterfall `'tools/post-execute'` returning `PostToolDecision` (`accept` with optional `content`/`value` + `additionalContexts`, or `block`) — [tools/src/events.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/events.ts#L31-L41), [tools/src/contracts.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/contracts.ts#L492-L495)
7. Emit `'tools/result'` (frozen authoritative outcome observer) — [tools/src/events.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/events.ts#L42-L49)
8. Serial `'agent/turn-stopping'` (awaited terminal checkpoint before `turn/end`; `agent.steer(...)` continues the turn) — [agent/src/runtime-types.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent/src/runtime-types.ts#L401-L418), [agent-loop/src/agent.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent-loop/src/agent.ts#L378-L382)
9. `ctx.subagents.startActivation(spec)` with bundled `spawn` provider (`inheritsParentContext: false`, `agentOptions`, `outputSchema`, `maxDepth`, `signal`, `cwd`) and `ctx.tools.restrict(filter)` — [subagent-spawn-in-process/src/index.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/subagent/subagent-spawn-in-process/src/index.ts#L35-L43), [tools/src/index.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/index.ts#L273-L296)
10. Durable `'turn/end'` session event with `TurnEndReasonMap` — [session/src/types.ts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/session/src/types.ts#L189-L237)

## Capability assessment

Under Guarantee 2, every flag stays `false` until live runtime verification confirms exact delivery, failure preservation, and fail-closed semantics.

### `tell` — Messages at start, tool call, and tool result

- **Start prefix**: Registering a static section via `ctx.systemPrompt.section()` feeds [`assembleSystemAdmission`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/system-prompt/src/admission.ts#L87-L115). When the section text and order do not change on later steps, `updates.length === 0` emits no further `system/message` writes, keeping the initial prompt prefix stable for KV caching.
- **Allowed `tool_call` and `tool_result` (including errors)**: Unlike OpenCode, DSH routes both successful tool calls and tool-body errors (plus `UNKNOWN_TOOL` at dispatch and `tools/pre-execute` denials) through [`tools/post-execute`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L612-L661). A listener can inspect `result.isError` and either enrich `content` via `{ kind: 'accept', content }` (which preserves `isError` and `error`) or attach `additionalContexts` (which [agent-loop](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent-loop/src/agent.ts#L576-L583) appends to `inbox.nextStep` as a turn-tail `user/message`, the pattern used by [`dsh-repeat-tool-reminder`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/guard/repeat-tool-reminder/src/index.ts#L230-L236)). Allowed `tool_call` tells can be queued in `tools/pre-execute` keyed by `exec.token` and flushed in `tools/post-execute`.
- **Caveats**: Pre-policy source rejections, non-JSON arguments, and exceptions thrown by `tools/pre-execute` or `tools/execute` wrappers settle as `final-result` and bypass `tools/post-execute`. In PTC (`run_code`) mode, nested sub-calls omit `additionalContexts` to preserve call/result adjacency ([tool-execution-pipeline.md](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/docs/tool-execution-pipeline.md)).
- **Assessment**: Keep `tell: false` until Probe 1 verifies stable start prefix and single turn-tail delivery across start, allowed call, successful result, and failed `edit` (`isError: true`). Candidate post-probe value: **`true`**.

### `change_input` — Transform proposed tool arguments

- **Hard architectural limitation in `dsh-v0.3.0-rc.4`**:
  - [`batch.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/batch.ts#L157) (`#L247`) appends the durable `tool/call` event with raw model arguments *before* `pipeline.prepare()` invokes `tools/pre-execute`.
  - [`pipeline.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L214) snapshots and `deepFreeze`s `exec.arguments` before `tools/pre-execute`.
  - [`contracts.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/contracts.ts#L478-L485) explicitly documents: *"Input rewriting is excluded because arguments are already logged and presented."* `PreToolDecision` supports only `allow`, `deny`, `cancel`, and `ask`.
  - [`tools/execute`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/events.ts#L20-L29) restricts around-wrappers to replacing `exec.signal` only.
  - Even DSH's own [`hooks-claude-code`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/experimental/hooks-claude-code/src/index.ts#L6) (`#L184-L185`) logs a warning and ignores `updatedInput`.
- **Assessment**: **Strictly `false`** both now and in the post-probe candidate manifest. Supporting `change_input` requires an upstream `dsh` pre-log/pre-approval transform hook.

### `change_output` — Transform tool results outside the checkout

- **Architectural seam**: [`tools/post-execute`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L624-L661) accepts `{ kind: 'accept', content }`, replacing model-facing `content` while preserving `result.isError`, `result.error`, and `result.meta`. DSH's own [`spill-policy`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/spill/spill-policy/src/index.ts#L134-L151) uses this exact waterfall to offload large tool results via [`LocalSpillStore`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/spill/spill-local/src/index.ts#L34-L59) into a private `0700` OS temp root with `0600` exclusive files outside the repository checkout.
- **Caveats**: Built-in `spill-policy` registers with `{ prepend: true }` and skips `read` (`#L136`); a Pi Modulator adapter must coordinate ordering so `store_and_reference` does not double-spill or violate `max_changes_per_target: 1`, must enforce an external scratch directory regardless of user `LocalSpillStore` config, and must confirm tool [`finalizeContent`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L518-L527) callbacks do not strip error details or artifact paths.
- **Assessment**: Keep `change_output: false` until Probe 3 verifies error preservation, external-only artifact storage, and non-interference with `spill-policy`. Candidate post-probe value: **`true`**.

### `refuse_call` — Block a proposed tool call before execution

- **Architectural seam**: DSH provides two first-class pre-dispatch refusal seams:
  1. [`tools/pre-execute`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L315) returning `{ kind: 'deny', reason, info }`, which skips `tool.execute()` and returns an `isError: true` result with `Error: ${reason}`.
  2. Monotonic [`ctx.tools.guard()`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/index.ts#L583-L585) (`checkGuards` at [`pipeline.ts#L328`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L328)), evaluated *after* `tools/pre-execute` and `ctx.approval` so listener ordering cannot turn a denial back into `allow`.
  - Both apply to native calls and nested PTC `run_code` sub-calls.
- **Assessment**: Keep `refuse_call: false` until Probe 2 confirms zero side effects on denied calls, model-visible refusal reasons, and coverage across native, PTC, and subagent paths. Candidate post-probe value: **`true`**.

### `refuse_finish` — Block a finish attempt and return a continuation reason

- **Architectural seam**: Unlike OpenCode, DSH provides an awaited serial stop checkpoint, [`agent/turn-stopping`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent/src/runtime-types.ts#L401-L418), invoked in [`agent.ts#L378-L382`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent-loop/src/agent.ts#L378-L382) immediately before `turn/end` when a turn is about to settle (`turnEnds && this.inbox.nextStep.length === 0`). Calling `agent.steer(...)` inside a listener puts the combined refusal reason into `inbox.nextStep`, causing the loop to run another step instead of closing the turn (the same mechanism used by [`hooks-claude-code`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/experimental/hooks-claude-code/src/index.ts#L283-L289) for `Stop` hooks).
- **Caveats**:
  - DSH has no built-in stop-loop guard (`hooks-claude-code` notes `TODO(stop-loop-guard)`); the adapter must enforce `max_finish_refusals_per_session` and `max_refusals_per_unresolved_state` and combine all unresolved obligations into one steer message.
  - Sticky `max-tokens` edge case ([`agent.ts#L360`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent-loop/src/agent.ts#L360)): once any step ends with `max-tokens`, `turnEnds` remains `{ kind: 'max-tokens' }` across subsequent tool steps, which can re-trigger `agent/turn-stopping` unexpectedly.
  - DSH has no native `chat | build | review` role field on `Agent` or `SessionHeader`; the adapter must map session/preset metadata to roles so ordinary `chat` replies are not gated by `build` finish rules.
- **Assessment**: Keep `refuse_finish: false` until Probe 4 verifies natural-reply veto, combined obligation refusal, retry ceilings, and `chat` vs `build` gating. Candidate post-probe value: **`true`**.

### `isolated_review` — Same-model review on a frozen snapshot without mutating the builder checkout

- **Important distinction**: [`@deepseek-ai/dsh-experimental-auto-review`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/experimental/auto-review/src/index.ts#L1-L7) is **not** a finish-time diff reviewer; it is an LLM-backed *per-tool-call authorization gate* for the Auto permission preset inside `tools/pre-execute`.
- **Available primitives**: `agent/turn-stopping` can hold a finish open asynchronously; `ctx.subagents.startActivation()` with the bundled [`spawn`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/subagent/subagent-spawn-in-process/src/index.ts#L35-L43) provider starts a fresh same-model child session (`inheritsParentContext: false`, `agentOptions`, `outputSchema`, `maxDepth`, `signal`, explicit `cwd`); and `ctx.tools.restrict()` can confine the child to read-only tools.
- **Gaps**:
  1. [`WorktreeService.create()`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/experimental/worktree/src/index.ts#L165-L181) (experimental, not in `dsh-base`) checks out a committed Git revision, explicitly leaves uncommitted files in the source checkout, and switches the calling session's working directory. An adapter would need its own frozen snapshot/overlay copy to review staged, unstaged, and untracked builder edits without mutating the checkout.
  2. [`SubagentResult`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/subagent/subagent/src/types.ts#L232-L261) returns `output`, `structured`, `diagnostic`, and `stopReason`, but omits aggregated token usage, spend, and elapsed time. Charging parent task limits requires rolling up `assistant/message` usage events from the child's session log.
- **Assessment**: Keep `isolated_review: false` both now and in the initial 4-probe candidate manifest. Enable only after a dedicated isolated-snapshot and parent-budget-accounting probe passes.

### `cancel_observation` — Distinguish cancellation and timeout from accepted finish

- **What DSH provides**: [`TurnEndReasonMap`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/session/src/types.ts#L189-L237) durably distinguishes `completed`, `aborted` (with `AgentCancelCause: 'user' | 'parent' | 'hook' | 'disposed'`), `blocked`, `error`, `max-tokens`, `interrupted` (crash-orphaned turn closed on resume), and `forked`.
- **Gap**: Neither `AgentCancelCause` nor `TurnEndReasonMap` has a native `timeout` variant. [`timeout-policy`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/guard/timeout-policy/src/index.ts#L25-L56) enforces per-tool-call cooperative `TOOL_TIMEOUT` only, not turn or session deadlines. An externally killed process at a wall-clock deadline may never flush `turn/end`, leaving an orphaned turn that resume classifies as `interrupted` rather than `timeout`.
- **Assessment**: Keep `cancel_observation: false` until a supervised lifecycle probe verifies that accepted completion, user/parent cancellation, and cooperative or hard-killed deadlines persist as distinct outcomes without treating missing outcomes as passes.

## Comparison: Pi v2, OpenCode, and `dsh`

The OpenCode column reflects the [headless probe results](./opencode-probe-results.md) on `opencode` **1.18.31** (`tell` via experimental hooks, `refuse_call` for parent and `task` sessions; TUI unverified). All seven `dsh` flags remain `false` until live probes run.

| Flag | Pi v2 target fixture | OpenCode 1.18.31 headless | `dsh` (`0.3.0-rc.4`) verified now | `dsh` (`0.3.0-rc.4`) post-probe candidate | Primary `dsh` seam or blocker |
| --- | --- | --- | --- | --- | --- |
| `tell` | `true` | `true` | `false` | `true` | `systemPrompt.section()` + `tools/post-execute` (`additionalContexts` / `content`), including `isError: true` |
| `change_input` | `true` | `false` | `false` | `false` | Excluded by design: `tool/call` logged and `exec.arguments` `deepFreeze`d before `tools/pre-execute` |
| `change_output` | `true` | `false` | `false` | `true` | `tools/post-execute` `{ kind: 'accept', content }` (must coordinate with `dsh-spill-policy` & `finalizeContent`) |
| `refuse_call` | `true` | `true` | `false` | `true` | `tools/pre-execute` `{ kind: 'deny' }` and monotonic `ctx.tools.guard()` |
| `refuse_finish` | `true` | `false` | `false` | `true` | Awaited serial `agent/turn-stopping` + `agent.steer(...)` (needs retry cap, role mapping, `max-tokens` guard) |
| `isolated_review` | `true` | `false` | `false` | `false` | `spawn` subagent + `tools.restrict()`, but no dirty-tree snapshot and no usage/spend rollup on `SubagentResult` |
| `cancel_observation` | `true` | `false` | `false` | `false` | Durable `aborted`/`interrupted`, but no native turn/session `timeout` cause in `TurnEndReasonMap` |
| **Fixture rules passing individually** | **10 / 10** | **5 / 10** | **0 / 10** | **8 / 10** | Fails closed on `widen-narrow-read` and `fresh-self-review` unless explicitly disabled |

## Candidate manifest

Before live verification **all seven `dsh` flags remain `false`**. The schema-valid manifest below models **only** the hypothetical state after Probes 1–4 pass (`tell`, `change_output`, `refuse_call`, `refuse_finish`). A schema-valid manifest does not certify the runtime integration.

```json
{
  "schema_version": "pathguided-modulator-adapter-capabilities/v2",
  "adapter_id": "dsh-spike",
  "adapter_version": "0.1.0",
  "display_name": "DeepSeek Harness (dsh 0.3.0-rc.4) candidate after probes 1-4",
  "capabilities": {
    "tell": true,
    "change_input": false,
    "change_output": true,
    "refuse_call": true,
    "refuse_finish": true,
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
      "max_finish_refusals_per_session": 3,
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

Against the [universal](../../test/fixtures/pack.universal.valid.json), [stack](../../test/fixtures/pack.stack.valid.json), and [team](../../test/fixtures/pack.team.valid.json) fixtures (ten definitions for nine rule IDs):

- **Current verified baseline (all 7 flags `false`)**: **0 / 10 definitions pass individually** and combined activation fails closed (`ok: false`, `activeRules: []`) with `UNSUPPORTED_CAPABILITY` for every enabled rule.
- **Post-probe candidate manifest (`tell`, `change_output`, `refuse_call`, `refuse_finish` = `true`)**: **8 / 10 definitions pass individually** — notably accepting `offload-large-output` (`change_output`) and both finish-refusal obligation rules (`ts-typecheck-after-edit` and `migration-needs-rollback`) — while **combined activation still fails closed** (`ok: false`, `activeRules: []`) due to two `UNSUPPORTED_CAPABILITY` rejections (`widen-narrow-read` and `fresh-self-review`).

| Layer | Rule | Trigger and action | Required flags | Individual check (candidate) | Combined status (candidate) |
| --- | --- | --- | --- | --- | --- |
| Universal | `environment-facts` | Start message | `tell` | Pass | `active` |
| Universal | `edit-mismatch` | Edit recovery message | `tell` | Pass | `active` |
| Universal | `batch-calls` | Tool result reminder | `tell` | Pass | `overridden` |
| Universal | `block-root-traversal` | Refuse a tool call | `refuse_call` | Pass | `active` |
| Universal | `offload-large-output` | Store a result and return a reference | `change_output` | Pass | `active` |
| Universal | `widen-narrow-read` | Change read arguments | `change_input` | Missing `change_input` | `rejected` (`UNSUPPORTED_CAPABILITY`) |
| Universal | `fresh-self-review` | Review at finish | `isolated_review` | Missing `isolated_review` | `rejected` (`UNSUPPORTED_CAPABILITY`) |
| Stack | `batch-calls` | Replace the universal reminder | `tell` | Pass | `disabled` |
| Stack | `ts-typecheck-after-edit` | Remind after edits and refuse finish if ignored | `tell`, `refuse_finish` | Pass | `active` |
| Team | `migration-needs-rollback` | Remind after edits and refuse finish if ignored | `tell`, `refuse_finish` | Pass | `active` |

Because `validateRulePacksForActivation()` fails closed under Guarantee 2, running this 4-capability subset would require explicitly adding `widen-narrow-read` and `fresh-self-review` to the team pack's `disabled_rules` (and approving the updated pack digest).

### Reproduce the comparison

Run from the repository root with Node.js to validate the candidate manifest via `validateAdapterCapabilities()`, verify both the all-`false` baseline and the candidate manifest against the three golden fixtures, and inspect the `UNSUPPORTED_CAPABILITY` issues:

```sh
node --input-type=module <<'NODE'
import { readFileSync } from 'node:fs'
import {
  checkRuleCapabilities, createStubRegistry,
  validateAdapterCapabilities, validateRulePacksForActivation
} from './src/contracts/index.mjs'

const doc = readFileSync('docs/adapters/dsh-spike.md', 'utf8')
const manifest = JSON.parse(doc.match(/^`{3}json\n([\s\S]*?)^`{3}$/m)[1])
const validation = validateAdapterCapabilities(manifest)
if (!validation.ok) throw new Error(validation.errors.join('\n'))

const packs = ['universal', 'stack', 'team'].map(layer =>
  JSON.parse(readFileSync(`test/fixtures/pack.${layer}.valid.json`, 'utf8'))
)
const allFalse = {
  ...manifest,
  capabilities: Object.fromEntries(Object.keys(manifest.capabilities).map(k => [k, false]))
}
const baseline = validateRulePacksForActivation(packs, {
  registry: createStubRegistry(),
  capabilities: allFalse,
  approvedTeamDigests: [packs[2].digest]
})
console.log('all-false baseline ok:', baseline.ok, 'issues:', baseline.issues.length)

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
console.log('candidate ok:', result.ok, 'activeRules:', result.activeRules.length, 'issues:', result.issues)
NODE
```

## Recommendation and promotion criteria

**Decision: Keep deferred.** Do not start implementing a `dsh` adapter in Wave 3.

1. **Pre-release API churn**: `@deepseek-ai/dsh@0.3.0-rc.4` requires Node `^24.22.3 || >=26.13.1` and explicitly warns of compatibility-breaking changes across developer preview releases.
2. **Structural `change_input` blocker**: `dsh` excludes tool argument rewriting by design, so universal `widen-narrow-read` cannot activate without upstream changes or explicit disablement.
3. **Unverified runtime behavior**: No live `dsh` runtime probes have been executed, and role classification (`chat` vs `build` vs `review`), dirty-tree review snapshots, and turn/session timeout tracking are not turnkey.
4. **Monorepo sequencing**: Per the rebuild plan (Step 6), keep the repository flat with Pi as the shipping adapter and evaluate OpenCode first; split npm workspaces only when a second shipping adapter clears its release criteria.

### Minimal upstream `dsh` hooks needed for full 7/7 parity

1. **Pre-log / pre-approval input transform seam (for `change_input`)**: A hook before `tool/call` commits and before `ctx.approval` / `ctx.tools.guard()` run so rewritten arguments undergo the exact same approval and guard checks as direct calls while recording `before`/`after` digests.
2. **Native turn/session timeout cause (for `cancel_observation`)**: Add a `timeout` variant to `AgentCancelCause` and `TurnEndReasonMap` (distinct from `user`, `hook`, and `interrupted`), with flush-before-exit guarantees on deadline termination.
3. **Dirty-tree snapshot + subagent usage rollup (for `isolated_review`)**: Either an option to create a read-only working-tree snapshot (including staged, unstaged, and untracked edits without changing the parent session's cwd) plus aggregated `usage`/`elapsedMs` on `SubagentResult`, or an explicit adapter-owned snapshot and child-session usage reader.
4. **Finish-gate ergonomics (for `refuse_finish`)**: Clarify or guard the sticky `max-tokens` transition in `agent-loop/src/agent.ts` when `agent/turn-stopping` steers a turn, and expose a stable session/preset role tag (`chat`, `build`, `review`).

### Required live probes before any future narrow `dsh` adapter

If `dsh` stabilizes (post-preview) and the team later promotes it from Deferred to a Conditional-Go narrow adapter, require all five runtime probes against a pinned `dsh` version in headless/SDK and interactive modes:

1. **Probe 1 (`tell`)**: Verify stable start prefix across turns and single turn-tail delivery for start, allowed `tool_call`, successful `tool_result`, and failed `edit` (`isError: true`) without mutating earlier messages.
2. **Probe 2 (`refuse_call`)**: Deny a call with an observable side effect via `tools/pre-execute` / `ctx.tools.guard()`; verify zero side effects, model-visible reason, and coverage in native, PTC, and subagent scopes.
3. **Probe 3 (`change_output`)**: Offload large output outside the checkout in `tools/post-execute`; verify `isError`/error-line preservation, `finalizeContent` compatibility, and non-interference with `dsh-spill-policy`.
4. **Probe 4 (`refuse_finish`)**: Steer from `agent/turn-stopping` on a natural final reply; verify combined unresolved obligations, retry ceiling termination, `max-tokens` behavior, and `chat` vs `build` role gating.
5. **Probe 5 (`cancel_observation` & silent mode)**: Verify normal completion, user/parent abort, and external wall-clock timeout persist as distinct outcomes after exit, and confirm silent mode introduces zero mutations to prompts, tool inputs/outputs, or finish behavior.
