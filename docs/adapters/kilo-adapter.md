# Kilo Code Adapter

The adapter in [`src/adapters/kilo/`](../../src/adapters/kilo/index.mjs) runs the Modulator engine as a plugin of the [Kilo Code CLI](https://kilo.ai/docs/code-with-ai/platforms/cli) (`kilo`). It has no npm dependencies. It is verified on Kilo Code `7.11.3` in `kilo run` and in the terminal UI.

The Kilo Code CLI is built on OpenCode 1.x and keeps its plugin interface. The adapter therefore runs the code of the [OpenCode adapter](./opencode-adapter.md) with its own name and environment variables. Everything that guide says about OpenCode 1.x applies here, except the names below.

| | OpenCode 1.x | Kilo Code |
| --- | --- | --- |
| Plugin file | `src/adapters/opencode/plugin.mjs` | `src/adapters/kilo/plugin.mjs` |
| Config file | `opencode.json` | `kilo.json` or `kilo.jsonc` |
| Variables | `OPENCODE_MODULATOR_*` | `KILO_MODULATOR_*` |
| Adapter name in the CLI | `opencode` | `kilo` |

## Setup

Install the plugin for every project:

```bash
kilo plugin "git:github.com/PathGuided/modulator#src/adapters/kilo" --global
```

From a checkout, use the folder: `kilo plugin /path/to/modulator/src/adapters/kilo --global`. You can also add the file to `plugin` in `kilo.json` yourself:

```json
{
  "plugin": ["file:///absolute/path/to/modulator/src/adapters/kilo/plugin.mjs"]
}
```

In Kilo Code, use `/modulator-spec <goal>`, `/modulator-build <spec.md or task>` and `/modulator-review <spec.md> <git range>`. They work as in [OpenCode 1.x](./opencode-adapter.md#install-and-build-a-spec): the build command turns on the `build` role for that session, but Kilo Code cannot hold a finish. The terminal UI also shows [the same lines](./opencode-adapter.md#lines-in-the-terminal-ui).

Without the terminal UI:

```bash
kilo run --command modulator-build SPEC.md
```

`MODULATOR_ROLE=build` still turns on the role for every session.

To remove the plugin, delete its entry from `plugin` in `~/.config/kilo/`, in `opencode.json` or `kilo.json`.

`modulator init` prints the file entry and a build command with the path of your installation when `kilo` is on `PATH`.

**Load one Modulator plugin.** Kilo Code also reads `opencode.json`. If that file already loads the OpenCode plugin, a second entry in `kilo.json` runs every rule twice. Keep one of them for each project.

## What it can do

The adapter declares `tell` and `refuse_call` (`2/7`):

- The model gets the workspace facts at the start, and reminders with the results of its tool calls, also after a failed call.
- A call that a rule refuses does not run. The model gets the reason.

Kilo Code has no hook that can hold a finish, and the adapter does not rewrite output or start a review. Bundled rules that need these are off, and the plugin names them when it starts. If you name a stack that has a finish check, the plugin [stops the session](./README.md#how-activation-fails-closed) and prints the `KILO_MODULATOR_DISABLE_RULES` value that corrects it. After a build, run [`modulator witness`](../cli-and-configuration.md) for a check by another model.

Run `modulator explain --adapter kilo` to see the rules that are on.

## Not verified

The Kilo Code extensions for VS Code and JetBrains are not verified.

## Tests

```bash
node --test test/kilo-adapter.test.mjs test/opencode-adapter.test.mjs
```
