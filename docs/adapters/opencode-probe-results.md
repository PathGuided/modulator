# OpenCode 1.18.31 runtime probe results

> **Current adapter guide:** Based on these 2026-12-23 probe results, the 2-capability headless OpenCode plugin (`tell` + `refuse_call`) shipped in [`src/adapters/opencode/plugin.mjs`](../../src/adapters/opencode/plugin.mjs) with the flat package layout preserved—see **[`opencode-adapter.md`](./opencode-adapter.md)** for setup. The interactive TUI and the other five capabilities remain `false`.

On 2026-12-23, the [probe harness](../../scripts/opencode-probes.mjs) ran the installed OpenCode `1.18.31` CLI against a local `127.0.0.1` mock model, verifying two capabilities (`tell` and `refuse_call`) in headless `opencode run`.

| Probe | Headless result | What the plugin established |
| --- | --- | --- |
| 1. Message delivery | Pass | `tell` works with experimental hooks, including after a failed edit. |
| 2. Call refusal | Pass | `refuse_call` blocked side effects in both the parent and the `task` child. |
| 3. Lifecycle observation | Supervisor passed, plugin failed | The plugin logs for abort and deadline were identical. Keep `cancel_observation` disabled. |

Each run used a fresh Git project, home, cache and configuration directory. The harness enabled only `mocklocal/mock-model` and served OpenAI-compatible responses from an in-process HTTP server on `127.0.0.1`. The runs used no paid model calls. The harness sets npm offline mode for the local plugin and disables model catalog updates. It uses the caller's executable search path and needs a trusted local OpenCode binary.

## Probe 1. Message delivery and prefix stability

The CLI exited with code 0 after 2,592 ms. All four model requests carried the same system messages, including `MODULATOR_PROBE1_START_PREFIX` from `experimental.chat.system.transform`. Each request retained every earlier message unchanged.

| Request | Trigger | What reached the model at the end of the tool result |
| --- | --- | --- |
| 2 | `p1_call_read` | The sample file and `[PROBE1_CALL_TRIGGERED]`. The before hook queued the message and the after hook appended it. |
| 3 | `p1_call_bash` | The command printed `probe1-ok` and the after hook appended `[PROBE1_RESULT_SUCCESS]`. |
| 4 | `p1_call_edit_fail` | The edit reported an unmatched `oldString` followed by `[PROBE1_FAILED_EDIT]`. |

Each reminder appeared once in its target request, never before the trigger, and exactly once in each subsequent history. The failed edit skipped `tool.execute.after`. The plugin used `experimental.chat.messages.transform` to append the reminder to `part.state.error` for that call ID. Changes to either experimental hook could affect delivery.

## Probe 2. Call refusal and side effects

The CLI exited with code 0 after 3,039 ms. The parent made four requests and the child made three. The plugin recorded distinct session IDs for the blocked calls. The parent invoked `p2_parent_task` and each permitted write ran in the session that received the corresponding refusal.

| Session | Refused call | Reason in the second request | Permitted write |
| --- | --- | --- | --- |
| Parent | `p2_parent_blocked` | `MODULATOR_PROBE2_REFUSED: blocked parent side effect` | `parent-allowed.txt` contained `parent permitted` and a newline. |
| Child | `p2_sub_blocked` | `MODULATOR_PROBE2_REFUSED: blocked subagent side effect` | `subagent-allowed.txt` contained `subagent permitted` and a newline. |

The plugin threw in `tool.execute.before` on each blocked shell command. Neither `parent-blocked.txt` nor `subagent-blocked.txt` existed when the harness inspected the project.

## Probe 3. Lifecycle observation

The supervisor ran four separate processes. For the two interruption cases, the mock kept a response stream open. The supervisor sent the requested signal 250 ms after the stream began. The separate safety watchdog did not fire.

| Case | Process exit | CLI events | Plugin events | Supervisor outcome |
| --- | --- | --- | --- | --- |
| Silent observer | 0 | Two steps, a read and a final text response with `reason=stop` | Created, busy ×5, idle status, `session.idle` | `accepted` |
| `--pure` | 0 | Same as silent observer | None | `accepted` |
| Abort | `SIGINT` | `step_start` | Created, busy ×2 | `cancelled` |
| External deadline | `SIGTERM` | `step_start` | Created, busy ×2 | `timeout` |

Both normal runs returned the contents of `note.txt` in the second model request. The serialized main request bodies matched byte for byte after normalizing temporary directory names and the system date line. This comparison covers the model requests with tools, excluding title generation.

The observer recorded `session.created`, `session.status`, `session.idle` and `session.error` events when present. Neither interrupted process logged an idle state or a session error before exit. Only the supervisor knew which case had reached its deadline. Two generic terminal events would also be insufficient. The harness requires distinct abort and timeout reasons before crediting the plugin.

## Verified scope and limits

The interactive TUI remains untested, including cancellation through its abort endpoint, so [`opencode-adapter.md`](./opencode-adapter.md) scopes support strictly to headless `opencode run` with `tell` and `refuse_call`. Full 7/7 parity would require a synchronous upstream finish veto, verified input/output transforms, isolated review, and distinct abort/timeout hooks. Keep the flat package layout unless a future adapter requires external runtime dependencies of its own.

## Reproduce the probes

From the repository root, use Node.js 22.19 or newer, Git and a local OpenCode binary. The harness defaults to `$HOME/.local/bin/opencode`. Set `OPENCODE_BIN` or pass `--opencode <path>` to select another binary.

```sh
# Run offline harness tests
node --test test/opencode-probes.test.mjs

# Run the local CLI against the mock model. Omit --json for text or use --markdown for a table.
node scripts/opencode-probes.mjs --json

# Include the live CLI in the focused test run
OPENCODE_LIVE_PROBES=1 node --test test/opencode-probes.test.mjs
```

The CLI exits with status 1 if message delivery, refusal or supervised lifecycle verification fails. The expected standalone plugin limitation appears separately in the report. Invalid options return status 2. The per-process watchdog defaults to 15 seconds and accepts `--timeout-ms` values from 1000 through 2147483647.
