# Second-Look Zero-Import Seam Interface Cone

## 1. What failure did you observe, and where is the evidence?

In `src/harness/second-look.mjs` (`extractInterfaceCone`, lines 173–478; `buildSecondLookPrompt`, lines 501–545), `modulator-harness build --second-look` invokes a **tool-less** second-look request (`no read`, `no grep`) right after local checks pass. Because the tool-less reviewer cannot open files, `<interface_cone>` (`CONE_MAX_LINES = 55`) is its **only visibility** into untouched workspace modules outside `<change>`.

Even after PR `#686`'s `export const` and 2-hop ESM barrel upgrade, shipped `extractInterfaceCone` traverses **only ESM/CJS `import` and `require` edges**. Whenever `<change>` modifies:
1. an `EventEmitter` or domain event-bus publisher (`bus.emit(TOPICS.X, payload)` / `bus.publishAsync(...)`),
2. a parameterized server HTTP route (`'/v1/tenants/:tenantId/endpoints/:endpointId/rotate-secret'`, status code, query/body parameter, or JSON response envelope), or
3. a `node:sqlite` SQL table schema or table writer (`CREATE TABLE` / `ALTER TABLE` / `INSERT INTO`),

the untouched workspace subscribers (`src/subscribers/*.mjs`), decoupled SDK/BFF HTTP clients (`` `/v1/tenants/${tenantId}/endpoints/${endpointId}/rotate-secret` `` in `packages/sdk/*.mjs` and `services/bff/*.mjs`), and sibling SQL `SELECT *` / `INSERT` reporting and audit modules (`src/reports/*.mjs`, `src/audits/*.mjs`) share **zero ESM `import` edges** with `<change>`. As verified deterministically in `check.mjs`, shipped `extractInterfaceCone` emits **`0` consumer lines (`0/19 = 0%` visibility)** across all 10 14-file repositories.

Empirically, in `trials/multifile-second-look-zero-import-seams/` (`90` paired two-stage `Tool-Less Second-Look -> Conditional Multi-Turn Builder Repair` pipelines across `10` 14-file Node.js v24 ESM repositories):
- Under `stock-import-only-second-look-cone`, pooled pass rate was **`13/30` (`43.3%`)**, rescuing only **`4/21` (`19.0%`)** zero-import cross-file defects (`0/7` on `mistralai/mistral-5-nano`, `2/7` on `deepseek/deepseek-v4.1-flash-1214`, and `2/7` on `tencent/hy4.1-flash`).
- Adding an explicit zero-import seam warning rubric to the prompt without disk slicing (`second-look-zero-import-checklist-prompt`, active control) left pooled accuracy completely flat at **`13/30` (`43.3%`; `5/21 = 23.8%` defects)** — proving the bottleneck is missing consumer observability rather than lack of reviewer caution.

## 2. Which concept might explain the failure?

- **Mark Weiser (1981), ["Program Slicing"](https://doi.org/10.1109/TSE.1984.5010248), *ICSE / IEEE Transactions on Software Engineering* SE-10(4):352–357** — Static dependence graphs truncated at explicit module-import edges miss implicit def-use dataflow mediated by shared channels, network URIs, and relational tables.
- **Patrick Th. Eugster, Pascal A. Felber, Rachid Guerraoui & Anne-Marie Kermarrec (2003), ["The Many Faces of Publish/Subscribe"](https://doi.org/10.1145/857076.857078), *ACM Computing Surveys* 35(2):114–131** — Publish/subscribe architectures deliberately enforce *space decoupling* (publishers and subscribers hold no references or imports to one another), coupling solely through canonical topic identifiers and event payload schemas.
- **Roy T. Fielding (2000), [*Architectural Styles and the Design of Network-based Software Architectures*](https://ics.uci.edu/~fielding/pubs/dissertation/rest_arch_style.htm), UC Irvine PhD Dissertation, Ch. 5** & **Edgar F. Codd (1970), ["A Relational Model of Data for Large Shared Data Banks"](https://doi.org/10.1145/362384.362685), *Communications of the ACM* 13(6):377–387** — Uniform HTTP URI templates (`:param` $\leftrightarrow$ `` `${id}` ``) and relational table schemas decouple producers from SDK/BFF and reporting consumers at the module graph while tightly coupling wire envelopes and column projections.
- *Analogy vs. evidence:* Architectural decoupling theory predicts why import-only cones emit `0` lines for pub/sub, HTTP, and SQL consumers; the paired `90`-episode trial below provides direct causal evidence isolating disk seam slicing against both stock `extractInterfaceCone` and an active zero-import checklist prompt.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`seam-cone.mjs` extending `extractInterfaceCone` in `src/harness/second-look.mjs`):** At the post-self-check `finish()` boundary (`src/harness/session.mjs` $\to$ `runSecondLook()`), strictly within the **exact same `CONE_MAX_LINES = 55` budget** and using `$0-LLM` (`0.53ms` max median slice time):
  1. `stock-import-only-second-look-cone` (`primary[0]`): calls literal shipped `extractInterfaceCone(cwd, diff, { maxLines: 55 })`, `buildSecondLookPrompt`, `parseSecondLookPicks`, and `formatSecondLookMessage` imported directly from `src/harness/second-look.mjs`.
  2. `second-look-zero-import-checklist-prompt` (active control): calls shipped `extractInterfaceCone(cwd, diff, { maxLines: 55 })` and injects an explicit rubric paragraph into `buildSecondLookPrompt` warning the reviewer to audit `<change>` for decoupled pub/sub topic/payload drift, parameterized HTTP route/status/envelope drift, and SQLite table/column drift.
  3. `unified-zero-import-seam-cone` (`primary[1]`): pairs literal shipped `buildSecondLookPrompt` (zero extra rubric prose) with `extractUnifiedZeroImportSeamCone(cwd, diff, { maxLines: 55 })`, augmenting shipped ESM import/barrel/`const` blocks with three zero-import seam slices:
     - **Pub/Sub Seam:** resolves symbolic (`TOPICS.X`) and literal `.emit` / `.emitAsync` / `.publish` / `.publishAsync` topics to canonical names (including version-stem matching) and slices untouched `.on` / `.subscribe` listener registrations and payload destructuring lines.
     - **HTTP URI-Template Seam:** normalizes `:param`, `{param}`, and `${expr}` path segments to `*` across server routes (`GET/POST/... /v1/*/...`) and slices untouched `fetch` / `httpClient` / SDK / BFF caller status and body projections (including multi-line wrapped calls).
     - **SQL Table Seam:** extracts modified `CREATE TABLE` / `ALTER TABLE` / `INSERT INTO` / `UPDATE` table names and slices untouched `SELECT` / `INSERT` queries plus `row.<col>` projections.
- **What stays fixed:** Identical `CONE_MAX_LINES = 55` cap, identical 14-file Node.js v24 ESM workspaces (all passing `test/unit.test.mjs` pre-second-look), identical pinned OpenRouter endpoints (`allow_fallbacks: false`, `reasoning: { effort: 'low' }`, `temperature: 0.2`), identical shipped `parseSecondLookPicks` / `formatSecondLookMessage`, and identical conditional `<= 7`-turn multi-turn builder repair loop whenever `picks.length > 0`.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `unified-zero-import-seam-cone` substantially increases cross-file defect rescue across all three zero-import seam families (`pubsub`, `http`, `sql`) relative to both `stock-import-only-second-look-cone` and `second-look-zero-import-checklist-prompt`, lowering total cost per pass without degrading clean-build pass rates.
- **Nearby harm / reversal regime:**
  1. **Cone Budget Contention on Dense Multi-Seam Diffs:** Inside a fixed `55`-line budget, slicing high-fanout generic table or event names (e.g., an `audit_logs` table queried by 25 files) could crowd out direct 1-hop ESM callers unless fair block reservation (`<= 52%` seam reserve + round-robin line packing in `packBlocksFairly`) is enforced.
  2. **Dynamic String Concatenation / External Repo Consumers:** Computed topic prefixes (`bus.emit(prefix + ':settled')`), ORM query builders without table identifiers, or SDKs living in separate git repositories cannot be discovered by local workspace scanning, where an abstaining reviewer could mistake `<interface_cone>` for exhaustive.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/harness/second-look.mjs` inside `extractInterfaceCone(cwd, diff, { maxLines = CONE_MAX_LINES })` (lines 173–478): invoke `extractZeroImportSeamBlocksFromMap(fileMap, diff, alreadySurfacedCallers)` on the already-loaded `fileMap` (zero extra disk reads, `0.53ms` max median CPU time; include `.sql` in `RE_CONE_SOURCE`) and merge `seamBlocks`, `realCallerBlocks`, and `depSectionLines` via `packBlocksFairly` within `CONE_MAX_LINES = 55`. Zero prompt or session loop changes required.
2. **100% Repo-Agnostic Observable Trigger:**
   - Triggered deterministically at `runSecondLook()` whenever `git diff HEAD` modifies JS/TS/SQL files containing `.emit`/`.publish` calls, server HTTP route patterns, or SQL `CREATE`/`ALTER`/`INSERT`/`UPDATE` statements. Returns byte-identical output to shipped `extractInterfaceCone` when `seamBlocks.length === 0`.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across **10 self-contained 14-file Node.js v24 ESM repositories** (`12` `.mjs` source modules + `package.json` + immutable `test/unit.test.mjs`, using built-in `node:sqlite` `DatabaseSync` on SQL tasks): `7` multi-file diffs passing local unit tests while harboring a zero-import cross-file defect (`3` pub/sub, `2` HTTP `:param` $\leftrightarrow$ SDK/BFF, `2` `node:sqlite` SQL column/schema splits) plus `3` `100%`-clean multi-file diffs across pub/sub, HTTP, and SQL seams (`90` live two-stage episodes total, disjoint from scratch calibration domains `maritime/laytime` and `podcast/scte35`).
4. **3-Mutant & Open-DOF Supervaluation Grader Audit (`check.mjs`):**
   - `check.mjs` verifies offline that `0` ESM import edges exist between `<change>` and all `19` decoupled consumer files, shipped `extractInterfaceCone` surfaces `0/19` decoupled consumers while `extractUnifiedZeroImportSeamCone` surfaces `19/19` within `<= 55` lines in `< 3ms` (`0.53ms` max median), `10/10` multi-file `referencePatches` pass `100%`, `10/10` distinct open-DOF multi-file `altValidPatches` pass `100%`, test tampering fails `0%`, and **`30/30` multi-file `mutantPatches`** fail `0%`.

---

## Trial Results: `trials/multifile-second-look-zero-import-seams/`

- **Design:** Prospective paired 3-arm two-stage study (`10` 14-file Node.js v24 ESM repositories $\times$ `3` arms $\times$ `3` pinned OpenRouter endpoints = `90` episodes; frozen `planHash = 142b28f6aa1c5cc2f99886d748d10f87dcbd8a4118ec21b293aa13794e2394f6`).
- **Disjoint 2-Task Scratch Calibration (Pre-Freeze):** `2/6` (`33.3%`) stock baseline (`0` cutoffs, `$0.00742` calibration spend).
- **Prospective Spend:** **`$0.150325`** across all `90` two-stage episodes (`budgetUsd = $0.22`).

### Paired Per-Model Scorecard

| Model (Pinned Provider) | Arm | Overall Pass | Zero-Import Defects (`7`) | Seam Breakdown (`PubSub 3 / HTTP 2 / SQL 2`) | Clean Diffs (`3`) & False Alarms | Total USD | Cost / Pass | Mean Latency | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `stock-import-only-second-look-cone` | `5/10` | `2/7` | `0/3` / `0/2` / `2/2` | `3/3` (`2/3` FA) | `$0.015522` | `$0.00310` | `55.39s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `second-look-zero-import-checklist-prompt` | `4/10` | `2/7` | `0/3` / `1/2` / `1/2` | `2/3` (`1/3` FA, `1` cutoff) | `$0.014677` | `$0.00367` | `53.96s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | **`unified-zero-import-seam-cone`** | **`8/10` (`+4/-1`)** | **`6/7` (`3.0x` stock)** | **`2/3` / `2/2` / `2/2`** | **`2/3` (`1/3` FA, `1` cutoff)** | **`$0.014708`** | **`$0.00184` (`-40.6%`)** | **`52.66s`** | **`advance`** |
| `mistralai/mistral-5-nano` (`Mistral`) | `stock-import-only-second-look-cone` | `3/10` | `0/7` | `0/3` / `0/2` / `0/2` | `3/3` (`3/3` FA) | `$0.015072` | `$0.00502` | `28.65s` | — |
| `mistralai/mistral-5-nano` (`Mistral`) | `second-look-zero-import-checklist-prompt` | `5/10` | `2/7` | `1/3` / `1/2` / `0/2` | `3/3` (`2/3` FA) | `$0.013614` | `$0.00272` | `52.43s` | — |
| `mistralai/mistral-5-nano` (`Mistral`) | **`unified-zero-import-seam-cone`** | **`7/10` (`+3/-0` valid)** | **`4/7` (`0 -> 4/7`)** | **`2/3` / `2/2` / `0/2`** | **`3/3` (`3/3` FA)** | **`$0.014088`** | **`$0.00201` (`-60.0%`)** | **`36.13s`** | **`advance`** |
| `tencent/hy4.1-flash` (`Tencent`) | `stock-import-only-second-look-cone` | `5/10` | `2/7` | `1/3` / `1/2` / `0/2` | `3/3` (`2/3` FA) | `$0.022921` | `$0.00458` | `104.19s` | — |
| `tencent/hy4.1-flash` (`Tencent`) | `second-look-zero-import-checklist-prompt` | `4/10` | `1/7` | `1/3` / `0/2` / `0/2` | `3/3` (`3/3` FA) | `$0.020447` | `$0.00511` | `90.51s` | — |
| `tencent/hy4.1-flash` (`Tencent`) | **`unified-zero-import-seam-cone`** | **`8/10` (`+3/-1` valid)** | **`6/7` (`3.0x` stock)** | **`2/3` / `2/2` / `2/2`** | **`2/3` (`1/3` FA, `1` cutoff)** | **`$0.019276`** | **`$0.00241` (`-47.4%`)** | **`84.77s`** | **`advance`** |
| **Pooled Cohort (`30` episodes / arm)** | `stock-import-only-second-look-cone` | `13/30` (`43.3%`) | `4/21` (`19.0%`) | `1/9` / `1/6` / `2/6` | `9/9` (`7/9` FA) | `$0.053515` | `$0.00412` | `62.74s` | — |
| **Pooled Cohort (`30` episodes / arm)** | `second-look-zero-import-checklist-prompt` | `13/30` (`43.3%`) | `5/21` (`23.8%`) | `2/9` / `2/6` / `1/6` | `8/9` (`6/9` FA) | `$0.048738` | `$0.00375` | `65.63s` | — |
| **Pooled Cohort (`30` episodes / arm)** | **`unified-zero-import-seam-cone`** | **`23/30` (`76.7%`)** | **`16/21` (`76.2%`)** | **`6/9` / `6/6` / `4/6`** | **`7/9` (`5/9` FA)** | **`$0.048072`** | **`$0.00209` (`-49.3%`)** | **`57.85s`** | **`3/3 advance`** |

### Key Scientific & Runtime Insights

1. **Triple `ADVANCE` (`3/3` Models) & `4.0x` Zero-Import Defect Rescue (`4/21 -> 16/21`) at `-49.3%` Cost per Pass:**
   - Every single model met all pre-registered `plan.criteria` thresholds (`status === 'promising'`) and strictly outperformed **both** `stock-import-only-second-look-cone` and `second-look-zero-import-checklist-prompt`: `deepseek/deepseek-v4.1-flash-1214` jumped from `5/10` (stock) and `4/10` (checklist) to **`8/10`** (`$0.00310 -> $0.00184`/pass); `mistralai/mistral-5-nano` jumped from `3/10` (stock, `0/7` defects!) and `5/10` (checklist) to **`7/10`** (`$0.00502 -> $0.00201`/pass, `-60.0%`); and `tencent/hy4.1-flash` jumped from `5/10` (stock) and `4/10` (checklist) to **`8/10`** (`$0.00458 -> $0.00241`/pass, `-47.4%`).
2. **Observability vs. Prompt Caution (`100%` Rescue Across Decoupled HTTP Routes: `1/6 -> 6/6`):**
   - On parameterized `:param` $\leftrightarrow$ `` `${id}` `` HTTP routes (`multi-tenant-webhook-rotation-api` and `customs-tariff-drawback-claim-api`), stock `extractInterfaceCone` rescued **`1/6` (`16.7%`)** and the active checklist prompt rescued **`2/6` (`33.3%`)**, because neither could see `packages/sdk/*.mjs` requiring HTTP `202` + `body.rotation.primarySecret` or query param `shippedOn` + `body.quote`. Slicing the normalized URI-template consumers into `<interface_cone>` lifted HTTP seam rescue to **`6/6` (`100.0%`)** across all three models.
3. **Pub/Sub (`1/9 -> 6/9`) and `node:sqlite` SQL Table Seams (`2/6 -> 4/6`):**
   - Pub/sub defect rescue rose `6x` (`1/9 -> 6/9`), though `sepa-instant-credit-settlement-bus` (which simultaneously combined a versioned topic mismatch, payload key rename, and `sync emit` vs `async emitAsync` macrotask listener mismatch) remained unfixed on all three models within 7 builder turns. On `node:sqlite` SQL tasks, `deepseek` and `hy4.1-flash` both reached `2/2` under `unified-zero-import-seam-cone` (up from `0/2` on `hy4.1-flash` under both stock and checklist arms).

## Limitations & Next Steps

- **Stage-1 Output Length on Verbose Clean HTTP Diffs:** Two `clean-aviation-notam-slot-allocation-api` Stage-1 calls (`1` on DeepSeek, `1` on HY4.1) hit `12,288`-token reasoning cutoffs while auditing the multi-bucket spillover diff; production `runSecondLook` already sets model-appropriate token ceilings and treats skipped/cutoff reviews as non-blocking (`0` builder turns, leaving the clean workspace untouched).
- **Dynamic Dispatch & External Consumers:** Computed topic strings, ORM query builders without SQL table tokens, and cross-repository SDK consumers remain outside local static seam slicing.

## Offline Reproduction & Verification

```bash
node research/interventions/second-look-zero-import-seam-cone/check.mjs
node research/interventions/second-look-zero-import-seam-cone/analyze.mjs
node research/trials/registry.mjs
```
