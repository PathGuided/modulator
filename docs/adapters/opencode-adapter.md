# Modulator for OpenCode

Modulator is for implementing a spec. You write down what should change, start the build with one command, and Modulator checks the work while OpenCode does it. On OpenCode 2.x, for example, it holds a finish while the typecheck has not passed since the last edit. OpenCode 1.x has no way to hold a finish, so there Modulator gives reminders and refuses calls only.

**Contents**
- [Install](#install)
- [Work from a spec](#work-from-a-spec)
- [What you see](#what-you-see)
- [Cost](#cost)
- [Build without a spec](#build-without-a-spec)
- [Update](#update)
- [Turn off or remove](#turn-off-or-remove)
- [How the adapter works](#how-the-adapter-works)
- [Declared capabilities and scope](#declared-capabilities-and-scope)
- [After a compaction](#after-a-compaction)
- [Load the plugin from a checkout](#load-the-plugin-from-a-checkout)
- [Compatible subset configuration](#compatible-subset-configuration)
- [OpenCode 2.x](#opencode-2x)
- [Repository `.modulator/` trust and local records](#repository-modulator-trust-and-local-records)
- [Verification](#verification)

## Install

You need Node.js 22.19 or later. For OpenCode 1.x:

```sh
opencode plugin git+https://github.com/PathGuided/modulator.git --global
```

For OpenCode 2.x, `2.6.7` or later:

```sh
opencode plugin add git+https://github.com/PathGuided/modulator.git
```

The first start can take a minute, because OpenCode installs its own packages. The plugin adds the commands below, so there is nothing else to install. If you have your own command with one of these names, OpenCode uses yours.

Until you start a build, a session has only the safety and recovery rules.

The install and the commands were tried on Linux, not on Windows. [What Modulator reads, stores, blocks and sends](../../SECURITY.md#what-modulator-can-do-on-your-machine) is the same in every agent.

## Work from a spec

**1. Write the spec.** Name the goal. The agent reads your code and writes `spec.md`, and is told to change no other file.

```text
/modulator-spec Add rate-limit headers to /api/search
```

The spec goes to `.modulator/specs/<name>/spec.md`, or to the `.md` path that you name in the request.

**2. Read the spec and correct it.** The build follows this file, so a wrong requirement is cheaper to fix now than after the build. See [an example, and what to check](../spec-workflow.md).

**3. Build it.** This command turns the `build` role on for the session. Subagents of the session get the same role.

```text
/modulator-build .modulator/specs/add-rate-limit-headers/spec.md
```

On 2.x, the checks depend on your project. In a TypeScript project, for example, a typecheck has to pass after the last edit. Modulator [detects the stack](../cli-and-configuration.md#automatic-stack-packs) by itself. Edits from before the command do not open a check. On 1.x, the session can end while a typecheck or a test still fails, so run them yourself before you commit.

**4. Review it, if you want to.** The agent reviews the uncommitted changes against the spec. For changes that you already committed, add the Git range, such as `main..HEAD`.

```text
/modulator-review .modulator/specs/add-rate-limit-headers/spec.md
```

The role is not saved. After you restart OpenCode, or its server on 2.x, run the build command again. On 1.x, `opencode run --command modulator-build "spec.md"` works without the terminal UI.

## What you see

The terminal UI shows a short notification when Modulator does something. There is nothing to confirm, and the model does not get the lines. On 2.x, for example:

```text
Modulator · checks are on. A finish is held until they pass
Modulator · listed nearby files after a wrong path
Modulator · blocked a search outside the project
Modulator · reminder: typecheck has not passed since the last edit
Modulator · finish held: typecheck has not passed since the last edit
```

They do not appear in `opencode run` or in `silent` mode. OpenCode shows one notification at a time, so a new one repeats the lines that are still new. On 2.x, a small terminal UI part (`./tui` in the package) shows the lines, and OpenCode loads it with the plugin.

To hide the lines, set `MODULATOR_NOTICES=off`, or run `modulator config set notices off` to save the choice. The checks stay on. The list of rules that are off still appears.

## Cost

A held finish on 2.x makes the model continue, which your provider bills like any other turn. Modulator starts no other model in OpenCode.

## Build without a spec

The build command also takes a task in place of a spec. `modulator config set role build` turns the checks on in every session, also without a build command.

## Update

On 1.x, run the install command again. On 2.x, `opencode plugin update` does not find a new version of a plugin from GitHub. Remove it with its saved copy, and add it again:

```sh
opencode plugin remove git+https://github.com/PathGuided/modulator.git
rm -rf ~/.cache/opencode/npm/git-modulator-*
opencode plugin add git+https://github.com/PathGuided/modulator.git
```

Restart OpenCode after an update.

## Turn off or remove

`MODULATOR_MODE=off opencode` turns Modulator off for one session.

To remove the plugin on 2.x, run `opencode plugin remove` with the address that you installed. On 1.x, delete its entry from `plugin` in `~/.config/opencode/opencode.json`.

Records of earlier sessions stay in the [state folder](../cli-and-configuration.md#local-storage-and-privacy) until you delete them.

## How the adapter works

The adapter in [`src/adapters/opencode/`](../../src/adapters/opencode/index.mjs) runs the Modulator engine inside OpenCode, using only Node.js built-in modules. It supports `tell` and `refuse_call`, and on 2.x also `change_output` and `refuse_finish`. Bundled rules that require any other capability are off, and activation fails closed if a rule you asked for requires one.

| OpenCode | Verified on | Config | Adapter name in the CLI |
| --- | --- | --- | --- |
| 1.x | `1.18.31` | Plugin folder or `plugin.mjs` | `opencode` |
| 2.x | `2.6.7` | Plugin folder only | `opencode2` |

The sections below describe 1.x. [OpenCode 2.x](#opencode-2x) lists what differs there.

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

**Headless vs TUI:** End-to-end tests exercise headless `opencode run` against a local `127.0.0.1` mock OpenAI SSE server. The commands, the notifications and the refusals were also checked by hand in the terminal UI. Its abort handling remains unverified. Because `tell` relies on OpenCode's experimental transform hooks (`experimental.chat.system.transform` and `experimental.chat.messages.transform`), upstream hook changes can affect message delivery.

**Replies cut off at the output limit:** OpenCode ends the run when a reply reaches the output limit before it calls a tool. The plugin cannot ask the model to continue, as Modulator does in Pi, because no hook can hold the run open.

**Check a finished build:** the plugin has no witness check. Run it yourself after the build, on OpenCode 1.x or 2.x:

```sh
modulator witness --spec spec.md --model provider/model
```

Another model then tries to break the uncommitted changes, and you get only the failures that Modulator reproduced. It needs Pi installed, and the provider bills the requests. See [options and exit codes](../cli-and-configuration.md#standalone-witness-check-modulator-witness).

## After a compaction

When OpenCode compacts a session, a summary replaces earlier tool results, including the reminders in them. A reminder with a session limit or a cooldown can then return the next time its rule applies. A compaction that fails or is cancelled changes nothing, and each subagent session counts for itself. The start text stays in the system prompt. Refusal limits do not change.

- **1.x** keeps some recent messages. Before each model request, the plugin sees which tool results are in it, so a reminder that is still there does not repeat. The same check covers old tool outputs that OpenCode clears when you set `compaction.prune`.
- **2.x** can keep the text of recent tool results beside the summary, and the plugin does not check for it. It treats all earlier reminders as removed, so the model can see one twice. This follows the `2.6.7` source; it was not tried in a live 2.x session.

## Load the plugin from a checkout

Load [`src/adapters/opencode/plugin.mjs`](../../src/adapters/opencode/plugin.mjs) in `opencode.json` using a `file://` URL pointing to your checkout, or re-export `PiModulatorPlugin` (also exported as `ModulatorPlugin` from `@pathguided/modulator/adapters/opencode`) from `.opencode/plugins/` inside the target project:

```json
{
  "plugin": ["file:///path/to/modulator/src/adapters/opencode/plugin.mjs"]
}
```

To use one config for both OpenCode versions, name the folder instead: `"plugin": ["/path/to/modulator/src/adapters/opencode"]`.

### Environment variables

Shared `MODULATOR_*` variables work across harnesses; `OPENCODE_MODULATOR_*` overrides them for OpenCode when set:

| Variable (`OPENCODE_` override / shared) | Values | Default | Effect |
| --- | --- | --- | --- |
| `OPENCODE_MODULATOR_ROLE` / `MODULATOR_ROLE` | `chat`, `build`, `review` | `chat` | Controls role-gated rules. `chat` applies low-cost safety and recovery rules; `build` and `review` enable build- or review-scoped rules. |
| `OPENCODE_MODULATOR_MODE` / `MODULATOR_MODE` | `active`, `silent`, `off` | `.modulator/config.json` `mode`, else `active` | `active` delivers actions; `silent` evaluates and records (`delivery.status = "proposed"`, `injected_bytes = 0`) with zero prompt or tool mutation; `off` returns empty no-op hooks. |
| `OPENCODE_MODULATOR_STACK` / `MODULATOR_STACK` | Comma-separated stack names, or `none` | [detected](../cli-and-configuration.md#automatic-stack-packs) | Loads bundled stack packs from `packs/stack/<name>` (for example, `typescript-node` or `elixir`), merged with `.modulator/config.json` `stacks`. |
| `OPENCODE_MODULATOR_DISABLE_RULES` / `MODULATOR_DISABLE_RULES` | Comma-separated rule IDs | `""` | Explicitly disables rule IDs after pack layering, merged with `.modulator/config.json` `disabled_rules`. |
| `OPENCODE_MODULATOR_STATE_DIR` / `MODULATOR_STATE_DIR` | Absolute directory outside repo checkout | `$XDG_STATE_HOME/modulator` or `"$HOME/.local/state/modulator"` *(reuses existing `pi-modulator`)* | Location for the SHA-256 repository trust store (`trust-store.json`) and local JSONL records (`records/`). Fails closed if placed inside the repository checkout. |

You can also set `role`, `mode`, `stacks`, `disabledRules`, `stateDir`, `packsDir` and `includeUniversal` as plugin options. Invalid values fail closed on plugin load, and the error names the option or the variable.

## Compatible subset configuration

The bundled universal pack ([packs/universal/pack.json](../../packs/universal/pack.json)) loads without configuration. The plugin [leaves out and names](./README.md#bundled-rules-the-host-cannot-run) its rules that require `change_output`, `refuse_finish`, or `isolated_review`. A refusal, transform, or review rule never silently downgrades to advice.

Activation [fails closed](./README.md#how-activation-fails-closed) with an `UNSUPPORTED_CAPABILITY` error if a team rule or a stack you name requires an unsupported flag. The error gives an `OPENCODE_MODULATOR_DISABLE_RULES` value that turns those rules off. Because OpenCode `1.18.31` catches and swallows exceptions thrown during plugin initialization, `PiModulatorPlugin` writes the activation failure to `stderr` and registers fail-closed barrier hooks (`chat.message`, `chat.params`, `chat.headers`, `command.execute.before`, `experimental.chat.system.transform`, `experimental.chat.messages.transform`, and `tool.execute.before`) so `opencode run` exits nonzero with zero model requests instead of continuing unmodulated. Programmatic callers of `createOpenCodePluginRuntime()` receive the thrown error directly.

When a stack loads automatically, the plugin names and skips unsupported finish checks and keeps the other compatible rules. Naming that stack explicitly requires you to disable its unsupported check. The separate strict Flutter profile has only a finish check. Select the [advisory Flutter pack](../mobile-signals.md) instead.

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

This table is for 1.x. On 2.x, only `fresh-self-review` cannot run.

| Pack | Rules OpenCode cannot run | Missing capability | Compatible rules that remain active |
| --- | --- | --- | --- |
| `pathguided-universal` | `offload-large-output`, `shell-output-compact` | `change_output` | `environment-facts`, `review-brief`, `block-root-traversal`, `edit-mismatch`, `missing-path`, `recover-truncated-write`, `use-edit-tools`, `batch-calls`, `trace-callers`, `review-live-probe` |
| `pathguided-universal` | `green-checkpoint`, `diff-hygiene`, `inspect-diff` and `verify-after-edit` (only if a team pack [turns them on](../../packs/universal/README.md#rules-that-are-off-by-default)), `triage-findings`, `trace-test-flaw`, `escalate-advisory` | `refuse_finish` | (same as above) |
| `pathguided-universal` | `fresh-self-review` | `isolated_review` | (same as above) |
| `pathguided-universal` | None: the plugin turns off `limit-root-search-time`, `limit-test-time` and `limit-command-time` itself, because OpenCode already limits `bash` commands to 120 seconds by default | `change_input` | (same as above) |
| `pathguided-stack-elixir` | `elixir-compile-and-test-before-finish` | `refuse_finish` | `elixir-mix-exunit-guidance`, `elixir-lock-mismatch`, `elixir-test-path` |
| `pathguided-stack-flutter-strict` | `flutter-check-before-finish` | `refuse_finish` | None |
| `pathguided-stack-go` | `go-check-before-finish` | `refuse_finish` | `go-generate`, `go-module-drift`, `go-generated-edit` |
| `pathguided-stack-python-mypy` | `python-mypy-before-finish` | `refuse_finish` | `mypy-untyped-import` |
| `pathguided-stack-python-pytest` | `python-pytest-before-finish` | `refuse_finish` | `pytest-empty-selection` |
| `pathguided-stack-rust` | `rust-check-before-finish` | `refuse_finish` | `rust-error`, `rust-lock-drift` |
| `pathguided-stack-typescript-node` | `ts-typecheck-before-finish` | `refuse_finish` | `ts-node-esm-import-extension`, `typescript-safety` |

The other [bundled stack packs](../../packs/README.md#bundled-packs) use advisory rules that OpenCode can load. A loaded rule still needs a matching event and enough evidence from the host.

For example, to select TypeScript explicitly and keep its editing guidance, disable the finish check for this host.

```sh
export MODULATOR_ROLE=build
export MODULATOR_STACK=typescript-node
export OPENCODE_MODULATOR_DISABLE_RULES=ts-typecheck-before-finish
```

Alternatively, place the rule ID in `.modulator/config.json` under `disabled_rules`. Disabling a rule deliberately removes its enforcement; to retain a reminder without finish refusal (for example, after TypeScript edits), replace the rule in an approved `.modulator/pack.json` with a `tool_result` rule that uses only `do.tell`.

## OpenCode 2.x

OpenCode 2.x loads a local plugin only from a folder. Name the folder, not `plugin.mjs`, in your **global** config (`~/.config/opencode/opencode.json`):

```json
{
  "plugins": ["/path/to/modulator/src/adapters/opencode"]
}
```

In 2.x the model can move a session to another folder. OpenCode then loads the plugins of that folder's config. If only the project's `opencode.json` names Modulator, the moved session continues without it and without a message. The global config prevents this.

The environment variables, role, mode, packs, trust and records work as on 1.x. Check a pack with `modulator explain --adapter opencode2` or `modulator rule validate <pack> --adapter opencode2`.

| Flag | Value on 2.x | Behavior |
| --- | --- | --- |
| `tell` | `true` | The `context` hook adds the start message to the system prompt of each request. Later notes go at the end of the tool result or tool error. |
| `refuse_call` | `true` | The `execute.before` hook refuses the call before it runs, also in subagent sessions and for calls that a script makes through `execute`. |
| `change_output` | `true` | The model gets the shorter output, and the original goes to a file in `scratch/` in the state directory. The plugin allows reads of the folders it stored outputs in, so OpenCode does not ask about them. A `deny` in your permissions still applies. |
| `change_input`, `cancel_observation` | `false` | Not verified. |
| `refuse_finish` | `true` from `2.6.7` | Before a session goes idle, the experimental `experimental.idle` hook runs the finish checks. If one is open, the plugin adds its message to the session, and the model continues in the same run. A subagent can finish, and its parent then answers for the checks that it left open. |
| `isolated_review` | `false` | Needs a separate copy of the project and a reviewer process, which this plugin does not start. |

**Rules that are off.** `fresh-self-review` does not run. `offload-large-output` and `shell-output-compact` do run. The time-limit rules are off because OpenCode moves a shell command to the background after 120 seconds.

**Finish checks.** Each open check holds a finish once for the same state of the files, up to the limit for the session. After that the session ends. The terminal UI names the checks that are still open with your next message, and the server log names them immediately.

OpenCode accepts a hook name that it does not know, so the plugin uses the version number. On a version before `2.6.7`, the finish checks are off and the plugin names them. `modulator explain --adapter opencode2` describes `2.6.7` and later. A later 2.x release can change this experimental hook. If that happens, the finish checks stop without a message.

**Where you see messages.** The terminal UI names the rules that are off with your first message. This uses the experimental `experimental.step` hook, which also adds the text `Modulator is active.` to the model's input. `opencode run` does not show that notice; use `modulator explain --adapter opencode2`. If activation fails, each prompt stops with the reason, in the terminal UI and in `opencode run`, and no request reaches the model.

**Tool names.** Rules for `bash` apply to the 2.x `shell` tool. Rules for `edit` apply to `patch`, once for each file that the patch names.

**Scripts.** When a script makes a call through `execute`, the script reads the result, not the model. The plugin therefore does not change that result. It adds notes about it to the next result that the model reads.

Limits:

- Path rules read a relative path from the project folder. They do not follow the `workdir` argument of `shell`.
- Another plugin that loads later can still change a call after Modulator checked it.
- Commands that you type yourself with `!` are not tool calls, so no rule applies to them.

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

For OpenCode 2.x, the offline tests and the live check are in one file. Without `OPENCODE2_LIVE_ADAPTER`, the live check is skipped:

```sh
OPENCODE2_LIVE_ADAPTER=1 OPENCODE2_BIN=/path/to/opencode node --test test/opencode-v2-adapter.test.mjs
```

The 1.x live suite loads `src/adapters/opencode/plugin.mjs` directly inside headless `opencode run` against a `127.0.0.1` mock OpenAI SSE server, verifying fail-closed rejection (nonzero exit, `stderr` diagnostic, and zero model requests when a named stack needs an unsupported rule), start-prefix stability, turn-tail `tell` delivery on both returned and thrown tool results, `refuse_call` side-effect prevention across parent and `task` child sessions, local JSONL persistence, and byte-identical silent-mode requests compared to `opencode run --pure`.
