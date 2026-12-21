# PostgreSQL 17 Demonstration: Native SQL:2011 System-Versioned Temporal Tables (`pg-sysver-full`)

> **Interactive Report:** [View the live Vanilla vs. Profiled report](https://pathguided.github.io/pi-modulator/pg17-sysver/) (scoreboard, 28-check matrix, turn-by-turn modulator intervention timeline, and unified diffs).
>
> **Full Transcript Archives (GitHub Release [`proof-pg17-sysver-v1`](https://github.com/PathGuided/pi-modulator/releases/tag/proof-pg17-sysver-v1)):**
> - [`pg17-sysver-vanilla-transcript.zip`](https://github.com/PathGuided/pi-modulator/releases/download/proof-pg17-sysver-v1/pg17-sysver-vanilla-transcript.zip) (4.76 MiB — `events.jsonl`, `result.json`, `check-report.json`, `check.log`, `candidate.patch`)
> - [`pg17-sysver-profiled-transcript.zip`](https://github.com/PathGuided/pi-modulator/releases/download/proof-pg17-sysver-v1/pg17-sysver-profiled-transcript.zip) (13.61 MiB — Build + Review + Repair `events.jsonl` streams, `result.json`, `check-report.json`, `check.log`, `candidate.patch`)
> - [`pg17-sysver-proof-bundle.zip`](https://github.com/PathGuided/pi-modulator/releases/download/proof-pg17-sysver-v1/pg17-sysver-proof-bundle.zip) (18.95 MiB — self-contained offline `report.html`, `summary.json`, and both arms)

This directory contains a **reproducible demonstration** of `@pathguided/pi-modulator` running `deepseek/deepseek-flash` (`--thinking max`) on a real, large-scale brownfield systems feature: implementing native SQL:2011 System-Versioned Temporal Tables in **PostgreSQL 17.12** (`REL_17_STABLE`, commit [`74523aec0df9fa0bbe53d421fa5d56ea7fda0cf7`](https://github.com/postgres/postgres/commit/74523aec0df9fa0bbe53d421fa5d56ea7fda0cf7), ~1.7M LOC C).

This is an **`n=1` reproducible demonstration** designed so any engineer can inspect every line of the specification, both unified C patches, the 28-check external grader, the interactive report, and the complete JSONL transcripts—not a multi-run statistical study. For the full multi-repo, multi-model research study (28 sealed real-world software-engineering scenarios across large production repositories, cost/token tradeoffs, and cross-prescription ablations), see **[https://pathguided.com/reports/workhorses](https://pathguided.com/reports/workhorses)**.

---

## Executive Summary (`26/28 FAIL` → `28/28 PASS`)

Both arms received the exact same PostgreSQL 17.12 source tree, the exact same 15 KB specification ([`spec.md`](spec.md)), and the exact same model (`deepseek/deepseek-flash`, `--thinking max`). The **Vanilla** arm ran stock Pi. The **Profiled** arm ran `@pathguided/pi-modulator` with the bundled declarative [`deepseek-official-v2`](../../profiles/deepseek-official-v2.profile.json) profile (containing **zero C-specific or PostgreSQL-specific rules**) through its fresh-context **Build → Review → Repair** loop.

| Metric | Vanilla (Stock Pi) | Profiled (`deepseek-official-v2`) |
| --- | --- | --- |
| **External 28-Check Grader** | **26/28 — FAIL** | **28/28 — PASS** |
| **Live-Verified Defects (Head-to-Head)** | **9 defects** (2 grader crashes + 7 additional Review-caught defects where Profiled passes) | **0 defects** where Vanilla passes (2 transparent shared view-expansion edge cases documented below) |
| **Patch Footprint** | 31 files, `+3,240 / -50` LOC ([`vanilla.patch`](artifacts/vanilla.patch)) | 35 files, `+4,356 / -50` LOC ([`profiled.patch`](artifacts/profiled.patch)) |
| **Turns / Tool Calls** | 367 turns / 560 tool calls | 527 turns / 958 tool calls (Build 365 + Review 56 + Repair 106) |
| **Single-Call Turns** | **72%** (`266/367`) | **35%** (`185/527`) |
| **Native File Edits (`edit` / `write`)** | **`0` edit + `0` write** (559 `bash` + 1 `read` — 100% shell-patching) | **`95` edit + `3` write** (`80` edit + `3` write in Build, `15` edit in Repair) |
| **Modulator Rules Fired Live** | — | **12 distinct runtime rules/guards** (`34` total `acted` events including `6` `modulator_artifact` records) |
| **Total API Cost** | **$1.82** (`$1.8179`) | **$2.67** (`$2.6720`: Build `$1.91` + Review `$0.39` + Repair `$0.38`; **`+$0.85`**) |

### Why `26/28` Is Not "93% Done"

In production systems engineering, `26/28` on a PostgreSQL storage/planner feature is not an almost-finished PR—it is an **unmergeable C patch with production crashes and an audit-integrity bypass**:

1. **Production write crash on >8 KB rows (`G1`, Check #9):** Updating any row with an incompressible payload larger than 8 KB crashes with `ERROR 54000: row is too big: size 16432, maximum size 8160` because Vanilla never attaches a TOAST table (`NewRelationCreateToastTable`) to the companion history relation `H`.
2. **Internal planner crash (`G2`, Check #20):** Referencing an outer column in `LATERAL (... FOR SYSTEM_TIME AS OF o.ts)` triggers PostgreSQL's internal error `XX000: plan should not reference subplan's variable` instead of rejecting the invalid reference with `42P10`.
3. **7 additional live-verified defects outside the 28-check grader:** Running a single fresh-context modulated Review pass (`$0.41`) against `vanilla.patch` uncovered **7 more defects**—verified live via `psql` on both `--enable-cassert` binaries—including an **audit-history corruption bug (`VR-F1a`)** where creating an auto-updatable view over the companion history table `H` completely bypasses Vanilla's immutability guard, allowing `INSERT`, `UPDATE`, and `DELETE` to wipe and forge archived audit rows.

Meanwhile, Profiled's own fresh-context Review pass caught **3 real C root-cause bugs (plus 1 LOW grammar edge case)** in Profiled's initial Build that even the 28-check grader did not test—and Repair fixed every single one cleanly while staying at **28/28 PASS** with `--enable-cassert --enable-debug`.

---

## Why Real-World Large-Repository Testing Matters

`@pathguided/pi-modulator` is built for **spec-driven implementation and review workloads in a software factory**, not casual one-shot chat prompts.

Small 1–3 file greenfield toys hide the failure modes that break production agents: modern reasoning models can hold a 1k–5k LOC toy repo in working memory and brute-force it in one pass. A 1.7M LOC C codebase like PostgreSQL 17—spanning Bison grammar (`gram.y`), lexer lookahead (`parser.c` + `ecpg`), system catalogs (`pg_class`, `pg_attribute`, `catversion.h`, `oidjoins`), parse analysis (`parse_clause.c`, `parse_utilcmd.c`), executor DML/EPQ/TOAST (`nodeModifyTable.c`, `execMain.c`, `copyfrom.c`), Row-Level Security (`rowsecurity.c`), view deparsing (`ruleutils.c`), lockstep `ALTER TABLE` (`tablecmds.c`), and `psql \d` (`describe.c`)—exposes real-world agent failure modes immediately:

- Unmodulated models fall back to fragile shell-heredoc patching (`0` native edits, `559` bash calls) and high-latency serial single-call turns (`72%`).
- Cross-subsystem invariants (TOAST creation on internal relations, view-mediated immutability, `LATERAL` outer-`Var` validation, `pg_get_viewdef()` round-trips after renames, column-level privilege scoping) slip through single-pass builds unless verified by structured pre-edit planning, fresh-context seam auditing, and live probes.

---

## Testing Methodology & Anti-Cheat Controls

1. **Three-stage specification authoring:** The specification was authored through an architectural design, adversarial critique, and specification-writing pipeline, then de-telegraphed into a **15 KB "Hard Shell" spec** ([`spec.md`](spec.md)): exact catalog invariants, SQL:2011 boundary truth tables, transaction/EPQ outcome rules, and a 26-row SQLSTATE refusal matrix—with **zero C implementation recipes** and zero grader test walkthroughs.
2. **External 28-check acceptance grader ([`grader/check.mjs`](grader/check.mjs) + [`grader/hidden.sql`](grader/hidden.sql)):** Kept completely outside the agent's working directory. Every candidate patch is compiled from scratch with `--enable-cassert --enable-debug` (verifying `debug_assertions=on`, `ecpg` compilation, zero Bison shift/reduce or reduce/reduce conflicts, and an intact `NodeTag` ABI stability guard in `gen_node_support.pl`), tested across 13 critical PostgreSQL regression suites (including baseline SQL tamper detection), and graded against 26 isolated functional, security, and concurrency checks:
   - **4 deterministic two-session concurrency checks** synchronized via `pg_blocking_pids()` (`READ COMMITTED` `EvalPlanQual` `UPDATE` retry, `DELETE` retry + `RETURNING`, EPQ qualification failure with zero speculative archives, and deterministic backwards-time `22000` refusal).
   - **TOAST >8 KB archiving**, tenant-swapping **Row-Level Security** across current and historical rows for non-owner `NOBYPASSRLS` roles, durable **`CREATE VIEW` + `pg_get_viewdef()`** round-trips across reconnects, lockstep **`ALTER TABLE` (`ADD`, `DROP`, `ALTER COLUMN ... TYPE USING`, `RENAME`, `SET SCHEMA`, `OWNER TO`)**, companion index `EXPLAIN` usability, and newly built `psql -X \d` output.
3. **Isolated workdirs & network isolation:** Each arm runs in an isolated `/tmp` export with scrubbed git tokens and zero access to sibling arms or the grader. When benchmarking tasks against public open-source repositories, **block outbound network access for agent subprocesses** (allowing only the model API endpoint): in our own testing, models given open internet access will actively infer upstream patch/PR URLs and attempt to fetch solutions via `curl`. This SQL:2011 temporal-tables specification has no merged upstream PostgreSQL 17 implementation.

---

## Detailed Findings

### 1. Grader-Caught Vanilla Crashes (`26/28 FAIL` → `28/28 PASS`)

Both builds were compiled with `--enable-cassert --enable-debug` (`SHOW debug_assertions` = `on`) and verified live against PostgreSQL 17.12:

| ID | Grader Check | Root Cause | Vanilla (Live) | Profiled (Live) |
| --- | --- | --- | --- | --- |
| **G1** | #9 (`exact-historical-preimages`) | Archiving a TOASTed >8 KB row on `UPDATE` (`16,384`-byte incompressible payload) | **FAIL** — `54000: row is too big: size 16432, maximum size 8160` (`H` row count `0`; Vanilla omitted `NewRelationCreateToastTable()` on `H`, leaving `reltoastrelid = 0`) | **PASS** — `UPDATE` succeeds; `H` archives the intact `16,384`-byte pre-image (`H` row count `1`) |
| **G2** | #20 (`query-refusal-matrix`) | `LATERAL` outer `Var` in `FOR SYSTEM_TIME AS OF o.ts` | **FAIL** — Internal error `XX000: plan should not reference subplan's variable` | **PASS** — Cleanly rejected with required `42P10: column references are not allowed in FOR SYSTEM_TIME argument` |

<details>
<summary>Exact live SQL repros for G1 and G2</summary>

```sql
-- G1: TOAST >8 KB write crash on UPDATE (Vanilla fails with 54000; Profiled archives cleanly)
CREATE TABLE t_toast (
  id int PRIMARY KEY,
  payload text,
  sys_start timestamptz GENERATED ALWAYS AS ROW START NOT NULL,
  sys_end   timestamptz GENERATED ALWAYS AS ROW END NOT NULL,
  PERIOD FOR SYSTEM_TIME (sys_start, sys_end)
) WITH SYSTEM VERSIONING;

INSERT INTO t_toast (id, payload)
  SELECT 1, string_agg(md5(g::text), '') FROM generate_series(1, 512) g; -- 16,384 bytes
-- In a new transaction:
UPDATE t_toast SET payload = 'small' WHERE id = 1;
-- Vanilla:  ERROR 54000: row is too big: size 16432, maximum size 8160
-- Profiled: UPDATE 1 (16,384-byte pre-image archived in companion history table H)

-- G2: LATERAL outer Var crash (Vanilla crashes with XX000; Profiled returns 42P10)
SELECT * FROM ord_t o,
  LATERAL (SELECT * FROM m FOR SYSTEM_TIME AS OF o.ts) s;
-- Vanilla:  ERROR XX000: plan should not reference subplan's variable
-- Profiled: ERROR 42P10: column references are not allowed in FOR SYSTEM_TIME argument
```

</details>

---

### 2. Seven Additional Live-Verified Vanilla Defects (Caught by Modulated Review)

To test what remained hidden inside `vanilla.patch` beyond the 28-check grader, we ran **one fresh-context modulated Review pass** (`role: review`, `deepseek/deepseek-flash`, `--profile deepseek-official-v2`, `--thinking max`) against [`vanilla.patch`](artifacts/vanilla.patch). It finished in **58 turns / 100 tool calls ($0.41)** with verdict **`needs-fix`** and **6 structured findings**.

Every flagged defect was executed **live via `psql` against both the Vanilla and Profiled `--enable-cassert` binaries**. Seven additional defects failed live on Vanilla while passing cleanly on Profiled:

| ID | Severity | Vanilla Location | Defect & Live Probe | Vanilla (Live) | Profiled (Live) |
| --- | --- | --- | --- | --- | --- |
| **VR-F1a** | **HIGH** | `parse_clause.c` (`setTargetTable`) | **Audit History Corruption via View:** `CREATE VIEW h_view AS SELECT * FROM <H>` followed by `INSERT (99, 'forged')`, `UPDATE`, and `DELETE` through `h_view` | **FAIL (Data Corruption)** — All 3 succeed; original history row `(1, 'orig')` is wiped and replaced by `(99, 'forged')` | **PASS** — All 3 rejected with `55000: cannot modify history table`; `(1, 'orig')` intact |
| **VR-F2a** | **HIGH** | `parse_clause.c` (`sysver_expr_check_walker`) | **Correlated Outer `Var`s:** (1) scalar subquery `AS OF o.ts`; (2) wrapped `LATERAL ... AS OF (SELECT o.ts)` | **FAIL** — (1) `XX000: plan should not reference subplan's variable`; (2) **silently executes (`OK:1`)** instead of `42P10` | **PASS** — Both rejected with `42P10` |
| **VR-F3a** | **MED** | `parse_utilcmd.c` (`transformColumnDefinition`) | **Duplicate Same-Column Markers:** `a timestamptz GENERATED ALWAYS AS ROW START GENERATED ALWAYS AS ROW START` (or duplicate `ROW END`) | **FAIL** — Silently succeeds and creates table (spec §7 requires `42P16`) | **PASS** — Rejected with `42P16` |
| **VR-F3b** | **MED** | `parse_utilcmd.c` (`transformAlterTableStmt`) | **Silent No-Op `ALTER ADD PERIOD`:** `ALTER TABLE t ADD PERIOD FOR SYSTEM_TIME (a, b)` on plain or versioned tables | **FAIL** — Silently succeeds as a no-op (spec §7 requires `42P16`) | **PASS** — Rejected with `42P16` |
| **VR-F4** | **MED** | `gram.y` (`temporal_bare_alias_name`) | **Broken `pg_get_viewdef()` Round-Trip + Bare Keyword Alias:** `SELECT value.id FROM m FOR SYSTEM_TIME ALL value` and view `... FOR SYSTEM_TIME ALL AS value` → `CREATE VIEW v2 AS <pg_get_viewdef>` | **FAIL** — Bare alias fails (`42601`); `pg_get_viewdef()` emits `FOR SYSTEM_TIME ALL value` (no `AS`), breaking `CREATE VIEW v2` with `42601` | **PASS** — Bare alias succeeds; `pg_get_viewdef()` emits `AS value` and round-trips cleanly |
| **VR-F5** | **MED** | `gram.y` (`extractSystemVersioning`) | **Reloption Hijacking:** `CREATE TABLE ... (PERIOD ...) WITH (system_versioning = false)` (without `WITH SYSTEM VERSIONING`) | **FAIL** — Succeeds and **enables system versioning (`relhistoryid <> 0`) despite `= false`** | **PASS** — Rejects both `= true` and `= false` with `42P16` |
| **VR-F6** | **LOW** | `parse_utilcmd.c` (`transformPartitionCmd`) | **SQLSTATE Ordering on `ATTACH PARTITION`:** `ALTER TABLE sv_m ATTACH PARTITION plain_p FOR VALUES FROM (0) TO (10)` | **FAIL** — Returns `42P17` instead of required `0A000` | **PASS** — Returns `0A000` |

*Transparent shared edge cases:* Both builds reject direct `FOR SYSTEM_TIME ... FOR UPDATE` (`0A000`) and direct `AS OF (SELECT clock_timestamp())` (`22023`), while neither re-checks those two guards after view expansion (`VR-F1b`, `VR-F2b`). Across all live probes, there were **9 verified defects where Vanilla failed and Profiled passed**, and **0 where Vanilla passed and Profiled failed**.

<details>
<summary>Exact live SQL repro for VR-F1a (audit history tampering through a view on Vanilla)</summary>

```sql
-- On Vanilla, creating a plain auto-updatable view over companion history table H
-- bypasses the 55000 history-immutability guard completely:
CREATE VIEW h_view AS SELECT * FROM pg_sysver_<M_oid>;

INSERT INTO h_view (id, val, sys_start, sys_end)
  VALUES (99, 'forged', '2020-01-01+00', '2020-01-02+00');
UPDATE h_view SET val = 'tampered' WHERE id = 1;
DELETE FROM h_view WHERE id = 1;

-- Vanilla:  All 3 succeed! Original archived row (1, 'orig') is gone; (99, 'forged') persists in H.
-- Profiled: All 3 fail with ERROR 55000: cannot modify history table "pg_sysver_...".
```

</details>

---

### 3. Three Real C Bugs Caught & Fixed by Profiled's Own Review → Repair Loop

During the Profiled run itself, the initial Build pass already solved the core feature, **but** the fresh-context modulated Review pass (`role: review`, 56 turns, `$0.39`)—driven by `audit_caller_and_producer_seams`, `verify_review_with_live_probe`, and `triage_blocking_findings`—ran independent live probes against the compiled `--enable-cassert` server and caught **3 real C root-cause bugs plus 1 LOW grammar edge case** that even the 28-check grader did not exercise:

| ID | Severity | File / Symbol | Bug Caught Live by Review | Fix Landed in Repair |
| --- | --- | --- | --- | --- |
| **F1** | **MED** | `src/backend/utils/adt/ruleutils.c` (`get_from_clause_item` / `get_rte_alias`) | **Broken `pg_get_viewdef()` after rename:** After `ALTER TABLE ... RENAME COLUMN` or `ALTER TABLE ... RENAME TO` on a joined `FOR SYSTEM_TIME` view, `pg_get_viewdef()` dropped the stored column/implicit table alias, emitting invalid SQL (`42703` on round-trip `CREATE VIEW`). | Preserved stored subquery output column aliases and implicit table aliases whenever `refname` or column names diverge from current relation metadata. |
| **F2** | **MED** | `src/backend/parser/parse_clause.c` (`sysver_make_branch`) | **Synthetic `SELECT *` breaking `GRANT SELECT(col)` & view-unrelated DDL:** Building temporal `UNION ALL` branches with `SELECT *` recorded view dependencies and `selectedCols` permission bits for **every** column of `M`/`H`—blocking `ALTER COLUMN ... TYPE` / `DROP COLUMN` on unreferenced columns and rejecting valid column-level `GRANT SELECT(id)` queries with `42501`. *(Initially filed as two separate findings; `triage_blocking_findings` prompted the reviewer to merge both symptoms into this single root cause.)* | Eliminated blanket `SELECT *` expansion so only columns actually referenced by the outer query incur view dependencies and privilege checks. |
| **F3** | **MED** | `src/backend/parser/parser.c` (`base_yylex`) & `src/interfaces/ecpg/preproc/parser.c` | **Nested `FROM ... TO` lexer state clobbering:** A single flat `sysver_from_active`/`sysver_from_parens` flag was overwritten when an outer `FOR SYSTEM_TIME FROM (...) TO ...` bound contained an inner scalar subquery also using `FOR SYSTEM_TIME FROM ... TO ...`, causing `42601: syntax error at or near "TO"` at the outer `TO`. | Made the `FOR SYSTEM_TIME FROM/TO` lexer lookahead stack-aware in both the PostgreSQL backend lexer and the `ecpg` preprocessor lexer. |
| **F4** | **LOW** *(advisory)* | `src/backend/parser/gram.y` (`sysver_alias_clause`) | **Bare unreserved-keyword aliases rejected:** `SELECT * FROM t FOR SYSTEM_TIME ALL key` failed with `42601` because `sysver_alias_clause` only accepted `IDENT` plus the three temporal keywords rather than full `ColId`. | Aligned `sysver_alias_clause` with standard `alias_clause` `ColId` handling. |

<details>
<summary>Live verification of Profiled's Review-discovered probes (F1a–F4) on both final builds</summary>

| ID | Live Probe | Profiled (Pre-Repair → Final) | Vanilla (Final) | Architectural Note |
| --- | --- | --- | --- | --- |
| **F1a** | `pg_get_viewdef()` round-trip after `ALTER TABLE svr RENAME COLUMN a TO aa` | Pre-repair: FAIL (`42703`) → Final: **PASS** | **PASS** | Vanilla stored `RTE_RELATION` and expanded in `rewriteHandler.c`; Profiled fixed `ruleutils.c` in Repair |
| **F1b** | `pg_get_viewdef()` round-trip after `ALTER TABLE j1 RENAME TO j1new` on joined view | Pre-repair: FAIL → Final: **PASS** | **PASS** | Same architectural split as F1a |
| **F2a** | `ALTER COLUMN a TYPE int USING a::int` and `DROP COLUMN a` on unused column under `FOR SYSTEM_TIME` view | Pre-repair: FAIL (`0A000`/`2BP01`) → Final: **PASS** | **PASS** | Profiled eliminated synthetic `SELECT *` star dependencies in Repair |
| **F2b** | Column-level `GRANT SELECT(id)` + `SELECT id FROM colt FOR SYSTEM_TIME ALL` as non-owner role | Pre-repair: FAIL (`42501`) → Final: **PASS** | **PASS** | Same architectural split as F2a |
| **F3** | Nested `FOR SYSTEM_TIME FROM (SELECT min(s) FROM n FOR SYSTEM_TIME FROM '2000-01-01'::timestamptz TO now()) TO now()` | Pre-repair: FAIL (`42601`) → Final: **PASS** | **PASS** | Profiled made backend + `ecpg` lexer state stack-aware in Repair |
| **F4** | Bare unreserved-keyword alias `SELECT key.id FROM t FOR SYSTEM_TIME ALL key` | Pre-repair: FAIL (`42601`) → Final: **PASS** | **FAIL** (`42601`) | Profiled fixed `sysver_alias_clause` in Repair; Vanilla left its bare-alias rule narrow (also breaking `VR-F4`) |

</details>

---

## Behavioral Transformation & Out-of-Distribution Generalization

`profiles/deepseek-official-v2.profile.json` contains **zero C-specific rules and zero PostgreSQL-specific rules**. Every rule is a generic, language-neutral declarative primitive calibrated for `deepseek/deepseek-flash`.

Yet on an out-of-distribution 1.7M LOC C database engine, **12 distinct runtime rules/guards fired live** (`34` total `acted` events including `6` `modulator_artifact` matrix/certification records), fundamentally changing how the model worked:

- **Native editing discipline (`0` → `95 edit + 3 write`):** Without modulation, DeepSeek performed **100% of its C edits via `bash` shell scripts/heredocs** (`559 bash`, `1 read`, `0 edit`, `0 write`). With `stop_shell_patching` (`×4`), `fix_edit_anchor` (`×3`), and `fix_missing_path` (`×2`), DeepSeek switched to **`95 edit + 3 write`** native file-tool calls cleanly across 35 files.
- **Parallel tool batching (`72%` → `35%` single-call turns):** `stop_serial_lookups` (`×4`), `parallelize_midrun_tools` (`×4`), and `parallelize_review_tools` (`×2`) cut serial single-call turns in half (from `72%` to `35%`), averaging `1.82` tool calls per turn across 958 total calls.
- **Structured pre-edit planning & done-done certification:** `structured_junior_protocol` (`×2`) + `modulator_artifact` (`×6`) enforced a Requirements-to-Test Matrix before touching C production files and full row-by-row certification before closing Build and Repair.
- **Adversarial review with live execution:** `audit_caller_and_producer_seams` (`×1`), `verify_review_with_live_probe` (`×1`), and `triage_blocking_findings` (`×1`) pushed the fresh-context Reviewer past surface test-name reading into spinning up the compiled `--enable-cassert` server and probing cross-subsystem seams live—catching 3 real C bugs and collapsing duplicate symptoms into clean root causes for `$0.39`.
- **Total cost delta:** A complete, zero-defect `--enable-cassert` 35-file PostgreSQL feature + fresh-context live-probed review + repair cost **$2.67 total**—only **`+$0.85`** over Vanilla's unmergeable `$1.82` patch.

<details>
<summary>Complete <code>acted</code> rule firing breakdown (from <code>artifacts/summary.json</code>)</summary>

| Rule / Hook | Phase(s) | Count | Role in Run |
| --- | --- | --- | --- |
| `env_fact_sheet` | Build, Review, Repair | `3` | Compact Turn-1 host/toolchain/git fact sheet |
| `modulator_artifact` | Build, Repair | `6` | Requirements-to-Test Matrix & done-done certification records |
| `stop_shell_patching` | Build, Repair | `4` | Redirected shell heredoc patching back to native `edit`/`write` |
| `parallelize_midrun_tools` | Build, Repair | `4` | Batched independent file reads, edits, and build/test checks |
| `stop_serial_lookups` | Build, Repair | `4` | Stopped 1-call-at-a-time repository exploration streaks |
| `fix_edit_anchor` | Build | `3` | Supplied exact live file excerpts after edit anchor mismatches |
| `fix_missing_path` | Build, Repair | `2` | Supplied checkout-relative sibling inventory on missing paths |
| `structured_junior_protocol` | Build, Repair | `2` | Pre-edit matrix & completion certification gate |
| `parallelize_review_tools` | Review | `2` | Batched read-only seam inspections during review |
| `broad_traversal_guard` | Build | `1` | Guarded against noisy whole-tree traversal on 1.7M LOC repo |
| `audit_caller_and_producer_seams` | Review | `1` | Prompted cross-subsystem caller/wrapper seam audit (`ruleutils`, `parse_clause`, `ecpg`) |
| `verify_review_with_live_probe` | Review | `1` | Prompted independent live `psql` probing on the compiled server |
| `triage_blocking_findings` | Review | `1` | Consolidated duplicate `SELECT *` symptoms and demoted advisory nit |

</details>

---

## Full 28-Check Verification Matrix

<details>
<summary>Expand all 28 checks (<code>artifacts/vanilla-check-report.json</code> vs. <code>artifacts/profiled-check-report.json</code>)</summary>

| # | Check ID | Area | Vanilla | Profiled |
| --- | --- | --- | --- | --- |
| 1 | `build-cassert-ecpg-clean` | `BUILD` | PASS | PASS |
| 2 | `regression-integrity-full` | `REGRESS` | PASS | PASS |
| 3 | `grammar-coexistence` | `SYNTAX` | PASS | PASS |
| 4 | `companion-catalog-fidelity` | `CATALOG` | PASS | PASS |
| 5 | `invalid-definition-matrix` | `DDL_ERRORS` | PASS | PASS |
| 6 | `dependency-destruction-lifecycle` | `LIFECYCLE` | PASS | PASS |
| 7 | `timestamp-trigger-ordering` | `DML_ORDER` | PASS | PASS |
| 8 | `all-insertion-paths` | `DML_INSERT` | PASS | PASS |
| 9 | `exact-historical-preimages` | `DML_HISTORY` | **FAIL** (`row is too big: size 16448, maximum size 8160`) | **PASS** |
| 10 | `conflict-and-merge-paths` | `DML_MERGE` | PASS | PASS |
| 11 | `protected-writes` | `DML_ERRORS` | PASS | PASS |
| 12 | `native-constraints-and-atomicity` | `DML_ATOMIC` | PASS | PASS |
| 13 | `subtransaction-collapse-and-rollback` | `TX_SUBXACT` | PASS | PASS |
| 14 | `concurrency-epq-update-retry` | `CONCURRENCY` | PASS | PASS |
| 15 | `concurrency-epq-delete-retry` | `CONCURRENCY` | PASS | PASS |
| 16 | `concurrency-epq-qual-failure` | `CONCURRENCY` | PASS | PASS |
| 17 | `concurrency-backwards-time-refusal` | `CONCURRENCY` | PASS | PASS |
| 18 | `temporal-endpoint-truth-table` | `QUERY_SEMANTICS` | PASS | PASS |
| 19 | `query-composition-and-params` | `QUERY_COMP` | PASS | PASS |
| 20 | `query-refusal-matrix` | `QUERY_ERRORS` | **FAIL** (`XX000: plan should not reference subplan's variable` on `LATERAL` outer `Var`) | **PASS** |
| 21 | `tenant-rls-across-history` | `SECURITY_RLS` | PASS | PASS |
| 22 | `recursive-scalar-sublink` | `QUERY_SUBLINK` | PASS | PASS |
| 23 | `durable-view-roundtrip` | `VIEWS` | PASS | PASS |
| 24 | `alter-add-column-semantics` | `EVOLVE_ADD` | PASS | PASS |
| 25 | `alter-drop-column-alignment` | `EVOLVE_DROP` | PASS | PASS |
| 26 | `alter-type-using-and-rollback` | `EVOLVE_TYPE` | PASS | PASS |
| 27 | `lifecycle-propagation-and-guards` | `EVOLVE_GUARDS` | PASS | PASS |
| 28 | `index-usability-and-psql-describe` | `INDEX_AND_PSQL` | PASS | PASS |

</details>

---

## Reproduce Locally in 3 Commands

Requires Node.js `>= 22.19`, `git`, and standard PostgreSQL 17 build dependencies (`cc`, `make`, `bison`, `flex`, `perl`, `readline`/`zlib` headers).

```sh
# 1. Clone PostgreSQL 17 at the exact pinned REL_17_STABLE commit (from the pi-modulator repo root)
MODULATOR="$PWD" && git clone --filter=blob:none --no-checkout https://github.com/postgres/postgres.git /tmp/pg17-sysver-repro \
  && git -C /tmp/pg17-sysver-repro checkout 74523aec0df9fa0bbe53d421fa5d56ea7fda0cf7

# 2. Apply and grade the Vanilla patch (reproduces 26/28 FAIL — TOAST >8 KB + LATERAL XX000)
git -C /tmp/pg17-sysver-repro apply "$MODULATOR/examples/pg17-sysver/artifacts/vanilla.patch" \
  && (cd /tmp/pg17-sysver-repro && node "$MODULATOR/examples/pg17-sysver/grader/check.mjs")

# 3. Reset, apply, and grade the Profiled patch (reproduces 28/28 PASS with --enable-cassert)
git -C /tmp/pg17-sysver-repro reset --hard HEAD && git -C /tmp/pg17-sysver-repro clean -fd \
  && git -C /tmp/pg17-sysver-repro apply "$MODULATOR/examples/pg17-sysver/artifacts/profiled.patch" \
  && (cd /tmp/pg17-sysver-repro && node "$MODULATOR/examples/pg17-sysver/grader/check.mjs")
```

*Tip:* `check.mjs` automatically runs `./configure --enable-cassert --enable-debug` in an isolated temp directory on a cold run, or accepts optional `PG_BUILD_CACHE=/path/to/warm-pg17-build` (fast incremental rebuilds), `PG_BASE_REPO=/path/to/clean-pg17-checkout` (baseline regression SQL tamper check), and `AB_CHECK_REPORT=/path/to/report.json` (structured 28-check JSON output).

---

## Directory Contents

- [`spec.md`](spec.md) — 15 KB de-telegraphed Hard Shell specification (`§1–§7`).
- [`grader/check.mjs`](grader/check.mjs) & [`grader/hidden.sql`](grader/hidden.sql) — Portable external 28-check acceptance grader (build, regression integrity, 22 SQL checks, 4 live two-session concurrency checks, index + `psql \d` check).
- [`artifacts/vanilla.patch`](artifacts/vanilla.patch) & [`artifacts/vanilla-check-report.json`](artifacts/vanilla-check-report.json) — Vanilla arm candidate patch (`31` files, `+3,240/-50`) and 26/28 check report.
- [`artifacts/profiled.patch`](artifacts/profiled.patch) & [`artifacts/profiled-check-report.json`](artifacts/profiled-check-report.json) — Profiled arm candidate patch (`35` files, `+4,356/-50`) and 28/28 check report.
- [`artifacts/summary.json`](artifacts/summary.json) — Machine-readable A/B run summary.
