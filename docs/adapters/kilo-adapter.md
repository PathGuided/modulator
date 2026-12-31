# Modulator for Kilo Code

Modulator is for implementing a spec. You write down what should change, start the build with one command, and Modulator checks the work while Kilo Code does it. Kilo Code has no way to hold a finish, so Modulator gives reminders and refuses calls. After a build, look at the checks yourself.

**Contents**
- [Install](#install)
- [Work from a spec](#work-from-a-spec)
- [What you see](#what-you-see)
- [Cost](#cost)
- [Build without a spec](#build-without-a-spec)
- [Update](#update)
- [Turn off or remove](#turn-off-or-remove)
- [How the adapter works](#how-the-adapter-works)
- [What it can do](#what-it-can-do)
- [Not verified](#not-verified)
- [Tests](#tests)

## Install

You need Kilo Code CLI 7 and Node.js 22.19 or later.

```sh
kilo plugin "git:github.com/PathGuided/modulator#src/adapters/kilo" --global
```

**Load one Modulator plugin.** Kilo Code also reads `opencode.json`. If that file already loads the OpenCode plugin, a second entry in `kilo.json` runs every rule twice. Keep one of them for each project.

Until you start a build with `/modulator-build`, Modulator stays completely dormant in ordinary chat (zero rules, zero notices, zero records).

The install and the commands were tried on Linux, not on Windows. [What Modulator reads, stores, blocks and sends](../../SECURITY.md#what-modulator-can-do-on-your-machine) is the same in every agent.

## Work from a spec

**1. Write the spec.** Name the goal. The agent reads your code and writes `spec.md`, and is told to change no other file.

```text
/modulator-spec Add rate-limit headers to /api/search
```

The spec goes to `.modulator/specs/<name>/spec.md`, or to the `.md` path that you name in the request.

**2. Read the spec and correct it.** The build follows this file, so a wrong requirement is cheaper to fix now than after the build. See [an example, and what to check](../spec-workflow.md).

**3. Build it.** This command turns the `build` role on for the session.

```text
/modulator-build .modulator/specs/add-rate-limit-headers/spec.md
```

The session can end while a typecheck or a test still fails, so run them yourself before you commit.

**4. Review it, if you want to.** The agent reviews the uncommitted changes against the spec. For changes that you already committed, add the Git range, such as `main..HEAD`.

```text
/modulator-review .modulator/specs/add-rate-limit-headers/spec.md
```

Without the terminal UI:

```sh
kilo run --command modulator-build spec.md
```

## What you see

The terminal UI shows a short notification when Modulator does something, for example `Modulator · blocked a search outside the project`. There is nothing to confirm, and the model does not get the lines. To hide the lines, run `modulator config set notices off`. The rules stay on.

## Cost

Modulator starts no other model in Kilo Code and holds no finish, so it adds no requests. The build command and the reminders add text to your prompts.

## Build without a spec

The build command also takes a task in place of a spec. `modulator config set role build` turns the role on in every session.

## Update

Kilo Code keeps its saved copy, even if you repeat the install with `--force`. Delete the copy first:

```sh
rm -rf ~/.cache/kilo/packages/git/git_github.com_PathGuided_modulator_*
kilo plugin "git:github.com/PathGuided/modulator#src/adapters/kilo" --global --force
```

Restart Kilo Code after an update.

## Turn off or remove

By default (`role: chat`), Modulator stays dormant until you run `/modulator-build`. To disable Modulator in config, run `modulator config set mode off` (or set `"mode": "off"` in `.modulator/config.json`). To remove the plugin, delete its entry from `plugin` in `~/.config/kilo/`, in `opencode.json` or `kilo.json`.

Records of earlier sessions stay in the [state folder](../cli-and-configuration.md#local-storage-and-privacy) until you delete them.

## How the adapter works

The adapter in [`src/adapters/kilo/`](../../src/adapters/kilo/index.mjs) runs the Modulator engine as a plugin of the [Kilo Code CLI](https://kilo.ai/docs/code-with-ai/platforms/cli) (`kilo`). It has no npm dependencies. It is verified on Kilo Code `7.11.3` in `kilo run` and in the terminal UI.

The Kilo Code CLI is built on OpenCode 1.x and keeps its plugin interface. The adapter therefore runs the code of the [OpenCode adapter](./opencode-adapter.md) with its own name. Everything that guide says about OpenCode 1.x applies here, except the names below.

| | OpenCode 1.x | Kilo Code |
| --- | --- | --- |
| Plugin file | `src/adapters/opencode/plugin.mjs` | `src/adapters/kilo/plugin.mjs` |
| Config file | `opencode.json` | `kilo.json` or `kilo.jsonc` |
| Adapter name in the CLI | `opencode` | `kilo` |

From a checkout, install the folder: `kilo plugin /path/to/modulator/src/adapters/kilo --global`. You can also add the file to `plugin` in `kilo.json` yourself, as `"file:///absolute/path/to/modulator/src/adapters/kilo/plugin.mjs"`.

## What it can do

The adapter declares `tell` and `refuse_call` (`2/7`):

- The model gets the workspace facts at the start, and reminders with the results of its tool calls, also after a failed call.
- A call that a rule refuses does not run. The model gets the reason.

Kilo Code has no hook that can hold a finish, and the adapter does not rewrite output or start a review. Bundled rules that need these are off, and the plugin names them when it starts. That includes the finish check of a stack that you name. A team rule that needs one of these actions [stops the session](./README.md#how-activation-fails-closed), and the message names it. After a build, run [`modulator witness`](../cli-and-configuration.md) for a check by another model.

Run `modulator explain --adapter kilo` to see the rules that are on.

## Not verified

The Kilo Code extensions for VS Code and JetBrains are not verified.

## Tests

```bash
node --test test/kilo-adapter.test.mjs test/opencode-adapter.test.mjs
```
