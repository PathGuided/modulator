# Modulator Rule Packs

Declarative rule packs bundled with Modulator (`@pathguided/modulator`). Every pack conforms to [`schema/rule-pack.schema.json`](../schema/rule-pack.schema.json), embeds its canonical SHA-256 `digest` computed by `computePackDigest`, and references only trusted detectors, transformations, and facts from the built-in registry.

## Layering and Precedence

Rules resolve across three layers from highest precedence to lowest:

1. **`team`** — repository-local rules (`.modulator/pack.json`) approved by exact repository path and SHA-256 digest.
2. **`stack`** — language, runtime, or framework rules under `packs/stack/<name>/pack.json`, [loaded automatically](../docs/cli-and-configuration.md#automatic-stack-packs) when the project's files match.
3. **`universal`** — default cross-language rules under `packs/universal/pack.json`.

Resolution rules:
- **Whole-rule override:** a higher-precedence rule with the same `id` replaces the lower-precedence rule.
- **No same-layer collisions:** two packs in the same layer cannot define the same rule `id`, even if a higher layer masks it.
- **Explicit disablement:** any higher-precedence pack or team config can disable a rule by ID via `disabled_rules` (for example, disabling `fresh-self-review` to avoid an extra review session).
- **Protected ceilings:** adapter safety checks and user spend/retry ceilings live outside overridable pack IDs.

## Bundled Packs

| Pack | Layer | Guide & Manifest | Purpose |
| --- | --- | --- | --- |
| `pathguided-universal` | `universal` | **[Guide](universal/README.md)** · [`pack.json`](universal/pack.json) | 23 cross-language rules for `chat`, `build`, and `review`. `inspect-diff` and `verify-after-edit` are [off by default](universal/README.md#rules-that-are-off-by-default). |
| `pathguided-stack-typescript-node` | `stack` | **[Guide](stack/typescript-node/README.md)** · [`pack.json`](stack/typescript-node/pack.json) | TypeScript on Node.js typecheck enforcement and native ESM relative import recovery. |
| `pathguided-stack-elixir` | `stack` | **[Guide](stack/elixir/README.md)** · [`pack.json`](stack/elixir/pack.json) | Conservative starter pack for Elixir projects using Mix and ExUnit. |

## Role Gating (`chat` vs. `build` / `review`)

- **`chat`** receives only low-cost recovery and output-hygiene rules (`edit-mismatch`, `missing-path`, `recover-truncated-write`, `offload-large-output`, `shell-output-compact`, and workspace-root traversal safety). It never incurs start prompt bloat, heavy finish gates, `if_ignored` finish refusals, or isolated `Review` sessions.
- **`build`** adds workspace facts, time limits for shell commands, regression and diff-hygiene obligations, workhorse coding habits, stack verification checks, and gated isolated `Review` on finish.
- **`review`** runs in an isolated snapshot or worktree with review-focused start facts, caller tracing, live-probe nudges, and verdict consistency checks.

## Unresolved Checks and Self-Review

A rule with `if_ignored.refuse` holds a finish open. When the refusal limit is reached, the finish is accepted with the check still unresolved. By default an unresolved check also skips the automatic self-review, because the code may be broken or unverified. Set `"blocks_review": false` beside `refuse` when the check does not say that. Of the bundled rules, only `inspect-diff` (off by default) does this: an unread diff is a reason to review.

In Pi, a finish that ends this way warns the user once with "Incomplete verification", the open checks and the limit that stopped the refusals: the refusal limit, the spending limit or the time limit. Without a UI, as in `--print` and JSON modes, the warning goes to stderr. There is no warning when every open check sets `"blocks_review": false`. Pi's exit code does not change. DSH gives the same warning [on stderr](../docs/adapters/dsh-adapter.md#unresolved-checks).

Tag a rule `verification` when it holds the finish until a check passes. `verify-after-edit` then adds no second request to run one.

A rule's own `limit` also ends its refusals, without a warning, because its author chose that number. [Unresolved checks in Pi](../docs/cli-and-configuration.md#unresolved-checks-in-pi) describes how scripts can read the open checks.

## Model Exclusions

Rules tuned specifically for affordable workhorse habits (such as serial-call batching, shell-edit reminders, review inspection nudges, and default isolated self-review) exclude high-cost frontier models via `"model": { "exclude_group": "frontier" }` in `when`, after router/provider prefix normalization. Universal ergonomics, safety, regression guards, and compiler/typecheck obligations apply across all models. Teams can override any rule's `when.model` condition at the `team` layer.

`frontier` is the only model group. The [universal guide](universal/README.md#workhorse-habit-rules-frontier-models-excluded-by-default) lists its models. The list is part of Modulator, not of the pack, so a team rule that uses the group follows the installed Modulator version without a new digest or approval. To fix the list in your pack instead, write the patterns in `when.model.exclude`. You can use both fields in one rule. Earlier Modulator versions reject a pack that contains `exclude_group`.

## Zero-Hint Policy

Bundled packs are authored from scratch as general software engineering standards:
- **No task or scenario checklists** tied to specific repositories or private evaluation suites.
- **No database-engine or domain-specific workarounds** leaked into universal or language-stack packs.
- **Data only:** packs contain no executable code, shell scripts, or custom regexes; every condition and rewrite executes through the audited detector and transform registry.
- **Verified digests:** every bundled `pack.json` carries its exact canonical `sha256:` digest, verified automatically by `test/pack-catalog.test.mjs`.
