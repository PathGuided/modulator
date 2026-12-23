# Changelog

All notable changes to `@pathguided/pi-modulator` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- The v2 engine evaluates validated JSON rules, resolves competing actions and tracks whether a check passed on time, passed late, or remained unverified. It keeps separate budgets for initial and later messages.
- The universal pack includes 19 rules across chat, build and review. Optional TypeScript and Elixir packs add language-specific checks. TypeScript verification requires compiler evidence beyond what the current Pi hooks collect.
- Team packs can override rules after approval for a specific repository and SHA-256 digest. Repository configuration applies independently. Adapter permissions and user spending limits still apply.
- Pi can start one isolated same-model review session at build completion. It may make multiple billable requests. Use `--modulator-no-review`, `PI_MODULATOR_NO_REVIEW=1` or `/modulator review-off` to skip it.
- The `pi-modulator` CLI explains rule selection, manages trust, replays traces and produces scorecards. Local record controls include data-flow disclosure, explicit pruning and opt-in redacted export.
- Local distillation tools help teams draft rules from recurring failures, screen them with one-turn comparisons and evaluate them in silent trials.

### Changed
- Relicensed Pi Modulator and its three bundled skills from `GPL-3.0-only` to `Apache-2.0`. The package includes `LICENSE` and `NOTICE`. The offline report also includes the PostgreSQL license for its source excerpts.
- Replaced the unpublished npm install command with separate GitHub, HTTPS, and local install instructions. The single-session example loads just the extension.
- Pi now starts in v2 chat mode. Use `--modulator-engine v1` or select an archived profile with `--modulator-profile` for compatibility.
- `npm run demo` now runs a free offline simulation using the v2 resolver, engine and Pi adapter. It compares active and silent delivery and uses simulated compiler evidence to clear a refused finish. The demo tests check approval, delivery, suppression and zero spend.
- Updated `scripts/ab.mjs` so evaluation arms match discovery tools (`+grep,+find,+ls`), share a single combined per-run wall-clock budget across stages, and support reproducible interleaved ordering (`--interleave`, `--seed`).

### Documentation
- Documented v2 setup, commands, [rule packs](packs/README.md), [adapter capabilities](docs/adapters/README.md), [offline PostgreSQL replay](docs/replay/pg17-v2-replay.md) and the [evaluation protocol](docs/evaluation/README.md).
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
