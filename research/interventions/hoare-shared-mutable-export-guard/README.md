# Hoare Shared-Mutable-Export Guard

## 1. What failure did you observe, and where is the evidence?

When extending request-scoped middleware, option resolvers, or sandbox builders in multi-file Node.js/TypeScript repositories, builders regularly start from an imported shared configuration object (`export const DEFAULT_CORS_CONFIG = { ... }` in `src/config/*-defaults.mjs`) using either a top-level shallow spread (`const draft = { ...DEFAULT_CORS_CONFIG }`) or a nullish fallback (`const base = { ...(opts.base ?? DEFAULT_QUERY_CONTEXT) }`). Two multi-file representation-exposure traps escape single-request unit tests (`npm test`):

1. **In-Place Deep-Merge Helper Aliasing (`mergeConfig(draft, patch)`):** Top-level `{ ...SHARED }` leaves nested arrays and sub-objects (`allowedOrigins`, `preflight.methods`, `headers`) pointing to the exact same heap references as `SHARED`. Passing `draft` into an imported in-place merge utility (`src/utils/config-merge.mjs`) mutates `SHARED`'s nested collections permanently across subsequent requests and untouched sibling consumers (`src/services/public-status-cors.mjs`).
2. **Egress Representation Exposure of Untouched Nested Arrays:** Even when an agent manually clones the 2–3 nested fields mentioned in a feature ticket (`{ ...src, hints: [...], timeouts: {...} }`), any *unmentioned* nested mutable array on `SHARED` (e.g., `auditTrail: []`, `queryTrace: []`, `boundPaths: []`) remains aliased on the returned object and is mutated post-return by an untouched 1-hop service caller (`context.queryTrace.push(...)` in `src/services/query-runner.mjs`), leaking tenant state into subsequent requests and sibling modules.

Inspecting [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs) (`lines 1586–1637`) shows that `@pathguided/modulator`'s post-`edit`/`write` `onToolResult` hook currently emits `$0-LLM` structural notes for unread edit coherence (`buildUnreadCoherenceNote`) and generated-file provenance (`resolveCodegenProvenance`), but emits **zero signal** when an edit mutates or exposes shared mutable module exports.

In our 90-episode prospective trial (`trials/multifile-shared-export-aliasing-guard/`, 10 synthetic 13-file Node.js ESM service workspaces), unguided `stock-edit-hook` passed only **`16/30` (`53.3%`)** (`4/10` on `Mistral 5 Nano` with `6/10` cross-request shared-state leaks; `8/10` on `DeepSeek V4.1` with `2/10` shared-state leaks; `4/10` on `HY4.1 Flash` with `6` pre-edit cutoffs).

## 2. Which concept might explain the failure?

- **Data-Representation Isolation & Representation Exposure — C.A.R. Hoare (1972), *"Proof of Correctness of Data Representations,"* *Acta Informatica* 1(4):271–281:** Hoare proved that a concrete data representation preserves its abstract module invariant across operations only if no operation leaks a mutable alias of internal representation state across the abstraction boundary (*representation exposure*). In JavaScript/TypeScript ESM modules, `export const DEFAULT_* = { ... }` acts as a process-wide singleton representation: top-level shallow spread `{ ...DEFAULT_* }` copies references at depth 1 while violating representation isolation at depth $\ge 2$ on both ingress (`mergeConfig(draft, ...)`) and egress (`caller.returnedObj.trace.push(...)`).
- **Distinguishing analogy from evidence:** Hoare's representation invariant explains why single-call unit tests fail to detect depth-2 aliasing (the invariant breaks only upon sequential composition $op_1; op_2$ or concurrent sibling reads). Whether a `$0-LLM` (`< 2ms`) static taint slice naming the exact mutation/egress line, shared `export const` definition, mutating helper/caller site, and sibling consumer outperforms matched-trigger generic immutability prose is tested directly here.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Exact Modulator Integration Point:** Plugs into `onToolResult` post-`edit`/`write` in [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs) (`lines 1586–1637`), sharing the standard `<= 4` deliveries/session cap and `(editedPath, sharedSym)` `Set` deduplication used by `codegenProvenanceDeliveries`.
- **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 2ms`):** Fires on successful `edit` or `write` of non-test JS/TS source files when static taint analysis on `nextText` detects in-place nested mutation or egress representation exposure of an imported or module-level mutable object/collection constant (suppressing cleanly when `structuredClone(...)`, `JSON.parse(JSON.stringify(...))`, or complete nested cloning covers all nested keys).
- **Three Arms Tested (prompts, tools, `effort: low`, `temperature: 0`, `maxTokens: 24000`, and `<= 8` multi-turn JSON tool steps held strictly fixed):**
  1. `stock-edit-hook` (`primary[0]`): Standard post-`edit`/`write` acknowledgment with zero shared-export aliasing signal.
  2. `matched-trigger-shared-immutability-prose` (matched-trigger active control): Fires on the exact same `$0-LLM` Hoare taint trigger and deduplication key, appending a 2-sentence generic reminder (*"This edit mutates an imported or module-level shared default configuration or a shallow copy of its nested properties. Ensure per-request transformations clone nested arrays, maps, and sub-objects rather than mutating shared module state across calls."*) with no `file:line` slice.
  3. `hoare-shared-export-alias-slice` (`primary[1]`): Emits a 4-to-5-line representation-exposure slice (`<= 4` deliveries/session) naming: (a) exact mutation or egress line + mechanism (including 1-hop imported first-arg mutating helpers like `mergeConfig` at `src/utils/config-merge.mjs:L1` or 1-hop downstream caller mutations at `src/services/*.mjs:L<line>`), (b) defining `export const DEFAULT_*` file and line, and (c) untouched sibling consumer file and line.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `hoare-shared-export-alias-slice` will drive `cross_request_shared_state_leak` failures toward `0` and outperform `matched-trigger-shared-immutability-prose` on compact builders (`Mistral 5 Nano`) that ignore generic immutability prose once single-request `npm test` passes.
- **Harm / Reversal Regimes:**
  1. **Intentional Process-Wide Caches, Registries, and Metrics Counters:** Module-level `Map`/`Set` singletons named `CACHE`, `REGISTRY`, or `METRICS` are *intended* to mutate across requests; production deployment must scope the detector to immutable default/template patterns (or require both a shallow-copy cue `{ ...X }` / fallback `?? X` and an uncloned nested mutation/egress site) so legitimate stateful caches are never flagged.
  2. **Non-Cloneable Fields (`Function`, `AbortSignal`, Socket Handles):** Recommending `structuredClone(...)` on objects carrying callbacks or streams throws `DataCloneError`; the guidance text therefore offers *"Use `structuredClone(...)` (or deep-clone every nested array/map/sub-object level)"*.
  3. **Pre-Edit Reasoning Cutoff Variance on `tencent/hy4.1-flash`:** On thinking endpoints that already use `structuredClone` whenever they edit (`0/30` leaks across all arms) but suffer high pre-edit `24k`-token cutoff variance (`edits = 0, deliveries = 0`), post-edit hooks cannot fire before cutoffs occur.

## 5. Prospective Multi-File Trial Results (`trials/multifile-shared-export-aliasing-guard/`)

- **Pre-Registration & 4-Mutant Grader Verification:** `planHash = c965e85c926a1e9a1ffcc850259b9f6dc91adb3d68d39928750aec9d7a0e3582` (`10` 13-file Node.js ESM service workspaces: `5` `shallow_spread_nested_mutation` + `5` `fallback_nullish_direct_alias`; `40/40` mutants rejected at `0%`, `20/20` Mutant-1 & Mutant-2 shallow/egress leaks caught by `detectHoareSharedExportMutation`, `0/10` false positives on clean reference builds; disjoint 2-task scratch calibration landed at `3/6 = 50.0%` with `0` cutoffs before freezing `plan.json`).
- **Total Spend:** `$0.112253` across 90 multi-turn episodes (`budgetUsd: 0.24`).

### Pooled Summary (`30` episodes / arm)

| Arm | Total Passes | `DeepSeek + Mistral` Passes | Shallow-Spread (`15`) | Nullish-Fallback (`15`) | Cross-Request Leaks | Cutoffs (`C`) | Total USD |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `stock-edit-hook` (`primary[0]`) | `16/30` (`53.3%`) | `12/20` (`60.0%`) | `9/15` (`60.0%`) | `7/15` (`46.7%`) | `8/30` | `6` | `$0.037057` |
| `matched-trigger-shared-immutability-prose` | `24/30` (`80.0%`) | `17/20` (`85.0%`) | `12/15` (`80.0%`) | `12/15` (`80.0%`) | `3/30` | `3` | `$0.033881` |
| `hoare-shared-export-alias-slice` (`primary[1]`) | **`24/30` (`80.0%`)** | **`20/20` (`100.0%`)** | `10/15` (`10/10` non-HY) | `14/15` (`10/10` non-HY) | **`0/30` (`-100%`)** | `6` | `$0.041315` |

### Per-Model Paired Outcomes

| Model (`provider pin`, `effort`) | `stock-edit-hook` | `matched-trigger-shared-immutability-prose` | `hoare-shared-export-alias-slice` | Valid `F->P` / Losses vs Stock | vs Prose | Cost / Pass (Stock $\to$ Prose $\to$ Hoare) | Mean Time | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `low`) | `8/10` (spr:`3/5`, nul:`5/5`, leaks:`2`) | **`10/10`** (leaks:`0`) | **`10/10`** (spr:**`5/5`**, nul:**`5/5`**, leaks:**`0`**) | **`+2` / `0`** (`+2` net) | `0` / `0` | `$0.000627` $\to$ `$0.000536` $\to$ **`$0.000523` (`-16.6%`)** | `13.4s` $\to$ **`12.7s` (`-0.7s`)** | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `low`) | `4/10` (spr:`3/5`, nul:`1/5`, leaks:`6`) | `7/10` (spr:`4/5`, nul:`3/5`, leaks:`3`) | **`10/10`** (spr:**`5/5`**, nul:**`5/5`**, leaks:**`0`**) | **`+6` / `0`** (`+6` net) | **`+3` / `0`** | `$0.001161` $\to$ `$0.000696` $\to$ **`$0.000592` (`-49.0%`)** | `8.3s` $\to$ `11.2s` (`+3.0s`) | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`, `low`) | `4/10` (leaks:`0`, `6C` pre-edit) | `7/10` (leaks:`0`, `3C` pre-edit) | `4/10` (leaks:`0`, `6C` at `deliveries=0`) | `+0` valid (`+3 C->P`) / `-3` (`P->C` at `d=0`) | `+0` / `-3` | `$0.006848` $\to$ `$0.003377` $\to$ `$0.007540` | `84.1s` $\to$ `89.6s` (`+5.5s`) | **`retire`** |

### Key Mechanism Findings

1. **`20/20` (`100.0%`) Sweep & `0/30` Shared-State Leaks Across `DeepSeek V4.1` and `Mistral 5 Nano`:** Across all 20 tasks on `DeepSeek V4.1` and `Mistral 5 Nano`, `hoare-shared-export-alias-slice` eliminated **100% (`8/8 -> 0/8`)** of cross-request shared-state leaks with **zero paired losses (`+8 valid / 0 losses`)**, cutting `Mistral 5 Nano` cost per pass by **49.0%** (`$0.001161 -> $0.000592`) and `DeepSeek V4.1` cost per pass by **16.6%** (`$0.000627 -> $0.000523`, `-682ms` faster).
2. **Why Exact Representation-Exposure Slices Beat Matched-Trigger Prose on `Mistral 5 Nano` (`7/10 -> 10/10`, `+3 / 0 losses`):** Under `matched-trigger-shared-immutability-prose`, the warning fired on `8/10` episodes, yet `Mistral 5 Nano` performed a follow-up repair edit (`editCalls === 2`) on only **`1/8` (`12.5%`)** warned episodes—leaving `3/10` tasks (`cors-origin`, `cache-invalidation`, `search-ranking`) broken once single-request `npm test` passed. Under `hoare-shared-export-alias-slice`, naming the exact uncloned nested array, mutating helper/caller line, and sibling consumer increased follow-up self-repair edits to **`7/10` (`70.0%`)** (`meanEditCalls: 1.00 -> 1.10 -> 1.70`) and resolved every single leak (`10/10`).
3. **Forensic Isolation of `tencent/hy4.1-flash`'s `retire` Verdict (`0/30` Leaks, `6/6` Cutoffs at `deliveries === 0`):** On `HY4.1 Flash`, `sharedStateLeakFails` was **`0/30` across all three arms**—every finished episode passed (`4/4` `stock`, `7/7` `prose`, `4/4` `hoare`). Crucially, **all `6/6` failures on `hoare-shared-export-alias-slice` occurred with `deliveries === 0`** (`5/6` at `editCalls === 0` before any edit was attempted, when the prompt history was byte-identical to `stock-edit-hook`), while the **1 episode where the Hoare slice actually fired (`job-worker-sandbox-limits`, `deliveries = 1, editCalls = 2`) passed (`P`)**. Because `3` baseline passes suffered stochastic pre-edit `24k` cutoffs (`P -> C`), our frozen `decisions.mjs` rule honestly records `retire` on `tencent/hy4.1-flash`, reinforcing family-scoped activation (`enable` on `DeepSeek` and `Mistral`; `disable` on `HY4.1 Flash`).

## 6. Offline Verification

```bash
node research/interventions/hoare-shared-mutable-export-guard/check.mjs
node research/interventions/hoare-shared-mutable-export-guard/analyze.mjs
node research/trials/registry.mjs
```
