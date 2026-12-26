# Modulator (`@pathguided/modulator`)

**Modulator should help a less capable model produce work that survives independent scrutiny.**

Event-driven runtime rules, completion gates, and isolated review for coding agents—built by [PathGuided](https://pathguided.com) and evaluated in the [Workhorses research study](https://pathguided.com/reports/workhorses).

`AGENTS.md` gives an agent static instructions at Turn 0. Over long sessions, low-cost models drift back to trained habits—patching source files through `bash`, skipping typechecks, or stopping with regressions—and upfront instructions cannot react to live tool errors. Modulator hooks into the agent loop to intervene only when an event occurs, adding **zero mid-session tokens on healthy turns**:

| When this happens during a session... | Modulator can... |
| --- | --- |
| An `edit` call misses its target lines | Append the current lines around the place it was aimed at (`edit-mismatch`) so the next turn recovers cleanly. |
| A tool dumps >16 KiB of console output | Store the full log outside the checkout and return a compact error-preserving reference (`offload-large-output`). |
| TypeScript or Elixir files change in a `build` | Refuse completion until a compiler or test check passes on the current revision. |
| A `build` finishes on a workhorse model | Run one fresh-context review session on an isolated copy of the workspace (`fresh-self-review`). |
| A reviewed `build` is about to finish | Ask another model you choose to check it once more ([second look](#review-by-another-model), off by default). |
| A `build` is about to finish | Let one or two other models try to break it, and pass on only the failures that Modulator reproduced ([witness check](#review-by-another-model), off by default). |
| You trial a new `.modulator/pack.json` team rule | Observe triggers in `silent` mode (`0` injected bytes) and score whether the model complied. |

Runs interactively in **[Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) (`>= 1.9`)** with four workflow skills (`spec`, `build`, `review`, `rule`), and headless as a zero-dependency plugin for **[DeepSeek Harness (`dsh`)](docs/adapters/dsh-adapter.md)** and **[OpenCode](docs/adapters/opencode-adapter.md)**. It also runs through hooks in **[Claude Code](docs/adapters/claude-code-adapter.md)** and **[Hermes Agent](docs/adapters/hermes-adapter.md)**. New harnesses connect to the same engine and `.modulator/` rule packs through a [7-capability adapter contract](docs/adapters/README.md#adding-a-new-harness-adapter).

**Contents**
- [An empirical science of coding-agent intervention](#an-empirical-science-of-coding-agent-intervention)
- [Install and Quickstart](#install)
- [How It Complements `AGENTS.md`](#how-it-complements-agentsmd)
- [How Modulator Intervenes](#how-modulator-intervenes)
- [Rule Packs, Roles, and Repository Trust](#rule-packs-roles-and-repository-trust)
- [Bundled Workflow Skills (`spec`, `build`, `review`, `rule`)](#bundled-workflow-skills-spec-build-review-rule)
- [Authoring and Measuring Team Rules](#authoring-and-measuring-team-rules)
- [Harness Support and Extensibility](#harness-support-and-extensibility)
- [Research, Benchmarks, and PostgreSQL 17 Case Study](#research-benchmarks-and-postgresql-17-case-study)
- [Documentation Map](#documentation-map)

---

## An empirical science of coding-agent intervention

Our broader ambition is to develop an empirical science of coding-agent intervention. Much of the industry focuses on making individual models more intelligent. Modulator asks a complementary question.

**How much additional capability and reliability can we obtain from an existing model by scientifically designing the conditions under which it works?**

Consider an agent that has already run the right tests. Will a reminder help it recognize that it can stop, or prompt it to repeat the work? What happens if the code has changed since the tests passed?

We [compare the same decisions with and without guidance](research/behavior/verification/findings.md), count both gains and regressions, and measure the cost. The [test of an intervention](docs/evaluation/README.md) is whether it helps the model deliver better work on unfamiliar tasks.

A uv reminder helped Ember 1.1 stop on stale locks but sometimes blocked approved updates. In a [follow-up on 24 projects](research/trials/stack-replications.md#test-of-the-exception-wording), spelling out when to allow exceptions took Ember from 14 to 24 passes. HY4.1 Flash went from 23 to 24 when a response that had hit the token limit completed. We deliberately included 15 projects that needed an exception.

We [assess each model separately](research/trials/model-profiles.md) and require independent validation before a set of reminders can become an opt-in runtime profile.

[Explore proposed interventions](research/interventions/README.md) or [record a trial](research/trials/README.md).

## Install

Requires Node.js `>= 22.19.0` (plus Pi `>= 1.9` when running inside Pi). The package installs directly from GitHub or a local checkout rather than the public npm registry.

### 1. Try the `$0` offline demo (no API key or harness install required)

Clone the repository and run the scripted walkthrough. It exercises `.modulator/` trust approval, `edit-mismatch` recovery, large-output offloading, and a TypeScript finish gate across active vs. silent sessions with zero network requests:

```sh
git clone https://github.com/PathGuided/modulator.git
cd modulator
npm run demo
```

### 2. Set up a project with `modulator init`

Run `npm link` once in the checkout to get the `modulator` command. Then, in your project:

```sh
modulator init --dry-run   # preview the config
modulator init             # write .modulator/config.json and print the start commands
modulator summary          # after a session: held finishes, reviews and spend
```

`init` detects the project's stacks and prints the start commands for each harness it finds on `PATH`: Pi, `dsh`, Hermes Agent, OpenCode, Kilo Code, Claude Code, Codex, the Antigravity CLI, omp, Cursor, Cline or Strix. It starts and installs nothing. Add `--review-model <provider/model>` or `--second-look <provider/model>` to include [review by another model](#review-by-another-model) in the commands.

For a check by another model, start with the [witness check](#review-by-another-model): the model writes probes against the finished build, and Modulator runs them itself. Let `init` choose the model and save it once, and every `build` in Pi, `dsh` and Claude Code uses it:

```sh
modulator init --witness auto --write-user-config
```

`auto` picks a model of another family than your build's from the providers you already have credentials for, and says why. With one family, it saves `self`: a new session of the build's own model writes the probes. You can also name the model with `--witness <provider/model>` or `--witness self`. The check makes extra requests, which the provider bills.

See [all `init` options](docs/getting-started.md#set-up-a-project-with-modulator-init).

To run the witness check without a session, use `modulator witness`. It works in any Git repository, after any coding agent (OpenCode, Hermes Agent, Codex, Cursor) and in CI. It needs [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) on `PATH` to run the model, which its provider bills:

```sh
modulator witness --spec spec.md --model provider/model                 # uncommitted changes
modulator witness --spec spec.md --base "$(git merge-base origin/main HEAD)"   # a whole branch
```

It exits with `0` if it found no violation, `1` if a probe failed and `2` if the check could not finish. See [options and model choice](docs/cli-and-configuration.md#standalone-witness-check-modulator-witness).

### 3. Install in Pi (`7/7` capabilities + 4 skills)

Choose **one** install method to load the extension and all four bundled skills:

```sh
# From GitHub
pi install git:github.com/PathGuided/modulator

# Or from a local checkout (run from the parent directory; keep the checkout in place)
pi install ./modulator

# Or load just the extension for a single session from the checkout root
pi -e ./extensions/modulator.ts
```

Modulator starts in the low-cost **`chat`** role, which only helps the agent recover from failed tool calls and trims long output. It leaves out the finish checks, workspace facts, edit and batching reminders, stack checks, and self-review. For coding work, start Pi in **`build`**:

```sh
pi --modulator-role build
```

> **Extra cost:** the first time the agent stops with uncommitted changes in the checkout or commits it made during the build, `build` can start one self-review session, which your model provider bills. Add `--modulator-no-review` to skip it. Self-review and some other `build` rules [do not apply to frontier models](#roles-and-model-billing).

If you did not choose a role, Modulator shows one notice per session when the agent first edits a source file in a Git repository, because `chat` does not check that code. To stay in `chat` without the notice, start with `--modulator-role chat`.

To start in `build` every time, add `export MODULATOR_ROLE=build` to your Bash or Zsh profile and start a new shell. `/modulator build` switches a session that is already open; the workspace facts then arrive with your next prompt. A new session returns to the role you started Pi with.

Inspect or change behavior at any time:

```text
/modulator status               # Current role, mode, model, and active packs
/modulator explain              # Active, overridden, disabled, and rejected rules
/modulator build                # Switch this session to build (/modulator chat to switch back)
/modulator stack none           # Stop loading stack packs automatically
/modulator silent               # Observe rules at 0 injected bytes (/modulator active to re-enable)
/modulator off                  # Disable all modulation hooks for the session
```

### 4. Run in DeepSeek Harness (`dsh`), Hermes Agent, Claude Code, Codex, Antigravity CLI or OpenCode

These adapters live in this repository with zero runtime npm dependencies: plugins for `dsh` and OpenCode (`src/adapters/dsh/plugin.mjs` and `src/adapters/opencode/plugin.mjs`) and hooks for Claude Code, Codex and the Antigravity CLI (`hook.mjs` in `src/adapters/claude-code/`, `src/adapters/codex/` and `src/adapters/agy/`). They accept shared `MODULATOR_*` environment variables (`MODULATOR_ROLE`, `MODULATOR_MODE`, `MODULATOR_STACK`, `MODULATOR_DISABLE_RULES`, `MODULATOR_STATE_DIR`). Follow the setup snippets in:
- **[DeepSeek Harness (`dsh`) adapter guide](docs/adapters/dsh-adapter.md)** (`5/7` capabilities). An active build can start a billed review. Set `DSH_MODULATOR_DISABLE_RULES=fresh-self-review` to skip it.
- **[Hermes Agent adapter guide](docs/adapters/hermes-adapter.md)** (`5/7` capabilities). Hermes can ask for another turn after file edits and review a build once.
- **[OpenCode adapter guide](docs/adapters/opencode-adapter.md)** (`2/7` capabilities, `4/7` on OpenCode 2.x)
- **[Kilo Code adapter guide](docs/adapters/kilo-adapter.md)** (`2/7` capabilities). It runs the OpenCode plugin code.
- **[Claude Code adapter guide](docs/adapters/claude-code-adapter.md)** (`3/7` capabilities, `4/7` with a reviewer). Reviews are off by default.
- **[Codex adapter guide](docs/adapters/codex-adapter.md)** (`3/7` capabilities, or `4/7` with a reviewer).
- **[Antigravity CLI (`agy`) adapter guide](docs/adapters/agy-adapter.md)** (`3/7` capabilities). It has no model review.
- **[omp adapter guide](docs/adapters/omp-adapter.md)** (`3/7` capabilities). It has no model review.
- **[Cursor adapter guide](docs/adapters/cursor-adapter.md)** (`3/7` capabilities). It has no model review, and does not hold a finish in the print mode of the CLI.
- **[Cline adapter guide](docs/adapters/cline-adapter.md)** (`3/7` capabilities). It has no model review, and does not run in the editor extensions.
- **[Strix adapter guide](docs/adapters/strix-adapter.md)** (`3/7` capabilities). Strix is an agent for security tests. Modulator covers its scans of a local folder and has no model review there.
- **[Getting Started walkthrough](docs/getting-started.md)** (2-minute harness quickstarts, [what runs in each setup](docs/getting-started.md#what-runs-in-each-setup) + `$0` disposable sandbox lab)

### 5. Run one unattended build or review (experimental)

`modulator-harness` is experimental, and its options and output can change. It needs no interface: give it a spec or a pull request and it returns a JSON result. It uses the models and credentials you configured for Pi. See the **[headless harness guide](docs/headless-harness.md)**.

```sh
npm link                                        # once, from this checkout (also adds `modulator`)
cd /path/to/your-project                        # a clean Git checkout
modulator-harness build ../spec.md --budget 2
modulator-harness review 41
```

---

## How It Complements `AGENTS.md`

Keep project architecture, domain terminology, and local commands in `AGENTS.md`. Use Modulator for behaviors that static Turn-0 text cannot enforce or supply:

1. **Live runtime context:** Injecting the actual lines around a failed edit (`edit-mismatch`), nearby files when a path is missing (`missing-path`), or workspace toolchain facts (`environment-facts`).
2. **Mechanical completion gates:** Refusing to settle a `build` or `review` turn while tests have regressed from an earlier green run (`green-checkpoint`), TypeScript/Elixir edits lack a passing compiler check on the current revision, or a review marks a real bug advisory (`escalate-advisory`).
3. **Fresh-context verification:** Spawning an isolated same-model review session on a clean copy of the workspace when a `build` finishes (`fresh-self-review`).
4. **Per-rule measurement:** Recording every opportunity, suppression reason, byte count, and follow-up compliance window locally outside your repository.

In PathGuided's 28-scenario [Workhorses research study](https://pathguided.com/reports/workhorses), combining runtime guards with isolated verification raised coding pass rates across low-cost workhorse models by an average of 18.5 percentage points without weight training. Whether *pure fixed-text trigger timing alone* outperforms placing the exact same static reminder in `AGENTS.md` at Turn 0 remains an open question—the [timing protocol](docs/evaluation/timing-and-frontier-protocol.md) isolates that variable separately from live runtime facts and isolated review.

---

## How Modulator Intervenes

Start with a behavior you want to change, such as an agent declaring a build complete after tests pass but before checking types. Three questions help you choose an intervention.

### 1. Where does the rule apply?

| Layer | Scope | Example |
| --- | --- | --- |
| Universal | Across languages and frameworks | Show the current file excerpt when an edit misses its target. |
| Stack | A language, runtime, or framework | Require a passing typecheck after TypeScript changes. |
| Team | One repository | Ask for rollback verification after edits to `db/migrations/`. |

If rules share an ID, the team rule takes precedence over the stack rule, and the stack rule over the universal rule.

### 2. When can Modulator intervene?

| Event | Decision point | Example |
| --- | --- | --- |
| `start` | Before the agent begins work | Supply the workspace's toolchain versions. |
| `tool_call` | Before a tool runs | Set a timeout on a test command that has none. |
| `tool_result` | After a tool returns | Detect a TypeScript edit and remind the agent to run the typecheck. |
| `finish` | When the agent tries to stop | Check whether the latest revision passed verification. |

### 3. How should Modulator respond?

| Action | What Modulator does |
| --- | --- |
| **Tell** | Give the agent a reminder or fresh evidence, such as the lines around a failed edit. |
| **Change** | Adjust a tool input under the same approval rules, or save a large log outside the checkout and return a compact reference that preserves errors. |
| **Refuse** | Block a tool call or hold completion open while a required check is unresolved. |
| **Review** | Start a fresh session to inspect the work on an isolated copy of the workspace. The reviewer uses the build's model unless you [choose another](docs/cli-and-configuration.md#environment-variables-and-cli-flags). |

### One rule in action

The TypeScript stack's [`ts-typecheck-before-finish` rule](packs/stack/typescript-node/pack.json) combines **Tell** and **Refuse** in the `build` role.

1. An edit changes a TypeScript file. At `tool_result`, Modulator reminds the agent to run the project's typecheck.
2. The agent runs the tests. They pass, but the test runner can strip types without checking them.
3. The agent tries to finish. Modulator can refuse completion and ask for the missing check. A passing typecheck on the current revision clears the gate.

To see whether the reminder helps, compare matched runs with [this rule active or silent](#authoring-and-measuring-team-rules). Keep the project’s AGENTS.md, task, model and other rules fixed. The [placement guide](research/trials/agents.md#where-would-modulator-add-value) separates decisions the project owns from evidence Modulator can add. Count how often the agent gets a passing typecheck **before its first attempt to finish**. Track fixes after a refusal separately.

---

## Rule Packs, Roles, and Repository Trust

Adapters collect evidence such as file excerpts, Git state, and compiler results. Rules use built-in [detectors](src/detectors/) and [transforms](src/transforms/) to act on that evidence. The [adapter's capabilities](#harness-support-and-extensibility) determine which actions it can carry out.

### Roles and model billing

- **`chat` (default):** Runs only lightweight ergonomics and output-hygiene rules (`edit-mismatch`, `missing-path`, `recover-truncated-write`, `offload-large-output`, `shell-output-compact`, `block-root-traversal`). Adds zero start-prompt bytes and zero extra sessions.
- **`build`:** Adds workspace facts, [time limits for shell commands](packs/universal/README.md#time-limits-for-commands), regression and diff-hygiene gates, workhorse batching/edit habits, optional stack checks, and `fresh-self-review`.
  > **Cost & privacy note for `build`:** Finishing a `build` on an eligible workhorse model can start **one isolated review session**, on the build's model by default. It makes additional billable requests and sends the attached spec, your messages in the session, the builder's report, the diff, and inspected files to that model's provider. If you set [`--modulator-review-model`](docs/cli-and-configuration.md#environment-variables-and-cli-flags), the other model's provider bills the review and receives this data. Frontier model families are excluded from automatic self-review by default. In `dsh`, set `DSH_MODULATOR_DISABLE_RULES=fresh-self-review` to skip review. In Pi, disable automatic review with `--modulator-no-review`, `MODULATOR_NO_REVIEW=1` (or `PI_MODULATOR_NO_REVIEW=1`), or `/modulator review-off`. No rule then checks that the diff was read, unless you [turn on `inspect-diff`](packs/universal/README.md#turn-on-inspect-diff). If a due review is skipped for another reason, such as failing checks or a spent budget, Pi shows a warning with the reason (on stderr without a UI).
- **`review`:** Gives the reviewer a [short brief](docs/cli-and-configuration.md#review-brief) of the changed files and the attached spec (Pi only), and runs read-only caller tracing, live-probe reminders, and verdict-consistency gates. With a role selected at startup (`--modulator-role build` or `MODULATOR_ROLE=build`), `start` rules run on Turn 0. After a switch, they arrive [with the next prompt](docs/cli-and-configuration.md#start-rules-after-a-role-switch).

**Replies cut off at the output limit:** Pi can end the run when a reply reaches the model's output limit before it calls a tool, for example while the model is still reasoning. In `build` and `review`, Modulator asks the model to continue, at most twice per session. Each time is one extra billable request. It does this on every model, including in the self-review session, and not in `chat`, in `silent` mode or after a configured spending or time limit is reached. The thinking level does not change. If the reply is still cut off, the run stops with a warning, without finish checks or self-review.

**Frontier models:** `fresh-self-review`, `use-edit-tools`, `batch-calls`, and the Elixir stack's `elixir-mix-exunit-guidance` do not run on Claude Opus or Sonnet (4 and later), Claude Fable or Mythos, any GPT-5, GPT-6, o3 or o4 model except the three below, Gemini 2.5 Pro or 3.x Pro, or Gemini 4 Argon, Carbon or Neon. The same exclusions apply to `gpt-*-latest` aliases, including `gpt-luna-latest`, and to `gemini-pro-latest`. Claude Haiku, Gemini Flash and Gemini 4 Hydrogen get all of the rules. So do `gpt-5-mini`, `gpt-5-nano` and `gpt-6-luna`, including their dated, batch and fast versions: a `build` on them can start the automatic self-review, which your provider bills. Other small models in those families, such as `gpt-5.4-mini`, `gpt-5.6-luna`, `gpt-6-luna-pro` and `o4-mini`, count as frontier models here. The other `build` rules run on every model. Matching is by model name, so a frontier model outside these families and aliases gets all of the rules, including self-review.

### Review by another model

**Start with the witness check.** One or two other models each try to break the finished build in a disposable copy of the project. Modulator runs their probes again in a fresh copy, so the builder gets only reproduced failures. After the repair, it runs the same probes once more. The witness check is off until you name a model. In Pi:

```sh
pi --modulator-role build --modulator-witness provider/model-a,other-provider/model-b
```

The [table below](#review-settings-by-harness) has the setting for each harness. To use the check in every `build` in Pi, `dsh` and Claude Code, put this in `~/.config/modulator/config.json`, or let `modulator init --witness auto --write-user-config` do it:

```json
{ "witness_models": ["provider/model-a", "other-provider/model-b"] }
```

A model of another family is the stronger check, so prefer one if you can. If you have only one model, use `self` (or `self:<thinking>`) in place of a name. The build's own model then writes the probes in a new session.

The check replaces the review by the build's own model, unless you also choose a review model. Each witness provider bills a session with several requests. The model can run shell commands, and the copies are not a sandbox. See [cost, limits and safety](docs/cli-and-configuration.md#witness-check-in-pi). `init --witness` adds the models to the commands of all four harnesses in the table.

A `build` can use one model for its isolated review and another for a second look, which runs once after the review passes or its findings are repaired. If a witness check replaces the review, the second look still runs, before the witness check. It is off until you name a model.

#### Review settings by harness

| Harness | Isolated review | Choose the review model | Turn on the second look | Turn on the witness check | Reads from your own config |
| --- | --- | --- | --- | --- | --- |
| [Pi](docs/cli-and-configuration.md#witness-check-in-pi) | On in `build` | `--modulator-review-model` | `--modulator-second-look` | `--modulator-witness` | All three models |
| [`dsh`](docs/adapters/dsh-adapter.md#witness-check) | On in `build` | `DSH_MODULATOR_REVIEW_MODEL` | `DSH_MODULATOR_SECOND_LOOK` | `DSH_MODULATOR_WITNESS` | `witness_models` |
| [Claude Code](docs/adapters/claude-code-adapter.md#witness-check) | Off until you choose a reviewer | `CLAUDE_MODULATOR_REVIEW_MODEL` | `CLAUDE_MODULATOR_SECOND_LOOK` | `CLAUDE_MODULATOR_WITNESS` | `witness_models` |
| [Codex](docs/adapters/codex-adapter.md#isolated-review-and-second-look) | Off until you choose a reviewer | `CODEX_MODULATOR_REVIEW_MODEL` | `CODEX_MODULATOR_SECOND_LOOK` | None | Nothing |
| [`modulator-harness`](docs/headless-harness.md#witness-check) | On in `build` | `--review-model` | `--second-look` | `--witness` or `MODULATOR_WITNESS` | Nothing |

Hermes Agent has only the isolated review, on in `build` and always with the [model of the session or its subagents](docs/adapters/hermes-adapter.md#review-of-a-build). OpenCode, Kilo Code, the Antigravity CLI, omp, Cursor, Cline and Strix have none of these checks. After a build in Hermes, OpenCode, Kilo Code, Codex, the Antigravity CLI, omp, Cursor, Cline or Strix, run [`modulator witness`](docs/cli-and-configuration.md#standalone-witness-check-modulator-witness) for a standalone witness check. Each model's provider bills its requests and receives your changes and the task. In Pi, `dsh` and Hermes, a frontier build model gets no isolated review by default, and no second look unless the witness check replaces that review. The witness check runs for every build model.

[Your own config](docs/cli-and-configuration.md#your-own-defaults-for-pi) is `~/.config/modulator/config.json`, with the settings `review_model`, `second_look_model` and `witness_models`. `dsh`, Claude Code and `modulator witness` use `witness_models` from this file too, and ignore the other two. A repository's `.modulator/config.json` cannot set these models. To skip the witness check in one session, [set its variable to an empty value](docs/cli-and-configuration.md#your-own-defaults-for-pi).

### Three-layer rule precedence (`team > stack > universal`)

1. **Team (`.modulator/pack.json` or `.modulator/rules.json`)** — repository-local rules bound to your canonical repository path and exact SHA-256 digest via `modulator trust approve`. Unapproved team packs are skipped with a warning; they can never grant tool permissions or raise spend ceilings. Inspect `.modulator/config.json` separately, as adapters read it without pack approval.
2. **Stack** — [language, framework and tooling packs](packs/README.md#bundled-packs) use local project evidence. For example, a Prisma schema edit can prompt a client refresh check, a failed migration can prompt recovery guidance and a Go module edit can require a current passing check. See [what loads automatically](docs/cli-and-configuration.md#automatic-stack-packs) and [explain one file operation](docs/stack-explain.md).
3. **Universal ([`packs/universal/README.md`](packs/universal/README.md))** — 23 cross-language rules for `chat`, `build`, and `review` (`inspect-diff` and `verify-after-edit` are [off by default](packs/universal/README.md#rules-that-are-off-by-default)), authored under a strict [zero-hint policy](packs/README.md#zero-hint-policy).

A matching rule ID in a higher layer replaces the entire lower-layer rule; duplicate IDs within the same layer fail validation. See the [Rule Packs guide](packs/README.md).

---

## Bundled Workflow Skills (`spec`, `build`, `review`, `rule`)

In Pi, invoke the four bundled skills explicitly (`disable-model-invocation: true`):

```text
/skill:modulator-spec   "Add rate-limit headers to /api/search"
/skill:modulator-build  .modulator/specs/add-rate-limit-headers/spec.md
/skill:modulator-review .modulator/specs/add-rate-limit-headers/spec.md HEAD~1..HEAD
/skill:modulator-rule   "Remind us to verify rollback after editing db/migrations/**"
```

- **[`/skill:modulator-spec`](skills/modulator-spec/SKILL.md)** inspects the codebase in parallel batches and writes a self-contained `spec.md` (`Overview & Scope`, `Shared Contracts`, `Requirements`, `Acceptance & Verification`).
- **[`/skill:modulator-build`](skills/modulator-build/SKILL.md)** switches to `build`, attaches `spec.md`, tells the agent to record a Requirements-to-Test Matrix before its first production edit on complex or multi-file specs, and finishes via `modulator_complete_build`. Modulator rejects an invalid matrix, but it does not block edits or completion when none is recorded.
- **[`/skill:modulator-review`](skills/modulator-review/SKILL.md)** audits full changed files and caller seams outside the diff, runs live verification probes, and submits structured findings via `modulator_complete_review`.
- **[`/skill:modulator-rule`](skills/modulator-rule/SKILL.md)** guides drafting, validating, silent-trial auditing, checkpoint screening, paired evaluation, and SHA-256 trust approval for private `.modulator/pack.json` rules.

---

## Authoring and Measuring Team Rules

The `modulator` CLI (`pi-modulator` alias) supports a full local rule lifecycle without editing Modulator source:

```sh
modulator rule init --repo . --id my-team          # Scaffold .modulator/pack.json + config.json
modulator rule digest .modulator/pack.json --write # Stamp canonical SHA-256 digest
modulator rule validate .modulator/pack.json --adapter pi
modulator trust approve --pack-id my-team --repo .
```

To mine recurring failures from existing transcripts and test whether a candidate rule earns its tokens before enabling it for your team, use `modulator distill` (`mine` -> `draft` -> `trial` -> `decide`), 1-turn continuation screening (`scripts/screen-checkpoints.mjs`), and paired task runs (`npm run ab`). See the [CLI & Configuration Reference](docs/cli-and-configuration.md#distilling-and-evaluating-candidate-rules-locally) and [`skills/modulator-rule/SKILL.md`](skills/modulator-rule/SKILL.md).

---

## Harness Support and Extensibility

Every adapter declares a 7-flag [capability manifest](schema/adapter-capabilities.schema.json). Rules of the bundled universal pack that a host cannot run are off, and the plugin names them when it starts. **Every rule you ask for fails closed:** if a team rule or a stack you name requires a capability the host adapter lacks, activation stops before any model call rather than silently downgrading a refusal, transform, or isolated review into text advice. Check pack compatibility offline with `modulator explain --adapter <pi|dsh|opencode|opencode2|hermes|claude-code|codex|agy|kilo|omp|cursor|cline|strix>` or `modulator rule validate <pack> --adapter <pi|dsh|opencode|opencode2|hermes|claude-code|codex|agy|kilo|omp|cursor|cline|strix>`.

| Harness | Surface | Capabilities (`7`) | Default Universal Pack Compatibility |
| --- | --- | --- | --- |
| **[Pi](extensions/modulator.ts)** (`>= 1.9`) | Interactive + headless + 4 skills | **7 / 7** (`tell`, `change_input`, `change_output`, `refuse_call`, `refuse_finish`, `isolated_review`, `cancel_observation`) | 21/23 universal rules activate alongside [detected stacks](docs/cli-and-configuration.md#automatic-stack-packs). `inspect-diff` and `verify-after-edit` are off by default in every harness. |
| **[DeepSeek Harness (`dsh`)](docs/adapters/dsh-adapter.md)** (`0.3.0-rc.4`) | Headless Cordis plugin | **5 / 7** (`tell`, `change_output`, `refuse_call`, `refuse_finish`, `isolated_review`) | 18/23 universal rules, including `fresh-self-review`, plus [detected stacks](docs/cli-and-configuration.md#automatic-stack-packs) activate by default. The three time-limit rules turn themselves off, because `dsh` already limits commands. |
| **[Hermes Agent](docs/adapters/hermes-adapter.md)** (`1.1.1`) | Local plugin | **5 / 7** (`tell`, `change_output`, `refuse_call`, `refuse_finish` after edits, `isolated_review`) | 18/23 universal rules activate. Hermes limits post-edit continuations. |
| **[OpenCode](docs/adapters/opencode-adapter.md)** (`1.18.31`) | Headless `opencode run` plugin | **2 / 7** (`tell`, `refuse_call`) | 10/23 universal rules activate out of the box; output-rewrite, finish-refusal, and review rules are off. The three time-limit rules turn themselves off, because OpenCode already limits commands. |
| **[OpenCode 2.x](docs/adapters/opencode-adapter.md#opencode-2x)** (`2.6.7`) | Terminal UI and `opencode run` plugin | **4 / 7** (`tell`, `change_output`, `refuse_call`, `refuse_finish`) | 17/23 universal rules activate out of the box; the review rule is off. The three time-limit rules turn themselves off. |
| **[Kilo Code](docs/adapters/kilo-adapter.md)** (`7.11.3`) | Headless `kilo run` plugin | **2 / 7** (`tell`, `refuse_call`) | The same rules as OpenCode 1.x. |
| **[Claude Code](docs/adapters/claude-code-adapter.md)** (`2.1.358`) | Lifecycle hooks | **3 / 7** (`tell`, `refuse_call`, `refuse_finish`), **4 / 7** with a configured reviewer (`isolated_review`) | 14/23 universal rules activate out of the box, 15 with a reviewer, plus the stack packs. The time-limit and long-output rules turn themselves off, because Claude Code already limits both. |
| **[Codex](docs/adapters/codex-adapter.md)** (`0.180.0`) | Lifecycle hooks | **3 / 7** (`tell`, `refuse_call`, `refuse_finish`; `isolated_review` with a reviewer) | 13/23 universal rules activate out of the box, plus the stack packs. The review rule is off until you choose a reviewer, and the time-limit and long-output rules turn themselves off. |
| **[Antigravity CLI](docs/adapters/agy-adapter.md)** (`agy` `1.6.4`) | Plugin with lifecycle hooks | **3 / 7** (`tell`, `refuse_call`, `refuse_finish`) | 14/23 universal rules activate out of the box, plus the stack packs. The review rule is off, and the time-limit and long-output rules turn themselves off. |
| **[omp](docs/adapters/omp-adapter.md)** (`19.8.14`) | Extension | **3 / 7** (`tell`, `refuse_call`, `refuse_finish`) | The same rules as the Antigravity CLI. |
| **[Cursor](docs/adapters/cursor-adapter.md)** (CLI `2026.12.23`) | Hooks | **3 / 7** (`tell`, `refuse_call`, `refuse_finish`) | The same rules as the Antigravity CLI. |
| **[Cline](docs/adapters/cline-adapter.md)** (CLI `3.0.77`) | Plugin | **3 / 7** (`tell`, `refuse_call`, `refuse_finish`) | The same rules as the Antigravity CLI. |
| **[Strix](docs/adapters/strix-adapter.md)** (`1.8.1`) | Python launcher | **3 / 7** (`tell`, `refuse_call`, `refuse_finish`) | The same rules as the Antigravity CLI, for scans of a local folder. |

In local mock-server probes of both `dsh` and OpenCode, `silent` mode produced HTTP methods, URLs, and normalized request bodies byte-for-byte identical to the unmodulated host. See [`docs/adapters/README.md`](docs/adapters/README.md) for the capability matrix and instructions for **[adding a new harness adapter](docs/adapters/README.md#adding-a-new-harness-adapter)**.

---

## Research, Benchmarks, and PostgreSQL 17 Case Study

- **[AGENTS.md intervention history](research/trials/agents.md)** connects source topics to trials by model. The [Pi study](research/interventions/uv-environment/host/README.md) compares identical advice in a project file and at the moment of a decision.
- **[Mining behavioral guidance from 10,000 projects](research/behavior/README.md)** shows how to trace a proposed intervention to source lines, separate preferences from project policy and test whether timing changes a decision.
- **[PathGuided](https://pathguided.com) & the [Workhorses Research Study](https://pathguided.com/reports/workhorses):** Evaluates runtime modulation and isolated verification across low-cost workhorse models and frontier baselines on 28 real-world software engineering tasks across TypeScript, Node.js, Elixir, and Rust.
- **[PostgreSQL 17 System-Versioned Temporal Tables (`examples/pg17-sysver/`)](examples/pg17-sysver/README.md):** Reproducible historical v0.1 run (`n=1`, `deepseek/deepseek-flash`, `--thinking max`) implementing SQL:2011 system-versioned temporal tables across ~1.7M lines of PostgreSQL 17.12 C, graded by an external 28-check `--enable-cassert` suite:
  - **Interactive report:** [pathguided.github.io/modulator/pg17-sysver/](https://pathguided.github.io/modulator/pg17-sysver/) · **Full transcripts:** [Release `proof-pg17-sysver-v1`](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) · **`$0` v2 replay:** `node scripts/pg17-replay.mjs` ([report](docs/replay/pg17-v2-replay.md))
  - **Outcome & scope limit:** Stock Pi scored 26/28 ($1.82) after hitting a 45.0-minute cutoff on turn 368 (`exit 143`) with 9 verified defects (2 grader failures + 7 confirmed via `psql` in post-hoc review, including writable history through an auto-updatable view). Profiled Build -> Review -> Repair scored 28/28 ($2.67) in 78.6 minutes (49.5 minutes for Build alone). Because this single-attempt archive had unequal time budgets and stages, it demonstrates concrete C defect catches and supports deterministic offline replay, not an isolated causal estimate of guidance.
- **[Pre-Registered Evaluation Protocols (`docs/evaluation/`)](docs/evaluation/README.md):** Blind holdout grading contract, TypeScript-on-Node screening gates, and pre-registered experimental designs isolating fixed-text timing, live runtime facts, single-rule paired lift, and full workflow vs. frontier cost per passing task.

---

## Documentation Map

| Guide | What it covers |
| --- | --- |
| **[Getting Started](docs/getting-started.md)** | `modulator init` and `modulator summary`, 2-minute harness quickstarts (Pi, `dsh`, Claude Code, OpenCode) and a `$0` disposable `/tmp` sandbox walkthrough. |
| **[CLI, Configuration & Privacy](docs/cli-and-configuration.md)** | `modulator` CLI commands, `MODULATOR_*` env vars, `/modulator` slash commands, `npm run ab`, and local storage/redaction. |
| **[Rule Packs Catalog](packs/README.md)** | Precedence, zero-hint policy, and rule-by-rule guides for [Universal](packs/universal/README.md), [TypeScript on Node](packs/stack/typescript-node/README.md), and [Elixir](packs/stack/elixir/README.md). |
| **[Headless Harness (experimental)](docs/headless-harness.md)** | Set up `modulator-harness`, build from a spec or review a pull request unattended, and read the results. |
| **[Harness Adapters & Extensibility](docs/adapters/README.md)** | 7-capability matrix, fail-closed activation, [`dsh` guide](docs/adapters/dsh-adapter.md), [Hermes guide](docs/adapters/hermes-adapter.md), [OpenCode guide](docs/adapters/opencode-adapter.md), [Kilo Code guide](docs/adapters/kilo-adapter.md), [Claude Code guide](docs/adapters/claude-code-adapter.md), [Codex guide](docs/adapters/codex-adapter.md), [Antigravity CLI guide](docs/adapters/agy-adapter.md), and adding new harness adapters. |
| **[Evaluation Protocols](docs/evaluation/README.md)** | Evidence hierarchy, [current pinned OpenRouter testing providers](docs/current-pinned-providers.md), [blind holdout contract](docs/evaluation/grader-and-holdout-contract.md), [timing & frontier protocol](docs/evaluation/timing-and-frontier-protocol.md), and [TypeScript stack plan](docs/evaluation/typescript-node-stack-eval.md). |
| **[Examples & PG17 Replay](examples/README.md)** | [PostgreSQL 17 write-up & 3-command local grader](examples/pg17-sysver/README.md), [v2 offline replay analysis](docs/replay/pg17-v2-replay.md), and custom `tasks.json` setup. |
| **[Archived v0.1 Compatibility](docs/v1-compatibility.md)** | Running legacy `pathguided-modulator-profile/v1` profiles (`deepseek-official-v2`, `deepseek-isoquant-v2`) in Pi. |

## Development

```sh
npm test      # Unit, contract, pack, adapter, replay, distillation, and E2E tests
npm run demo  # Zero-API-key walkthrough (trust approval, active vs. silent build, scorecard)
npm run rehearse # What reaches the model in each setup, from scripted sessions without model calls
npm run smoke # End-to-end Pi CLI install, extension/skills load, and CLI smoke test
```

## License

Modulator and its bundled skills use [Apache-2.0](LICENSE). PostgreSQL 17 source excerpts in the example patches and report retain the [PostgreSQL License](NOTICE).
