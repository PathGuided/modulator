# Claude Code Adapter

The Claude Code adapter in [`src/adapters/claude-code/`](../../src/adapters/claude-code/index.mjs) runs the Modulator engine from Claude Code's [lifecycle hooks](https://code.claude.com/docs/en/hooks). Claude Code starts [`hook.mjs`](../../src/adapters/claude-code/hook.mjs) once per event, sends the event as JSON on stdin and reads the answer as JSON from stdout. The adapter uses only Node.js built-in modules. It needs Node.js 22.19 or later.

**Contents**
- [Setup](#setup)
- [Capabilities](#capabilities)
- [Events and tools](#events-and-tools)
- [Configuration](#configuration)
- [Isolated review and second look](#isolated-review-and-second-look)
- [Loop safety](#loop-safety)
- [Storage](#storage)
- [What is verified](#what-is-verified)

## Setup

`modulator init` prints the commands that save these settings to a file in your home folder and start Claude Code with it (`claude --settings`). That turns the hooks on only for the sessions you start this way.

To turn them on in every session, merge this into `.claude/settings.json` of your project, or into `~/.claude/settings.json` for all projects. Replace `/path/to/modulator` in all six places:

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
| `UserPromptSubmit` | Starts a new turn. With a configured reviewer, saves the prompt as the task for the review |
| `PreToolUse` | Runs `tool_call` rules, such as `block-root-traversal`, and can deny the call |
| `PostToolUse`, `PostToolUseFailure` | Records edits, checks and errors, and adds reminders to the result |
| `Stop` | Holds the finish while a required check is open, then runs the configured reviews |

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
| `CLAUDE_MODULATOR_REVIEW_CMD` | A program, without arguments | none | Turns on the review with `claude`, `pi` or your own program |
| `CLAUDE_MODULATOR_REVIEW_MODEL` | A model name | the session's model for `claude` | Turns on the review with this model |
| `CLAUDE_MODULATOR_SECOND_LOOK` | `<model>`, `claude:<model>`, `pi:<model>` | none | Turns on the second look with this model |
| `CLAUDE_MODULATOR_SPEC` | A file, relative to the project | none | Gives reviewers the spec |
| `CLAUDE_MODULATOR_REVIEW_TIMEOUT_SECONDS` | `1` to `3600` | `240` | Time limit of each review |

If you raise the review time limit, also raise the `timeout` of the `Stop` hook. It must cover both reviews.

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

- **Findings** block the finish once and go back to Claude, which checks and repairs them. The repair itself is not reviewed again by the same review.
- **The second look** runs after the first review passed, or after its findings were repaired. Each of the two runs at most once per session.
- **A missing program, a timeout or an answer without a verdict** never counts as a pass. The finish is allowed, and a message tells you that the change is not reviewed.

The program decides how the reviewer starts:

| Program | How it runs |
| --- | --- |
| `claude` | `claude -p` with only `Read`, `Grep` and `Glob`, and without hooks, MCP servers, project settings or a saved session |
| `pi` | `pi --mode json -p` with only `read`, `grep`, `find` and `ls`, and without extensions or a saved session |
| Any other | Without arguments, in the copy. It reads the prompt from stdin, gets the model in `CLAUDE_MODULATOR_REVIEW_MODEL` and prints the verdict as JSON. You decide what it can access |

```json
{"verdict": "needs-fix", "findings": [{"severity": "blocking", "summary": "What is wrong", "file": "src/app.py", "line": 12, "evidence": "Why"}], "summary": "One sentence"}
```

`verdict` is `pass` or `needs-fix`. `severity` is `blocking`, `minor` or `advisory`. A pass with a blocking finding counts as `needs-fix`.

Reviews need a Git repository with at least one commit.

## Loop safety

A wrong check must not trap a session. Several limits apply, and the first one that is reached lets Claude finish:

- An unchanged state is refused once. A second attempt without a change ends the turn, and a message names the checks that are still open.
- At most `CLAUDE_MODULATOR_MAX_FINISH_REFUSALS` finishes in a row are blocked, counting refusals and review findings. The count is saved between hook processes and starts again when `stop_hook_active` is `false`.
- If `stop_hook_active` is `true` and no saved session exists, the finish is allowed, because nothing would count the refusals.
- The hook blocks only after it saved the refusal. If saving fails, the finish is allowed.
- A reviewer runs with `MODULATOR_CLAUDE_REVIEW_DEPTH` set. The hook answers `{}` at once when it sees this variable, so a review cannot start another review.

The hook always exits 0. It answers `{}` to malformed input, unknown events and internal errors, and writes the reason to stderr.

## Storage

Nothing is written inside the checkout. The adapter resolves links and refuses a state folder inside it. In the state folder:

- `claude-code-sessions/` holds one JSON file per session, readable only by you. A lock per session keeps parallel hooks from overwriting each other, and a lock left by a killed hook is removed. Files that were not used for 30 days are deleted at the next session start.
- `records/` holds the local records that every adapter writes.
- `scratch/reviews/` holds the copy during a review.

A session file contains commands, up to 4,096 characters of each command's output, paths and digests. It also keeps review findings. It contains no file contents, edit texts or search results, except for a short excerpt that a rule shows to Claude. Your prompts are saved only with a configured reviewer.

The hook masks common credentials such as API keys, password assignments and bearer tokens in shell commands and output before evaluating and saving events. Replay uses the same masked text. Other secrets can remain readable, including in saved prompts and findings. Keep the state folder private and inspect session files before sharing them.

Each hook starts a new Node.js process and replays the saved session. On an idle Apple silicon Mac one hook took about 0.23 seconds in a new session and 0.65 seconds after 2,000 calls.

## What is verified

- [`test/claude-code-adapter.test.mjs`](../../test/claude-code-adapter.test.mjs) starts the real `hook.mjs` process with hook payloads in real Git checkouts, and uses a stand-in reviewer on `PATH`. The payload shapes come from Claude Code 2.1.358.
- One headless session (`claude -p`, 2.1.358, macOS) with the generated settings obeyed the denied search, ran the tests, and passed a real `claude` review from the `Stop` hook.

Not verified: the interactive terminal UI, the desktop and IDE surfaces, Windows, a live compaction, a live finish refusal, and a live `pi` reviewer. `modulator explain` and the package exports do not know this adapter yet, so load it by path.
