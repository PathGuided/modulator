# Cline Adapter

The adapter for the [Cline](https://github.com/cline/cline) CLI in [`src/adapters/cline/`](../../src/adapters/cline/index.mjs) runs the Modulator engine from a Cline plugin. It holds a `build` open until its checks pass, refuses calls that a rule forbids, and adds reminders.

Cline runs plugins in its CLI, not in the extensions for VS Code and JetBrains, so Modulator does not work there. The CLI runs them in Bun, and the checks of the engine need Node.js. The [plugin](../../src/adapters/cline/plugin.js) therefore starts [`hook.mjs`](../../src/adapters/cline/hook.mjs) with `node` for each event and uses the hook code of the [Claude Code adapter](./claude-code-adapter.md). It needs Node.js 22.19 or later and has no other dependencies.

## Setup

`modulator init` prints two commands. The first writes `.cline/plugins/modulator.js` in the project folder, and the second starts a build:

```sh
CLINE_MODULATOR_ROLE=build cline
```

The file holds the path of your installation, so do not commit it. To use Modulator in every project, move it to `~/.cline/plugins/`.

Without a checkout of Modulator, Cline can install the plugin for every project itself. Repeat the command with `--force` to update it:

```sh
cline plugin install https://github.com/PathGuided/modulator.git
```

Without the variable, a session has the `chat` role, with only the safety and recovery rules.

If the `node` on your `PATH` is older than 22.19, set `CLINE_MODULATOR_NODE` to the path of a newer one. When a check cannot run, the plugin asks the model once to tell you that the rules are not in force, and the session continues without them.

## Capabilities

| Flag | Value | Mechanism |
| --- | --- | --- |
| `tell` | `true` | `appendContext` from `beforeRun`, `beforeTool` and `afterTool`, also after a failed call |
| `refuse_call` | `true` | `beforeTool` with `skip` and the reason |
| `refuse_finish` | `true` | A refused `submit_and_exit` call, or a `steer_message` after the run |
| `isolated_review` | `false` | Not implemented. After a build, you can run [`modulator witness`](../cli-and-configuration.md#standalone-witness-check-modulator-witness) |
| `change_input` | `false` | Not implemented |
| `change_output` | `false` | Not implemented |
| `cancel_observation` | `false` | Not implemented |

If a team rule or a stack you name needs a capability that is `false`, or a setting is invalid, Modulator refuses the calls it observes, with the reason, until you correct it.

The adapter turns these bundled rules off itself:

- `limit-root-search-time`, `limit-test-time` and `limit-command-time`: Cline already stops a command after 30 seconds.
- `offload-large-output` and `shell-output-compact`: Cline already limits command output.
- `batch-calls`: the adapter does not observe which calls ran in one batch.
- `fresh-self-review`: Cline has no review through Modulator.

## Finishes

- **With a prompt on the command line** (`cline "<prompt>"`), the model ends the run with the tool `submit_and_exit`. Modulator refuses that call until the checks pass.
- **In the terminal UI**, a run ends when the model stops calling tools. Modulator then sends the reason as the next message, which you see in the conversation, and the model continues.

An unchanged state is refused once, and a second attempt without a change ends the turn. At most `CLINE_MODULATOR_MAX_FINISH_REFUSALS` finishes in a row are blocked (default `3`).

## Tools and limits

The adapter observes `run_commands`, `read_files`, `search_codebase`, `editor` and `apply_patch`. It does not observe other tools, such as MCP tools. File checks compare the files themselves, so they also notice what another tool or a script changed.

- **Several commands in one call** each count with their own result. If a rule refuses one of them, Cline runs none of them.
- **Long checks:** a test suite or type check that needs more than 30 seconds cannot pass in one `run_commands` call, and a command in the background proves nothing. The limit of refusals then ends the turn.
- **Time limit:** Cline waits 3 seconds for a plugin. A check that needs longer, for example in a very large checkout, does not count, and the model gets the notice above.
- **Subagents** get reminders and refusals, but only the main session is held. Its checks compare the files, and so include what a subagent changed.
- **Compaction:** the model gets the project facts again, and the rules can repeat their reminders.

## Configuration

A `CLINE_MODULATOR_*` variable replaces the shared `MODULATOR_*` one. The [variables of the Antigravity CLI adapter](./agy-adapter.md#configuration) all exist with this prefix and mean the same, including `CLINE_MODULATOR_AUTO_BUILD`. `modulator explain --adapter cline` shows the rules that apply.

A session writes nothing inside the checkout. `cline-sessions/` in the state folder holds one private JSON file per session. [What it contains](./claude-code-adapter.md#storage) is the same as for Claude Code.

## What is verified

- [`test/cline-adapter.test.mjs`](../../test/cline-adapter.test.mjs) runs the real plugin and `hook.mjs` in Git checkouts with events in the format of Cline 3.0.77.
- Two live builds on Linux, one with a prompt on the command line and one in the terminal UI: each finish was held until the type check passed, and the build then ended. In the first, a failed read also got a reminder. The installation as a package loaded and ran, from a local folder.

Not verified: live subagents, a live compaction, Plan mode, `--zen`, the ACP mode, and Windows.
