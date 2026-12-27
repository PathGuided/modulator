# Archived v0.1 Profiles (Compatibility Mode)

> **Deprecated:** use this mode only to reproduce historical runs. It gets no new features. New sessions use the v2 engine without any of the settings below.

Modulator defaults to the multi-harness v2 rule-pack engine (`src/core/` and `packs/`). For reproducing historical v0.1 runs—such as the [PostgreSQL 17 temporal tables case study](../examples/pg17-sysver/README.md)—the Pi extension preserves the archived v0.1 profile engine (`src/engine.mjs`).

## Running an archived v0.1 profile in Pi

Pass `--modulator-profile <id|path|url>` or `--modulator-engine v1` at Pi startup, or run `/modulator load <id|path|url> [sha256]` inside an active Pi session:

```sh
pi --modulator-profile deepseek-official-v2
pi --modulator-profile deepseek-isoquant-v2
```

Both bundled profiles validate against [`schema/profile.schema.json`](../schema/profile.schema.json) (`pathguided-modulator-profile/v1`) and define 18 rules (11 build, 7 review). Their rules activate only when the active provider and model match the profile's selector or aliases (ignoring thinking-level suffixes). If a session starts with, or switches to, a model the profile does not match, Modulator warns once per change, naming the current model and the models the profile expects. Without a UI, as in Pi's print and JSON modes, the warning goes to stderr.

In the `build` role, both profiles gate specs with at least 4,000 characters and 5 requirements. They refuse one production edit made without a valid Requirements-to-Test Matrix, and can refuse completion once when the matrix or certification is incomplete. The v2 engine has no such gate: it validates a matrix or certification that the agent submits, but does not require one.

| Profile ID | Target `provider/model` | Hosting / Data Policy | Notes | SHA-256 |
| --- | --- | --- | --- | --- |
| `deepseek-official-v2` *(v1 default)* | `deepseek/deepseek-flash` | DeepSeek Official API | Uses `native_tool_contract` (`apply_patch`) and `assistant_prefill` pathways alongside tool-result nudges and completion gates. | `e6cfa2b67b4c8e88ee6c5b8d37cdbc97e82631df2e3607909d3fa1fbfd109031` |
| `deepseek-isoquant-v2` | `isoquant/deepseek-v4.1-flash` | US-hosted Zero Data Retention (ZDR) | US inference via Isoquant. Uses tool-result nudges and completion gates while keeping the caller's thinking level. | `4e571cc7f94a982382435bff10a384b428eb13c2983fecda3504d25954125e12` |

> **Disclosure on v0.1 review checklists:** Neither archived profile contains C- or PostgreSQL-specific rules. However, the archived v0.1 review prompts `audit_caller_and_producer_seams` and `verify_review_with_live_probe` include checklists developed from earlier tasks (covering issues such as stale overlay updates, symlink swaps, conflicting edits, crash consistency, and SQLite locking). The [release profiles](https://github.com/PathGuided/modulator/tree/proof-pg17-sysver-v1/profiles) preserve the original wording for exact reproduction; the current v2 [universal pack](../packs/universal/README.md) follows a strict [zero-hint policy](../packs/README.md#zero-hint-policy) with no domain- or task-specific checklists.

## Remote profile safety and SHA-256 pinning

[`schema/profile.schema.json`](../schema/profile.schema.json) permits only declarative JSON using allowlisted primitives and placeholders (1 MiB maximum size; zero executable code, shell commands, or user-supplied regular expressions). Remote URLs require HTTPS, except for `localhost` and `127.0.0.1` during local testing.

When loading a profile from a remote URL or external file, pin its expected 64-character SHA-256 hex digest so the bytes are verified before parsing or caching:

```sh
pi --modulator-profile "${PROFILE_URL:?Set the profile URL}" \
  --modulator-sha256 "${PROFILE_SHA256:?Set the trusted SHA-256 digest}"
```

Setting `PI_OFFLINE=1` restricts remote v1 profile loading to cached entries under `<agentDir>/modulator-cache/` while enforcing the same schema and SHA-256 checks.

## Settings

| Pi CLI flag | Environment variable | Purpose |
| --- | --- | --- |
| `--modulator-engine v1` | `MODULATOR_ENGINE=v1` / `PI_MODULATOR_ENGINE=v1` | Use the archived engine. The default is `v2`. |
| `--modulator-profile <id\|path\|url\|off>` | `PI_MODULATOR_PROFILE` | Load an archived profile, or turn modulation `off`. |
| `--modulator-sha256 <hex>` | `PI_MODULATOR_SHA256` | Pin the SHA-256 digest of the profile. |
| *(env only)* | `PI_OFFLINE=1` | Load remote profiles only from the cache. |

In v1, the default role is `ambient`, and `MODULATOR_SHADOW=1` selects its `shadow` mode.
