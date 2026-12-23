# OpenCode 1.18.31 Runtime Probe Results

**2026-12-23 · Wave 2D live verification (`$0.00` API cost)**

This report records the empirical results of executing Probes 1–3 from [opencode-spike.md](./opencode-spike.md#release-decision) against local `opencode 1.18.31` using [scripts/opencode-probes.mjs](../../scripts/opencode-probes.mjs). Every probe ran headless `opencode run` in an isolated temporary Git workspace (`HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `OPENCODE_CONFIG`, `NPM_CONFIG_OFFLINE=true`) pointed at an in-process `127.0.0.1` mock OpenAI-compatible SSE server. Zero paid API calls and zero remote inference requests were made.

## Summary

| Probe | Headless `opencode run` Result | Standalone Plugin Result | Key Observed Evidence |
| --- | --- | --- | --- |
| **Probe 1 — Message delivery & prefix stability** | **PASS** | **PASS** (relies on `experimental.*` hooks) | 4 main requests; `system_prefix_stable: true`; `earlier_messages_immutable: true`; call-triggered `read`, successful `bash`, and failed `edit` each delivered once at turn tail (`count=1, at_turn_tail=true`). Confirmed `tool.execute.after` is **not** called on failed `edit`; delivery used `experimental.chat.messages.transform` on `part.state.error`. |
| **Probe 2 — Call refusal & side-effect prevention** | **PASS** | **PASS** | Throwing in `tool.execute.before` prevented both `parent-blocked.txt` (parent session) and `subagent-blocked.txt` (`task` subagent session; 2 distinct plugin sessions intercepted). Exact refusal strings reached both parent and child models; permitted follow-up `write` calls (`parent-allowed.txt`, `subagent-allowed.txt`) succeeded. |
| **Probe 3 — Lifecycle observation & silent non-interference** | **Supervised: PASS** | **FAIL** (`cancel_observation` stays `false`) | Silent observer plugin vs `--pure` produced byte-for-byte identical normalized HTTP requests (`silent_non_interference_byte_identical: true`). Normal exit emitted `code=0`, `step_finish(reason="stop")`, and plugin `session.idle`. Both `SIGINT` (abort) and `SIGTERM` (external deadline) terminated mid-stream with **zero** terminal plugin event (`plugin_observed_terminal_event: false`); only an external supervisor distinguished `accepted` vs `cancelled` vs `timeout`. |

## Exact Probe Details

### Probe 1 — Message delivery & prefix stability

- **Command pattern**: `opencode run --dir <temp-proj> -m mocklocal/mock-model --format json "Execute Probe 1 sequence"`
- **Exit / Timing**: `exit_code: 0`, `signal: null`, `elapsed_ms: 2538`, `main_requests_captured: 4`
- **Observed hook behavior**:
  - `experimental.chat.system.transform` appended `MODULATOR_PROBE1_START_PREFIX` as a dedicated `system` message. Across all 4 requests, the system message array remained byte-for-byte identical (`system_prefix_stable: true`, `start_token_present_all_turns: true`).
  - Turn 1 (`p1_call_read`, `read`): `tool.execute.before` recorded a pending note and `tool.execute.after` appended `[PROBE1_CALL_TRIGGERED]` to `output.output`. Request 2 received it once at the turn tail.
  - Turn 2 (`p1_call_bash`, `bash`): `tool.execute.after` appended `[PROBE1_RESULT_SUCCESS]` to `output.output`. Request 3 received it once at the turn tail while Request 2's messages remained unchanged.
  - Turn 3 (`p1_call_edit_fail`, `edit` with non-matching `oldString`): `tool.execute.after` was **skipped** (`after_hook_called_on_failed_edit: false`), confirming the source-code reading in [opencode-spike.md](./opencode-spike.md#messages-and-output-changes). Delivering `[PROBE1_FAILED_EDIT]` via `experimental.chat.messages.transform` onto `part.state.error` (keyed by `callID`) delivered the reminder once at Request 4's turn tail while keeping Requests 1–3 byte-for-byte immutable (`earlier_messages_immutable: true`).

### Probe 2 — Call refusal & side-effect prevention (parent + subagent)

- **Command pattern**: `opencode run --dir <temp-proj> -m mocklocal/mock-model --format json "Execute Probe 2 refusal sequence"`
- **Exit / Timing**: `exit_code: 0`, `signal: null`, `elapsed_ms: 3231`, `parent_requests_captured: 4`, `subagent_requests_captured: 3`, `distinct_plugin_sessions_intercepted: 2`
- **Observed behavior**:
  - Parent Turn 1 (`p2_parent_blocked`, `bash` attempting `echo PWNED > parent-blocked.txt`): `tool.execute.before` threw `Error("MODULATOR_PROBE2_REFUSED: blocked parent side effect")`. `parent-blocked.txt` was never created; parent Request 2 received the exact refusal text in the `tool` message.
  - Parent Turn 2 (`p2_parent_allowed`, `write` to `parent-allowed.txt`): succeeded (`parent-allowed.txt` created).
  - Parent Turn 3 (`p2_parent_task`, `task` subagent): spawned a child session (`distinct_plugin_sessions_intercepted: 2`). Child Turn 1 (`p2_sub_blocked`, `bash` attempting `echo SUB_PWNED > subagent-blocked.txt`) was intercepted by the same `tool.execute.before` hook and threw `Error("MODULATOR_PROBE2_REFUSED: blocked subagent side effect")`. `subagent-blocked.txt` was never created; child Request 2 received the exact refusal text; child Turn 2 (`p2_sub_allowed`, `write` to `subagent-allowed.txt`) succeeded.

### Probe 3 — Lifecycle observation & silent non-interference

Four headless runs were executed with the same local mock server:

| Case | Exit Code | Signal | External Deadline | Stdout Event Types | Plugin Event Types | Classified Outcome | Plugin Terminal Event |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `normal-silent` | `0` | `null` | `false` | `step_start`, `tool_use`, `step_finish`, `step_start`, `text`, `step_finish` | `session.created`, `session.status:busy` (×5), `session.status:idle`, `session.idle` | `accepted` | `true` |
| `normal-pure` (`--pure`) | `0` | `null` | `false` | `step_start`, `tool_use`, `step_finish`, `step_start`, `text`, `step_finish` | *(none)* | `accepted` | `false` |
| `abort-sigint` (`SIGINT` mid-stream) | `null` | `SIGINT` | `false` | `step_start` | `session.created`, `session.status:busy` (×2) | `cancelled` (supervisor) | **`false`** |
| `timeout-sigterm` (`SIGTERM` mid-stream) | `null` | `SIGTERM` | `true` | `step_start` | `session.created`, `session.status:busy` (×2) | `timeout` (supervisor) | **`false`** |

- **Silent non-interference**: Normalized HTTP request payloads for `normal-silent` and `normal-pure` matched byte-for-byte (`silent_non_interference_byte_identical: true`).
- **Why `cancel_observation` stays `false`**: Both `abort-sigint` and `timeout-sigterm` produced the **exact same** in-plugin event log (`session.created`, `session.status:busy`, `session.status:busy`) with zero `session.error`, zero `MessageAbortedError`, and zero `session.idle` before process termination. A standalone OpenCode plugin cannot distinguish user abort from an external timeout or crash; only an external supervising process that owns the deadline and observes OS exit signals can separate the three states.

## Honest Caveats (Headless vs TUI & Experimental Hooks)

1. **Headless `opencode run` only — TUI not verified**: All three probes ran against headless `opencode run --format json`. Interactive TUI behavior (`opencode [project]`) — including TUI Esc/Ctrl+C cancellation via the local HTTP server's abort endpoint and TUI rendering of `experimental.chat.messages.transform` mutations — remains unverified.
2. **Reliance on `experimental.*` plugin hooks**: Probe 1's `tell` verification depends on both `experimental.chat.system.transform` (stable start prefix) and `experimental.chat.messages.transform` (delivering recovery notes after thrown tool errors because `tool.execute.after` does not run on errors). Upstream signature or ordering changes to `experimental.*` hooks could break delivery until OpenCode ships a stable `tool.execute.error` hook.
3. **Offline plugin install requirement**: When a local plugin is configured in a fresh `XDG_CONFIG_HOME`, `opencode 1.18.31` attempts a background npm install of `@opencode-ai/plugin` unless `NPM_CONFIG_OFFLINE=true` is set or dependencies are pre-installed.

## Go / No-Go & Repository Layout Decision

- **Full-parity OpenCode adapter**: **No-Go.** OpenCode `1.18.31` still lacks a synchronous finish veto (`refuse_finish: false`) and isolated review hold/worktree guarantees (`isolated_review: false`); `change_input` and `change_output` remain unverified (`false`).
- **Narrow OpenCode adapter (`tell` + `refuse_call`)**: **Defer.** Probes 1 and 2 passed in headless `opencode run` (confirming `tell` and `refuse_call` are technically feasible in headless mode), but Probe 3 demonstrated that standalone plugins cannot satisfy `cancel_observation` on `SIGINT`/`SIGTERM`, and TUI verification is still missing. Do not ship an OpenCode adapter package until both TUI probes and a supervised lifecycle wrapper (or upstream abort/error hooks) are verified.
- **npm workspace split**: **No — keep the flat repository layout.** Per Step 6 of the framework plan, introduce npm workspaces only when a second adapter meets its release criteria and ships its own dependencies. Keeping the flat layout preserves root `pi install` simplicity with zero premature packaging churn.

## How to Reproduce (`$0.00`)

Requires Node.js `>=22.19` and a local `opencode` binary (`$OPENCODE_BIN` or `~/.local/bin/opencode`):

```sh
# Run live Probes 1–3 against local opencode using the in-process 127.0.0.1 mock server
node scripts/opencode-probes.mjs

# Emit machine-readable JSON or Markdown summary
node scripts/opencode-probes.mjs --json
node scripts/opencode-probes.mjs --markdown

# Run fast offline unit tests for the probe harness (skips live opencode by default)
npm test

# Opt in to running the live opencode probe test inside node --test
OPENCODE_LIVE_PROBES=1 node --test test/opencode-probes.test.mjs
```
