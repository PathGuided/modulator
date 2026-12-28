# Modulator for the Antigravity CLI

Modulator is for implementing a spec. You write down what should change, start the build with one command, and Modulator checks the work while `agy` does it. For example, it holds a finish while the typecheck has not passed since the last edit.

**Contents**
- [Install](#install)
- [Work from a spec](#work-from-a-spec)
- [What you see](#what-you-see)
- [Cost](#cost)
- [Build without a spec](#build-without-a-spec)
- [Update](#update)
- [Turn off or remove](#turn-off-or-remove)
- [How the adapter works](#how-the-adapter-works)
- [Capabilities](#capabilities)
- [Tools and finishes](#tools-and-finishes)
- [Configuration](#configuration)
- [Limits on held finishes](#limits-on-held-finishes)
- [Storage](#storage)
- [What is verified](#what-is-verified)

## Install

You need Node.js 22.19 or later on your `PATH`.

No plugin is published yet. Build it from a checkout of Modulator, into a new folder:

```sh
git clone https://github.com/PathGuided/modulator.git
node modulator/scripts/build-plugin.mjs ~/modulator-plugins
```

Then install it in `agy`:

```sh
agy plugin install ~/modulator-plugins/agy
```

This replaces a Modulator plugin that is already in your home folder. If a project has its own `.agents/plugins/modulator`, remove that folder.

Until you start a build, a session has only the safety and recovery rules. `agy`'s own permission prompts stay as they are: Modulator can deny a call, but never approves one.

The install and the commands were tried on macOS, not on Windows. [What Modulator reads, stores, blocks and sends](../../SECURITY.md#what-modulator-can-do-on-your-machine) is the same in every agent.

## Work from a spec

**1. Write the spec.** Name the goal. The agent reads your code and writes `spec.md`, and is told to change no other file.

```text
/modulator:spec Add rate-limit headers to /api/search
```

The spec goes to `.modulator/specs/<name>/spec.md`, or to the `.md` path that you name in the request.

**2. Read the spec and correct it.** The build follows this file, so a wrong requirement is cheaper to fix now than after the build. See [an example, and what to check](../spec-workflow.md).

**3. Build it.** This command turns the checks on for the session. It must be at the start of your message.

```text
/modulator:build .modulator/specs/add-rate-limit-headers/spec.md
```

Which checks run depends on your project. In a TypeScript project, for example, a typecheck has to pass after the last edit. Modulator [detects the stack](../cli-and-configuration.md#automatic-stack-packs) by itself. Edits from before the command do not open a check.

**4. Review it, if you want to.** The agent reviews the uncommitted changes against the spec. For changes that you already committed, add the Git range, such as `main..HEAD`.

```text
/modulator:review .modulator/specs/add-rate-limit-headers/spec.md
```

## What you see

`agy` gives the text of hooks only to the model, so Modulator uses the status line. Type this once in `agy`:

```text
/statusline node ~/.gemini/config/plugins/modulator/src/adapters/agy/status.mjs
```

It then shows the last thing that Modulator did, for example:

```text
Modulator · checks are on. A finish is held until they pass
Modulator · finish held: typecheck has not passed since the last edit
Modulator · checks passed, finish allowed
```

This replaces the built-in status line. To see both, add `"stack_with_default": true` to `statusLine` in `~/.gemini/antigravity-cli/settings.json`.

[`modulator summary --follow`](../troubleshooting.md) prints the lines in a second terminal and needs no status line. To hide the lines, set `MODULATOR_NOTICES=off`, or run `modulator config set notices off` to save the choice. The checks stay on.

## Cost

A held finish makes the model continue, which uses your quota like any other turn. Modulator starts no other model in `agy`.

## Build without a spec

`modulator config set role build` turns the checks on in every session, also without a build command. That also works in the Antigravity app, which may not get the variables of your shell. For one session, start `AGY_MODULATOR_ROLE=build agy`.

Role variables take precedence over the saved setting, which in turn takes precedence over any role argument in the plugin's `hooks.json`.

## Update

Close the open sessions first, because they use the files that you replace.

```sh
git -C modulator pull
rm -rf ~/modulator-plugins
node modulator/scripts/build-plugin.mjs ~/modulator-plugins
```

Then install it again. This replaces the old version:

```sh
agy plugin install ~/modulator-plugins/agy
```

## Turn off or remove

`agy plugin disable modulator` turns the plugin off, and `agy plugin enable modulator` turns it on again. To remove it, type `/statusline delete` in `agy` first, and then run:

```sh
agy plugin uninstall modulator
```

Records of earlier sessions stay in the [state folder](../cli-and-configuration.md#local-storage-and-privacy) until you delete them.

## How the adapter works

The adapter in [`src/adapters/agy/`](../../src/adapters/agy/index.mjs) runs the Modulator engine from `agy`'s [lifecycle hooks](https://antigravity.google/docs/hooks). `agy` starts [`hook.mjs`](../../src/adapters/agy/hook.mjs) once per event. The adapter translates the event and uses the hook code of the [Claude Code adapter](./claude-code-adapter.md). It has no other dependencies.

## Capabilities

| Flag | Value | Mechanism |
| --- | --- | --- |
| `tell` | `true` | `injectSteps` on `SessionStart`, and on `PreInvocation` before the next request to the model |
| `refuse_call` | `true` | `PreToolUse` with `decision: "deny"` and the reason |
| `refuse_finish` | `true` | `Stop` with `decision: "continue"` and the reason |
| `isolated_review` | `false` | Not implemented. After a build, you can run [`modulator witness`](../cli-and-configuration.md#standalone-witness-check-modulator-witness) |
| `change_input` | `false` | Not implemented |
| `change_output` | `false` | Not implemented |
| `cancel_observation` | `false` | Not implemented |

If a team rule or a stack you name needs a capability that is `false`, or a setting is invalid, Modulator denies the calls it observes, with the reason, until you correct it.

The adapter turns these bundled rules off itself:

- `limit-root-search-time`, `limit-test-time` and `limit-command-time`: `agy` moves a long command to the background and returns to the model.
- `offload-large-output` and `shell-output-compact`: `agy` already limits command output and stores the rest in a file.
- `batch-calls`: the adapter does not observe which calls ran in one batch.
- `fresh-self-review`: the Antigravity CLI has no review through Modulator.

## Tools and finishes

The adapter observes `run_command`, `read_file`, `edit_file` and `write_file`. It does not observe other tools, such as MCP tools. File checks compare the files themselves, so they also notice what another tool or a script changed.

- **Commands in the background** count when they end, with their exit code. While one runs, `agy` waits for it, and Modulator decides at the finish after that. A server that the model starts as a daemon does not delay the decision.
- **Subagents** count toward the session that started them. A subagent's own finish is never held.
- **A turn that you cancel** is not held.
- **Messages from Modulator** go to the model only, because `agy` shows no text of a hook to you. The [status line](#what-you-see) can show you what happened. If the turn ends with an open check, the model gets the message at your next request.

`agy` does not tell hooks about a compaction, so the start text is not repeated after one.

## Configuration

An `AGY_MODULATOR_*` variable replaces the shared `MODULATOR_*` one. Set them in the shell that starts `agy`.

| Variable | Values | Default | Effect |
| --- | --- | --- | --- |
| `AGY_MODULATOR_ROLE` / `MODULATOR_ROLE` | `chat`, `build` | `chat` | `chat` keeps only safety and recovery rules. `build` adds the finish checks |
| `AGY_MODULATOR_AUTO_BUILD` | `1` | off | Changes a `chat` session to `build` at its first successful edit inside the project |
| `AGY_MODULATOR_MODE` / `MODULATOR_MODE` | `active`, `silent`, `off` | `.modulator/config.json`, else `active` | `silent` records what the rules would do and changes nothing. `off` does nothing |
| `AGY_MODULATOR_STACK` / `MODULATOR_STACK` | Stack names, or `none` | detected | Loads the named stack packs |
| `AGY_MODULATOR_OPINIONS` / `MODULATOR_OPINIONS` | Opinion pack names | none | Loads the named [opinion packs](../../packs/opinion/README.md) |
| `AGY_MODULATOR_DISABLE_RULES` / `MODULATOR_DISABLE_RULES` | Rule IDs | none | Turns rules off, together with those in `.modulator/config.json` |
| `AGY_MODULATOR_STATE_DIR` / `MODULATOR_STATE_DIR` | A folder outside the checkout | `$XDG_STATE_HOME/modulator`, else `~/.local/state/modulator` | Holds sessions, records and approvals |
| `AGY_MODULATOR_MAX_FINISH_REFUSALS` | `0` to `8` | `3` | Most refused finishes in a row, and most finish checks that can refuse per session |

`modulator explain --adapter agy` shows the rules that apply.

## Limits on held finishes

An unchanged state is refused once. A second attempt without a change ends the turn. At most `AGY_MODULATOR_MAX_FINISH_REFUSALS` finishes in a row are blocked. The hook always exits 0, and answers malformed input and internal errors with `{}`, which changes nothing.

## Storage

Nothing is written inside the checkout. `agy-sessions/` in the state folder holds one private JSON file per session, the last line for the status line, and for a moment the messages that wait for the next request. `records/` holds the local records. [What they contain](./claude-code-adapter.md#storage) is the same as for Claude Code.

## What is verified

- [`test/agy-adapter.test.mjs`](../../test/agy-adapter.test.mjs) starts the real `hook.mjs` in Git checkouts with payloads in the format of `agy` 1.6.4.
- `agy plugin` lists, disables and enables the plugin.
- One live `agy -p` build on macOS with a Gemini model and the plugin in the project: a finish was held, the type check then failed, and the build ended after it passed.
- In the terminal UI of 1.6.4, with a test hook: the variables reach the hooks, and the model gets the text from `SessionStart` and `PreInvocation`.
- In the terminal UI of 1.6.4 on macOS, with the built plugin in a new home folder and a local stand-in for the model: an edit in a chat opened no check. After `/modulator:build spec.md`, a finish was held until the type check passed. The status line showed each step, and no request to the model contained one of its lines.
- `agy plugin` validates, installs, updates, lists and removes the built plugin.

Not verified: the built plugin with a real model, live subagents, `agy --hub`, the Antigravity app and IDE, and Windows.
