# @pathguided/pi-modulator

Model-specific runtime guards and spec, build, and review skills for [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) (v1.9+).

Pi Modulator starts in **v2 chat** with the [universal pack](packs/universal/pack.json). It can help recover from a failed edit or shorten a large tool result. Ordinary chat does not start a review. Use `/modulator explain` to see which rules apply to your model and repository.

**Build can incur additional model charges.** For eligible models, finishing a build can launch one extra review with the same model in an isolated copy of the working tree. The reviewer can inspect the diff and read files. The review brief and code it reads can reach your configured provider. Set `PI_MODULATOR_NO_REVIEW=1`, pass `--modulator-no-review`, or run `/modulator review-off` to skip these calls.

Use `/modulator silent` to record proposed interventions locally without applying them. Use `/modulator off` to disable modulation, or `/modulator active` to re-enable it.

## How It Works

Rules match events such as a failed tool call or an attempt to finish a build. For example, the universal `edit-mismatch` rule shows the current file excerpt when an edit misses its target. Stack packs add language-specific checks. Start Pi with `--modulator-stack typescript-node` or `--modulator-stack elixir` to add one.

A [team pack](packs/README.md) under `.modulator/` can override a rule by ID. Check `/modulator trust check` and inspect the pack before running `/modulator trust approve <pack-id>`. Approval is scoped to the repository and SHA-256 digest. Editing the pack requires fresh approval. Use `/modulator trust revoke <pack-id>` to withdraw it.

For quick questions or small scripts, these guards rarely fire. They matter most on multi-file changes in large existing codebases where single-pass edits tend to miss caller contracts, catalog invariants, or edge-case refusals. You can inspect a reproducible [PostgreSQL 17 temporal tables run](#postgresql-17-example-system-versioned-temporal-tables) in this repository, or read the 28-scenario multi-model evaluation in the [PathGuided Workhorses report](https://pathguided.com/reports/workhorses).

## Install

Requires Node.js `>= 22.19.0` and Pi `>= 1.9`.

The package is unavailable on the public npm registry. Choose **one** install method to load the extension and all three skills.

**From GitHub**

```sh
pi install git:github.com/PathGuided/pi-modulator
```

**From GitHub using an HTTPS URL**

```sh
pi install https://github.com/PathGuided/pi-modulator
```

**From a local checkout**

If you already have the repository, skip the clone. Pi loads files directly from the checkout, so keep it in place.

```sh
git clone https://github.com/PathGuided/pi-modulator
```

Run this from the parent directory of the checkout.

```sh
pi install ./pi-modulator
```

To try just the extension for one session, run the following from the repository root. This skips the bundled `/skill:modulator-*` skills and leaves your installed packages unchanged.

```sh
pi -e ./extensions/modulator.ts
```

## Local CLI

From a checkout, run `node src/cli/modulator.mjs --help`. If your package manager linked the executable, use `pi-modulator` in its place.

```sh
node src/cli/modulator.mjs explain --stack typescript-node
node src/cli/modulator.mjs replay docs/pg17-sysver/index.html --run vanilla-1 --verify-determinism
node src/cli/modulator.mjs scorecard
node src/cli/modulator.mjs records data-flow
```

The extension and CLI use the same local records directory. Set `PI_MODULATOR_RECORDS_DIR` to change it. Pruning and exporting cover **all sessions in that directory** across repositories. The `--repo` option checks that storage is outside the checkout. Use `--session <id>` to limit an export. Export requires `--opt-in` and redacts records by default.

## Archived v1 demo (no API key)

From the root of a [local checkout](#install), run the demo with Pi's scripted test provider. It makes no network calls, needs no API key, and leaves `~/.pi` untouched.

```sh
npm run demo
```

The script replays common failure modes (truncated writes, shell heredoc patching, missing paths, repeated edit mismatches, serial one-file reads, pre-edit test-matrix blocks, and review completion checks) under `deepseek-official-v2` and shadow mode (`MODULATOR_SHADOW=1`). It prints the note appended when each guard fires and confirms that silent turns inject zero bytes.

## Archived v1 profiles

Both archived v0.1 profiles validate against `pathguided-modulator-profile/v1` and define 18 rules (11 build, 7 review) with no C- or PostgreSQL-specific rules.

| Profile ID | Target `provider/model` | Hosting / Data Policy | Notes | SHA-256 |
| --- | --- | --- | --- | --- |
| `deepseek-official-v2` *(v1 default)* | `deepseek/deepseek-flash` | DeepSeek Official API | Uses `native_tool_contract` (`apply_patch`) and `assistant_prefill` pathways alongside tool-result nudges and completion gates. | `e6cfa2b67b4c8e88ee6c5b8d37cdbc97e82631df2e3607909d3fa1fbfd109031` |
| `deepseek-isoquant-v2` | `isoquant/deepseek-v4.1-flash` | US-hosted Zero Data Retention (ZDR) | US inference via Isoquant. Uses tool-result nudges and completion gates while keeping the caller's thinking level. | `4e571cc7f94a982382435bff10a384b428eb13c2983fecda3504d25954125e12` |

The review prompts `audit_caller_and_producer_seams` and `verify_review_with_live_probe` include checklists developed from earlier tasks. They cover issues such as stale overlay updates, symlink swaps, conflicting edits, crash consistency and SQLite locking. The [archived profiles](https://github.com/PathGuided/pi-modulator/tree/proof-pg17-sysver-v1/profiles) preserve that wording. We disclose changes to rules or prompts before testing on held-out tasks.

Select the Isoquant ZDR profile with `--modulator-profile deepseek-isoquant-v2` at startup or `/modulator load deepseek-isoquant-v2` inside Pi.

## Roles and skills

### Archived ambient mode

Use `--modulator-engine v1` or select a profile to run the archived engine. When the model matches, ambient mode provides the following behavior.

- Enables Pi's `grep`, `find`, and `ls` discovery tools.
- Caps the thinking level at the profile's ceiling (lowering if needed, never raising above your chosen setting).
- Adds a brief Turn-1 host, toolchain, and Git summary (`env_fact_sheet`).
- Watches tool calls and results for overlapping edits, repeated anchor mismatches, truncated file writes, missing paths, shell file-patching, serial single-file reads, pre-commit hygiene issues, and test regressions after a passing run.

### Spec, Build, and Review skills

For multi-file tasks or branch reviews, invoke the bundled skills explicitly (`disable-model-invocation: true`). They run in any Git repository without extra services:

```text
1. /skill:modulator-spec   "Add rate-limit headers to /api/search"
2. /skill:modulator-build  .modulator/specs/add-rate-limit-headers/spec.md
3. /skill:modulator-review .modulator/specs/add-rate-limit-headers/spec.md HEAD~1..HEAD
```

`/skill:modulator-spec <goal> [--out path/to/spec.md]` reads the repository in parallel batches and writes `spec.md` (default `.modulator/specs/<slug>/spec.md`) with the four sections parsed by `src/spec-parser.mjs`: `## Overview & Scope`, `## Shared Contracts`, `## Requirements` (`### REQ-1`, `### REQ-2`, ...), and `## Acceptance & Verification`. It settles routine design choices from existing repository conventions without touching application files.

`/skill:modulator-build [path/to/spec.md]` switches the extension to the `build` role, attaches `spec.md`, and enables `modulator_artifact` and `modulator_complete_build`. On medium and hard specs under `deepseek-official-v2`, it requires a Requirements-to-Test Matrix (`modulator_artifact` with `kind: "matrix"`) before editing production files, then verifies completion through `modulator_complete_build` (at most one refusal per run).

`/skill:modulator-review [path/to/spec.md] [git-range]` switches the extension to the `review` role, attaches `spec.md`, and enables `modulator_artifact` and `modulator_complete_review`. The reviewer reads each changed file in full, checks callers outside the diff, runs read-only verification commands or reproduction probes, and records findings and a `pass` or `needs-fix` verdict through `modulator_complete_review`.

## Commands, Flags, and Environment Variables

### In-session `/modulator` command

| Command | Effect |
| --- | --- |
| `/modulator` or `/modulator status` | Show the engine, mode, role, model and attached spec. In v2, also show packs and storage locations. |
| `/modulator explain` | Inspect the active, overridden, disabled and rejected rules. |
| `/modulator chat` | Return to the default v2 role. |
| `/modulator stack <names>` | Select additional comma-separated stack packs. |
| `/modulator review-off` or `review-on` | Disable or enable isolated review calls. |
| `/modulator silent` or `active` | Record proposed actions or apply them. |
| `/modulator load <id\|path\|url> [sha256]` | Load, verify, validate, and activate a profile without restarting Pi. |
| `/modulator spec <path>` | Parse and attach a `spec.md` file to the session (omit `<path>` to clear). |
| `/modulator build [specPath]` | Switch to `build` role, optionally attach `specPath`, and enable build completion tools. |
| `/modulator review [specPath]` | Switch to `review` role, optionally attach `specPath`, and enable review completion tools. |
| `/modulator ambient` | Switch to `ambient` role and disable task-contract tools. |
| `/modulator off` | Disable all modulation hooks and tools for the current session. |

### CLI flags and environment variables

| CLI flag | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `--modulator-engine <v2\|v1>` | `PI_MODULATOR_ENGINE` | `v2` | Select the engine. Explicit engine selection takes precedence over profile selection. |
| `--modulator-mode <active\|silent\|off>` | `PI_MODULATOR_MODE` | `active` | Apply rules, observe only, or disable modulation. |
| `--modulator-stack <names>` | `PI_MODULATOR_STACK` | *(none)* | Add stack packs to the repository settings. |
| `--modulator-no-review` | `PI_MODULATOR_NO_REVIEW=1` | `0` | Disable extra review calls. |
| `--modulator-profile <id\|path\|url\|off>` | `PI_MODULATOR_PROFILE` | *(none)* | Archived v1 profile ID, local JSON path, HTTPS URL, or `off`. |
| `--modulator-sha256 <hex>` | `PI_MODULATOR_SHA256` | *(none)* | Expected SHA-256 hex digest for remote or file profiles. |
| `--modulator-role <chat\|ambient\|build\|review\|off>` | `PI_MODULATOR_ROLE` | `chat` (v2), `ambient` (v1) | Initial modulation role. |
| `--modulator-spec <path>` | `PI_MODULATOR_SPEC` | *(none)* | Initial `spec.md` to parse and attach. |
| *(env only)* | `PI_MODULATOR_OFF=1` | `0` | Disable extension hooks completely. |
| *(env only)* | `MODULATOR_SHADOW=1` | `0` | Record proposed actions without injecting notes or blocking calls. |
| *(env only)* | `PI_OFFLINE=1` | `0` | Load remote profiles only from the local verified cache. |

## Loading External Profiles

Load a profile from a local path or HTTPS URL with SHA-256 pinning:

```sh
pi \
  --modulator-profile https://example.com/profiles/deepseek-official-v2.profile.json \
  --modulator-sha256 <64-hex-sha256>
```

Or inside a running Pi session:

```text
/modulator load https://example.com/profiles/my-model.profile.json <64-hex-sha256>
```

### Profile safety model

Profiles are plain JSON validated against [`schema/profile.schema.json`](schema/profile.schema.json) (`additionalProperties: false`). They cannot contain JavaScript, shell commands, imports, or user-supplied regular expressions. Every rule must name one of the built-in primitives in `src/engine.mjs`; unknown keys, primitives, or template placeholders fail validation before the profile loads.

Remote URLs must use `https://` (plain `http://` is allowed only for `localhost`/`127.0.0.1` tests), stay under 1 MiB, and match `--modulator-sha256` before parsing or caching under `<agentDir>/modulator-cache/` (`PI_OFFLINE=1`). At runtime, a profile activates only when Pi's active `provider/model` matches `match.selector` or `match.aliases` (ignoring `:thinking` suffixes), and system prompt rules are inserted via Pi's `systemPromptOptions.sections` so provider KV caches remain valid.

## PostgreSQL 17 Example: System-Versioned Temporal Tables

- Interactive report: [https://pathguided.github.io/pi-modulator/pg17-sysver/](https://pathguided.github.io/pi-modulator/pg17-sysver/)
- Write-up and artifacts: [`examples/pg17-sysver/README.md`](examples/pg17-sysver/README.md) · [`spec.md`](examples/pg17-sysver/spec.md) · [`grader/check.mjs`](examples/pg17-sysver/grader/check.mjs) · [`vanilla.patch`](examples/pg17-sysver/artifacts/vanilla.patch) · [`profiled.patch`](examples/pg17-sysver/artifacts/profiled.patch)
- Full JSONL transcripts: [GitHub Release `proof-pg17-sysver-v1`](https://github.com/PathGuided/pi-modulator/releases/tag/proof-pg17-sysver-v1)

[`examples/pg17-sysver/`](examples/pg17-sysver/README.md) captures a single historical A/B run (`n=1`, `deepseek/deepseek-flash`, `--thinking max`) implementing SQL:2011 system-versioned temporal tables in PostgreSQL 17.12 (`REL_17_STABLE`, commit `74523aec0df9fa0bbe53d421fa5d56ea7fda0cf7`, ~1.7M LOC C). Both arms started from the same 15 KB specification ([`spec.md`](examples/pg17-sysver/spec.md)) and were graded by an external 28-check `--enable-cassert` test suite covering two-session `EvalPlanQual` concurrency, TOAST, Row-Level Security, `CREATE VIEW` / `pg_get_viewdef()`, lockstep `ALTER TABLE ... TYPE USING`, `ecpg`, and `psql \d`.

> **The runs had different time budgets and stages.** Stock Pi stopped at **45.0 minutes** (exit 143) during a `sysver` rerun on turn 368, after the C edits and 367 completed turns. The guided build alone took **49.5 minutes**. Build, Review and Repair together took **78.6 minutes**. With one attempt per condition, these results cannot isolate the effect of guidance. The [release bundle](https://github.com/PathGuided/pi-modulator/releases/tag/proof-pg17-sysver-v1) preserves the phase timings, transcripts and original report for offline replay.

| Arm | 28-Check Grader | Wall Time | Verified Defects (Head-to-Head) | Patch Size | Single-Call / Completed Turns | Native File Edits | API Cost |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `vanilla` (stock Pi) | 26/28 (FAIL) | 45.0 min (`exit 143` cutoff) | 9 (2 grader failures + 7 found in review) | 31 files (`+3,240/-50`) | 265/367 (72%) | `0` edit, `0` write | $1.82 |
| `profiled` (`deepseek-official-v2`, Build -> Review -> Repair) | 28/28 (PASS) | 78.6 min (49.5 min build alone) | 0 where Vanilla passes | 35 files (`+4,356/-50`) | 185/527 (35%) | `95` edit, `3` write | $2.67 (`+$0.85`) |

The grader found two runtime errors in `vanilla.patch`. Updating a row with a 16 KiB incompressible payload fails with `ERROR 54000: row is too big` because the companion history table has no TOAST table (`NewRelationCreateToastTable()`). Referencing an outer column in `LATERAL (... FOR SYSTEM_TIME AS OF o.ts)` hits internal planner error `XX000` instead of returning `42P10`. Running one fresh-context review pass ($0.41) against `vanilla.patch` found 7 more defects confirmed with `psql`, including an immutability bypass where an auto-updatable view over the history table lets callers insert, update, and delete archived rows.

The guided run recorded **34 actions**. The timeline groups **28 interventions** under 12 labels and counts **21,109 injected bytes** from environment messages, nudges, a block and completion refusals. The six `modulator_artifact` records add zero bytes. The total excludes the initial system contract and skill or review prompts. The archived [summary](examples/pg17-sysver/artifacts/summary.json) reports `totalInjectedBytes: 0` because its writer skipped the event log. See the [counting details](examples/pg17-sysver/README.md#how-the-report-counts-actions-and-bytes) for the breakdown.

During the profiled run's own review pass, live `psql` probes caught 3 C bugs outside the 28-check grader (view deparsing after table/column renames in `ruleutils.c`, synthetic `SELECT *` breaking column-level `GRANT SELECT(col)` and unrelated `ALTER`/`DROP` in `parse_clause.c`, and nested `FROM ... TO` lexer state in `parser.c` and `ecpg`), which the repair pass fixed. Anyone can apply and grade both patches locally in three commands using [`examples/pg17-sysver/README.md`](examples/pg17-sysver/README.md#reproduce-locally-in-3-commands). For multi-model results across 28 production scenarios, see the [PathGuided Workhorses report](https://pathguided.com/reports/workhorses).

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
  --timeout-min 0 \
  --out ./modulator-ab

# Print summary table, generate offline report.html, and package proof-bundle.zip
npm run ab -- summary ./modulator-ab
npm run ab -- visualize ./modulator-ab
npm run ab -- bundle ./modulator-ab --out ./modulator-ab/proof-bundle.zip
```

The harness adds `grep`, `find` and `ls` to every arm by default. Use `--tools` to specify another tool set or `--tools default` to leave each arm's defaults in place. With `--review-repair`, each build gets a fresh review and, when needed, a repair pass. Use `--review-repair-arms profiled` to limit these extra stages to the profiled arm. A single `--timeout-min` budget covers the stages of each run. Use `--interleave` to rotate task and arm order across repeats, or add `--seed` for a reproducible shuffle.

A timeout or failed stage fails the run even when the checker passes. `graderPassed` preserves the checker result. Development summaries exclude infrastructure errors from pass rates and keep all attempts in the spend, token and elapsed-time totals. See the [evaluation protocol](docs/evaluation/) for official scoring and isolation requirements.

`visualize` renders a self-contained `report.html` with an arm comparison table, per-requirement checks, a turn timeline, logs and diffs. `bundle` packages the report, summary, results, check reports, logs, patches and event streams, including review and repair. It skips working trees. **Review the ZIP before sharing it.** Logs, prompts and patches can contain private data and the harness does no redaction. Run `node scripts/ab.mjs --help` for all CLI options.

Keep grading scripts outside the target repository and reference them through `$AB_TASK_DIR`. The harness normally exports `git archive HEAD` to a temporary directory and removes `GH_TOKEN` and `GITHUB_TOKEN` from Pi's environment. The agent can still access files and credentials available to the host user. For untrusted tasks, isolate the agent from graders, credentials and sibling runs, and restrict outbound access to the model API endpoint.

## Development

```sh
npm test      # Unit tests for profile loader, schema validator, spec parser, and engine
npm run demo  # In-process Pi session demo (no API key)
npm run smoke # End-to-end Pi CLI install and extension smoke test in an isolated agent dir
```

## License

Pi Modulator and its bundled skills use [Apache-2.0](LICENSE). The PostgreSQL source excerpts in the example patches and report retain the [PostgreSQL License](NOTICE).
