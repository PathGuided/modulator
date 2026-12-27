# omp Adapter

The adapter for [omp](https://github.com/can1357/oh-my-pi) (Oh My Pi) in [`src/adapters/omp/`](../../src/adapters/omp/index.mjs) runs the Modulator engine from an omp extension. It holds a `build` open until its checks pass, refuses calls that a rule forbids, and adds reminders.

omp started as a fork of Pi, but its events and tools differ, so the Modulator extension for Pi does not run there. omp loads extensions in Bun, and the checks of the engine need Node.js. The [extension](../../src/adapters/omp/extension.mjs) therefore starts [`hook.mjs`](../../src/adapters/omp/hook.mjs) with `node` for each event and uses the hook code of the [Claude Code adapter](./claude-code-adapter.md). It needs Node.js 22.19 or later and has no other dependencies.

## Setup

Modulator needs Node.js 22.19 or later on your `PATH`. omp runs in Bun, and the checks run in Node.js.

Install the package as an omp plugin. Then restart omp.

```sh
omp plugin install github:PathGuided/modulator
```

A session has the `chat` role, with only the safety and recovery rules, until you start a build.

If the `node` on your `PATH` is older than 22.19, set `OMP_MODULATOR_NODE` to the path of a newer one. When the hook program cannot run, the extension says once that the rules are not in force, and the session continues without them.

For one session without an install, run `omp -e /path/to/modulator/src/adapters/omp/extension.mjs` from a clone. `modulator init` prints this form.

## Commands

| Command | Result |
| --- | --- |
| `/modulator-spec <goal>` | The model writes a spec from your repository |
| `/modulator-build <spec.md>` | The `build` role starts for this session, and the model implements the spec |
| `/modulator-review <spec.md> [git range]` | The model reviews the changes against the spec. It is the same session, not an isolated review |

After `/modulator-build`, a finish is held until its checks pass. The status bar shows `modulator: build`. `OMP_MODULATOR_ROLE=build omp` also starts in `build`.

omp also lists the skills of the Pi package, as `/skill:modulator-spec`, `/skill:modulator-build`, `/skill:modulator-review` and `/skill:modulator-rule`. Their descriptions name Pi tools. In the terminal UI and RPC mode, the first three run the `/modulator-` command of the same name. In `omp -p`, use the `/modulator-` command.

## Activity lines

In the terminal UI, omp shows one line in the chat each time Modulator does something:

```
Modulator · on. Start with /modulator-spec <goal>
Modulator · checks are on. A finish is held until they pass
Modulator · finish held: the tests have not passed since the last edit
Modulator · checks passed, finish allowed
```

- The lines are for you only. They are notices of omp, not messages, so the model does not get them.
- omp does not save them. A resumed session does not show the old lines.
- `omp -p`, JSON mode and RPC mode show no lines.
- `MODULATOR_NOTICES=off omp` hides the lines for one session. To hide them in every session, run `config set notices off` with the [program of the plugin](#summary-off-and-remove).

## Summary, off and remove

The plugin does not put the `modulator` command on your `PATH`. Run it from the plugin folder:

```sh
node ~/.omp/plugins/node_modules/@pathguided/modulator/src/cli/modulator.mjs summary
```

| Task | Command |
| --- | --- |
| Turn off for one session | `OMP_MODULATOR_MODE=off omp` |
| Turn off until you turn it on again | `omp plugin disable @pathguided/modulator`, then `omp plugin enable @pathguided/modulator` |
| Update | `omp plugin upgrade @pathguided/modulator` |
| Remove | `omp plugin uninstall @pathguided/modulator` |

Removal keeps your session records in the state folder (`~/.local/state/modulator`) and your config in `~/.config/modulator/`.

## Capabilities

| Flag | Value | Mechanism |
| --- | --- | --- |
| `tell` | `true` | A message from `before_agent_start`, and `additionalContext` from `tool_call` and `tool_result`, also after a failed call |
| `refuse_call` | `true` | `tool_call` with `block` and the reason |
| `refuse_finish` | `true` | `session_stop` with `decision: "block"` and the reason |
| `isolated_review` | `false` | Not implemented. After a build, you can run [`modulator witness`](../cli-and-configuration.md#standalone-witness-check-modulator-witness) |
| `change_input` | `false` | Not implemented |
| `change_output` | `false` | Not implemented |
| `cancel_observation` | `false` | Not implemented |

If a team rule or a stack you name needs a capability that is `false`, or a setting is invalid, Modulator refuses the calls it observes, with the reason, until you correct it.

The adapter turns these bundled rules off itself:

- `limit-root-search-time`, `limit-test-time` and `limit-command-time`: omp moves a long command to the background and returns to the model.
- `offload-large-output` and `shell-output-compact`: omp already limits command output and stores the rest.
- `batch-calls`: the adapter does not observe which calls ran in one batch.

## Tools and finishes

The adapter observes `bash`, `read`, `edit`, `write`, `grep` and `glob`. It does not observe other tools, such as `ast-edit` or MCP tools. File checks compare the files themselves, so they also notice what another tool or a script changed.

- **Edits:** the adapter reads the file names from omp's own edit format, from `apply_patch` and from the formats with a `path`. It does not read those of the `magic` mode, so a rule for a path does not see these edits.
- **Commands in the background** prove nothing, because their results do not come from the call. Run a check in the foreground to satisfy a rule.
- **Subagents** are sessions of their own. They get the project facts, reminders and refusals. omp does not ask extensions before a subagent finishes, so only the main session is held. Its checks compare the files, and so include what a subagent changed.
- **Compaction:** the model gets the project facts again, and the rules can repeat their reminders.

## Configuration

An `OMP_MODULATOR_*` variable replaces the shared `MODULATOR_*` one. The [variables of the Antigravity CLI adapter](./agy-adapter.md#configuration) all exist with this prefix and mean the same, including `OMP_MODULATOR_AUTO_BUILD` and `OMP_MODULATOR_MAX_FINISH_REFUSALS`. `modulator explain --adapter omp` shows the rules that apply.

An unchanged state is refused once, and a second attempt without a change ends the turn. At most `OMP_MODULATOR_MAX_FINISH_REFUSALS` finishes in a row are blocked (default `3`).

Nothing is written inside the checkout. `omp-sessions/` in the state folder holds one private JSON file per session. [What it contains](./claude-code-adapter.md#storage) is the same as for Claude Code.

## What is verified

- [`test/omp-adapter.test.mjs`](../../test/omp-adapter.test.mjs) runs the real extension and `hook.mjs` in Git checkouts with events in the format of omp 19.8.14.
- One live `omp -p` build on Linux: a search of the whole disk was refused, a failed read got a reminder, a finish was held until the type check passed, and the build then ended.
- omp 19.8.15 on Linux, with a local mock model and a plugin installed with `omp plugin install` from GitHub and from a local Git server: `/modulator-build` in the terminal UI, `omp -p`, JSON mode and RPC mode. A finish was held until the tests passed. No model request contained an activity line.

Not verified: a build with a real model in the terminal UI, live subagents, a compaction of a long session, the ACP mode, macOS and Windows.
