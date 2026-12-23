# Step 6 Adapter Capability Spike: OpenCode

**Date:** 2026-12-23  
**Purpose:** Verify OpenCode's actual plugin/hook API against all seven Pi Modulator v2 capabilities (`schema/adapter-capabilities.schema.json`) before promising support, document honest gaps, map exact fail-closed load-time rejections, and issue a concrete Go/No-Go and monorepo-split recommendation for Wave 2D.

---

## 1. Evidence & Inspected Artifacts

Every hook name, type signature, and limitation below comes directly from local installation inspection and upstream OpenCode documentation/issue records. Unverified behaviors are explicitly marked **unverified** and mapped to `false` in the conservative capability manifest.

| Source | Exact Version / Location / Reference | What Was Verified |
| --- | --- | --- |
| Local OpenCode CLI | `~/.local/bin/opencode` → `~/.opencode/bin/opencode` (`opencode --version` = **`1.18.31`**) | CLI commands (`opencode run`, `opencode plugin`, `opencode serve`, `opencode session`, `opencode debug`), `--pure` flag (runs without external plugins) |
| Installed plugin types | `~/.opencode/node_modules/@opencode-ai/plugin/dist/index.d.ts` and `dist/tool.d.ts` (`@opencode-ai/plugin@1.3.14` installed on disk; `~/.opencode/package.json` specifies `1.4.4`) | Complete `PluginInput`, `Plugin`, `Hooks` (18 properties), and `ToolContext` TypeScript interfaces |
| Installed SDK types | `~/.opencode/node_modules/@opencode-ai/sdk/dist/gen/types.gen.d.ts` and `dist/v2/gen/sdk.gen.d.ts` (`@opencode-ai/sdk@1.3.14` installed on disk) | Complete `Event` union (`session.idle`, `session.status`, `session.error`, `message.updated`, `message.part.updated`), `MessageAbortedError`, `ToolStateCompleted` vs. `ToolStateError`, `Worktree` client (`create`/`remove`/`list`/`reset`), `Session2` client (`create`/`abort`/`delete`/`children`) |
| Upstream OpenCode docs & issues | `opencode.ai/docs/plugins` and `anomalyco/opencode` GitHub issues (`#10027`, `#13573`, `#16626`, `#27900`, `#52276`, `#60461`) | Success-only behavior of `tool.execute.after`, `output.output` vs. `result.content` mutation bug (`#13573`), lack of `tool.execute.error` (`#10027`, `#27900`), permission-before-hook ordering, and absence of synchronous stop / `session.stopping` hook (`#16626`, `#60461`) |
| Pi Modulator v2 contracts | `schema/adapter-capabilities.schema.json`, `src/contracts/validators.mjs` (`requiredCapabilitiesForRule`, `checkRuleCapabilities`), `test/fixtures/pack.{universal,stack,team}.valid.json` | Exact 7 capability flags and load-time fail-closed rejection rules |

### Complete Verified `Hooks` Surface (`@opencode-ai/plugin@1.3.14`)

Inspecting `export interface Hooks` in `@opencode-ai/plugin@1.3.14/dist/index.d.ts` shows **18 properties total**:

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

*(18 interface members including `auth`/`provider`/`config`/`tool`; critically, **zero** pre-settlement / stop hooks and **zero** `tool.execute.error` hooks exist in this interface.)*

---

## 2. Capability-by-Capability Analysis (All 7 Flags)

### 2.1 `tell` — **Candidate Post-Probe (`false` pre-probe; `true` only after Probe 1 passes)**

- **Start messages (`when.event: "start"`):**
  - `"experimental.chat.system.transform"` provides `output.system: string[]`, allowing static start text to be appended into the stable system prompt prefix.
  - **Gap:** Carries the `experimental.` prefix and is subject to API changes in OpenCode's evolving V2 plugin surface. Must be verified to stay byte-identical across turns so provider KV prompt caches remain valid (Guarantee 4).
- **Mid-session messages (`when.event: "tool_result"` / `"tool_call"`):**
  - `"tool.execute.after"` receives mutable `output: { title: string; output: string; metadata: any }`.
  - **Major gap:** `tool.execute.after` has **no `isError` field** and is **success-only** in OpenCode. Failed tool executions (like `edit` mismatch or `read` ENOENT — two of the highest-value recovery rules in `pack.universal`) transition to `ToolStateError` (`{ status: "error", error: string }`) observed only asynchronously via `event` (`message.part.updated`), bypassing `tool.execute.after` (`anomalyco/opencode` `#10027`, `#27900`).
  - Furthermore, `anomalyco/opencode#13573` documented cases where mutating `output.output` inside `tool.execute.after` was ignored by UI/content rendering.
  - While `"experimental.chat.messages.transform"` can inspect `output.messages` before model dispatch, injecting synthetic parts there must be strictly verified not to mutate earlier history (which would bust KV prompt caches) and to work identically in `opencode run` and TUI mode.
- **Verdict:** **`tell: false` pre-probe** (fail-closed under Guarantee 2 until Probe 1 passes). Becomes `tell: true` in the Candidate Post-Probe Manifest only after a live smoke probe on `opencode 1.18.31` confirms (a) `output.output` mutations actually reach the model on successful tool results, and (b) error-path `tool_result` reminders can be appended cleanly at the turn tail without breaking prompt cache stability.

### 2.2 `change_input` — **Unsupported (`false`)**

- **Available hook:** `"tool.execute.before"` exposes mutable `output.args`.
- **Why it MUST be declared `false`:**
  - Plan Step 3 and `schema/adapter-capabilities.schema.json` require: *"Can apply built-in transforms to proposed tool call inputs **while preserving approval checks**"* (*"Require the same approval checks on transformed tool inputs as on direct calls"*).
  - In OpenCode, native permission rules (`opencode.jsonc` / `Permission.ask()`) are evaluated **before** `tool.execute.before` runs on built-in tools. Unlike custom tools registered via `tool()` (which receive `ToolContext.ask()`), a `tool.execute.before` hook intercepting built-in `read`/`edit`/`bash` cannot force OpenCode's core permission gate to re-evaluate the rewritten `output.args`.
  - Rewriting tool inputs after user/policy approval would violate the approval-recheck safety guarantee.
- **Verdict:** **`change_input: false`** (fail-closed until OpenCode runs permissions after pre-execution transforms or exposes a built-in re-approval API).

### 2.3 `change_output` — **Unsupported (`false`, unverified)**

- **Available hook:** `"tool.execute.after"` exposes mutable `output.output`, and a plugin can write offloaded artifacts outside `PluginInput.worktree` using local filesystem APIs.
- **Why it MUST be declared `false` today:**
  - `schema/adapter-capabilities.schema.json` requires output transforms to **preserve errors** and keep offloaded files outside the checkout.
  - Because `tool.execute.after` exposes no `isError` / exit-code guarantee, bypasses error-throwing tool calls (`ToolStateError`), and has documented `output.output` vs. `result.content` mutation discrepancies (`#13573`), `compact_output` and `store_and_reference` cannot yet be certified safe or model-visible on OpenCode.
- **Verdict:** **`change_output: false`** until a live `opencode 1.18.31` verification test proves mutated `output.output` reaches the model while leaving failed/errored tool outputs intact.

### 2.4 `refuse_call` — **Supported Candidate (`true` — strongest OpenCode hook)**

- **Available hooks:**
  - `"tool.execute.before"`: throwing an `Error(reason)` halts execution before the tool runs and returns an error to the model loop.
  - `"permission.ask"`: setting `output.status = "deny"` denies permission-gated actions.
- **Honest caveats to verify before GA:**
  - Community issue reports note that subagents spawned via OpenCode's `task` tool may bypass top-level project `tool.execute.before` hooks in some builds, and user-initiated `!cmd` shell escapes bypass agent tool hooks (`#52276`).
  - Must verify on `opencode 1.18.31` that throwing in `tool.execute.before` returns a recoverable tool error to the agent (rather than aborting the entire turn) in both TUI and headless `opencode run`.
- **Verdict:** **`refuse_call: true` (candidate post-probe)** — strongest OpenCode hook; flip `true` once Probe 2 confirms recoverable error return in headless `opencode run`.

### 2.5 `refuse_finish` — **Unsupported (`false` — HARD GAP)**

- **Inspected surface:** Every member of `Hooks` in `@opencode-ai/plugin@1.3.14` and `Event` in `@opencode-ai/sdk@1.3.14`.
- **Findings:**
  - OpenCode has **no synchronous pre-settlement / stop hook** (equivalent to Pi's `agent_before_settle`).
  - The only idle/completion signal is `EventSessionIdle` (`{ type: "session.idle", properties: { sessionID } }`) and `EventSessionStatus` (`status.type === "idle"`), both delivered **asynchronously via `Hooks.event` after the agent loop has already ended**.
  - Workarounds that call `client.session.prompt(...)` from inside `session.idle` race process teardown in headless `opencode run`, inject visible synthetic user messages into the transcript, and cannot deterministically combine finish refusals before settlement. (Tracked upstream in `anomalyco/opencode` `#16626` and `#60461`.)
  - Registering a custom completion tool via `Hooks.tool` can refuse explicit tool calls inside its `execute()` handler, **but** cannot stop an agent that simply emits a final assistant text reply without calling the tool.
- **Verdict:** **`refuse_finish: false`** (hard gap). Every finish-refusal rule and every obligation with `if_ignored.refuse` **must** fail closed at load time.

### 2.6 `isolated_review` — **Unsupported (`false`)**

- **Available SDK primitives (`@opencode-ai/sdk` v2):**
  - `client.worktree.create` / `remove` / `list` / `reset` exist for git sandbox worktrees.
  - `client.session.create({ directory, parentID, title, permission })` and `client.session.delete(...)` exist, and `AssistantMessage` exposes `cost`, `tokens`, `modelID`, and `providerID` for spend/token accounting.
- **Why it MUST be declared `false` today:**
  1. **Blocked by `refuse_finish: false`:** Automatic `Review` on `when.event: "finish"` must intercept build completion before settlement, run the isolated review, and return blocking findings to the builder loop for repair. Without a synchronous pre-settlement hook, the builder session has already settled.
  2. **Dirty working tree isolation:** `client.worktree.create` creates a branch/worktree from Git state; mirroring uncommitted staged, unstaged, and untracked changes from the builder checkout without mutating it (plus a non-git frozen snapshot fallback) is not built into the SDK and must be implemented and tested in the adapter.
  3. **Parent task budget enforcement:** Charging subsession wall-clock time and USD spend against the parent task's ceilings and cancelling the child session on parent abort requires end-to-end verification via `client.session.abort`.
- **Verdict:** **`isolated_review: false`**.

### 2.7 `cancel_observation` — **Partial (`true` for user aborts; outer-timeout caveat)**

- **Available SDK events (`@opencode-ai/sdk/dist/gen/types.gen.d.ts`):**
  - `EventSessionError` (`type: "session.error"`) and `AssistantMessage.error` expose a distinct typed `MessageAbortedError` (`{ name: "MessageAbortedError", data: { message } }`) separate from normal `finish` completion.
  - `EventTuiCommandExecute` includes `command: "session.interrupt"`.
- **Honest gap:**
  - The SDK `Event` union has **no dedicated `session.timeout` event**. Provider request timeouts surface as `ApiError` or `UnknownError`, and external wall-clock SIGTERM/SIGKILL cutoffs (like PG17's exit 143) terminate the process before async SSE events flush unless observed by an outer process wrapper.
- **Verdict:** **`cancel_observation: true`** for in-process user aborts (`MessageAbortedError`), with the explicit caveat that outer wall-clock timeouts must be captured and emitted as `finish_status: "timeout"` by the harness/wrapper so cancelled or timed-out runs are never counted as passes.

---

## 3. Candidate Post-Probe OpenCode Capability Manifest

Before Probes 1 and 2 pass live on `opencode 1.18.31`, both `tell` and `refuse_call` remain **unverified** (`false` under Guarantee 2). Once Probes 1 and 2 pass (and before any upstream OpenCode stop-hook release), the schema-valid **Candidate Post-Probe Manifest** for a narrow Wave 2D OpenCode adapter is:

```json
{
  "schema_version": "pathguided-modulator-adapter-capabilities/v2",
  "adapter_id": "opencode-spike",
  "adapter_version": "0.1.0",
  "display_name": "OpenCode Candidate Post-Probe Profile (v1.18.31 / plugin 1.3.14)",
  "capabilities": {
    "tell": true,
    "change_input": false,
    "change_output": false,
    "refuse_call": true,
    "refuse_finish": false,
    "isolated_review": false,
    "cancel_observation": true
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

*(Pre-probe note: prior to passing Probe 1, `tell` is `false`, which fails closed on all `do.tell` rules as well. If Probe 1 confirms success-only `tool.execute.after` without a safe error-path delivery hook, error-triggered `tell` rules must also remain gated or report explicit `delivery.status: "failed"`.)*

---

## 4. Concrete Load-Time Rule Acceptance vs. Fail-Closed Rejection

Evaluating the repository's frozen rule pack fixtures (`test/fixtures/pack.universal.valid.json`, `pack.stack.valid.json`, `pack.team.valid.json`) against the **Candidate Post-Probe Manifest** above (assuming Probes 1 & 2 pass) using `requiredCapabilitiesForRule()` and `checkRuleCapabilities()`:

| Pack Layer & Fixture | Rule ID | Trigger / Action / Escalation | Required Capabilities | OpenCode Load-Time Result | Why (Guarantee 2) |
| --- | --- | --- | --- | --- | --- |
| Universal (`pack.universal.valid.json`) | `environment-facts` | `start` + `do.tell` | `["tell"]` | **Accepted** *(verify KV cache stability of `experimental.chat.system.transform`)* | Only requires `tell` |
| Universal (`pack.universal.valid.json`) | `batch-calls` | `tool_result` (non-error) + `do.tell` + `expect` (no `if_ignored`) | `["tell"]` | **Accepted** *(verify `output.output` reaches model)* | Advisory `tell` with measurement window, no finish refusal |
| Universal (`pack.universal.valid.json`) | `edit-mismatch` | `tool_result` (`is_error: true`) + `do.tell` | `["tell"]` | **Accepted by schema, BLOCKED on runtime probe #1** | Needs verified error-path delivery since `tool.execute.after` is success-only |
| Universal (`pack.universal.valid.json`) | `block-root-traversal` | `tool_call` + `do.refuse` | `["refuse_call"]` | **Accepted** *(verify headless `opencode run` error return)* | `tool.execute.before` throw blocks execution |
| Universal (`pack.universal.valid.json`) | `widen-narrow-read` | `tool_call` + `do.change` (`widen_small_read`) | `["change_input"]` | **REJECTED (`UNSUPPORTED_CAPABILITY`)** | `change_input: false` (no post-rewrite approval re-check) |
| Universal (`pack.universal.valid.json`) | `offload-large-output` | `tool_result` + `do.change` (`store_and_reference`) | `["change_output"]` | **REJECTED (`UNSUPPORTED_CAPABILITY`)** | `change_output: false` (unverified `output.output` + error preservation) |
| Universal (`pack.universal.valid.json`) | `fresh-self-review` | `finish` + `do.review` | `["isolated_review"]` | **REJECTED (`UNSUPPORTED_CAPABILITY`)** | `isolated_review: false` (no pre-settlement finish hook) |
| Stack (`pack.stack.valid.json`) | `ts-typecheck-after-edit` | `tool_result` + `do.tell` + **`if_ignored.refuse`** | `["tell", "refuse_finish"]` | **REJECTED (`UNSUPPORTED_CAPABILITY`)** | `refuse_finish: false`; **never** silently downgraded to advisory-only `tell` |
| Team (`pack.team.valid.json`) | `migration-needs-rollback` | `tool_result` + `do.tell` + **`if_ignored.refuse`** | `["tell", "refuse_finish"]` | **REJECTED (`UNSUPPORTED_CAPABILITY`)** | `refuse_finish: false`; fails closed unless team explicitly disables or overrides without `if_ignored.refuse` |

Under `validateRulePacksForActivation()`, activating the unmodified universal, TypeScript stack, or team packs against OpenCode fails closed with `ok: false` and lists every rejected rule ID and missing capability in `explain`. A user targeting OpenCode must explicitly opt into an OpenCode-compatible subset (e.g., disabling `refuse_finish`/`change_input`/`change_output`/`isolated_review` rules) rather than believing enforcement gates are active when they cannot run.

---

## 5. Wave 2D Recommendation: Go / No-Go & Workspace Split Trigger

### Go / No-Go Decision

- **No-Go for full feature parity (finish gates, `if_ignored.refuse`, `isolated_review`, `change_input`):** Do **not** promise or ship completion-gate enforcement, automated self-review, or input-rewriting transforms on OpenCode until upstream OpenCode ships:
  1. A synchronous pre-settlement / stop hook (`session.stopping` / `before_settle`, upstream `#16626` / `#60461`) capable of vetoing completion in both TUI and `opencode run`; and
  2. Built-in tool permission re-evaluation after `tool.execute.before` argument rewrites.
- **Conditional Go for a narrow Wave 2D OpenCode adapter (`tell` + `refuse_call` + `cancel_observation` + silent observation mode):** Proceed in Wave 2D **only after** a minimal live verification harness against `opencode 1.18.31` passes these three concrete probes:
  1. **Probe 1 (`tell` on both success & error paths):** Confirm `experimental.chat.system.transform` keeps a stable prompt prefix across turns, `tool.execute.after` `output.output` edits reach the LLM on successful tool calls, and identify a cache-safe mechanism (or explicit error-path delivery boundary) for `ToolStateError` results (`edit-mismatch`, `missing-path`).
  2. **Probe 2 (`refuse_call` in TUI & headless `opencode run`):** Confirm throwing an `Error` in `tool.execute.before` blocks the tool before execution and returns a recoverable tool error message to the model without crashing the session.
  3. **Probe 3 (`change_output` feasibility):** Confirm whether `output.output` mutation reaches the LLM reliably in `1.18.31` while preserving errors (`ToolStateError` untouched); only flip `change_output: true` if verified end-to-end.

### Monorepo & npm-Workspace Split Trigger (Plan Step 6)

- **Right now (Wave 1 – Wave 2C): Stay in the flat single-package layout.** Pi is the only shipping adapter, root `package.json` stays zero-dependency for core/replay/eval, and `pi install` continues working with zero friction.
- **Split trigger (Wave 2D):** Convert the existing monorepo to npm workspaces **only at the moment the Wave 2D OpenCode adapter passes Probes 1–2 and begins shipping real `@opencode-ai/plugin` / `@opencode-ai/sdk` integration code**:
  - Keep one repository (`PathGuided/pi-modulator`) permanently.
  - Keep `.modulator/` config/pack/record conventions strictly agent-neutral.
  - Split internal packages cleanly inside the same repo (e.g., `packages/core`, `packages/packs`, `packages/adapter-pi`, `packages/adapter-opencode`) while keeping root `pi install` compatibility intact.
