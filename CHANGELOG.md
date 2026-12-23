# Changelog

All notable changes to `@pathguided/pi-modulator` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed
- Relicensed the repository from `GPL-3.0-only` to `Apache-2.0` (`LICENSE`, `package.json`, `README.md`) and added `NOTICE` attributing PostgreSQL 17 context hunks in `examples/pg17-sysver/artifacts/vanilla.patch`, `examples/pg17-sysver/artifacts/profiled.patch`, and `docs/pg17-sysver/index.html`.
- Verified install commands in a clean environment and updated `README.md` to remove the unpublished `npm:` install command while documenting verified GitHub, local checkout, and single-session extension commands.
- Narrowed `README.md` and PostgreSQL 17 example descriptions of the archived v0.1 profiles to disclose detailed development checklists inside the public v0.1 review prompts (`audit_caller_and_producer_seams`, `verify_review_with_live_probe`), distinct from rules naming PostgreSQL.

### Documentation
- Disclosed the PostgreSQL 17 run cutoff and unequal stage budgets across `README.md`, `examples/README.md`, `examples/pg17-sysver/README.md`, and `docs/pg17-sysver/index.html`: baseline ended mid-command at 45.0 minutes (`exit 143`, 26/28) on turn 368 while re-running `sysver` after finishing C edits, whereas the guided build alone took 49.5 minutes and full Build -> Review -> Repair took 78.6 minutes (28/28). Preserved original run artifacts and report data unmodified for reproduction and offline replay.
- Reconciled `examples/pg17-sysver/artifacts/summary.json` (`totalInjectedBytes: 0`, because `summary.json` omits `events.jsonl` timeline parsing) with the report timeline's 21,109 injected bytes, defined what is counted (excluding Turn-0 start text), and separated the 6 `modulator_artifact` records (0 injected bytes) from the 28 rule interventions across 12 rules (34 recorded actions total).

## [0.1.0] - 2026-12-20

### Added
- JSON profile schema (`schema/profile.schema.json`, `pathguided-modulator-profile/v1`) with `additionalProperties: false` and an 18-primitive allowlist (no executable code, shell commands, or user-supplied regular expressions).
- Bundled DeepSeek V4.1 Flash profiles (`profiles/deepseek-official-v2.profile.json` and `profiles/deepseek-isoquant-v2.profile.json`), each with 18 rules (11 build, 7 review).
- Schema validator (`src/schema-validator.mjs`), profile loader with SHA-256 verification and offline cache (`src/profile-loader.mjs`), and `spec.md` parser (`src/spec-parser.mjs`).
- Modulation engine (`src/engine.mjs`) covering ambient tool guards, edit anchor recovery, partial-write checks, pre-commit hygiene, passing-test checkpoint tracking, pre-edit requirement-to-test matrix gates, and review completion checks.
- Pi 1.9+ extension (`extensions/modulator.ts`) and three standalone skills (`/skill:modulator-spec`, `/skill:modulator-build`, `/skill:modulator-review`).
- Scripted Pi demo (`npm run demo`), A/B runner and HTML report generator (`npm run ab`, `npm run visualize`), package smoke test (`npm run smoke`), and PostgreSQL 17 temporal tables example (`examples/pg17-sysver/`).
