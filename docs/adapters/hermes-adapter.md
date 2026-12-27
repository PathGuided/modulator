# Hermes Agent

The [Hermes plugin](../../src/adapters/hermes/) runs the same Node.js engine, rule packs and project trust checks as the other Modulator adapters. It uses the Hermes plugin SDK (`hermes_sdk`) to pass local session events to one Node process for each project. Hermes keeps its own model and provider settings. The plugin sends no model requests itself, but in a build it can start one [review](#review-of-a-build) as a Hermes subagent.

## Setup

Use Hermes Agent v1.1.1 or later, and Node.js 22.19 or later on your `PATH`. From a permanent Modulator checkout, link the plugin into the Hermes profile you use. Keep the link in place so updates to the checkout update the plugin too.

```sh
plugins="${HERMES_HOME:-$HOME/.hermes}/plugins"
mkdir -p "$plugins"
ln -s "$PWD/src/adapters/hermes" "$plugins/modulator"
hermes plugins enable modulator
```

Alternatively, `modulator init --dry-run` prints the link command for the installed package when it finds `hermes`. Run the setup commands once. Start a new Hermes session in the project you want to work on.

In the session, write a spec and then build it:

```text
/modulator:spec <goal>
/modulator:build spec.md
```

The build command turns the finish checks on for that session. To turn them on for every session, set the role:

```sh
hermes config set plugins.entries.modulator.settings.role build
hermes gateway stop
hermes
```

Hermes runs its sessions in a background gateway that reads these settings when it starts. `hermes gateway stop` asks before it interrupts work in progress, and the next `hermes` starts a new gateway. If you installed the gateway as a service, use `hermes gateway restart` instead.

Use `hermes plugins disable modulator` to turn the plugin off for the profile.

## Commands

| Command | Effect |
| --- | --- |
| `/modulator:spec <goal>` | Starts a turn that writes `spec.md`. |
| `/modulator:build <spec.md>` | Turns the `build` role on for this session and starts the build. Edits from before the command do not open a check and are not part of the review. The reviewer gets the spec. |
| `/modulator:review [spec.md]` | Starts a turn that reviews changes against a spec. |
| `/modulator status`, `/modulator summary` | Show the role, the spec and what Modulator did in this session. |
| `/modulator off` | Turns Modulator off for this session. `/modulator:build` turns it on again. |

Only you can start the three workflow commands. The plugin leaves them out of the model's list of skills.

## Activity lines

In a local session, Hermes shows one line each time Modulator acts:

```text
Modulator · blocked a search outside the project
Modulator · finish held: typecheck has not passed since the last edit
```

The classic terminal interface prints the lines together at the end of the turn. `hermes --tui` shows only the last line of a turn, shortened, in its status bar. `/modulator summary` lists what Modulator did in both. The lines are notifications, and Hermes does not send them to the model. In a messaging chat the model can read earlier messages, so the plugin shows no lines there. `hermes chat -Q` shows none. Set `notices` to `false`, or `MODULATOR_NOTICES=off`, to hide them. Silent mode has none.

## Behavior

- The default `chat` role can supply project context, block a broad search and shorten large results. `build` adds checks such as requesting a typecheck after TypeScript changes, and a review of the finished change.
- The plugin maps `terminal`, `read_file`, `write_file`, `patch` and `search_files` to Modulator's shell and file tools. It leaves tool arguments alone. It keeps the exit status and error fields when shortening output. A JSON receipt can carry a separate `modulator_note`.
- Project context is added to your first message, and again after Hermes compacts the conversation. Hermes keeps it in the history, so later messages do not repeat it.
- A check counts only for the folder it ran in. The plugin follows the `workdir` argument and an earlier `cd`, so a typecheck in another project does not clear this one. A command that Hermes refused, interrupted, timed out or moved to the background counts as neither passed nor failed. Run it again in the foreground to clear an open check.
- **Finish checks are limited.** Hermes calls `pre_verify` after a turn with recorded file edits and limits how often a plugin can request another turn. A shell-only change can escape this check. A continuation uses the current Hermes session and can incur normal provider charges. There is no second look or witness check in the session. To let another model test the uncommitted changes after a build, run `modulator witness --spec spec.md --model provider/model`. It needs Pi on `PATH`, and the provider bills the requests. See [options and exit codes](../cli-and-configuration.md#standalone-witness-check-modulator-witness).
- The plugin skips remote backends and hooks with no session ID or local workspace. It keeps each session's obligations in memory until reset, finalization or bridge exit. If `node` is missing or too old, or the bridge stops, the work continues without checks, and one line for each session says so and how to correct it. An invalid setting still blocks tool calls with the reason until you correct it or set `mode` to `off`. Sessions in the same project share one bridge, which handles their calls one at a time. Use your normal sandbox and tool approval settings.
- If Hermes reloads its plugins, open checks and reviews of running sessions are lost. A new profile does this once, when Hermes installs its default plugins.

## Review of a build

In a build in `active` mode, `fresh-self-review` starts at most one review per session when the agent finishes with changes that were not reviewed. A session that you close and resume can get another review. It does not run for [frontier models](../../packs/universal/README.md).

1. The plugin copies the project as it is at that moment and asks the agent to call the `modulator_review` tool. Files that Git ignores are not copied. While the review is open, other tool calls are refused.
2. The tool runs a Hermes subagent and returns its findings. The subagent uses the model, provider and credentials of the session, or the ones under `delegation` in your Hermes config. Your provider bills it, and it receives your messages and the change.
3. The agent fixes each finding, or rejects it with your words or a source line as evidence. The repair is not reviewed again.

The reviewer can only read files in the copy. The plugin refuses its other tool calls, including writes and reads outside the copy. The copy is deleted when the review ends or the gateway stops. If the gateway is killed, a copy can stay in `scratch/reviews` under the state folder, and you can delete it.

A review can take 6 minutes, because Hermes ends a tool call after 7 minutes by default. If it fails, takes too long or gives no valid answer, the build can finish. The agent is told to say that the changes were not reviewed, and Hermes' log gets a warning. A new message from you cancels an open review. If the agent does not call the tool, for example because the `modulator` toolset is off, the build continues without a review after a reminder. Hermes keeps its list of available tools for 30 seconds, so a build that ends sooner than that after `/modulator:build` can miss its review.

To turn the review off, add `fresh-self-review` to `disabled_rules` in the project config or to the `disable_rules` setting.

## Settings

Set these in Hermes with `hermes config set plugins.entries.modulator.settings.<name> <value>`, then restart the gateway as in [Setup](#setup). `hermes plugins config modulator` lists them:

| Setting | Environment variable | Values |
| --- | --- | --- |
| `mode` | `HERMES_MODULATOR_MODE` | `active`, `silent` or `off` |
| `role` | `HERMES_MODULATOR_ROLE` | `chat` or `build` |
| `stack`, `opinions` | `HERMES_MODULATOR_STACK`, `HERMES_MODULATOR_OPINIONS` | Comma-separated packs |
| `notices` | `MODULATOR_NOTICES` | `true` or `false` (`off` in the variable) |
| `disable_rules` | `HERMES_MODULATOR_DISABLE_RULES` | Comma-separated rule IDs |
| `state_dir` | `HERMES_MODULATOR_STATE_DIR` | A folder outside your projects |

An environment variable, or its shared `MODULATOR_*` form, replaces the Hermes setting. It counts only when it was set for the command that started the gateway, so `HERMES_MODULATOR_ROLE=build hermes` has no effect while a gateway is running. `modulator explain` reads the variables and the project config, not the Hermes settings. Silent mode records decisions without changing messages or tool calls. Keep state, stored outputs and the trust store outside the project.

The checkout's [project config and team pack](../cli-and-configuration.md) apply. Approve team packs through the usual trust workflow. The plugin cannot prompt for trust. Use `modulator explain --adapter hermes` to see which rules are active and why any were skipped.

## Verification

Run `node --test test/hermes-adapter.test.mjs` from the Modulator checkout. The Python hook tests require `python3` and use a stand-in for the Hermes SDK. Local checks ran the `hermes` v1.1.1 command and its gateway with a mock model on the same computer. They covered a passed review, a repair, a rejected finding, a reviewer that tried to write and read outside its copy, an invalid answer, an agent that ignored the request, an interrupted review and several sessions at once. Earlier checks of the same version covered project context across two turns, blocked writes, output storage and a typecheck reminder. A few small tasks with `tencent/hy4.1-flash` confirmed that a real model can complete the review steps. They do not show how well a model reviews. Compaction is tested through the plugin's hooks, not in a live Hermes session. These checks used a local terminal backend.
