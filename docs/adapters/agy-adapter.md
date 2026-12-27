# Antigravity CLI Adapter

The adapter for the Antigravity CLI (`agy`) in [`src/adapters/agy/`](../../src/adapters/agy/index.mjs) runs the Modulator engine from `agy`'s [lifecycle hooks](https://antigravity.google/docs/hooks). It holds a `build` open until its checks pass, refuses calls that a rule forbids, and adds reminders. `agy` starts [`hook.mjs`](../../src/adapters/agy/hook.mjs) once per event. The adapter translates the event and uses the hook code of the [Claude Code adapter](./claude-code-adapter.md). It needs Node.js 22.19 or later and has no other dependencies.

## Setup

`modulator init` prints two commands. The first adds a plugin with the hooks to `agy`. Run it once, and again if you move the Modulator folder:

```sh
node -e 'import("file:///path/to/modulator/src/adapters/agy/index.mjs").then(m => m.writeAgyPlugin(process.argv[1]))' "$HOME/.gemini/config/plugins/modulator"
```

The second starts a build:

```sh
AGY_MODULATOR_ROLE=build agy
```

`agy` has no option that adds hooks to one session, so the plugin runs in every `agy` session. Without the variable, a session has the `chat` role, with only the safety and recovery rules. `agy plugin disable modulator` turns the plugin off, and `agy plugin uninstall modulator` removes it.

To use it in one project only, write the plugin to `.agents/plugins/modulator` in that project instead. Its files contain the path of your Modulator folder, so do not commit them.

`agy`'s own permission prompts stay as they are. Modulator can deny a call, but never approves one.

### As a plugin with skills

The plugin above runs the hooks from your Modulator folder. To get one that contains all its files, build it from a checkout into a new folder:

```sh
node scripts/build-plugin.mjs ~/modulator-plugins
agy plugin install ~/modulator-plugins/agy
```

This installs the plugin in your home directory and replaces any Modulator plugin already installed there. If you used the project-local setup above, remove that project's `.agents/plugins/modulator` folder when switching to the home-directory plugin.

The bundled plugin adds three commands. `agy` puts the name of the plugin before the name of each skill:

| Command | Purpose |
| --- | --- |
| `/modulator:spec <goal>` | Write a spec |
| `/modulator:build <spec.md>` | Turn the finish checks on for this session, and build the spec |
| `/modulator:review <spec.md>` | Review the result |

You need no variable. Edits from before the build command do not open a check. The command must be at the start of your message.

### See what Modulator did

The status line of `agy` can show the last thing that Modulator did. Type this once in `agy`:

```text
/statusline node ~/.gemini/config/plugins/modulator/src/adapters/agy/status.mjs
```

It then shows, for example:

```text
Modulator · finish held: typecheck has not passed since the last edit
Modulator · checks passed, finish allowed
```

The model does not get these lines. This replaces the built-in status line. To see both, add `"stack_with_default": true` to `statusLine` in `~/.gemini/antigravity-cli/settings.json`. `/statusline delete` removes it. Delete it before you uninstall the plugin. The `notices` setting also hides the lines.

[`modulator summary --follow`](../troubleshooting.md) prints the lines in a second terminal and needs no status line.

### Role in an app

The Antigravity app may not get the variables of your shell. The build command needs none. To set the role for every session, run `modulator config set role build`. Role variables take precedence over the saved setting, which in turn takes precedence over any role argument in the plugin's `hooks.json`.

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
- **Messages from Modulator** go to the model only, because `agy` shows no text of a hook to you. The [status line](#see-what-modulator-did) can show you what happened. If the turn ends with an open check, the model gets the message at your next request.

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
- `agy plugin` lists, disables and enables the plugin in the folder that `init` uses.
- One live `agy -p` build on macOS with a Gemini model and the plugin in the project: a finish was held, the type check then failed, and the build ended after it passed.
- In the terminal UI of 1.6.4, with a test hook: the variables reach the hooks, and the model gets the text from `SessionStart` and `PreInvocation`.
- In the terminal UI of 1.6.4 on macOS, with the built plugin in a new home folder and a local stand-in for the model: an edit in a chat opened no check. After `/modulator:build spec.md`, a finish was held until the type check passed. The status line showed each step, and no request to the model contained one of its lines.
- `agy plugin` validates, installs, updates, lists and removes the built plugin.

Not verified: the built plugin with a real model, live subagents, `agy --hub`, the Antigravity app and IDE, and Windows.
