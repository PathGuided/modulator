# Env-Config Referential Guard (Codd Foreign-Key Integrity Across Non-Import-Linked Configuration Schemas)

## 1. What failure did you observe, and where is the evidence?

Import-graph impact radars ([`caller-impact-radar`](../caller-impact-radar/README.md), [`liskov-return-shape-consumer-guard`](../liskov-return-shape-consumer-guard/README.md), and [`async-infection-caller-guard`](../async-infection-caller-guard/README.md)) rely on static ESM `import` / `export` edges to locate downstream callers. However, environment-variable contracts (`process.env.FOO`, `env['FOO']`, `.env.example`, startup allowlist/required-key schemas, test seed helpers, and independent CLI/worker entrypoints) couple files across a repository with **zero ESM `import` edges** between them.

When an agent renames, splits, or adds an environment variable in a domain config module `src/config/<domain>.mjs` (for example, migrating `LEASE_TTL_SEC` -> `LEASE_TTL_MS`, splitting `STRIPE_API_KEY` -> `STRIPE_BILLING_KEY` + `STRIPE_CONNECT_KEY`, or adding `UPLOAD_BATCH_MAX_BYTES`), unit tests for `src/config/<domain>.mjs` pass synthetic env dictionaries directly (`parseLeaseConfig({ LEASE_TTL_MS: '45000' })`) and turn `100%` green even if four zero-import-edge sibling artifacts remain stale:
1. **`src/bootstrap/env-schema.mjs`** (strict startup `ALLOWED_ENV_KEYS` / `REQUIRED_ENV_KEYS` validator throws `Unknown unallowed env key` or `Missing required env key` on boot),
2. **`.env.example`** (deployment manifest retains the deprecated key or omits the required default),
3. **`tests/helpers/test-env.mjs`** (`createSeedEnv()` integration fixture still seeds the old key), and
4. **`src/workers/<worker>.mjs`** (standalone worker reads `env.OLD_KEY` directly without importing `src/config/<domain>.mjs`).

A separate two-task calibration (`cal-bl2-session-idle-sec-to-ms-env` and `cal-bl2-webhook-secret-split-env`) recorded three baseline passes in six episodes. The registered trial compares three policies over ten new workspaces and three models, with up to six turns per episode.

## 2. Which concept might explain the failure?

- **E. F. Codd (1970), *A Relational Model of Data for Large Shared Data Banks* (*Commun. ACM* 13(6):377–387) & E. F. Codd (1979), *Extending the Database Relational Model to Capture More Meaning* (*ACM TODS* 4(4):397–434):** Shared symbolic string keys (`UPPER_SNAKE_CASE` environment variable identifiers) act as relational foreign keys across decoupled schemas (`.env.example`, startup allowlists, seed fixtures, config parsers, and worker entrypoints) that share no module-import edges. Deleting or introducing a key in one relation without `ON UPDATE CASCADE` across referencing relations creates dangling orphan references (`<OLD_KEY>`) and unregistered primary-key violations (`<NEW_KEY>` missing from established env hubs).

The analogy motivates a search for stale references across files. The trial compares the complete note policies, including when each one stays silent.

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
4. **Grader checks**
   - [`check.mjs`](./check.mjs) accepts all ten reference patches and rejects protected test changes and 30 partial migrations. It also restores the original loader, restores the old schema and seed together, and adds obsolete manifest keys to otherwise complete patches. Each of those changes must fail on all ten tasks.

### Arms Evaluated

- **`stock-edit-hook` (`primary[0]`):** Stock post-edit `Applied edit in <path>.` confirmation with zero env-referential notes.
- `matched-trigger-env-prose-reminder` advises a repository search whenever an edit adds or removes a detected environment key.
- `codd-env-referential-slice` also requires a remaining orphan or missing registration. It points to the affected files. An edit that resolves the last discrepancy can therefore trigger prose while the slice stays silent.

What stays fixed across all three arms: identical 13-file workspaces, prompts, tool schemas, turn cap (`6`), `temperature: 0.2`, `effort: "low"`, and pinned OpenRouter provider routing (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Initial prediction:** Surfacing zero-import-edge `.env.example`, `env-schema.mjs`, `test-env.mjs`, and standalone worker paths immediately after editing `src/config/<domain>.mjs` would eliminate orphan/unregistered env-key failures without manual `grep_files` turns.
- **Possible cost.** Literal environment keys are easy to search. Repeated notes during a multi-file edit may repeat information already found by grep. The observations record aggregate counts without the search queries or their order.

---

## Empirical Results (`trials/multifile-codd-env-key-referential-integrity/`)

Pre-registered `planHash`: `a56d2f5fb3468ad178c7292154a4a681671bcf6f52e4a60463abb4a88bd9eec7` (`90` multi-turn episodes = `3` arms $\times$ `10` 13-file tasks $\times$ `3` pinned low-cost endpoints at `effort: "low"`, total trial spend **`$0.027988`** vs `$0.30` budget).

**Scope of the scores.** The original grader accepted unchanged loaders on all five numeric migrations because the expected values matched the old defaults. It could also accept an old seed paired with an old schema, or a manifest retaining a retired key. All 16 failures labeled `non_import_env_tunnel_vision` had zero edits, so that label cannot establish that the model stopped after a successful config change.

The observations record 535 calls and the episode grades but omit the final workspaces. `analyze.mjs` reproduces the original marks and decisions. Their sensitivity to the grading gaps is unknown. The current grader probes nondefault values, checks migrated keys in both the seed and the example, and runs the example through the boot validator.

### Paired Pass Rates, Cost, and Valid Transition Matrix

| Model (Pinned Provider) | `stock-edit-hook` | `matched-trigger-env-prose-reminder` | `codd-env-referential-slice` | Valid `F->P` / `P->F` vs Stock | Valid `F->P` / `P->F` vs Prose | Extra USD / Attempt vs Stock | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`$0.00371`) | `0/10` (`$0.00312`) | `0/10` (`$0.00340`) | `+0 / -0` | `+0 / -0` | `-$0.00003` | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`10/10`** (`$0.00370`, `$0.00037/pass`) | `9/10` (`$0.00426`, `$0.00047/pass`) | `9/10` (`$0.00398`, `$0.00044/pass`) | `+0 / -1` | `+1 / -1` | `+$0.00003` | **`retire`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `1/10` (`$0.00217`, `$0.00217/pass`) | `2/10` (`$0.00201`, `$0.00101/pass`) | `1/10` (`$0.00163`, `$0.00163/pass`) | `+1 / -1` | `+1 / -2` | `-$0.00005` | **`hold`** |
| **3-Model Cohort Total** | **`11/30` (`36.7%`)** | **`11/30` (`36.7%`)** | **`10/30` (`33.3%`)** | **`+1 / -2`** | **`+2 / -3`** | **`-$0.00002`** | **`2 hold, 1 retire`** |

### Mechanism & Discovery Telemetry

| Model | Arm | Triggers Fired | Episodes Triggered (`trig > 0`) | Non-Import Sites Updated (`/ 40`) | Total Edits Applied | `grep_files` Calls | Input Tokens | Recorded tunnel vision | Recorded partial migration |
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

### Interpreting the results

Mistral 5 Nano earned 10/10 stock passes on these tasks and 0/10 on the [async caller tasks](../async-infection-caller-guard/README.md). Literal keys may be easier to find than aliased imports. The task sets and graders differ, so this comparison cannot isolate the effect of aliasing.

The environment slice used 74,854 input tokens versus 63,938 for stock (+17.1%) and recorded 16 grep calls versus 23. It fired 40 times, compared with 50 prose reminders. The two arms vary in both note content and frequency. The only Mistral slice failure was the JWT key split. All four coupled files were touched. The recorded `partial_env_referential_migration` label does not identify the underlying mistake.

## Decision & Architectural Takeaway for Modulator

- **Do not ship post-edit `UPPER_SNAKE_CASE` env-key slicing into `src/adapters/pi/pi-hooks.mjs`** (`retire` on `mistralai/mistral-5-nano`, `hold` on `deepseek/deepseek-v4.1-flash-1214` and `tencent/hy4.1-flash`).
- Compare both policies on fresh tasks with the corrected grader before drawing conclusions about other contract changes.

## Limitations

- DeepSeek V4.1 Flash and HY4.1 Flash recorded zero edits in nine and eight of ten slice episodes respectively. The six-turn cap may have limited exposure to the notes. Some episodes on both routes recorded more edits and greps combined than turns, which rules out a strict one-action limit.
- Only literal `UPPER_SNAKE_CASE` keys were tested; dynamically constructed prefixed keys (`process.env[\`${prefix}_TIMEOUT_MS\`]`) or nested YAML/Helm/Terraform variable indirections (where literal string grepping *does* fail due to case-conversion `lease_ttl_sec` <-> `LEASE_TTL_SEC`) remain a distinct candidate regime for future pre-finish checks.

## Offline Reproduction Commands

```bash
node research/interventions/env-config-referential-guard/check.mjs
node research/interventions/env-config-referential-guard/analyze.mjs
node research/trials/registry.mjs
```
