# Universal Pack (`pathguided-universal`)

Default cross-language rule pack for Modulator ([`packs/universal/pack.json`](pack.json)).

## Rule Overview

Each rule lists the roles it runs in. Sessions start in `chat`, so rules marked only `build` or `review` stay off until you [select that role](../../README.md#roles-and-model-billing).

On Windows, rules treat Pi's `powershell` tool and DeepSeek Harness's `pwsh` tool as `bash`, so a team rule names only `bash` to match them. Use `/` in command patterns for PowerShell paths. Both adapters record readable PowerShell commands with that separator. A check run through PowerShell counts as passed only when PowerShell and `bash` read the command the same way. Otherwise Modulator records no result and sets no time limit. This applies to commands with variables, script blocks, backticks, the call operator `&`, or cmdlets such as `Set-Location` and `Start-Process`. For example, run `npx tsc --noEmit` alone instead of `npx tsc --noEmit; exit $LASTEXITCODE`.

### Chat-Safe Ergonomics & Safety
- `block-root-traversal` (`tool_call`, `chat`/`build`/`review`) — refuses broad `find`, `ls`, and `grep` lookups such as `/`, `~`, or `..`. The adapter enforces checkout boundaries independently.
- `edit-mismatch` (`tool_result`, `chat`/`build`) — supplies a bounded current file excerpt (`{current}`) when an `edit` fails to match.
- `missing-path` (`tool_result`, `chat`/`build`/`review`) — supplies nearby directory entries (`{nearby}`) when a path is missing.
- `recover-truncated-write` (`tool_result`, `chat`/`build`) — flags a written `.json` file that is cut off or does not parse (`{file}`, `{parse_error}`). A file that is complete apart from comments, trailing commas or a byte order mark is not flagged.
- `offload-large-output` (`tool_result`, `chat`/`build`/`review`) — requests external storage via `store_and_reference` when output reaches 16 KiB or 300 lines. The adapter must save the full output before replacing it with a reference. In Pi, `read` can open the files stored for the current session although they are outside the checkout, and what it returns from them is not stored again.
- `shell-output-compact` (`tool_result`, `chat`/`build`/`review`) — compacts `bash` output over 8 KiB or 120 lines via `compact_output`, prioritizing diagnostics and the exit code. If both output rules match, offload takes precedence.

### Build & Review Context and Verification
- `environment-facts` (`start`, `build`/`review`) — injects adapter-captured `{facts}` into the static start prefix.
- `review-brief` (`start`, `review`) — injects `{review_brief}` into the static start prefix of isolated review sessions.
- `limit-test-time` (`tool_call`, `build`) — stops a test, lint or type-check command after 10 minutes when it has no time limit. See [Time limit for test commands](#time-limit-for-test-commands).
- `green-checkpoint` (`tool_result`, `build`) — guards against finishing with unresolved regressions (`{regressed}`) in checks that passed earlier. `timeout`, `time`, `env` and output pipes do not make a run a different check.
- `diff-hygiene` (`tool_result`, `build`) — guards against finishing with unresolved working-tree hygiene issues (`{problems}`).
- `escalate-advisory` (`finish`, `review`, `pass`) — refuses a passing verdict when a substantive defect is marked advisory.

### Workhorse Habit Rules (Frontier Models Excluded by Default)
Excluded by default on `claude-opus-*`, `claude-sonnet-*`, `claude-fable-*`, `claude-mythos-*`, `gpt-5*`, `gpt-6*`, `gpt-*-latest`, `o3*`, `o4*`, `gemini-2.5-pro*`, `gemini-3*-pro*`, `gemini-pro-latest`, `gemini-*argon*`, `gemini-*carbon*`, and `gemini-*neon*`:
- `use-edit-tools` (`tool_result`, `build`) — reminds to use native `edit`/`write` instead of shell rewrites.
- `batch-calls` (`tool_result`, `build`/`review`) — reminds to batch independent calls after a 4-turn single-call streak.
- `inspect-diff` (`tool_result`, `build`) — reminds to read diffs of 40+ lines after passing tests. A run piped into `tail`, `tee` or `cat` counts as passing only when the test runner's totals are visible; other filters, such as `grep` and `head`, leave a pass unknown. Any `git diff` command that prints patches counts, alone or combined with others, once every changed tracked file has been shown at its current content; `--stat` and `--name-only` do not. Git leaves untracked files out, so a diff read also covers the new files present at that moment. A later edit to any changed file needs another read. Ignoring the reminder does not prevent the self-review.
- `trace-callers` (`tool_result`, `review`) — prompts reviewers to inspect callers and producers outside the diff.
- `review-live-probe` (`tool_result`, `review`) — prompts reviewers to run a live command or boundary probe. In Pi, it does not run in a session without a shell tool, such as the isolated `fresh-self-review` session.
- `triage-findings` (`finish`, `review`, `needs-fix`) — asks reviewers to deduplicate large sets of blocking findings.
- `trace-test-flaw` (`finish`, `review`, `needs-fix`) — requires tracing production code when findings cite only test files.
- `fresh-self-review` (`finish`, `build`) — launches an isolated same-model `Review` pass when the current changes have not been reviewed. In Pi, this includes commits made since the session started or switched to `build`; committing reviewed changes does not make them due again. If HEAD also moved to other history after those commits, for example by a merge or rebase, their diff would include other work. Pi then reviews only uncommitted changes and tells you that the commits were not reviewed. Resuming a session or reloading its stacks starts this tracking again. In Pi, the reviewer receives the attached spec, the user's messages, and the builder's report marked as not verified. An unresolved `green-checkpoint`, `diff-hygiene` or stack check prevents it. Pi tells you when a due review was skipped and why, unless you turned reviews off. After a `needs-fix` verdict the builder must change the code or reject each remaining blocking finding by quoting a conflicting requirement or citing source code that disproves the finding. Pi shows the user each rejection and marks factual conclusions as unverified. If a finding is neither fixed nor rejected, the build is refused once more and then stops without being accepted. Pi does not review the repair, so any change to the code counts as a fix; committing it unchanged does not.

## Time limit for test commands

Pi's `bash` tool has no default time limit, so one hanging test can block a session. `limit-test-time` sets the tool's `timeout` to 600 seconds when the command runs tests, lint or type checks. At the limit, Pi stops the command and tells the model `Command timed out after 600 seconds`. The run counts as neither a pass nor a regression.

- The rule keeps any `timeout` that the model passes, and any command that already uses `timeout` on a check.
- The limit covers the whole command: `npm run build && npm test` gets 10 minutes in total. A test watcher in the foreground is stopped too.
- Commands that the adapter does not recognize as a check get no limit. Examples are development servers, background commands (`npm test &`), inline scripts (`node -e`) and custom scripts. The adapter also skips recognized migrations and rollbacks, including those in package lifecycle scripts. It skips workspace selections and nested scripts it cannot inspect because of shell syntax or depth limits. It cannot detect database changes inside arbitrary programs.
- The rule is off in `dsh`, OpenCode and `modulator-harness`, which stop commands after 2 minutes by default.

If your suite needs longer, replace the rule in `.modulator/pack.json`:

```json
{
  "schema_version": "pathguided-modulator-rule-pack/v2",
  "pack_id": "my-team",
  "layer": "team",
  "version": "1.0.0",
  "owner": "my-team",
  "rules": [
    {
      "id": "limit-test-time",
      "pack": "team",
      "when": { "event": "tool_call", "role": "build", "tool": ["bash"], "detector": "test_run_unlimited" },
      "do": { "change": { "transform": "limit_command_time", "params": { "seconds": 3600 } } }
    }
  ]
}
```

Then stamp the digest, approve the pack, and check that `explain` lists your pack as the source of the rule:

```sh
modulator rule digest .modulator/pack.json --write
modulator rule validate .modulator/pack.json
modulator trust approve --pack-id my-team --repo .
modulator explain --repo .
```

To turn the rule off, add `"limit-test-time"` to `disabled_rules` in `.modulator/config.json`.
