# Modulator for Cursor (Grok Build)

Cursor has been renamed [Grok Build](https://grok.com/news/cursor-is-now-grok-build). The commands and folders in this guide still use the name Cursor.

Modulator is for implementing a spec. You write down what should change, start the build with one command, and Modulator checks the work while Cursor does it. For example, it holds a finish while the typecheck has not passed since the last edit.

> **Not yet tried in a Cursor session with a model.** The adapter was built from Cursor's documentation and the code of its CLI, and checked with the CLI's own hook runner. [What is verified](#what-is-verified) has the details.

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
- [Limits](#limits)
- [Configuration](#configuration)
- [What is verified](#what-is-verified)

## Install

You need Node.js 22.19 or later as `node`.

No plugin is published yet. Build it from a checkout of Modulator, into a new folder:

```sh
git clone https://github.com/PathGuided/modulator.git
node modulator/scripts/build-plugin.mjs ~/modulator-plugins
```

**In the Cursor app**, copy the plugin and restart Cursor:

```sh
mkdir -p ~/.cursor/plugins/local && mkdir ~/.cursor/plugins/local/modulator && cp -R ~/modulator-plugins/cursor/. ~/.cursor/plugins/local/modulator
```

If `~/.cursor/plugins/local/modulator` already exists, move it aside before copying.

**For the Cursor CLI** (`agent`, or `cursor-agent`), also add the hooks to your project. The CLI ignores the finish hook and the prompt hook of a plugin, so without this step nothing holds a finish there. Run it in the project folder, and again if you move the Modulator folder:

```sh
node -e 'import("file:///path/to/modulator/src/adapters/cursor/index.mjs").then(m => m.writeCursorHooks(process.argv[1]))' "$PWD/.cursor/hooks.json"
```

It keeps the hooks that are already in the file. The entries contain the path of your Modulator folder, so do not commit them. If the project does not track the file, `echo .cursor/hooks.json >> .git/info/exclude` keeps it out of `git status`. To use Modulator in every project, write to `"$HOME/.cursor/hooks.json"` instead. Cursor runs the hooks of a project only after you trust its folder. `modulator init` prints both commands with the paths filled in.

With both, the plugin skips the events that `hooks.json` already covers. Hooks for Claude Code in `.claude/settings.json` do nothing in Cursor.

Modulator can deny a call, but never approves one, so Cursor's own permission prompts stay as they are.

Nothing in this guide was tried on Windows. [What Modulator reads, stores, blocks and sends](../../SECURITY.md#what-modulator-can-do-on-your-machine) is the same in every agent.

## Work from a spec

**1. Write the spec.** Name the goal. The agent reads your code and writes `spec.md`, and is told to change no other file.

```text
/modulator-spec Add rate-limit headers to /api/search
```

The spec goes to `.modulator/specs/<name>/spec.md`, or to the `.md` path that you name in the request.

**2. Read the spec and correct it.** The build follows this file, so a wrong requirement is cheaper to fix now than after the build. See [an example, and what to check](../spec-workflow.md).

**3. Build it.** The checks are already on, because the Cursor app often starts without the variables of your shell. This command also turns them on if you chose the `chat` role.

```text
/modulator-build .modulator/specs/add-rate-limit-headers/spec.md
```

Which checks run depends on your project. In a TypeScript project, for example, a typecheck has to pass after the last edit. Modulator [detects the stack](../cli-and-configuration.md#automatic-stack-packs) by itself.

**4. Review it, if you want to.** The agent reviews the uncommitted changes against the spec. For changes that you already committed, add the Git range, such as `main..HEAD`.

```text
/modulator-review .modulator/specs/add-rate-limit-headers/spec.md
```

## What you see

Cursor has no place for a line that only you get. It shows you the reason for a refused call and for a held finish, and the model gets it too. To see everything that Modulator does, run [`modulator summary --follow`](../troubleshooting.md) in a second terminal, in the project folder.

## Cost

A held finish makes the model continue, which uses your plan like any other turn. Modulator starts no other model in Cursor.

## Build without a spec

The checks run in every session. For only the safety and recovery rules, run `modulator config set role chat`. A role variable takes precedence over the saved setting.

## Update

Close the open sessions first, because they use the files that you replace.

```sh
git -C modulator pull
rm -rf ~/modulator-plugins
node modulator/scripts/build-plugin.mjs ~/modulator-plugins
```

Then delete `~/.cursor/plugins/local/modulator`, copy the new plugin as in [Install](#install), and restart Cursor. The hooks in `hooks.json` start the program in your checkout, so `git pull` is enough for them.

## Turn off or remove

Delete `~/.cursor/plugins/local/modulator`, and in each `hooks.json` the entries that name `adapters/cursor/hook.mjs`. Records of earlier sessions stay in the [state folder](../cli-and-configuration.md#local-storage-and-privacy) until you delete them.

## How the adapter works

The adapter in [`src/adapters/cursor/`](../../src/adapters/cursor/index.mjs) runs the Modulator engine from Cursor's [hooks](https://cursor.com/docs/agent/hooks). Cursor starts [`hook.mjs`](../../src/adapters/cursor/hook.mjs) once per event. The adapter translates the event and uses the hook code of the [Claude Code adapter](./claude-code-adapter.md). It has no other dependencies.

## Capabilities

| Flag | Value | Mechanism |
| --- | --- | --- |
| `tell` | `true` | `additional_context` from `sessionStart`, `beforeSubmitPrompt`, `preToolUse`, `postToolUse` and `postToolUseFailure` |
| `refuse_call` | `true` | `preToolUse` with `permission: "deny"` and the reason |
| `refuse_finish` | `true` | `stop` with the reason as `followup_message`, which Cursor sends to the model as the next message |
| `isolated_review` | `false` | Not implemented. After a build, you can run [`modulator witness`](../cli-and-configuration.md#standalone-witness-check-modulator-witness) |
| `change_input` | `false` | Not implemented |
| `change_output` | `false` | Not implemented |
| `cancel_observation` | `false` | Not implemented |

If a team rule or a stack you name needs a capability that is `false`, or a setting is invalid, Modulator denies the calls it observes, with the reason, until you correct it.

The adapter turns these bundled rules off itself:

- `limit-root-search-time`, `limit-test-time` and `limit-command-time`: Cursor moves a long command to the background and returns to the model.
- `offload-large-output` and `shell-output-compact`: Cursor already limits command output and stores the rest in a file.
- `batch-calls`: the adapter does not observe which calls ran in one batch.

## Limits

- **Reminders** go to the model only.
- **No held finish in `-p`:** the Cursor CLI does not run `stop` hooks in its print mode. Reminders and refused calls do not depend on that hook.
- **Cloud agents** need the hooks in the repository, with a path that exists there. This setup does not provide that.
- **Tools:** the adapter observes `Shell`, `Read`, `Write`, `Grep` and `Delete`. Cursor reports every edit as a `Write` with the full new text. Stack rules that look at only the changed lines therefore do not run. File checks compare the files themselves, so they also notice what another tool or a script changed.
- **Failed commands:** Cursor sends their output but not their exit code. They never count as passed, but a rule for one exit code does not run.
- **Commands in the background:** when a command reaches its time limit, Cursor moves it to the background and reports exit code 0. The adapter does not count that as a pass. It cannot tell when you move a command to the background yourself, or when the model starts one there directly.
- **Subagents:** a subagent's own finish is never held.
- **Compaction:** Cursor lets no hook add text after one, so the project facts are not repeated.
- **Several folders in one workspace:** the first folder is the project.

## Configuration

A `CURSOR_MODULATOR_*` variable replaces the shared `MODULATOR_*` one. The [variables of the Antigravity CLI adapter](./agy-adapter.md#configuration) all exist with this prefix and mean the same, except that the role in `hooks.json` applies when neither an environment variable nor your user config sets it. For settings that do not depend on your shell, use [`.modulator/config.json`](../cli-and-configuration.md). `modulator explain --adapter cursor` shows the rules that apply.

An unchanged state is refused once, and a second attempt without a change ends the turn. At most `CURSOR_MODULATOR_MAX_FINISH_REFUSALS` finishes in a row are blocked (default `3`). A turn that failed or that you stopped is not held. The hook always exits 0, and answers malformed input and internal errors with `{}`, which changes nothing.

`cursor-sessions/` in the state folder holds one private JSON file per conversation. [What it contains](./claude-code-adapter.md#storage) is the same as for Claude Code. Cursor sends your email address with every event. The adapter does not read or store it.

## What is verified

- [`test/cursor-adapter.test.mjs`](../../test/cursor-adapter.test.mjs) starts the real `hook.mjs` in Git checkouts with payloads in the format of the Cursor CLI 2026.12.23.
- The hook runner taken from that CLI, on Linux: it loaded the written `hooks.json` without errors and accepted the answers for project facts, a reminder after a failed read, a refused search and a held finish.
- The code of that CLI was read for the names of the commands, the prompt text that a hook gets, and the hooks of Claude Code.

Not verified: any session with a model, the plugin, the Cursor app, the hooks in the home folder, subagents and Windows.
