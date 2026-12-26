# Kilo Code Adapter

The adapter in [`src/adapters/kilo/`](../../src/adapters/kilo/index.mjs) runs the Modulator engine as a plugin of the [Kilo Code CLI](https://kilo.ai/docs/code-with-ai/platforms/cli) (`kilo`). It has no npm dependencies. It is verified on Kilo Code `7.11.3` in `kilo run`.

The Kilo Code CLI is built on OpenCode 1.x and keeps its plugin interface. The adapter therefore runs the code of the [OpenCode adapter](./opencode-adapter.md) with its own name and environment variables. Everything that guide says about OpenCode 1.x applies here, except the names below.

| | OpenCode 1.x | Kilo Code |
| --- | --- | --- |
| Plugin file | `src/adapters/opencode/plugin.mjs` | `src/adapters/kilo/plugin.mjs` |
| Config file | `opencode.json` | `kilo.json` or `kilo.jsonc` |
| Variables | `OPENCODE_MODULATOR_*` | `KILO_MODULATOR_*` |
| Adapter name in the CLI | `opencode` | `kilo` |

## Setup

Add the plugin to `kilo.json` in the project, or to `~/.config/kilo/kilo.json` for every project:

```json
{
  "plugin": ["file:///absolute/path/to/modulator/src/adapters/kilo/plugin.mjs"]
}
```

Then start a build:

```bash
MODULATOR_ROLE=build kilo run "Implement the change in SPEC.md."
```

`modulator init` prints both steps with the path of your installation when `kilo` is on `PATH`.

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
