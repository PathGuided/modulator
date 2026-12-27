# Headless harness (experimental)

`modulator-harness` runs one build or review without supervision. Give it a spec or a change, and it returns a JSON result. It has no interface and takes no input while it runs. You can cancel it with Ctrl+C or by closing the terminal. To let it continue after the terminal closes, send standard output and standard error to files outside the checkout: `nohup modulator-harness build ../spec.md > ../result.json 2> ../harness.log &`.

> **Experimental.** Commands, options and output formats can change without notice. Live use so far covers a few small tasks. Check every result yourself, set a low `--budget`, and use a container for specs or pull requests you do not trust. The harness runs commands with your permissions.

## Set up

You need:

- Node.js `>= 22.19.0`, Git and `bash`
- [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent), with at least one provider configured. `pi --list-models` shows the models you can use.
- The GitHub CLI (`gh`), signed in, if you want to review pull requests

Then add the command from a checkout of this repository:

```sh
git clone https://github.com/PathGuided/modulator.git
cd modulator
npm link
modulator-harness --help
```

`npm link` points to the checkout, so keep it in place. Without it, use `node /path/to/modulator/src/cli/harness.mjs`.

## Try it in a disposable repository

This makes a few paid requests to your default Pi model, up to about $0.10.

```sh
cd "$(mktemp -d)"
cat > spec.md <<'EOF'
# Add a slugify function

- Export `slugify(text)` from `slugify.mjs`.
- Lowercase the text, replace each run of other characters than a-z and 0-9 with one `-`, and remove `-` from both ends.
- Throw a `TypeError` when `text` is not a string.
- Cover this in `slugify.test.mjs`. Run the tests with `node --test`.
EOF
git init -q repo && cd repo
git commit -q --allow-empty -m "Start"
modulator-harness build ../spec.md --budget 0.10 --minutes 5
```

It prints the folder that holds the run's files, then nothing until the result. Look at the work with `git status` and run `node --test`.

## Build from a spec

```sh
modulator-harness build ../spec.md --model openrouter/deepseek/deepseek-v4.1-flash --budget 2
```

- Run it inside the Git checkout to change. The checkout must have a commit and no uncommitted or untracked files. Commit the spec or keep it outside the checkout.
- Install dependencies first, so that the model can run your checks.
- State the required behavior and the commands that check it. Nobody can answer questions during the run.
- For TypeScript or Elixir projects, add `--stack typescript-node` or `--stack elixir`. For Rust, Go or Python, use `rust`, `go`, `python-pytest` or `python-mypy`. The build then needs a passing compiler or test check.

Changes stay in the checkout, uncommitted. Review and commit them yourself. A run that did not finish also leaves its partial changes.

## Review a change

```sh
modulator-harness review 41                # a pull request, by number or URL
modulator-harness review main..my-branch   # a local range
modulator-harness review 41 --spec spec.md # check it against a spec
```

The review works in a temporary clone, so your checkout does not change. The clone has no installed dependencies. Pull requests need an `origin` remote that has the pull request. Nothing is posted to GitHub.

Without `--spec`, the reviewer judges the change by the pull request's description or the commit messages. With it, the reviewer gets the whole file as the requirements and treats the description as claims to check.

## Options

| Option | Default | Use |
| --- | --- | --- |
| `--model <provider/model[:thinking]>` | Pi's default model | Model for the build or review. |
| `--review-model <provider/model>` | Same as `--model` | Different model for a build's self-reviews. With `--witness`, self-reviews run only if you set this. |
| `--budget <usd>` | `5` | Spending limit, self-reviews included. |
| `--minutes <n>` | `60` | Time limit. |
| `--turns <n>` | No limit | Stop after this many new turns. Self-review turns do not count. |
| `--stack <name>` | None | Add a stack pack. You can repeat it. |
| `--mode <active\|silent\|off>` | `MODULATOR_MODE` or `active` | `silent` and `off` turn off gates and self-review. |
| `--protocol` | Off | [Require evidence for medium and hard builds](behavior-protocol.md), with planning and diff inspection on hard tasks. Pass again on `continue`. |
| `--pi-tools` | Off | Give the model Pi's `read`, `edit` and `write` tools as well as `bash`. |
| `--second-look <provider/model[:thinking]>` | Off | Ask this model once which parts of the spec to check again. Runs after the self-review passes, or without one if a witness check replaces it. See [Second look](#second-look). Build and continue only. |
| `--use-user-config` | Off | Also use the models, opinions, disabled rules and mode of [your own config](cli-and-configuration.md#your-own-defaults-for-pi) and the `MODULATOR_*` variables. Options come first. |
| `--witness <provider/model[:thinking][,model2]>` | `MODULATOR_WITNESS` or off | Let one or two other models, or the build model with `self`, prove remaining defects with probes that run on your computer. See [Witness check](#witness-check). Build and continue only. |

## Continue a session

`modulator-harness continue` starts a model from a saved conversation instead of a spec:

```bash
modulator-harness build ../spec.md --turns 12
modulator-harness continue /path/to/run/session.json --turns 5 --mode off
```

Every build writes `session.json` to its run folder. The harness does not save or restore your files. Run `continue` with `HEAD` at the saved starting commit and the session's changes uncommitted, with the same `--stack` and `--pi-tools` options. The final diff and the self-review cover everything since the session's starting commit. The spending, time and turn limits apply only to the new run.

You can also shorten a saved session or write one by hand:

```json
{
  "version": 1,
  "startCommit": "<full commit ID>",
  "messages": [
    { "role": "user", "content": "Make add() add." },
    { "role": "assistant", "content": [{ "type": "toolCall", "id": "c1", "name": "bash", "arguments": { "command": "node --test" } }] },
    { "role": "toolResult", "toolCallId": "c1", "content": [{ "type": "text", "text": "1 test failed" }], "isError": true }
  ]
}
```

`messages` has the message format of Pi. The first message is the task, and the last one must be a user message or a tool result. For a session recorded with `pi --mode json`, take the `message` of each `message_end` event and remove the final reply. The harness checks the file before it calls a model, and it never runs the earlier commands.

Modulator takes the earlier calls into account, so limits, cooldowns and open checks continue, and earlier reminders are not sent again. A rule that matched earlier counts as used, even if that session ran without Modulator.

Messages do not show the Git state or which version of the code a test ran on. A saved session therefore also has `events`, with what Modulator observed. When you shorten `messages`, later events are ignored. Keep all calls and results from each retained batch or remove `events`. Without `events`, as in a session written by hand or made with `--mode off`, an earlier passing check does not count, and `unrestored_checks` in the result lists the rules whose earlier state is unknown. An empty list means that all of them were restored.

When Modulator stores long command output in a file, the saved messages contain only an extract and the file's path. With `--pi-tools` in `active` mode, `read` can open files stored during the current run but refuses those from earlier runs, because the harness does not accept permissions from a saved session. The model can still open them with `bash` if you kept the earlier run folder. In `silent` and `off` modes, `read` can open them too, so take this into account when you compare modes.

## Models and credentials

The harness loads the installed Pi as a library (tested with Pi 1.10) and reads `auth.json`, `models.json` and `settings.json` from Pi's agent folder. API-key providers in those files work. OAuth logins use the same Pi code but have not been tested. Without `--model`, it uses Pi's default model. Providers that a Pi extension registers are not available, because extensions are not loaded.

## How it works

By default, the model has one tool, `bash`. Each command runs in a new shell with a timeout that the model can set. After each batch of commands, the model sees the turn, context size, cost and time used. The conversation is stored in `transcript.json`, and the model can edit that file to remove content it no longer needs. When the conversation nearly fills the context window, the harness [shortens it](#long-sessions).

With `--pi-tools`, the model also gets `read`, `edit` and `write` from the installed Pi, with Pi's descriptions, limits and error messages. Modulator handles these calls as it does in Pi. Reviews, including self-reviews, get `read` but not `edit` or `write`, as in Pi. They still have `bash`.

In `active` mode, `read`, `edit` and `write` stay inside the checkout with one exception. `read` can also open output files that Modulator stored during the current run. In `silent` and `off` modes, these tools can use paths outside the checkout. `bash` can use any path in every mode.

A reply without a tool call is an attempt to finish. Modulator's finish gates run first, then a self-review in a separate copy of the changes. If the review asks for fixes, the model repairs the work and it is reviewed again, up to three reviews in total.

A review can be wrong. The model can reject a finding in its final reply by quoting the task or citing source code. For example, if the reviewer claims a function is never imported, the builder can write `Rejected 1 evidence: src/main.js:12: import { run } from './run.js'`. The harness checks that the cited line contains the quoted text (at least eight characters). It leaves the factual conclusion for you to verify.

If the model rejects every blocking finding and the reviewed code is unchanged, the build finishes with `reviewed: false`. Check `rejected_findings` to decide whether each rejection is justified.

By default, an active build needs a passing self-review of its current changes, or a rejection of each blocking finding. If the diff cannot be observed or the review limit prevents another pass after repairs, the build returns `blocked`, and `reason` says why the review was skipped. Use `--review-model` to choose a different reviewer.

Each review is told to read every changed and new file in full and to keep going after its first finding, to check exact values, names, error paths and empty or missing cases against the request even when an existing helper or test accepts something else, to follow changed values to their callers and see how limits, ordering, retries, cancellation and filtering combine, and to report only concrete defects as blocking.

The builder gets what the reviewer reported for each finding: the summary and, when given, the evidence, the harm, the suggested correction and further detail. Long text is cut and marked, and every finding keeps its number.

## Long sessions

When the conversation reaches 80% of the model's context window, the harness shortens it and the build continues. It also does this once when the provider refuses a request because it is too long. Reviews work the same way.

First, the model writes a note to itself: which requirements are done and what shows it, decisions the spec left open, approaches it rejected, and its next step. This costs one extra request, which counts toward `--budget`. After a refusal there is no room for it. The conversation then contains:

| Part | What the model sees |
|---|---|
| The spec | Every word, unchanged. |
| Messages from you in a [continued session](#continue-a-session) | Every word. |
| What changed | The files that differ from the starting commit, read from Git at that moment. |
| Older steps | The model's own words, the end of each long thought, and every tool call in order. Results of up to 500 characters stay. Longer ones and the text of edits are removed. |
| The note | As the model wrote it. |
| The latest steps | Unchanged, up to 10% of the window or 20,000 tokens. If the last step alone is larger than a quarter of the window, its results are cut in the middle. |

The model is told that the older steps show what it said and did, not how the files are now, and that it must check every requirement of the spec against the code before it reports.

If the older steps grow past a quarter of the window, the oldest tool calls are left out first, then the oldest words of the model. The harness shortens original steps only once, and never summarizes a summary.

Modulator's limits, open finish checks and review count do not change. A rule may repeat a reminder that was removed. The full conversation stays in `events.jsonl`, with a `compaction` event for each time it was shortened.

### Why it works this way

Studies of coding agents informed this design. They used other harnesses and tasks. We have not yet measured its effect on finished builds.

- Summaries lose instructions. In [real coding sessions](https://arxiv.org/abs/2610.31778), rules about how to work and what not to touch were dropped about six times as often as descriptions of what to build. [Keeping such rules apart from the summary](https://arxiv.org/abs/2608.11242) preserved over 90% of them, compared with 17%.
- Rewording changes decisions. In [an experiment with Pi](https://arxiv.org/abs/2611.38421), an agent kept to its earlier decision in 24 of 35 runs when its own words were kept, and in 13 of 35 with a summary.
- Knowing the right file is not enough. In [a study of interrupted repairs](https://arxiv.org/abs/2610.31710), summaries kept the file and the code names but lost the progress, and 5% to 64% of repairs failed that succeeded with the full conversation.
- Plans in summaries are often guesses. In [another study](https://arxiv.org/abs/2610.20927), two thirds of the open tasks that summaries listed had no source in what the agent had seen, so the note must say what was not checked.
- Dropping old tool output works about as well as summarizing it and costs less, both on [SWE-bench](https://arxiv.org/abs/2508.21433) and on [Terminal-Bench](https://arxiv.org/abs/2609.26779).

One result points the other way. In the [first study above](https://arxiv.org/abs/2610.31778), no method did better than OpenCode's default summary, and methods that removed more content cost some models up to 20 points on its benchmarks.

## Second look

`--second-look <provider/model[:thinking]>` adds one check by another model at the end of an active build:

```sh
modulator-harness build ../spec.md --model openrouter/deepseek/deepseek-v4.1-flash --second-look openai/gpt-5.5-mini
```

When the build would finish with green finish checks and a passing self-review of its current changes, including one after repairs (none is needed if a [witness check](#witness-check) replaces it), the harness sends the second-look model one request without tools. It contains the spec and the current change: `git diff HEAD` plus new untracked files, read once before the request. Neither the checkout nor the index changes.

- If the spec has at least three section headings (numbered ones when there are at least three), the model names up to three sections whose rules the change most likely still breaks.
- Otherwise, as for a short spec without headings, it names one to three requirements from the spec.

The builder uses these suggestions to re-read each part, fix what breaks the spec, and *leave code that already follows the specification as it is*. Nothing has to be rejected. If the builder then changes the code, the change is reviewed again as usual.

A successful second look runs once per session. With `--second-look`, `continue` skips the request if the conversation already contains suggestions. An empty list also counts as a completed check. For that case, `session.json` records the accepted finish. Removing that finish from the history or replacing the saved `task` allows another check. A failed or skipped check can also be tried again.

Thinking above `high` (`xhigh`, `max`) is lowered to `high`, so a second look usually costs a cent or two. Its cost counts toward `--budget` and `cost_usd`, but not toward the builder's `usage`. The harness warns when it is the same model as `--model`.

If the request fails, times out (after at most three minutes or the remaining time), reaches the spending limit or names nothing, the build finishes as it would have without it. It is skipped without a request in `silent` and `off` modes, without a passing self-review (as when the builder rejected the findings), when fewer than two builder turns remain for an edit and a report, or when no automatic review remains for another edit. Once the builder receives suggestions, further work can still reach a turn, time or spending limit. The run keeps any edits, including those awaiting review.

The result and `events.jsonl` (as a `second_look` event) record what happened:

```json
"second_look": {
  "model": "openai/gpt-5.5-mini", "thinking": "high", "status": "delivered", "mode": "sections",
  "picks": [{ "title": "3.2 Retries", "rule": "...", "why": "..." }],
  "cost_usd": 0.012, "elapsed_ms": 8400
}
```

`status` is `delivered`, `skipped` (with `reason`) or `failed` (with `error`). `mode` is `sections` or `requirements`, and requirement picks have `requirement` and `why`.

## Witness check

`--witness <provider/model[:thinking][,model2]>` lets one or two other models try to break a build that would otherwise finish. It is the check that Pi has as [`--modulator-witness`](cli-and-configuration.md#witness-check-in-pi):

```sh
modulator-harness build ../spec.md --witness provider/other-model
modulator-harness build ../spec.md --witness provider/model-a,other-provider/model-b:high
```

> **The model and its probes run shell commands with your permissions.** They work in disposable copies, which keep ordinary edits out of your checkout but are not a sandbox: a command can still reach other files and the network. The copies include installed dependencies but no other files that Git ignores. Environment variables that look like credentials are removed, except that the model keeps those of its own provider. Use a container for specs and models you do not trust.

1. After all finish checks pass in `active` mode, the model reads the spec and the change in a copy of the project and writes up to three small probes.
2. The harness runs each probe again in a fresh copy. A probe that passes, or that does not compile or load, is dropped. If none is left, the build finishes without an interruption.
3. The builder gets the failing probes with their output as observations, marked `[modulator witness]`. It is told to check them against the spec and to leave code that already follows it as it is.
4. When the builder finishes again after a change, the harness runs the same probes on the new code. Those that still fail are sent back once more, and only once. When the check ends, the harness warns about any probes that still fail. They do not block the build.
5. A second model then checks the result in the same way, without seeing the first model's probes.

- **Self-review:** the witness check replaces the self-review by the build's own model, so `reviewed` is `false` and `review_model` is `null`. With `--review-model`, that review runs first, and each repair is reviewed again. A second look runs before the witness check.
- **Limits:** each model searches once per run, also with `continue`, for at most ten minutes (`MODULATOR_WITNESS_TIMEOUT_MS`). Each probe run has 90 seconds, and one that does not end in time counts as a failure. Thinking above `high` is lowered to `high`.
- **Cost:** a search is a session with several requests. It counts toward `--budget` and `cost_usd`, but not toward the builder's `usage`. The budget is checked before and after each search, not during it, so a search can exceed it. Running probes again costs nothing.
- **When it is skipped:** if fewer than two builder turns, less than a minute, no budget, or no review for another edit is left, the passing build finishes as it is. An error or timeout does the same. As with a second look, a repair that has started can still reach a limit.
- **Setup:** the `pi` command must be on your `PATH`. Use the full model ID registered with the provider in Pi, including any nested path. The run stops before any request if the setting is invalid, the provider lacks credentials or the model is missing from that provider's list. Choose models other than `--model`. The harness warns if one is the same.

The result records each model's check. A later repair can break a previous pass or fix a previous failure. The harness does not run the earlier model's probes again. For a `passed` or `failing` outcome, `outcome_diff_sha256` identifies the Git changes observed at that finish attempt when available. The digest includes HEAD and untracked files. It cannot detect changes to ignored dependencies.

Each search and replay also produces a `witness` event in `events.jsonl`. Here is a shortened result.

```json
"witness": {
  "models": ["provider/other-model:high"], "cost_usd": 0.08,
  "checks": [{
    "model": "provider/other-model:high", "status": "delivered", "outcome": "passed",
    "witnesses": [{ "summary": "An empty list throws", "quote": "0 for an empty list", "command": "node witness-empty.mjs", "status": "failed" }],
    "replays": [{ "still_failing": 0 }], "still_failing": [], "cost_usd": 0.08
  }]
}
```

`status` is `delivered`, `none` (no confirmed failure) or `skipped` (with `reason`). The probes and copies are deleted when the run ends.

A delivered check stays `open` until the builder finishes responding. Its `outcome` is `failing` if any probe still fails and `passed` only if all probes pass. A skipped replay or a replay with invalid probes and no confirmed failure leaves the outcome `unknown`. For example, if a repair removes an export a probe imports, the replay records an `invalid` count. Only confirmed failures go back to the builder.

## Results

The report, any findings and the cost are in one JSON object. This example is shortened:

```json
{
  "outcome": "finished",
  "reason": null,
  "report": "Implemented parseDuration ... node --test passes: 23 tests, 0 failures.",
  "turns": 3,
  "reviewed": true,
  "findings": [{ "severity": "advisory", "summary": "...", "path": "duration.mjs", "line": 13 }],
  "cost_usd": 0.00905406,
  "run_dir": "/path/to/state/runs/2026-12-24T02-02-38-560Z-4075d8ba"
}
```

A finding can also have `evidence`, `harm`, `correction` and `detail`. These are the reviewer's words, can quote source or command output, and are not in the saved Modulator events.

The result is printed as JSON and saved as `result.json` in `runs/` under the Modulator state folder (`MODULATOR_STATE_DIR`). Old runs are not deleted.

Each run also has an `events.jsonl` file in the format of `pi --mode json`, so `modulator replay` can read it. Each self-review has its own file in a `review-N` folder. Compared with Pi:

- It adds `harness_start`, `modulator` (each delivered rule action), `compaction` (when it [shortens the conversation](#long-sessions)), `second_look` (with `--second-look`), `witness` (with `--witness`) and `harness_end` (the result).
- It leaves out `message_start`, `message_update`, `tool_execution_*` and `agent_end`.

| Outcome | Exit code | Meaning |
| --- | --- | --- |
| `finished` | 0 | The build ended with no open finish gate. `reviewed` says whether a self-review passed. If the model rejected findings, `rejected_findings` gives each one's position in `findings`, from 1, and either the quoted `requirement` or the source `evidence` marked `verified: false`. |
| `pass` | 0 | The review found nothing blocking. |
| `needs-fix` | 1 | The review found a blocking problem. |
| `error` | 2 | The run could not start, or a model request failed. |
| `blocked` | 3 | The model stopped with a finish gate or review finding still open, or changed nothing. |
| `out-of-budget` | 4 | The spending or time limit was reached. A build keeps its partial changes. |
| `turn-limit` | 5 | The run made the number of new turns set with `--turns`. A build keeps its partial changes. |
| `cancelled` | 130 | You stopped the run. |

The spending limit is checked before each request, including retries and self-reviews, so the last request can go over it. A [witness check](#witness-check) is one session, checked only before and after. Tighter spending, time and review limits in `.modulator/config.json` apply. Requests to a model without a price in Pi do not count toward the spending limit, so set a time limit for those.

## Common problems

| Message or outcome | What to do |
| --- | --- |
| `The checkout has uncommitted changes` | Commit them, or run the harness in a new worktree. An untracked spec counts. |
| `Pi has no default model` or `Pi has no credentials` | Configure the provider in Pi, or pass `--model`. |
| `Pi has no price for ...` | The spending limit does not apply to that model. Set `--minutes`. |
| `Unset GIT_DIR before running the harness` | A Git hook or script set it. Unset it, so that Git uses the intended checkout. |
| `Cannot continue ...` | The saved session cannot be sent to the model. The message says which part to correct. |
| `The session started at ...` | Use a checkout at the session's starting commit. |
| `MODULATOR_STATE_DIR must be outside the checkout` | Set it to a folder outside the repository. |
| `blocked` | Read `reason` and `findings`. Fix the rest yourself, or commit the partial work and run again with a clearer spec. |
| `out-of-budget` | Look at the partial changes before you run it again with a higher limit. |

`events.jsonl` in the run folder shows each command, reply and rule action.

## Modulator rules

Universal rules, stack packs (`--stack`), `.modulator/` team packs and trust approval work as they do in Pi, except that stack packs do not load automatically: an unresolved stack check changes the exit code. For a review, rules come from your checkout and not from the change under review. `--mode silent` or `--mode off` turns off gates and self-review.

- `use-edit-tools` and `batch-calls` are disabled, because they do not apply to a harness that has only `bash`. They are active with `--pi-tools`. `limit-root-search-time`, `limit-test-time` and `limit-command-time` are disabled, because every command already has a 120-second default limit.
- `fresh-self-review` runs for every model and up to three times. In Pi it skips some models by name and runs once. Disabling this rule explicitly allows an unreviewed build.

## Security

Commands run with your permissions and network access. Environment variables that look like credentials are removed from them, but files such as Pi's `auth.json` stay readable. This also applies to the probes of a [witness check](#witness-check). Use a container or a separate user account for specs and pull requests you do not trust.
