# Modulator for Cline

Modulator is for implementing a spec. You write down what should change, start the build with one command, and Modulator checks the work while Cline does it. For example, it holds a finish while the typecheck has not passed since the last edit.

This works in the Cline CLI. It is not tested in the extensions for VS Code and JetBrains.

**Contents**
- [Install](#install)
- [Work from a spec](#work-from-a-spec)
- [What you see](#what-you-see)
- [Cost](#cost)
- [Build without a spec](#build-without-a-spec)
- [Turn off or remove](#turn-off-or-remove)
- [How the adapter works](#how-the-adapter-works)
- [Capabilities](#capabilities)
- [Finishes](#finishes)
- [Tools and limits](#tools-and-limits)
- [Configuration](#configuration)
- [What is verified](#what-is-verified)

## Install

You need Cline CLI 3, and Node.js 22.19 or later on your `PATH`. Cline CLI 2 has no plugin command.

```sh
cline plugin install https://github.com/PathGuided/modulator.git
```

To update it, run the command again with `--force`.

If the `node` on your `PATH` is older than 22.19, set `CLINE_MODULATOR_NODE` to the path of a newer one.

Until you start a build, a session has only the safety and recovery rules.

The install and the commands were tried on Linux, not on Windows. [What Modulator reads, stores, blocks and sends](../../SECURITY.md#what-modulator-can-do-on-your-machine) is the same in every agent.

## Work from a spec

**1. Write the spec.** Name the goal. The agent reads your code and writes `spec.md`, and is told to change no other file.

```text
/modulator-spec Add rate-limit headers to /api/search
```

The spec goes to `.modulator/specs/<name>/spec.md`, or to the `.md` path that you name in the request.

**2. Read the spec and correct it.** The build follows this file, so a wrong requirement is cheaper to fix now than after the build. See [an example, and what to check](../spec-workflow.md).

**3. Build it.** This command turns the checks on for the session.

```text
/modulator-build .modulator/specs/add-rate-limit-headers/spec.md
```

Which checks run depends on your project. In a TypeScript project, for example, a typecheck has to pass after the last edit. Modulator [detects the stack](../cli-and-configuration.md#automatic-stack-packs) by itself. Edits from before the command do not open a check.

**4. Review it, if you want to.** The agent reviews the uncommitted changes against the spec. For changes that you already committed, add the Git range, such as `main..HEAD`.

```text
/modulator-review .modulator/specs/add-rate-limit-headers/spec.md
```

In the terminal UI, type the command. On the command line, put the command and its argument in one pair of quotes:

```sh
cline "/modulator-build spec.md"
```

Cline does not run plugin commands there, so the hook adds the skill to your prompt in active mode. Cline reads a command name without an argument as one of its own commands.

## What you see

Cline 3.0.77 gives a plugin no way to show a line that the model does not get, so the chat shows nothing when Modulator acts. To see the lines, run `modulator summary --follow` in a second terminal, in the project folder:

```text
Modulator · listed nearby files after a wrong path (cline)
Modulator · reminder: typecheck has not passed since the last edit (cline)
Modulator · finish held: typecheck has not passed since the last edit (cline)
Modulator · the checks that held the finish passed (cline)
```

`cline plugin install` does not put `modulator` on your `PATH`. From a checkout, run `node <checkout>/src/cli/modulator.mjs summary --follow`.

When a check cannot run, the plugin asks the model once to tell you that the rules are not in force, and the session continues without them.

## Cost

A held finish makes the model continue, which your provider bills like any other turn. Modulator starts no other model in Cline.

## Build without a spec

`modulator config set role build` turns the checks on in every session, also without a build command. For one session, start Cline with `CLINE_MODULATOR_ROLE=build cline`.

## Turn off or remove

`CLINE_MODULATOR_MODE=off cline` turns the hooks off for one session. That includes the checks and the skill that a command-line prompt gets. Commands that you type in the terminal UI still give their skill.

```sh
cline plugin uninstall modulator
```

Records of earlier sessions stay in the [state folder](../cli-and-configuration.md#local-storage-and-privacy) until you delete them.

## How the adapter works

The adapter in [`src/adapters/cline/`](../../src/adapters/cline/index.mjs) runs the Modulator engine from a Cline plugin. The Cline CLI runs plugins in Bun, and the checks of the engine need Node.js. The [plugin](../../src/adapters/cline/plugin.js) therefore starts [`hook.mjs`](../../src/adapters/cline/hook.mjs) with `node` for each event and uses the hook code of the [Claude Code adapter](./claude-code-adapter.md). It has no other dependencies. It does not give Cline the skills in `skills/`, which are written for Pi.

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
- Cline 3.0.77 on Linux with npm 12 and a local mock model: installs from a local folder, a Git URL and a packed npm package; a build with the command on the command line, and one in the terminal UI. A wrong path got a reminder. Each finish was held until the type check passed, and the build then ended.
- Earlier, two builds with a live model on Linux, one in each mode, without the commands.

Not verified: `/modulator-spec` and `/modulator-review` with a model, live subagents, a live compaction, Plan mode, `--zen`, the ACP mode, the editor extensions, and Windows.
