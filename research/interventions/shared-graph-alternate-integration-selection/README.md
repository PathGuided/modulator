# Shared-Core Alternate-Integration & Opaque-Issue Body-Signature Test Selection (Study 16)

## Promotion Recommendation

- **Recommendation:** **Promote to `src/` for `both` profiles** inside existing Rothermel affected-test selection (within the identical 8-file cap, 0 new builder finish holds).
- **Per-model verdicts (32 live executable Python + Node ESM episodes, `$0.04685` total spend):**
  - **`deepseek/deepseek-flash` (`marathoner`):** **`advance`** — **`2/8 (FFFFFFPP) -> 8/8 (PPPPPPPP)` (`+6` net gains on `6/6` defects, `0` losses, `targetsSurfaced: 0/6 -> 6/6`, `slowControlLeaks: 2 -> 0`, `-52%` cost per pass `$0.00483 -> $0.00233`)**; lifted shared-core alternate-integration recovery from `0/3 -> 3/3` and opaque `GHxxxx`/`issue_*` composite-PK regression recovery from `0/3 -> 3/3`.
  - **`meta/muse-ember-1.1` (`sprinter`):** **`hold`** on strict pass-count delta (`8/8 -> 8/8` because Ember proactively ran whole-repo `unittest discover`/`node --test` on compact workspaces), while still delivering **`targetsSurfaced: 0/6 -> 6/6`**, **`slowControlLeaks: 2 -> 0`**, **`-10%` spend (`$0.00978 -> $0.00877`)**, **`-22%` latency (`107.9s -> 84.3s`)**, and fewer turns (`74 -> 69`) — directly closing the `Conan 2` blind spot where whole-repo test execution is infeasible.
- **Control false-positive / slow-integration leakage count:** **`0/4` (`0.0%`)** slow integration leaks on fast single-module edits (`Commander`-scale CLI & `Chi`-scale router controls), down from **`4/4` (`100%`)** on stock.

---

## Problem & Algorithm (`$0` LLM, Zero Hardcoded Filenames/Issue IDs, 8-File Cap Preserved)

Implemented in QuickJS-safe, 100% self-contained [shared-graph-selection.mjs](prototype/shared-graph-selection.mjs):

1. **Shared-Core Alternate-Integration & Search-Hit Slot Reservation (`2` of `8` slots):**
   - Activates **only** when modified production files sit in a high-fan-in core/graph/model layer (`>= 12` reverse-importing affected test files across `>= 3` distinct subsystem buckets).
   - Reserves **1 slot** for the highest-signal unverified integration test (`test/integration/**`, `tests/integration/**`, `functional/`, `e2e/`).
   - Reserves **1 slot** for an unverified **alternate-feature subsystem bucket** (not matching primary modified-file stems), prioritizing unverified paths surfaced in session `grep`/`rg` search hits (`searchHitPaths`).
   - On fast single-module edits (`< 12` affected tests or `< 3` buckets), **never pulls slow unrelated integration suites**.
2. **Body-Signature Rescue for Opaque Issue-Numbered Regression Suites (`^(?:gh|issue|bug|pr|ticket)[-_]?\d+` /i):**
   - Extracts modified symbols and structural data-shape signatures from the production diff (`composite_key_array`, `nullable_snapshot_key`, `shared_graph_resolution`) and scores the **body content** of opaque ticket-named test files against those signatures.
   - Rescues high-affinity opaque regression tests (`bodyScore >= 12`, up to 1–2 slots within the 8-file cap) while leaving unrelated opaque issue files (`GH9001`) outranked.

Zero hardcoded filenames or ticket numbers (`GH3737`, `cmaketoolchain`, `platform_requires`, `EntityManager`, etc.) appear anywhere in the prototype.

---

## Offline Verification Gate ([check.mjs](check.mjs) — `0.96s`)

- **Scale Mirrors + 8 Executable Workspaces:** `TP = 8, FP = 0, TN = 4, FN = 0` (`100%` precision & recall):
  - **Conan-scale Python shared-graph mirror (26 files, 14 unit + 4 integration/alt-source):** Stock surfaced `0` integration / `0` search-hit suites; proposed surfaced **both** integration and search-hit alternate-source suites within `8/8` slots.
  - **MikroORM-scale JS ORM mirror (19 files, 15 descriptive + 2 opaque `GHxxxx`):** Stock starved `GH4102.test.mjs`; proposed rescued `GH4102.test.mjs` via composite-PK body signature while skipping unrelated `GH9001.test.mjs` within `8/8` slots.
  - **Fast single-module control (Commander-scale CLI):** `isSharedCore = false`, `0` slow integration suites leaked.
- **Dynamic Replay Across All 26 Graded `005` + `006/007` Patches:** Verified `extractDiffBodySignatures` extracts `composite_key_array + nullable_snapshot_key` on `MikroORM 006` and `shared_graph_resolution` on `Conan 2`.

---

## Blinded Paired Executable Trial (`brownfield-blinded-shared-graph-selection`)

- **Design:** 32 episodes (8 neutral `ws-*` Python/Node workspaces × 2 arms × 2 pinned models: `openrouter-meta/meta/muse-ember-1.1` and direct `deepseek/deepseek-flash`), identical 8-file cap, 0 extra finish holds, total spend **$0.04685**.

| Model | Arm | Pass | Marks (`sg-01..08`) | Shared-Core Int | Opaque Issue | Targets Surfaced | Controls | Slow Leaks | Turns | Spend | Decision |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-unit-first-selector` | 8/8 | `PPPPPPPP` | 3/3 | 3/3 | 0/6 | 2/2 | 2 | 74 | $0.00978 | — |
| `meta/muse-ember-1.1` | **`alternate-integration-and-issue-body`** | **8/8** | **`PPPPPPPP`** | **3/3** | **3/3** | **6/6** | **2/2** | **0** | **69** | **$0.00877** | **`hold`** |
| `deepseek/deepseek-flash` | `stock-unit-first-selector` | 2/8 | `FFFFFFPP` | 0/3 | 0/3 | 0/6 | 2/2 | 2 | 25 | $0.00965 | — |
| `deepseek/deepseek-flash` | **`alternate-integration-and-issue-body`** | **8/8** | **`PPPPPPPP`** | **3/3** | **3/3** | **6/6** | **2/2** | **0** | 43 | $0.01865 | **`advance`** |

---

## Artifacts

- [prototype/shared-graph-selection.mjs](prototype/shared-graph-selection.mjs)
- [tasks.mjs](tasks.mjs)
- [check.mjs](check.mjs)
- [runner.mjs](runner.mjs)
- [analyze.mjs](analyze.mjs)
- [trials/brownfield-blinded-shared-graph-selection/plan.json](trials/brownfield-blinded-shared-graph-selection/plan.json)
- [trials/brownfield-blinded-shared-graph-selection/episodes.jsonl](trials/brownfield-blinded-shared-graph-selection/episodes.jsonl)
- [trials/brownfield-blinded-shared-graph-selection/result.json](trials/brownfield-blinded-shared-graph-selection/result.json)
