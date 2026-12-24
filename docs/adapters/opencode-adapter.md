# OpenCode Adapter and Plugin

The OpenCode adapter in [`src/adapters/opencode/`](../../src/adapters/opencode/index.mjs) runs the Modulator engine inside OpenCode using only Node.js built-in modules and zero external npm dependencies. It supports `tell` and `refuse_call` and fails closed on every rule that requires an unverified capability.

## Declared capabilities and scope

Capability flags come from headless runtime verification on OpenCode `1.18.31` ([probe results](./opencode-probe-results.md)) and an inspection of `@opencode-ai/plugin@1.19.6`, whose `Hooks` interface still omits a synchronous finish veto and a `tool.execute.error` hook. `buildOpenCodeAdapterCapabilities()` rejects any attempt to set an unverified flag to `true`.

| Flag | Value | Behavior in `src/adapters/opencode/` |
| --- | --- | --- |
| `tell` | `true` | Injects a frozen start prefix via `experimental.chat.system.transform` (ignoring auxiliary calls without `sessionID`). Appends mid-session reminders at the turn tail via `tool.execute.after` on returned tool results and via `experimental.chat.messages.transform` on thrown tool errors (`part.state.error`), re-applying stored error suffixes idempotently so earlier messages stay byte-for-byte immutable across turns. |
| `refuse_call` | `true` | Evaluates `tool_call` rules in `tool.execute.before` and throws `Error(reason)` before tool execution across both parent and `task` child sessions. |
| `change_input` | `false` | Fail-closed at activation and in `applyDecision`. Built-in tool approval parity for rewritten arguments is unverified. |
| `change_output` | `false` | Fail-closed at activation and in `applyDecision`. Model visibility, error preservation, and external artifact offloading are unverified. |
| `refuse_finish` | `false` | Fail-closed at activation and in `applyDecision`. OpenCode exposes no synchronous stop veto hook; `session.idle` cannot hold settlement open. |
| `isolated_review` | `false` | Fail-closed at activation and in `applyDecision`. Automatic post-build review requires holding finish open and running against an isolated snapshot or worktree. |
| `cancel_observation` | `false` | Standalone plugins log identical events on `SIGINT` abort and external `SIGTERM` timeout. External supervision is required to classify `cancelled` vs `timeout`. |

**Headless vs TUI:** End-to-end tests exercise headless `opencode run` against a local `127.0.0.1` mock OpenAI SSE server. The interactive TUI (including TUI abort handling) remains unverified. Because `tell` relies on OpenCode's experimental transform hooks (`experimental.chat.system.transform` and `experimental.chat.messages.transform`), upstream hook changes can affect message delivery.

**Replies cut off at the output limit:** OpenCode ends the run when a reply reaches the output limit before it calls a tool. The plugin cannot ask the model to continue, as Modulator does in Pi, because no hook can hold the run open.

## Setup

Load [`src/adapters/opencode/plugin.mjs`](../../src/adapters/opencode/plugin.mjs) in `opencode.json` using a `file://` URL pointing to your checkout, or re-export `PiModulatorPlugin` (also exported as `ModulatorPlugin` from `@pathguided/modulator/adapters/opencode`) from `.opencode/plugins/` inside the target project:

```json
{
  "plugin": ["file:///path/to/modulator/src/adapters/opencode/plugin.mjs"]
}
```

### Environment variables

Shared `MODULATOR_*` variables work across harnesses; `OPENCODE_MODULATOR_*` overrides them for OpenCode when set:

| Variable (`OPENCODE_` override / shared) | Values | Default | Effect |
| --- | --- | --- | --- |
| `OPENCODE_MODULATOR_ROLE` / `MODULATOR_ROLE` | `chat`, `build`, `review` | `chat` | Controls role-gated rules. `chat` applies low-cost safety and recovery rules; `build` and `review` enable build- or review-scoped rules. |
| `OPENCODE_MODULATOR_MODE` / `MODULATOR_MODE` | `active`, `silent`, `off` | `.modulator/config.json` `mode`, else `active` | `active` delivers actions; `silent` evaluates and records (`delivery.status = "proposed"`, `injected_bytes = 0`) with zero prompt or tool mutation; `off` returns empty no-op hooks. |
| `OPENCODE_MODULATOR_STACK` / `MODULATOR_STACK` | Comma-separated stack names, or `none` | [detected](../cli-and-configuration.md#automatic-stack-packs) | Loads bundled stack packs from `packs/stack/<name>` (for example, `typescript-node` or `elixir`), merged with `.modulator/config.json` `stacks`. |
| `OPENCODE_MODULATOR_DISABLE_RULES` / `MODULATOR_DISABLE_RULES` | Comma-separated rule IDs | `""` | Explicitly disables rule IDs after pack layering, merged with `.modulator/config.json` `disabled_rules`. |
| `OPENCODE_MODULATOR_STATE_DIR` / `MODULATOR_STATE_DIR` | Absolute directory outside repo checkout | `$XDG_STATE_HOME/modulator` or `"$HOME/.local/state/modulator"` *(reuses existing `pi-modulator`)* | Location for the SHA-256 repository trust store (`trust-store.json`) and local JSONL records (`records/`). Fails closed if placed inside the repository checkout. |

Invalid values for role or mode fail closed on plugin load.

## Compatible subset configuration

Activation [fails closed](./README.md#how-activation-fails-closed) if any enabled rule requires an unsupported flag. A refusal, transform, or review rule never silently downgrades to advice.

The bundled universal pack ([packs/universal/pack.json](../../packs/universal/pack.json)) includes rules that require `change_output`, `refuse_finish`, or `isolated_review`, so loading it without explicit exclusions fails with an `UNSUPPORTED_CAPABILITY` error listing the required `OPENCODE_MODULATOR_DISABLE_RULES` value. Because OpenCode `1.18.31` catches and swallows exceptions thrown during plugin initialization, `PiModulatorPlugin` writes the activation failure to `stderr` and registers fail-closed barrier hooks (`chat.message`, `chat.params`, `chat.headers`, `command.execute.before`, `experimental.chat.system.transform`, `experimental.chat.messages.transform`, and `tool.execute.before`) so `opencode run` exits nonzero with zero model requests instead of continuing unmodulated. Programmatic callers of `createOpenCodePluginRuntime()` receive the thrown error directly.

A stack pack that loads automatically does not stop activation: the plugin leaves out its unsupported finish check and loads the other rule. `modulator explain --adapter opencode` lists the check as disabled. If you name the stack yourself, activation still fails until you disable that check.

Use `computeOpenCodeCompatibleDisables(packs)` to inspect any combination of universal, stack, and team packs:

```sh
node --input-type=module -e "
import { createDefaultRegistry } from './src/detectors/index.mjs';
import { loadBundledPacks } from './src/packs/index.mjs';
import { computeOpenCodeCompatibleDisables } from './src/adapters/opencode/index.mjs';

const bundled = loadBundledPacks({ stacks: ['typescript-node'], registry: createDefaultRegistry() });
console.log(JSON.stringify(computeOpenCodeCompatibleDisables(bundled.packs), null, 2));
"
```

### Bundled pack compatibility

| Pack | Rules requiring disablement or replacement | Missing capability | Compatible rules that remain active |
| --- | --- | --- | --- |
| `pathguided-universal` | `offload-large-output`, `shell-output-compact` | `change_output` | `environment-facts`, `review-brief`, `block-root-traversal`, `edit-mismatch`, `missing-path`, `recover-truncated-write`, `use-edit-tools`, `batch-calls`, `trace-callers`, `review-live-probe` |
| `pathguided-universal` | `green-checkpoint`, `diff-hygiene`, `inspect-diff` (only if a team pack [turns it on](../../packs/universal/README.md#turn-on-inspect-diff)), `triage-findings`, `trace-test-flaw`, `escalate-advisory` | `refuse_finish` | (same as above) |
| `pathguided-universal` | `fresh-self-review` | `isolated_review` | (same as above) |
| `pathguided-universal` | None: the plugin turns off `limit-root-search-time`, `limit-test-time` and `limit-command-time` itself, because OpenCode already limits `bash` commands to 120 seconds by default | `change_input` | (same as above) |
| `pathguided-stack-typescript-node` | `ts-typecheck-before-finish` | `refuse_finish` | `ts-node-esm-import-extension` |
| `pathguided-stack-elixir` | `elixir-compile-and-test-before-finish` | `refuse_finish` | `elixir-mix-exunit-guidance` |

To run the compatible universal subset in `build` mode via environment variables:

```sh
export MODULATOR_ROLE=build
export MODULATOR_MODE=active
export OPENCODE_MODULATOR_DISABLE_RULES=diff-hygiene,escalate-advisory,fresh-self-review,green-checkpoint,offload-large-output,shell-output-compact,trace-test-flaw,triage-findings
```

Alternatively, place the same list in `.modulator/config.json` under `disabled_rules`. Disabling a rule deliberately removes its enforcement; to retain a reminder without finish refusal (for example, after TypeScript edits), replace the rule in an approved `.modulator/pack.json` with a `tool_result` rule that uses only `do.tell`.

## Repository `.modulator/` trust and local records

Repository packs in `.modulator/pack.json` and `.modulator/rules.json` are checked against the out-of-repo SHA-256 trust store (`trust-store.json` in `OPENCODE_MODULATOR_STATE_DIR`) in non-interactive mode. Use `modulator trust` with `--trust-store <state_dir>/trust-store.json`, replacing `<state_dir>` with the OpenCode state directory. This selects the OpenCode store even when the shell sets a different trust store for Pi.

- Unapproved, revoked, or modified repository packs are skipped fail-closed and recorded in local JSONL storage with `decision.suppression_reason = "unapproved_pack"`.
- Packs cannot expand tool permissions, authorize spending, or override reserved adapter safety/ceiling rule IDs.
- Intervention records stay local in `OPENCODE_MODULATOR_STATE_DIR/records/` by default; messages, file excerpts, and refusal reasons delivered in `active` mode reach the configured model provider.
- If a record cannot be saved, the plugin writes one warning to `stderr` and the rules keep running without saving more records. Activation still fails closed if the records folder is inside the checkout or if the plugin cannot check where the folder leads.

When launched in a Git subdirectory, the plugin discovers packs and checks the state directory against the checkout root. Relative tool paths still use the session working directory. Historical errors are eligible for new observations only when the controller tracked the original call.

Programmatic callers can supply `onEvent` to inspect events as they arrive. For local debugging, `captureEvents: true` keeps a copy for `controller.getEmittedEvents()` until disposal. These copies can include private tool input and output. Capture is off by default.

## Verification

Run the offline unit and mock-hook suite (zero external calls, included in `npm test`):

```sh
node --test test/opencode-adapter.test.mjs
```

Run the opt-in live `$0` local-mock suite against the installed OpenCode binary (defaults to `"$HOME/.local/bin/opencode"`, override with `OPENCODE_BIN`):

```sh
OPENCODE_LIVE_ADAPTER=1 node --test test/opencode-adapter.test.mjs
```

The live suite loads `src/adapters/opencode/plugin.mjs` directly inside headless `opencode run` against a `127.0.0.1` mock OpenAI SSE server, verifying fail-closed rejection (nonzero exit, `stderr` diagnostic, and zero model requests when unsupported rules remain enabled), start-prefix stability, turn-tail `tell` delivery on both returned and thrown tool results, `refuse_call` side-effect prevention across parent and `task` child sessions, local JSONL persistence, and byte-identical silent-mode requests compared to `opencode run --pure`.
