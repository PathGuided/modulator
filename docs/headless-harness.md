# Headless harness

`modulator-harness` runs one task without supervision. It has no interface and takes no input while it runs. You can cancel it with Ctrl+C.

```sh
modulator-harness build spec.md --model deepseek/deepseek-flash --budget 2
modulator-harness build spec.md --model openrouter-meta/meta/muse-ember-1.1 --review-model deepseek/deepseek-flash
modulator-harness review 41
modulator-harness review main..my-branch
```

From a checkout of this repository, use `node src/cli/harness.mjs`.

- **`build`** needs a clean Git checkout and leaves its changes there, uncommitted.
- **`review`** clones the change to a temporary folder, so your checkout does not change. Pull requests need the GitHub CLI (`gh`) and an `origin` remote that has the pull request.

Run the harness from the checkout with Git path overrides such as `GIT_DIR`, `GIT_WORK_TREE` and `GIT_INDEX_FILE` unset. Keep `MODULATOR_STATE_DIR` outside the checkout. The time limit includes preparing the review clone.

## Models and credentials

The harness loads the installed Pi as a library (tested with Pi 1.10) and reads `auth.json`, `models.json` and `settings.json` from Pi's agent folder. Any provider in those files works, including OAuth logins. Without `--model`, it uses Pi's default model. Providers that a Pi extension registers are not available, because extensions are not loaded.

## How it works

The model has one tool, `bash`. Each command runs in a new shell with a timeout that the model can set. After each batch of commands, the model sees the turn, context size, cost and time used. The conversation is stored in `transcript.json`, and the model can edit that file to remove content it no longer needs. There is no automatic compaction.

A reply without a tool call is an attempt to finish. Modulator's finish gates run first, then a self-review in a separate copy of the changes. If the review asks for fixes, the model repairs the work and it is reviewed again, up to three reviews in total.

By default, an active build needs a passing self-review of its current changes. If the diff cannot be observed or the review limit prevents another pass after repairs, the build returns `blocked`. Use `--review-model` to choose a different reviewer.

## Results

The result is printed as JSON and saved as `result.json` in `runs/` under the Modulator state folder (`MODULATOR_STATE_DIR`). Old runs are not deleted.

Each run also has an `events.jsonl` file in the format of `pi --mode json`, so `modulator replay` can read it. Each self-review has its own file in a `review-N` folder. Compared with Pi:

- It adds `harness_start`, `modulator` (each delivered rule action) and `harness_end` (the result).
- It leaves out `message_start`, `message_update`, `tool_execution_*` and `agent_end`.

| Outcome | Exit code | Meaning |
| --- | --- | --- |
| `finished` | 0 | The build ended with no open finish gate. `reviewed` says whether a self-review passed. |
| `pass` | 0 | The review found nothing blocking. |
| `needs-fix` | 1 | The review found a blocking problem. |
| `error` | 2 | The run could not start, or a model request failed. |
| `blocked` | 3 | The model stopped with a finish gate or review finding still open, or changed nothing. |
| `out-of-budget` | 4 | The spending or time limit was reached. A build keeps its partial changes. |
| `cancelled` | 130 | You stopped the run. |

The spending limit is checked before each request, including retries and self-reviews, so the last request can go over it. Tighter spending, time and review limits in `.modulator/config.json` apply. Requests to a model without a price in Pi do not count toward the spending limit, so set a time limit for those.

## Modulator rules

Universal rules, stack packs (`--stack`), `.modulator/` team packs and trust approval work as they do in Pi. For a review, rules come from your checkout and not from the change under review. `--mode silent` or `--mode off` turns off gates and self-review.

- `use-edit-tools` and `batch-calls` are disabled, because they do not apply to a harness that has only `bash`.
- `fresh-self-review` runs for every model and up to three times. In Pi it skips some models by name and runs once. Disabling this rule explicitly allows an unreviewed build.

## Security

Commands run with your permissions and network access. Environment variables that look like credentials are removed from them, but files such as Pi's `auth.json` stay readable. Use a container or a separate user account for specs and pull requests you do not trust.
