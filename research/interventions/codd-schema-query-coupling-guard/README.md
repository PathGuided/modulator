# Codd Schema-Query Coupling Guard

## 1. What failure did you observe, and where is the evidence?

In multi-file SQL-backed services, modifying a table definition in `CREATE TABLE` or `ALTER TABLE` while keeping primary service CRUD unit tests green regularly leaves secondary operational writers and analytics readers broken across untouched repository files:

1. **Mode A — Added `NOT NULL` (no `DEFAULT`) + `CHECK` Columns Breaking Untouched `INSERT` Writers (`0` Token Overlap with New Column Grep):** Adding a required column such as `jurisdiction_code TEXT NOT NULL CHECK (...)` to `src/db/schema.sql` and updating the primary service (`src/services/order-service.mjs`) breaks untouched batch importers, webhook sinks, or rotation workers (`src/ops/batch-pipelines.mjs`) executing `INSERT INTO ${TABLES.ORDERS} (col1, col2) VALUES (?, ?)`. Because the broken `INSERT` statement never contains the new column name—and often interpolates the table identifier via a shared table-map constant (`${TABLES.ORDERS}`) rather than a raw SQL literal—grepping for the added column name returns `0` hits in the broken module.
2. **Mode B — Column Splits/Renames Breaking 2-Hop `SELECT *` Row Projectors:** Splitting `amount_cents` into `gross_cents` + `fee_cents` (or renaming `status` to `lifecycle_state`) leaves untouched query loaders (`SELECT * FROM ${TABLES.TRANSFERS}` in `src/analytics/dataset-loaders.mjs`) syntactically valid in SQLite while breaking 1-hop downstream JavaScript aggregators (`r.amount_cents` in `src/analytics/kpi-rollups.mjs`), silently producing `NaN` or `0` totals.

Inspecting `@pathguided/modulator` production source reveals two gaps:
- [`src/adapters/schema-signals.mjs`](../../../src/adapters/schema-signals.mjs) (`lines 109–235`) only inspects Python Django (`models.py` / `migrations/*.py`) and Ruby on Rails (`db/schema.rb` / `db/migrate/*.rb`) files, emitting **zero signal** on `.sql` DDL, SQLite/Postgres schema files, or JS/TS SQL repositories.
- [`packs/stack/prisma/pack.json`](../../../packs/stack/prisma/pack.json) (`lines 11–36`, rule `prisma-client`) emits only generic prose (*"Check whether the changed fields affect callers and generated types..."*) without naming any coupled workspace writers or row projectors.

In the [90 recorded episodes](trials/multifile-sqlite-schema-query-slice/observations.json), `stock-edit-hook` passed 15/30 assignments and finished 25. The hidden integration test failed on the other 10 finishes. Matched-trigger prose passed 19/30 assignments. Mistral 5 Nano had four integration failures with prose. DeepSeek V4.1 passed three of its five Mode B tasks with prose and exhausted the turn budget on the other two.

## 2. Which concept might explain the failure?

- **Relational Projection & Insertion Coupling — Edgar F. Codd (1970), *"A Relational Model of Data for Large Shared Data Banks,"* *Communications of the ACM* 13(6):377–387, and Pramod J. Sadalage & Martin Fowler (2006), *Refactoring Databases* (Addison-Wesley):** Under relational algebra, extending relation $R(A_1, \dots, A_k)$ with a non-nullable attribute $A_{k+1}$ without a default domain value invalidates every insertion operator $\text{INSERT}(R, \langle A_1, \dots, A_k \rangle)$ whose column projection omits $A_{k+1}$. Conversely, replacing attribute $A_j$ with $(B_1, B_2)$ invalidates both explicit projections $\pi_{\dots, A_j}(R)$ and wildcard projections $\pi_{*}(R)$ composed with host-language field projections $\rho.\!A_j$.
- **Distinguishing analogy from evidence:** Relational algebra explains why grepping the new attribute $A_{k+1}$ cannot locate broken $\text{INSERT}(R, \dots)$ sites (the defect is the *absence* of $A_{k+1}$ in sites bound to $R$) and why wildcard `SELECT *` decouples SQL syntax validity from host-language property access. Whether a `$0-LLM` (`< 2ms`) table-scoped DDL diff + 2-hop workspace query slicer outperforms matched-trigger schema prose in multi-turn tool-calling loops is an empirical question tested here against both `stock-edit-hook` and `shipped-schema-signal-prose`.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Exact Modulator Integration Point:** Generalizes [`src/adapters/schema-signals.mjs`](../../../src/adapters/schema-signals.mjs) (`lines 109–235`) and [`packs/stack/prisma/pack.json`](../../../packs/stack/prisma/pack.json) (`lines 11–36`) into the post-`edit`/`write` `onToolResult` delivery block in [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs) (`lines 1586–1637`, alongside `unreadCoherenceDeliveries` and `codegenProvenanceDeliveries`).
- **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 2ms`):** Fires on successful `edit` or `write` in `role === 'build'` when diffing `tracked.prevEditContent` against `nextText` detects `CREATE TABLE` or `ALTER TABLE` changes introducing: (a) added `NOT NULL` columns lacking `DEFAULT`, (b) removed or renamed columns, or (c) tightened `CHECK (...)` predicates.
- **Three Arms Tested (prompts, tools, `effort: low`, `temperature: 0`, `maxTokens: 24000`, and `<= 8` multi-turn JSON tool steps held strictly fixed):**
  1. `stock-edit-hook` (`primary[0]`): Standard post-`edit`/`write` acknowledgment with zero SQL/DDL schema signal.
  2. `shipped-schema-signal-prose` (matched-trigger active control): Fires on the exact same `$0-LLM` DDL diff trigger and `<= 4`/session deduplication budget, appending generic schema-impact prose modeled on `packs/stack/prisma/pack.json:28` (*"This edit modifies database table schema definitions or constraints. Check whether added NOT NULL columns, renamed/removed columns, or altered constraints affect all INSERT writers, SELECT queries, and row consumers across the repository."*).
  3. `codd-schema-query-coupling-slice` (`primary[1]`): Resolves both literal SQL table identifiers and 1-hop string-constant maps (`export const TABLES = { ... }` $\to$ `${TABLES.<KEY>}`) across untouched non-test workspace files, emitting at most `6` concrete `path:L<line>` findings (`<= 4` deliveries/session, deduplicated by table diff):
     - `[Unupdated INSERT Writer]` for `INSERT INTO <table> (...)` statements omitting added `NOT NULL` columns or still listing removed columns;
     - `[Stale SQL Query/Projection]` for queries referencing removed columns;
     - `[SELECT * Downstream Projection]` tracing `SELECT * FROM <table>` in query modules 1 hop into importing formatters/aggregators reading `row.<removedCol>`.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `codd-schema-query-coupling-slice` will outperform both `stock-edit-hook` and `shipped-schema-signal-prose` by eliminating blind multi-file search turns and directly exposing `${TABLES.<KEY>}`-aliased `INSERT` writers and 2-hop `SELECT *` row projectors before `finish`.
- **Harm / Reversal Regimes:**
  1. **Dynamic Query Builders Without Static Table Tokens:** Query layers assembling table or column names dynamically at runtime without SQL literals or static constant maps will yield empty slices (degrading gracefully to silent no-op).
  2. **Common Property Name Collisions on Function Inputs:** Naive `.<removedCol>` scanning on `SELECT *` consumers can false-match JS function parameter properties (e.g., `input.status` when `status` was renamed to `lifecycle_state`); our detector excludes function parameter identifiers (`paramNames`) so all `10/10` clean reference repositories emit `0` residual findings.
  3. **High-Latency Reasoning Loops on `tencent/hy4.1-flash`:** On endpoints prone to `24k`-token verification CoT cutoffs (`HY4.1 Flash` at `effort: low`), extra cross-file edits can occasionally trade one `24k` cutoff against another if turn/token budgets are tight.

## 5. Prospective Multi-File Trial Results (`trials/multifile-sqlite-schema-query-slice/`)

- **Pre-Registration & 4-Mutant Grader Verification:** `planHash = 6db46c4dbd78b976bcd7cdf04a77937eb5a3380d20fad84baba328d2c861b991` (`10` 13-file Node.js v24 `node:sqlite` `DatabaseSync` 4-table workspaces: `5` Mode-A `NOT NULL` + `CHECK` additions and `5` Mode-B column splits/renames with 2-hop `SELECT *` analytics rollups; `40/40` buggy/tampered mutants rejected at `0%`; disjoint 2-task scratch calibration landed at `3/6 = 50.0%` with `0` cutoffs before freezing `plan.json`).
- **Total Spend:** `$0.124943` across 90 multi-turn episodes (`budgetUsd: 0.24`).

### Pooled Summary (`30` episodes / arm)

| Arm | Total Passes | Mode A (`NOT NULL` Writer) | Mode B (`SELECT *` Split/Rename) | Coupled Writer/Query Breaks | Cutoffs (`C`) | Total USD |
| --- | --- | --- | --- | --- | --- | --- |
| `stock-edit-hook` (`primary[0]`) | `15/30` (`50.0%`) | `6/15` (`40.0%`) | `9/15` (`60.0%`) | `10/30` | `2` | `$0.040324` |
| `shipped-schema-signal-prose` | `19/30` (`63.3%`) | `8/15` (`53.3%`) | `11/15` (`73.3%`) | `6/30` | `2` | `$0.042865` |
| `codd-schema-query-coupling-slice` (`primary[1]`) | **`24/30` (`80.0%`)** | **`9/15` (`60.0%`)** | **`15/15` (`100.0%`)** | **`3/30` (`-70.0%`)** | **`1`** | `$0.041753` |

### Per-Model Paired Outcomes

| Model (`provider pin`, `effort`) | `stock-edit-hook` | `shipped-schema-signal-prose` | `codd-schema-query-coupling-slice` | Valid `F->P` / Losses vs Stock | vs Prose | Cost / Pass (Stock $\to$ Prose $\to$ Codd) | Mean Time | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `low`) | `4/10` (A:`1/5`, B:`3/5`, brk:`3`) | `6/10` (A:`3/5`, B:`3/5`, brk:`1`) | **`7/10`** (A:`2/5`, B:**`5/5`**, brk:`1`) | **`+4` / `-1`** (`+3` net) | **`+2` / `-1`** | `$0.001844` $\to$ `$0.001237` $\to$ **`$0.001140` (`-38.2%`)** | `15.2s` $\to$ `13.9s` (`-1.3s`) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `low`) | `4/10` (A:`2/5`, B:`2/5`, brk:`6`) | `6/10` (A:`2/5`, B:`4/5`, brk:`4`) | **`9/10`** (A:**`4/5`**, B:**`5/5`**, brk:**`1`**) | **`+5` / `0`** (`+5` net) | **`+3` / `0`** | `$0.001743` $\to$ `$0.001425` $\to$ **`$0.000940` (`-46.1%`)** | `10.0s` $\to$ `13.3s` (`+3.3s`) | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`, `low`) | `7/10` (A:`3/5`, B:`4/5`, brk:`1`, `2C`) | `7/10` (A:`3/5`, B:`4/5`, brk:`1`, `2C`) | **`8/10`** (A:`3/5`, B:**`5/5`**, brk:`1`, `1C`) | `+0` valid (`+2 C->P`) / `-1` (`P->C`) | **`+2` / `-1`** | `$0.003711` $\to$ `$0.003842` $\to$ **`$0.003164` (`-14.7%`)** | `87.7s` $\to$ `88.0s` (`+0.3s`) | **`retire`** *(cutoff-rule)* |

### Key Mechanism Findings

1. **Mode B splits and renames.** The slice passed 15/15, stock passed 9/15 and prose passed 11/15. Stock recorded three coupled writer or query failures and prose recorded one. Each control also had two episodes that ran out of turns and one cutoff. The logs group writer and query failures together, so they cannot establish how often a missed `SELECT *` projector caused a failure.
2. **Strict Dominance Over Matched-Trigger Prose on `Mistral 5 Nano` (`4/10 -> 6/10 -> 9/10`, `0` Losses, Lower Total Spend):** On `Mistral 5 Nano`, `codd-schema-query-coupling-slice` reduced broken coupled finishes from `6/10` (`stock`) and `4/10` (`prose`) to `1/10`, reduced mean `read_file` calls vs `prose` (`7.90 -> 6.60`), spent slightly *less* total USD than `prose` (`$0.008459` vs `$0.008549`), and cut cost per pass by **46.1%** vs `stock` (`-34.0%` vs `prose`).
3. **Why `tencent/hy4.1-flash` (`7/10 -> 7/10 -> 8/10`, `-14.7%` Cost/Pass) Received `retire` Under Frozen Criteria:** `HY4.1 Flash` already grepped proactively (`7/10` baseline, `1` coupled break), and `codd-schema-query-coupling-slice` achieved the highest pass count (`8/10`), fewer cutoffs (`2 -> 1`), and lowest total spend (`$0.025316`). However, because both of its baseline-to-treatment recoveries were `C -> P` (eliminating `24k`-token baseline cutoffs rather than `F -> P` finished failures) while task 1 experienced a `P -> C` cutoff (`validGains = 0, losses = 1`), `decisions.mjs` classified `status: "harmful"`, triggering our pre-registered `retire` rule for `tencent/fp8`. Gating the hook by family policy (`enable` on `DeepSeek` / `Mistral` routes; `skip` or pair with bounded verification on `HY4.1`) avoids unnecessary tokens on already high-exploration thinking routes.

## 6. Offline Verification

These checks use the repository fixtures and saved observations offline. The runner restricts Node to reads within the fixture and refuses edited submissions and inline probes by default. To evaluate untrusted code, isolate the entire harness in a disposable environment without credentials or network access. Only there, set `MODULATOR_STUDY_SANDBOX=1` to acknowledge that isolation. The flag itself provides no isolation.

```bash
node --no-warnings research/interventions/codd-schema-query-coupling-guard/check.mjs
node research/interventions/codd-schema-query-coupling-guard/analyze.mjs
node research/trials/registry.mjs
```
