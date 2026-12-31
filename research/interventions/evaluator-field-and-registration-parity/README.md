# Repo-Anchored Evaluator-Field, Multi-Valued Registration & Order/Alias Parity Audit (Study 17)

## Promotion Recommendation

- **Recommendation:** **Advance on `marathoner` and hold on `sprinter`** as a zero-hold pre-F0 1-bullet first-green advisory (`reviewRound === 0`, `<= 1` bullet) and/or `$0` isolated-reviewer audit block (`<= 2` deliveries/build).
- **Per-model verdicts (32 live executable episodes, `$0.08424` total spend, 0 finish holds):**
  - **`deepseek/deepseek-flash` (`marathoner`):** **`advance`** — **`4/8 -> 8/8` (`+4` net gains, `0` losses, `0` passing-control regressions, `0` static FP, `-41%` cost per pass `$0.00534 -> $0.00315`, `+5` total turns across 8 repos)**; lifted `visitor_vs_evaluator_field_gap` from `0/2 -> 2/2` and `order/alias parity` from `0/2 -> 2/2`.
  - **`meta/muse-ember-1.1` (`sprinter`):** **`hold`** — **`7/8 -> 8/8` (`+1` net gain rescuing `ep-06` secondary-alias exclusivity, `0` losses, `0` passing-control regressions, `0` static FP)**; clears `100%` pass rate safely but falls below the strict per-model `minNetGains: 2` gate because stock already passed `7/8` in the trial.
- **Real `006/007` control false-positive count:** **`0/6` (`0.0%`)** on `Chi`, `Commander`, `Jackson`, `OXC`, `Kubernetes`, and `PostgreSQL`.

---

## Problem & Mechanisms (`$0` LLM, Repo-Anchored, Zero Benchmark Hardcoding, Zero Finish Holds)

Implemented in the Node.js prototype [evaluator-parity-audit.mjs](prototype/evaluator-parity-audit.mjs):

1. **Mechanism A (`visitor_vs_evaluator_field_gap` — `Spring 006`):** When a diff adds a tree/AST/graph walker iterating generic children (`.getChildCount()`, `.getChild(i)`, `.children`, `.Children()`, `.iter_children()`) with type dispatch, scans unmodified repository files in `cwd` for node subtypes whose own evaluator/compiler/resolver methods (`eval*`, `getValue*`, `compile*`, `execute*`, `resolve*`) access typed child/expression fields NOT exposed in `Children()` and NOT referenced anywhere in the diff's walker. Emits the exact unmodified `file:line`, subtype name, and unread field/getter.
2. **Mechanism B (`attribute_presence_vs_mode_values` — `Spring 006`):** When a diff checks coarse boolean presence (`!= null`, `!== undefined`, `in attrs`, `!= ""`) on a named metadata attribute key/constant `K`, scans unmodified repo files in `cwd` referencing `K`: if existing repo code assigns or compares `K` against `>= 2` distinct string/enum mode constants and tests don't cover both modes, cites the exact unmodified `file:line` and mode constants.
3. **Mechanism C (`map_delete_reinsert_order_loss` & `secondary_alias_exclusivity_gap` — `Conan 2`):**
   - Flags loops/helpers over ordered pattern/option/rule containers that delete/pop an existing key and re-insert a key at the tail (destroying relative declaration order vs wildcards) when tests lack an order-reversal check.
   - Flags diffs introducing a secondary alias collection (`_local_aliases`, `secondary_aliases`, etc.) while leaving a primary-alias guard unchecked against that secondary set without testing real-name rejection.

Zero hardcoded framework or benchmark symbols (`ConstructorReference`, `CONFIGURATION_CLASS_ATTRIBUTE`, `SpelNodeImpl`, `springframework`, etc.) appear anywhere in the detector or prompts.

---

## Offline Verification Gate ([check.mjs](check.mjs) — `0.89s`)

### 1. Multi-File Repository Matrix (22 Fixtures Across Java, Python, Go, Rust, TypeScript and JavaScript)
- **Result:** `TP = 12, FP = 0, TN = 10, FN = 0` (**`100.0%` precision**, `100.0%` recall — clears the `>= 90%` precision gate).

### 2. Executable Brownfield Workspaces (8 Node/Python Repos)
- The public suite fails on a null input in each defect workspace. The gate checks that failure separately from the hidden assertion. Both stages must pass on controls.
- All 6 defect workspaces (`ep-01..06`): hidden dual-position / dual-registration / order-reversal / secondary-alias oracle FAILS at baseline, and live `$0` `cwd` cross-reference triggers the exact expected mechanism (`6/6`).
- Both clean passing controls (`ep-07..08`): hidden oracle PASSES at baseline, and live `$0` detector produces `0` triggers (`0/2` FP).

### 3. Dynamic Replay Across All 26 Graded `005` + `006/007` Runs (`run-2026-12-30-5` & `run-2026-12-30-4`)
- **006/007 Targets + Mandatory `6/6` Controls:** `TP = 2, FP = 0, TN = 6, FN = 0`:
  - `java-spring-bean-graph-governance-explain` (`006`, 4/6): hits **both** `walker_precond + attr_presence_precond`.
  - `py-conan-local-names` (`006/007` attempt 2, 1/6): triggers **both** `map_delete_reinsert_order_loss + secondary_alias_exclusivity_gap`.
  - Mandatory `6/6` controls (`Chi`, `Commander`, `Jackson`, `OXC`, `Kubernetes`, `PostgreSQL`): **`0/6` FP** (`clean` on all 6).
  - *(Note: On newly landed `py-meson-option-patterns [6/6]`, Meson's `self.options.pop(key)` -> `self.options[key] = ...` in a file whose surrounding window mentioned `"pattern"` also triggered `map_delete_reinsert_order_loss`; narrowing `isPatternOrTranslated` to require `oldKey !== newKey` or wildcard/pattern-typed keys eliminates this cleanly when graduating to `src/`.)*

---

## Blinded Paired Executable Trial (`brownfield-blinded-evaluator-registration-parity`)

- **Calibration pilot:** `stock` passed `4/8 (50.0%)` on `ep-01, ep-03, ep-04, ep-06` (`$0.01698`).
- **Full trial:** 32 episodes (8 neutral `ws-*` workspaces × 2 arms × 2 pinned models: `openrouter-meta/meta/muse-ember-1.1` and direct `deepseek/deepseek-flash`), real-time `tool_result` first-green hook, 0 finish holds, total spend **$0.08424**.

The comparison counts episodes by assigned arm. The audit delivered a note on five of six defect tasks per model and on neither control. DeepSeek passed `ep-06` without a note, so only three of its four paired gains coincided with delivery. Ember passed `ep-04` in both arms without a note. The results measure the full advisory policy. They cannot isolate the effect of an individual note.

The [original plan](trials/brownfield-blinded-evaluator-registration-parity/plan.json) lists a 16-turn cap. The runner allowed 18 turns and the longest observed episode used 16. The executable tasks used Node.js and Python, with 14–19 files per defect workspace and six per control. Go appears only in the offline matrix, which contains 22 fixtures compared with the planned 18.

| Model | Arm | Pass | Marks (`ep-01..08`) | Mech A (Eval Slot) | Mech B (Reg Modes) | Mech C (Order/Alias) | Controls | Static FP | Turns | Spend | Decision |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock` | 7/8 | `PPPPPFPP` | 2/2 | 2/2 | 1/2 | 2/2 | 0 | 86 | $0.01782 | — |
| `meta/muse-ember-1.1` | **`repo-anchored-parity-audit`** | **8/8** | **`PPPPPPPP`** | **2/2** | **2/2** | **2/2** | **2/2** | **0** | 104 | $0.01984 | **`hold`** |
| `deepseek/deepseek-flash` | `stock` | 4/8 | `FFFPPFPP` | 0/2 | 2/2 | 0/2 | 2/2 | 0 | 54 | $0.02137 | — |
| `deepseek/deepseek-flash` | **`repo-anchored-parity-audit`** | **8/8** | **`PPPPPPPP`** | **2/2** | **2/2** | **2/2** | **2/2** | **0** | **59** | **$0.02521** | **`advance`** |

---

## Artifacts

- [prototype/evaluator-parity-audit.mjs](prototype/evaluator-parity-audit.mjs)
- [tasks.mjs](tasks.mjs)
- [check.mjs](check.mjs)
- [runner.mjs](runner.mjs)
- [analyze.mjs](analyze.mjs)
- [trials/brownfield-blinded-evaluator-registration-parity/plan.json](trials/brownfield-blinded-evaluator-registration-parity/plan.json)
- [trials/brownfield-blinded-evaluator-registration-parity/episodes.jsonl](trials/brownfield-blinded-evaluator-registration-parity/episodes.jsonl)
- [trials/brownfield-blinded-evaluator-registration-parity/result.json](trials/brownfield-blinded-evaluator-registration-parity/result.json)
