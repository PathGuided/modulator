# @pathguided/pi-modulator

Declarative, model-specific modulation harness and standalone spec/build/review skills for [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) (v1.9+).

Different coding models fail in different—and often opposite—ways. `@pathguided/pi-modulator` lets you load a **strictly declarative JSON profile** for your exact `provider/model` route, apply targeted zero-byte-when-silent runtime guards during normal Pi chat (**ambient mode**), and unlock structured task-contract gates through three bundled standalone skills (`/skill:modulator-spec`, `/skill:modulator-build`, `/skill:modulator-review`).

This repository ships the generic open runtime, the fail-closed JSON profile schema (`pathguided-modulator-profile/v1`), three standalone skills, a reproducible A/B harness with an interactive HTML report and `.zip` proof bundler, and two bundled reference profiles for DeepSeek V4.1 Flash:

- **`deepseek-official-v2`** (`deepseek/deepseek-flash`, default) — Official DeepSeek API profile.
- **`deepseek-isoquant-v2`** (`isoquant/deepseek-v4.1-flash`) — **US-based Zero Data Retention (ZDR)** inference option via Isoquant for teams with data-residency or privacy requirements.

## Why Model-Specific Modulation (and Where It Applies)

**Built for spec-driven software-factory workloads, not one-shot chat.** If you are asking a model for a quick one-shot snippet or exploratory answer, runtime modulation probably does not matter much. It is designed for multi-file, spec-driven implementation and code-review pipelines—where an agent receives a brownfield repository and a multi-requirement specification, must preserve existing contracts, and is graded against deterministic behavioral checks. In a software factory, lifting a workhorse from 95% to 99% check reliability—or from ~77% to ~98% full-PR pass rate—is not a marginal tweak: it cuts escaped bugs, edge-case regressions, and security defects by an order of magnitude.

**Encoding habits that frontier models already have unprompted.** Frontier models like Claude Opus routinely author adversarial tests, verify crash/boundary invariants, and recover cleanly from edit mistakes without being told. Workhorse models like DeepSeek often have the raw coding capability to solve the exact same tasks, but skip those verification habits in a single pass. If DeepSeek had been trained to run those habits out of the box, it would perform better without coercion; a model profile supplies the exact runtime guardrails that specific model needs so the operator does not have to remember or babysit it.

**Why profiles are model-specific (and declarative JSON):**
- **Different models need different prescriptions.** Guards that rescue one model can stall, over-constrain, or regress another. Matching interventions to `provider/model` avoids one-size-fits-all prompt bloat.
- **Zero bytes when silent.** Reactive guards inject nothing into context unless a concrete failure pattern actually triggers (anchor mismatch, truncated write, shell heredoc patching, missing path, serial single-file lookups), keeping KV prompt caches intact.
- **Profiles evolve as checkpoints change.** Keeping rules in auditable, SHA-256-pinned JSON separate from the Pi extension lets teams test, swap, or recalibrate profiles as model weights update.

**Scope of this repo vs. the full benchmark study:**
- **Real-world repository scale matters:** Modern workhorse models at high reasoning budgets can often hold a small, clean 1k–5k LOC demo repository entirely in working memory and brute-force it in one pass. Where model-specific modulation pays off most dramatically is in **real-world production codebases** (large multi-subsystem repositories like PostgreSQL 17 at 1.7M LOC C, sprawling web/OTP backends, or monorepos with tens to hundreds of thousands of lines of messy, undocumented caller seams) where single-pass mental simulation breaks down.
- **What this repository proves:** Everything required to inspect the open runtime byte-for-byte, verify the zero-executable-code schema, run the zero-API-key demo, inspect our reproducible **PostgreSQL 17 System-Versioned Temporal Tables demonstration** ([live report](https://pathguided.github.io/pi-modulator/pg17-sysver/) · [write-up](examples/pg17-sysver/README.md)), and run live `vanilla` vs. `profiled` A/B comparisons locally on self-contained tasks under [examples/](examples/README.md) — or point `npm run ab` directly at your own large production repository.
- **What the full study covers:** Multi-model generalization across 28 sealed real-world software-engineering scenarios on large production repositories, cost/token tradeoffs, cross-prescription ablations, and model-by-model results live in the PathGuided Workhorses study at **[https://pathguided.com/reports/workhorses](https://pathguided.com/reports/workhorses)**.

## Bundled Reference Profiles

Both bundled profiles are pure declarative JSON (`schema_version: "pathguided-modulator-profile/v1"`) with 18 generic rules (11 Build + 7 Review) and zero language- or repository-specific hacks:

| Profile ID | Target `provider/model` | Hosting / Data Policy | Notes | SHA-256 |
| --- | --- | --- | --- | --- |
| `deepseek-official-v2` *(default)* | `deepseek/deepseek-flash` | DeepSeek Official API | Full build & review rule set with `native_tool_contract` (`apply_patch`) and `assistant_prefill` pathways. | `e6cfa2b67b4c8e88ee6c5b8d37cdbc97e82631df2e3607909d3fa1fbfd109031` |
| `deepseek-isoquant-v2` | `isoquant/deepseek-v4.1-flash` | **US-based Zero Data Retention (ZDR)** | Privacy/residency-friendly US-hosted inference via Isoquant. Uses tool-result nudges and completion gates while preserving the caller's thinking level. | `4e571cc7f94a982382435bff10a384b428eb13c2983fecda3504d25954125e12` |

To use the US-based ZDR Isoquant profile, pass `--modulator-profile deepseek-isoquant-v2` (or run `/modulator load deepseek-isoquant-v2` inside a running Pi session).

## Install

Requires Node.js `>= 22.19.0` and Pi `>= 1.9`.

```sh
# From npm (recommended)
pi install npm:@pathguided/pi-modulator

# Or directly from GitHub
pi install git:github.com/PathGuided/pi-modulator
```

Or try it for a single session from a local clone without installing globally:

```sh
pi -e /path/to/pi-modulator/extensions/modulator.ts
```

## 1-Minute Zero-API-Key Demo

Run a real in-process Pi session using Pi's scripted test provider—no API key, no network calls, and no changes to your `~/.pi` settings:

```sh
git clone https://github.com/PathGuided/pi-modulator
cd pi-modulator
npm run demo
```

The demo replays typical workhorse model failure modes (partial/truncated writes, shell heredoc patching, missing paths, repeated edit anchor mismatches, serial single-file lookups, pre-edit matrix gating, and review verdict gates) under both `deepseek-official-v2` and shadow/baseline mode, showing the exact notes injected when a guard fires and verifying zero bytes injected when silent.

## Two Modes: Ambient Chat vs. the 3-Skill Loop

### 1. Ambient mode (default)

In any ordinary Pi session (`--modulator-role ambient`, the default), `@pathguided/pi-modulator` activates automatically when your active `provider/model` matches the loaded profile (e.g. `deepseek/deepseek-flash`):

- Enables native discovery tools (`grep`, `find`, `ls`).
- Applies the profile's thinking ceiling (only lowering, never raising above your chosen level).
- Injects a compact, frozen Turn-1 host/toolchain/Git environment fact sheet (`env_fact_sheet`).
- Runs zero-byte-when-silent reactive guards on tool calls and tool results (overlapping edit merging, anchor mismatch excerpts, partial-write truncation detection, missing-path nearby file inventory, shell heredoc/patch guard, serial-lookup batching nudge, pre-commit hygiene check, and best-green checkpoint tracking).

### 2. The 3-skill task-contract loop

For structured feature work or branch audits, invoke the bundled standalone skills directly in Pi. Each skill is explicit-only (`disable-model-invocation: true`) and works in any plain repository with zero external infrastructure:

```text
1. /skill:modulator-spec   "Add rate-limit headers to /api/search"
2. /skill:modulator-build  .modulator/specs/add-rate-limit-headers/spec.md
3. /skill:modulator-review .modulator/specs/add-rate-limit-headers/spec.md HEAD~1..HEAD
```

- **`/skill:modulator-spec <goal> [--out path/to/spec.md]`**
  Inspects the live repository in parallel batches and writes a self-contained `spec.md` (default `.modulator/specs/<slug>/spec.md`) with exact `## Overview & Scope`, `## Shared Contracts`, `## Requirements` (`### REQ-1`, `### REQ-2`, …), and `## Acceptance & Verification` sections parsed by `src/spec-parser.mjs`. Resolves ordinary engineering decisions from repo conventions without editing application code.
- **`/skill:modulator-build [path/to/spec.md]`**
  Automatically switches the extension into `build` role, attaches `spec.md`, and activates `modulator_artifact` and `modulator_complete_build`. On medium/hard specs (`deepseek-official-v2`), requires submitting a Requirements-to-Test Matrix via `modulator_artifact({ kind: "matrix", payload })` before editing production files, enforces native edits and verification hygiene, and closes out via `modulator_complete_build` (with at most one completion refusal per run).
- **`/skill:modulator-review [path/to/spec.md] [git-range]`**
  Automatically switches the extension into `review` role, attaches `spec.md`, and activates `modulator_artifact` and `modulator_complete_review`. Audits every changed file end-to-end against `Shared Contracts` and `REQ-*` clauses, inspects caller/producer seams outside the diff, runs live verification/reproduction probes, and submits structured findings + verdict (`pass` or `needs-fix`) via `modulator_complete_review`.

## Slash Commands, CLI Flags & Environment Variables

### In-session `/modulator` command

| Command | Effect |
| --- | --- |
| `/modulator` or `/modulator status` | Show active role, matched profile + SHA-256, active spec, turns, `acted`, and `wouldHaveFired` counts. |
| `/modulator load <id\|path\|url> [sha256]` | Load, SHA-256 verify, schema-validate, and activate a declarative profile without restarting Pi. |
| `/modulator spec <path>` | Parse and attach a compatible `spec.md` to the current session (omit `<path>` to clear). |
| `/modulator build [specPath]` | Switch to `build` role, optionally attach `specPath`, and activate build task-contract tools. |
| `/modulator review [specPath]` | Switch to `review` role, optionally attach `specPath`, and activate review task-contract tools. |
| `/modulator ambient` | Switch to `ambient` role and deactivate task-contract tools. |
| `/modulator off` | Disable all modulation hooks and task-contract tools for this session. |

### CLI flags & environment variables

| CLI flag | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `--modulator-profile <id\|path\|url\|off>` | `PI_MODULATOR_PROFILE` | `deepseek-official-v2` | Profile ID, local JSON path, HTTPS URL, or `off`. |
| `--modulator-sha256 <hex>` | `PI_MODULATOR_SHA256` | *(none)* | Pin expected SHA-256 hex digest for remote or file profiles. |
| `--modulator-role <ambient\|build\|review\|off>` | `PI_MODULATOR_ROLE` | `ambient` | Initial modulation role. |
| `--modulator-spec <path>` | `PI_MODULATOR_SPEC` | *(none)* | Initial compatible `spec.md` to parse and attach. |
| *(env only)* | `PI_MODULATOR_OFF=1` | `0` | Disable extension hooks completely. |
| *(env only)* | `MODULATOR_SHADOW=1` | `0` | Shadow telemetry mode: track `wouldHaveFired` with 0 injected notes or blocks. |
| *(env only)* | `PI_OFFLINE=1` | `0` | Offline mode: load remote profiles strictly from local verified cache. |

## Loading External Declarative Profiles Safely

You can load external profiles from a local file or an HTTPS URL—without installing untrusted code:

```sh
pi \
  --modulator-profile https://example.com/profiles/deepseek-official-v2.profile.json \
  --modulator-sha256 <64-hex-sha256>
```

Or switch profiles inside a running Pi session:

```text
/modulator load https://example.com/profiles/my-model.profile.json <64-hex-sha256>
```

### Zero-executable-code security guarantee

Profiles are **pure declarative JSON data** (`schema/profile.schema.json`, `schema_version: "pathguided-modulator-profile/v1"`):

1. **Zero executable code:** No JavaScript, no shell commands, no dynamic imports, and no arbitrary user-supplied regular expressions are allowed anywhere in a profile JSON.
2. **Closed primitive catalog & fail-closed validation:** Every rule must reference one of the closed built-in engine primitives (`additionalProperties: false` throughout). Unknown properties, unknown primitives, or unknown template placeholders fail validation before the profile can activate.
3. **Transport & integrity pinning:** Remote fetches require `https://` (plain `http://` is refused outside `localhost`/`127.0.0.1` test servers), enforce a 1 MiB size limit, verify `--modulator-sha256` before parsing or caching, and cache verified profiles under `<agentDir>/modulator-cache/` for offline reuse (`PI_OFFLINE=1`).
4. **Exact model matching:** A profile only activates when the active Pi `provider/model` matches `match.selector` (or `match.aliases`), ignoring `:thinking` suffixes. Profiles never silently apply to unrelated models or providers.
5. **Cache-friendly prompt patching:** System instructions are patched through Pi's structured `systemPromptOptions.sections` rather than replacing the raw system prompt string, keeping provider KV prompt caches intact.

## Reproducible Demonstration: PostgreSQL 17 System-Versioned Temporal Tables

> **Explore the live interactive report:** **[https://pathguided.github.io/pi-modulator/pg17-sysver/](https://pathguided.github.io/pi-modulator/pg17-sysver/)**
> **Read the full write-up & live forensics:** [`examples/pg17-sysver/README.md`](examples/pg17-sysver/README.md) · [`spec.md`](examples/pg17-sysver/spec.md) · [`grader/check.mjs`](examples/pg17-sysver/grader/check.mjs) · [`vanilla.patch`](examples/pg17-sysver/artifacts/vanilla.patch) · [`profiled.patch`](examples/pg17-sysver/artifacts/profiled.patch)
> **Download full JSONL transcripts:** [GitHub Release `proof-pg17-sysver-v1`](https://github.com/PathGuided/pi-modulator/releases/tag/proof-pg17-sysver-v1) (`pg17-sysver-vanilla-transcript.zip`, `pg17-sysver-profiled-transcript.zip`, `pg17-sysver-proof-bundle.zip`)

To demonstrate `@pathguided/pi-modulator` on a real-world large repository—not a toy 1–3 file prompt—we ran an end-to-end A/B demonstration (`n=1`, `deepseek/deepseek-flash`, `--thinking max`) implementing **native SQL:2011 System-Versioned Temporal Tables** in **PostgreSQL 17.12** (`REL_17_STABLE`, commit `74523aec0df9fa0bbe53d421fa5d56ea7fda0cf7`, ~1.7M LOC C) from a de-telegraphed 15 KB Hard Shell specification ([`spec.md`](examples/pg17-sysver/spec.md)) graded by an external 28-check `--enable-cassert` harness (including 4 live two-session `EvalPlanQual`/concurrency checks, TOAST, Row-Level Security, `CREATE VIEW`/`pg_get_viewdef()`, lockstep `ALTER TABLE ... TYPE USING`, `ecpg`, and `psql \d`).

| Arm | 28-Check Grader | Live-Verified Defects (Head-to-Head) | Patch Footprint | Turns / Single-Call % | Native File Edits | Total Cost |
| --- | --- | --- | --- | --- | --- | --- |
| `vanilla` (stock Pi) | **26/28 — FAIL** | **9 defects** (2 grader crashes + 7 additional Review-caught defects where Profiled passes) | 31 files (`+3,240/-50`) | 367 / **72%** | **`0` edit + `0` write** (559 `bash` — 100% shell-patching) | **$1.82** |
| `profiled` (`deepseek-official-v2`, Build → Review → Repair) | **28/28 — PASS** | **0 defects** where Vanilla passes | 35 files (`+4,356/-50`) | 527 / **35%** | **`95` edit + `3` write** | **$2.67** (`+$0.85`) |

- **`26/28` is an unmergeable PR, not "93% done":** Vanilla crashes on any >8 KB TOASTed row `UPDATE` (`54000: row is too big: size 16432, maximum size 8160`—missing `NewRelationCreateToastTable()` on companion history heap `H`) and crashes with internal `XX000: plan should not reference subplan's variable` on `LATERAL` outer `Var`s. Running one fresh-context modulated Review pass (`$0.41`) on `vanilla.patch` surfaced **7 additional live-verified defects** where Profiled passes, including an **audit-history tampering vulnerability** where an auto-updatable view over `H` lets `INSERT`/`UPDATE`/`DELETE` wipe and forge archived history rows.
- **Profiled's fresh-context Review caught and Repair fixed 3 real C bugs** outside the 28-check grader (`ruleutils.c` view deparse after column/table rename, `parse_clause.c` synthetic `SELECT *` breaking `GRANT SELECT(col)` and view-unrelated `DROP`/`ALTER TYPE`, and `parser.c`+`ecpg` nested `FROM ... TO` lexer state clobbering) plus 1 bare keyword-alias grammar edge case.
- **Out-of-distribution behavioral shift:** `deepseek-official-v2` contains **zero C or PostgreSQL rules**, yet **12 distinct runtime rules/guards fired live** (`34` total `acted` events), moving DeepSeek from 100% shell-patching (`0` native edits, `72%` single-call turns) to `95 edit + 3 write` calls (`35%` single-call turns) for **$2.67 total** (`+$0.85` over Vanilla).
- **Scope note:** This is a single (`n=1`) reproducible demonstration so anyone can inspect and replay both patches locally in 3 commands (see [`examples/pg17-sysver/README.md`](examples/pg17-sysver/README.md#reproduce-locally-in-3-commands)). For the multi-repo, multi-model research study across 28 sealed production scenarios, see **[https://pathguided.com/reports/workhorses](https://pathguided.com/reports/workhorses)**.

## Running Local A/B Comparisons & Proof Bundles

Point `npm run ab` at your own repository (or a local checkout of PostgreSQL 17 using [`examples/pg17-sysver/`](examples/pg17-sysver/README.md)) with a `tasks.json` manifest:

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

# Print summary table, render self-contained report.html, and package proof-bundle.zip
npm run ab -- summary ./modulator-ab
npm run ab -- visualize ./modulator-ab
npm run ab -- bundle ./modulator-ab --out ./modulator-ab/proof-bundle.zip
```

`visualize` produces a single offline `report.html` with a Vanilla-vs-Profiled scoreboard, sticky per-requirement check matrix, turn-by-turn timeline with highlighted modulator interventions, `check.log` output, and unified git diffs. `bundle` packages `summary.json`, `report.html`, per-run `result.json`, `check-report.json`, `check.log`, `candidate.patch`, and `events.jsonl` into a portable `.zip` with zero working trees or secrets.

Run `node scripts/ab.mjs --help` for all options (`--arms`, `--profile`, `--sha256`, `--role`, `--spec`, `--repeats`, `--review-repair`, `--out`). Keep grading scripts outside the target repository (referenced via `$AB_TASK_DIR`) so the agent cannot modify its own evaluation check.

> **Anti-cheat & isolation note:** `scripts/ab.mjs` exports each working copy cleanly via `git archive HEAD` into an isolated temp directory outside `--out` (blocking cross-arm sibling reads and dangling git objects) and scrubs `GH_TOKEN`/`GITHUB_TOKEN` automatically. When reproducing tasks based on public repositories, **block outbound network access for agent subprocesses** (allowing only the model API endpoint, e.g., inside a network-isolated container or egress proxy): models given open internet access will actively search for or fetch upstream solutions via `curl`. For local runs without network isolation, prefer original specs that have no upstream PR or run inside an isolated container.

## Development & Verification

```sh
npm test    # Zero-dependency Node unit tests for loader, schema, spec parser, and engine
npm run demo  # In-process zero-API-key Pi session demo
npm run smoke # End-to-end Pi CLI install & extension smoke test in isolated PI_CODING_AGENT_DIR
```

## License

GPL-3.0-only — see [LICENSE](LICENSE).
