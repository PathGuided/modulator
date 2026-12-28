# Modulator for Claude Code

Modulator is for implementing a spec. You write down what should change, start the build with one command, and Modulator checks the work while Claude Code does it. For example, it holds a finish while the typecheck has not passed since the last edit.

**Contents**
- [Install](#install)
- [Work from a spec](#work-from-a-spec)
- [What you see](#what-you-see)
- [Cost](#cost)
- [Build without a spec](#build-without-a-spec)
- [Update](#update)
- [Turn off or remove](#turn-off-or-remove)
- [Set up with a settings file](#set-up-with-a-settings-file)
- [How the adapter works](#how-the-adapter-works)
- [Capabilities](#capabilities)
- [Events and tools](#events-and-tools)
- [Configuration](#configuration)
- [Isolated review and second look](#isolated-review-and-second-look)
- [Witness check](#witness-check)
- [Loop safety](#loop-safety)
- [Storage](#storage)
- [What is verified](#what-is-verified)

## Install

You need Node.js 22.19 or later on your `PATH`.

No plugin is published yet. Build it from a checkout of Modulator, into a new folder:

```sh
git clone https://github.com/PathGuided/modulator.git
node modulator/scripts/build-plugin.mjs ~/modulator-plugins
```

Then install it in Claude Code:

```sh
claude plugin marketplace add ~/modulator-plugins
claude plugin install modulator@pathguided
```

**Keep `~/modulator-plugins`.** Claude Code runs the plugin from there. If the folder is gone, the checks stop, and Claude Code does not say so. `modulator doctor` does.

If you added Modulator's hooks to a settings file earlier, remove them first, or both run.

Until you start a build, a session has only the safety and recovery rules, such as help after a failed tool call.

The install and the commands were tried on macOS and Linux, not on Windows. [What Modulator reads, stores, blocks and sends](../../SECURITY.md#what-modulator-can-do-on-your-machine) is the same in every agent.

## Work from a spec

**1. Write the spec.** Name the goal. The agent reads your code and writes `spec.md`, and is told to change no other file.

```text
/modulator:spec Add rate-limit headers to /api/search
```

The spec goes to `.modulator/specs/<name>/spec.md`, or to the `.md` path that you name in the request.

**2. Read the spec and correct it.** The build follows this file, so a wrong requirement is cheaper to fix now than after the build. See [an example, and what to check](../spec-workflow.md).

**3. Build it.** This command turns the checks on for the session.

```text
/modulator:build .modulator/specs/add-rate-limit-headers/spec.md
```

Which checks run depends on your project. In a TypeScript project, for example, a typecheck has to pass after the last edit. Modulator [detects the stack](../cli-and-configuration.md#automatic-stack-packs) by itself. Edits from before the command do not open a check.

**4. Review it, if you want to.** The agent reviews the uncommitted changes against the spec. For changes that you already committed, add the Git range, such as `main..HEAD`.

```text
/modulator:review .modulator/specs/add-rate-limit-headers/spec.md
```

## What you see

When Modulator does something, one short line in the chat says what. There is nothing to confirm, and the model does not get the lines. This is from a session with a scripted model, shortened:

```text
❯ /modulator:build spec.md
  ⎿  UserPromptSubmit says: Modulator · checks are on. A finish is held until they pass
● Write(app.py)
  ⎿  PostToolUse:Write says: Modulator · reminder: the tests have not passed since the last edit
● done
  ⎿  Stop says: Modulator · finish held: the tests have not passed since the last edit
  ⎿  $ pytest
  ⎿  Stop says: Modulator · checks passed, finish allowed
```

To hide the lines, set `MODULATOR_NOTICES=off`, or run `modulator config set notices off` to save the choice. The checks stay on.

`modulator summary` lists what Modulator did in the last session.

## Cost

A held finish makes the model continue, which uses your plan or API credit like any other turn. No other model runs until you choose one: see [the review and second look](#isolated-review-and-second-look) and [the witness check](#witness-check).

## Build without a spec

`modulator config set role build` turns the checks on in every session, also without a build command. For one session, start Claude Code with `CLAUDE_MODULATOR_ROLE=build claude`.

## Update

Close the open sessions first, because they use the files that you replace.

```sh
git -C modulator pull
rm -rf ~/modulator-plugins
node modulator/scripts/build-plugin.mjs ~/modulator-plugins
```

There is no command to run in Claude Code. The next session uses the new files. `claude plugin update` finds nothing to update, because the plugin comes from a local folder.

## Turn off or remove

`MODULATOR_MODE=off claude` turns Modulator off for one session.

```sh
claude plugin uninstall modulator@pathguided
```

Records of earlier sessions stay in the [state folder](../cli-and-configuration.md#local-storage-and-privacy) until you delete them.

## Set up with a settings file

Without the plugin, the hooks can come from a settings file, for example in CI. This setup has no `/modulator:` commands, so it sets the role. Merge this into `.claude/settings.json` of your project, or into `~/.claude/settings.json` for all projects, or pass it with `claude --settings <file>`. Replace `/path/to/modulator` in all six places:

```json
{
  "env": { "CLAUDE_MODULATOR_ROLE": "build" },
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["/path/to/modulator/src/adapters/claude-code/hook.mjs"], "timeout": 60 }] }
    ],
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["/path/to/modulator/src/adapters/claude-code/hook.mjs"], "timeout": 60 }] }
    ],
    "PreToolUse": [
      { "matcher": "Bash|Read|Edit|MultiEdit|Write|Grep|Glob", "hooks": [{ "type": "command", "command": "node", "args": ["/path/to/modulator/src/adapters/claude-code/hook.mjs"], "timeout": 60 }] }
    ],
    "PostToolUse": [
      { "matcher": "Bash|Read|Edit|MultiEdit|Write|Grep|Glob", "hooks": [{ "type": "command", "command": "node", "args": ["/path/to/modulator/src/adapters/claude-code/hook.mjs"], "timeout": 60 }] }
    ],
    "PostToolUseFailure": [
      { "matcher": "Bash|Read|Edit|MultiEdit|Write|Grep|Glob", "hooks": [{ "type": "command", "command": "node", "args": ["/path/to/modulator/src/adapters/claude-code/hook.mjs"], "timeout": 60 }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node", "args": ["/path/to/modulator/src/adapters/claude-code/hook.mjs"], "timeout": 600 }] }
    ]
  }
}
```

Or print it with the path of your Modulator checkout filled in. Run this in that checkout:

```sh
node --input-type=module -e "
import { buildClaudeSettingsSnippet } from './src/adapters/claude-code/index.mjs';
console.log(JSON.stringify(buildClaudeSettingsSnippet({ role: 'build' }), null, 2));"
```

`buildClaudeSettingsSnippet({ hookPath, role, secondLook })` takes an absolute `hookPath`, `role` as `chat` or `build`, and the model of the [second look](#isolated-review-and-second-look).

Register all six events. Without `PostToolUseFailure`, Modulator never sees a failing command, because Claude Code sends every nonzero exit code there.

## How the adapter works

The adapter in [`src/adapters/claude-code/`](../../src/adapters/claude-code/index.mjs) runs the Modulator engine from Claude Code's [lifecycle hooks](https://code.claude.com/docs/en/hooks). Claude Code starts [`hook.mjs`](../../src/adapters/claude-code/hook.mjs) once per event, sends the event as JSON on stdin and reads the answer as JSON from stdout. The adapter uses only Node.js built-in modules.

## Capabilities

| Flag | Value | Mechanism |
| --- | --- | --- |
| `tell` | `true` | `additionalContext` on `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse` and `PostToolUseFailure` |
| `refuse_call` | `true` | `PreToolUse` with `permissionDecision: "deny"` and the reason |
| `refuse_finish` | `true` | `Stop` with `decision: "block"` and the reason |
| `isolated_review` | `true` only with a configured reviewer | A reviewer process in a frozen copy, started from `Stop` |
| `change_input` | `false` | Not implemented |
| `change_output` | `false` | Not implemented |
| `cancel_observation` | `false` | No hook reports that the user cancelled a turn |

Activation fails closed. If a team rule or a stack you name needs a capability that is `false`, or a setting is invalid, Modulator shows the reason at `SessionStart`, blocks prompts and denies the calls it observes until you correct it. The finish stays free.

The adapter turns these bundled rules off itself:

- `limit-root-search-time`, `limit-test-time` and `limit-command-time`: Claude Code already stops a foreground command after 2 minutes by default.
- `offload-large-output` and `shell-output-compact`: Claude Code already limits command output and stores the rest in a file.
- `batch-calls`: hooks do not show which calls ran in one batch.
- `fresh-self-review`: only while no reviewer is configured.

## Events and tools

| Event | What the adapter does |
| --- | --- |
| `SessionStart` | [Detects the stack](../cli-and-configuration.md#automatic-stack-packs), records the state of the checkout and adds the start text. [After a compaction](#after-a-compaction) it adds the same text again |
| `UserPromptSubmit` | Starts a new turn. With a configured reviewer or witness model, saves the prompt as the task for it |
| `PreToolUse` | Runs `tool_call` rules, such as `block-root-traversal`, and can deny the call |
| `PostToolUse`, `PostToolUseFailure` | Records edits, checks and errors, and adds reminders to the result |
| `Stop` | Holds the finish while a required check is open, then runs the configured reviews and the [witness check](#witness-check) |

`Bash`, `Read`, `Edit`, `MultiEdit`, `Write`, `Grep` and `Glob` map to `bash`, `read`, `edit`, `edit`, `write`, `grep` and `find`. Other tools, including `NotebookEdit`, PowerShell and MCP tools, are not observed. File checks compare the files themselves, so they also notice what another tool changed.

A command counts as a passed check only if Claude Code reports a normal end in the foreground. A background command, an interrupted one and one that ran outside the project prove nothing.

In a repository with several projects, [each edited project needs its own passing check](../project-checks.md). Passes from separate commands add up while the watched files stay the same. Reads, edits and writes can also bring [guidance for that file](../stack-signals.md).

`edit-mismatch` never fires: Claude Code rejects an edit whose text does not match before any hook runs. Calls of subagents count toward the session that started them.

### After a compaction

When Claude Code compacts a conversation, it [summarizes the text that hooks added earlier](https://code.claude.com/docs/en/context-window#what-survives-compaction) with everything else. The adapter then adds the start text again. Every other reminder can return once its rule applies again, also if the rule has a session limit or a cooldown.

Claude Code does not tell hooks which messages remain, so the adapter treats all earlier reminders as lost. If a compaction keeps recent messages, Claude can see a reminder twice. Open finish checks, refusal limits and the limit on reviews do not change, so a compaction never starts another review.

## Configuration

A `CLAUDE_MODULATOR_*` variable replaces the shared `MODULATOR_*` one. Set them in the `env` block of the settings file or in your shell.

| Variable | Values | Default | Effect |
| --- | --- | --- | --- |
| `CLAUDE_MODULATOR_ROLE` / `MODULATOR_ROLE` | `chat`, `build` | `chat` | `chat` keeps only safety and recovery rules, and never reviews. `build` adds the finish checks |
| `CLAUDE_MODULATOR_AUTO_BUILD` | `1` | off | Changes a `chat` session to `build` at its first successful edit inside the project |
| `CLAUDE_MODULATOR_MODE` / `MODULATOR_MODE` | `active`, `silent`, `off` | `.modulator/config.json`, else `active` | `silent` records what the rules would do and changes nothing. `off` does nothing |
| `CLAUDE_MODULATOR_STACK` / `MODULATOR_STACK` | Stack names, or `none` | detected | Loads the named stack packs |
| `CLAUDE_MODULATOR_OPINIONS` / `MODULATOR_OPINIONS` | Opinion pack names | none | Loads the named [opinion packs](../../packs/opinion/README.md) |
| `CLAUDE_MODULATOR_DISABLE_RULES` / `MODULATOR_DISABLE_RULES` | Rule IDs | none | Turns rules off, together with those in `.modulator/config.json` |
| `CLAUDE_MODULATOR_STATE_DIR` / `MODULATOR_STATE_DIR` | A folder outside the checkout | `$XDG_STATE_HOME/modulator`, else `~/.local/state/modulator` | Holds sessions, records and approvals |
| `CLAUDE_MODULATOR_MAX_FINISH_REFUSALS` | `0` to `8` | `3` | Most refused finishes in a row, and most finish checks that can refuse per session. `0` turns refusals and reviews off |
| `CLAUDE_MODULATOR_REVIEW_CMD` | A program, without arguments | none | Turns on the review with `claude`, `codex`, `pi` or your own program |
| `CLAUDE_MODULATOR_REVIEW_MODEL` | A model name | the session's model for `claude` | Turns on the review with this model |
| `CLAUDE_MODULATOR_SECOND_LOOK` | `<model>`, `claude:<model>`, `codex:<model>`, `pi:<model>` | none | Turns on the second look with this model |
| `CLAUDE_MODULATOR_SPEC` | A file, relative to the project | none | Gives reviewers the spec |
| `CLAUDE_MODULATOR_REVIEW_TIMEOUT_SECONDS` | `1` to `3600` | `240` | Time limit of each review |
| `CLAUDE_MODULATOR_WITNESS` / `MODULATOR_WITNESS` | One or two models, separated by a comma. `self` is the session's own model | `witness_models` in [your own config](#choose-the-models), else none | Turns on the [witness check](#witness-check). An empty value turns it off |
| `CLAUDE_MODULATOR_WITNESS_RUNNER` | `auto`, `pi`, `claude` | `auto` | The program that runs the witness models. `auto` uses Pi for `provider/model` names and `claude` for others |
| `CLAUDE_MODULATOR_WITNESS_TIMEOUT_MS` / `MODULATOR_WITNESS_TIMEOUT_MS` | Milliseconds | `600000` | Time limit for each witness model, within the time that the `Stop` hook has left |
| `CLAUDE_MODULATOR_STOP_TIMEOUT_SECONDS` | `60` to `86400` | `600` | Tells the witness check the `timeout` of your `Stop` hook |

If you raise the review time limit, also raise the `timeout` of the `Stop` hook. It must cover both reviews and the witness check. Set `CLAUDE_MODULATOR_STOP_TIMEOUT_SECONDS` to the same number.

`modulator explain --adapter claude-code` shows the rules that apply with the variables in your shell. It does not read the `env` block of a Claude Code settings file.

## Isolated review and second look

Reviews are off by default because each one starts a model and costs money or quota. To review each build with a second model as well:

```json
{
  "env": {
    "CLAUDE_MODULATOR_ROLE": "build",
    "CLAUDE_MODULATOR_REVIEW_MODEL": "sonnet",
    "CLAUDE_MODULATOR_SECOND_LOOK": "opus"
  }
}
```

When the finish checks are resolved and the session changed something, `Stop` copies the workspace to a folder outside the checkout and starts the reviewer there. The copy starts at the commit where the session began, so commits made during the session are reviewed too. The reviewer gets the diff, the spec if you set one, and your messages from this session. Without a spec it judges the change against those messages. Files are never changed in your checkout, and the copy is deleted afterwards.

When `/modulator:build` starts a build in a checkout that already has changes, the review compares against the files as they were when you ran the command. Modulator saves the baseline in private Git objects alongside the session file and deletes it with the session’s other state. If Git can no longer compare against this baseline, such as after the session switches to unrelated history, the hook reports that the review could not run.

- **Findings** block the finish once and go back to Claude, which checks and repairs them. The repair itself is not reviewed again by the same review.
- **The second look** runs after the first review passed, or after its findings were repaired. If a [witness check](#witness-check) replaces that review, the second look runs before the witness check. Each of the two runs at most once per session.
- **A missing program, a timeout or an answer without a verdict** never counts as a pass. The finish is allowed, and a message tells you that the change is not reviewed.

The program decides how the reviewer starts:

| Program | How it runs |
| --- | --- |
| `claude` | `claude -p` with only `Read`, `Grep` and `Glob`, and without hooks, MCP servers, project settings or a saved session |
| `codex` | `codex exec` in a read-only sandbox, and without hooks, MCP servers, apps, plugins, web search, project instructions or a saved session |
| `pi` | `pi --mode json -p` with only `read`, `grep`, `find` and `ls`, and without extensions or a saved session |
| Any other | Without arguments, in the copy. It reads the prompt from stdin, gets the model in `CLAUDE_MODULATOR_REVIEW_MODEL` and prints the verdict as JSON. You decide what it can access |

```json
{"verdict": "needs-fix", "findings": [{"severity": "blocking", "summary": "What is wrong", "file": "src/app.py", "line": 12, "evidence": "Why"}], "summary": "One sentence"}
```

`verdict` is `pass` or `needs-fix`. `severity` is `blocking`, `minor` or `advisory`. A pass with a blocking finding counts as `needs-fix`.

Reviews need a Git repository with at least one commit. If Git cannot read the changes at a finish, for example because the machine is very busy, Modulator tries once more. If that fails too, it allows the finish and tells you that the checks did not run.

## Witness check

One or two other models try to break the finished build. Each one works in a disposable copy of the project and writes up to three small probes. Modulator runs every probe again in a fresh copy and keeps only those that fail there. A probe that passes, or does not compile or load, is dropped. If none is left, Claude finishes without an interruption.

```json
{
  "env": {
    "CLAUDE_MODULATOR_ROLE": "build",
    "CLAUDE_MODULATOR_WITNESS": "openai/gpt-5,opus"
  }
}
```

The check runs in the `build` role and `active` mode, after the finish checks and any review, if the session changed something:

1. **A failing probe** blocks the finish. Claude gets the probe and its output as an observation to check against the task, and is told to leave correct code as it is.
2. **After a change**, the next finish runs the same frozen probes on the new code. What still fails blocks once more, and only once. When that check ends, a message names any probes that still fail.
3. **The second model** then checks the result without seeing the probes of the first. Each model searches once per session.

A model that fails, times out or gives no usable answer never blocks. The finish is allowed, and a message gives the reason. No search starts with less than three minutes left in the `Stop` hook.

The witness check replaces a `claude`, `codex` or `pi` review for which you set no `CLAUDE_MODULATOR_REVIEW_MODEL`. A review with its own model, your own review program and the second look still run first.

### Choose the models

The first of these that is set applies: `CLAUDE_MODULATOR_WITNESS`, `MODULATOR_WITNESS`, `witness_models` in `~/.config/modulator/config.json`. That file takes only `provider/model` names, or `self` for the session's own model. The file's `review_model` and `second_look_model` turn on the [review and the second look](#isolated-review-and-second-look) in `build`, unless a `CLAUDE_MODULATOR_*` variable names a reviewer. An `anthropic/` model runs in `claude`, and any other in Pi. A model can end with a thinking level, such as `openai/gpt-5:high`. `xhigh` and `max` are lowered to `high`.

The models cost money and receive your code, so Modulator never reads them from `.modulator/config.json` or `.env`. An unusable setting turns the check off, with a message at the session start.

| Runner | How it runs |
| --- | --- |
| `pi` | `pi --mode json -p` with file tools and a shell, and without extensions or a saved session. Needs a `provider/model` name and a sign-in in Pi |
| `claude` | `claude -p` with `Bash`, `Read`, `Write`, `Grep` and `Glob`, and without hooks, MCP servers, project settings or a saved session. Drops an `anthropic/` prefix. Not on Windows |

Choose models other than the one that does the work, best of another family. The check warns you if you name the same one. If you have only one model, `self` uses the session's own model on purpose, without that warning.

### Security

- **The copies are not a sandbox.** The models and their probes run shell commands on your computer without asking. The copies keep ordinary edits out of your checkout, but a command can still reach other files and the network. Use models that you would also let run as an agent.
- **Credentials:** environment variables that look like credentials are removed, except those of the model's provider. The probes get none.
- **What each provider receives:** the spec, your messages, and the files and output that its model reads.
- **Repositories you do not trust:** Claude Code can load `env` and hooks from a project's `.claude/settings.json` once you trust the folder. Read that file first, because it can also name witness models.

## Loop safety

A wrong check must not trap a session. Several limits apply, and the first one that is reached lets Claude finish:

- An unchanged state is refused once. A second attempt without a change ends the turn, and a message names the checks that are still open.
- At most `CLAUDE_MODULATOR_MAX_FINISH_REFUSALS` finishes in a row are blocked, counting refusals, review findings and failing probes. The count is saved between hook processes and starts again when `stop_hook_active` is `false`.
- If `stop_hook_active` is `true` and no saved session exists, the finish is allowed, because nothing would count the refusals.
- The hook blocks only after it saved the refusal. If saving fails, the finish is allowed.
- A reviewer runs with `MODULATOR_CLAUDE_REVIEW_DEPTH` set, and a witness model with `MODULATOR_REVIEW_DEPTH`. The hook answers `{}` at once when it sees either variable, so a review cannot start another review.
- A probe can block a finish at most twice: when it is found, and once after a repair.

The hook always exits 0. It answers `{}` to malformed input, unknown events and internal errors, and writes the reason to stderr.

## Storage

Nothing is written inside the checkout. The adapter resolves links and refuses a state folder inside it. In the state folder:

- `claude-code-sessions/` holds one JSON file per session, readable only by you. A lock per session keeps parallel hooks from overwriting each other, and a lock left by a killed hook is removed. Files that were not used for 30 days are deleted at the next session start.
- `records/` holds the local records that every adapter writes.
- `scratch/reviews/` holds the copy during a review.
- `scratch/claude-witness/` holds the copies during a witness check, and the frozen probes until Claude finishes. If a session never finishes, its probes are deleted after 30 days, at the next session start.

A session file contains commands, up to 4,096 characters of each command's output, paths and digests. It also keeps review findings. It contains no file contents, edit texts or search results, except for a short excerpt that a rule shows to Claude. Your prompts are saved only with a configured reviewer or witness model.

The hook masks common credentials such as API keys, password assignments and bearer tokens in shell commands and output before evaluating and saving events. Replay uses the same masked text. The hook also masks the output of witness probes in its files and messages. The probe files themselves stay exact, because a masked probe would test something else. Other secrets can remain readable, including in saved prompts and findings. Keep the state folder private and inspect session files before sharing them.

Each hook starts a new Node.js process and replays the saved session. On an idle Apple silicon Mac one hook took about 0.23 seconds in a new session and 0.65 seconds after 2,000 calls.

## What is verified

- [`test/claude-code-adapter.test.mjs`](../../test/claude-code-adapter.test.mjs) starts the real `hook.mjs` process with hook payloads in real Git checkouts, and uses a stand-in reviewer on `PATH`. The payload shapes come from Claude Code 2.1.358.
- One headless session (`claude -p`, 2.1.358, macOS) with the generated settings obeyed the denied search, ran the tests, and passed a real `claude` review from the `Stop` hook.
- [`test/claude-code-witness.test.mjs`](../../test/claude-code-witness.test.mjs) does the same for the witness check, with stand-ins for `pi` and `claude`. The real `claude` 2.1.358 also ran as the witness program against a local stand-in for the API, and could write and run a probe.
- The built plugin in the terminal UI of 2.1.358 on Linux, against a local stand-in for the model: install, `/modulator:build`, a held finish, its release after the tests passed, and an update during the session.

Not verified: a witness check with a live model, the desktop and IDE surfaces, Windows, a live compaction, a finish refusal with a live model, and a live `pi` reviewer.
