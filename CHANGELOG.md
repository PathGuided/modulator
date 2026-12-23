# Changelog

All notable changes to `@pathguided/pi-modulator` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **v2 contracts and fail-closed validation** (`schema/event.schema.json`, `schema/rule-pack.schema.json`, `schema/record.schema.json`, `schema/adapter-capabilities.schema.json`, `src/contracts/`): strict schemas, provider/router prefix model normalization, capability checks (`UNSUPPORTED_CAPABILITY` fails activation rather than downgrading refusals to advice), and canonical SHA-256 pack digests.
- **Pure v2 decision engine** (`src/core/`): deterministic rule evaluation and conflict resolution (`refuse` before `change`/`review`, combined finish refusals before review launch, at most one change per target, `team > stack > universal` precedence), separate start-prefix and turn-tail message budgets to preserve provider prompt caches, and full obligation lifecycles (`within_window`, `late_pass`, `miss`, revision superseding, and cancellation/timeout/missing-observation fail-closed handling) with zero I/O, clock, or model calls.
- **Trusted detectors and built-in transformations** (`src/detectors/`, `src/transforms/`): audited universal chat/build/review detectors, TypeScript-on-Node and Elixir stack detectors, team rollback verification (`rollback_verified`), output compaction (`compact_output`), external-scratch offloading (`store_and_reference` preserving `isError`), and approval-checked input rewrites (`normalize_tool_input`, `widen_small_read`).
- **Hint-free bundled rule packs** (`packs/universal/pack.json`, `packs/stack/typescript-node/pack.json`, `packs/stack/elixir/pack.json`): 19 universal rules gated by role (`chat` low-cost defaults without finish/review gates; `build`/`review` full workflow with frontier model exclusions on workhorse habits and gated `fresh-self-review`), plus TypeScript-on-Node and Elixir starter stack packs.
- **Layered pack resolver, trust store, and local record store** (`src/packs/`): `.modulator/` discovery (`pack.json`, `rules.json`, `config.json`), whole-rule overrides, same-layer collision rejection, protected adapter safety/spend/retry ceilings, `explain` reporting, repository- and SHA-256-bound trust approval (fail-closed in non-interactive runs or after unapproved edits), and out-of-repo local records with data-flow disclosure, explicit retention pruning, and opt-in secret-redacted export.
- **Pi v2 adapter and default extension cutover** (`src/adapters/pi/`, `extensions/modulator.ts`): Pi hook controller, isolated-worktree same-model `Review` runner, and `/modulator` v2 slash commands (`explain`, `trust`, `chat`, `stack`, `review-off`/`review-on`, `silent`/`active`/`off`) with visible cost/review off switches (`--modulator-no-review`, `PI_MODULATOR_NO_REVIEW=1`). Archived v1 profiles remain available via `--modulator-profile` or `--modulator-engine v1`.
- **Standalone v2 CLI** (`src/cli/modulator.mjs`, bin `pi-modulator`): `explain`, `trust <approve|check|revoke|list>`, `replay`, `scorecard`, and `records <data-flow|prune|export>`.
- **Offline replay, measurement scorecards, and checkpoint screening** (`src/replay/`, `src/eval/`, `scripts/pg17-replay.mjs`, `scripts/screen-checkpoints.mjs`): deterministic replay of v2 event streams, Pi JSONL transcripts, and PG17 HTML/JSON reports with SHA-256 verification; per-rule funnel/response/byte/cost scorecards; parallel 1-turn pre-trigger checkpoint screening; and paired A/B statistical analysis with task-clustered intervals and `"not enough runs"` verdicts.
- **Local rule distillation workflow** (`src/distill/`): transcript failure mining, deterministic or model-assisted rule drafting with anti-leak generalizability linting, human review dossiers, silent trials, and lifecycle keep/revise/retire decisions.
- **v2 demo test** (`test/demo.test.mjs`): verifies `npm run demo` runs cleanly at `$0` and validates active vs. silent scorecards.

### Changed
- Relicensed Pi Modulator and its three bundled skills from `GPL-3.0-only` to `Apache-2.0`. The package includes `LICENSE` and `NOTICE`. The offline report also includes the PostgreSQL license for its source excerpts.
- Replaced the unpublished npm install command with separate GitHub, HTTPS, and local install instructions. The single-session example loads just the extension.
- Rebuilt `demo/run-demo.mjs` (`npm run demo`) to run a fast, `$0` offline walkthrough of the real v2 stack (`explain` across universal, `typescript-node`, and `.modulator/` team override + disabled rules; active vs. silent build session with `edit-mismatch`, `offload-large-output`, and `ts-typecheck-before-finish` finish refusal and `late_pass`; and `computeScorecard` output) while retaining `loadHostPi()` for Pi smoke and integration tests.
- Updated `scripts/ab.mjs` so evaluation arms match discovery tools (`+grep,+find,+ls`), share a single combined per-run wall-clock budget across stages, and support reproducible interleaved ordering (`--interleave`, `--seed`).

### Documentation
- Rewrote `README.md` in plain English for the shipped v2 framework (universal/stack/team packs, CLI, `/modulator` commands, local distillation, checkpoint screening, replay, evaluation protocol, and adapter capabilities) while preserving archived v0.1 profile compatibility and all Step 1 PG17 disclosures.
- Added Step 5 blinding and evaluation protocols (`docs/evaluation/`), honest Pi vs. OpenCode adapter capability documentation (`docs/adapters/`), the offline PG17 v2 replay report (`docs/replay/pg17-v2-replay.md`), and the rule pack guide (`packs/README.md`).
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
