# Changelog

All notable changes to `@pathguided/pi-modulator` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- v2 rule engine (`src/core/`) that evaluates validated JSON rules, resolves competing actions, enforces separate initial and mid-session byte budgets, and records whether expectations passed on time, passed late, missed, or remained unknown.
- Bundled universal pack (`packs/universal/pack.json`, 19 rules across `chat`, `build`, and `review`) and optional TypeScript (`packs/stack/typescript-node/pack.json`) and Elixir (`packs/stack/elixir/pack.json`) stack packs. TypeScript finish verification requires compiler evidence beyond what current Pi hooks collect.
- Repository team packs (`.modulator/pack.json` and `.modulator/rules.json`) with per-repository SHA-256 trust approval. `.modulator/config.json` applies independently; adapter permissions and spending limits still apply.
- Isolated same-model review session on build completion in Pi (may make multiple billable requests; disable with `--modulator-no-review`, `PI_MODULATOR_NO_REVIEW=1`, or `/modulator review-off`).
- `/skill:modulator-rule` bundled skill (`skills/modulator-rule/SKILL.md`) guiding private rule staging, validation, silent-trial auditing, checkpoint screening, paired evaluation, and trust approval without editing Pi Modulator source.
- `pi-modulator` CLI (`src/cli/modulator.mjs`) with rule inspection (`explain`), trust management (`trust approve|revoke|list|check`), deterministic offline trace replay (`replay`), scorecards (`scorecard`), local privacy controls (`records data-flow|prune|export`), registry inspection (`detectors`, `transforms`, `facts`), team pack authoring (`rule init|validate|digest`), and local distillation (`distill mine|draft|trial|decide`, including `--labels`, `--records-out`, and `--events-out`).
- Local distillation library (`src/distill/index.mjs`) and one-turn checkpoint screener (`scripts/screen-checkpoints.mjs`) with built-in `--runner openai-compat` and `--runner pi` continuation runners alongside `--runner-module` and `--runner-cmd`, pre-dispatch spend reservation, prefix-digest checks, and credential redaction.
- Zero-API-cost local mock runtime probe harnesses for OpenCode 1.18.31 (`scripts/opencode-probes.mjs`) and DeepSeek Harness `dsh` 0.3.0-rc.4 (`scripts/dsh-probes.mjs`), with offline deterministic unit tests.

### Changed
- Relicensed Pi Modulator and its bundled skills from `GPL-3.0-only` to `Apache-2.0` (`LICENSE` and `NOTICE`), retaining the PostgreSQL License for PG17 source excerpts.
- Replaced the unpublished npm install command with separate GitHub, HTTPS, and local checkout install instructions, plus a single-session extension-only flag (`pi -e ./extensions/modulator.ts`).
- Pi now starts in v2 `chat` mode by default. Use `--modulator-engine v1` or select an archived profile with `--modulator-profile` for v0.1 compatibility.
- `npm run demo` now runs a zero-API-key offline simulation using the v2 resolver, engine, and Pi adapter, comparing active and silent delivery and clearing a refused finish with simulated compiler evidence.
- Updated `scripts/ab.mjs` to support v2 study arms (product-vs-frontier, guidance-timing, and single-rule comparisons), isolated review cost tracking, opaque `blind-export` / `blind-import` grading validation, paired `analyze` reports, matched discovery tools (`+grep,+find,+ls`), a single combined per-run wall-clock budget across stages, and reproducible interleaved ordering (`--interleave`, `--seed`).
- Updated `scripts/smoke-test.sh` to verify all four bundled skills (`modulator-spec`, `modulator-build`, `modulator-review`, `modulator-rule`) and the v2 CLI discovery, authoring, explain, and data-flow commands in an isolated agent directory.

### Documentation
- Documented v2 setup, bundled skills, `pi-modulator` commands, [rule packs](packs/README.md), [adapter capability matrix](docs/adapters/README.md), OpenCode and DeepSeek Harness (`dsh`) feasibility analyses and headless probe reports ([`opencode-spike.md`](docs/adapters/opencode-spike.md), [`opencode-probe-results.md`](docs/adapters/opencode-probe-results.md), [`dsh-spike.md`](docs/adapters/dsh-spike.md), [`dsh-probe-results.md`](docs/adapters/dsh-probe-results.md)), [offline PostgreSQL replay](docs/replay/pg17-v2-replay.md), and the [evaluation protocol](docs/evaluation/README.md).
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
