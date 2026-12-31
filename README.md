# Modulator (`@pathguided/modulator`)

**Modulator should help a less capable model produce work that survives independent scrutiny.**

Event-driven runtime rules, completion gates, and isolated review for coding agents, built by [PathGuided](https://pathguided.com) and evaluated in the [Workhorses research study](https://pathguided.com/reports/workhorses).

[**Install**](#install) · [**How It Intervenes**](#how-modulator-intervenes) · [**Roles & Reviews**](#roles-and-model-billing) · [**Supported Agents**](#supported-coding-agents) · [**Science**](#an-empirical-science-of-coding-agent-intervention) · [**Docs**](#documentation-map) · [**Support Our Research →**](https://pathguided.com/support)

> **Support our research:** Modulator, its rule packs, and our intervention trials (including null results and regressions) are published openly under Apache-2.0. Help fund independent model evaluations and open benchmarks at **[pathguided.com/support](https://pathguided.com/support)**.

`AGENTS.md` gives an agent static instructions at Turn 0. Over long sessions, low-cost models drift back to trained habits—patching source files through `bash`, skipping typechecks, or stopping with regressions—and upfront instructions cannot react to live tool errors. Modulator hooks into the agent loop to intervene only when an event occurs, adding **zero mid-session tokens on healthy turns**:

| When this happens during a session... | Modulator can... |
| --- | --- |
| An `edit` call misses its target lines | Append the current lines around the place it was aimed at (`edit-mismatch`) so the next turn recovers cleanly. |
| A tool dumps >16 KiB of console output | Store the captured output outside the checkout and return a compact error-preserving reference (`offload-large-output`). |
| TypeScript or Elixir files change in a `build` | Refuse completion until a compiler or test check passes on the current revision. |
| A `build` finishes on a workhorse model | Run up to two reviews per build session, each on an isolated copy of the workspace (`fresh-self-review`). Pi reserves a third review for changes that address findings from the second review. |
| A reviewed `build` is about to finish | Ask another model you choose to check it once more ([second look](#review-by-another-model), off by default). |
| A `build` is about to finish | Let one or two other models try to break it, and pass on only the failures that Modulator reproduced ([witness check](#review-by-another-model), off by default). |
| You trial a new `.modulator/pack.json` team rule | Observe triggers in `silent` mode (`0` injected bytes) and score whether the model complied. |

Runs interactively in **[Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) (`>= 1.12`)** with four workflow skills (`spec`, `build`, `review`, `rule`), and through zero-dependency plugins or hooks across **[12 coding agents](#supported-coding-agents)** including DeepSeek Harness (`dsh`), Hermes Agent, OpenCode, Claude Code, Codex, Antigravity CLI, Cursor, Cline, and Strix. New hosts connect through a [7-capability adapter contract](docs/adapters/README.md#adding-a-new-harness-adapter).

---

## Install

Requires Node.js `>= 22.19.0` (plus Pi `>= 1.12` when running inside Pi). The package installs from GitHub or a local checkout rather than the public npm registry.

### 1. Try the `$0` offline demo (no API key or agent install required)

Exercises `.modulator/` trust approval, `edit-mismatch` recovery, large-output offloading, and a TypeScript finish gate across active vs. silent sessions with zero network requests:

```sh
git clone https://github.com/PathGuided/modulator.git
cd modulator
npm run demo
```

### 2. Set up a project with `modulator init`

Run `npm link` once in the checkout to get the `modulator` command. Then, in your project:

```sh
modulator init                                     # print install commands; no config file needed
modulator config set opinions minimal-changes      # optional: save a preference for every project
modulator init --witness auto --write-user-config  # optional: save a witness for builds
modulator summary                                  # after a session: held finishes, reviews and spend
```

`init` detects the project's stacks and prints how to install Modulator in every supported coding agent it finds on `PATH`, and the command that starts a build there. It does not start or install anything. See [all `init` options](docs/getting-started.md#set-up-a-project-with-modulator-init).

### 3. Build a spec in Pi

```sh
pi install git:github.com/PathGuided/modulator
```

Start `pi` in your project. Write a spec, read and correct it, then build it. The build command turns the checks on for the session.

```text
/skill:modulator-spec Add rate-limit headers to /api/search
/skill:modulator-build .modulator/specs/add-rate-limit-headers/spec.md
```

![A build in Pi: Modulator holds the finish until the typecheck passes, the agent corrects a type error, and the build is accepted](https://github.com/PathGuided/modulator/releases/download/docs-media/pi-build.gif)

*A build of [the example spec](docs/spec-workflow.md) in Pi, with a scripted model.*

One dim line in the chat says each time what Modulator did, such as `Modulator · finish held: typecheck has not passed since the last edit`. The model does not see these lines. `/modulator summary` shows what it did in the whole session.

A build with changes can start up to two billed self-reviews per session on a workhorse model. Pi reserves a third review for changes that address findings from the second review. Use `/modulator review-off` to skip reviews. **[Modulator for Pi](docs/adapters/pi-adapter.md)** describes the whole workflow, the commands and the cost. For work without a spec, `/modulator build` or `pi --modulator-role build` turns the same checks on.

### 4. Run in other coding agents, CI, or headless scripts

- **Other coding agents:** the workflow is the same: write a spec, correct it, and start the build with one command. Pick your agent in **[Supported Coding Agents](#supported-coding-agents)** below. Its guide has the install, the commands and the cost.
- **Standalone witness check (`modulator witness`):** Check uncommitted changes or a branch after any coding agent or in CI. You need Pi installed. Replace `provider/model` with your model or use `--model auto` (see [options and exit codes](docs/cli-and-configuration.md#standalone-witness-check-modulator-witness)).
  ```sh
  modulator witness --spec spec.md --model provider/model --base "$(git merge-base origin/main HEAD)"
  ```
- **Unattended builds and PR reviews (experimental):** `modulator-harness build ../spec.md --budget 2` or `modulator-harness review 41` returns a JSON result using your Pi credentials. See the [headless harness guide](docs/headless-harness.md).

---

## How Modulator Intervenes

Keep project architecture, domain terminology, and local commands in `AGENTS.md`. Use Modulator for live runtime context, completion gates, isolated reviews, and local measurement that static Turn-0 instructions cannot supply.

Start with a behavior you want to change, such as an agent declaring a build complete after tests pass but before checking types. Three questions help you choose an intervention.

### 1. Where does the rule apply?

| Layer | Scope | Example |
| --- | --- | --- |
| Universal | Across languages and frameworks | Show the current file excerpt when an edit misses its target. |
| Stack | A language, runtime, or framework | Require a passing typecheck after TypeScript changes. |
| Team | One repository (`.modulator/pack.json`) | Ask for rollback verification after edits to `db/migrations/`. |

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
| **Review** | Start a fresh session to inspect the work on an isolated copy of the workspace. The reviewer uses the build's model unless you [choose another](docs/roles-and-reviews.md#review-by-another-model). |

### One rule in action

The TypeScript stack's [`ts-typecheck-before-finish` rule](packs/stack/typescript-node/pack.json) combines **Tell** and **Refuse** in the `build` role.

1. An edit changes a TypeScript file. At `tool_result`, Modulator reminds the agent to run the project's typecheck.
2. The agent runs the tests. They pass, but the test runner can strip types without checking them.
3. The agent tries to finish. Modulator can refuse completion and ask for the missing check. A passing typecheck on the current revision clears the gate.

To see whether the reminder helps, compare matched runs with [this rule active or silent](docs/team-rules.md#distilling-and-measuring-candidate-rules). Keep the project's `AGENTS.md`, task, model and other rules fixed. The [placement guide](research/trials/agents.md#where-would-modulator-add-value) separates decisions the project owns from evidence Modulator can add. Count how often the agent gets a passing typecheck **before its first attempt to finish**. Track fixes after a refusal separately.

---

## Roles, Reviews, and Team Rules

### Roles and model billing

- **`chat` (default)** stays completely dormant—zero rules, zero notices, zero records, and zero extra sessions—until you explicitly invoke a `spec`, `build`, or `review` command (or opt in via `role: build`).
- **`build`** adds workspace facts, command time limits, regression and diff-hygiene gates, workhorse edit/batching habits, [detected stack checks](docs/cli-and-configuration.md#automatic-stack-packs), and up to two isolated `fresh-self-review` passes per session. A repair or a later edit after a pass can trigger the second review. Pi reserves a third review for changes that address findings from the second review.
  - Self-review makes extra billable requests and is **skipped automatically on frontier model families** (Claude Opus/Sonnet 4+, most GPT-5/GPT-6/o3/o4 models, and Gemini Pro/Argon/Carbon/Neon), while running on workhorse models (including Claude Haiku, Gemini Flash, Gemini 4 Hydrogen, `gpt-5-mini`, `gpt-5-nano`, and `gpt-6-luna`). Disable it anytime with `--modulator-no-review` or `/modulator review-off` in Pi, or add `fresh-self-review` to `disabled_rules` in your own config.
- **`review`** adds a changed-file brief in Pi, caller-tracing and live-probe reminders, and verdict-consistency checks.

See **[Roles, Model Billing, and Cross-Model Verification](docs/roles-and-reviews.md)** for the full frontier exclusion rules, provider data flow, role-switch behavior, and output-limit continuation retries.

### Review by another model

Start with the **witness check**: one or two models try to break a finished `build` in a disposable copy of the project, and Modulator passes on **only failures it reproduced in a fresh copy**:

```sh
pi --modulator-role build --modulator-witness provider/model-a,other-provider/model-b
```

Run `modulator config set witness_models <provider/model>` or `modulator init --witness auto --write-user-config` to enable witness checks for builds in Pi, `dsh`, and Claude Code. With one model family, `init` saves `self`, which uses the build model. Standalone `modulator witness` can reuse saved model names, but if you saved `self`, pass `--model provider/model` or `--model auto`.

You can also choose a separate model for isolated review (`--modulator-review-model`) or add a post-review requirement check (`--modulator-second-look`). See **[per-agent review settings, `self` fallback, cost, and safety](docs/roles-and-reviews.md#review-by-another-model)**.

### Workflow skills and team rules

In Pi, invoke the four bundled skills explicitly:

```text
/skill:modulator-spec   "Add rate-limit headers to /api/search"
/skill:modulator-build  .modulator/specs/add-rate-limit-headers/spec.md
/skill:modulator-review .modulator/specs/add-rate-limit-headers/spec.md HEAD~1..HEAD
/skill:modulator-rule   "Remind us to verify rollback after editing db/migrations/**"
```

Repository-local rules in `.modulator/pack.json` require explicit SHA-256 approval (`modulator trust approve`) and can never grant tool permissions or raise spend limits. See **[Team Rules, Repository Trust, and Local Measurement](docs/team-rules.md)** to scaffold, validate, distill from transcripts, and A/B test team rules, and **[Rule Packs](packs/README.md)** for the 23 universal rules and 30 stack packs.

---

## Supported Coding Agents

Every adapter declares a 7-flag [capability manifest](schema/adapter-capabilities.schema.json). Bundled rules that a host cannot run turn off automatically, and the plugin names them at startup. **Every rule you ask for fails closed:** if a team rule or a stack you name requires a capability the host lacks, activation stops before any model call rather than downgrading a refusal or review into text advice. Check compatibility offline with `modulator explain --adapter <pi|dsh|opencode|opencode2|hermes|claude-code|codex|agy|kilo|omp|cursor|cline|strix>`.

| Coding agent | Checked version | Where it runs | Reminders | Refuses calls | Holds a finish | Shortens long output | Reviews a build | Second look and witness check | Universal rules on, of 23 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [Pi](docs/adapters/pi-adapter.md) | `>= 1.12` | Terminal UI and headless | Yes | Yes | Yes | Yes | Yes | Yes | 21 |
| [DeepSeek Harness (`dsh`)](docs/adapters/dsh-adapter.md) | `0.4.0-rc.1` | Headless, web | Yes | Yes | Yes | Yes | Yes | Yes | 18 |
| [Hermes Agent](docs/adapters/hermes-adapter.md) | `1.1.1` | Local sessions | Yes | Yes | After edits | Yes | Yes | No | 18 |
| [OpenCode 2.x](docs/adapters/opencode-adapter.md#opencode-2x) | `2.6.7` | Terminal UI and `opencode run` | Yes | Yes | Yes | Yes | No | No | 17 |
| [Claude Code](docs/adapters/claude-code-adapter.md) | `2.1.358` | Hooks | Yes | Yes | Yes | Built in | With a reviewer you choose | Yes | 14, or 15 with a reviewer |
| [Codex](docs/adapters/codex-adapter.md) | `0.180.0` | Hooks | Yes | Yes | Yes | Built in | With a reviewer you choose | Second look only | 13, or 14 with a reviewer |
| [Antigravity CLI (`agy`)](docs/adapters/agy-adapter.md) | `1.6.4` | Terminal UI | Yes | Yes | Yes | Built in | No | No | 14 |
| [Cline CLI](docs/adapters/cline-adapter.md) | `3.0.77` | Terminal UI and headless | Yes | Yes | Yes | Built in | No | No | 14 |
| [Cursor](docs/adapters/cursor-adapter.md) (now Grok Build) | CLI `2026.12.23` | Hooks, not yet checked with a model | Yes | Yes | Yes | Built in | No | No | 14 |
| [omp](docs/adapters/omp-adapter.md) | `19.8.15` | Terminal UI and headless | Yes | Yes | Yes | Built in | No | No | 14 |
| [Kilo Code](docs/adapters/kilo-adapter.md) | `7.11.3` | Terminal UI and `kilo run` | Yes | Yes | No | No | No | No | 10 |
| [OpenCode 1.x](docs/adapters/opencode-adapter.md) | `1.18.31` | Terminal UI and `opencode run` | Yes | Yes | No | No | No | No | 10 |

- **Experimental:** a [launcher for Strix](docs/adapters/strix-adapter.md) `1.8.1` applies the rules to its scans of a local folder. It replaces internal functions of Strix, so another version can break it.
- **Holds a finish:** the agent cannot end a `build` until open checks pass, up to a [limit](packs/README.md#unresolved-checks-and-self-review). Without it, finish checks in stack packs are off too.
- **Shortens long output:** "Built in" means the agent already limits output itself, so Modulator turns its own output rules off.
- **Reviews a build**, **second look**, and **witness check** are explained in [Review by another model](#review-by-another-model).
- Only Pi lets Modulator change a call before it runs, for example to limit the time of a command. `inspect-diff` and `verify-after-edit` are off by default everywhere.
- [`modulator-harness`](docs/headless-harness.md) is Modulator's own headless runner. It can hold a finish, review a build, and run the second look and witness check.

See [`docs/adapters/README.md`](docs/adapters/README.md) for the capability matrix and instructions for [adding a new harness adapter](docs/adapters/README.md#adding-a-new-harness-adapter).

---

## An empirical science of coding-agent intervention

Our broader ambition is to develop an empirical science of coding-agent intervention. Much of the industry focuses on making individual models more intelligent. Modulator asks a complementary question.

**How much additional capability and reliability can we obtain from an existing model by scientifically designing the conditions under which it works?**

Consider an agent that has already run the right tests. Will a reminder help it recognize that it can stop, or prompt it to repeat the work? What happens if the code has changed since the tests passed?

We [compare the same decisions with and without guidance](research/behavior/verification/findings.md), count both gains and regressions, and measure the cost. We [assess each model separately](research/trials/model-profiles.md) and require independent grading on unfamiliar tasks before a set of reminders becomes an opt-in runtime profile.

Read the **[research and case studies overview](research/README.md)** (covering the [Workhorses 28-scenario study](https://pathguided.com/reports/workhorses), [10,000-project `AGENTS.md` mining](research/behavior/README.md), [exception-wording replications](research/trials/stack-replications.md), and the [PostgreSQL 17 C temporal tables archive](examples/pg17-sysver/README.md)), [explore proposed interventions](research/interventions/README.md), [record a trial](research/trials/README.md), or **[support ongoing trials](https://pathguided.com/support)**.

---

## Documentation Map

| Guide | What it covers |
| --- | --- |
| **[Getting Started](docs/getting-started.md)** | `modulator init` and `modulator summary`, 2-minute agent quickstarts, and a `$0` disposable `/tmp` sandbox walkthrough. |
| **[Roles, Model Billing & Reviews](docs/roles-and-reviews.md)** | `chat` / `build` / `review` roles, frontier model exclusions, automatic self-review, witness checks, second look, and per-agent review settings. |
| **[Team Rules, Trust & Measurement](docs/team-rules.md)** | `.modulator/pack.json` SHA-256 trust model, rule anatomy, CLI scaffolding, transcript distillation, silent trials, and paired A/B evaluation. |
| **[CLI, Configuration & Privacy](docs/cli-and-configuration.md)** | `modulator` CLI commands, settings, `/modulator` slash commands, `npm run ab`, and local storage/redaction. |
| **[Rule Packs Catalog](packs/README.md)** | Precedence, zero-hint policy, and guides for [Universal](packs/universal/README.md) and 30 bundled language, framework, and tooling stack packs. |
| **[Harness Adapters & Extensibility](docs/adapters/README.md)** | 7-capability matrix, fail-closed activation, individual adapter guides, and adding new harness adapters. |
| **[Headless Harness (experimental)](docs/headless-harness.md)** | Set up `modulator-harness`, build from a spec or review a pull request unattended, and read the results. |
| **[Research, Trials & Case Studies](research/README.md)** | Empirical findings, [Workhorses study](https://pathguided.com/reports/workhorses), [intervention catalog](research/interventions/README.md), [trial framework](research/trials/README.md), and [10,000-project behavior study](research/behavior/README.md). |
| **[Evaluation Protocols](docs/evaluation/README.md)** | Evidence hierarchy, [pinned OpenRouter providers](docs/current-pinned-providers.md), [blind holdout contract](docs/evaluation/grader-and-holdout-contract.md), and [timing & frontier protocol](docs/evaluation/timing-and-frontier-protocol.md). |
| **[Examples & PG17 Replay](examples/README.md)** | [PostgreSQL 17 write-up & local grader](examples/pg17-sysver/README.md), [v2 offline replay analysis](docs/replay/pg17-v2-replay.md), and custom `tasks.json` setup. |
| **[Archived v0.1 Compatibility](docs/v1-compatibility.md)** | Running legacy `pathguided-modulator-profile/v1` profiles (`deepseek-official-v2`, `deepseek-isoquant-v2`) in Pi. |

## Development

```sh
npm install --omit=peer  # once: adds @pathguided/agent-eval, which compares paired runs
npm test                 # Unit, contract, pack, adapter, replay, distillation, and E2E tests
npm run demo             # Zero-API-key walkthrough (trust approval, active vs. silent build, scorecard)
npm run rehearse         # What reaches the model in each setup, from scripted sessions without model calls
npm run smoke            # End-to-end Pi CLI install, extension/skills load, and CLI smoke test
```

## Support Our Research

PathGuided publishes Modulator, its rule packs, trial plans, and negative or inconclusive results openly so engineers can see what helps coding agents and what costs tokens without improving outcomes. Support ongoing model evaluations and open benchmarks at **[https://pathguided.com/support](https://pathguided.com/support)**.

## License

Modulator and its bundled skills use [Apache-2.0](LICENSE). PostgreSQL 17 source excerpts in the example patches and report retain the [PostgreSQL License](NOTICE).
