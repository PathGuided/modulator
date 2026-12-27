# DeepSeek Harness (`dsh`) 0.4.0-rc.1 runtime probe results

> **Current adapter guide:** Based on these 2026-12-23 probe results, the 4-capability headless Cordis plugin shipped in [`src/adapters/dsh/plugin.mjs`](../../src/adapters/dsh/plugin.mjs) with the flat package layout preserved—see **[`dsh-adapter.md`](./dsh-adapter.md)** for setup. Interactive TUI, Web, SDK, and PTC modes remain unverified.

On 2026-12-23, the [probe harness](../../scripts/dsh-probes.mjs) ran `@deepseek-ai/dsh@0.3.0-rc.4` (`dsh --profile headless --patch <overlay> --approval-policy never --json`) against a local `127.0.0.1` mock OpenAI-compatible SSE server with zero paid API calls. The probes verified four capabilities (`tell`, `change_output`, `refuse_call`, `refuse_finish`) plus byte-identical silent non-interference in headless native mode, while confirming that standalone plugin `cancel_observation` fails. On 2026-12-27, the same probes gave the same results on `@deepseek-ai/dsh@0.4.0-rc.1`.

**Probe outcome:** **No-Go** for 7/7 full parity; **Go** for the narrow 4-capability headless plugin against compatible packs while keeping the flat repository layout (no npm workspace split).

| Probe | Headless result | Verified capability | Observed result |
| --- | --- | --- | --- |
| 1. Message delivery (`tell`) | **Pass** | `tell: true` (headless native) | Stable system prefix via `ctx.systemPrompt.section()`; immutable earlier history; single turn-tail `additionalContexts` on allowed call, success, and failed edit (`isError: true`); denied call never received allowed-call reminder. |
| 2. Output rewrite (`change_output`) | **Pass** | `change_output: true` (headless native) | `tools/post-execute` rewrote 59,800B `bash` stdout (above `dsh-spill-policy`'s 12,500-token threshold) to a 151B external-scratch pointer outside the checkout, preserved `isError: true` + `FS_EDIT_NOT_FOUND` on failed `edit`, and left an in-checkout `spill-local` trap untouched. |
| 3. Call refusal (`refuse_call`) | **Pass** | `refuse_call: true` (headless parent + `subagent`) | `tools/pre-execute` (`{ kind: 'deny' }`) and monotonic `ctx.tools.guard()` blocked all three side-effecting calls before execution across parent and spawned `subagent` sessions (2 distinct session IDs), delivered refusal reasons to the model, and let both permitted writes succeed. |
| 4. Finish refusal, silent & lifecycle | **Finish: Pass / Supervised: Pass / Standalone plugin `cancel_observation`: Fail** | `refuse_finish: true` (headless); `cancel_observation: false` | Awaited serial `agent/turn-stopping` + `agent.steer()` held finish open synchronously and settled on retry; `max-tokens` (`finish_reason: "length"`) persisted across steered continuation (`exit 1`); silent mode was byte-identical; `SIGINT` (`exit 130`) and `SIGTERM` (`exit 0`) produced identical plugin `turn/end` (`aborted/disposed`) events. |

Each probe ran in a fresh disposable temporary directory outside the repository with an isolated `HOME`, `TMPDIR`, `DSH_HOME`, and Git checkout, routing only `mocklocal/mock-model` via `llm-pi-ai` (`api: openai-completions`) to an in-process `127.0.0.1` HTTP server and disabling `session-title-llm`, `llm-deepseek`, and `llm-deepseek-account`. No real API keys or network model endpoints were used (`api_cost_usd: 0`).

## Probe 1 — `tell`, prefix stability, and error-path `tools/post-execute`

- **Exit / timing:** `code=0`, 5 main model requests captured, ~1.4 s.
- **Prefix & immutability:** `MODULATOR_DSH_PROBE1_START_PREFIX` registered via `ctx.systemPrompt.section()` appeared in every turn's system message, system messages stayed byte-for-byte identical across all 5 requests, and earlier messages were never mutated.
- **Denied-call isolation:** Call #2 (`p1_call_denied`) was denied in `tools/pre-execute`. `tools/execute` never ran for its `exec.token`, so correlating allowed calls at `tools/execute` prevented `[PROBE1_DENIED_CALL_LEAK]` from being attached in `tools/post-execute`.
- **Error-path delivery:** Unlike OpenCode's `tool.execute.after`, `dsh` **does** invoke `tools/post-execute` on failed tool executions (`p1_call_edit_fail` arrived with `result.isError === true`).

| Request | Trigger | `tools/post-execute` delivery at turn tail |
| --- | --- | --- |
| 2 | `p1_call_read` (allowed) | `sample.txt` result followed by trailing user message `[PROBE1_CALL_TRIGGERED]` (`count=1`, absent before trigger). |
| 3 | `p1_call_denied` (denied) | Refusal error returned; `[PROBE1_DENIED_CALL_LEAK]` absent across all turns. |
| 4 | `p1_call_bash` (success) | `probe1-ok` followed by trailing user message `[PROBE1_RESULT_SUCCESS]` (`count=1`). |
| 5 | `p1_call_edit_fail` (`isError: true`) | `old_string` mismatch error followed by trailing user message `[PROBE1_FAILED_EDIT]` (`count=1`). |

**Format v4 caveat:** Session format v4 rejects `{ source: { kind: 'plugin' } }` on `createUserMessage()` with `format v4 message requires a producer-owned source kind`. Plugins must stamp a producer-owned `source.kind` (e.g., `modulator-probe`).

## Probe 2 — `change_output` outside checkout and error preservation

- **Exit / timing:** `code=0`, 3 main model requests captured, ~1.0 s.
- **Large output offload:** `p2_big_ok` emitted 59,800 bytes of `bash` stdout (exceeding `dsh-spill-policy`'s default `maxInlineTokens: 12500`). `tools/post-execute` wrote the exact 59,800 bytes to an external scratch directory outside the repository checkout (`isPathOutsideCheckout === true`) and returned `{ kind: 'accept', content: [{ type: 'text', text: '[MODULATOR_OFFLOADED] ...' }] }` (151 bytes on the wire).
- **No double-rewrite / checkout isolation:** Even with `spill-local.root` pointed at `<checkout>/.dsh-spill-trap`, `dsh-spill-policy` (which registers with `{ prepend: true }` and awaits `next()`) saw the 151-byte pointer, did not double-rewrite, and never created `.dsh-spill-trap`.
- **Error status preservation:** `p2_err_edit` failed with `isError: true` and `error.info.code === 'FS_EDIT_NOT_FOUND'`. After `tools/post-execute` replaced `content` with `[MODULATOR_OFFLOADED_ERROR] ...` pointing to the external error file, `tools/result` still observed `isError: true` and `error.info.code === 'FS_EDIT_NOT_FOUND'`.

**Observed caveats:**
- `dsh-tool-bash` enforces its own **64 KiB (65,536 byte) stdout capture buffer** before `tools/post-execute` runs (outputs above 64 KiB arrive pre-truncated by `dsh-tool-bash` with its own spill notice).
- `dsh-tool-bash` treats non-zero shell exit codes as structured non-error output (`isError: false`); tool exceptions such as `edit` mismatch surface `isError: true`.
- Programmatic tool calling (`tool-registry-ptc`) is disabled in the default `headless` profile and remains unverified; text-only replacement in `tools/post-execute` does not alter typed PTC `value` projections.

## Probe 3 — `refuse_call` via `tools/pre-execute` and `ctx.tools.guard()`

- **Exit / timing:** `code=0`, 6 parent requests and 3 child `subagent` requests captured, ~1.1 s.
- **Side-effect prevention:** None of `pre-blocked.txt`, `guard-blocked.txt`, or `subagent-blocked.txt` were created. Both `parent-allowed.txt` (`parent permitted\n`) and `subagent-allowed.txt` (`subagent permitted\n`) were created with exact expected contents.
- **Session attribution:** Plugin hooks recorded 2 distinct session IDs (parent and spawned `subagent`), confirming global `ctx.tools.guard()` enforcement propagates to in-process spawned subagents.

| Session | Mechanism | Blocked call | Refusal text observed in model request |
| --- | --- | --- | --- |
| Parent | `tools/pre-execute` (`{ kind: 'deny' }`) | `p3_pre_blocked` | `MODULATOR_DSH_PROBE3_PRE_REFUSED: blocked via tools/pre-execute` |
| Parent | `ctx.tools.guard()` | `p3_guard_blocked` | `MODULATOR_DSH_PROBE3_GUARD_REFUSED: blocked parent via ctx.tools.guard` |
| Child (`subagent`) | `ctx.tools.guard()` | `p3_sub_blocked` | `MODULATOR_DSH_PROBE3_SUB_REFUSED: blocked subagent via ctx.tools.guard` |

## Probe 4 — `refuse_finish`, `max-tokens`, silent non-interference, and abort/timeout

### Synchronous finish refusal & `max-tokens` guard

- **`refuse_finish` (`code=0`, ~0.9 s):** On turn 1, the mock emitted a premature stop response. Awaited serial `agent/turn-stopping` called `agent.steer(createUserMessage(...))` with `[MODULATOR_DSH_FINISH_REFUSED]`. `dsh` held the turn open, sent the refusal reason as the trailing user message of request #2 while preserving prefix stability, and settled (`final.reason.kind === 'completed'`) after the second `agent/turn-stopping` invocation allowed settlement.
- **`max-tokens` persistence (`code=1`, ~0.9 s):** When step 1 ended with `finish_reason: 'length'` and `agent/turn-stopping` steered a continuation whose step 2 ended with `finish_reason: 'stop'`, `dsh` still closed the turn with `final.reason.kind === 'max-tokens'` and exit code `1`. A steered continuation cannot convert a truncated turn into an accepted finish.

### Silent non-interference and `SIGINT` / `SIGTERM` observation

Four headless runs executed `read` on `note.txt` (or held an open SSE stream for mid-stream signal injection at 250 ms):

| Case | Process exit | `--json` stdout events | Plugin `session/event` `turn/end` | Supervisor outcome |
| --- | --- | --- | --- | --- |
| Silent observer | `code=0`, `signal=null` | `session`, `turn_start`, `step_start`, `tool_call`, `tool_result`, `step_end`, `step_start`, `text`, `step_end`, `turn_end`, `final` (`completed`) | `{"kind":"completed"}` | `accepted` |
| No probe plugin (pure) | `code=0`, `signal=null` | Same as silent observer | None | `accepted` |
| Mid-stream `SIGINT` | `code=130`, `signal=null` | `session`, `turn_start`, `step_start`, `error` (`flush on a closed handle`) | `{"kind":"aborted","reason":{"kind":"disposed"}}` | `cancelled` |
| Mid-stream `SIGTERM` | **`code=0`**, `signal=null` | `session`, `turn_start`, `step_start`, `error` (`flush on a closed handle`) | `{"kind":"aborted","reason":{"kind":"disposed"}}` | `timeout` |

- **Silent non-interference:** The harness compared every captured request in order, including auxiliary calls. The HTTP methods, request targets and raw UTF-8 bodies matched **byte for byte** after replacing the disposable directory path in each body. Headers were outside the comparison.
- **Standalone plugin `cancel_observation` FAILS (expected):**
  1. Both `SIGINT` (user abort) and `SIGTERM` (external deadline) delivered the **exact same** plugin `turn/end` payload (`{"kind":"aborted","reason":{"kind":"disposed"}}`) and emitted `flush on a closed handle` to stdout/stderr.
  2. `dsh`'s launcher catches `SIGTERM` and exits with **`code=0`** (omitting `final`), so even an external wrapper must track its own deadline state and require a `final` event with `reason.kind === 'completed'` rather than trusting exit code `0`.
  3. Under fail-closed capability rules, `cancel_observation` remains **`false`** for a standalone plugin.

## Limits and decision

- **Verified surface:** Headless `dsh --profile headless` with native tools only (`@deepseek-ai/dsh@0.4.0-rc.1`). Interactive TUI, Web, SDK, and programmatic tool calling (`tool-registry-ptc`) remain **unverified**.
- **Engine warning:** `@deepseek-ai/dsh@0.4.0-rc.1` declares `engines.node: "^24.22.3 || >=26.13.1"` and is a release candidate in developer preview; npm emits `EBADENGINE` on older Node 24 builds (e.g., Node 24.9.0), though the headless probes passed.
- **Unverified / unsupported flags:** `change_input` (excluded upstream), `isolated_review` (requires a separate snapshot/isolation/accounting probe), and `cancel_observation` (standalone plugin cannot distinguish `SIGINT` from `SIGTERM`) remain `false`.
- Eight of the ten fixture definitions pass individual capability checks. Disabling `widen-narrow-read` and `fresh-self-review` leaves six active rules after overrides and existing disablements. The [fixture comparison](./dsh-spike.md#reproduce-the-comparison) reproduces both counts.
- The bundled universal pack has 23 rules. `fresh-self-review`, `limit-root-search-time`, `limit-test-time` and `limit-command-time` require an unsupported capability; the plugin turns off the three time-limit rules itself.
- **Shipped headless scope:** The headless plugin ([`dsh-adapter.md`](./dsh-adapter.md)) ships in the flat root repository without external dependencies while `dsh` remains in preview and non-headless surfaces remain unverified.

## Reproduce the probes

Run the commands from the repository root. The offline checks require Git and Node.js 22.19 or later. For the live probes, use a Node.js version in the pinned harness’s declared range (`^24.22.3 || >=26.13.1`).

The default live run uses npm with a disposable home and dependency install scripts disabled. With `--dsh-dir`, the runner checks that the existing executable reports `0.4.0-rc.1` before starting the probes.

```sh
# Offline deterministic unit tests (fast, no network, no dsh install)
node --test test/dsh-probes.test.mjs

# Live $0-API-cost Probes 1–4 installing @deepseek-ai/dsh@0.4.0-rc.1 into a disposable temp dir
node scripts/dsh-probes.mjs
node scripts/dsh-probes.mjs --json
node scripts/dsh-probes.mjs --markdown

# Reuse an existing disposable temp install (skips npm install)
node scripts/dsh-probes.mjs --dsh-dir "$DSH_PROBE_DIR" --json

# Include live Probes 1–4 in the Node test runner
DSH_LIVE_PROBES=1 node --test test/dsh-probes.test.mjs
```

The CLI exits `0` when Probes 1–3, Probe 4 `refuse_finish`, and Probe 4 supervised lifecycle/silent non-interference pass (the expected standalone plugin `cancel_observation` failure is reported explicitly and keeps `cancel_observation: false`). It exits `1` if any required probe fails and `2` on invalid CLI options.
