# Modulator for Codex

Modulator is for implementing a spec. You write down what should change, start the build with one command, and Modulator checks the work while Codex does it. For example, it holds a finish while the typecheck has not passed since the last edit.

**Contents**
- [Install](#install)
- [Work from a spec](#work-from-a-spec)
- [What you see](#what-you-see)
- [Cost](#cost)
- [Build without a spec](#build-without-a-spec)
- [Update](#update)
- [Turn off or remove](#turn-off-or-remove)
- [Set up without the plugin](#set-up-without-the-plugin)
- [How the adapter works](#how-the-adapter-works)
- [Capabilities](#capabilities)
- [Commands and edits](#commands-and-edits)
- [Isolated review and second look](#isolated-review-and-second-look)
- [Configuration](#configuration)
- [Limits on held finishes](#limits-on-held-finishes)
- [Storage](#storage)
- [What is verified](#what-is-verified)

## Install

You need Node.js 22.19 or later on your `PATH`.

No plugin is published yet. Build it from a checkout of Modulator, into a new folder:

```sh
git clone https://github.com/PathGuided/modulator.git
node modulator/scripts/build-plugin.mjs ~/modulator-plugins
```

Then install it in Codex:

```sh
codex plugin marketplace add ~/modulator-plugins
codex plugin add modulator@pathguided
```

**Trust the hooks.** At the next start, Codex asks you to review them. Until you trust them, `$modulator:build` runs without checks, and `codex exec` skips them without a message. Codex asks again after each update. An update also stops the hooks of open sessions with the message `plugin contents changed; hook approval required`, so start a new session after it.

If you added Modulator's hooks to a Codex configuration file earlier, remove those entries first, or both run.

Until you start a build, a session has only the safety and recovery rules.

The install and the commands were tried on macOS and Linux, not on Windows. [What Modulator reads, stores, blocks and sends](../../SECURITY.md#what-modulator-can-do-on-your-machine) is the same in every agent.

## Work from a spec

**1. Write the spec.** Name the goal. The agent reads your code and writes `spec.md`, and is told to change no other file.

```text
$modulator:spec Add rate-limit headers to /api/search
```

The spec goes to `.modulator/specs/<name>/spec.md`, or to the `.md` path that you name in the request.

**2. Read the spec and correct it.** The build follows this file, so a wrong requirement is cheaper to fix now than after the build. See [an example, and what to check](../spec-workflow.md).

**3. Build it.** This command turns the checks on for the session.

```text
$modulator:build .modulator/specs/add-rate-limit-headers/spec.md
```

Which checks run depends on your project. In a TypeScript project, for example, a typecheck has to pass after the last edit. Modulator [detects the stack](../cli-and-configuration.md#automatic-stack-packs) by itself. Edits from before the command do not open a check.

**4. Review it, if you want to.** The agent reviews the uncommitted changes against the spec. For changes that you already committed, add the Git range, such as `main..HEAD`.

```text
$modulator:review .modulator/specs/add-rate-limit-headers/spec.md
```

## What you see

When Modulator does something, one short line in the chat says what. There is nothing to confirm, and the model does not get the lines. This is from a session with a scripted model, shortened:

```text
› $modulator:build spec.md
↳ Hook · Modulator · checks are on. A finish is held until they pass
• Edited app.py (+1 -1)
↳ Hook · Modulator · reminder: the tests have not passed since the last edit
• done
• Blocked by hook
  └ Modulator · finish held: the tests have not passed since the last edit
$ pytest
1 passed
• done now
↳ Hook · Modulator · checks passed, finish allowed
```

To hide the lines, set `MODULATOR_NOTICES=off`, or run `modulator config set notices off` to save the choice. The checks stay on.

`modulator summary` lists what Modulator did in the last session.

## Cost

A held finish makes the model continue, which uses your plan or API credit like any other turn. No other model runs until you choose one: see [the review and second look](#isolated-review-and-second-look).

## Build without a spec

`modulator config set role build` turns the checks on in every session, also without a build command. For one session, start Codex with `CODEX_MODULATOR_ROLE=build codex`.

## Update

Close the open sessions first, because they use the files that you replace.

```sh
git -C modulator pull
rm -rf ~/modulator-plugins
node modulator/scripts/build-plugin.mjs ~/modulator-plugins
```

Then install it again, start a new session, and trust the hooks again:

```sh
codex plugin add modulator@pathguided
```

## Turn off or remove

`MODULATOR_MODE=off codex` turns Modulator off for one session.

```sh
codex plugin remove modulator@pathguided
```

Records of earlier sessions stay in the [state folder](../cli-and-configuration.md#local-storage-and-privacy) until you delete them.

## Set up without the plugin

Codex can also take the hooks from the command line, for one session at a time. This setup has no `$modulator:` commands, so it sets the role:

```sh
node -e 'import("file:///path/to/modulator/src/adapters/codex/index.mjs").then(m => console.log(m.buildCodexHooks()))' > "$HOME/modulator-codex.toml"
CODEX_MODULATOR_ROLE=build codex -c "hooks=$(cat "$HOME/modulator-codex.toml")"
```

Codex asks you to trust these hooks too. Two other places do not work as well in Codex 0.180:

- **A profile** (`codex -p`): `codex exec` runs its hooks, but the terminal UI ignores them.
- **`~/.codex/hooks.json`**: Codex then runs in a shared background server. Whether that server sees the variables of your shell, such as the role, is not verified.

## How the adapter works

The adapter in [`src/adapters/codex/`](../../src/adapters/codex/index.mjs) runs the Modulator engine from Codex's [lifecycle hooks](https://developers.openai.com/codex/hooks). Codex starts [`hook.mjs`](../../src/adapters/codex/hook.mjs) once per event. The adapter translates the event and uses the hook code of the [Claude Code adapter](./claude-code-adapter.md). It has no other dependencies.

## Capabilities

| Flag | Value | Mechanism |
| --- | --- | --- |
| `tell` | `true` | `additionalContext` on `SessionStart`, `PreToolUse` and `PostToolUse` |
| `refuse_call` | `true` | `PreToolUse` with `permissionDecision: "deny"` and the reason |
| `refuse_finish` | `true`, except in a session [without a session file](#exit-codes) | `Stop` with `decision: "block"` and the reason |
| `isolated_review` | `false`, or `true` when a [reviewer is set](#isolated-review-and-second-look) | A separate reviewer process in a copy of the workspace |
| `change_input` | `false` | Not implemented |
| `change_output` | `false` | Not implemented |
| `cancel_observation` | `false` | Not implemented |

If a team rule or a stack you name needs a capability that is `false`, or a setting is invalid, Modulator shows the reason at the start, blocks prompts and denies the calls it observes until you correct it.

The adapter turns these bundled rules off itself:

- `limit-root-search-time`, `limit-test-time` and `limit-command-time`: Codex returns to the model while a command still runs, after 10 seconds by default.
- `offload-large-output` and `shell-output-compact`: Codex already limits command output.
- `batch-calls`: hooks do not show which calls ran in one batch.
- `use-edit-tools`: Codex gives some models no edit tool.

## Commands and edits

The adapter observes shell commands and `apply_patch`, also when a command runs `apply_patch`. It does not observe other tools, such as MCP tools. File checks compare the files themselves, so they also notice what another tool or a script changed.

Each file of a patch counts as its own edit, so a rule about a path also applies to the second file. A refusal stops the whole patch. Codex sends no result for a patch that does not apply, so such a patch opens no check, and `edit-mismatch` never fires for it.

### Exit codes

Codex hooks do not report the exit code of a command. The adapter reads it from the session file that the hook names in `transcript_path`. Codex [does not promise to keep the format](https://developers.openai.com/codex/hooks) of that file:

- **If the exit code is missing**, the command does not count as a passed check, and Modulator says so once. A finish can then be held although the check passed, within the [limits below](#limits-on-held-finishes).
- **With `codex exec --ephemeral`** there is no session file. The bundled finish checks are then off, and the start message names them.

## Isolated review and second look

Reviews are off by default because each one starts a model and costs money or quota. To review each build, and then review it again with a second model:

```sh
CODEX_MODULATOR_ROLE=build CODEX_MODULATOR_REVIEW_CMD=codex CODEX_MODULATOR_SECOND_LOOK=claude:opus \
  codex -c "hooks=$(cat "$HOME/modulator-codex.toml")"
```

If you saved `modulator-codex.toml` before Modulator could review in Codex, run the first setup command again and trust the hooks again. The old file stops a finish check after 60 seconds, which is too short for a review.

Reviews work [as in Claude Code](./claude-code-adapter.md#isolated-review-and-second-look): the reviewer gets a copy of the workspace, the diff, your messages and the spec if you set one. Findings hold the finish once. A review that gives no verdict never counts as a pass, and a message says so.

`codex` runs as `codex exec` in a read-only sandbox, without hooks, MCP servers, apps, plugins, web search, project instructions or a saved session. It keeps the model provider in your Codex settings. The sandbox stops writes and network access, but its commands can read other files on your computer.

In a session [without a session file](#exit-codes), no review runs, because its findings could not hold the finish.

There is no witness check inside a Codex session. After a build, you can run [`modulator witness`](../cli-and-configuration.md#standalone-witness-check-modulator-witness).

## Configuration

A `CODEX_MODULATOR_*` variable replaces the shared `MODULATOR_*` one. Set them in the shell that starts Codex.

| Variable | Values | Default | Effect |
| --- | --- | --- | --- |
| `CODEX_MODULATOR_ROLE` / `MODULATOR_ROLE` | `chat`, `build` | `chat` | `chat` keeps only safety and recovery rules. `build` adds the finish checks |
| `CODEX_MODULATOR_AUTO_BUILD` | `1` | off | Changes a `chat` session to `build` at its first successful edit inside the project |
| `CODEX_MODULATOR_MODE` / `MODULATOR_MODE` | `active`, `silent`, `off` | `.modulator/config.json`, else `active` | `silent` records what the rules would do and changes nothing. `off` does nothing |
| `CODEX_MODULATOR_STACK` / `MODULATOR_STACK` | Stack names, or `none` | detected | Loads the named stack packs |
| `CODEX_MODULATOR_OPINIONS` / `MODULATOR_OPINIONS` | Opinion pack names | none | Loads the named [opinion packs](../../packs/opinion/README.md) |
| `CODEX_MODULATOR_DISABLE_RULES` / `MODULATOR_DISABLE_RULES` | Rule IDs | none | Turns rules off, together with those in `.modulator/config.json` |
| `CODEX_MODULATOR_STATE_DIR` / `MODULATOR_STATE_DIR` | A folder outside the checkout | `$XDG_STATE_HOME/modulator`, else `~/.local/state/modulator` | Holds sessions, records and approvals |
| `CODEX_MODULATOR_MAX_FINISH_REFUSALS` | `0` to `8` | `3` | Most refused finishes in a row, and most finish checks that can refuse per session |
| `CODEX_MODULATOR_REVIEW_CMD` | A program, without arguments | none | Turns on the review with `codex`, `claude`, `pi` or your own program |
| `CODEX_MODULATOR_REVIEW_MODEL` | A model name | `review_model` in [your own config](../cli-and-configuration.md#your-own-config), else the session's model for `codex` | Turns on the review with this model |
| `CODEX_MODULATOR_SECOND_LOOK` | `<model>`, `codex:<model>`, `claude:<model>`, `pi:<model>` | `second_look_model` in your own config, else none | Turns on the second look with this model |
| `CODEX_MODULATOR_REVIEW_TIMEOUT_SECONDS` | `1` to `3600` | `240` | Time limit of each review. Codex stops the finish hook after 600 seconds |
| `CODEX_MODULATOR_SPEC` | A file, relative to the project | none | Gives reviewers the spec |

`modulator explain --adapter codex` shows the rules that apply.

## Limits on held finishes

An unchanged state is refused once. A second attempt without a change ends the turn, and a message names the checks that are still open. At most `CODEX_MODULATOR_MAX_FINISH_REFUSALS` finishes in a row are blocked. The hook always exits 0, and answers malformed input and internal errors with `{}`, which changes nothing.

## Storage

Nothing is written inside the checkout. `codex-sessions/` in the state folder holds one private JSON file per session, and `records/` holds the local records. [What they contain](./claude-code-adapter.md#storage) is the same as for Claude Code.

## What is verified

- [`test/codex-adapter.test.mjs`](../../test/codex-adapter.test.mjs) starts the real `hook.mjs` in Git checkouts with payloads in the format of Codex 0.180.0.
- Live `codex exec` 0.180.0 sessions on macOS with an open-weight model: a finish held until the type check passed, and a second change in a resumed session. In another session, which was stopped before the build was done, Codex compacted the conversation five times and the hooks kept running.
- A live `codex exec` build with a review by `codex` and the same open-weight model. The review ran after the type check and passed. Findings that hold a finish are covered only by the tests, with a stand-in reviewer.
- In the terminal UI of 0.180.0, against a local stand-in for the model: the hook review at the first start, remembered trust, the start message, and your own hooks next to these.
- The built plugin in the same terminal UI on Linux, also against a stand-in: install, hook review, `$modulator:build`, a held finish, its release after the tests passed, and an update during the session.

Not verified: a session with an OpenAI model, a review from the terminal UI, subagents, the desktop and IDE surfaces, and Windows.
