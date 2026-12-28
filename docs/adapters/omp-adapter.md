# Modulator for omp

Modulator is for implementing a spec. You write down what should change, start the build with one command, and Modulator checks the work while [omp](https://github.com/can1357/oh-my-pi) (Oh My Pi) does it. For example, it holds a finish while the typecheck has not passed since the last edit.

**Contents**
- [Install](#install)
- [Work from a spec](#work-from-a-spec)
- [What you see](#what-you-see)
- [Cost](#cost)
- [Build without a spec](#build-without-a-spec)
- [Turn off or remove](#turn-off-or-remove)
- [How the adapter works](#how-the-adapter-works)
- [Capabilities](#capabilities)
- [Tools and finishes](#tools-and-finishes)
- [Configuration](#configuration)
- [What is verified](#what-is-verified)

## Install

You need Node.js 22.19 or later on your `PATH`. omp runs in Bun, and the checks run in Node.js. If your `node` is older, set `OMP_MODULATOR_NODE` to the path of a newer one.

```sh
omp plugin install github:PathGuided/modulator
```

Then restart omp. When the checks cannot run, the extension says so once, and the session continues without them.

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

omp also lists the skills of the Pi package, as `/skill:modulator-spec`, `/skill:modulator-build`, `/skill:modulator-review` and `/skill:modulator-rule`. Their descriptions name Pi tools. In the terminal UI and RPC mode, the first three run the `/modulator-` command of the same name. In `omp -p`, use the `/modulator-` command.

## What you see

In the terminal UI, one line in the chat says each time what Modulator did. There is nothing to confirm, and the model does not get the lines. The status bar shows `modulator: build` during a build. This is from a session with a scripted model, shortened:

```text
 Modulator · checks are on. A finish is held until they pass
 ✘ Read ap.py
 Modulator · listed nearby files after a wrong path
 ✎ Write: app.py
 Modulator · reminder: the tests have not passed since the last edit
 Done.
 Modulator · finish held: the tests have not passed since the last edit
 python3 -m pytest -q
 Done.
 Modulator · checks passed, finish allowed
```

`omp -p`, JSON mode and RPC mode show no lines, and a resumed session does not show the old ones. To hide the lines, set `MODULATOR_NOTICES=off`, or run `modulator config set notices off` to save the choice. The checks stay on.

The plugin does not put the `modulator` command on your `PATH`. Run it from the plugin folder:

```sh
node ~/.omp/plugins/node_modules/@pathguided/modulator/src/cli/modulator.mjs summary
```

## Cost

A held finish makes the model continue, which your provider bills like any other turn. Modulator starts no other model in omp.

## Build without a spec

`modulator config set role build` turns the checks on in every session, also without a build command. For one session, start omp with `OMP_MODULATOR_ROLE=build omp`.

## Turn off or remove

| Task | Command |
| --- | --- |
| Turn off for one session | `OMP_MODULATOR_MODE=off omp` |
| Turn off until you turn it on again | `omp plugin disable @pathguided/modulator`, then `omp plugin enable @pathguided/modulator` |
| Update | `omp plugin upgrade @pathguided/modulator` |
| Remove | `omp plugin uninstall @pathguided/modulator` |

Records of earlier sessions stay in the [state folder](../cli-and-configuration.md#local-storage-and-privacy) until you delete them.

## How the adapter works

The adapter in [`src/adapters/omp/`](../../src/adapters/omp/index.mjs) runs the Modulator engine from an omp extension. omp started as a fork of Pi, but its events and tools differ, so the Modulator extension for Pi does not run there. omp loads extensions in Bun, and the checks of the engine need Node.js. The [extension](../../src/adapters/omp/extension.mjs) therefore starts [`hook.mjs`](../../src/adapters/omp/hook.mjs) with `node` for each event and uses the hook code of the [Claude Code adapter](./claude-code-adapter.md). It has no other dependencies.

For one session without an install, run `omp -e /path/to/modulator/src/adapters/omp/extension.mjs` from a clone.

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
