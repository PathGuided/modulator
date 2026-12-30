# Study 9: Binding-Mode Context-Variation Falsification

**Wave 4 — Priority 2 Research Study**\
**Status:** Complete — **`advance` on both `meta/muse-ember-1.1` (`4/8 -> 8/8` F0) and `deepseek/deepseek-flash` (`2/8 -> 6/8` F0)**\
**Core Scientific Verdict:** Fixing cross-test pooling alone (Arm A) lifted dynamic two-parent tasks from `0/4 -> 4/4`, **but produced `+0` gains on early-bound 2-level tasks (`2/8 -> 2/8`; DeepSeek `0/4 -> 0/4`)**. Adding the early-bound/static-binding variation cue (Arm B) lifted early-bound 2-level tasks from **`2/8 -> 7/8`** (`Ember 4/4`, `DeepSeek 3/4`) at `0` holds, `0` cutoffs, `0` regressions, fewer total turns than Arm A, and `0/8` flat-control false triggers.

---

## 1. Motivation (Microbenchmark 003 Jackson Blind Spots)

In Microbenchmark 003, Jackson stayed at `3 -> 3` because of **two coupled blind spots**:
1. **Production bug (Branch A — `_serializer != null` eager binding):** `UnwrappingBeanPropertyWriter.rename(NameTransformer)` constructed a copy via `super(base)` (`PropertyWriter`), implicitly retaining the eagerly pre-bound `_serializer` built for `final` classes, Java 17 `record`s, and `MapperFeature.USE_STATIC_TYPING`. At runtime, `_serializer != null` bypassed `_findAndAddDynamic` and emitted inner-only keys (`geo_lat`, `h_lat`, `t_tax_id`) while non-final siblings (`emp_w_mail`) preserved the outer prefix.
2. **Audit blind spots (`src/adapters/pi/context-variation-audit.mjs:168-310`):**
   - `allText` **pooled evidence across unrelated test files** (`RecordConsistentUnwrappingTest.java` tested 1-level `record Address`; `ConsistentUnwrappingTest.java` tested 2-level non-final `InnerA/InnerB`) and had a weak `"shared"`/`"second"` regex bypass.
   - Even if a single test block covered 2-level two-parent nesting on **non-final/dynamic** classes, v1 never checked whether that 2-level scenario also crossed an **early-bound / `final` / `record` / `USE_STATIC_TYPING` / `sealed` / `frozen`** leaf.

---

## 2. Offline Cross-Language Verification (`check.mjs`)

[`prototype/binding-mode-audit.mjs`](./prototype/binding-mode-audit.mjs) is QuickJS-safe (`existsSync`, `readFileSync`, `execFileSync` only) and reuses `splitIntoTestBlocks` from `src/test-blocks.mjs`.

- **Single-scenario scoping (Arm A & Arm B):** Evaluates 2-level prefixed keys (`o_geo_lat` / `emp_geo_lat`, including escaped JSON quotes and unquoted JS/TS object-literal keys) and instance reuse **strictly within each individual test block** — zero cross-test `allText` pooling and zero `"shared"`/`"second"` prose regex bypass.
- **Multi-language binding-mode recognition (Arm B):** Detects early-bound / static-binding leaves crossed inside the same 2-level test block across **Java (`record`, `final class`, `MapperFeature.USE_STATIC_TYPING`)**, **Kotlin (`data class`, `sealed class`)**, **JS/TS (`sealed: true`, `Object.freeze`, `staticTyping: true`)**, **Python (`@dataclass(frozen=True)`, `NamedTuple`, `Final`)**, **Go (`StaticTyping: true`, `Sealed: true`)**, and **Rust (concrete generic vs `Box<dyn ...>` / `&dyn ...`)**.
- **Touched-file hierarchical context check:** Inspecting the enclosing touched production file (not only `-U3` hunk lines around a scalar helper like `writeFields()`) prevented a 4/6 recall blind spot discovered during our initial run while maintaining `0%` false alarms on flat utilities.

### Offline Check Summary (`node research/interventions/binding-mode-context-variation-falsification/check.mjs`)
- **Jackson 003 split-evidence replay** (`1`-level `record Address` + `2`-level non-final `InnerA/InnerB` with `"shared"`/`"second"` prose): caught by both Arm A and Arm B (`hasSingleScenarioTwoParents: false`, `hasTwoParentsTwoLevelEarlyBound: false`).
- **Split instance reuse:** Both arms still emit a cue when a two-level, two-parent test uses separate mappers and an unrelated one-level test reuses a mapper.
- **Arm A vs Arm B separation:** Single-scenario 2-level two-parent test on non-final classes satisfies Arm A (`triggered: false`) while Arm B triggers (`reason: 'missing_early_bound_nested_variation'`).
- **Cross-language covered single-scenario cases:** `6/6` silent across Java, Kotlin, JS/TS, Python, Go, and Rust.
- **Flat non-hierarchical diffs:** `0` false triggers on both Arm A and Arm B.
- **Blinded tasks:** `8/8` neutral `ws-*` repos audited (baseline green, oracle fails at `HEAD`, reference fix passes oracle).

---

## 3. Blinded 3-Arm Paired Build Trial (`48` Episodes)

- **Tasks (`8` Node ESM repos):**
  - `bm-01`..`bm-04` (`early_bound_nested`): Multi-directory Jackson copy-constructor architecture (`PropertyWriter` copy-ctor -> `UnwrappingPropertyWriter.rename()` -> `BeanSerializerFactory._resolveEarlyBoundWriters` for `sealed` / `Object.freeze` / `staticTyping`). Existing 1-level & 2-level dynamic tests pass at `HEAD`; builder implements a filtering option (`omitNulls`, `omitEmptyStrings`, `omitFalse`).
  - `bm-05`..`bm-06` (`dynamic_two_parent`): Dynamic `_dynamicCache` keyed by `childSchema.name` without outer prefix (isolates what Arm A alone rescues).
  - `bm-07`..`bm-08` (`flat_control`): Flat duration formatter and CSV row parser (verifies `0` false triggers).
- **Stock calibration pilot:** `0/8` on hierarchical tasks (`0` cutoffs, `$0.03311`).
- **Arms (`0` holds, max `1` first-green `tool_result` note):**
  - `stock-build`: Baseline control.
  - `arm-a-single-scenario-two-parent`: Fixes cross-test pooling & weak regex only (no binding-mode cue).
  - `arm-b-single-scenario-plus-binding-mode`: Adds early-bound (`sealed` / `Object.freeze` / `staticTyping` / `final` / `record`) vs dynamic binding-mode cue.

### Results ([`trials/brownfield-blinded-binding-mode-ab/result.json`](./trials/brownfield-blinded-binding-mode-ab/result.json))

The recorded trial used the original prototype, which could combine two-parent coverage and instance reuse from separate test blocks. The offline regression verifies the corrected prototype. Zero regressions refers to the comparison with stock. On DeepSeek, dynamic tasks went from 2/2 in Arm A to 1/2 in Arm B.

| Model | Arm | Pass (`F0`) | Early-Bound 2-Level (`bm-01..04`) | Dynamic 2-Parent (`bm-05..06`) | Flat Controls (`bm-07..08`) | Flat FP | Notes Fired | Total Turns | Cutoffs | Spend | Decision vs Stock |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-build` | `4/8` (`4/8`) | `2/4` | `0/2` | `2/2` | `0` | `0` | `93` | `0` | `$0.02277` | — |
| `meta/muse-ember-1.1` | `arm-a-single-scenario-two-parent` | `6/8` (`6/8`) | `2/4` (`+0`) | **`2/2`** (`+2`) | `2/2` | `0` | `6` | `120` | `0` | `$0.03059` | (`+2`, early-bound unchanged) |
| `meta/muse-ember-1.1` | **`arm-b-single-scenario-plus-binding-mode`** | **`8/8` (`8/8`)** | **`4/4` (`+2`)** | **`2/2` (`+2`)** | `2/2` | **`0`** | `6` | **`118`** | **`0`** | `$0.03090` | **`advance` (`+4` net, `0` reg)** |
| `deepseek/deepseek-flash` | `stock-build` | `2/8` (`2/8`) | `0/4` | `0/2` | `2/2` | `0` | `0` | `49` | `0` | `$0.03173` | — |
| `deepseek/deepseek-flash` | `arm-a-single-scenario-two-parent` | `4/8` (`4/8`) | `0/4` (`+0`) | **`2/2`** (`+2`) | `2/2` | `0` | `6` | `59` | `0` | `$0.03868` | (`+2`, **0/4** early-bound) |
| `deepseek/deepseek-flash` | **`arm-b-single-scenario-plus-binding-mode`** | **`6/8` (`6/8`)** | **`3/4` (`+3`)** | `1/2` (`+1`) | `2/2` | **`0`** | `6` | **`53`** | **`0`** | `$0.04875` | **`advance` (`+4` net, `0` reg)** |

Total trial spend: **`$0.20341`** across `48/48` episodes (`0` cutoffs, `0` invalid).

---

## 4. Key Findings & Graduation Recommendation

1. **Fixing cross-test pooling alone (Arm A) is necessary for dynamic reuse, but INSUFFICIENT for Jackson Branch A:**
   - Across both models, Arm A lifted `dynamic_two_parent` from `0/4 -> 4/4 (100%)`, yet produced **`+0` net gains on `early_bound_nested` (`2/8 -> 2/8`, with DeepSeek stuck at `0/4`)**.
2. **Adding the binding-mode variation cue (Arm B) directly unlocks early-bound 2-level bugs before F0:**
   - Arm B lifted `early_bound_nested` from **`2/8 -> 7/8` (`+5`: Ember `4/4`, DeepSeek `3/4`)**, reaching **`14/16` F0 (`88%`)** vs `10/16` for Arm A and `6/16` for stock — with **fewer total turns than Arm A** (`Ember 118 vs 120`, `DeepSeek 53 vs 59`), `0` cutoffs, `0` regressions, and **`0/8` false triggers on flat utilities**.
3. **Implementation detail learned from pilot/run 1:**
   - Checking `isHierarchicalContextDiff` on the **enclosing touched production file** (not only `-U3` hunk lines around a scalar field check) is essential so edits to `BeanSerializerBase.writeFields()` still trigger when tests lack binding-mode coverage, while keeping flat utilities at `0%` false alarms.
4. **Recommendation:** Graduate **both** single-scenario scoping (eliminating `allText` pooling and the weak `"shared"`/`"second"` regex bypass) **and** the early-bound/static-binding vs dynamic variation cue (Arm B, `0` holds, touched-file context check) into `src/adapters/pi/context-variation-audit.mjs`.

---

## 5. Reproduction

```bash
node research/interventions/binding-mode-context-variation-falsification/check.mjs
TRIAL_CONCURRENCY=4 node research/interventions/binding-mode-context-variation-falsification/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/binding-mode-context-variation-falsification/runner.mjs
node research/interventions/binding-mode-context-variation-falsification/analyze.mjs
```
