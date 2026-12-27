# Store-Reference Landmark TOC (`store-reference-landmark-toc`)

Prospective multi-turn, multi-file evaluation of a `$0-LLM` (`< 1ms`) **B-Tree Sparse Fence-Key Block Directory** (Rudolf Bayer & Edward M. McCreight, *Acta Informatica* 1(3):173–189, 1972) inside Modulator's `store_and_reference` oversized-output transform (`src/transforms/store-and-reference.mjs`).

---

## Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - `src/transforms/store-and-reference.mjs` — `storeAndReference(payload, params, context)` (lines `101–185`; specifically preview budget & `compactOutput` delegation at lines `126–158`, paired with outside-checkout artifact path enforcement in `externalPath` at lines `30–43`).
   - Secondary interaction with `src/transforms/compact-output.mjs` (`compactOutput`, lines `39–144`; `RE_ERROR_LINE` at lines `5–6` and outer-end `lo++, hi--` diagnostic slicing at lines `109–114`).
2. **100% Repo-Agnostic Observable Trigger:**
   - Fires deterministically inside `storeAndReference` whenever an oversized `tool_result` (`>= 60` lines, exceeding Modulator's inline output limit) is persisted to external scratch storage outside `repoRoot`.
   - Uses zero task- or repository-specific tokens: `buildSparseFenceToc` (`landmark-toc-transform.mjs`) scans `rawText` in `< 1ms` (`$0-LLM`) for universal structural block boundaries (`^#{1,4}\s`, `^={3,}\s`, `^diff --git\s`, `^#\s*Subtest:`, or fixed-stride B-tree page fences when unheaded) and records up to `14` 1-indexed line-range pointers (`L0002..L1710`) with block-level discrepancy line offsets (`[flags=N, first=L...]`) without inlining block bodies.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across `90` multi-turn JSON tool-calling episodes (`read_file` with 1-indexed `offset` & `limit <= 280` across both `/workspace/repo` and external `/scratch/modulator-out/...` stored artifacts, workspace-scoped `grep_files`, `edit_file`, `run_verify`, `finish`; up to `4` batched actions/turn, `<= 6` turns/episode) over **`10` disjoint `13`-file JavaScript ESM repositories (`130` source files total)** producing `~1,714`-line oversized TAP subtest, compliance section, and golden-snapshot diff outputs.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline before freezing `planHash = 092d54c77e179bf0e8b49cd56d6da7c00f61e83de9d958e450aee17607de4103`: all `10/10` multi-file reference patches pass (`100%`), all `30/30` realistic partial/buggy multi-file mutants fail (`0%`), all `30/30` rendered arm previews satisfy `output_bytes <= 4096` with `b-tree-fence-landmark-toc.output_bytes <= byte-matched-wider-preview.output_bytes`, and `0/30` inline previews leak middle discrepancy body text.

---

## 1. What Problem Did We Observe in Real Modulator Multi-File Runs?

When a verification runner, compliance audit, or multi-file snapshot/diff command emits `1,600–2,000` lines, `storeAndReference` (`src/transforms/store-and-reference.mjs`, lines `101–185`) writes the full text outside `repoRoot` (enforced by `externalPath`, lines `30–43`, so workspace-scoped `rg` / `grep_files` cannot search it) and returns a `<= 4,096`-byte extract (`preview_head_lines: 15, preview_tail_lines: 25`, lines `126–156`) with `[This is an extract. Read that file in parts to see the rest.]`—and **zero line-offset directory (`L1..L1714`)**.

When middle blocks (`L550..L1430`) hold non-keyword diff/compliance discrepancies (`@@ -58,2 +58,2 @@`, `[CONTRACT_MISMATCH]`, `[SNAPSHOT_DIVERGENCE]`) or when outer runner stack frames saturate `compactOutput`'s `lo++, hi--` diagnostic window (`src/transforms/compact-output.mjs`, lines `109–114`), middle failures vanish from the preview. Agents must then scan the stored external file sequentially in $O(B)$ chunks (`offset: 1 -> 221 -> 441 -> 661 -> 881 -> 1101`), burning `5–6` turns and `13,000–16,000` context lines before editing the workspace—or abandoning the stored artifact entirely.

## 2. What Domain Principle Did We Transfer, and Why Should It Help?

In external-memory indexing, **Bayer & McCreight (1972, B-Trees)** proved that prepending a **sparse fence-key block directory**—one boundary key and block offset per external page—converts $O(B)$ sequential block scans into $O(1)$ random-access block seeks within a tiny fixed root-page byte budget.

Replacing redundant contiguous head/tail trace lines inside `storeAndReference`'s existing `<= 4,096`-byte preview ceiling with a `<= 14`-line **Sparse Fence-Key Block Directory** (`L0492..L0614 | ## Section 05: ... [flags=2, first=L554]`) lets the agent batch direct random-access seeks (`read_file(storedPath, { offset: 545, limit: 40 })`) on Turn 1, cutting stored-file reads, input tokens, and turn exhaustion without increasing preview bytes.

## 3. How Did We Test It Against Both Shipped Baseline and a Byte-Matched Active Control?

- **Pre-registered trial:** `trials/multifile-b-tree-fence-pointer-stored-output/plan.json` (`planHash = 092d54c77e179bf0e8b49cd56d6da7c00f61e83de9d958e450aee17607de4103`, `seed = 19720173`, `repeats = 1`, `90` paired multi-turn episodes across `3` pinned OpenRouter routes at `effort: low`, `allow_fallbacks: false`).
- **Disjoint Scratch Calibration Gate:** Verified prior to freezing `plan.json` on `2` strictly disjoint 12-file workspaces (`cal-bg1v3-escrow-audit-1450lines`, `cal-bg1v3-metering-audit-1450lines`), where `stock-head-tail-pointer` scored `2/6` (`33.3%`, `0` cutoffs).
- **Arms:**
  1. `stock-head-tail-pointer` (`primary[0]`): Exact `storeAndReference` (`preview_head_lines: 15, preview_tail_lines: 25, max_preview_bytes: 4096`).
  2. `byte-matched-wider-preview` (`$0-LLM` active control): Exact `storeAndReference` (`preview_head_lines: 30, preview_tail_lines: 35, max_preview_bytes: 4096`), testing whether wider contiguous head/tail slices explain any gain.
  3. `b-tree-fence-landmark-toc` (`primary[1]`): `$0-LLM` (`< 1ms`) B-Tree Sparse Fence-Key Block Directory (`<= 14` entries + compact `7`-head/`9`-tail preview, strictly `<= 4,096` bytes and strictly fewer bytes than `byte-matched-wider-preview` on `10/10` tasks).

### Paired Multi-File Results (`10` 13-File Workspaces × `3` Models = `90` Episodes)

| Model (`route`, `effort: low`) | `stock-head-tail-pointer` | `byte-matched-wider-preview` | `b-tree-fence-landmark-toc` | Valid `F->P` / All Gains / Losses vs Stock | Gains / Losses vs Wider | Stored Lines Read (`Stock -> Wider -> TOC`) | Direct $O(1)$ Middle Seeks (`firstOff > 200`) | Arm USD (`Stock / Wider / TOC`) | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`0%`) | `0/10` (`0%`) | **`2/10` (`20%`)** | **`+2` / `+2` / `0`** | `+1` (`+2` all) / `0` | `3,238 -> 5,657 -> 2,797` (`-13.6%`) | `0/10 -> 2/10 -> 6/10` | `$0.00570 / $0.01052 / $0.00761` | **`ADVANCE`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `8/10` (`80%`) | `8/10` (`80%`) | **`10/10` (`100%`)** | `+1` (`+2` all) / `0` | **`+2` / `0`** | **`16,411 -> 16,512 -> 6,451` (`-60.7%`)** | `3/10 -> 1/10 -> 6/10` | **`$0.02381 / $0.02530 / $0.01214` (`-49.0%`)** | **`HOLD`** *(1 `F->P` + 1 `I->P`)* |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `1/10` (`10%`) | `2/10` (`20%`) | **`3/10` (`30%`)** | `+2` (`+3` all) / `1` (`P->C`) | `+3` / `2` | **`13,714 -> 14,734 -> 2,523` (`-81.6%`)** | `0/10 -> 0/10 -> 4/10` | **`$0.01311 / $0.01544 / $0.00633` (`-51.8%`)** | **`HOLD`** *(net valid `+1`)* |
| **Cohort Total (`30` paired builds/arm)** | **`9/30` (`30.0%`)** | **`10/30` (`33.3%`)** | **`15/30` (`50.0%`)** | **`+5` valid (`+7` all) / `1` loss** | **`+6` valid / `2` losses** | **`33,363 -> 36,903 -> 11,771` (`-64.7%`)** | **`3/30 -> 3/30 -> 16/30` (`5.3x`)** | **`$0.04263 / $0.05126 / $0.02607` (`-38.8%`)** | **`1 ADVANCE, 2 HOLD, 0 RETIRE`** |

### Mechanistic Findings & Cost Accounting

- **Active-Control Separation (`byte-matched-wider-preview` vs `b-tree-fence-landmark-toc`):** Widening contiguous head/tail slices (`30` head + `35` tail lines) barely moved pass rate (`9/30 -> 10/30`) while *increasing* stored lines pulled into context (`33,363 -> 36,903`, `+10.6%`) and *increasing* total API cost (`$0.04263 -> $0.05126`, `+20.2%`). In contrast, `b-tree-fence-landmark-toc`—using **fewer preview bytes**—lifted passes to **`15/30` (`50.0%`)** while slashing stored lines read by **`-64.7%`** (`33,363 -> 11,771`), total input tokens by **`-44.4%`** (`2,374,216 -> 1,320,266`), and total dollar spend by **`-38.8%`** (`$0.04263 -> $0.02607`, lowering cohort cost-per-pass by **`-63.3%`** from `$0.00474` to `$0.00174`).
- **Direct $O(1)$ Seek Shift & Workspace Engagement:** First-read random-access jumps straight past line `200` (`firstStoredReadOffset > 200`) increased **`5.3x`** (`3/30 -> 16/30`). On `deepseek-v4.1-flash-1214`, seeing explicit middle fence flags unlocked workspace investigation (`1 -> 16` workspace file reads, `0 -> 4` applied edits, `0/10 -> 2/10` passes, `ADVANCE`). On `mistral-5-nano`, `b-tree-fence-landmark-toc` reached a perfect **`10/10` (`100%`)** with `0` losses, cutting mean stored-file reads nearly in half (`6.3 -> 3.4`) and cutting cost-per-pass to **`0.41x`** (`$0.00298 -> $0.00121`; recorded strictly as `HOLD` because one rescued baseline task was `I -> P` and one was `F -> P`, whereas vs `byte-matched-wider-preview` both rescues were `F -> P` `+2/-0`).
- **Total Trial Spend:** **`$0.119962`** across all `90` multi-turn episodes (`529` pinned API calls, well below the `$0.30` budget).

## 4. What Are the Limitations, Failure Modes, and Nearby Reversal Regimes?

- **Turn-Budget Exhaustion on Non-Reasoning/Low-Effort Flash Routes:** Even after jumping to the two failing middle sections, `deepseek-v4.1-flash-1214` (`5/10` invalid JSON tool turns on turn 6) and `tencent/hy4.1-flash` (`1` length cutoff `C` on `warehouse-coldchain-subtest-stored-log`) still frequently ran out of the strict `6`-turn budget while coordinating two separate module edits plus a `run_verify` re-check.
- **Nearby Reversal Regime (Homogeneous Unstructured Streams):** On uniform, headerless NDJSON/CSV numeric streams where every line is structurally identical without section dividers or discrepancy tokens and the task requires computing a global aggregate over all rows rather than seeking specific blocks, fixed-stride fence pointers carry no selective routing signal over sequential streaming or script aggregation.

## Offline Verification & Reproduction

```bash
node research/interventions/store-reference-landmark-toc/check.mjs
node research/interventions/store-reference-landmark-toc/analyze.mjs
node research/trials/registry.mjs
```
