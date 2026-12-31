# Roles, Model Billing, and Cross-Model Verification

Modulator stays completely dormant in `chat` until you explicitly invoke a build or review (`build` and `review`). Rules that only supply reminders or shorten local tool output make zero extra model calls. Isolated reviews, second looks, witness checks, and output-limit continuations make extra requests that your model provider bills.

**Contents**
- [Roles (`chat`, `build`, `review`)](#roles-chat-build-review)
- [Automatic self-review, cost, and data flow](#automatic-self-review-cost-and-data-flow)
- [Replies cut off at the output limit](#replies-cut-off-at-the-output-limit)
- [Frontier model exclusions](#frontier-model-exclusions)
- [Review by another model](#review-by-another-model)
- [Review settings by harness](#review-settings-by-harness)

---

## Roles (`chat`, `build`, `review`)

- **`chat` (default)** is completely dormant: zero rules run, zero notices appear, zero state/record files are written, and zero start-prompt bytes or extra sessions are added.
- **`build`** turns on workspace facts (`environment-facts`), tool recovery and output hygiene (`edit-mismatch`, `missing-path`, `recover-truncated-write`, `offload-large-output`, `shell-output-compact`, `block-root-traversal`), [time limits for shell commands](../packs/universal/README.md#time-limits-for-commands), regression and diff-hygiene gates (`green-checkpoint`, `diff-hygiene`), workhorse batching and edit habits, [detected stack checks](cli-and-configuration.md#automatic-stack-packs), and `fresh-self-review`.
- **`review`** gives the reviewer a [short brief](cli-and-configuration.md#review-brief) of the changed files and attached spec (Pi only), and runs caller tracing, live-probe reminders, and verdict-consistency gates (`escalate-advisory`, `trace-test-flaw`, `triage-findings`).

### Selecting or switching roles

Invoke Modulator explicitly when you start coding work:

- In any harness, run the build or review skill command (for example `/skill:modulator-build`, `/modulator:build`, `/modulator-build`, or `$modulator:build`).
- In Pi, you can also switch an open session with `/modulator build`, or start in `build` directly with `pi --modulator-role build`.

To start in `build` every time without invoking a build command, save it in your user config with `modulator config set role build` (applies to every harness). Run `modulator config set role chat` to return to the dormant default.

When a session starts in `build` (via user config or `--modulator-role build`), `start` rules run on Turn 0. If you switch an already-open Pi session from dormant `chat` with `/skill:modulator-build` or `/modulator build`, `start` rules arrive [with your next prompt](cli-and-configuration.md#start-rules-after-a-role-switch) so the existing system prompt cache stays valid. A new session returns to the startup role.

---

## Automatic self-review, cost, and data flow

Finishing a `build` with uncommitted changes or commits made during the build on an [eligible workhorse model](#frontier-model-exclusions) can start **up to two isolated reviews per build session** (`fresh-self-review`), on the build's model by default. A repair or a new edit after a pass can trigger the second review. Pi reserves a third review for changes that address findings from the second review.

The review makes extra billable requests and sends the attached spec, your messages in the session, the builder's report, the diff, and any files the reviewer reads to that model's provider. If you set [`--modulator-review-model`](cli-and-configuration.md#cli-flags-and-environment-variables), the other model's provider bills the review and receives this data.

Pi and the headless harness choose reasoning by **reviewer model** for both the first review and follow-ups. A standalone review uses the same defaults.

| Reviewer | Default reasoning |
| --- | --- |
| DeepSeek Flash (`deepseek-flash` or `deepseek-v4.1-flash-1214`) | `low` |
| Muse Ember 1.1 | `high` |

These defaults leave building, repairs, witness checks and second looks unchanged. Use `modulator explain --model deepseek/deepseek-flash` to inspect the policy. To override the reviewer for a build, give Pi `--modulator-review-model deepseek/deepseek-flash:high` or the headless harness `--review-model deepseek/deepseek-flash:high`. A standalone review accepts a level on `--model`. Pi also accepts `--thinking` for that role.

- **Skip review in Pi:** pass `--modulator-no-review` or run `/modulator review-off`.
- **Skip review in `dsh`:** add `fresh-self-review` to `disabled_rules` in your own config.

When automatic review is off, no rule checks that the diff was read unless you [turn on `inspect-diff`](../packs/universal/README.md#turn-on-inspect-diff). If a due review is skipped for another reason, such as failing checks or a spent budget, Pi shows a warning with the reason (on `stderr` without a UI).

### Focused checks in review

Reviewers should run only a small reproduction or a specific test file or case affected by the change. Leave full suites to CI or the operator. If a check cannot be narrowed, report the gap.

Pi's automatic reviewer has read and diff tools by default. Use this flag to let it run focused checks for the build and its follow-up reviews.

```sh
pi --modulator-role build --modulator-review-shell
```

The reviewer gets Bash in a disposable copy and up to 90 seconds per command. The prompt asks it to derive an expected result from the request and test it independently. Ember 1.1 also gets a prompt to exercise a guarantee under a permitted non-default option and check that the option actually took effect.

The copy includes installed dependency directories from Git projects. Commands receive an environment filtered for credential names. **Only enable this for trusted repositories and reviewers.** A shell can still access files outside the copy and the network. Output can reach the review provider.

Modulator checks recognizable test commands before execution in managed review shells. For example, it refuses `node --test` and allows `node --test test/routes.test.mjs`. It also checks the command when replaying a witness. The reviewer must judge which tests the change affects. The check cannot inspect arbitrary code inside a script. Hosts that run their own commands outside Modulator's hooks receive the same scope instructions without pre-execution enforcement.

---

## Replies cut off at the output limit

Pi can end a run when a reply reaches the model's output limit before calling a tool, for example while the model is still reasoning. In `build` and `review`, Modulator asks the model to continue, at most twice per session.

Each continuation is one extra billable request. It runs on every model, including inside the self-review session, without changing the thinking level. It does not run in `chat`, in `silent` mode, or after a configured spending or time limit is reached. If the reply is still cut off, the run stops with a warning, without finish checks or self-review.

---

## Frontier model exclusions

`fresh-self-review`, `use-edit-tools`, `batch-calls`, and the Elixir stack's `elixir-mix-exunit-guidance` do not run on models in the `frontier` group:

- **Excluded (`frontier` group):** Claude Opus or Sonnet (4 and later), Claude Fable or Mythos, any GPT-5, GPT-6, o3 or o4 model except the three listed below, Gemini 2.5 Pro or 3.x Pro, and Gemini 4 Argon, Carbon or Neon. The same exclusions apply to `gpt-*-latest` aliases (including `gpt-luna-latest`) and `gemini-pro-latest`. Other small models in those families—such as `gpt-5.4-mini`, `gpt-5.6-luna`, `gpt-6-luna-pro`, and `o4-mini`—also count as frontier models here.
- **Included (receive all workhorse rules and automatic self-review):** Claude Haiku, Gemini Flash, Gemini 4 Hydrogen, and `gpt-5-mini`, `gpt-5-nano`, and `gpt-6-luna` (including their dated, batch, and fast versions). Matching is by model name, so any model outside the excluded families and aliases also gets all rules, including billed self-review.

All other `build` rules run on every model. Teams can override `when.model` for any rule in `.modulator/pack.json`; see [Model Exclusions](../packs/README.md#model-exclusions).

---

## Review by another model

**Start with the witness check.** One or two models each try to break the finished build in a disposable copy of the project. Modulator runs their probes again in a fresh copy, so the builder gets only reproduced failures. After the repair, Modulator runs the same probes once more.

The witness check is off until you name a model. In Pi:

```sh
pi --modulator-role build --modulator-witness provider/model-a,other-provider/model-b
```

To use the witness check in every `build` in Pi, `dsh`, and Claude Code, put `witness_models` in `~/.config/modulator/config.json`, or let `init` pick a model from another family using credentials you already have:

```sh
modulator init --witness auto --write-user-config --dry-run
modulator init --witness auto --write-user-config
```

```json
{ "witness_models": ["provider/model-a", "other-provider/model-b"] }
```

A model of another family is the stronger check. If you have only one model family, use `self` (or `self:<thinking>`); `auto` saves `self` when only one family is available, running a new session of the build's own model to write the probes.

- **Interaction with review and second look:** The witness check replaces same-model `fresh-self-review`, unless you also choose an explicit review model (`--modulator-review-model`). Unlike `fresh-self-review`, the witness check runs for frontier build models too. A `build` can also configure a **second look** (`--modulator-second-look`), which runs once after the review passes or its findings are repaired; when a witness check replaces the review, the second look still runs, before the witness check.
- **Cost and safety:** Each witness provider bills a multi-request session and receives your changes and the task. The witness model and its probes can run shell commands, and the project copies are not a sandbox. See [cost, limits and safety](cli-and-configuration.md#witness-check-in-pi).
- **Standalone CLI (`modulator witness`):** Works in any Git repository after any coding agent (OpenCode, Hermes Agent, Codex, Cursor, Cline, Strix) and in CI, using the installed Pi to run the model. A standalone check has no build model, so it rejects a saved `self` or `self:<thinking>`. Override that setting with `--model provider/model` or let `--model auto` choose a model from your configured providers.
  ```sh
  modulator witness --spec spec.md --model provider/model   # uncommitted changes
  modulator witness --spec spec.md --model provider/model --base "$(git merge-base origin/main HEAD)"   # a whole branch
  ```
  Exits with `0` if no probe failed, `1` if a probe failed in a fresh copy, and `2` if the check could not finish. See [options and model choice](cli-and-configuration.md#standalone-witness-check-modulator-witness).

---

## Review settings by harness

| Harness | Isolated review | Choose the review model | Turn on the second look | Turn on the witness check | Reads `~/.config/modulator/config.json` |
| --- | --- | --- | --- | --- | --- |
| [Pi](cli-and-configuration.md#witness-check-in-pi) | On in `build` | `--modulator-review-model` | `--modulator-second-look` | `--modulator-witness` | All three models |
| [`dsh`](adapters/dsh-adapter.md#witness-check) | On in `build` | `review_model` plugin setting | `second_look` plugin setting | `witness` plugin setting | All three models |
| [Claude Code](adapters/claude-code-adapter.md#witness-check) | Off until you choose a reviewer | `review_model` in your config | `second_look_model` in your config | `witness_models` in your config | All three models |
| [Codex](adapters/codex-adapter.md#isolated-review-and-second-look) | Off until you choose a reviewer | `review_model` in your config | `second_look_model` in your config | None | `review_model`, `second_look_model` |
| [`modulator-harness`](headless-harness.md#witness-check) | On in `build` | `--review-model` | `--second-look` | `--witness` | All three models, with `--use-user-config` |

Hermes Agent has only the isolated review, on in `build` and always with the [model of the session or its subagents](adapters/hermes-adapter.md#review-of-a-build). OpenCode, Kilo Code, the Antigravity CLI, omp, Cursor, Cline, and Strix have none of these in-session checks; run [`modulator witness`](cli-and-configuration.md#standalone-witness-check-modulator-witness) after a build for a standalone check. In Pi, `dsh`, and Hermes, a frontier build model gets no isolated review by default, and no second look unless the witness check replaces that review.

[Your own config](cli-and-configuration.md#your-own-config) (`~/.config/modulator/config.json`) accepts `review_model`, `second_look_model`, and `witness_models`. A saved model turns its check on in each `build` of the harnesses above, and its provider bills each check. `modulator witness` reads only `witness_models`. A repository's `.modulator/config.json` cannot set these models. To skip a configured witness check for one Pi or `dsh` session, [give its flag or plugin option an empty value](cli-and-configuration.md#your-own-config).
