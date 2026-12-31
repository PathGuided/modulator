# Modulator for Hermes Agent

Modulator is for implementing a spec. You write down what should change, start the build with one command, and Modulator checks the work while Hermes does it. For example, it holds a finish while the typecheck has not passed since the last edit.

**Contents**
- [Install](#install)
- [Work from a spec](#work-from-a-spec)
- [What you see](#what-you-see)
- [Cost](#cost)
- [Commands](#commands)
- [Build without a spec](#build-without-a-spec)
- [Update](#update)
- [Turn off or remove](#turn-off-or-remove)
- [How the adapter works](#how-the-adapter-works)
- [Behavior](#behavior)
- [Review of a build](#review-of-a-build)
- [Settings](#settings)
- [Verification](#verification)

## Install

You need Hermes Agent 1.1.1 or later, and Node.js 22.19 or later on your `PATH`.

No plugin is published yet. Build it from a checkout of Modulator, into a new folder:

```sh
git clone https://github.com/PathGuided/modulator.git
node modulator/scripts/build-plugin.mjs ~/modulator-plugins
```

Then copy it into the Hermes profile you use, and turn it on. If `$plugins/modulator` already exists, move it aside before copying:

```sh
plugins="${HERMES_HOME:-$HOME/.hermes}/plugins"
mkdir -p "$plugins" && mkdir "$plugins/modulator" && cp -R ~/modulator-plugins/hermes/. "$plugins/modulator" && hermes plugins enable modulator
```

Start a new Hermes session in the project you want to work on.

Until you start a build with `/modulator:build`, Modulator stays completely dormant in ordinary chat (zero rules, zero notices, zero bridge overhead).

The install and the commands were tried on Linux, not on Windows. [What Modulator reads, stores, blocks and sends](../../SECURITY.md#what-modulator-can-do-on-your-machine) is the same in every agent.

## Work from a spec

**1. Write the spec.** Name the goal. The agent reads your code and writes `spec.md`, and is told to change no other file.

```text
/modulator:spec Add rate-limit headers to /api/search
```

The spec goes to `.modulator/specs/<name>/spec.md`, or to the `.md` path that you name in the request.

**2. Read the spec and correct it.** The build follows this file, so a wrong requirement is cheaper to fix now than after the build. See [an example, and what to check](../spec-workflow.md).

**3. Build it.** This command turns the checks on for the session. The review at the end gets the spec.

```text
/modulator:build .modulator/specs/add-rate-limit-headers/spec.md
```

Which checks run depends on your project. In a TypeScript project, for example, a typecheck has to pass after the last edit. Modulator [detects the stack](../cli-and-configuration.md#automatic-stack-packs) by itself. Edits from before the command do not open a check.

**4. Review it, if you want to.** The agent reviews the uncommitted changes against the spec. For changes that you already committed, add the Git range, such as `main..HEAD`.

```text
/modulator:review .modulator/specs/add-rate-limit-headers/spec.md
```

Only you can start these commands. The plugin leaves them out of the model's list of skills.

## What you see

In a local session, Hermes shows one line each time Modulator acts. There is nothing to confirm, and Hermes does not send the lines to the model. This is from a session with a scripted model, shortened:

```text
Modulator · checks are on. A finish is held until they pass. Before the end, a review runs with your Hermes model and account.
Modulator · blocked a search outside the project
Modulator · reminder: typecheck has not passed since the last edit
Modulator · finish held: typecheck has not passed since the last edit
Modulator · started a review of the changes
Modulator · the review found no problem to fix
Modulator · checks passed, finish allowed
```

The classic terminal interface prints the lines together at the end of the turn. `hermes --tui` shows only the last line of a turn, shortened, in its status bar. In a messaging chat the model can read earlier messages, so the plugin shows no lines there. `hermes chat -Q` shows none. To hide them, set `notices` to `false`, or run `modulator config set notices off`.

## Cost

When a build with changes finishes, Modulator can start [up to two reviews per session](#review-of-a-build). Each runs as a Hermes subagent with the session model, and your provider bills each review. To skip it:

```sh
hermes config set plugins.entries.modulator.settings.disable_rules fresh-self-review
hermes gateway stop
```

A held finish also makes the model continue, which your provider bills like any other turn.

## Commands

| Command | What it does |
| --- | --- |
| `/modulator status`, `/modulator summary` | Show the role, the spec and what Modulator did in this session |
| `/modulator off` | Turns Modulator off for this session. `/modulator:build` turns it on again |

## Build without a spec

`/modulator:build` also takes a plain task description in place of a spec path. To turn the checks on in every session without typing a build command, set the role in Hermes config:

```sh
hermes config set plugins.entries.modulator.settings.role build
hermes gateway stop
hermes
```

Hermes runs its sessions in a background gateway that reads these settings when it starts. `hermes gateway stop` asks before it interrupts work in progress, and the next `hermes` starts a new gateway. If you installed the gateway as a service, use `hermes gateway restart` instead.

## Update

Close the open sessions first, because they use the files that you replace.

```sh
git -C modulator pull
rm -rf ~/modulator-plugins
node modulator/scripts/build-plugin.mjs ~/modulator-plugins
```

Then delete the `modulator` folder in the `plugins` folder of your Hermes profile, copy the new one as in [Install](#install), and run `hermes gateway stop`. The settings stay, because they are in the Hermes config.

## Turn off or remove

`hermes plugins disable modulator` turns the plugin off for the profile.

```sh
hermes plugins remove modulator
```

Records of earlier sessions stay in the [state folder](../cli-and-configuration.md#local-storage-and-privacy) until you delete them.

## How the adapter works

The [Hermes plugin](../../src/adapters/hermes/) runs the same Node.js engine, rule packs and project trust checks as the other Modulator adapters. It uses the Hermes plugin SDK (`hermes_sdk`) to pass local session events to one Node process for each project. Hermes keeps its own model and provider settings. The plugin sends no model requests itself.

## Behavior

- The default `chat` role stays completely dormant until you invoke `/modulator:build` (or configure `role: build`). `build` turns on workspace facts, tool recovery, output compaction, finish checks such as requesting a typecheck after TypeScript changes, and review of the finished change.
- The plugin maps `terminal`, `read_file`, `write_file`, `patch` and `search_files` to Modulator's shell and file tools. It leaves tool arguments alone. It keeps the exit status and error fields when shortening output. A JSON receipt can carry a separate `modulator_note`.
- Project context is added to your first message, and again after Hermes compacts the conversation. Hermes keeps it in the history, so later messages do not repeat it.
- A check counts only for the folder it ran in. The plugin follows the `workdir` argument and an earlier `cd`, so a typecheck in another project does not clear this one. A command that Hermes refused, interrupted, timed out or moved to the background counts as neither passed nor failed. Run it again in the foreground to clear an open check.
- **Finish checks are limited.** Hermes calls `pre_verify` after a turn with recorded file edits and limits how often a plugin can request another turn. A shell-only change can escape this check. A continuation uses the current Hermes session and can incur normal provider charges. There is no second look or witness check in the session. To let another model test the uncommitted changes after a build, run `modulator witness --spec spec.md --model provider/model`. It needs Pi installed, and the provider bills the requests. See [options and exit codes](../cli-and-configuration.md#standalone-witness-check-modulator-witness).
- The plugin skips remote backends and hooks with no session ID or local workspace. It keeps each session's obligations in memory until reset, finalization or bridge exit. If `node` is missing or too old, or the bridge stops, the work continues without checks, and one line for each session says so and how to correct it. An invalid setting still blocks tool calls with the reason until you correct it or set `mode` to `off`. Sessions in the same project share one bridge, which handles their calls one at a time. Use your normal sandbox and tool approval settings.
- If Hermes reloads its plugins, open checks and reviews of running sessions are lost. A new profile does this once, when Hermes installs its default plugins.

## Review of a build

In a build in `active` mode, `fresh-self-review` starts up to two reviews per session when the agent finishes with changes that were not reviewed. A session that you close and resume can get another review. It does not run for [frontier models](../../packs/universal/README.md).

1. The plugin copies the project as it is at that moment and asks the agent to call the `modulator_review` tool. Files that Git ignores are not copied. While the review is open, other tool calls are refused.
2. The tool runs a Hermes subagent and returns its findings. The subagent uses the model, provider and credentials of the session, or the ones under `delegation` in your Hermes config. Your provider bills it, and it receives your messages and the change.
3. The agent fixes each finding, or rejects it with your words or a source line as evidence. A repair or a later edit after a pass can trigger the second review.

The reviewer can only read files in the copy. The plugin refuses its other tool calls, including writes and reads outside the copy. The copy is deleted when the review ends or the gateway stops. If the gateway is killed, a copy can stay in `scratch/reviews` under the state folder, and you can delete it.

A review can take 6 minutes, because Hermes ends a tool call after 7 minutes by default. If it fails, takes too long or gives no valid answer, the build can finish. The agent is told to say that the changes were not reviewed, and Hermes' log gets a warning. A new message from you cancels an open review. If the agent does not call the tool, for example because the `modulator` toolset is off, the build continues without a review after a reminder. Hermes keeps its list of available tools for 30 seconds, so a build that ends sooner than that after `/modulator:build` can miss its review.

To turn the review off, add `fresh-self-review` to `disabled_rules` in the project config or to the `disable_rules` setting.

## Settings

Set these in Hermes with `hermes config set plugins.entries.modulator.settings.<name> <value>`, then restart the gateway with `hermes gateway stop`. `hermes plugins config modulator` lists them:

| Setting | Values |
| --- | --- |
| `mode` | `active`, `silent` or `off` |
| `role` | `chat` or `build` |
| `stack`, `opinions` | Comma-separated packs |
| `notices` | `true` or `false` |
| `disable_rules` | Comma-separated rule IDs |
| `state_dir` | A folder outside your projects |

Prefer `hermes config set`, `modulator config set`, or `.modulator/config.json` for configuration. Optional environment-variable overrides (`MODULATOR_MODE`, `MODULATOR_ROLE`, `MODULATOR_STATE_DIR`) exist for CI or scripts, and apply only when set for the command that started the gateway (they have no effect on an already-running gateway). `modulator explain` reads the user config and the project config, not the Hermes settings. Silent mode records decisions without changing messages or tool calls. Keep state, stored outputs and the trust store outside the project.

The checkout's [project config and team pack](../cli-and-configuration.md) apply. Approve team packs through the usual trust workflow. The plugin cannot prompt for trust. Use `modulator explain --adapter hermes` to see which rules are active and why any were skipped.

## Verification

Run `node --test test/hermes-adapter.test.mjs` from the Modulator checkout. The Python hook tests require `python3` and use a stand-in for the Hermes SDK. Local checks ran the `hermes` v1.1.1 command and its gateway with a mock model on the same computer. They covered a passed review, a repair, a rejected finding, a reviewer that tried to write and read outside its copy, an invalid answer, an agent that ignored the request, an interrupted review and several sessions at once. Earlier checks of the same version covered project context across two turns, blocked writes, output storage and a typecheck reminder. A few small tasks with `tencent/hy4.1-flash` confirmed that a real model can complete the review steps. They do not show how well a model reviews. Compaction is tested through the plugin's hooks, not in a live Hermes session. These checks used a local terminal backend.
