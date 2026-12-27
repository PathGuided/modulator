# Cursor Adapter

The adapter for [Cursor](https://cursor.com) in [`src/adapters/cursor/`](../../src/adapters/cursor/index.mjs) runs the Modulator engine from Cursor's [hooks](https://cursor.com/docs/agent/hooks). It holds a `build` open until its checks pass, refuses calls that a rule forbids, and adds reminders. It is for the agent in the Cursor app and for the Cursor CLI (`agent`, or `cursor-agent`).

Cursor starts [`hook.mjs`](../../src/adapters/cursor/hook.mjs) once per event. The adapter translates the event and uses the hook code of the [Claude Code adapter](./claude-code-adapter.md). It needs Node.js 22.19 or later as `node`, and has no other dependencies.

> The adapter was built from Cursor's hook documentation and the code of its CLI, and checked with the CLI's own hook runner. It has not yet run in a session with a model. [What is verified](#what-is-verified) has the details.

## Setup

`modulator init` prints one command. Run it once in the project folder, and again if you move the Modulator folder:

```sh
node -e 'import("file:///path/to/modulator/src/adapters/cursor/index.mjs").then(m => m.writeCursorHooks(process.argv[1]))' "$PWD/.cursor/hooks.json"
```

It adds the hooks to `.cursor/hooks.json` and keeps the hooks that are already there. The entries contain the path of your Modulator folder, so do not commit them. If the project does not track the file, `echo .cursor/hooks.json >> .git/info/exclude` keeps it out of `git status`. Cursor runs the hooks of a project only after you trust its folder.

To use Modulator in every project, write to `"$HOME/.cursor/hooks.json"` instead. To remove it, delete the entries that name `adapters/cursor/hook.mjs`.

Each entry ends with the fallback role `build`, because the Cursor app often starts without the variables of your shell. Run `modulator config set role chat` to use only the safety and recovery rules. A role variable takes precedence over the saved setting.

Cursor can also run the hooks in `.claude/settings.json`. If you added Modulator there for Claude Code, those hooks do nothing in Cursor. Only the Cursor hooks act.

Modulator can deny a call, but never approves one, so Cursor's own permission prompts stay as they are.

### As a plugin

`node scripts/build-plugin.mjs ~/modulator-plugins` also writes a Cursor plugin to `~/modulator-plugins/cursor`, with the skills `/modulator-spec`, `/modulator-build` and `/modulator-review`. It follows Cursor's documentation and has not run in Cursor.

Its hooks use the same `build` fallback.

The Cursor CLI runs the `stop` hook and the prompt hook only from a `hooks.json` of the project or your home folder. With only the plugin, nothing holds a finish there. For the CLI, use the setup above together with the plugin. The plugin skips events already covered by the native Modulator hooks and handles the rest.

If your session starts in `chat`, `/modulator-build <spec.md>` turns the checks on for that session.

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

- **No separate message for you:** Cursor gives the text of a refused call and of a held finish to you and to the model. A reminder goes to the model only. [`modulator summary --follow`](../troubleshooting.md) prints what Modulator did in a second terminal.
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
