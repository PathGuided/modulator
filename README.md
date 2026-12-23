# @pathguided/pi-modulator

Declarative runtime rules, measurement, and skills for planning, building, reviewing, and authoring rules in [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) (v1.9+), with headless v2 adapters for [DeepSeek Harness (`dsh`)](docs/adapters/dsh-adapter.md) and [OpenCode](docs/adapters/opencode-adapter.md).

Pi Modulator is a **companion to `AGENTS.md`**, not a replacement. It watches for runtime events—such as a failed edit, a large shell log, or an attempt to finish a build—applies declarative rules, and records what reached the model, what happened next, and any usage the provider reported. For a step-by-step hands-on walkthrough across the local CLI, Pi, `dsh`, and OpenCode, start with the [Getting Started guide](docs/getting-started.md).

By default, Pi Modulator starts in **v2 `chat`** with the [universal pack](packs/universal/pack.json). For example, if an edit misses its target, Pi Modulator can show the model the current file excerpt. Ordinary chat uses no finish gates or extra review sessions. Run `/modulator explain` to see which rules apply to your model and repository.

> **Build can incur additional model charges.** By default, finishing a build on an eligible model can start one isolated review session with the same model. That session can make **multiple billable requests**. The review brief, diff, and file contents can reach your provider. To skip automatic review, pass `--modulator-no-review`, set `PI_MODULATOR_NO_REVIEW=1`, or run `/modulator review-off`.

Use `/modulator silent` to record what the rules would do without injecting messages, changing tool inputs or results, or blocking completion. Use `/modulator off` or `PI_MODULATOR_OFF=1` to disable modulation and `/modulator active` to re-enable it.

## How it pairs with `AGENTS.md`

`AGENTS.md` holds static project context, architecture notes, conventions, and upfront instructions. When you put behavior-changing rules in `AGENTS.md` that work against a model's default habits, models frequently drift past them over a long session.

Pi Modulator complements `AGENTS.md` with timely, event-triggered reminders—and optional output transforms, tool-call blocks, finish checks, or isolated review—delivered when a failure or finish attempt occurs, aiming to keep adherence higher without packing more instructions into Turn 0. Whether trigger timing outperforms the same guidance placed upfront in `AGENTS.md` is being evaluated under the [timing and frontier protocol](docs/evaluation/timing-and-frontier-protocol.md).

Like `AGENTS.md`—where general advice helps, while tailoring guidance to your stack and codebase yields more value—Pi Modulator layers three declarative rule sources in precedence order (**team > stack > universal**):

- **Universal rules** ([`packs/universal/pack.json`](packs/universal/pack.json)): broadly applicable defaults for failed edits, missing paths, output handling, and build or review checks.
- **Optional stack packs** ([TypeScript on Node](packs/stack/typescript-node/pack.json), [Elixir](packs/stack/elixir/pack.json)): language and toolchain rules layered on demand.
- **Repository-specific team rules** (`.modulator/pack.json`): private rules tailored to your codebase, validated and SHA-256 approved before activation.

The same packs and CLI run across [Pi](extensions/modulator.ts) (`7/7` target capabilities), [DeepSeek Harness (`dsh`)](docs/adapters/dsh-adapter.md) (`4/7` verified in headless mode), and [OpenCode](docs/adapters/opencode-adapter.md) (`2/7` verified in headless mode), failing closed whenever an enabled rule needs a capability the active adapter does not support. See [`docs/getting-started.md`](docs/getting-started.md) to verify the CLI offline at `$0`, author and trust a `.modulator/` team pack, and test each harness.

## Install

Requires Node.js `>= 22.19.0` and Pi `>= 1.9`.

The package is not published on the public npm registry. Choose **one** install method to load the extension and all four bundled skills.

**From GitHub**

```sh
pi install git:github.com/PathGuided/pi-modulator
```

**From GitHub using an HTTPS URL**

```sh
pi install https://github.com/PathGuided/pi-modulator
```

**From a local checkout**

If you already cloned the repository, skip the clone. Pi loads files directly from the checkout, so keep the folder in place.

```sh
git clone https://github.com/PathGuided/pi-modulator
```

Run the install command from the parent directory of the checkout.

```sh
pi install ./pi-modulator
```

To try just the extension for one session, run this command from the repository root. It skips the bundled skills and leaves installed packages unchanged.

```sh
pi -e ./extensions/modulator.ts
```

## How v2 Works

The Pi adapter collects observations such as file excerpts, directory listings, Git state and test results. The [engine](src/core/) evaluates rules on `start`, `tool_call`, `tool_result` and `finish` events using built-in [detectors](src/detectors/) and [transformations](src/transforms/).

- **Tell** adds guidance to the initial prompt or the current turn. The initial prompt has its own budget so later messages can leave the prefix stable.
- **Change** rewrites tool inputs subject to the adapter’s safety checks, or shortens tool output while preserving errors. Full logs can be stored outside the checkout.
- **Refuse** blocks a tool call or lists the checks that still prevent completion.
- **Review** starts an isolated Pi session on a copy of the build workspace. The reviewer can inspect files and the diff.

### Universal rules

The [universal pack](packs/universal/pack.json) ships 19 rules. The role determines which ones can run.

- **`chat`** helps with failed edits, missing paths, truncated writes, large outputs and broad filesystem searches. It adds no start message.
- **`build`** adds checks for regressions, diff hygiene and uninspected changes. The `fresh-self-review` rule can launch automatic review at finish.
- **`review`** focuses on tracing callers, checking findings and submitting a consistent verdict. Switching to this role manually keeps you in the current workspace.

For workspace facts at session start, select the initial role with `--modulator-role build` or `--modulator-role review`. Switching roles later does not rerun the start rules. Some reminders and automatic review exclude specific model families after removing provider and router prefixes such as `openrouter/`. Recovery, regression and typecheck rules apply across model families.

### Optional stack packs

Use `--modulator-stack typescript-node,elixir` at startup or `/modulator stack typescript-node` in Pi.

- [TypeScript on Node](packs/stack/typescript-node/pack.json) can remind the builder to typecheck after a source or configuration edit and refuse a finish attempt without verified results. The [Pi hooks](src/adapters/pi/observations.mjs) recognize `tsc` and supported package scripts, including checks in `&&` chains. The [detector](src/detectors/stack-typescript.mjs) requires a successful exit, matching input digests and coverage of changed projects. After a Node ESM import error, fix the import without weakening compiler settings and rerun the original command. See the [observation limits](docs/evaluation/typescript-node-stack-eval.md#2-candidate-typescript-on-node-stack-rules).
- [Elixir](packs/stack/elixir/pack.json) adds Mix and ExUnit guidance and checks for a passing compilation or test run on the current revision after an Elixir edit.

### Team rules and trust

Place private rules in `.modulator/pack.json` or the `.modulator/rules.json` shorthand. Packs are [validated JSON](schema/rule-pack.schema.json). They select built-in behavior and cannot grant tool permissions or raise spending limits. A matching rule ID replaces the entire lower-layer rule in the order **team > stack > universal**. Duplicate IDs within one layer fail validation. See the [pack guide](packs/README.md).

Run `/modulator trust check` and inspect the pack before using `/modulator trust approve <pack-id>`. Approval binds the canonical repository path to the pack’s SHA-256 digest. A valid pack without matching approval is skipped with a warning, including in non-interactive sessions. A changed digest needs fresh approval. Invalid configuration or pack validation errors can prevent activation altogether.

**Inspect `.modulator/config.json` separately.** Pi reads it independently of team pack approval. It can select stacks, disable rules, set a default mode or tighten budgets. Use `/modulator explain` to inspect the resulting rules.

## Zero-API-Key v2 Demo

Run the walkthrough from the root of a [local checkout](#install). It costs $0, makes no network requests and leaves `~/.pi` untouched.

```sh
npm run demo
```

The demo runs the v2 engine and Pi adapter against scripted events in a temporary TypeScript workspace. It simulates edits, compiler results, token counts and timings. It runs neither Pi nor the TypeScript compiler.

1. The resolver skips the unapproved team pack. After approval, `explain` shows the team override of `use-edit-tools`, the private `migration-needs-rollback` rule, the TypeScript stack and two disabled rules.
2. Both sessions recover from `edit-mismatch` within the expected window. The engine selects `offload-large-output` over `shell-output-compact`. Only the active session writes the log outside the checkout.
3. At turn 13, active mode refuses to finish without a typecheck. Simulated compiler evidence clears the gate with a `late_pass` and the retry succeeds. Silent mode records the proposed refusal, injects zero bytes and finishes on turn 13. The demo prints a scorecard for each session.

## Local CLI (`pi-modulator`)

Run these commands from a checkout. If your package manager linked the executable, you can replace `node src/cli/modulator.mjs` with `pi-modulator`.

```sh
node src/cli/modulator.mjs --help
node src/cli/modulator.mjs explain --stack typescript-node --model openrouter/deepseek/deepseek-v3.2
node src/cli/modulator.mjs trust check --repo .
node src/cli/modulator.mjs trust list --repo .
node src/cli/modulator.mjs records data-flow --repo .
node src/cli/modulator.mjs scorecard --markdown
```

The replay command accepts a v2 event trace, Pi JSONL transcript or PostgreSQL 17 report. This example replays one archived run twice and checks that the results match.

```sh
node src/cli/modulator.mjs replay docs/pg17-sysver/index.html --run vanilla-1 --verify-determinism --scorecard
```

### Author and validate rule packs

List the built-in detectors, transformations, and `{fact}` template placeholders before drafting rules. Pass `--json` to any of these commands for structured output.

```sh
node src/cli/modulator.mjs detectors --json
node src/cli/modulator.mjs transforms --json
node src/cli/modulator.mjs facts --json
```

Scaffold a starter team pack, stamp its canonical SHA-256 digest after editing, and validate it against the schema, trusted registry, privilege boundary, generalizability lint, digest, and optional repository-level collisions (`--repo`). `rule init` creates `.modulator/pack.json` and `.modulator/config.json` (if absent) and refuses to overwrite an existing pack unless `--force` is passed.

```sh
node src/cli/modulator.mjs rule init --repo . --id my-team
node src/cli/modulator.mjs rule digest .modulator/pack.json --write
node src/cli/modulator.mjs rule validate .modulator/pack.json --repo .
```

### Distill and evaluate candidate rules locally

Keep transcripts, labels and outputs in a fresh private directory outside the repository. Set `WORK` to that directory and `SESSION` to a local Pi JSONL transcript or v2 event stream. Run the examples from the Pi Modulator checkout. Set `REPO` to the target repository.

```sh
node src/cli/modulator.mjs distill mine "$SESSION" --min-occurrences 2 --out "$WORK/clusters.json"
```

Inspect the clusters and set `CLUSTER` to a selected index or key. Review the generated pack and dossier. Drafting is deterministic by default. Use `--model-runner` only with a reviewed ESM callback.

```sh
node src/cli/modulator.mjs distill draft "$SESSION" --cluster "$CLUSTER" --repo "$REPO" \
  --pack-out "$WORK/pack.json" --dossier-out "$WORK/review.md"
```

Set `RULE_ID` to the ID printed by the draft command. Set `EVENTS` to the development event stream or Pi transcript to replay. The first pass records opportunities and checks whether silencing the candidate left baseline decisions unchanged.

```sh
node src/cli/modulator.mjs distill trial --rule "$WORK/pack.json" --rule-id "$RULE_ID" \
  --events "$EVENTS" --repo "$REPO" --out "$WORK/trial.json"
```

If the verdict is `audit_required`, review the triggers in `audit_sample_ids`. Save a JSON object in `$WORK/labels.json` mapping each sampled ID to `true` for a false positive or `false` for a valid opportunity. Rerun with these labels to export the normalized events and observer records.

```sh
node src/cli/modulator.mjs distill trial --rule "$WORK/pack.json" --rule-id "$RULE_ID" \
  --events "$EVENTS" --repo "$REPO" --labels "$WORK/labels.json" --out "$WORK/silent.json" \
  --records-out "$WORK/records.jsonl" --events-out "$WORK/normalized-events.jsonl"
```

Only advance a passing candidate. Follow the [measurement guide](skills/modulator-rule/SKILL.md#5-measure-before-activation) to create `screen.json` and `paired.json`. For private paired runs, pass `--candidate-pack "$WORK/pack.json"` and `--candidate-digest "$CANDIDATE_DIGEST"` to `scripts/ab.mjs run` using the digest you reviewed. Live runs may incur charges.

```sh
node src/cli/modulator.mjs distill decide --silent "$WORK/silent.json" \
  --screen "$WORK/screen.json" --paired "$WORK/paired.json" --json
```

The decision can be `keep`, `revise`, `drop` or `not_enough_runs`. For an earlier decision, supply the available silent report and omit unavailable stages. Paired evidence requires a screen for the same rule.

### Manage pack approvals

`trust check` exits with status 1 for an unapproved pack. After reviewing the rules, replace `my-team` with the pack ID from that check. Omitting the target approves **all discovered team packs**. Set `--repo` to the target checkout if it differs from the current directory.

```sh
node src/cli/modulator.mjs trust approve --pack-id my-team --repo .
```

To withdraw that approval, run `node src/cli/modulator.mjs trust revoke my-team --repo .`.

### Local storage and privacy

The extension and CLI share a local records directory outside the checkout. Use `records data-flow` to inspect its location and what can reach your provider during inference. **Pruning and export cover all repositories sharing that directory.** For these commands, `--repo` checks the storage location only.

**Raw Pi replay logs are off by default.** Set `PI_MODULATOR_CAPTURE_EVENTS=1` to save v2 events in `<stateDir>/events/<safeSessionId>.events.jsonl`. Setting `PI_MODULATOR_EVENTS_DIR` also enables capture and selects a custom directory. Use a private directory outside the checkout without symlinks (mode `0700` for the directory and `0600` for files on Unix). Capture applies in active and silent modes. Off mode writes no events.

These logs can contain commands, tool inputs, file excerpts, output and credentials. The records export, redaction and pruning commands leave them untouched. Inspect logs before sharing and delete them manually when you finish replaying a session.

Export requires `--opt-in`. To export a single session, replace `session-123` with its ID and choose a new file outside the checkout and the live records directory. Default redaction marks each record with `trace.redacted: true` and `trace.replayable: false`. Inspect the file for sensitive data before sharing it.

```sh
node src/cli/modulator.mjs records export --opt-in --session session-123 --out ../exported-records.jsonl
```

**Pruning deletes records across sessions.** The following command removes records older than 30 days and keeps at most the newest 5,000 of those remaining.

```sh
node src/cli/modulator.mjs records prune --max-age-days 30 --max-records 5000
```

## Commands, Flags, and Environment Variables

### In-session `/modulator` commands

| Command | Effect |
| --- | --- |
| `/modulator` or `/modulator status` | Show engine, role, model and attached spec, plus v2 mode, packs and storage paths or the v1 profile. |
| `/modulator explain` | Show active, overridden, disabled, and rejected v2 rules with pack origins and digests. |
| `/modulator trust [check\|list\|approve [pack-id]\|revoke <pack-id>]` | Inspect, approve, list, or revoke repository `.modulator/` pack SHA-256 approvals. |
| `/modulator chat` | Switch to the default low-cost v2 `chat` role. |
| `/modulator build [specPath]` | Switch to `build` role, optionally attach `specPath`, and enable build completion tools. |
| `/modulator review [specPath]` | Switch to `review` role, optionally attach `specPath`, and enable review completion tools. |
| `/modulator stack <names\|none>` | Select comma-separated stack packs. `none` clears the session selection. Stacks in `.modulator/config.json` still apply. |
| `/modulator review-off` or `/modulator review-on` | Disable or enable automatic review on build finish. |
| `/modulator silent` or `/modulator active` | Observe proposed actions locally (`0` injected bytes) or apply them. |
| `/modulator off` | Disable all modulation hooks and tools for the current session. |
| `/modulator spec [path]` | Parse and attach a `spec.md` file to the session (omit `path` to clear). |
| `/modulator load <id\|path\|url> [sha256]` | Load a v1 profile without restarting Pi. Its rules activate only for matching models. |
| `/modulator ambient` | Switch to `ambient` role in archived v1 mode (maps to `chat` in v2). |

### CLI flags and environment variables

| CLI flag | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `--modulator-engine <v2\|v1>` | `PI_MODULATOR_ENGINE` | `v2` | Select the engine. Explicit engine selection takes precedence over profile selection. |
| `--modulator-mode <active\|silent\|off>` | `PI_MODULATOR_MODE` | `active` | Apply rules, record silently (`0` injected bytes), or disable modulation. |
| `--modulator-stack <names>` | `PI_MODULATOR_STACK` | *(none)* | Add comma-separated stack packs (e.g. `typescript-node,elixir`). |
| `--modulator-no-review` | `PI_MODULATOR_NO_REVIEW=1` | `0` | Disable automatic review on build finish. |
| `--modulator-role <chat\|build\|review\|ambient\|off>` | `PI_MODULATOR_ROLE` | `chat` (v2), `ambient` (v1) | Initial modulation role. |
| `--modulator-spec <path>` | `PI_MODULATOR_SPEC` | *(none)* | Initial `spec.md` to parse and attach. |
| `--modulator-profile <id\|path\|url\|off>` | `PI_MODULATOR_PROFILE` | *(none)* | An ID, local path or HTTPS URL selects v1 by default. `off` disables modulation and leaves the default engine at v2 unless v1 is selected explicitly. |
| `--modulator-sha256 <hex>` | `PI_MODULATOR_SHA256` | *(none)* | Expected SHA-256 hex digest pin for archived v1 remote or file profiles. |
| *(env only)* | `PI_MODULATOR_OFF=1` | `0` | Disable extension hooks completely. |
| *(env only)* | `PI_MODULATOR_STATE_DIR` | *(platform state dir)* | Override out-of-repo directory for trust store and records. |
| *(env only)* | `PI_MODULATOR_TRUST_STORE` | `<stateDir>/trust-store.json` | Override trust store file path. |
| *(env only)* | `PI_MODULATOR_RECORDS_DIR` | `<stateDir>/records` | Override local intervention records directory (shared by extension and CLI). |
| *(env only)* | `PI_MODULATOR_CAPTURE_EVENTS=1` | `0` | Save [raw v2 replay logs](#local-storage-and-privacy) under `<stateDir>/events`. |
| *(env only)* | `PI_MODULATOR_EVENTS_DIR` | *(unset)* | Enable capture in a private directory outside the checkout. |
| *(env only)* | `MODULATOR_SHADOW=1` | `0` | Record proposed actions without injecting notes or blocking calls (`silent` in v2 / `shadow` in v1). |
| *(env only)* | `PI_OFFLINE=1` | `0` | Load archived v1 remote profiles only from the local cache. Any supplied digest must still match. |

## Bundled Skills (`spec`, `build`, `review`, `rule`)

Invoke the bundled skills explicitly (`disable-model-invocation: true`). In this example the build and review share the same spec.

```text
/skill:modulator-spec   "Add rate-limit headers to /api/search"
/skill:modulator-build  .modulator/specs/add-rate-limit-headers/spec.md
/skill:modulator-review .modulator/specs/add-rate-limit-headers/spec.md HEAD~1..HEAD
/skill:modulator-rule   "Remind us to check database migrations after edits"
```

- [`/skill:modulator-spec <goal> [--out path/to/spec.md]`](skills/modulator-spec/SKILL.md) inspects the repository in parallel batches and writes `spec.md` (default `.modulator/specs/<slug>/spec.md`) with the four sections parsed by `src/spec-parser.mjs`: `## Overview & Scope`, `## Shared Contracts`, `## Requirements`, and `## Acceptance & Verification`.
- [`/skill:modulator-build [path/to/spec.md]`](skills/modulator-build/SKILL.md) switches to the `build` role, attaches `spec.md`, and enables `modulator_artifact` and `modulator_complete_build`.
- [`/skill:modulator-review [path/to/spec.md] [git-range]`](skills/modulator-review/SKILL.md) switches to the `review` role, attaches `spec.md`, and enables `modulator_artifact` and `modulator_complete_review`.
- [`/skill:modulator-rule [goal or transcript]`](skills/modulator-rule/SKILL.md) guides drafting, validating, auditing silent trials, checkpoint screening, paired evaluation, and trust approval of private `.modulator/pack.json` rules without editing Pi Modulator source.

## Local Distillation, Measurement & Adapter Compatibility

### Draft a team rule locally

Use `/skill:modulator-rule` or the [`pi-modulator` authoring and distillation commands](#distill-and-evaluate-candidate-rules-locally) to mine recurring failures, draft a candidate rule and review dossier, run an audited silent trial, and compute a lifecycle decision. The same workflow is exposed programmatically in [`src/distill/index.mjs`](src/distill/index.mjs) (`mineTranscriptFiles`, `draftRule`, `lintRuleGeneralizability`, `buildReviewDossier`, `runSilentTrial`, `decideRuleLifecycle`).

### Screen a rule on one turn

`scripts/screen-checkpoints.mjs` compares one continuation turn with the rule enabled and disabled from the same pre-trigger prefix. A dry run validates saved checkpoints or paired `distill trial` exports without calling a provider.

```sh
node scripts/screen-checkpoints.mjs --checkpoints ./checkpoints.json --dry-run
```

Live runs accept built-in `--runner pi` or `--runner openai-compat`, or a custom `--runner-module` or `--runner-cmd`, and can incur model charges. `--max-spend-usd` reserves spend before dispatch; custom runners must enforce `input.maxSpendUsd` before spending and return `spend_usd`.

```sh
node scripts/screen-checkpoints.mjs \
  --rule-id ts-typecheck-before-finish \
  --events ./events.jsonl \
  --records ./records.jsonl \
  --runner-module ./my-runner.mjs \
  --concurrency 4 \
  --max-spend-usd 2.00
```

### Replay and evaluate

Replay the [PostgreSQL 17 previews](docs/pg17-sysver/index.html) offline with the universal pack. The [replay report](docs/replay/pg17-v2-replay.md) describes the full transcript option, repeated digest checks, truncated previews and missing observations. Replay can check rule matching and budgets. It cannot establish that guidance improved behavior.

```sh
node scripts/pg17-replay.mjs
```

The [evaluation protocol](docs/evaluation/README.md) separates two studies. One compares upfront guidance, triggered reminders and reminders at unrelated times. The other compares a stock affordable model, the default pack with and without automatic review, and a named frontier model. It calls for blind grading on held-out repositories, uncertainty estimates grouped by task, and cost per pass including failed attempts. A claim of frontier parity requires a completed study with enough runs.

### Adapter support

Pi Modulator ships three zero-dependency ESM v2 adapters in the flat root package (`src/adapters/pi/`, `src/adapters/dsh/`, and `src/adapters/opencode/`). Under Guarantee 2, if an enabled rule needs a capability an adapter lacks, activation fails closed rather than downgrading a refusal, transform, or review rule to advice. The [capability matrix](docs/adapters/README.md) tracks seven flags: `tell`, `change_input`, `change_output`, `refuse_call`, `refuse_finish`, `isolated_review`, and `cancel_observation`.

- **Pi:** Ships in [`extensions/modulator.ts`](extensions/modulator.ts) with the [Pi adapter](src/adapters/pi/index.mjs), targeting all 7/7 contract capabilities (`tell`, `change_input`, `change_output`, `refuse_call`, `refuse_finish`, `isolated_review`, and `cancel_observation`).
- **DeepSeek Harness (`dsh` 0.3.0-rc.4, headless):** Ships as a zero-dependency Cordis plugin in [`src/adapters/dsh/plugin.mjs`](src/adapters/dsh/plugin.mjs) — see the [`dsh` adapter guide](docs/adapters/dsh-adapter.md), [feasibility review](docs/adapters/dsh-spike.md), and [headless probe results](docs/adapters/dsh-probe-results.md). Headless tests verified `tell`, `change_output`, `refuse_call` (parent and `subagent` sessions), and `refuse_finish` with native headless tools. `change_input`, `isolated_review`, and standalone plugin `cancel_observation` (`SIGINT` and `SIGTERM` emit identical `aborted/disposed` events and `SIGTERM` exits `0`) remain `false`. Activation fails closed unless rules requiring them (such as `fresh-self-review`) are disabled. TUI, Web, SDK, and PTC modes remain unverified.
- **OpenCode 1.18.31 (headless):** Ships as a zero-dependency plugin in [`src/adapters/opencode/plugin.mjs`](src/adapters/opencode/plugin.mjs) — see the [OpenCode adapter guide](docs/adapters/opencode-adapter.md), [feasibility review](docs/adapters/opencode-spike.md), and [headless probe results](docs/adapters/opencode-probe-results.md). Headless tests verified `tell` (via experimental transform hooks) and `refuse_call` (parent and `task` sessions) in headless `opencode run`. `change_input`, `change_output`, `refuse_finish`, `isolated_review`, and standalone plugin `cancel_observation` remain `false`. Activation fails closed unless unsupported rules are explicitly disabled or replaced. The TUI remains unverified.

In local headless tests of both plugins, silent mode matched the unmodified host’s request methods, URLs and raw model request bodies after normalizing temporary directory paths.

## Archived v0.1 Profiles (Compatibility Mode)

Use `--modulator-profile <id|path|url>` or `--modulator-engine v1` at startup, or `/modulator load <id|path|url> [sha256]` inside Pi, to run the archived v0.1 profile engine (`src/engine.mjs`). Both archived profiles validate against `pathguided-modulator-profile/v1` and define 18 rules (11 build, 7 review) with no C- or PostgreSQL-specific rules.

| Profile ID | Target `provider/model` | Hosting / Data Policy | Notes | SHA-256 |
| --- | --- | --- | --- | --- |
| `deepseek-official-v2` *(v1 default)* | `deepseek/deepseek-flash` | DeepSeek Official API | Uses `native_tool_contract` (`apply_patch`) and `assistant_prefill` pathways alongside tool-result nudges and completion gates. | `e6cfa2b67b4c8e88ee6c5b8d37cdbc97e82631df2e3607909d3fa1fbfd109031` |
| `deepseek-isoquant-v2` | `isoquant/deepseek-v4.1-flash` | US-hosted Zero Data Retention (ZDR) | US inference via Isoquant. Uses tool-result nudges and completion gates while keeping the caller's thinking level. | `4e571cc7f94a982382435bff10a384b428eb13c2983fecda3504d25954125e12` |

> **Scope of v0.1 generic rules:** The archived v0.1 review prompts `audit_caller_and_producer_seams` and `verify_review_with_live_probe` include checklists developed from earlier tasks (covering issues such as stale overlay updates, symlink swaps, conflicting edits, crash consistency, and SQLite locking). That is distinct from naming PostgreSQL, and the [archived profiles](https://github.com/PathGuided/pi-modulator/tree/proof-pg17-sysver-v1/profiles) preserve the original wording for reproduction. Any tuning or prompt changes are disclosed before testing transfer on held-out tasks.

Choose a bundled profile at startup. Its rules run only when the active provider and model match the profile’s selector or aliases. Thinking-level suffixes are ignored.

```sh
pi --modulator-profile deepseek-official-v2
pi --modulator-profile deepseek-isoquant-v2
```

### Archived v1 profile safety model

The [profile schema](schema/profile.schema.json) permits only declarative JSON with known primitives and placeholders. Profiles are limited to 1 MiB. Remote URLs require HTTPS, with a local HTTP exception for `localhost` and `127.0.0.1` tests.

**Pin remote profiles to a SHA-256 digest from a trusted source.** The pin is optional. Without one, the loader validates the schema but accepts changed content. With a pin, the bytes must match before parsing or caching. Set `PROFILE_URL` and `PROFILE_SHA256` to the URL and expected 64-digit hexadecimal digest.

```sh
pi --modulator-profile "${PROFILE_URL:?Set the profile URL}" \
  --modulator-sha256 "${PROFILE_SHA256:?Set the trusted SHA-256 digest}"
```

`PI_OFFLINE=1` restricts remote profile loading to the cache under `<agentDir>/modulator-cache/`. The same validation and optional pin checks apply.

## PostgreSQL 17 Example: System-Versioned Temporal Tables

- Interactive report: [https://pathguided.github.io/pi-modulator/pg17-sysver/](https://pathguided.github.io/pi-modulator/pg17-sysver/)
- Write-up and artifacts: [`examples/pg17-sysver/README.md`](examples/pg17-sysver/README.md) · [`spec.md`](examples/pg17-sysver/spec.md) · [`grader/check.mjs`](examples/pg17-sysver/grader/check.mjs) · [`vanilla.patch`](examples/pg17-sysver/artifacts/vanilla.patch) · [`profiled.patch`](examples/pg17-sysver/artifacts/profiled.patch)
- Full JSONL transcripts: [GitHub Release `proof-pg17-sysver-v1`](https://github.com/PathGuided/pi-modulator/releases/tag/proof-pg17-sysver-v1)
- Offline v2 replay of these frozen runs: [`docs/replay/pg17-v2-replay.md`](docs/replay/pg17-v2-replay.md)

[`examples/pg17-sysver/`](examples/pg17-sysver/README.md) captures a single historical v0.1 A/B run (`n=1`, `deepseek/deepseek-flash`, `--thinking max`) implementing SQL:2011 system-versioned temporal tables in PostgreSQL 17.12 (`REL_17_STABLE`, commit `74523aec0df9fa0bbe53d421fa5d56ea7fda0cf7`, ~1.7M LOC C). Both arms started from the same 15 KB specification ([`spec.md`](examples/pg17-sysver/spec.md)) and were graded by an external 28-check `--enable-cassert` test suite covering two-session `EvalPlanQual` concurrency, TOAST, Row-Level Security, `CREATE VIEW` / `pg_get_viewdef()`, lockstep `ALTER TABLE ... TYPE USING`, `ecpg`, and `psql \d`.

> **The runs had different time budgets and stages.** Stock Pi stopped mid-command at **45.0 minutes** (`exit 143`, 26/28) on turn 368 while re-running its own `sysver` test suite after finishing C edits and 367 completed turns. The guided build alone took **49.5 minutes**. Build, Review, and Repair together took **78.6 minutes** (28/28). One attempt per condition with unequal time budgets and stages cannot isolate the effect of guidance. The [release bundle](https://github.com/PathGuided/pi-modulator/releases/tag/proof-pg17-sysver-v1) preserves the phase timings, transcripts, and original report for reproduction and free offline replay.

| Arm | 28-Check Grader | Wall Time | Verified Defects (Head-to-Head) | Patch Size | Single-Call / Completed Turns | Native File Edits | API Cost |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `vanilla` (stock Pi) | 26/28 (FAIL) | 45.0 min (`exit 143` cutoff) | 9 (2 grader failures + 7 found in review) | 31 files (`+3,240/-50`) | 265/367 (72%) | `0` edit, `0` write | $1.82 |
| `profiled` (`deepseek-official-v2`, Build -> Review -> Repair) | 28/28 (PASS) | 78.6 min (49.5 min build alone) | 0 where Vanilla passes | 35 files (`+4,356/-50`) | 185/527 (35%) | `95` edit, `3` write | $2.67 (`+$0.85`) |

The grader found two runtime errors in `vanilla.patch`: updating a row with a 16 KiB incompressible payload fails with `ERROR 54000: row is too big` because the companion history table has no TOAST table (`NewRelationCreateToastTable()`), and referencing an outer column in `LATERAL (... FOR SYSTEM_TIME AS OF o.ts)` hits internal planner error `XX000` instead of returning `42P10`. Running one fresh-context review pass ($0.41) against `vanilla.patch` found 7 more defects confirmed with `psql`, including an immutability bypass where an auto-updatable view over the history table lets callers insert, update, and delete archived rows.

The guided run recorded **34 actions**: **28 interventions** (grouped under 12 labels in the timeline) plus **6 `modulator_artifact` records** (`0` bytes). The timeline counts **21,109 injected bytes** from environment messages, nudges, a block, and completion refusals, excluding the Turn-0 system contract and skill or review prompts. The archived [summary](examples/pg17-sysver/artifacts/summary.json) reports `totalInjectedBytes: 0` because its writer skipped parsing the event log. See the [counting details](examples/pg17-sysver/README.md#how-the-report-counts-actions-and-bytes) for the full breakdown.

During the profiled run's own review pass, live `psql` probes caught 3 C bugs outside the 28-check grader (view deparsing after table/column renames in `ruleutils.c`, synthetic `SELECT *` breaking column-level `GRANT SELECT(col)` and unrelated `ALTER`/`DROP` in `parse_clause.c`, and nested `FROM ... TO` lexer state in `parser.c` and `ecpg`), which the repair pass fixed. You can apply and grade both patches locally in three commands using [`examples/pg17-sysver/README.md`](examples/pg17-sysver/README.md#reproduce-locally-in-3-commands). For multi-model results across 28 scenarios, see the [PathGuided Workhorses report](https://pathguided.com/reports/workhorses).

## Running Local A/B Comparisons

Point `npm run ab` at a local Git repository using a `tasks.json` manifest:

```sh
export DEEPSEEK_API_KEY=...
npm run ab -- run \
  --tasks ./tasks.json \
  --model deepseek/deepseek-flash \
  --profile deepseek-official-v2 \
  --arms vanilla,profiled \
  --review-repair \
  --repeats 1 \
  --thinking max \
  --timeout-min 30 \
  --interleave \
  --seed 42 \
  --out ./modulator-ab

# Print summary table, generate offline report.html, and package proof-bundle.zip
npm run ab -- summary ./modulator-ab
npm run ab -- visualize ./modulator-ab
npm run ab -- bundle ./modulator-ab --out ./modulator-ab/proof-bundle.zip
```

The harness enables `grep`, `find`, and `ls` across every arm by default (`--tools +grep,+find,+ls`; pass `--tools default` to keep each arm's defaults). With `--review-repair`, each build gets a fresh review and, when needed, a repair pass under one combined `--timeout-min` budget (`--review-repair-arms` limits extra stages to a subset for ablations). Use `--interleave` and `--seed` for counterbalanced, reproducible ordering.

A timeout or failed stage fails the run even when the checker passes (`graderPassed` preserves the checker result). Development summaries exclude infrastructure errors from pass rates while keeping all attempts in spend, token, and elapsed-time totals. For v2 comparisons, `scripts/ab.mjs` also supports product-vs-frontier (`p0-stock`..`p3-frontier`), guidance-timing (`t0-none`..`t4-yoked-reminder`), and single-rule (`rule-enabled`, `rule-disabled`, `rule-silent`) arms, plus `blind-export`, `blind-import`, and `analyze`. For private single-rule evaluations, pass `--candidate-pack <path>` (and pin the reviewed SHA-256 with `--candidate-digest <sha256>`) to stage the pack in each isolated task copy with run-local approval and verify candidate provenance before `analyze`. See [`docs/evaluation/README.md`](docs/evaluation/README.md) for study scoring, blinding, and isolation controls.

`visualize` renders a self-contained `report.html`. `bundle` packages the report, summary, results, check reports, logs, patches, and event streams (skipping working trees). **Review the ZIP before sharing it:** logs, prompts, and patches can contain private data and the A/B harness does no redaction. Run `node scripts/ab.mjs --help` for all options.

Keep grading scripts outside the target repository and reference them through `$AB_TASK_DIR`. The harness exports `git archive HEAD` to a temporary directory and strips `GH_TOKEN` and `GITHUB_TOKEN`, but the agent can still access files and credentials available to the host user. For untrusted or held-out tasks, isolate the agent from graders, credentials, sibling runs, and outbound network hosts other than the configured model API endpoint.

## Development

```sh
npm test      # Unit, contract, pack, adapter, replay, distillation, and e2e tests
npm run demo  # Zero-API-key v2 walkthrough (explain, active vs. silent build, scorecard)
npm run smoke # End-to-end Pi CLI install, extension/skills load, and CLI smoke test
```

## License

Pi Modulator and its bundled skills use [Apache-2.0](LICENSE). The PostgreSQL 17 source excerpts in the example patches and report retain the [PostgreSQL License](NOTICE).
