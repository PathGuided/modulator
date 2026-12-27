# Env-Config Referential Guard (Codd Foreign-Key Integrity Across Non-Import-Linked Configuration Schemas)

## 1. What failure did you observe, and where is the evidence?

Import-graph impact radars ([`caller-impact-radar`](../caller-impact-radar/README.md), [`liskov-return-shape-consumer-guard`](../liskov-return-shape-consumer-guard/README.md), and [`async-infection-caller-guard`](../async-infection-caller-guard/README.md)) rely on static ESM `import` / `export` edges to locate downstream callers. However, environment-variable contracts (`process.env.FOO`, `env['FOO']`, `.env.example`, startup allowlist/required-key schemas, test seed helpers, and independent CLI/worker entrypoints) couple files across a repository with **zero ESM `import` edges** between them.

When an agent renames, splits, or adds an environment variable in a domain config module `src/config/<domain>.mjs` (for example, migrating `LEASE_TTL_SEC` -> `LEASE_TTL_MS`, splitting `STRIPE_API_KEY` -> `STRIPE_BILLING_KEY` + `STRIPE_CONNECT_KEY`, or adding `UPLOAD_BATCH_MAX_BYTES`), unit tests for `src/config/<domain>.mjs` pass synthetic env dictionaries directly (`parseLeaseConfig({ LEASE_TTL_MS: '45000' })`) and turn `100%` green even if four zero-import-edge sibling artifacts remain stale:
1. **`src/bootstrap/env-schema.mjs`** (strict startup `ALLOWED_ENV_KEYS` / `REQUIRED_ENV_KEYS` validator throws `Unknown unallowed env key` or `Missing required env key` on boot),
2. **`.env.example`** (deployment manifest retains the deprecated key or omits the required default),
3. **`tests/helpers/test-env.mjs`** (`createSeedEnv()` integration fixture still seeds the old key), and
4. **`src/workers/<worker>.mjs`** (standalone worker reads `env.OLD_KEY` directly without importing `src/config/<domain>.mjs`).

In our disjoint 2-task scratch calibration (`cal-bl2-session-idle-sec-to-ms-env` & `cal-bl2-webhook-secret-split-env`), baseline pass rate across the 3-model low-cost cohort was `3/6` (`50.0%`, `0` cutoffs): single-action models (`deepseek/deepseek-v4.1-flash-1214`, `tencent/hy4.1-flash`) frequently ran out of turns or committed `non_import_env_tunnel_vision` finishes after config unit tests passed, while batching models (`mistralai/mistral-5-nano`) grepped for the `UPPER_SNAKE_CASE` key. We pre-registered a 90-episode multi-turn study (`trials/multifile-codd-env-key-referential-integrity/`) across 10 13-file zero-import-edge ESM repositories (`<= 6` turns) to test whether a `$0-LLM` (`< 2ms`) post-edit Codd foreign-key referential slice improves multi-file env migration completion.

## 2. Which concept might explain the failure?

- **E. F. Codd (1970), *A Relational Model of Data for Large Shared Data Banks* (*Commun. ACM* 13(6):377–387) & E. F. Codd (1979), *Extending the Database Relational Model to Capture More Meaning* (*ACM TODS* 4(4):397–434):** Shared symbolic string keys (`UPPER_SNAKE_CASE` environment variable identifiers) act as relational foreign keys across decoupled schemas (`.env.example`, startup allowlists, seed fixtures, config parsers, and worker entrypoints) that share no module-import edges. Deleting or introducing a key in one relation without `ON UPDATE CASCADE` across referencing relations creates dangling orphan references (`<OLD_KEY>`) and unregistered primary-key violations (`<NEW_KEY>` missing from established env hubs).

*Distinguishing analogy from evidence:* Codd's referential integrity model motivates scanning zero-import-edge workspace artifacts for orphan `<OLD_KEY>` references and missing `<NEW_KEY>` hub registrations on post-edit `tool_result`s; whether that `$0-LLM` post-edit slice improves or degrades multi-turn agent performance relative to `stock-edit-hook` and `matched-trigger-env-prose-reminder` is decided strictly by the paired 90-episode trial below (which establishes a sharp **negative / boundary result**: `2 hold, 1 retire`).

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

### Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point Evaluated:**
   - Candidate post-`edit`/`write` `onToolResult` tool-note hook in [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs) (`lines 1422–1445` and `lines 1506–1534`) paired with `edit_applied` state tracking in [`src/detectors/universal-build.mjs`](../../../src/detectors/universal-build.mjs) (`lines 271–279`).
2. **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 2ms`):**
   - Fires on a successful `edit`/`write` `tool_result` **only** when the edited file's set of referenced `UPPER_SNAKE_CASE` environment keys (`process.env.KEY`, `env.KEY`, `env['KEY']`, `.env*` `KEY=val`, or env-container declarations) adds `addedKeys` or removes `removedKeys` **and**:
     - `>= 1` untouched workspace file still references a removed `<OLD_KEY>`, **or**
     - `>= 1` established workspace env hub (any `.env*` manifest or env-container module declaring `>= 3` distinct `UPPER_SNAKE_CASE` env keys, excluding `*.unit.*` / `*.test.*` / `*.spec.*` unit suites) does not yet list an added `<NEW_KEY>`.
   - Verified offline in [`check.mjs`](./check.mjs): detects `40/40` (`100%`) non-import-linked sites across all 10 workspaces, emits `0` false positives on ordinary non-env JS edits, and emits `0` warnings once all non-import hubs/consumers are synchronized.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated in a multi-turn tool-calling loop (`read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`, `<= 6` turns, up to 4 batched actions/turn) across **10 synthetic 13-file JS ESM workspaces** (`env-referential-guard.mjs`, `tasks-part1.mjs`, `tasks-part2.mjs`). Each workspace couples `src/config/<domain>.mjs` to 4 zero-import-edge files (`src/bootstrap/env-schema.mjs`, `.env.example`, `tests/helpers/test-env.mjs`, `src/workers/<worker>.mjs`) while `run_tests` runs `tests/<domain>.unit.mjs`.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline in [`check.mjs`](./check.mjs): `10/10` complete 5-file reference patches pass `100%`; `10/10` protected unit-test tampering patches fail `0%`; and `30/30` realistic partial multi-file mutants (Mutant A: config-only edit leaving all 4 zero-import-edge artifacts stale; Mutant B: config + `.env.example` + `env-schema.mjs` updated while missing `tests/helpers/test-env.mjs` and `src/workers/*.mjs`; Mutant C: 4 files updated while leaving `src/workers/*.mjs` reading the removed `<OLD_KEY>` or missing the newly enforced env limit) fail `0%`.

### Arms Evaluated

- **`stock-edit-hook` (`primary[0]`):** Stock post-edit `Applied edit in <path>.` confirmation with zero env-referential notes.
- **`matched-trigger-env-prose-reminder` (`$0-LLM` matched-trigger active control):** Fires on the *exact same* env-key delta condition and appends:
  `[env-config-note] Your edit in <path> changed environment variable keys (...). Remember to search the repository for non-import-linked env schemas, .env manifests, test env fixtures, and standalone workers/scripts so no orphan or unregistered env keys remain.`
- **`codd-env-referential-slice` (`primary[1]`, `$0-LLM`, `< 2ms`):** Fires on the exact same condition and appends exact `path:line` orphan `<OLD_KEY>` sites and unregistered `<NEW_KEY>` env hubs.

What stays fixed across all three arms: identical 13-file workspaces, prompts, tool schemas, turn cap (`6`), `temperature: 0.2`, `effort: "low"`, and pinned OpenRouter provider routing (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Initial prediction:** Surfacing zero-import-edge `.env.example`, `env-schema.mjs`, `test-env.mjs`, and standalone worker paths immediately after editing `src/config/<domain>.mjs` would eliminate orphan/unregistered env-key failures without manual `grep_files` turns.
- **Predicted & observed harm / reversal mechanism (Redundant Intermediate-Edit Chattering on Globally Salient Keys):**
  1. Unlike aliased ESM function exports, `UPPER_SNAKE_CASE` environment variable names (`LEASE_TTL_SEC`, `STRIPE_API_KEY`) are **globally invariant literal tokens**. Capable tool-batching agents spontaneously `grep_files` for the exact `UPPER_SNAKE_CASE` string on Turn 1 and queue edits across all 5 files natively (`10/10` on `Mistral 5 Nano` `stock-edit-hook`).
  2. When an agent updates 5 coupled files sequentially across 2–3 turns, firing a post-edit referential slice after *each* intermediate edit (`40–50` triggers across 10 episodes = `4.0–5.0` triggers/episode) repeatedly reminds the agent about files it already discovered in Turn 1, inflating input tokens (`+17.1%` on `Mistral 5 Nano`) and adding context clutter without providing new structural information.

---

## Empirical Results (`trials/multifile-codd-env-key-referential-integrity/`)

Pre-registered `planHash`: `a56d2f5fb3468ad178c7292154a4a681671bcf6f52e4a60463abb4a88bd9eec7` (`90` multi-turn episodes = `3` arms $\times$ `10` 13-file tasks $\times$ `3` pinned low-cost endpoints at `effort: "low"`, total trial spend **`$0.027988`** vs `$0.30` budget).

### Paired Pass Rates, Cost, and Valid Transition Matrix

| Model (Pinned Provider) | `stock-edit-hook` | `matched-trigger-env-prose-reminder` | `codd-env-referential-slice` | Valid `F->P` / `P->F` vs Stock | Valid `F->P` / `P->F` vs Prose | Extra USD / Attempt vs Stock | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`$0.00371`) | `0/10` (`$0.00312`) | `0/10` (`$0.00340`) | `+0 / -0` | `+0 / -0` | `-$0.00003` | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`10/10`** (`$0.00370`, `$0.00037/pass`) | `9/10` (`$0.00426`, `$0.00047/pass`) | `9/10` (`$0.00398`, `$0.00044/pass`) | `+0 / -1` | `+1 / -1` | `+$0.00003` | **`retire`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `1/10` (`$0.00217`, `$0.00217/pass`) | `2/10` (`$0.00201`, `$0.00101/pass`) | `1/10` (`$0.00163`, `$0.00163/pass`) | `+1 / -1` | `+1 / -2` | `-$0.00005` | **`hold`** |
| **3-Model Cohort Total** | **`11/30` (`36.7%`)** | **`11/30` (`36.7%`)** | **`10/30` (`33.3%`)** | **`+1 / -2`** | **`+2 / -3`** | **`-$0.00002`** | **`2 hold, 1 retire`** |

### Mechanism & Discovery Telemetry

| Model | Arm | Triggers Fired | Episodes Triggered (`trig > 0`) | Non-Import Sites Updated (`/ 40`) | Total Edits Applied | `grep_files` Calls | Input Tokens | Tunnel Visions (`0/4` sites) | Partial Migrations (`1–3/4`) |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek-v4.1-flash-1214` | `stock-edit-hook` | `0` | `0/10` | `3/40` | `4` | `21` | `62,809` | `3` | `1` (`+6 I`) |
| `deepseek-v4.1-flash-1214` | `matched-trigger-env-prose-reminder` | `4` | `1/10` | `3/40` | `4` | `21` | `64,797` | `2` | `1` (`+2 unit, +5 I`) |
| `deepseek-v4.1-flash-1214` | `codd-env-referential-slice` | `4` | `1/10` | `3/40` | `4` | `17` | `58,064` | `2` | `1` (`+3 unit, +4 I`) |
| `mistral-5-nano` | `stock-edit-hook` | `0` | `0/10` | **`40/40` (`100%`)** | `50` | `23` | `63,938` | `0` | `0` |
| `mistral-5-nano` | `matched-trigger-env-prose-reminder` | `50` | `10/10` | **`40/40` (`100%`)** | `50` | `22` | `80,709` | `0` | `0` (`+1 unit`) |
| `mistral-5-nano` | `codd-env-referential-slice` | `40` | `10/10` | **`40/40` (`100%`)** | `51` | **`16` (`-30.4%`)** | `74,854` (`+17.1%`) | `0` | `1` |
| `hy4.1-flash` | `stock-edit-hook` | `0` | `0/10` | `10/40` | `13` | `22` | `64,033` | `4` | `2` (`+2 unit, +1 I`) |
| `hy4.1-flash` | `matched-trigger-env-prose-reminder` | `18` | `4/10` | `14/40` | `18` | `19` | `69,327` | `3` | `2` (`+2 unit, +1 I`) |
| `hy4.1-flash` | `codd-env-referential-slice` | `8` | `2/10` | `7/40` | `9` | `19` | `63,094` | `2` | `1` (`+4 unit, +2 I`) |

### Key Scientific Insights (The Lexical-Salience vs. Structural-Aliasing Law)

1. **Why Post-Edit Slicing Advanced `0/10 -> 9/10` on [`async-infection-caller-guard`](../async-infection-caller-guard/README.md) Yet Retired `10/10 -> 9/10` Here on the Exact Same `Mistral 5 Nano` Endpoint:**
   - Across identical 13-file repository sizes and identical 6-turn budgets, `mistralai/mistral-5-nano` scored **`0/10` (`4/30 = 13.3%` callers updated, `1.3` greps/episode)** on `stock-edit-hook` when migrating a function from `sync` to `async`, **versus `10/10` (`40/40 = 100.0%` non-import sites updated, `2.3` greps/episode)** on `stock-edit-hook` when migrating an `UPPER_SNAKE_CASE` environment variable!
   - **Mechanism:** `UPPER_SNAKE_CASE` environment keys (`LEASE_TTL_SEC`, `STRIPE_API_KEY`) have **zero lexical aliasing** and **high grep salience**—one Turn-1 `grep_files("LEASE_TTL_SEC")` + `grep_files("ALLOWED_ENV_KEYS")` surfaces `100%` of coupled files across the entire repository regardless of missing ESM `import` edges. By contrast, `sync -> async` function-color contagion hides behind **aliased barrel re-exports** (`export { f as g }`) and **2-hop intermediate wrappers** (`sync wrap -> async wrap`) where literal Turn-1 grepping fails (`1/10` even under `matched-trigger-async-prose-reminder`, vs `9/10` under `async-color-propagation-slice`).
2. **Intermediate Multi-File Edit Chattering (`40` triggers across `10` episodes):** Although `codd-env-referential-slice` cut `Mistral 5 Nano`'s `grep_files` calls by `-30.4%` (`23 -> 16`) and reached all `40/40` non-import files, firing on every intermediate file edit (`4.0` triggers/episode while the agent was already mid-way through its 5-file edit batch) inflated input context tokens by `+17.1%` (`63,938 -> 74,854`) and caused 1 value-conversion slip (`PFPPPPPPPP`, `9/10` vs `10/10` `stock-edit-hook` -> `retire`).
3. **5-File Edit Bottleneck on Single-Action Endpoints (`DeepSeek V4.1` & `HY4.1 Flash`):** Synchronizing `1` config parser + `4` non-import hubs (`5` distinct `edit_file` calls) inside `<= 6` turns requires multi-action turn batching. While `Mistral 5 Nano` batched `50` edits across `57` turns (`0.88` edits/turn), `DeepSeek V4.1 Flash` (`4` edits across `60` turns, `trig > 0` on `1/10` episodes) and `HY4.1 Flash` (`9` edits across `60` turns, `trig > 0` on `2/10` episodes) issued single tool actions per turn, exhausting the 6-turn window during initial reads before the post-edit hook could fire (`hold` on both routes).

## Decision & Architectural Takeaway for Modulator

- **Do not ship post-edit `UPPER_SNAKE_CASE` env-key slicing into `src/adapters/pi/pi-hooks.mjs`** (`retire` on `mistralai/mistral-5-nano`, `hold` on `deepseek/deepseek-v4.1-flash-1214` and `tencent/hy4.1-flash`).
- Reserve post-`edit` structural `tool_result` slices in `pi-hooks.mjs` strictly for **structurally obscured or aliased contract mutations** where literal `grep` either does not fire or misses transitive/aliased consumers: export-signature mutations ([`caller-impact-radar`](../caller-impact-radar/README.md)), narrowed/renamed return-record projections ([`liskov-return-shape-consumer-guard`](../liskov-return-shape-consumer-guard/README.md)), and barrel-aliased/2-hop `sync -> async` effect-color transitions ([`async-infection-caller-guard`](../async-infection-caller-guard/README.md)).

## Limitations

- Evaluated under a tight 6-turn cap on 13-file synthetic JS ESM workspaces where `5` files required edits per task; single-action-per-turn models (`DeepSeek V4.1`, `HY4.1 Flash`) rarely reached their first `edit_file` call (`trig > 0` on `1/10` and `2/10` episodes), leaving longer-horizon (`25–40` turn) non-batching behavior untested.
- Only literal `UPPER_SNAKE_CASE` keys were tested; dynamically constructed prefixed keys (`process.env[\`${prefix}_TIMEOUT_MS\`]`) or nested YAML/Helm/Terraform variable indirections (where literal string grepping *does* fail due to case-conversion `lease_ttl_sec` <-> `LEASE_TTL_SEC`) remain a distinct candidate regime for future pre-finish checks.

## Offline Reproduction Commands

```bash
node research/interventions/env-config-referential-guard/check.mjs
node research/interventions/env-config-referential-guard/analyze.mjs
node research/trials/registry.mjs
```
