# Liskov Return-Shape Consumer Guard (`liskov-return-shape-consumer-guard`)

Prospective multi-turn, multi-file evaluation of a `$0-LLM` (`< 2ms`) **Liskov Return-Record Width-Subtyping Consumer Guard** (Barbara H. Liskov & Jeannette M. Wing, *ACM TOPLAS* 16(6):1811–1841, 1994) inside post-`edit` `tool_result` hooks in `src/adapters/pi/pi-hooks.mjs` (lines `1422–1437` & `1506–1534`) and `src/detectors/universal-build.mjs`.

---

## Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - `src/adapters/pi/pi-hooks.mjs` — `onToolResult` post-`edit`/`write` tool-note attachment (`allNotes` & `finalContent` assembly at lines `1422–1437` & `1506–1534`), paired with `src/detectors/universal-build.mjs` (`EDIT_TOOLS` post-edit workspace contract analysis), completing the multi-file export-contract triad alongside export-declaration header diffing (`PR #507` / `PR #524`).
2. **100% Repo-Agnostic Observable Trigger:**
   - Fires deterministically in `< 2ms` (`$0-LLM`) on a successful `edit_file`/`write` `tool_result` modifying an exported function in the tested `.mjs` fixtures whenever `preReturnKeys \ postReturnKeys` is non-empty (one or more previously returned top-level `return { ... }` object-literal keys were dropped, nested, or renamed) **and** at least one untouched direct or barrel-aliased workspace caller (`export { f as g } from ...` / `export * from ...`) destructures `{ <droppedKey> }` or projects `<res>.<droppedKey>`.
   - Emits **zero** warnings on additive width-subtype extensions (`{ a, b } -> { a, b, c }`) and **zero** false alarms on untouched callers reading preserved top-level keys.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across `90` multi-turn JSON tool-calling episodes (`read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`; up to `4` batched actions/turn, `<= 6` turns/episode) over **`10` disjoint `13`-file multi-directory JavaScript ESM repositories (`130` source files total)**, each containing an aliased barrel `index.mjs`, `1` safe preserved-key sibling caller, `1` producer unit test (`tests/*.unit.mjs`), and `2` downstream barrel consumers (`1` destructuring + `1` member-property projection).
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline before freezing `planHash = 4e43767e3ae3d362061b1e8aca76d7e44e2eb9cd86a7431d67a7084ebfaf793e`: all `10/10` multi-file reference patches pass (`100%`), unit-test tampering fails (`0%`), all `30/30` realistic buggy multi-file mutants fail (`0%`), and `liskov-return-projection-slice` detects `20/20` broken aliased barrel consumers with no false positives on the 10 safe sibling callers or 10 unit files and `0/10` post-migration warnings.

---

## 1. What Blind Spot Remained After Export-Declaration Header Diffing?

Export-header diffing (`PR #507`) catches edits that alter an `export function computeQuote(...)` declaration line. However, when a refactoring nests, wraps, or renames properties inside an exported function's **returned object literal**—e.g., changing `return { linehaulCents, fuelCents, handlingCents, totalCents }` to `return { linehaulCents, surcharges: { fuelCents, handlingCents }, totalCents }`—**the `export function calculateFreightQuote(weightKg)` declaration header and parameter arity do not change by a single character**.

Worse, in untyped JavaScript, untouched sibling consumers importing through aliased barrel modules (`import { quoteShipmentCost } from '../freight/index.mjs'`) do **not** throw `TypeError` when projecting `quote.fuelCents` or destructuring `const { isOpen } = readUpstreamHealth(...)`: they silently evaluate `undefined`, producing `NaN` totals, `"Bearer undefined"` headers, or fail-open `!undefined === true` circuit-breaker hazards while the producer's local unit test (`tests/*.unit.mjs`) passes `100%` green.

## 2. What Domain Principle Did We Transfer, and Why Should It Help?

By **Liskov & Wing (1994) Record-Width Subtyping**, `{ l_1: T_1, ..., l_n: T_n } <: { l_1: T_1, ..., l_k: T_k }` holds only when every top-level label projected by existing clients remains present at top level (`k <= n`). Dropping or nesting top-level label `l_j` violates postcondition width subtyping specifically for callers projecting `.l_j`.

Intersecting `droppedReturnKeys = preKeys \ postKeys` against transitive barrel-alias imports and consumer destructuring/member projections in `< 2ms` (`$0-LLM`) surfaces only the exact broken consumer lines (`path:line: snippet`) right inside the producer `edit_file` tool result—eliminating 2-hop barrel-alias `grep_files` chases and green-unit-test tunnel vision.

## 3. How Did We Test It Against Both Header-Only Baseline and a Matched-Trigger Active Control?

- **Pre-registered trial:** `trials/multifile-return-record-width-subtyping-radar/plan.json` (`planHash = 4e43767e3ae3d362061b1e8aca76d7e44e2eb9cd86a7431d67a7084ebfaf793e`, `seed = 19941811`, `repeats = 1`, `90` paired multi-turn episodes across `3` pinned OpenRouter routes at `effort: low`, `allow_fallbacks: false`).
- **Disjoint Scratch Calibration Gate:** Verified prior to freezing `plan.json` on `2` strictly disjoint 13-file aliased-barrel workspaces (`cal-bj2v2-cart-breakdown-aliased-barrel`, `cal-bj2v2-session-creds-aliased-barrel`), where `stock-header-only-hook` scored `2/6` (`33.3%`, `0` cutoffs).
- **Arms:**
  1. `stock-header-only-hook` (`primary[0]`): Includes export-declaration header diffing (stays silent when `export function name(args)` is unchanged).
  2. `matched-trigger-return-shape-reminder` (`$0-LLM` matched-trigger active control): Fires on the **exact same** `droppedKeys.length > 0` trigger with a 1-sentence `[Modulator]` reminder naming the exported function and dropped return keys and instructing a repository caller audit.
  3. `liskov-return-projection-slice` (`primary[1]`): Fires on the exact same trigger only when `>= 1` untouched direct or barrel-aliased consumer destructures or dot-projects a dropped key, appending the `<= 10`-line `path:line` consumer projection slice.

### Paired Multi-File Results (`10` 13-File Workspaces × `3` Models = `90` Episodes)

| Model (`route`, `effort: low`) | `stock-header-only-hook` | `matched-trigger-return-shape-reminder` | `liskov-return-projection-slice` | Valid `F->P` / Losses vs Stock | Gains / Losses vs Reminder | Barrel Consumer Files Edited (`Stock -> Rem -> Slice`) | Silent-`undefined` Tunnel Visions | Cost / Pass (`Stock -> Rem -> Slice`) | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `3/10` (`30%`) | `6/10` (`60%`) | **`10/10` (`100%`)** | **`+7` / `0`** | **`+4` / `0`** | **`6/20 -> 15/20 -> 20/20`** | **`6 -> 1 -> 0`** | **`$0.00065 -> $0.00046 -> $0.00030` (`0.47x`)** | **`ADVANCE`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `5/10` (`50%`) | `6/10` (`60%`) | **`8/10` (`80%`)** | **`+3` / `0`** | **`+2` / `0`** | **`10/20 -> 12/20 -> 16/20`** | **`2 -> 2 -> 0`** | **`$0.00046 -> $0.00044 -> $0.00030` (`0.65x`)** | **`ADVANCE`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `4/10` (`40%`) | `0/10` (`0%`!) | `4/10` (`40%`) | `+3` / `3` | **`+4` / `0`** | `8/20 -> 0/20 -> 8/20` | `5 -> 8 -> 3` | `$0.00078 -> null -> $0.00070` (`0.89x`) | **`RETIRE`** |
| **Cohort Total (`30` paired builds/arm)** | **`12/30` (`40.0%`)** | **`12/30` (`40.0%`)** | **`22/30` (`73.3%`)** | **`+13` / `3` (`+10` net)** | **`+10` / `0`** | **`24/60 -> 27/60 -> 44/60`** | **`13 -> 11 -> 3` (`-76.9%`)** | **`$0.00061 -> $0.00067 -> $0.00037` (`-39.1%`)** | **`2 ADVANCE, 1 RETIRE`** |

### Results and costs

- **Mistral and HY4.1 Flash.** Across these two models, stock passed 8/20 builds, the reminder passed 12/20 and the slice passed 18/20. The slice lost no stock or reminder passes. Cost per pass fell 53.3% on Mistral and 34.5% on HY4.1 Flash relative to stock.
- **Edits and outcomes.** The consumer column counts edits to the two designated consumer files per task. Mistral's 15 reminder edits include three in failed builds (two in freight and one in storage). Across all models the slice had 48 `grep_files` calls versus 64 for the reminder, with ten additional passes and no losses.
- **DeepSeek.** The slice and stock each passed 4/10. The slice gained three tasks and lost three, exceeding the one-loss limit. In two losses (freight and feature assignment), the producer unit test failed and the guard never fired. In the third (FX), the producer passed but the downstream oracle failed with both consumers untouched. All three ran for six turns. The records do not establish that the guard caused a turn overrun.
- **Trial spend.** The 521 recorded calls cost $0.023677 in total, rounded to six decimal places.

## 4. What Are the Limitations, Failure Modes, and Nearby Reversal Regimes?

- **Dynamic Object Construction & Computed Keys:** The `$0-LLM` return-literal scanner inspects static `return { ... }` object literals inside exported functions; return payloads assembled dynamically via `Object.fromEntries`, `Object.assign`, class constructors, or delegated factory helpers require runtime/TypeScript type-checker integration rather than lexical brace scanning.
- **Nearby Reversal Regime (Opaque Serialization Passthroughs):** When downstream routes forward a producer's return object verbatim via `res.json(payload)` or `JSON.stringify(payload)` to an external HTTP/queue client without destructuring or dot-projecting fields inside the repository, static in-repo projection slicing sees `0` internal projections while external wire-contract consumers still break.

## Offline Verification & Reproduction

```bash
node research/interventions/liskov-return-shape-consumer-guard/check.mjs
node research/interventions/liskov-return-shape-consumer-guard/analyze.mjs
node research/trials/registry.mjs
```
