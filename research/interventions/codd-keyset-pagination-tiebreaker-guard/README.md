# Codd Keyset Pagination Total-Order & Cursor-Seam Guard (`codd-keyset-pagination-tiebreaker-guard`)

## 1. What failure did you observe, and where is the evidence?

In multi-file Node.js backends (`src/queries/*.mjs` or `src/repos/*.mjs` backed by built-in `node:sqlite` `DatabaseSync` `ORDER BY ... LIMIT ?` queries or sorted stream paginators, wired through `src/routes/*.mjs` or `src/services/*.mjs` to a decoupled `src/pagination/cursor.mjs` module), migrating cursor pagination to a **non-unique domain attribute** (`score`, `amount_cents`, `severity_rank`, `due_at_ms`, `unit_price_cents`, `duration_ms`, `overdue_days`, `battery_pct`, `relevanceBps`, `limitTicks`) exposes two cross-file failure modes that leave Page-1 distinct-row unit tests passing `100%` green:

1. **Mode A — Non-Total Order & Strict-Inequality Tie Dropping Across Page Boundaries:** Writing `WHERE score < ? ORDER BY score DESC LIMIT ?` without a unique primary-key tiebreaker (`ORDER BY score DESC, player_id ASC` + lexicographic tuple seek `(score < ? OR (score = ? AND player_id > ?))`) depends on physical SQLite `rowid` insertion order and silently drops every tied record straddling Page 1 and Page 2 (or re-emits duplicates under `<=`).
2. **Mode B — Query Sort vs. Untouched Cursor Codec Drift:** Updating `src/queries/*.mjs` while leaving `src/pagination/cursor.mjs` encoding the previous sort column or seek operator (`>` vs `<`) passes Page-1 `cursor: null` unit tests while breaking Page 2+ continuation.

In our disjoint 2-task scratch calibration where the ticket named only the query module (`"Update querySupportTickets in src/queries/tickets-query.mjs so tickets sort and paginate by priority DESC..."`), `stock-edit-hook` passed only **`2/6` (`33.3%`)** episodes across the 3 pinned models despite `5/6` reaching green Page-1 unit tests. In our 90-episode prospective trial (`trials/multifile-keyset-cursor-tiebreaker-slice/`) where the ticket explicitly included *"and any cursor pagination collaborators it relies on ... deterministically"*, `stock-edit-hook` reached `27/30` (`90.0%`), `matched-trigger-keyset-tiebreaker-prose` (active control) reached **`29/30` (`96.7%`)**, and `codd-keyset-cursor-seam-slice` scored `27/30` (`90.0%`).

## 2. Which concept might explain the failure?

- **Relational Set Unorderedness & Key-Preserving Total Order** — E. F. Codd (1970), *"A Relational Model of Data for Large Shared Data Banks"*, *Communications of the ACM* 13(6):377–387: relations are unordered tuple sets; projecting pages under a non-unique attribute defines only a weak preorder whose equivalence classes have no deterministic rank unless augmented by a candidate/primary key.
- **Lexicographic Tuple Seek Pagination** — Markus Winand (2012), *SQL Performance Explained*, Ch. 6 (*"The Seek Method / Keyset Pagination"*): lossless keyset continuation over `(sort_col, pk)` requires encoding both attributes in the cursor token and seeking with matching directional tuple inequalities.
- **Analogy vs. Evidence:** While Codd's relational model dictates *what* invariant must hold across `(query, schema, cursor)` seams, only a matched-trigger active-control experiment can determine whether coding agents fail from *forgetting the tie-breaker invariant* (recoverable via a 2-sentence reminder) versus *failing to locate the cursor codec* (requiring a cross-file code slice).

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Fixed across all three arms:** Identical 10 14-file Node.js v24 native ESM workspaces (`8` real `node:sqlite` `DatabaseSync` repositories + `2` sorted stream paginators, each with distinct primary-key names `player_id`, `payout_id`, `incident_id`, `task_id`, `sku_id`, `run_id`, `invoice_id`, `device_id`, `docId`, `orderId`, decoupled `src/pagination/cursor.mjs`, route/service paginator callers, and protected `tests/*.unit.mjs` Page-1 tests); identical pinned OpenRouter routes (`allow_fallbacks: false`, verified `response.provider`, `effort: "low"`, `temperature: 0.2`, `maxTokens: 24000`); and identical `<= 7`-turn Builder JSON tool-calling loop (`read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `finish`).
- **Arm 1 (`stock-edit-hook`, `primary[0]`):** Standard `Applied edit in <path>.` acknowledgment.
- **Arm 2 (`matched-trigger-keyset-tiebreaker-prose`, active control):** Fires on the **exact same `$0-LLM` trigger**, `<= 4`/session cap, and `(editedPath, cursorPath, sortKey)` deduplication key as Arm 3, appending a 2-sentence generic reminder to include a unique primary-key tie-breaker and matching lexicographic tuple seek predicates across cursor encoders/decoders (zero file paths, primary-key names, or code slices).
- **Arm 3 (`codd-keyset-cursor-seam-slice`, `primary[1]`, `$0-LLM`):** Post-`edit`/`write` `onToolResult` slicer (`< 1ms` measured, `< 2ms` budget, targeting `src/adapters/pi/pi-hooks.mjs:1650-1740`) that detects non-unique SQL `ORDER BY` or `.sort()` edits lacking primary-key tiebreakers or aligned cursor modules, resolves the table/entity primary key from workspace `CREATE TABLE` / `@primaryKey` definitions, and appends `[modulator: keyset-pagination-tiebreaker]` with the edited sort line, primary key, and untouched `src/pagination/cursor.mjs:L1..L<end>` + route caller slice (silencing itself automatically once both tiebreaker and cursor seam align).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Surfacing the workspace primary key and untouched cursor codec slice immediately after a non-unique `ORDER BY` / `.sort()` edit should prevent single-file tunnel vision and tied-row loss across pages.
- **Observed Harm & Active-Control Falsification:**
  1. **2-Sentence Active Control Beat the Full Multi-File Slice (`29/30` vs `27/30`):** On `mistralai/mistral-5-nano`, both `matched-trigger-keyset-tiebreaker-prose` and `codd-keyset-cursor-seam-slice` rose from `9/10` to **`10/10`**, with the 2-sentence prose costing **`6.3%` less** (`$0.000423/pass` vs `$0.000451/pass`) -> **`hold`**.
  2. **Verbose Multi-File Slice Interference on `tencent/hy4.1-flash` (`retire`):** While the 2-sentence `matched-trigger-keyset-tiebreaker-prose` lifted `tencent/hy4.1-flash` from `8/10` (`stock`) to **`9/10`** (`+1 / -0`), injecting the multi-line cursor slice + prescriptive SQL template in `codd-keyset-cursor-seam-slice` caused `hy4.1-flash` to exhaust its 7-turn budget mid-refactor on 3 SQLite tasks, regressing to **`7/10`** (`+2 valid / -3` vs stock, `+1 / -3` vs matched prose; `status: "harmful"` -> **`retire`**).
  3. **Prompt-Cue Ceiling on `deepseek/deepseek-v4.1-flash-1214` (`10/10` across all arms, `hold`):** Because the prospective ticket wording included *"and any cursor pagination collaborators it relies on ... deterministically"*, DeepSeek proactively grepped `src/pagination/cursor.mjs` on `10/10` tasks even under `stock-edit-hook` (contrasting with `1/2` in the terse calibration prompt).

---

## Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Coordinates:** `src/adapters/pi/pi-hooks.mjs` (`onToolResult` post-`edit`/`write` cross-file contract guard block, lines `1650–1740`, alongside `buildJsonWireBoundaryNote` and `buildHttpRouteContractNote`).
2. **`$0-LLM` Sub-2ms Execution & Silence-After-Fix:** `detectKeysetPaginationTrigger` (`keyset-slicer.mjs`) runs in `0.41ms–0.59ms` max warm latency (`0` LLM calls) and returns `null` (zero repeat nag) once the primary-key tiebreaker and cursor tuple predicate are present.
3. **Transfer Verdict (`0 advance, 2 hold, 1 retire`):** Do **not** ship `codd-keyset-cursor-seam-slice` into `pi-hooks.mjs`. If a keyset pagination guard is tested in a future holdout with terse single-file prompts, test the cheaper 2-sentence `matched-trigger-keyset-tiebreaker-prose` (`29/30`) as the primary candidate rather than the multi-file code slice (`27/30`).
4. **70-Case Relational Conservation Audit (`check.mjs`):** Verified offline in real Node.js v24 native ESM (`--no-warnings`) with `node:sqlite` `DatabaseSync` across forward and reversed tuple insertion permutations (`limit=50`, `limit=2`, and `limit=1`): `10/10` initial workspaces fail (`0%`), `10/10` `referencePatches` pass (`100%`), `10/10` open-DOF `altValidPatches` (`pk DESC` + array cursor tokens) pass (`100%`), `10/10` test-tampering patches fail (`0%`), and `30/30` multi-file `mutantPatches` fail (`0%`). Calibration domains (`support-ticket-triage`, `security-audit-log`) are enforced disjoint in `check.mjs`.

---

## Prospective Trial Results (`trials/multifile-keyset-cursor-tiebreaker-slice/`)

- **Pre-registered `planHash`:** `26132964b886118a1f5b1d82f680125105676a9e2e848eaab88684fa0c2e3a2c`
- **Primary Comparison:** `["stock-edit-hook", "codd-keyset-cursor-seam-slice"]` (with `matched-trigger-keyset-tiebreaker-prose` scored as active control)
- **Disjoint 2-Task Calibration Gate (scratch, uncommitted):** `2/6` (`33.3%`, `0` cutoffs, `$0.00435`) on terse-prompt `stock-edit-hook`
- **Total Prospective Spend:** `$0.06415` across `90` multi-turn 14-file build episodes (`budgetUsd: 0.22`)

### Paired Results Across Pinned Low-Cost Endpoints (`10` 14-file tasks x `3` arms)

| Model (`effort: low`) | `stock-edit-hook` (`primary[0]`) | `matched-trigger-keyset-tiebreaker-prose` (active control) | `codd-keyset-cursor-seam-slice` (`primary[1]`) | Codd Slice vs Stock (`valid F->P / losses`) | Codd Slice vs Matched Prose (`gains / losses`) | Matched Prose vs Stock (`gains / losses`) | Cursor Seam Updated (`stock -> prose -> codd`) | Cost / Pass (`stock -> prose -> codd`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `10/10` (`8/8` sql, `2/2` stream) | `10/10` (`8/8` sql, `2/2` stream) | `10/10` (`8/8` sql, `2/2` stream) | `+0 / -0` (`+$0.00001/att`, `+0.95s`) | `+0 / -0` | `+0 / -0` | `10/10 -> 10/10 -> 10/10` | `$0.00050 -> $0.00050 -> $0.00051` | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `9/10` (`8/8` sql, `1/2` stream) | **`10/10`** (`8/8` sql, `2/2` stream) | **`10/10`** (`8/8` sql, `2/2` stream) | `+1 / -0` (`+$0.00006/att`, `+1.44s`) | `+0 / -0` | **`+1 / -0`** | `9/10 -> 10/10 -> 10/10` | `$0.00044 -> $0.00042 -> $0.00045` | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `8/10` (`6/8` sql, `2/2` stream) | **`9/10`** (`7/8` sql, `2/2` stream) | `7/10` (`5/8` sql, `2/2` stream) | `+2 / -3` (`+$0.00040/att`, `+6.27s`) | `+1 / -3` | **`+1 / -0`** | `8/10 -> 9/10 -> 7/10` | `$0.00125 -> $0.00137 -> $0.00200` | **`retire`** |
| **Pooled (`30` episodes/arm)** | **`27/30` (`90.0%`)** | **`29/30` (`96.7%`)** | **`27/30` (`90.0%`)** | **`+3 / -3`** | **`+1 / -3`** | **`+2 / -0`** | **`27/30 -> 29/30 -> 27/30`** | **`$0.00070 -> $0.00074 -> $0.00088`** | `0 advance, 2 hold, 1 retire` |

### Key Scientific Takeaways & Limitations

1. **Why Active Controls Matter:** Without `matched-trigger-keyset-tiebreaker-prose`, Mistral 5 Nano's `9/10 -> 10/10` (`+1 / -0`) would look like a slice win; with the matched-trigger control, we see that the `$0-LLM` trigger + 2-sentence tiebreaker reminder achieved **`29/30` (`+2 / -0` vs stock)** across the trio while avoiding the turn-budget regressions that `codd-keyset-cursor-seam-slice` caused on `tencent/hy4.1-flash` (`7/10`).
2. **Limitations:** Prospective tickets included *"and any cursor pagination collaborators it relies on ... deterministically"*, raising `stock-edit-hook` from `33.3%` (calibration terse tickets) to `90.0%`. Re-evaluating `matched-trigger-keyset-tiebreaker-prose` on terse tickets where cursor collaborators are unmentioned is the highest-value follow-up.

---

## Offline Reproduction

```bash
node research/interventions/codd-keyset-pagination-tiebreaker-guard/check.mjs
node research/interventions/codd-keyset-pagination-tiebreaker-guard/analyze.mjs
node research/trials/registry.mjs
```
