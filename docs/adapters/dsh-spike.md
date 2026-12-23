# DeepSeek Harness (`dsh`) adapter feasibility (historical spike)

**2026-12-23 · Pre-implementation source review and headless probes of `@deepseek-ai/dsh@0.3.0-rc.4`**

> **Historical record:** This spike evaluated `@deepseek-ai/dsh@0.3.0-rc.4` prior to shipping the headless plugin. Following the 4-capability headless verification below, the zero-dependency Cordis plugin shipped in [`src/adapters/dsh/plugin.mjs`](../../src/adapters/dsh/plugin.mjs) while preserving the flat repository layout—see **[`dsh-adapter.md`](./dsh-adapter.md)** for current usage. Full 7/7 parity and TUI/Web/SDK/PTC surfaces remain deferred as documented below.

**Contents**
- [Evidence and limits](#evidence-and-limits)
- [Capability assessment](#capability-assessment)
- [Comparing Pi, OpenCode, and `dsh`](#comparing-pi-v2-opencode-and-dsh)
- [Candidate manifest](#candidate-manifest)
- [Fixture results](#fixture-results)
- [Recommendation and promotion criteria](#recommendation-and-promotion-criteria)

**Original spike verdict — Conditional-Go for narrow headless evaluation.** Local `$0`-API-cost [headless probes](./dsh-probe-results.md) against `@deepseek-ai/dsh@0.3.0-rc.4` verified `tell`, `change_output`, `refuse_call`, and `refuse_finish`, plus byte-identical silent non-interference, matching the 4-flag headless manifest below. Standalone plugin `cancel_observation` failed (`SIGINT` and `SIGTERM` produced identical `aborted/disposed` plugin events, and `SIGTERM` exited with code `0`).

Keep `change_input`, `isolated_review`, and `cancel_observation` `false`. Full parity remains **No-Go**, interactive TUI/web/SDK and PTC modes remain unverified, and shipping a `dsh` adapter (and splitting npm workspaces) remains **deferred** while `dsh` is in developer preview.

## Evidence and limits

- [The npm package](https://www.npmjs.com/package/%40deepseek-ai/dsh?activeTab=versions) was published on 2026-12-17 under MIT. `npm view @deepseek-ai/dsh@0.3.0-rc.4 --json` lists the `dsh` executable, Node `^24.22.3 || >=26.13.1` and `@deepseek-ai/cordis` `~4.2.1`.
- The upstream tag [`dsh-v0.3.0-rc.4`](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.3.0-rc.4) points to [`22a53e17f6b4c38096bfa655da76c46f2f9887b3`](https://github.com/deepseek-ai/deepseek-harness/commit/22a53e17f6b4c38096bfa655da76c46f2f9887b3). Its [README](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/README.md#L11-L15) warns of breaking changes during developer preview.
- The [local contract checks](#reproduce-the-comparison) exercise the [v2 manifest](../../schema/adapter-capabilities.schema.json) and [activation validators](../../src/contracts/validators.mjs).
- The [headless runtime probe results](./dsh-probe-results.md) (reproducible via [`scripts/dsh-probes.mjs`](../../scripts/dsh-probes.mjs)) tested Probes 1–4 against `@deepseek-ai/dsh@0.3.0-rc.4` in `dsh --profile headless` with a local `127.0.0.1` mock OpenAI-compatible server (`$0` API cost). TUI, Web, SDK, and PTC modes remain unverified.

### Cordis hooks and services

The [CLI](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/apps/cli/src/args.ts#L101-L109) loads a profile with `dsh --profile <name>`. Use `dsh plugin --profile <name> add <pkg>` to install a dependency and `--patch <path>` to apply a configuration overlay. A native Cordis plugin could use the following APIs directly.

1. [`ctx.systemPrompt.section(section)`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/system-prompt/src/index.ts#L550-L568) and the [`system-prompt/assemble` waterfall](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/system-prompt/src/index.ts#L42)
2. Serial [`agent/created`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent/src/runtime-types.ts#L291) and the [`agent/pre-step` waterfall](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent/src/runtime-types.ts#L351)
3. [`tools/pre-execute`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/events.ts#L8-L18) with [`allow`, `deny`, `cancel` or `ask`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/contracts.ts#L481-L485)
4. [`ctx.tools.guard(guard)`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/index.ts#L578-L599) for a denial after [policy and approval](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L312-L344)
5. [`tools/execute`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/events.ts#L20-L29) wraps dispatch and may change only `exec.signal` on the call.
6. [`tools/post-execute`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/events.ts#L31-L41) returns a [`PostToolDecision`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/contracts.ts#L492-L495). An `accept` can replace either `content` or `value`. Both `accept` and `block` can supply `additionalContexts`.
7. [`tools/result`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/events.ts#L42-L49) for observing the frozen final result
8. Serial [`agent/turn-stopping`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent/src/runtime-types.ts#L401-L418) before settlement, with `agent.steer(...)` for continuation
9. [`ctx.subagents.startActivation(spec)`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/subagent/subagent/src/types.ts#L36-L74) with the [`spawn` provider](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/subagent/subagent-spawn-in-process/src/index.ts#L28-L43) and [`ctx.tools.restrict(filter)`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/index.ts#L262-L296) for inherited tools
10. Durable [`turn/end` reasons](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/session/src/types.ts#L189-L237)

## Capability assessment

[Fail-closed activation](./README.md#how-activation-fails-closed) rejects the entire activation if any enabled rule needs an unsupported capability. The [candidate manifest](#candidate-manifest) reflects what activates under the four headless capabilities verified by the [live probes](#live-probe-status-and-remaining-gates).

### `tell` — Messages at start, tool call, and tool result

**Start.** Register a static section with `ctx.systemPrompt.section()`. [Prompt admission](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/system-prompt/src/admission.ts#L87-L118) skips writes when the assembled sections are unchanged and no rebuild or change in completeness is pending. One static section cannot guarantee a stable system prefix across requests.

**Calls and results.** [Approval and guards](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L312-L346) can still deny a call after a pre-execute listener sees it. Denials, successes and [tool-body errors](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L394-L419) can all reach `tools/post-execute`. Correlate by `exec.token` and confirm the call passed policy at `tools/execute` before attaching an allowed-call reminder. Source rejections, non-JSON inputs and some wrapper exceptions [bypass post-execute](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L471-L497).

For a result reminder, [delegate to downstream listeners](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/guard/repeat-tool-reminder/src/index.ts#L227-L236) and preserve their decision when adding `additionalContexts`. The [agent loop](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent-loop/src/agent.ts#L572-L584) queues those messages for the next step.

**Nested calls.** In programmatic tool calling (PTC), [`run_code` forwards nested contexts](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tool-registry-ptc/src/ptc.ts#L658-L688) to its outer result [in submission order](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tool-registry-ptc/tests/ptc.spec.ts#L1406-L1409). An [outer block](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L611-L635) drops deferred contexts and retains only those it supplies. Probe 1 verified native headless reminders without drops or duplicates; PTC nested calls remain unverified.

### `change_input` — Transform proposed tool arguments

In the logged agent loop, [the batch scheduler](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/batch.ts#L154-L159) records [`tool/call` with the original arguments](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/batch.ts#L243-L250) before preparation. The [pipeline](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L208-L217) snapshots and freezes those arguments before `tools/pre-execute`. [`PreToolDecision`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/contracts.ts#L472-L485) explicitly excludes rewriting, and [`tools/execute`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/events.ts#L20-L29) permits changing only the signal on the call. The experimental [command-hook bridge](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/experimental/hooks-claude-code/src/index.ts#L184-L186) warns and ignores `updatedInput`.

Keep `change_input` off even in the candidate. A supported transform would have to run before logging and approval so direct and transformed calls undergo the same checks.

### `change_output` — Transform tool results outside the checkout

For native calls, [`tools/post-execute`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L637-L659) can replace `content` while retaining `isError`, `error` and `meta`. The [tool finalizer](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L509-L531) can still change the content. Check the actual request for both the error details and the reference. For [PTC sub-calls](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tool-registry-ptc/src/ptc.ts#L589-L609), replacing text leaves the typed value available to the program. A smaller dispatch log alone cannot establish a change to the outer model request.

The built-in [spill policy](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/spill/spill-policy/src/index.ts#L134-L156) awaits downstream listeners, skips `read` and handles text-only PTC sub-calls separately in the log. [LocalSpillStore](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/spill/spill-local/src/index.ts#L31-L89) defaults to a private temporary directory but accepts a configured root. Neither permissions nor a temporary directory guarantee placement outside the checkout. [Probe 2](./dsh-probe-results.md#probe-2--change_output-outside-checkout-and-error-preservation) verified the resolved external destination, retrieval, `isError` preservation and a single transformation per target for headless native calls (PTC sub-calls remain unverified).

### `refuse_call` — Block a proposed tool call before execution

[`tools/pre-execute`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/pipeline.ts#L312-L344) can deny a call with a reason. For a rule that must veto dispatch regardless of listener order, [`ctx.tools.guard()`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/index.ts#L578-L599) runs after policy and any approval. A denial skips the tool body and produces an error. A [nested PTC denial](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tool-registry-ptc/src/ptc.ts#L589-L596) reaches the program as a failure it can handle. [Probe 3](./dsh-probe-results.md#probe-3--refuse_call-via-toolspre-execute-and-ctxtoolsguard) verified side-effect prevention and refusal-reason delivery in headless parent and spawned `subagent` sessions (nested PTC calls remain unverified).

### `refuse_finish` — Block a finish attempt and return a continuation reason

The [agent loop](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent-loop/src/agent.ts#L375-L383) awaits [`agent/turn-stopping`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent/src/runtime-types.ts#L401-L418) when the turn would end with an empty next-step inbox. Calling `agent.steer(...)` queues a message and lets the loop continue. The [Stop hook](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/experimental/hooks-claude-code/src/index.ts#L281-L291) uses this mechanism and leaves retry limits to the caller.

Combine unresolved obligations into one message and enforce both `max_finish_refusals_per_session` and `max_refusals_per_unresolved_state`. Map the session to a Modulator role before applying build rules. [A token limit persists across later steps](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent-loop/src/agent.ts#L355-L360), and [Probe 4](./dsh-probe-results.md#probe-4--refuse_finish-max-tokens-silent-non-interference-and-aborttimeout) verified that a steered continuation after `max-tokens` still closes with `final.reason.kind === 'max-tokens'` (exit `1`).

### `isolated_review` — Same-model review on a frozen snapshot without mutating the builder checkout

The experimental [auto-review plugin](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/experimental/auto-review/src/index.ts#L1-L7) authorizes tool calls. For a finish-time diff review, a listener could hold settlement open and use [`spawn`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/subagent/subagent-spawn-in-process/src/index.ts#L28-L43) to start a child with a fresh conversation. The [start options](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/subagent/subagent/src/types.ts#L152-L199) allow a directory, model overrides and a depth limit. Keep `isolated_review` off until a separate probe verifies all of the following.

- **Snapshot.** [`WorktreeService.create()`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/experimental/worktree/src/index.ts#L164-L181) checks out a commit and changes the caller’s directory. The reviewer needs a frozen, read-only copy of staged, unstaged and untracked changes. Verify the builder’s files and working directory stay unchanged.
- **Access.** [`ctx.tools.restrict()`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/tools/src/index.ts#L262-L301) filters inherited tools. The child’s own registrations and inclusions remain visible, and the filter cannot name `run_code`. Verify the effective tools, including nested calls, cannot modify the builder checkout or snapshot. Confirm the reviewer uses the builder’s provider and model.
- **Cancellation.** The [activation signal](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/subagent/subagent/src/types.ts#L36-L74) covers startup until publication. On parent abort or deadline after publication, call and await `activation.dispose()`. Verify the child stops and a partial review cannot count as success.
- **Accounting.** [`SubagentResult`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/subagent/subagent/src/types.ts#L232-L259) lacks aggregate usage, cost and elapsed time. Measure elapsed time and charge child work and retries to the parent. [Message usage is optional](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent-loop/src/agent.ts#L556-L565), so missing usage must remain unknown.

### `cancel_observation` — Distinguish cancellation and timeout from accepted finish

[`TurnEndReasonMap`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/session/src/types.ts#L188-L233) distinguishes `completed`, `aborted`, `blocked`, `error`, `max-tokens`, `interrupted` and `forked`. A live abort can identify a user, parent, hook or disposal. The [timeout policy](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/guard/timeout-policy/src/index.ts#L25-L62) reports a tool-level `TOOL_TIMEOUT`. Neither API identifies a session deadline.

A hard kill can prevent `turn/end` from being written. On resume, `interrupted` identifies an unfinished turn without establishing the cause. A native timeout reason could help cooperative shutdown. For hard deadlines a supervisor must independently record which run it stopped and why. Keep `cancel_observation` off for the standalone plugin: [Probe 4](./dsh-probe-results.md#probe-4--refuse_finish-max-tokens-silent-non-interference-and-aborttimeout) confirmed that `SIGINT` and `SIGTERM` emit identical `aborted/disposed` plugin events and `SIGTERM` exits `0`, so credit lifecycle observation only to an external supervisor that tracks its own deadline.

## Comparing Pi v2, OpenCode and `dsh`

Pi shows the [target fixture](../../test/fixtures/adapter-capabilities.valid.json). [OpenCode 1.18.31 headless probes](./opencode-probe-results.md) verified `tell` via experimental hooks and `refuse_call` for parent and `task` sessions. Its TUI remains unverified. The two `dsh` columns compare the unverified zero-capability baseline with the [headless runtime probe results](./dsh-probe-results.md) for `@deepseek-ai/dsh@0.3.0-rc.4` (TUI, Web, SDK, and PTC remain unverified).

| Flag | Pi v2 target | OpenCode headless | `dsh` unverified baseline | `dsh` 0.3.0-rc.4 headless (probed) | Relevant `dsh` behavior |
| --- | --- | --- | --- | --- | --- |
| `tell` | `true` | `true` | `false` | `true` | Verified (Probe 1): `systemPrompt.section()` + `tools/post-execute` `additionalContexts` on allowed call, success, and `isError: true` (format v4 requires producer-owned `source.kind`) |
| `change_input` | `true` | `false` | `false` | `false` | Arguments are already logged and frozen before `tools/pre-execute` |
| `change_output` | `true` | `false` | `false` | `true` | Verified (Probe 2): `tools/post-execute` `{ kind: 'accept', content }` offloads outside checkout, preserves `isError` + `FS_EDIT_NOT_FOUND`, avoids `dsh-spill-policy` double-rewrite (note 64 KiB `bash` buffer) |
| `refuse_call` | `true` | `true` | `false` | `true` | Verified (Probe 3): `tools/pre-execute` `{ kind: 'deny' }` and monotonic `ctx.tools.guard()` block side effects in parent and spawned `subagent` sessions |
| `refuse_finish` | `true` | `false` | `false` | `true` | Verified (Probe 4): awaited serial `agent/turn-stopping` + `agent.steer(...)` holds finish open and preserves `max-tokens` across continuation (needs adapter retry cap & role mapping) |
| `isolated_review` | `true` | `false` | `false` | `false` | Unverified: fresh child context leaves snapshot isolation, cancellation and usage accounting to the adapter |
| `cancel_observation` | `true` | `false` | `false` | `false` | Failed for standalone plugin (Probe 4): `SIGINT` (`exit 130`) and `SIGTERM` (`exit 0`) emit identical `aborted/disposed` plugin events |
| **Fixture definitions passing individually** | **10 / 10** | **5 / 10** | **0 / 10** | **8 / 10** | Both `dsh` scenarios activate zero rules with the unmodified fixtures |

## Candidate manifest

This manifest matches the four flags verified in [headless Probes 1–4](./dsh-probe-results.md) (`tell`, `change_output`, `refuse_call`, `refuse_finish`) while keeping `change_input`, `isolated_review`, and `cancel_observation` `false` under Guarantee 2. The storage policy and budgets remain proposals for headless evaluation, and TUI/Web/SDK/PTC surfaces are not covered.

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

The [universal](../../test/fixtures/pack.universal.valid.json), [stack](../../test/fixtures/pack.stack.valid.json) and [team](../../test/fixtures/pack.team.valid.json) test fixtures contain ten definitions for nine IDs. The stack overrides `batch-calls` and the team disables it. Eight enabled rules remain for combined validation.

- With all flags off, **0 of 10** definitions pass individually. Combined validation rejects eight rules with ten `UNSUPPORTED_CAPABILITY` issues. The typecheck and migration rules each lack both `tell` and `refuse_finish`.
- With the candidate, **8 of 10** definitions pass individually. Combined validation rejects `widen-narrow-read` and `fresh-self-review`. Both scenarios return `ok: false` and `activeRules: []`. The `active` rows below are diagnostics from `explain`.

| Layer | Rule | Trigger and action | Required flags | Individual check (candidate) | `explain` (candidate) |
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

Explicitly disabling both rejected IDs in the fixture comparison leaves six active rules and removes read widening and isolated review. The example passes `disabledRules` in memory. If editing the team fixture instead, retain its existing `batch-calls` disablement, recalculate its digest and approve the updated pack. See [choosing a compatible subset](./README.md#choosing-a-compatible-subset).

**Shipped rules.** The [bundled universal pack](../../packs/universal/pack.json) contains 19 definitions. It omits `widen-narrow-read`. Only `fresh-self-review` fails the candidate’s individual capability check. The missing `change_input` flag still blocks any pack that requires input transforms.

### Reproduce the comparison

Run from the repository root with Node.js 22.19 or later. The script uses the stub registry and approves only the committed team fixture digest for this in-memory check. It checks both `dsh` scenarios and exits with an error on a mismatch.

```sh
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  checkRuleCapabilities, createStubRegistry,
  validateAdapterCapabilities, validateRulePacksForActivation
} from './src/contracts/index.mjs'

const readJSON = path => JSON.parse(readFileSync(path, 'utf8'))
const doc = readFileSync('docs/adapters/dsh-spike.md', 'utf8')
const candidate = JSON.parse(doc.match(/^`{3}json\n([\s\S]*?)^`{3}$/m)[1])
const baseline = {
  ...candidate,
  capabilities: Object.fromEntries(Object.keys(candidate.capabilities).map(k => [k, false]))
}
const packs = ['universal', 'stack', 'team'].map(layer =>
  readJSON(`test/fixtures/pack.${layer}.valid.json`)
)
const rules = packs.flatMap(pack => pack.rules)
assert.equal(rules.length, 10)
const activate = (capabilities, disabledRules = []) =>
  validateRulePacksForActivation(packs, {
    registry: createStubRegistry(), capabilities, disabledRules,
    approvedTeamDigests: [packs[2].digest]
  })

const incompatible = ['fresh-self-review', 'widen-narrow-read']
const enabled = [
  'block-root-traversal', 'edit-mismatch', 'environment-facts', 'fresh-self-review',
  'migration-needs-rollback', 'offload-large-output', 'ts-typecheck-after-edit', 'widen-narrow-read'
]
for (const [name, manifest, expectedPasses, expectedIssues, expectedIDs] of [
  ['baseline', baseline, 0, 10, enabled],
  ['candidate', candidate, 8, 2, incompatible]
]) {
  const validation = validateAdapterCapabilities(manifest)
  assert.ok(validation.ok, validation.errors.join('\n'))
  const passes = rules.filter(rule => checkRuleCapabilities(rule, manifest).ok)
  assert.equal(passes.length, expectedPasses)
  const result = activate(manifest)
  assert.equal(result.ok, false)
  assert.deepEqual(result.activeRules, [])
  assert.equal(result.issues.length, expectedIssues)
  assert.ok(result.issues.every(issue => issue.code === 'UNSUPPORTED_CAPABILITY'))
  const rejected = [...new Set(result.issues.map(issue => issue.rule_id))].sort()
  assert.deepEqual(rejected, expectedIDs)
  console.log(name, { individual: passes.length, rejected, active: result.activeRules.length })
  console.table(result.explain, ['pack_layer', 'rule_id', 'status'])
}

const subset = activate(candidate, incompatible)
assert.ok(subset.ok, subset.errors.join('\n'))
assert.equal(subset.activeRules.length, 6)
const bundled = readJSON('packs/universal/pack.json').rules
assert.equal(bundled.length, 19)
const unsupported = bundled.filter(rule => !checkRuleCapabilities(rule, candidate).ok)
assert.deepEqual(unsupported.map(rule => rule.id), ['fresh-self-review'])
console.log('Active in fixture subset', subset.activeRules.map(entry => entry.rule.id))
console.log('Unsupported in bundled pack', unsupported.map(rule => rule.id))
NODE
```

## Recommendation and promotion criteria

**Historical decision at spike completion:** The 4-flag headless manifest supports compatible rule subsets (8/10 fixture definitions; 18/19 bundled universal rules with `fresh-self-review` disabled), which subsequently shipped as the zero-dependency headless plugin documented in [`dsh-adapter.md`](./dsh-adapter.md). Follow the [repository layout guidance](./README.md#repository-layout) (flat root package, no npm workspace split) until `dsh` exits developer preview, non-headless surfaces are verified, and an adapter requires external runtime npm dependencies of its own.

### What full parity would require

- Add an upstream input transform before logging and approval. Record the original and final digests and verify identical approval and guard behavior for direct and transformed calls.
- Provide an isolated snapshot, child cancellation and parent usage accounting through the adapter or upstream APIs. Verify them separately before enabling `isolated_review`.
- Supply reliable cancellation and deadline evidence, including distinct timeout causes and supervisor records for hard kills (and addressing `SIGTERM` exiting `0`). A stable role tag would also simplify mapping finish rules to sessions.

### Live probe status and remaining gates

Headless native Probes 1–4 are implemented in [`scripts/dsh-probes.mjs`](../../scripts/dsh-probes.mjs) and detailed in [dsh-probe-results.md](./dsh-probe-results.md):

1. **Probe 1 (`tell`) — PASS (headless native).** Stable system prefix, immutable earlier history, denied-call isolation via `tools/execute`, and single turn-tail `additionalContexts` on allowed call, success, and failed edit (`isError: true`).
2. **Probe 2 (`change_output`) — PASS (headless native).** 59,800B -> 151B external-scratch offload outside the checkout, `isError: true` + `FS_EDIT_NOT_FOUND` preservation, and zero double-rewrite or checkout spill against `dsh-spill-policy` (subject to `dsh-tool-bash`'s 64 KiB internal capture buffer).
3. **Probe 3 (`refuse_call`) — PASS (headless parent + `subagent`).** `tools/pre-execute` (`{ kind: 'deny' }`) and monotonic `ctx.tools.guard()` block side effects before execution across parent and spawned `subagent` sessions while permitted writes succeed.
4. **Probe 4 (`refuse_finish`, silent & lifecycle) — Finish: PASS / Supervised lifecycle: PASS / Standalone plugin `cancel_observation`: FAIL.** Synchronous `agent/turn-stopping` + `agent.steer()`, `max-tokens` persistence across continuation, and byte-identical silent non-interference passed. Standalone plugin `cancel_observation` remains `false` because `SIGINT` (`exit 130`) and `SIGTERM` (`exit 0`) emit identical `aborted/disposed` events.
5. **Remaining promotion gates:** Verify PTC, TUI, Web, and SDK surfaces separately; run a dedicated snapshot/isolation/accounting probe before enabling `isolated_review`; and wait for a stable (non-preview) `dsh` release before committing to adapter maintenance or npm workspaces.
