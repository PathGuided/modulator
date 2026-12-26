# Hermes Agent

The [Hermes plugin](../../src/adapters/hermes/) runs the same Node.js engine, rule packs and project trust checks as the other Modulator adapters. It uses Python's standard library to pass local session events to one Node process. Hermes keeps its own model and provider settings. The plugin makes no model requests.

## Setup

Use Hermes Agent v1.1.1 and Node.js 22.19 or later on your `PATH`. From a permanent Modulator checkout, link the plugin into the Hermes profile you use. Keep the link in place so updates to the checkout update the plugin too.

```sh
plugins="${HERMES_HOME:-$HOME/.hermes}/plugins"
mkdir -p "$plugins"
ln -s "$PWD/src/adapters/hermes" "$plugins/modulator"
hermes plugins enable modulator
```

Alternatively, `modulator init --dry-run` prints the link command for the installed package when it finds `hermes`. Run the setup commands once. Start a new Hermes session in the project you want to work on.

```sh
modulator explain --adapter hermes
HERMES_MODULATOR_ROLE=build hermes
```

Use `hermes plugins disable modulator` to turn the plugin off for the profile. To skip it just once, start with `HERMES_MODULATOR_MODE=off hermes`.

## Behavior

- The default `chat` role can supply project context, block a broad search and shorten large results. `build` adds checks such as requesting a typecheck after TypeScript changes.
- The plugin maps `terminal`, `read_file`, `write_file`, `patch` and `search_files` to Modulator's shell and file tools. It leaves tool arguments alone. It keeps the exit status and error fields when shortening output. A JSON receipt can carry a separate `modulator_note`.
- Project context is added to your first message, and again after Hermes compacts the conversation. Hermes keeps it in the history, so later messages do not repeat it.
- A check counts only for the folder it ran in. The plugin follows the `workdir` argument and an earlier `cd`, so a typecheck in another project does not clear this one. A command that Hermes refused, interrupted, timed out or moved to the background counts as neither passed nor failed. Run it again in the foreground to clear an open check.
- **Finish checks are limited.** Hermes calls `pre_verify` after a turn with recorded file edits and limits how often a plugin can request another turn. A shell-only change can escape this check. A continuation uses the current Hermes session and can incur normal provider charges. There is no isolated review, second look or witness check in the session. To let another model test the uncommitted changes after a build, run `modulator witness --spec spec.md --model provider/model`. It needs Pi on `PATH`, and the provider bills the requests. See [options and exit codes](../cli-and-configuration.md#standalone-witness-check-modulator-witness).
- The plugin skips remote backends and hooks with no session ID or local workspace. It keeps each session's obligations in memory until reset, finalization or bridge exit. If the bridge cannot respond, for example because `node` is not on `PATH`, active mode blocks every tool call and reports the failure. Start with `HERMES_MODULATOR_MODE=off` to work without it. All sessions of one Hermes process share one bridge, which handles their calls one at a time. Use your normal sandbox and tool approval settings.

## Settings

`HERMES_MODULATOR_*` overrides the corresponding `MODULATOR_*` setting. Use `MODE` (`active`, `silent` or `off`), `ROLE` (`chat` or `build`), `STACK`, `OPINIONS`, `DISABLE_RULES` and `STATE_DIR`. Silent mode records decisions without changing messages or tool calls. Keep state, stored outputs and the trust store outside the project.

The checkout's [project config and team pack](../cli-and-configuration.md) apply. Approve team packs through the usual trust workflow. The plugin cannot prompt for trust. Use `modulator explain --adapter hermes` to see which rules are active and why any were skipped.

## Verification

Run `node --test test/hermes-adapter.test.mjs` from the Modulator checkout. The Python hook test requires `python3`. Local checks with Hermes Agent v1.1.1 and a loopback mock model exercised project context across two turns, blocked writes, output storage, reminders and a post-edit continuation that ended only after a typecheck in the project. Compaction and subagent cleanup are tested through the plugin's hooks, not in a live Hermes session. These checks used a local terminal backend.
