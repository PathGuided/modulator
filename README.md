# @pathguided/pi-modulator

Model-specific runtime guards and spec, build, and review skills for [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) (v1.9+).

`@pathguided/pi-modulator` loads a JSON rule profile matched to Pi's active `provider/model`. During normal chat (`ambient` mode), its guards stay out of the prompt unless a tool call hits a known failure pattern such as patching files through `bash`, truncating a write, or missing an edit anchor. For structured feature and audit work, three bundled skills (`/skill:modulator-spec`, `/skill:modulator-build`, `/skill:modulator-review`) add specification writing, pre-edit test planning, and read-only code review.

This repository includes the runtime, the profile JSON schema (`pathguided-modulator-profile/v1`), the three skills, a local A/B runner and offline HTML report generator, and two profiles for DeepSeek V4.1 Flash:

- `deepseek-official-v2` (`deepseek/deepseek-flash`, default) for the official DeepSeek API.
- `deepseek-isoquant-v2` (`isoquant/deepseek-v4.1-flash`) for US-hosted Zero Data Retention (ZDR) inference through Isoquant.

## How It Works

Coding models fail in different ways. Claude Opus usually writes boundary tests and recovers from failed edits on its own. DeepSeek V4.1 Flash can write the code for the same task, yet often patches files through shell scripts, reads one file per turn, or stops before testing error paths. Applying one shared prompt to every model wastes tokens and can interfere with models that do not share those habits.

Instead of prompt prose or custom plugin code per model, each profile is a JSON list of rules bound to built-in engine primitives. Here is one rule from [`profiles/deepseek-official-v2.profile.json`](profiles/deepseek-official-v2.profile.json):

```json
{
  "id": "fix_edit_anchor",
  "primitive": "edit_ergonomics",
  "role": "build",
  "mode": "ambient",
  "priority": 65,
  "when": { "difficulties": ["easy", "medium", "hard"] },
  "pathway": "tool_result_nudge",
  "fallback_pathway": null,
  "max_doses": 3,
  "cooldown_turns": 0,
  "params": {
    "context_lines": 12,
    "normalize_overlapping_edits": true,
    "excerpt_after_consecutive_errors": 2,
    "excerpt_radius_lines": 20
  },
  "templates": {
    "nudge": "[edit anchor] Exact text mismatch in {{path}}. Current region:\n{{excerpt}}"
  }
}
```

When `edit` cannot match the text to replace, `fix_edit_anchor` can send a short reminder to check the exact text. After two consecutive edit failures on the same file, it can include a numbered excerpt from the file. Keeping rules in SHA-256-pinned JSON also lets teams adjust or swap profiles when model weights change without editing the extension.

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

## Quick Demo (No API Key)

From the root of a [local checkout](#install), run the demo with Pi's scripted test provider. It makes no network calls, needs no API key, and leaves `~/.pi` untouched.

```sh
npm run demo
```

The script replays common failure modes (truncated writes, shell heredoc patching, missing paths, repeated edit mismatches, serial one-file reads, pre-edit test-matrix blocks, and review completion checks) under `deepseek-official-v2` and shadow mode (`MODULATOR_SHADOW=1`). It prints the note appended when each guard fires and confirms that silent turns inject zero bytes.

## Bundled Profiles

Both archived v0.1 profiles validate against `pathguided-modulator-profile/v1` and define 18 rules (11 build, 7 review) with no C- or PostgreSQL-specific rules.

| Profile ID | Target `provider/model` | Hosting / Data Policy | Notes | SHA-256 |
| --- | --- | --- | --- | --- |
| `deepseek-official-v2` *(default)* | `deepseek/deepseek-flash` | DeepSeek Official API | Uses `native_tool_contract` (`apply_patch`) and `assistant_prefill` pathways alongside tool-result nudges and completion gates. | `e6cfa2b67b4c8e88ee6c5b8d37cdbc97e82631df2e3607909d3fa1fbfd109031` |
| `deepseek-isoquant-v2` | `isoquant/deepseek-v4.1-flash` | US-hosted Zero Data Retention (ZDR) | US inference via Isoquant. Uses tool-result nudges and completion gates while keeping the caller's thinking level. | `4e571cc7f94a982382435bff10a384b428eb13c2983fecda3504d25954125e12` |

The review prompts `audit_caller_and_producer_seams` and `verify_review_with_live_probe` include checklists developed from earlier tasks. They cover issues such as stale overlay updates, symlink swaps, conflicting edits, crash consistency and SQLite locking. The [archived profiles](https://github.com/PathGuided/pi-modulator/tree/proof-pg17-sysver-v1/profiles) preserve that wording. We disclose changes to rules or prompts before testing on held-out tasks.

Select the Isoquant ZDR profile with `--modulator-profile deepseek-isoquant-v2` at startup or `/modulator load deepseek-isoquant-v2` inside Pi.

## Modes: Ambient Chat and the Skill Loop

### 1. Ambient mode (default)

In a normal Pi session (`--modulator-role ambient`), the extension activates whenever the active `provider/model` matches the loaded profile:

- Enables Pi's `grep`, `find`, and `ls` discovery tools.
- Caps the thinking level at the profile's ceiling (lowering if needed, never raising above your chosen setting).
- Adds a brief Turn-1 host, toolchain, and Git summary (`env_fact_sheet`).
- Watches tool calls and results for overlapping edits, repeated anchor mismatches, truncated file writes, missing paths, shell file-patching, serial single-file reads, pre-commit hygiene issues, and test regressions after a passing run.

### 2. Spec, Build, and Review skills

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
| `/modulator` or `/modulator status` | Show active role, matched profile and SHA-256, attached spec, turn count, `acted`, and `wouldHaveFired`. |
| `/modulator load <id\|path\|url> [sha256]` | Load, verify, validate, and activate a profile without restarting Pi. |
| `/modulator spec <path>` | Parse and attach a `spec.md` file to the session (omit `<path>` to clear). |
| `/modulator build [specPath]` | Switch to `build` role, optionally attach `specPath`, and enable build completion tools. |
| `/modulator review [specPath]` | Switch to `review` role, optionally attach `specPath`, and enable review completion tools. |
| `/modulator ambient` | Switch to `ambient` role and disable task-contract tools. |
| `/modulator off` | Disable all modulation hooks and tools for the current session. |

### CLI flags and environment variables

| CLI flag | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `--modulator-profile <id\|path\|url\|off>` | `PI_MODULATOR_PROFILE` | `deepseek-official-v2` | Profile ID, local JSON path, HTTPS URL, or `off`. |
| `--modulator-sha256 <hex>` | `PI_MODULATOR_SHA256` | *(none)* | Expected SHA-256 hex digest for remote or file profiles. |
| `--modulator-role <ambient\|build\|review\|off>` | `PI_MODULATOR_ROLE` | `ambient` | Initial modulation role. |
| `--modulator-spec <path>` | `PI_MODULATOR_SPEC` | *(none)* | Initial `spec.md` to parse and attach. |
| *(env only)* | `PI_MODULATOR_OFF=1` | `0` | Disable extension hooks completely. |
| *(env only)* | `MODULATOR_SHADOW=1` | `0` | Record `wouldHaveFired` telemetry without injecting notes or blocking calls. |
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
