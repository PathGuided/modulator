# @pathguided/pi-modulator

Declarative runtime rules, measurement, and spec/build/review skills for [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) (v1.9+).

Teams put coding standards in `AGENTS.md`, where agents can follow them at first and drift on long tasks. Pi Modulator watches session events, applies layered rules deterministically, and records when each rule applied, what reached the model, whether the expected behavior followed, and what it cost.

Out of the box, Pi Modulator starts in **v2 `chat`** using the hint-free [universal pack](packs/universal/pack.json). You do not need to write a rule, choose a model profile, or pay for a second model. Ordinary `chat` turns only run low-cost recovery and output-hygiene rules—never finish gates or extra review calls. Run `/modulator explain` to inspect which rules apply to your model and repository.

> **Build can incur additional model charges.** In `build` mode on eligible affordable models, finishing a build can launch one extra isolated `Review` call with the same model against a frozen snapshot or worktree copy of the working tree. The review brief and files it reads can reach your configured model provider. Pass `--modulator-no-review`, set `PI_MODULATOR_NO_REVIEW=1`, or run `/modulator review-off` to disable extra review calls.

Use `/modulator silent` to record proposed interventions locally without changing prompts, tools, or completion (`0` injected bytes). Use `/modulator off` (or `PI_MODULATOR_OFF=1`) to turn modulation off completely, and `/modulator active` to re-enable it.

## Install

Requires Node.js `>= 22.19.0` and Pi `>= 1.9`.

The package is not published on the public npm registry. Choose **one** install method to load the extension and all three bundled skills.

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

Run this from the parent directory of the checkout:

```sh
pi install ./pi-modulator
```

To try only the extension for one session (skipping bundled `/skill:modulator-*` skills and leaving installed packages unchanged), run from the repository root:

```sh
pi -e ./extensions/modulator.ts
```

## How v2 Works

The adapter observes session events (`start`, `tool_call`, `tool_result`, `finish`), captures workspace facts (file excerpts, directory listings, Git state, test runs, elapsed time), and hands immutable events to the pure decision engine (`src/core/`). Rules trigger trusted, built-in detectors and transformations (`src/detectors/`, `src/transforms/`) and emit one of four actions:

- **`Tell`** — add a rule message to the static start prefix (Turn 0, separate budget) or at the current turn tail so provider prompt caches stay valid.
- **`Change`** — apply a built-in transformation to tool input (re-running adapter safety checks before execution) or tool output (preserving `isError` and storing offloaded logs outside the repository checkout).
- **`Refuse`** — block a tool call before execution or refuse a finish attempt with a combined list of unresolved obligations.
- **`Review`** — on `build` finish, run one bounded same-model review in an isolated worktree or snapshot so review probes cannot mutate the builder's checkout.

### Layered Rule Packs (`team > stack > universal`)

Packs are plain JSON validated fail-closed against [`schema/rule-pack.schema.json`](schema/rule-pack.schema.json) before activation. They contain no JavaScript, shell commands, or custom regular expressions. See [`packs/README.md`](packs/README.md) for pack structure and precedence details.

1. **Universal defaults ([`packs/universal/pack.json`](packs/universal/pack.json), `pathguided-universal@2.0.0`, 19 hint-free rules):**
   - **`chat` (default):** low-cost recovery and context hygiene only (`edit-mismatch`, `missing-path`, `recover-truncated-write`, `offload-large-output`, `shell-output-compact`, `block-root-traversal`). No start prompt bloat, no finish gates, and no `Review` sessions.
   - **`build` and `review`:** adds workspace start facts (`environment-facts`, `review-brief`), regression and diff-hygiene obligations (`green-checkpoint`, `diff-hygiene`), workhorse habit reminders (`use-edit-tools`, `batch-calls`, `inspect-diff`, `trace-callers`, `review-live-probe`, `triage-findings`, `trace-test-flaw`), verdict truthfulness checks (`escalate-advisory`), and gated isolated `Review` (`fresh-self-review`).
   - **Model exclusions:** workhorse habit rules and default `fresh-self-review` exclude frontier model families via `when.model.exclude` after normalizing router/provider prefixes (such as `openrouter/`). Ergonomics, safety, regression, and typecheck rules apply to all models.
2. **Optional stack packs (`--modulator-stack typescript-node,elixir` or `/modulator stack <names>`):**
   - [`packs/stack/typescript-node/pack.json`](packs/stack/typescript-node/pack.json) — head-verified typechecking before build finish (`ts-typecheck-before-finish`) and Node ESM relative import extension recovery (`ts-node-esm-import-extension`).
   - [`packs/stack/elixir/pack.json`](packs/stack/elixir/pack.json) — Mix/ExUnit workflow guidance and compile/test verification before build finish (`elixir-mix-exunit-guidance`, `elixir-compile-and-test-before-finish`).
3. **Private repository team packs (`.modulator/`):**
   - Add private rules in `.modulator/pack.json` (or shorthand `.modulator/rules.json`) and configure stacks, disabled rules, mode, or stricter budgets in `.modulator/config.json`.
   - Matching rule IDs replace the whole lower-layer rule (`team` over `stack` over `universal`). Same-layer collisions are rejected even when masked by a higher layer. Adapter safety checks and user spend/retry ceilings live outside overridable pack IDs.
   - **SHA-256 trust approval (fail-closed):** repository packs do not activate until approved for that exact repository path and pack SHA-256 digest (`pi-modulator trust approve` or `/modulator trust approve`). In non-interactive runs—or after any unapproved edit—Pi Modulator fails closed, skips the repository pack, and records a warning. A pack can never expand tool permissions or authorize spending.

## Zero-API-Key v2 Demo

Run the offline walkthrough from the root of a [local checkout](#install). It exercises the real v2 engine, trusted registry, Pi adapter, layered packs, trust store, and scorecard at `$0` with zero network calls and leaves `~/.pi` untouched:

```sh
npm run demo
```

The demo builds a temporary TypeScript repository with `.modulator/config.json` and `.modulator/pack.json`, then:

1. Demonstrates fail-closed trust rejection before approval, approves the team pack by SHA-256 digest, and prints `explain` output combining `packs/universal/pack.json`, `packs/stack/typescript-node/pack.json`, a team override of `use-edit-tools`, a private `migration-needs-rollback` rule, and disabled `batch-calls` / `fresh-self-review`.
2. Runs an identical simulated build session in **active** vs. **silent** mode covering `edit-mismatch` recovery (`within_window`), `offload-large-output` (external scratch offload + deterministic suppression of `shell-output-compact`), and `ts-typecheck-before-finish` (obligation armed -> Turn 13 finish refused -> `npx tsc --noEmit` recovery recorded as `late_pass` -> clean finish).
3. Prints real `computeScorecard` tables for both modes and asserts that silent mode injects `0` bytes and never blocks completion.

## Local CLI (`pi-modulator`)

From a local checkout, run `node src/cli/modulator.mjs --help` (or `pi-modulator` when linked by your package manager):

```sh
# Show active, overridden, disabled, and rejected rules with pack origins and digests
node src/cli/modulator.mjs explain --stack typescript-node --model openrouter/deepseek/deepseek-v3.2

# Manage .modulator/ repository pack SHA-256 approvals
node src/cli/modulator.mjs trust check --repo .
node src/cli/modulator.mjs trust approve --repo .
node src/cli/modulator.mjs trust list
node src/cli/modulator.mjs trust revoke <pack-id> --repo .

# Deterministically replay a v2 trace, Pi JSONL transcript, or PG17 report
node src/cli/modulator.mjs replay docs/pg17-sysver/index.html --run vanilla-1 --verify-determinism --scorecard

# Compute per-rule funnel, response window, byte, and cost tables from local records
node src/cli/modulator.mjs scorecard --markdown

# Inspect local storage vs. provider inference data flow, prune records, or opt-in export
node src/cli/modulator.mjs records data-flow --repo .
node src/cli/modulator.mjs records prune --max-age-days 30 --max-records 5000
node src/cli/modulator.mjs records export --opt-in --session <id> --out ./exported-records.jsonl
```

### Local Storage and Privacy Boundaries

- Intervention records stay local by default in an out-of-repo state directory (`PI_MODULATOR_RECORDS_DIR` or `PI_MODULATOR_STATE_DIR`). Run `records data-flow` to inspect exact storage paths and what reaches your configured model provider during inference (rule messages, file excerpts, and isolated review inputs).
- `records prune` and `records export` operate across **all sessions in the configured records directory** across repositories. `--repo` only verifies that storage is outside the repository checkout. Pass `--session <id>` to narrow an export.
- `records export` requires explicit `--opt-in` and redacts secrets by default. Redacted exports are marked `redacted: true` and `replayable: false` because redaction prevents exact input replay.

## Commands, Flags, and Environment Variables

### In-session `/modulator` commands

| Command | Effect |
| --- | --- |
| `/modulator` or `/modulator status` | Show the active engine (`v2` or `v1`), mode, role, model, packs, storage paths, and attached spec. |
| `/modulator explain` | Show active, overridden, disabled, and rejected v2 rules with pack origins and digests. |
| `/modulator trust [check\|list\|approve [pack-id]\|revoke <pack-id>]` | Inspect, approve, list, or revoke repository `.modulator/` pack SHA-256 approvals. |
| `/modulator chat` | Switch to the default low-cost v2 `chat` role. |
| `/modulator build [specPath]` | Switch to `build` role, optionally attach `specPath`, and enable build completion tools. |
| `/modulator review [specPath]` | Switch to `review` role, optionally attach `specPath`, and enable review completion tools. |
| `/modulator stack <names\|none>` | Select comma-separated stack packs (e.g. `typescript-node,elixir`) or clear with `none`. |
| `/modulator review-off` or `review-on` | Disable or enable isolated same-model `Review` calls on build finish. |
| `/modulator silent` or `active` | Observe proposed actions locally (`0` injected bytes) or apply them. |
| `/modulator off` | Disable all modulation hooks and tools for the current session. |
| `/modulator spec [path]` | Parse and attach a `spec.md` file to the session (omit `path` to clear). |
| `/modulator load <id\|path\|url> [sha256]` | Switch to archived v1 mode and load, verify, and activate a v1 JSON profile without restarting Pi. |
| `/modulator ambient` | Switch to `ambient` role in archived v1 mode (maps to `chat` in v2). |

### CLI flags and environment variables

| CLI flag | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `--modulator-engine <v2\|v1>` | `PI_MODULATOR_ENGINE` | `v2` | Select the engine. Explicit engine selection takes precedence over profile selection. |
| `--modulator-mode <active\|silent\|off>` | `PI_MODULATOR_MODE` | `active` | Apply rules, record silently (`0` injected bytes), or disable modulation. |
| `--modulator-stack <names>` | `PI_MODULATOR_STACK` | *(none)* | Add comma-separated stack packs (e.g. `typescript-node,elixir`). |
| `--modulator-no-review` | `PI_MODULATOR_NO_REVIEW=1` | `0` | Disable isolated same-model `Review` calls on build finish. |
| `--modulator-role <chat\|build\|review\|ambient\|off>` | `PI_MODULATOR_ROLE` | `chat` (v2), `ambient` (v1) | Initial modulation role. |
| `--modulator-spec <path>` | `PI_MODULATOR_SPEC` | *(none)* | Initial `spec.md` to parse and attach. |
| `--modulator-profile <id\|path\|url\|off>` | `PI_MODULATOR_PROFILE` | *(none)* | Archived v1 profile ID, local JSON path, HTTPS URL, or `off` (activates v1 compatibility mode). |
| `--modulator-sha256 <hex>` | `PI_MODULATOR_SHA256` | *(none)* | Expected SHA-256 hex digest pin for archived v1 remote or file profiles. |
| *(env only)* | `PI_MODULATOR_OFF=1` | `0` | Disable extension hooks completely. |
| *(env only)* | `PI_MODULATOR_STATE_DIR` | *(platform state dir)* | Override out-of-repo directory for trust store and records. |
| *(env only)* | `PI_MODULATOR_TRUST_STORE` | `<stateDir>/trust-store.json` | Override trust store file path. |
| *(env only)* | `PI_MODULATOR_RECORDS_DIR` | `<stateDir>/records` | Override local intervention records directory (shared by extension and CLI). |
| *(env only)* | `MODULATOR_SHADOW=1` | `0` | Record proposed actions without injecting notes or blocking calls (`silent` in v2 / `shadow` in v1). |
| *(env only)* | `PI_OFFLINE=1` | `0` | Load archived v1 remote profiles only from the local verified cache. |

## Bundled Skills (`spec`, `build`, `review`)

Invoke the bundled skills explicitly (`disable-model-invocation: true`) for multi-file tasks or branch reviews in any Git repository:

```text
1. /skill:modulator-spec   "Add rate-limit headers to /api/search"
2. /skill:modulator-build  .modulator/specs/add-rate-limit-headers/spec.md
3. /skill:modulator-review .modulator/specs/add-rate-limit-headers/spec.md HEAD~1..HEAD
```

- `/skill:modulator-spec <goal> [--out path/to/spec.md]` inspects the repository in parallel batches and writes `spec.md` (default `.modulator/specs/<slug>/spec.md`) with the four sections parsed by `src/spec-parser.mjs`: `## Overview & Scope`, `## Shared Contracts`, `## Requirements`, and `## Acceptance & Verification`.
- `/skill:modulator-build [path/to/spec.md]` switches to the `build` role, attaches `spec.md`, and enables `modulator_artifact` and `modulator_complete_build`.
- `/skill:modulator-review [path/to/spec.md] [git-range]` switches to the `review` role, attaches `spec.md`, and enables `modulator_artifact` and `modulator_complete_review`.

## Local Distillation, Measurement & Adapter Compatibility

Pi Modulator ships the same open-source measurement and distillation tools used to test bundled rules. Teams keep their own rules and transcripts locally; no publication is required.

- **Local rule distillation ([`src/distill/`](src/distill/index.mjs)):** Mine recurring failure clusters from local v2 records or Pi transcripts (`mineTranscriptFiles`), draft a candidate `.modulator/` rule deterministically or with your own model (`draftRule`) with automated generalizability linting (`lintRuleGeneralizability` rejects task/benchmark leaks), generate a review dossier (`buildReviewDossier`), run a silent trial (`runSilentTrial`), and produce a keep/revise/retire recommendation (`decideRuleLifecycle`).
- **Pre-trigger 1-turn checkpoint screening (`scripts/screen-checkpoints.mjs`):** Extract saved pre-trigger checkpoints from recorded runs and fork one continuation turn with a candidate rule enabled vs. disabled before paying for full paired runs:

```sh
node scripts/screen-checkpoints.mjs --checkpoints ./checkpoints.json --dry-run
node scripts/screen-checkpoints.mjs \
  --rule-id ts-typecheck-before-finish \
  --events ./events.jsonl \
  --records ./records.jsonl \
  --runner-module ./my-runner.mjs \
  --concurrency 4 \
  --max-spend-usd 2.00
```

- **Offline PG17 v2 replay (`scripts/pg17-replay.mjs` and [`docs/replay/pg17-v2-replay.md`](docs/replay/pg17-v2-replay.md)):** Replay the frozen PostgreSQL 17 HTML previews (`docs/pg17-sysver/index.html`) or the full release transcripts through `createEngine` (`pathguided-universal@2.0.0`) at `$0`, verifying byte-for-byte SHA-256 determinism across repeated passes and explicitly flagging truncated previews and missing adapter observations (`unknown`, `replayable: false`). Offline replay checks rule matching and budgets; it cannot establish behavioral improvement or frontier parity.

```sh
node scripts/pg17-replay.mjs
```

- **Evaluation protocol & blinding standards ([`docs/evaluation/README.md`](docs/evaluation/README.md)):** Defines the evidence hierarchy and separates the two product claims into independent pre-registered Step 5 studies:
  1. **Timing hypothesis:** upfront fixed-text guidance vs. triggered reminders vs. yoked non-trigger reminders under fixed budgets and tools.
  2. **Product vs. frontier value:** stock affordable model vs. default pack (plus an in-session rules vs. `Review` ablation) vs. a named frontier reference on held-out repositories, graded blind with task-clustered uncertainty, cost per passing task including failed attempts, and explicit `"not enough runs"` verdicts. Do not claim frontier parity without a completed Step 5 study.
- **Adapter capability matrix ([`docs/adapters/README.md`](docs/adapters/README.md)):** v2 adapters declare seven explicit capability flags (`tell`, `change_input`, `change_output`, `refuse_call`, `refuse_finish`, `isolated_review`, `cancel_observation`). Under Guarantee 2, activation **fails closed** if any enabled rule requires an unsupported flag—a refusal never silently becomes advice. Pi is the only shipping adapter today; headless `opencode run` probes ([spike](docs/adapters/opencode-spike.md), [probe results](docs/adapters/opencode-probe-results.md)) passed only `tell` (via experimental hooks) and `refuse_call` (parent and `task` sessions), while `change_input`, `change_output`, `refuse_finish`, `isolated_review`, and standalone-plugin `cancel_observation` remain `false`, the TUI is unverified, and an OpenCode adapter remains deferred.

## Archived v0.1 Profiles (Compatibility Mode)

Use `--modulator-profile <id|path|url>` (or `--modulator-engine v1`, or `/modulator load <id|path|url> [sha256]` inside Pi) to run the archived v0.1 profile engine (`src/engine.mjs`). Both archived profiles validate against `pathguided-modulator-profile/v1` and define 18 rules (11 build, 7 review) with no C- or PostgreSQL-specific rules.

| Profile ID | Target `provider/model` | Hosting / Data Policy | Notes | SHA-256 |
| --- | --- | --- | --- | --- |
| `deepseek-official-v2` *(v1 default)* | `deepseek/deepseek-flash` | DeepSeek Official API | Uses `native_tool_contract` (`apply_patch`) and `assistant_prefill` pathways alongside tool-result nudges and completion gates. | `e6cfa2b67b4c8e88ee6c5b8d37cdbc97e82631df2e3607909d3fa1fbfd109031` |
| `deepseek-isoquant-v2` | `isoquant/deepseek-v4.1-flash` | US-hosted Zero Data Retention (ZDR) | US inference via Isoquant. Uses tool-result nudges and completion gates while keeping the caller's thinking level. | `4e571cc7f94a982382435bff10a384b428eb13c2983fecda3504d25954125e12` |

> **Scope of v0.1 generic rules:** The archived v0.1 review prompts `audit_caller_and_producer_seams` and `verify_review_with_live_probe` include checklists developed from earlier tasks (covering issues such as stale overlay updates, symlink swaps, conflicting edits, crash consistency, and SQLite locking). That is distinct from naming PostgreSQL, and the [archived profiles](https://github.com/PathGuided/pi-modulator/tree/proof-pg17-sysver-v1/profiles) preserve the original wording for reproduction. Any tuning or prompt changes are disclosed before testing transfer on held-out tasks.

Load a v1 profile at startup or inside Pi:

```sh
pi --modulator-profile deepseek-official-v2
pi --modulator-profile deepseek-isoquant-v2
pi \
  --modulator-profile https://example.com/profiles/deepseek-official-v2.profile.json \
  --modulator-sha256 <64-hex-sha256>
```

### Archived v1 profile safety model

Archived v1 profiles are plain JSON validated against [`schema/profile.schema.json`](schema/profile.schema.json) (`additionalProperties: false`). They cannot contain JavaScript, shell commands, imports, or user-supplied regular expressions; unknown keys, primitives, or template placeholders fail validation before load. Remote URLs require `https://` (plain `http://` is allowed only for `localhost`/`127.0.0.1` tests), stay under 1 MiB, and must match `--modulator-sha256` before parsing or caching under `<agentDir>/modulator-cache/` (`PI_OFFLINE=1`).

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

A timeout or failed stage fails the run even when the checker passes (`graderPassed` preserves the checker result). Development summaries exclude infrastructure errors from pass rates while keeping all attempts in spend, token, and elapsed-time totals. See [`docs/evaluation/README.md`](docs/evaluation/README.md) for official Step 5 scoring, blinding, and isolation controls.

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
