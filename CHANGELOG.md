# Changelog

All notable changes to **Modulator** (`@pathguided/modulator`, formerly `@pathguided/pi-modulator`) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- After upgrading, an active `dsh` build with changes can start one billed review by default. The provider receives your changes, messages and any attached spec. Set `DSH_MODULATOR_DISABLE_RULES=fresh-self-review` to opt out. The `dsh` command printed by `modulator init` honors `--review-model` and `--second-look` separately.
- Experimental `modulator-harness` (`src/cli/harness.mjs`), an unattended runner with one `bash` tool: `build <spec.md>` implements a spec in a clean checkout and `review <PR or base..head>` reviews a change in a temporary clone, against a spec with `--spec`. Every build is self-reviewed, on another model with `--review-model`. It uses the models and credentials configured for Pi, enforces spending and time limits, and reports `blocked` when a finish gate or self-review finding is still open (`docs/headless-harness.md`).
- v2 rule engine (`src/core/`) that evaluates validated JSON rules, resolves competing actions, enforces separate initial and mid-session byte budgets, and records whether expectations passed on time, passed late, missed, or remained unknown.
- Bundled universal pack (`packs/universal/pack.json`, 23 rules across `chat`, `build`, and `review`) and optional TypeScript (`packs/stack/typescript-node/pack.json`) and Elixir (`packs/stack/elixir/pack.json`) stack packs, with Pi observation hooks collecting `ts_input_digest` and compiler execution evidence across `tsc` and supported package scripts.
- Pi build sessions now limit whole-disk searches such as `find / -name tsc | head` to 2 minutes when the other commands are quick. Tests, lint, type checks and inline scripts get 10 minutes, and other commands get 30 minutes. The rules preserve explicit timeouts and exempt migrations and background jobs. Team packs can override `limit-root-search-time`, `limit-test-time` and `limit-command-time` (see `packs/universal/README.md`). Shortened output keeps the timeout message, and a timeout does not count as a failed check.
- Repository team packs (`.modulator/pack.json` and `.modulator/rules.json`) with per-repository SHA-256 trust approval. `.modulator/config.json` applies independently; adapter permissions and spending limits still apply.
- Isolated review session on build completion in Pi, on the build's model and thinking level (may make multiple billable requests; disable with `--modulator-no-review`, `PI_MODULATOR_NO_REVIEW=1`, or `/modulator review-off`).
- `/skill:modulator-rule` bundled skill (`skills/modulator-rule/SKILL.md`) guiding private rule staging, validation, silent-trial auditing, checkpoint screening, paired evaluation, and trust approval without editing Modulator source.
- `modulator` CLI (`src/cli/modulator.mjs`, keeping `pi-modulator` as a `"bin"` alias) with rule inspection (`explain`), trust management (`trust approve|revoke|list|check`), deterministic offline trace replay (`replay`), scorecards (`scorecard`), local privacy controls (`records data-flow|prune|export`), registry inspection (`detectors`, `transforms`, `facts`), team pack authoring (`rule init|validate|digest`), and local distillation (`distill mine|draft|trial|decide`, including `--labels`, `--records-out`, and `--events-out`).
- Shared harness-neutral `MODULATOR_*` environment variables (`MODULATOR_ROLE`, `MODULATOR_MODE`, `MODULATOR_STACK`, `MODULATOR_DISABLE_RULES`, `MODULATOR_STATE_DIR`) across Pi, DeepSeek Harness (`dsh`), OpenCode, and the CLI, alongside per-harness overrides and automatic fallback from `~/.local/state/modulator` to an existing `~/.local/state/pi-modulator` store.
- Local distillation library (`src/distill/index.mjs`) and one-turn checkpoint screener (`scripts/screen-checkpoints.mjs`) with built-in `--runner openai-compat` and `--runner pi` continuation runners alongside `--runner-module` and `--runner-cmd`, pre-dispatch spend reservation, prefix-digest checks, and credential redaction.
- `modulator distill habits` compares working habits across models, such as operations per response and checks after the last edit, from sessions saved by Claude Code, Codex, Antigravity or Pi. It runs locally and reports counts only.
- Zero-API-cost local mock runtime probe harnesses for OpenCode 1.18.31 (`scripts/opencode-probes.mjs`) and DeepSeek Harness `dsh` 0.3.0-rc.4 (`scripts/dsh-probes.mjs`), with offline deterministic unit tests.
- Headless DeepSeek Harness (`dsh` 0.3.0-rc.4) v2 adapter and zero-dependency Cordis plugin (`src/adapters/dsh/plugin.mjs`, `docs/adapters/dsh-adapter.md`) supporting `tell`, `change_output`, `refuse_call` (parent and `subagent` sessions), and `refuse_finish` with fail-closed activation barriers, repository SHA-256 trust verification, local JSONL records, and out-of-repo offloaded artifacts.
- Headless OpenCode (1.18.31) v2 adapter and zero-dependency plugin (`src/adapters/opencode/plugin.mjs`, `docs/adapters/opencode-adapter.md`) supporting `tell` (via experimental transform hooks) and `refuse_call` (parent and `task` sessions) with fail-closed activation barriers on unsupported capabilities, repository SHA-256 trust verification, and local JSONL records.
- The OpenCode plugin also runs on OpenCode 2.x, where it can shorten tool output as well. It cannot hold a finish on either version.
- Team packs can require a command to pass after certain files change, with the detectors `files_edited` and `command_passed_for_head`. A later edit of those files opens the check again (`packs/README.md` has a complete example).
- Stack packs for Rust, Go and Python (pytest and mypy) load automatically, like the TypeScript and Elixir packs, and can hold a build until one check has passed on the current code. Turn all stack packs off with `"stacks": []` in `.modulator/config.json`, or one rule by adding its ID to `disabled_rules`.
- `verify-after-edit` asks once for a check when source files changed after the last one. It is off by default (`packs/universal/README.md`).
- `diff-hygiene` also finds focused tests such as `test.only`, conflict markers and leftover backup files in the changes of a build.
- Pi builds and reviews continue after a reply that was cut off at the model's output limit, at most twice per session. Each continuation is an extra billable request.
- In Pi and `dsh`, the start facts of a build or review name the project's checks, such as the test and lint scripts in `package.json`.
- A Pi `review` starts with a short list of the changed files, the command that shows the full diff, and whether a spec is attached.
- Pi and `dsh` warn the user when a run ends with checks still open.
- `--modulator-review-model` lets Pi review a build with another model. That model's provider bills the review and receives the diff, the spec and your messages (`docs/cli-and-configuration.md`).
- In Pi, a notice tells the user once per session when the agent first edits a source file in the default `chat` role, where the build checks are off. The model does not see it. Start with `--modulator-role chat` to stay in `chat` without the notice (`docs/cli-and-configuration.md`).
- `npm run rehearse` runs a scripted session in each supported setup, without model calls, and shows which rules reach the model and which are off (`docs/getting-started.md`).
- Rules can use `"model": { "exclude_group": "frontier" }` instead of listing model names. The list comes from the installed Modulator version, and versions without it reject a pack that uses the group (`packs/README.md`).
- Six optional style preferences for `build`, such as `functional-js` and `minimal-changes`. Turn them on with `MODULATOR_OPINIONS` in Pi, `dsh` or OpenCode. They only advise and are off by default (`packs/opinion/README.md`).
- Stack packs for Next.js and Expo load automatically. In a `build`, they remind the agent to check the API reference for the project's version when it opens or edits a route or configuration file. They never hold a finish. Setting `MODULATOR_STACK` replaces automatic loading (`docs/behavior-context.md`).
- `modulator-harness build --protocol` requires a passing check on the final changes for medium and hard specs, and also a plan and a look at the final diff for hard ones. It is experimental and off by default (`docs/behavior-protocol.md`).
- `node scripts/behavior-eval.mjs` runs a small development test of an agent's first choices and its recovery after a refused finish. It runs offline unless you supply a model (`docs/behavior-evaluation.md`).
- `modulator init` detects a project's stacks, writes `.modulator/config.json` and prints the start command for each supported harness it finds. It starts nothing and keeps an existing config that differs unless you add `--force` (`docs/getting-started.md`).
- `--second-look <provider/model>` lets `modulator-harness build` and `continue` ask another model once, after the self-review passes, which parts of the spec to check again. It is off by default. That model's provider bills the request and receives the task and the changes. Edits that follow can still reach the spending or time limit (`docs/headless-harness.md`).
- `modulator summary` shows what Modulator did in the latest session recorded on this machine, such as held finishes, self-reviews, repaired writes and spend. Use `--session <id>` for another session.
- In a `build`, stack packs can remind the agent, once per session for each rule, when it opens or edits a generated Go file, changes a Prisma schema, adds a TypeScript suppression or unsafe cast, adds a possible panic to a Rust function that returns `Result`, or reads a Next.js page or layout with a server import. The reminders never hold a finish. The Prisma pack is new and loads automatically (`docs/stack-signals.md`).
- In a `build`, stack packs can suggest a recovery, once per session for each rule, when a command fails with a known error, such as a failed Prisma migration, mismatched Expo packages or a pytest run that selected no tests. They run nothing and never hold a finish (`docs/stack-diagnostics.md`).
- An optional `git` stack pack reminds a build about existing uncommitted work, merge conflicts, partly staged changes, broad `git add` commands, `git clean` previews and rejected pushes. It never blocks a command. It loads only when you name it, and naming stacks replaces automatic loading (`packs/stack/git/README.md`).

### Changed
- Renamed the repository and package from `PathGuided/pi-modulator` (`@pathguided/pi-modulator`) to **`PathGuided/modulator`** (**`@pathguided/modulator`**) to reflect multi-harness support, while preserving the `pi-modulator` CLI alias and legacy state-directory detection.
- Relicensed Modulator and its bundled skills from `GPL-3.0-only` to `Apache-2.0` (`LICENSE` and `NOTICE`), retaining the PostgreSQL License for PG17 source excerpts.
- Replaced the unpublished npm install command with separate GitHub, HTTPS, and local checkout install instructions, plus a single-session extension-only flag (`pi -e ./extensions/modulator.ts`).
- Pi now starts in v2 `chat` mode by default. Use `--modulator-engine v1` or select an archived profile with `--modulator-profile` for v0.1 compatibility.
- `npm run demo` now runs a zero-API-key offline simulation using the v2 resolver, engine, and Pi adapter, comparing active and silent delivery and clearing a refused finish with simulated compiler evidence.
- Updated `scripts/ab.mjs` to support v2 study arms (product-vs-frontier, guidance-timing, and single-rule comparisons), pinned private team-pack staging and provenance verification (`--candidate-pack`, `--candidate-digest`), isolated review cost tracking, opaque `blind-export` / `blind-import` grading validation, paired `analyze` reports, matched discovery tools (`+grep,+find,+ls`), a single combined per-run wall-clock budget across stages, and reproducible interleaved ordering (`--interleave`, `--seed`).
- Updated `scripts/smoke-test.sh` to verify all four bundled skills (`modulator-spec`, `modulator-build`, `modulator-review`, `modulator-rule`) and the v2 CLI discovery, authoring, explain, and data-flow commands in an isolated agent directory.
- `dsh` and OpenCode start without a list of disabled rules. Bundled rules that the host cannot run are turned off and named at startup. A team rule that the host cannot run still stops activation.
- `inspect-diff` is off by default. A team pack can turn it on (`packs/universal/README.md`).
- GPT-5 mini, GPT-5 nano and GPT-6 Luna no longer count as frontier models, so the bundled workhorse rules apply to them. In Pi, a `build` on them can now start a self-review, which the provider bills. Add `--modulator-no-review` to skip it.
- `green-checkpoint` holds a finish when the latest run of a check that passed earlier in the session failed. It follows each command separately, also in long builds, and a regressed test counts as fixed only when that test passes again.
- `scripts/ab.mjs` no longer passes unrelated credentials to the model under test. Use `--pass-env NAME` if a run needs one of them.
- `scripts/ab.mjs` keeps the candidate pack out of the files and Git history of every arm, and stops before any model call when none of its rules can fire. The transcript audit flags more ways to reach study files. Do not compare runs from before and after this change.

### Fixed
- An untracked link to a folder, such as a shared `node_modules`, no longer stops the isolated Pi review. Untracked links that lead outside the project or to a missing target are left out of the review copy, and the reviewer is told which ones.
- Isolated Pi reviews no longer start with the text `[unavailable]`. A message that holds only facts nobody observed is recorded as suppressed (`facts_unavailable`) instead of being sent.
- Preserved matched thinking settings and recorded DeepSeek tool-turn `reasoning_content` across paired control and treatment checkpoint continuations in `scripts/screen-checkpoints.mjs` and `src/eval/live-checkpoint-runner.mjs` (`--thinking`, `--reasoning-content-compat`). Automatic mode can include reasoning for DeepSeek models or hosts and when thinking is enabled. Use `--reasoning-content-compat never` to strip it for strict endpoints.
- The TypeScript finish check is off in projects where nothing shows how to check types. Before, it could refuse the finish until the retry limit and prevent the self-review.
- After a self-review with findings, the builder gets the evidence and the suggested correction, and an edit alone no longer answers several open findings. When only one is open, a code change still counts as its fix.
- Standalone reviews in Pi and `dsh` have their verdict checked when the model answers in JSON without the completion tool.
- Pytest started through `python -m`, `uv`, `poetry`, `pdm` or `pipenv` is recognized as a test run. Before, `green-checkpoint` missed failures in these runs.
- Checks that a `dsh` subagent leaves open now hold the finish of the agent that started it.
- After a role switch in an open Pi session, the start rules of `build` and `review` are sent with the next prompt. Before, they were lost.
- Pi can read an attached spec that is outside the checkout.
- A rule with a path condition also matches when the agent names the file by its absolute path (Pi) or through a linked folder (Pi, `dsh` and OpenCode). A pattern that contains the project's absolute path no longer matches: write it relative to the folder where the session runs (`packs/README.md`).
- Isolated Pi reviews leave out other checkouts inside the project and no longer write their records into the project under review.
- A failed record write no longer turns off the rules in Pi or stops `dsh` and OpenCode. The user is told once.
- After a failed edit, the model sees the current lines near the place it tried to change.
- The Elixir finish check accepts Mix commands that set options such as `MIX_OFFLINE=true`, redirect stderr with `2>&1` or join checks with `&&`. Before, it could refuse the finish until the retry limit and prevent the self-review.
- In a repository with several projects, the Go, Rust, Python and Elixir finish checks need a passing command in each project that was edited. Before, a pass in another project counted. A test fixture with its own `go.mod` or `Cargo.toml` can count as a project. A nested Python package with its own `pyproject.toml` is not checked when only other projects in the repository configure the tool (`docs/project-checks.md`).
- The TypeScript finish check accepts a typecheck that runs before piped tests, such as `npm run typecheck && npm test | tail`, and the refusal says that a piped typecheck does not count.

### Documentation
- Restructured [`README.md`](README.md) with a 5-second problem/behavior overview, Table of Contents, and links to [PathGuided](https://pathguided.com) and the [Workhorses research study](https://pathguided.com/reports/workhorses); added two-track onboarding in [`docs/getting-started.md`](docs/getting-started.md), extracted [`docs/cli-and-configuration.md`](docs/cli-and-configuration.md) and [`docs/v1-compatibility.md`](docs/v1-compatibility.md), linked all pack guides in [`packs/README.md`](packs/README.md), added a new-harness implementation guide to [`docs/adapters/README.md`](docs/adapters/README.md), and marked pre-ship feasibility spikes ([`dsh-spike.md`](docs/adapters/dsh-spike.md), [`opencode-spike.md`](docs/adapters/opencode-spike.md)) as historical records.
- Documented the PostgreSQL 17 cutoff at 45.0 minutes on turn 368 (exit 143, 26/28 checks). The guided build took 49.5 minutes and the full run took 78.6 minutes (28/28). One attempt per condition with unequal stages and time budgets cannot isolate the effect of guidance.
- Described the development checklists in the archived v0.1 review prompts and how the report counts completed turns and tool calls.
- Explained why the archived summary shows zero injected bytes. The timeline counts 21,109 bytes across 28 interventions, excluding Turn-0 text. Six artifact records bring the total to 34 actions. The original run data remains unchanged.

## [0.1.0] - 2026-12-20

### Added
- JSON profile schema (`schema/profile.schema.json`, `pathguided-modulator-profile/v1`) with `additionalProperties: false` and an 18-primitive allowlist (no executable code, shell commands, or user-supplied regular expressions).
- Bundled DeepSeek V4.1 Flash profiles (`profiles/deepseek-official-v2.profile.json` and `profiles/deepseek-isoquant-v2.profile.json`), each with 18 rules (11 build, 7 review).
- Schema validator (`src/schema-validator.mjs`), profile loader with SHA-256 verification and offline cache (`src/profile-loader.mjs`), and `spec.md` parser (`src/spec-parser.mjs`).
- Modulation engine (`src/engine.mjs`) covering ambient tool guards, edit anchor recovery, partial-write checks, pre-commit hygiene, passing-test checkpoint tracking, pre-edit requirement-to-test matrix gates, and review completion checks.
- Pi 1.9+ extension (`extensions/modulator.ts`) and three standalone skills (`/skill:modulator-spec`, `/skill:modulator-build`, `/skill:modulator-review`).
- Scripted Pi demo (`npm run demo`), A/B runner and HTML report generator (`npm run ab`, `npm run visualize`), package smoke test (`npm run smoke`), and PostgreSQL 17 temporal tables example (`examples/pg17-sysver/`).
