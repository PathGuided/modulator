# Changelog

All notable changes to `@pathguided/pi-modulator` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-20

### Added
- Declarative JSON profile schema (`schema/profile.schema.json`, `pathguided-modulator-profile/v1`) with strict `additionalProperties: false` and a closed 18-primitive allowlist (zero executable code, shell commands, or arbitrary regexes).
- Bundled DeepSeek Official v2 reference profile (`profiles/deepseek-official-v2.profile.json`) compiled from validated build and review interventions (10 portable Build rules + 6 Review rules).
- Zero-dependency fail-closed schema validator (`src/schema-validator.mjs`), profile loader with SHA-256 pinning and offline cache (`src/profile-loader.mjs`), and compatible `spec.md` parser (`src/spec-parser.mjs`).
- Pure-ESM, Pi-free modulation engine (`src/engine.mjs`) covering ambient habit guards, edit ergonomics, partial-write recovery, pre-commit hygiene, green checkpointing, junior protocol gates, and review inspection/verdict gates.
- Pi 1.9+ extension adapter (`extensions/modulator.ts`) and three bundled standalone skills (`/skill:modulator-spec`, `/skill:modulator-build`, `/skill:modulator-review`).
- Zero-API-key demo (`npm run demo`), A/B evaluation harness (`npm run ab`), and isolated package smoke test (`npm run smoke`).
