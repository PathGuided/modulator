# CLI, Configuration & Local Storage Reference

[Optional v2 model profiles](../research/trials/model-profiles.md#activate-a-reviewed-export) use `MODULATOR_MODEL_PROFILES` and `MODULATOR_PROFILE_CONTEXT`. The file supplies bounded reminders for an exact model, role, host and provider configuration. These settings are separate from archived v1 profiles.

Reference for the `modulator` CLI, your own config, `.modulator/config.json`, environment variables across Pi, DeepSeek Harness (`dsh`), Hermes Agent and OpenCode, in-session `/modulator` commands, local A/B runs, and local record storage.

**Contents**
- [Local CLI (`modulator`)](#local-cli-modulator)
- [Pre-build ambiguity check (`modulator check-spec`)](#pre-build-ambiguity-check-modulator-check-spec)
- [Standalone witness check (`modulator witness`)](#standalone-witness-check-modulator-witness)
- [Authoring and validating `.modulator/` rule packs](#authoring-and-validating-modulator-rule-packs)
- [Distilling and evaluating candidate rules locally](#distilling-and-evaluating-candidate-rules-locally)
- [Managing pack approvals](#managing-pack-approvals)
- [Your own config](#your-own-config)
- [Repository `.modulator/config.json`](#repository-modulatorconfigjson)
- [Environment variables and CLI flags](#environment-variables-and-cli-flags)
- [Second look in Pi](#second-look-in-pi)
- [Witness check in Pi](#witness-check-in-pi)
- [In-session `/modulator` commands (Pi)](#in-session-modulator-commands-pi)
- [Screening and A/B evaluation scripts](#screening-and-ab-evaluation-scripts)
- [Local storage and privacy](#local-storage-and-privacy)

---

## Local CLI (`modulator`)

Run commands through the linked `modulator` binary (or `node src/cli/modulator.mjs` from a source checkout):

| Command | What it does |
| --- | --- |
| `modulator status [--json]` | Shows the settings for this folder with their sources, the coding agents on this machine and the last session. |
| `modulator doctor [--json]` | Checks the setup and names a fix for each problem. The exit code is 1 when something needs a fix. |
| `modulator summary --follow` | Prints one line for each new action in this project, until Ctrl+C. |
| `modulator --version` | Prints the version. |

[Check that Modulator works](troubleshooting.md) explains these four. Other commands:

```sh
modulator --help
modulator explain --stack typescript-node --model openrouter/deepseek/deepseek-v3.2
modulator explain --adapter dsh --stack typescript-node
modulator trust check --repo .
modulator trust list --repo .
modulator records data-flow --repo .
modulator scorecard --markdown
```

`replay` evaluates a v2 event trace, Pi JSONL transcript, or archived PostgreSQL 17 HTML report offline at `$0`. Passing `--verify-determinism` replays the trace twice through fresh engine instances and verifies matching SHA-256 digests:

```sh
modulator replay docs/pg17-sysver/index.html --run vanilla-1 --verify-determinism --scorecard
```

## Pre-build ambiguity check (`modulator check-spec`)

`modulator check-spec` inspects a specification before a build and lists up to 12 sentences that two careful developers would implement differently, with a concrete situation, observable outcomes under reading A and reading B, and which reading the model would choose if left unsettled. It never auto-votes silently: the author picks the intended readings and optionally writes a spec copy with a `## Settled readings` block prepended.

```bash
modulator check-spec spec.md --model provider/build-model --json > /tmp/items.json
# Review the numbered items and write answers (e.g. {"1":"A","2":"B"} or custom text):
modulator check-spec spec.md --items /tmp/items.json --answers /tmp/answers.json --out spec.settled.md
```

- `--model <provider/model[:thinking]|auto>`: model to inspect the spec (recommended: the build model; default: `auto`). Modulator sends one request without tools through Pi's library, with the credential that Pi has for that provider.
- `--max-items <1..12>`: maximum two-way ambiguities to list (default: `12`).
- `--items <path>`: reuse saved `--json` output from an earlier run offline without another model call.
- `--answers <path>` requires the `--items` file you reviewed. A new inspection can change the order of the items or swap A and B. Map item numbers to `"A"`, `"B"`, `"skip"`, or custom text.
- `--out <path>` writes a spec copy with the selected readings prepended under `## Settled readings`. It requires `--answers` and only overwrites an existing file with `--force`.

**Behind a proxy,** set `NODE_USE_ENV_PROXY=1` with `HTTPS_PROXY` or `HTTP_PROXY`, and `NO_PROXY` for hosts to reach directly. This needs Node.js 22.21 or a later 22, or 24 or later. Without `NODE_USE_ENV_PROXY`, requests to most providers go out directly. This also applies to [`modulator witness`](#standalone-witness-check-modulator-witness) and `modulator-harness`. None of the three reads the `httpProxy` setting of Pi.

## Standalone witness check (`modulator witness`)

`modulator witness` runs the [witness check](#witness-check-in-pi) once on a change in a Git checkout. It needs no session, hook or project setup, so it also works after a build in OpenCode, Hermes Agent, Codex, Cursor or Aider, in a script and in CI. Another model writes probes in a disposable copy of the project. Modulator runs each probe again in a fresh copy and reports only those that fail there too.

```sh
modulator witness --spec spec.md                                   # uncommitted changes
modulator witness --prompt "Return 0 for an empty list" --model provider/model-a,other-provider/model-b
modulator witness --spec spec.md --base "$(git merge-base origin/main HEAD)" --json > /tmp/witness.json
modulator witness --spec spec.md --save-probes /tmp/probes         # keep the failing probes
```

| Option | Purpose |
| --- | --- |
| `--spec <path>`, `--prompt <text>` | The task that the change must meet. At least one is required. With both, the prompt comes first. |
| `--model <model[,model]\|auto>` | One or two `provider/model[:thinking]` names. Each checks the same change. |
| `--base <git-ref>` | Check everything that differs from this commit, committed or not. The default is `HEAD`, so only uncommitted changes count. |
| `--cwd <dir>` | A directory in the checkout. The check always covers the whole repository. `--spec` and `--save-probes` stay relative to the current directory. |
| `--timeout-ms <ms>` | Time limit for the whole check. Without it, each model's search has [the usual limit](#cross-harness-settings) of ten minutes. |
| `--save-probes <dir>` | Keep the failing probes in this directory, which must be outside the checkout. Existing files stay. If the report names a path in the repository for a probe, copy it there before you run its command. |
| `--json` | Print one JSON object on stdout: `ok`, `status` (`pass`, `fail`, `no-change` or `error`), `root`, `base_sha`, `models`, `checks`, `witnesses`, `cost_usd` and `elapsed_ms`, with `saved_probes` and `error` if they apply. `cost_usd` is `null` if a cost is not known. Wrong option names are reported on stderr only. Save the output outside the checkout or in a file that Git ignores. The shell creates the file before the check starts, so a new file in the checkout counts as a change and can start a billed check. |

**Models.** The first of these that is set decides: `--model`, `MODULATOR_WITNESS`, `witness_models` in [your own config](#your-own-config), then `auto`. `auto` takes a model from a provider that has a credential in Pi's configuration or the environment, and prints its name. It does not know which model made the change, so name one of another family if you can. `self` is an error, because there is no build model.

| Exit code | Meaning |
| --- | --- |
| `0` | No probe failed, or there is no change to check. |
| `1` | At least one probe failed again in a fresh copy, even if another model did not finish. |
| `2` | The check is not complete: wrong options, no Git checkout, no usable model, or a model that failed or ran out of time. |

**On a branch**, use the merge base as in the example. With `--base main`, commits that `main` got later look like changes that the branch removed. In CI, fetch enough history for the merge base, for example with `fetch-depth: 0` in `actions/checkout`.

The command needs Pi installed, because it uses Pi's library to run the models. It does not start a `pi` program. Behind a proxy, set the [variables named for `check-spec`](#pre-build-ambiguity-check-modulator-check-spec). The [cost, limits and safety notes](#witness-check-in-pi) of the check in Pi apply: each provider bills several requests and receives the task and the files that its model reads, and the copies are not a sandbox. In CI, do not run it on changes from people you do not trust. The checkout and its Git index stay as they are. The failing probes are evidence to compare with the specification, and a pass does not prove that the change is correct.

## Authoring and validating `.modulator/` rule packs

List built-in detectors, transformations, and `{fact}` template placeholders before drafting rules (`--json` emits machine-readable schemas):

```sh
modulator detectors --json
modulator transforms --json
modulator facts --json
```

To hold a finish until a command has passed on the files you name, start from the example in [Require a command after editing files](../packs/README.md#require-a-command-after-editing-files).

Scaffold a starter team pack, stamp its canonical SHA-256 digest after editing, and validate it against the JSON schema, trusted registry, adapter capability profile (`--adapter pi|dsh|opencode|opencode2|hermes|claude-code|codex|agy`), privilege boundary, generalizability lint, and repository-level rule ID collisions:

```sh
modulator rule init --repo . --id my-team
modulator rule digest .modulator/pack.json --write
modulator rule validate .modulator/pack.json --repo . --adapter pi
```

`rule init` creates `.modulator/pack.json` and `.modulator/config.json` (when absent) and refuses to overwrite an existing pack unless `--force` is passed.

## Distilling and evaluating candidate rules locally

Keep transcripts, audit labels, and intermediate artifacts in a private directory outside the target repository. Set `WORK` to that private directory, `SESSION` to a local Pi JSONL transcript or v2 event stream, and `REPO` to the target checkout:

```sh
# 1. Mine recurring failure clusters
modulator distill mine "$SESSION" --min-occurrences 2 --out "$WORK/clusters.json"

# 2. Draft a deterministic candidate pack and plain-English review dossier
modulator distill draft "$SESSION" --cluster "$CLUSTER" --repo "$REPO" \
  --pack-out "$WORK/pack.json" --dossier-out "$WORK/review.md"

# 3. Run a Stage 1 silent trial (verifies zero baseline interference)
modulator distill trial --rule "$WORK/pack.json" --rule-id "$RULE_ID" \
  --events "$EVENTS" --repo "$REPO" --out "$WORK/trial.json"
```

When `distill trial` returns `verdict: "audit_required"`, inspect each record ID listed in `audit_sample_ids` and create `$WORK/labels.json` mapping each sampled ID to `true` (false positive) or `false` (valid opportunity). Re-run with `--labels` to export normalized events and observer records for 1-turn checkpoint screening:

```sh
modulator distill trial --rule "$WORK/pack.json" --rule-id "$RULE_ID" \
  --events "$EVENTS" --repo "$REPO" --labels "$WORK/labels.json" --out "$WORK/silent.json" \
  --records-out "$WORK/records.jsonl" --events-out "$WORK/normalized-events.jsonl"
```

After running checkpoint screening (`screen.json`) and paired task runs (`paired.json`) per the [rule measurement workflow](../skills/modulator-rule/SKILL.md#5-measure-before-activation), compute the lifecycle verdict (`keep`, `revise`, `drop`, or `not_enough_runs`):

```sh
modulator distill decide --silent "$WORK/silent.json" \
  --screen "$WORK/screen.json" --paired "$WORK/paired.json" --json
```

Omit unavailable later stages for an early gate check; supplying `--paired` requires a matching `--screen` report for the same rule. The same functions are exported programmatically from [`@pathguided/modulator/distill`](../src/distill/index.mjs) (`mineTranscriptFiles`, `draftRule`, `lintRuleGeneralizability`, `buildReviewDossier`, `runSilentTrial`, `decideRuleLifecycle`).

### Comparing how models work

`distill habits` reads sessions saved by Claude Code, Codex, Antigravity or Pi and compares working habits by model: how many operations each response makes, whether look-ups run one at a time, and whether a check follows the last edit.

```sh
modulator distill habits ~/.codex/sessions/2026/12/*/*.jsonl ~/.claude/projects/my-project/*.jsonl
```

It runs locally and reports counts, never code, commands or file paths from a session. A shell command that runs three look-ups counts as three operations, so agents that work mainly through a shell compare fairly with agents that use separate tools. Sessions with no detected edit or fewer than 8 responses are left out (`--min-turns`). Text-only replies count as responses. Sessions that switch models appear under `mixed`. Missing model names and names outside the supported identifier format appear under `unknown`.

The counts are estimates. The importer reads command patterns without executing them. It skips known failed edits and assumes edits with no recorded result took effect. Explicit file edits count even in temporary directories. The diff metric counts direct patch requests and excludes piped or redirected output. It cannot tell whether someone read the patch. A compound command's exit status cannot identify which operation failed, so the report leaves those failures out of the retry count. A difference between two models can also come from the agent or the tasks, so use it to find ideas for rules and then test them.

## Managing pack approvals

`trust check` exits with status `1` when a discovered `.modulator/` team pack lacks a matching `(canonicalRepoPath, packId, sha256Digest)` approval. Review the pack contents first, then approve by explicit `--pack-id` (omitting `--pack-id` approves all discovered team packs in `--repo`):

```sh
modulator trust check --repo .
modulator trust approve --pack-id my-team --repo .
modulator trust revoke my-team --repo .
```

## Your own config

Modulator works without any config file. To keep a choice for every project and harness, save it in your own config:

```sh
modulator config set opinions functional-js,minimal-changes
modulator config set witness_models self:low
modulator config show
```

| Command | What it does |
| --- | --- |
| `modulator config path` | Prints where the file is. |
| `modulator config show` | Prints each setting that applies in this project and where it comes from. Add `--adapter <harness>` to see it as that harness does. |
| `modulator config init` | Creates the file if there is none. |
| `modulator config set <key> <value>` | Checks the value, then saves it. Separate the entries of a list with commas. |
| `modulator config unset <key>` | Removes a setting. |
| `modulator config validate` | Checks this file and the project's `.modulator/config.json`. The exit code is 1 when either has a problem. |

`set` and `unset` keep the other settings and save the previous version as `config.json.bak`. `path`, `show`, `init`, `set`, `unset` and `validate` accept `--json`.

| System | File |
| --- | --- |
| macOS, Linux | `~/.config/modulator/config.json`, or `$XDG_CONFIG_HOME/modulator/config.json` |
| Windows | `%APPDATA%\modulator\config.json`. If there is none, `%USERPROFILE%\.config\modulator\config.json` is read. |

All settings are optional:

```json
{
  "opinions": ["functional-js", "minimal-changes"],
  "disabled_rules": ["batch-calls"],
  "review_model": "provider/review-model",
  "second_look_model": "provider/other-model:high",
  "witness_models": ["provider/witness-model", "other-provider/witness-model:high"]
}
```

| Setting | Meaning | Read by |
| --- | --- | --- |
| `mode` | `active`, `silent` or `off` | Every harness |
| `role` | `build` runs the finish checks in every new session, `chat` only after a build command. The default is `chat`. | Every harness except `modulator-harness`, which names the role in its command |
| `notices` | `off` hides the lines in the chat about what Modulator does. The default is `on`. | Every harness that shows them |
| `opinions` | [Style preferences](../packs/opinion/README.md) for builds | Every harness |
| `disabled_rules` | IDs of rules and [built-in guards](#built-in-guards) to turn off. They add to the project's list. | Every harness |
| `review_model` | Another model for the review of a build | Pi, `dsh`, Claude Code, Codex |
| `second_look_model` | A model that looks for remaining mistakes after the review | Pi, `dsh`, Claude Code, Codex |
| `witness_models` | One or two models that test a finished build. `self` is the build's own model. | Pi, `dsh`, Claude Code, [`modulator witness`](#standalone-witness-check-modulator-witness) |

**A saved model runs in every `build` of those harnesses, and its provider bills you.** `modulator-harness` reads this file only with `--use-user-config`.

The first of these that is set decides:

1. A command-line flag or plugin option
2. The variable of one harness, such as `PI_MODULATOR_WITNESS`
3. The shared variable, such as `MODULATOR_WITNESS`
4. Your own config. For `mode`, the project's config comes before yours.
5. The project's `.modulator/config.json`
6. Automatic detection and defaults

An empty variable means no model, so you can turn a check off for one session:

```sh
MODULATOR_WITNESS="" pi --modulator-role build
MODULATOR_REVIEW_MODEL="" MODULATOR_SECOND_LOOK="" pi --modulator-role build
```

A project's `.modulator/config.json` cannot set models or opinions. Modulator warns and ignores your own config if it is inside the project. It also warns and skips any setting or value that it does not recognize.

Before you trust a folder in Claude Code, [check the project's `.claude/settings.json`](adapters/claude-code-adapter.md#security). Once you trust the folder, Claude Code can load witness settings from `env` in that file. The selected providers can receive your code and bill you for requests.

## Repository `.modulator/config.json`

All adapters read `.modulator/config.json` independently of `.modulator/pack.json` trust approval. Inspect it separately when reviewing a repository: it can enable bundled stack packs, disable rules by ID, choose a default mode (`active`, `silent`, `off`), or tighten byte/retry budgets, though it cannot grant tool permissions, raise spending limits, or set the role (use `MODULATOR_ROLE` or `--modulator-role`).

```json
{
  "schema_version": "pathguided-modulator-config/v2",
  "extra_stacks": ["git"],
  "disabled_rules": ["fresh-self-review"]
}
```

The file is optional, and most projects do not need it. `extra_stacks` adds packs to the detected ones. `stacks` replaces detection, so use it only when you want a fixed list: a language that is added later then has no rules until someone adds it to the list. `modulator init --stack <names>` writes that list.

Use `modulator explain --repo . --adapter <pi|dsh|opencode|opencode2|hermes|claude-code|codex|agy|kilo|omp|cursor|cline|strix>` (or `/modulator explain` inside Pi) to inspect the effective rules after config and pack resolution.

## Unresolved checks in Pi

A build can end while a finish check is still open, because [refusals are limited](../packs/README.md#unresolved-checks-and-self-review). Pi's exit code stays the same, but scripts can read the open checks, including those with `"blocks_review": false`:

- **`modulator_complete_build`:** `details.unresolvedChecks` lists each open check with its `ruleId`, `reason`, `message` and `blocksReview`. The list is empty when none is open. `details.ok` means only that the build ended.
- **An ordinary stop:** the session gets a `modulator-unresolved-checks` custom entry with the same list in `data.checks`. `--mode json` prints it as an `entry_appended` event. The model does not see it. There is no entry when no check is open.

The list covers one finish. Once a finish ends, its open checks are closed, and a later finish lists them only if they are triggered again. In `silent` mode nothing is enforced, so there is no list.

## Automatic stack packs

With no explicit stack selection, discovery uses local markers to choose [bundled packs](../packs/README.md#bundled-packs). An explicit list replaces discovery. Include every stack you want, for example `MODULATOR_STACK=go,git` or `MODULATOR_STACK=flutter,flutter-strict`. The [`git`](../packs/stack/git/README.md) and [`flutter-strict`](../packs/stack/flutter-strict/README.md) packs are opt-in.

[OpenCode](adapters/opencode-adapter.md#bundled-pack-compatibility) can keep compatible reminders when it detects a stack automatically. For an explicit selection, disable any unsupported finish check.

Start at the checkout root when the task spans packages. A host can discover a stack from the root while a file operation starts in a subdirectory. File checks stop at their working boundary and may miss a manifest above it. For a particular file, compare the operation and the owning package with [`modulator explain --file`](stack-explain.md).

In the table, a JavaScript dependency means an entry in `dependencies` or `devDependencies` of `package.json`.

| File | Pack |
| --- | --- |
| `mix.exs` | `elixir` |
| `react`, `@angular/core`, `vue` or `convex` as a dependency | [`react`, `angular`, `vue` or `convex`](web-signals.md), respectively |
| `valdi_core` as a dependency or a recognized Valdi Bazel declaration | [`valdi`](web-signals.md) |
| A `tailwindcss` dependency and a single unambiguous CLI stylesheet input | [`tailwind`](../packs/stack/tailwind/README.md) |
| `openapitools.json` with a supported local mapping and the generator CLI in the same package | [`openapi`](openapi-signals.md) |
| Django entry point or dependency in `manage.py`, `pyproject.toml` or `requirements.txt` | [`django`](schema-guidance.md) |
| Rails declared in `Gemfile` or `gems.rb` | [`rails`](schema-guidance.md) |
| `package.json` with a versioned pnpm manager or adjacent pnpm lockfile | [`pnpm`](tooling-guidance.md) |
| `pyproject.toml` with uv settings or a project section beside `uv.lock` | [`uv`](tooling-guidance.md) |
| A standard base Compose file with service definitions | [`docker-compose`](tooling-guidance.md) |
| A tracked `.tf` configuration with a recognized block | [`terraform`](tooling-guidance.md) |
| Gradle launcher, wrapper JAR, versioned properties and build or settings file | [`gradle`](build-tool-signals.md) |
| A dedicated Ruff configuration or a `tool.ruff` table or subtable in `pyproject.toml` | [`ruff`](build-tool-signals.md) |
| `tsconfig.json`, or a `package.json` that lists `typescript` in `dependencies` or `devDependencies` | `typescript-node` |
| A `package.json` that lists `next` in `dependencies` or `devDependencies` | [`nextjs`](behavior-context.md) |
| A `package.json` that lists `expo` in `dependencies` or `devDependencies` | [`expo`](behavior-context.md) |
| A `package.json` that lists `prisma` or `@prisma/client` in `dependencies` or `devDependencies` | [`prisma`](stack-signals.md) |
| `Cargo.toml` | [`rust`](../packs/stack/rust/README.md) |
| `go.mod` | [`go`](../packs/stack/go/README.md) |
| `pytest.ini`, or pytest configured or listed in `pyproject.toml`, or configured in `setup.cfg` or `tox.ini` | [`python-pytest`](../packs/stack/python-pytest/README.md) |
| `mypy.ini` or `.mypy.ini`, or mypy configured in `pyproject.toml` or `setup.cfg` | [`python-mypy`](../packs/stack/python-mypy/README.md) |
| `build.gradle.kts` or `build.gradle` with Android Compose enabled or an AndroidX Compose dependency | [`jetpack-compose`](mobile-signals.md) |
| `Package.swift` with a declared Apple platform and a production target | [`swiftui`](mobile-signals.md) |
| `pubspec.yaml` with a direct Flutter SDK dependency | [`flutter`](mobile-signals.md) |

- **Where it looks:** the folder where Pi started, or the checkout root in DSH, OpenCode, Claude Code, Codex and the Antigravity CLI, and files tracked by Git up to four folders below it. It skips `node_modules`, `deps`, `_build`, `vendor`, `test`, `tests`, `fixtures`, `__fixtures__` and `examples`, links that leave the project, and files over 1 MiB. A malformed `package.json` is ignored.
- Detection normally checks root markers first, then up to 200 tracked candidates per name or marker group, ordered by depth and path. Terraform configuration filenames come from the Git index even at the root. If your project falls outside that range, set `MODULATOR_STACK` explicitly or use `modulator explain --stack typescript-node` to inspect a specific stack.
- Discovery also skips `package.json`, `tsconfig.json` and Valdi Bazel markers in `__tests__`, `dist`, `.next` and `.expo`. A link to one of these files cannot establish ownership. A tracked target in an eligible workspace package still counts at its own path.
- **When the rules apply:** only in `build`. Changes are tracked from the moment the session enters `build`.
- **Cost:** in `build`, Modulator hashes the files of each loaded stack with a finish check after each edit and shell command. In a test project with 2,000 TypeScript files this added about 0.3 seconds each time. The [Next.js and Expo reminders](behavior-context.md) only inspect package metadata for file tools.
- **Large projects:** Modulator cannot verify a stack's finish check when the stack has more than 4,000 files or 16 MiB of input, or when its files could not be listed or read since the session started. It then turns that check off, also for a stack that you named. The finish is not refused for it, self-review and the other rules still run, and the check is never recorded as passed. In Pi, `/modulator status` and `/modulator explain` give the reason. If the project drops below the limit during the session, the check applies again.
- **Projects without a TypeScript compiler:** the TypeScript finish check is also off when no task file (such as `package.json` or a `Makefile`) names a type checker and no compiler is in `node_modules` or on `PATH`. If your project checks types in another way, name the command in a `package.json` script. The check then applies again.
- **Rust, Go and Python projects without the tool:** the check is off when its command is not installed, could not start or found no tests. It applies again once the command has worked.
- Use [`modulator explain --file PATH`](stack-explain.md) to check the file, operation and project evidence for each applicable stack reminder. Add `--operation edit` or `--operation write` to inspect that operation against the current contents.
- **See what was loaded:** `modulator explain`, `/modulator explain` and `/modulator status` name the file that caused each pack to load.
- **Turn it off:** set `"stacks": []` in `.modulator/config.json`, or use `none` as the value of `MODULATOR_STACK`, `--modulator-stack` or `/modulator stack`.

In a repository with several languages, each language with a marker loads its pack. Detection runs at every session start, so a `Cargo.toml` added in `services/worker` loads the Rust pack in the next session.

Any choice of stacks replaces detection: a `stacks` list in the config (even an empty one), the variable, the flag, or a stack pack passed by path. `extra_stacks` does not. A config file made by an earlier `modulator init` or `modulator rule init` contains a `stacks` list; remove that line to use detection.

`modulator replay`, `distill trial`, `scripts/ab.mjs`, the [headless harness](headless-harness.md) and Pi's isolated reviewer never detect stacks.

### Built-in guards

Beside the rules in packs, Modulator has built-in guards, for example one that names the clients of an edited HTTP route. They depend on the type of the edited file and not on stack packs, so they also work with `"stacks": []`. Reading and import guards cover many languages. Most contract guards read only JavaScript and TypeScript. Pi, Hermes and `modulator-harness` run most of them.

`modulator explain` lists each guard, its ID and whether it is on. Use the ID in `disabled_rules` to turn a guard off.

## Environment variables and CLI flags

Most settings belong in [your own config](#your-own-config) or the [project's config](#repository-modulatorconfigjson). Use a variable for one session or in CI. The shared `MODULATOR_*` variables work in every harness that has the feature.

**Multi-host override:** to use another value in one harness, put its name before the variable: `PI_`, `DSH_`, `HERMES_`, `OPENCODE_` (1.x and 2.x), `CLAUDE_`, `CODEX_`, `AGY_`, `KILO_`, `OMP_`, `CURSOR_`, `CLINE_` or `STRIX_`. For example, `DSH_MODULATOR_WITNESS` replaces `MODULATOR_WITNESS` in `dsh`, even when it is empty. The exception is `DISABLE_RULES`, where both lists apply.

In a shell, `modulator explain --adapter <pi|dsh|opencode|opencode2|hermes|claude-code|codex|agy|kilo|omp|cursor|cline|strix>` reads the stack, disabled-rule and storage variables of the named adapter. `--stack` replaces the stack variable. Either source adds to `stacks` in `.modulator/config.json`. Without any of them, it shows the [automatic stack packs](#automatic-stack-packs).

The `trust`, `records` and `scorecard` commands use Pi's storage variables. For example, `PI_MODULATOR_STATE_DIR` takes precedence over `MODULATOR_STATE_DIR`. Use `--state-dir` to change the default folder. A separate trust-store or records variable such as `PI_MODULATOR_TRUST_STORE` or `MODULATOR_RECORDS_DIR` still overrides that default.

To target DSH or OpenCode even when those overrides are set, replace `<state_dir>` with the adapter's actual state folder. Use `--trust-store <state_dir>/trust-store.json` for approvals and `--records-dir <state_dir>/records` for records and scorecards. Check the paths with `modulator trust list --json` and `modulator records data-flow --json` using the same flags before changing data.

### Cross-harness settings

| Shared variable | Pi CLI flag | Default | Purpose |
| --- | --- | --- | --- |
| `MODULATOR_ROLE` | `--modulator-role <chat\|build\|review\|ambient\|off>` | `chat` | Select the active role at session start. Finish checks, stack rules, and self-review need `build`. In Pi, [a notice](#notice-in-the-default-role) says so if you did not choose a role. |
| `MODULATOR_MODE` | `--modulator-mode <active\|silent\|off>` | `active` | Deliver rules, observe silently (`0` injected bytes), or disable hooks. |
| `MODULATOR_STACK` | `--modulator-stack <names\|none>` | [detected](#automatic-stack-packs) | Enable comma-separated bundled stack packs (e.g. `typescript-node,elixir`), or `none`. |
| `MODULATOR_DISABLE_RULES` | *(config / env)* | *(none)* | Disable comma-separated rule IDs after pack resolution, in addition to `disabled_rules` in `.modulator/config.json` and the user config. The lists of the shared variable and the variable of a harness add up. |
| `MODULATOR_STATE_DIR` | `--state-dir` *(CLI)* | `$XDG_STATE_HOME/modulator` or `~/.local/state/modulator` *(falls back to existing `pi-modulator`)* | Out-of-repo directory for `trust-store.json`, `records/`, and `scratch/`. |
| `MODULATOR_WITNESS` | `--modulator-witness <model[,model]>` | `witness_models` in [your own config](#your-own-config), otherwise off | Let one or two other models, each `provider/model[:thinking]` or `self[:thinking]` for the build's own model, test a finished `build` and report only failures that Modulator reproduced. See [the guide for each harness](#witness-check-in-pi). `modulator-harness` reads the shared variable or `--witness`, not your own config. [`modulator witness`](#standalone-witness-check-modulator-witness) reads the shared variable and your own config, and does not accept `self`. |
| `MODULATOR_WITNESS_TIMEOUT_MS` | *(env only)* | `600000` | Time limit for each witness model, in milliseconds. |
| `MODULATOR_NOTICES` | *(env only)* | `notices` in [your own config](#your-own-config) | `off` hides the lines in the chat about what Modulator does. The checks stay on. |
| `MODULATOR_OPINIONS` | *(env only)* | `opinions` in [your own config](#your-own-config) | Turn on comma-separated [style preferences](../packs/opinion/README.md). An empty value turns them off. |
| `MODULATOR_USER_CONFIG` | *(env only)* | [depends on the system](#your-own-config) | Use another file for your own config. An empty value uses none. |
| `MODULATOR_FAMILY_POLICY` | *(env only)* | `on` | Set to `off` to disable automatic per-family runtime policies and per-workload reasoning bounds (inspect active policies with `modulator explain --model <provider/model>`). |
| `MODULATOR_<WORKLOAD>_THINKING` | *(env only)* | *(automatic per family)* | Override thinking level (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`) for one workload in Pi and `modulator-harness`, where `<WORKLOAD>` is `BUILD`, `REVIEW`, `WITNESS`, `SECOND_LOOK`, or `REPAIR`. Explicit `:thinking` suffixes on model flags still take precedence. |
| `MODULATOR_SHADOW=1` | — | `0` | Observe proposed actions without injecting messages or blocking calls (`silent` mode). |

### Pi-specific and storage overrides

| Pi CLI flag | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `--modulator-no-review` | `MODULATOR_NO_REVIEW=1` / `PI_MODULATOR_NO_REVIEW=1` | `0` | Skip automatic isolated review at `build` completion. No rule then checks that the diff was read, unless you [turn on `inspect-diff`](../packs/universal/README.md#turn-on-inspect-diff). |
| `--modulator-review-model <provider/model[:thinking]>` | `MODULATOR_REVIEW_MODEL` / `PI_MODULATOR_REVIEW_MODEL` | *(the build's model)* | Use another model for the isolated review of a `build`. Pi must be signed in to its provider, which bills the review and receives the attached spec, your messages, the diff and the files that the reviewer reads. The build's model still decides whether the review runs: frontier models get none. |
| `--modulator-second-look <provider/model[:thinking]>` | `MODULATOR_SECOND_LOOK` / `PI_MODULATOR_SECOND_LOOK` | *(none)* | Ask another model once where a `build` may still be wrong. Runs after the review, or without one if a witness check replaces it. See [second look in Pi](#second-look-in-pi). |
| `--modulator-spec <path>` | `MODULATOR_SPEC` / `PI_MODULATOR_SPEC` | *(none)* | Parse and attach a `spec.md` file at startup. The isolated review of a `build` receives its full text as attached; attach it again after editing it. The agent can `read` this file outside the checkout, but no file beside it, while it is attached and unchanged. |
| *(env only)* | `PI_MODULATOR_INLINE_FAILURES` | `0` | When `modulator-harness` truncates a failed Bash command, the stored file can include up to eight earlier diagnostic excerpts. The preview points to their line range. Set to `1` to also show the first excerpt when it fits without removing compacted text or flagged landmarks. |
| *(env only)* | `PI_MODULATOR_REMINDER_CHANNEL` | `steer` | Deliver mid-session reminders in Pi and `modulator-harness` as standalone `[Modulator]` steering turns at `turn_end`. Set to `tool_result` to append them to the end of tool results instead. |
| *(env only)* | `MODULATOR_OFF=1` / `PI_MODULATOR_OFF=1` | `0` | Disable Pi extension hooks completely. |
| *(env only)* | `MODULATOR_TRUST_STORE` / `PI_MODULATOR_TRUST_STORE` | `<stateDir>/trust-store.json` | Override the SHA-256 trust store file path. |
| *(env only)* | `MODULATOR_RECORDS_DIR` / `PI_MODULATOR_RECORDS_DIR` | `<stateDir>/records` | Override the local JSONL intervention records directory. |
| *(env only)* | `MODULATOR_CAPTURE_EVENTS=1` / `PI_MODULATOR_CAPTURE_EVENTS=1` | `0` | Persist [raw v2 replay logs](#local-storage-and-privacy) under `<stateDir>/events`. |
| *(env only)* | `MODULATOR_EVENTS_DIR` / `PI_MODULATOR_EVENTS_DIR` | *(unset)* | Enable raw event capture in a private directory outside the checkout. |

## Second look in Pi

With `--modulator-second-look`, a second model reads the task and the diff once per session, after the isolated review passed or the agent repaired all its findings. If a [witness check](#witness-check-in-pi) replaces that review, the second look runs before the witness check instead. It has no tools. It names the three sections of the attached spec that the change most likely still breaks, or one to three requirements from your messages if there is no spec with at least three headings.

The agent gets these as places to check, not as findings, and is told to leave code that already follows the specification as it is.

- **When it runs:** only in `active` mode and the `build` role, after a completed review or in place of one that a witness check replaces. There is none if reviews are off, if the agent rejected a finding, or if a finish check is unresolved. If the build's model gets no review, there is a second look only with a witness check that replaces the review.
- **Cost:** its provider bills one request and receives the spec, your messages and the diff, including new files that Git does not ignore. The request counts toward `max_spend_usd` and `max_elapsed_ms`. The edits that follow use the normal spending and time limits too, and get another review only if the review limit allows one.
- **Limits:** three minutes, and 600,000 characters for the task and diff together. `xhigh` and `max` thinking are lowered to `high`. Without a thinking level in the model name, it uses the session's level.
- **If it fails**, or a limit is reached, you get a warning and the build finishes normally.

Choose a model other than the build's. Modulator warns if they are the same.

## Witness check in Pi

This section describes Pi. The check works the same way in [`dsh`](adapters/dsh-adapter.md#witness-check) (`DSH_MODULATOR_WITNESS`), [Claude Code](adapters/claude-code-adapter.md#witness-check) (`CLAUDE_MODULATOR_WITNESS`) and [`modulator-harness`](headless-harness.md#witness-check) (`--witness`). Their guides describe what differs, such as the program that runs the models.

With `--modulator-witness`, another model tries to break a finished build. It works in a disposable copy of the project, where it reads the task and the change and writes up to three small probes in the project's own language. Modulator then runs each probe again in a fresh copy. A probe that passes, or that does not compile or load, is dropped. If none is left, the build finishes without an interruption.

```sh
pi --modulator-role build --modulator-spec spec.md --modulator-witness provider/other-model
pi --modulator-role build --modulator-witness provider/model-a,other-provider/model-b
```

The agent gets the failing probes with their output as observations, and is told to check them against the specification and to leave code that already follows it as it is. When it finishes again after a change, Modulator runs the same probes on the new code. Those that still fail hold the build once more, and only once. When that check ends, a notice names any probes that still fail. With two models, the second one then checks the repaired change without seeing the probes of the first.

- **When it runs:** only in `active` mode and the `build` role, for a change in a Git repository, after all finish checks pass. Each model runs once per session. `--modulator-no-review` and `/modulator review-off` turn it off too.
- **Self-review:** the witness check replaces the self-review by the build's own model. If you set a [review model](#pi-specific-and-storage-overrides), that review still runs first. A [second look](#second-look-in-pi) runs before the witness check.
- **Cost:** each provider bills a session with several requests, and receives the spec, your messages, and the files and output that its model reads. This counts toward `max_spend_usd` and `max_elapsed_ms`. Running the probes again costs nothing.
- **Limits:** ten minutes for each model, 90 seconds for each probe run, and 600,000 characters for the task and diff together. A probe that does not end in time counts as a failure. `xhigh` and `max` thinking are lowered to `high`.
- **If it fails**, or a limit is reached, you get a warning and the build finishes normally, without a self-review.

The model can run shell commands on your computer, and so can its probes. The copies keep their edits out of your project, but they are not a sandbox: a command can still reach other files and the network. The copies include installed dependencies, such as `node_modules`, but no other files that Git ignores. Environment variables that look like credentials are removed from these commands and probes. Where a separate `pi` program runs the model, as in `dsh` and Claude Code, the model's commands keep those of its provider. Use models that you would also let run as an agent.

Choose models other than the build's, best of another family. Modulator warns if you name the same one. If you have only one model, `self` or `self:<thinking>` uses the session's current model on purpose, without that warning.

## In-session `/modulator` commands (Pi)

| Command | Effect |
| --- | --- |
| `/modulator` or `/modulator status` | Show active engine, role, model, attached spec, mode, packs, and storage paths. |
| `/modulator summary` | Show what Modulator did in this session, as [`modulator summary`](#local-cli-modulator) does. The model does not see it. |
| `/modulator explain` | Show active, overridden, disabled, and rejected rules with pack origins and SHA-256 digests. |
| `/modulator trust [check\|list\|approve [pack-id]\|revoke <pack-id>]` | Check, approve, list, or revoke `.modulator/` team pack digests for the current repository. |
| `/modulator chat` | Switch to the low-cost `chat` role (`0` start bytes, no finish gates or review sessions). |
| `/modulator build [specPath]` | Switch to `build` role, optionally attach `specPath`, and enable build completion tools. Its `start` rules, such as `environment-facts`, arrive [with your next prompt](#start-rules-after-a-role-switch). |
| `/modulator review [specPath]` | Switch to `review` role, optionally attach `specPath`, and enable review completion tools. The model gets a [review brief](#review-brief) with your next prompt. See [verdicts in a review](#verdicts-in-a-review). |
| `/modulator stack [names\|none]` | Enable comma-separated stack packs for the session. `none` clears session stacks and turns off [automatic stack packs](#automatic-stack-packs); `.modulator/config.json` stacks still apply. Without a name, automatic loading resumes. |
| `/modulator review-off` or `/modulator review-on` | Disable or enable automatic isolated review when finishing a `build`. Finishing while it is off does not use up the session's review limit. |
| `/modulator silent` or `/modulator active` | Observe proposed actions locally (`0` injected bytes) or deliver them. |
| `/modulator off` | Disable all modulation hooks and tools for the current session. |
| `/modulator spec [path]` | Parse and attach `spec.md` (omit `path` to clear). |
| `/modulator load <id\|path\|url> [sha256]` | Load an [archived v1 profile](v1-compatibility.md) without restarting Pi. |
| `/modulator ambient` | Switch to `ambient` role in v1 compatibility mode (maps to `chat` in v2). |

### Activity lines

In the terminal UI, Pi shows one dim line in the chat each time Modulator does something:

```
Modulator · on. Start with /skill:modulator-spec <goal>
Modulator · showed the current lines after a failed edit
Modulator · finish held: typecheck has not passed since the last edit
Modulator · checks passed, finish allowed
```

- The lines are for you only. Pi saves them in the session file and does not send them to the model.
- A time limit on a command gets one line per session for each rule. `/modulator summary` counts them all.
- If the tool of a check is not installed, a line says once that the finish was not checked, and why.
- When a build starts that can run a billed [self-review](../README.md#roles-and-model-billing), a line says so once per session. Use `/modulator review-off` to skip the review.
- There are no lines in `silent` or `off` mode, with `pi -p`, or in JSON and RPC mode. The archived v1 engine has none either.
- Use `modulator config set notices off` to hide the lines across sessions, or `MODULATOR_NOTICES=off` for one launch. Warnings and `/modulator summary` still appear.

The footer shows the role and the checks that would hold a finish now, for example `modulator: build · 1 check open`.

### Notice in the default role

Pi starts in `chat`, where the build checks are off. If nobody chose that role, Modulator shows one notice when the agent first changes a source file with `edit` or `write`. It names `/modulator build`, and `/modulator review-off` if a [self-review](../README.md#roles-and-model-billing) could run on the current model. Only you see the notice; the model does not.

- Each session gets the notice at most once, also after a reload or resume.
- There is no notice for documentation, data files, files that Git ignores, or files outside the Git repository. A file that the agent changes with a shell command does not cause it either.
- To stay in `chat` without the notice, choose it: `--modulator-role chat`, `MODULATOR_ROLE=chat`, or `/modulator chat`. In `silent` and `off` mode there is no notice.
- With `pi -p`, the notice goes to stderr and names the startup options instead. With `--mode json` there is none.

### Start rules after a role switch

When a Pi session starts in `build` or `review`, the rules for the `start` event go into the system prompt: `environment-facts` and, in an Elixir project, `elixir-mix-exunit-guidance`. If you switch role in an open session, Modulator sends the rules of the new role in a hidden message after your next prompt instead. Many providers accept only one system prompt, at the start of the request, so changing it would discard the prompt cache for the whole conversation.

- Each role gets this message once. Switching back and forth, reloading packs, resuming or forking does not repeat it while it is in the model's context. If a compaction removes it, the next prompt in that role carries it again.
- A switch to `chat` sends nothing. In `silent` or `off` mode nothing is sent either; the message follows after `/modulator active`.
- The message stays in the conversation. The bundled rules add about 30 bytes, 70 to 140 more for the [project's checks](#project-checks-at-start), and 185 in `build` for an Elixir project. In `review`, the [review brief](#review-brief) adds up to 2 KB. Start rules from a team pack count as well, within the same `start` budget as at startup (8,192 bytes by default).

### Reminders after a compaction

[OpenCode](adapters/opencode-adapter.md#after-a-compaction) also repeats reminders after a compaction. This section describes Pi.

When Pi compacts a conversation, the model loses the messages that the summary replaces, including mid-session `[Modulator]` steering reminders (and tool-result reminders when `PI_MODULATOR_REMINDER_CHANNEL=tool_result` is set). A rule with a `limit` or a cooldown can then send its reminder again the next time it applies.

- The compaction itself sends nothing, and a rule waits as long as any copy of its reminder is still in the context.
- A repeated reminder counts toward the limits for one turn, like any other.
- Open finish checks, refusal limits and the limit on self-reviews do not change, so a compaction cannot cause another self-review.

Claude Code sessions [do the same](adapters/claude-code-adapter.md#after-a-compaction), except that the adapter cannot see which reminders are still in the context.

### Project checks at start

In Pi, DSH and OpenCode, `environment-facts` also tells the model which checks the project's files show, so it does not have to look for them. For example:

```text
node v24.9.0; git clean on main
Checks from project files (tools may be missing):
package.json scripts (pnpm): test, typecheck, lint
mix.exs: mix test
Makefile targets: check
```

| File | What is listed |
| --- | --- |
| `package.json` | Names of scripts that check something, such as `test`, `lint` or `format:check`, and `build`. Not listed: names that suggest changes or a command that keeps running, such as `lint:fix` and `test:watch`, and the `test` script that `npm init` writes. The package manager comes from `packageManager` or the lockfile. |
| `Cargo.toml` | `cargo check`, `cargo test` |
| `go.mod` | `go vet ./...`, `go test ./...` |
| `pyproject.toml` | `pytest`, `ruff`, `mypy` and `pyright`, if the file configures them or lists them as a dependency. `uv`, `poetry` or `pdm` comes from the lockfile. |
| `mix.exs` | `mix test` |
| `Makefile` | Names of targets, chosen like script names |

- In standalone OpenCode, Modulator runs `node --version` on the project’s `PATH` and omits the version if it cannot read it.
- Modulator reads these files without running the checks. It does not know whether the tools are installed or the checks pass. It never shows the commands inside a script.
- In a subfolder, it uses the nearest file of each kind that has a check, up to the root of the checkout, and shows where it is, as in `../../package.json`. It does not look in folders below the one where the session starts.
- The facts are at most 640 bytes, with up to six names per file. A file over 256 KiB, a link that leaves the checkout, or a name that is longer than 32 characters or has characters other than letters, digits, `_`, `-` and `:` is skipped. If reading takes more than 400 ms, no checks are listed.
- The list is made once, at the start. If you change these files during the session, it stays as it was.

### Review brief

When you start a review in Pi, with `--modulator-role review`, `/modulator review` or `/skill:modulator-review`, the `review-brief` rule describes the checkout in a hidden message after your first prompt in that role:

- The changed files with their line counts, and the command that shows the full diff. These are the uncommitted changes to tracked files. If there are none, they are the commits since the merge base with the default branch: `origin/HEAD`, or else the only one of `main` and `master` on `origin`, or locally without either there.
- With uncommitted changes, the number of commits since that merge base, and a command that shows both together.
- Untracked files, which `git diff` leaves out.
- The path of the attached spec, or that there is none. The model reads the spec itself.

The message says that you decide what to review, so you can still ask for a pull request or a single file. It does not contain the diff. It is at most 2,048 bytes; if files do not fit, it gives their number and a command that lists them. If Git cannot determine something within 3 seconds, for example because a shallow clone lacks the merge base, the message says so.

You get one brief per conversation, and it is not updated. Only if a [compaction](#reminders-after-a-compaction) removes it, your next prompt carries a new one. If you change the code or attach a spec afterwards, tell the model or start a new session. To turn the brief off, [disable the rule](#environment-variables-and-cli-flags) `review-brief`. The isolated reviewer of a `build` and `modulator-harness review` do not use it.

### Verdicts in a review

`escalate-advisory`, `trace-test-flaw` and `triage-findings` check the verdict that ends a review. The model can submit it with `modulator_complete_review`, or reply with only a JSON object, optionally in one code fence:

```json
{
  "verdict": "pass",
  "findings": [{ "severity": "LOW", "file": "src/app.ts", "summary": "Data loss on retry" }],
  "summary": "Checked the retry path and its callers."
}
```

- `verdict` is `pass` or `needs-fix`, and each finding needs a `severity` of `HIGH`, `MED` or `LOW`. In a JSON reply, `pass` with a finding that is `HIGH` or marked `"actionable": true` counts as `needs-fix`.
- Any other reply is ordinary conversation: prose, JSON with text around it, incomplete JSON or several JSON blocks. The checks do not run, and Modulator does not ask for a verdict.
- When a check refuses a JSON reply, Modulator asks the model for one more reply per prompt. If a check also refuses that reply, the review ends and you get a warning.
- After `modulator_complete_review` refuses a verdict, only that tool can replace it. If the model answers with JSON instead, Modulator asks it once to use the tool.

This applies to a review you start. The build that starts an [automatic review](../packs/universal/README.md) checks that review's verdict itself.

## Screening and A/B evaluation scripts

### 1-turn checkpoint screening (`scripts/screen-checkpoints.mjs`)

Compares one continuation turn with a candidate rule enabled vs. disabled from identical pre-trigger conversation prefixes. Run `--dry-run` first to validate checkpoints at `$0`:

```sh
node scripts/screen-checkpoints.mjs --checkpoints ./checkpoints.json --dry-run

node scripts/screen-checkpoints.mjs \
  --rule-id ts-typecheck-before-finish \
  --events ./events.jsonl \
  --records ./records.jsonl \
  --runner pi \
  --model openrouter/deepseek/deepseek-v3.2 \
  --concurrency 4 \
  --max-spend-usd 2.00
```

Live runs accept `--runner pi`, `--runner openai-compat`, `--runner-module`, or `--runner-cmd`, reserve spend before dispatch via `--max-spend-usd`, and can incur provider charges.

Ctrl+C or `SIGTERM` cancels a `--runner pi` or `--runner-cmd` screening. The script stops the running requests, starts no more, writes the report with `execution.cancelled: true`, and exits with code 130. The spend of a stopped request is unknown, so the total is reported as `null`. Closing the terminal does the same if the script prints to it. With standard output and standard error both redirected, as with `nohup`, the script ignores the hangup and keeps its time limits.

### Paired and multi-arm task runs (`npm run ab`)

Runs counterbalanced task comparisons against a `tasks.json` manifest in isolated `git archive HEAD` checkouts (stripping GitHub tokens and Modulator overrides, staging `task.spec` read-only outside the checkout, and recording a post-run transcript contamination audit):

```sh
export DEEPSEEK_API_KEY=...
npm run ab -- run \
  --tasks ./tasks.json \
  --model deepseek/deepseek-flash \
  --arms p0-stock,p1-rules-only,p2-default-pack \
  --repeats 1 \
  --interleave \
  --seed 42 \
  --out ./modulator-ab

npm run ab -- summary ./modulator-ab
npm run ab -- visualize ./modulator-ab
npm run ab -- bundle ./modulator-ab --out ./modulator-ab/proof-bundle.zip
```

A run has no time limit, and neither does the task's check. To stop runs that take too long, set `--timeout-min <minutes>`. It covers all stages of one run but not the check. A run stopped this way counts as failed.

When a check ends, the runner tries to stop processes it left running. On POSIX, it can find a server in a separate process group by its inherited environment. If the server clears that environment or the OS hides it, the check must stop the server itself.

Press Ctrl+C to stop a run, together with Pi, the commands it started, or the task's check. A check has two seconds to clean up before it is killed. The interrupted run gets no result. Closing the terminal does the same if the run prints to it. A run whose standard output and standard error both go somewhere else, as with `nohup npm run ab -- run ... &`, ignores the hangup and continues. Stop it with `SIGTERM`.

`scripts/ab.mjs` supports product-vs-frontier (`p0-stock`..`p3-frontier`), guidance-timing (`t0-none`..`t4-yoked-reminder`), single-rule (`rule-enabled`, `rule-disabled`, `rule-silent` with `--candidate-pack` and `--candidate-digest`), and legacy `vanilla,profiled` arms, plus `blind-export`, `blind-import`, and `analyze`. Keep graders outside the target checkout via `$AB_TASK_DIR`, and inspect any generated `proof-bundle.zip` before sharing—`bundle` omits working trees and `.env` files, but performs no free-text secret redaction on logs or patches. See [`docs/evaluation/README.md`](evaluation/README.md) for isolation and blinding requirements.

When a review task supplies a `check` command, that command grades the answer even if the task also sets `expected_verdict`. The runner adds no verdict instruction in this case.

For a review task graded by `expected_verdict`, every arm is asked for the same verdict fields. Arms with Modulator use `modulator_complete_review`, and stock arms use a JSON block at the end of the reply. A run without a usable verdict fails and still counts as an assigned run. Its `exitReason` is `missing_verdict` if the model gave none, or `invalid_verdict` if the tool refused or rejected it or the format was wrong. `summary` and `analyze` count both apart from wrong verdicts.

`p2-default-pack` adds a review to `p1-rules-only`, but the bundled review rule excludes some models. If the model, a disabled rule, `--no-review` or a zero budget prevents the review, a run with both arms stops before it starts Pi and names the cause. Leave out one of the two arms, or change the setting. `summary` and `analyze` show for each arm how many builds could run a review, were reviewed, skipped it or had it fail, received findings and entered repair, with the review and repair cost. Values that older results did not record are shown as `unknown`. `analyze --max-cpp-ratio <n>` sets the highest cost-per-pass ratio at which the report can recommend reviews by default.

## Local storage and privacy

All adapters and the `modulator` CLI write local records outside your repository checkout (default `$XDG_STATE_HOME/modulator` or `~/.local/state/modulator`, automatically reusing `~/.local/state/pi-modulator` when already present on disk). Run `modulator records data-flow --repo .` to inspect exact local paths and what active messages can reach your configured model provider during inference.

- **Folder that cannot be written:** A records folder that is read-only, full or left locked does not stop the rules. You get one warning with the folder and the reason, and no more records are saved.
  - **Pi** warns once per session, on stderr in `--print` runs. Saving starts again when you reload the rule packs, for example with `/modulator stack`. `/modulator status` shows whether records are being saved. Set `MODULATOR_RECORDS_DIR` to a writable folder outside the checkout to keep them.
  - **DSH and OpenCode** warn on stderr once each time the plugin loads, also when it serves several sessions or subagents. To keep records, set `MODULATOR_STATE_DIR` to a writable folder outside the checkout and restart.
- **Folder inside the project:** Pi does not save records or events in a folder inside the project. The build shows a warning and continues, and its isolated review saves nothing there either.
- **Scope of prune and export:** All repositories sharing a `stateDir` share its `records/` store. For `records prune` and `records export`, `--repo` verifies that storage lies outside that checkout; pruning and export still operate across the shared store unless filtered by `--session`.
- **Opt-in redacted export:** Exporting records requires `--opt-in`, strips file excerpts by default, masks recognized secret patterns, and marks records `trace.redacted: true` and `trace.replayable: false`. Always inspect exported files before sharing:
  ```sh
  modulator records export --opt-in --session session-123 --out ../exported-records.jsonl
  ```
- **Retention pruning:** Delete records older than a threshold and cap the remaining count:
  ```sh
  modulator records prune --max-age-days 30 --max-records 5000
  ```
- **Raw event capture (off by default):** Setting `MODULATOR_CAPTURE_EVENTS=1` (or `PI_MODULATOR_CAPTURE_EVENTS=1`) or `MODULATOR_EVENTS_DIR=<private-dir>` writes full v2 event streams (`0700` directory, `0600` files on Unix) in `active` and `silent` modes (`off` writes nothing). Raw event logs can contain commands, tool arguments, file excerpts, outputs, and credentials, and are **not** touched by `records export` or `records prune`—delete them manually once you finish replaying or screening a session.
