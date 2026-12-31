# Shared-Core Alternate-Integration & Opaque-Issue Body-Signature Test Selection (Study 16)

## What the trial supports

Advance the combined selector for further evaluation on DeepSeek Flash. It passed 8/8 tasks against 2/8 for the unit-first baseline, with six gains and no losses. Ember stays on hold. Both arms passed 8/8, so Ember missed the required two gains despite lower spend and fewer turns.

The frozen plan calls the baseline the current Rothermel ranking. The trial actually used a simplified unit-first sort. The [production selector](../../../src/adapters/pi/rothermel-verify.mjs) already draws from several subsystem buckets and can include slow tests in a mixed batch. Compare against that implementation before deciding on production adoption.

The three shared-graph Python tasks each supply the target path as a simulated search hit. Each has only one integration suite, and all three still surface it offline with no hits when the initial test is marked verified. The trial measures the combined selector and cannot isolate the benefit of search history. The two controls per model measure whether the selector recommended a slow suite, regardless of what the model ran.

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
  - **Python shared-graph mirror (22 files, 4 production + 14 unit + 4 integration/alt-source):** The baseline omitted all integration tests. The proposed selector included the alternate-source integration suite marked as a search hit within eight slots.
  - **JS ORM mirror (19 files, 2 production + 15 descriptive + 2 opaque `GHxxxx`):** The baseline omitted `GH4102.test.mjs`. The proposed selector rescued `GH4102.test.mjs` via composite-PK body signature while skipping unrelated `GH9001.test.mjs` within `8/8` slots.
  - **Fast single-module control (Commander-scale CLI):** `isSharedCore = false`, `0` slow integration suites leaked.
- **Optional replay of 26 archived patches from `005` and `006/007`** checks signature extraction only. The replay verified that `extractDiffBodySignatures` extracts `composite_key_array + nullable_snapshot_key` on `MikroORM 006` and `shared_graph_resolution` on `Conan 2`.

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
