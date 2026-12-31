# Study 30: Hidden-Symbol Namespace Visibility, Diagnostic-Reason Pair & Real-Artifact Polarity Audit

- **Status:** `deepseek/deepseek-flash`: **`advance`** (**+4 net gains, 0 losses, 8/8 pass**); `meta/muse-ember-1.1`: **`retire`** (for builder advisory: `6/8 → 6/8`, `+2/-2` on a high `6/8` stock baseline, `disc 0/6 → 3/6`); **0.0% control FP**
- **Intervention Slug:** `hidden-symbol-namespace-collision-and-fallback-reason-pair-audit`
- **Delivery Mode:** `$0` pre-F0 / post-repair **1-bullet green-test advisory** (`tool_result` on first green test run, `max 1` delivery) and/or evidence-backed isolated-reviewer block — **zero mandatory builder finish-refusal holds**.

## Problem & Motivation

Three recurring defects evade single-path unit tests and cause post-`F0` regressions or persistent low scores:

1. **Sub-check A (`internal_stub_symbol_visibility_collision_pair`):** Compiler/resolver code inserts synthetic/hidden alias stubs (`__layered_stub`, `__synthetic_stub`, `StubAlias`) into a shared symbol/rule index (`hashMapAdd(rules, ...)`, `symbolMap.set(...)`). When an overlapping child package shares that name, the hidden stub triggers a false package-vs-rule collision or leaks into visible exports.
2. **Sub-check B (`option_conditioned_diagnostic_reason_pair`):** A diagnostic reason selector falls back to a specialized reason (`untrusted_*`) purely because an optional policy list is non-empty (`list.length > 0 ? 'untrusted_*' : 'disallowed_*'`) without guarding on actual call/invocation shape — misclassifying plain variables when the list is configured.
3. **Sub-check C (`real_tool_manifest_and_clause_polarity_matrix`):**
   - *Mode C1 (`clause_polarity_asymmetry`):* A shared `validate_rules(..., kind)` helper accepts an `allow`-only option (`respect_public_api` / `respectPublicApi`) on `deny` rules as well.
   - *Mode C2 (`real_manifest_artifact`):* A strict compiled-manifest reader (`read_manifest_checked` / `readManifestChecked`) is tested only with synthetic hand-built fixtures and rejects genuine tool-generated manifests.

## Mechanism (`prototype/hidden-symbol-and-reason-pair-audit.mjs`)

A standalone, QuickJS-safe, zero-LLM diff/workspace auditor (`detectHiddenSymbolAndReasonPairGaps` + `buildStudy30ReviewerBlock`):

- **Sub-check A:** Flags synthetic/hidden stub aliases registered into shared rule/symbol maps unless tests cover an overlapping child package/namespace asserting bare-name resolution without collision or export leakage.
- **Sub-check B:** Flags bare config-list presence fallback reason ternaries (`untrusted_*` vs `disallowed_*`) unless a single test with a non-empty list asserts both reasons side by side.
- **Sub-check C:** Flags shared `validate_rules(..., kind)` allowing `respect_public_api` across polarities without a `deny`-rejection test, or strict manifest readers tested only on synthetic fixtures without a real builder/compiler artifact test.

## Offline Verification (`check.mjs`)

`node research/interventions/hidden-symbol-namespace-collision-and-fallback-reason-pair-audit/check.mjs` verifies four gates (~3.5s):

| Gate | Scope | Result |
|---|---|---|
| **Blindness & Anti-Leak** | Prototype, tasks, runner | **0** forbidden benchmark/task tokens; **0** spoiler comments |
| **Synthetic Matrix** | 16 fixtures across 5 languages (Go, JS/TS, Python, Elixir, Rust) | **TP=8, FP=0, TN=8, FN=0** (100% precision & recall) |
| **Executable Workspaces** | 8 multi-file brownfield repos (Go, Node ESM, Python 3) | **6/6** targets flagged live & failing hidden oracles; **2/2** controls silent & passing |
| **Archived Real-Run Replay** | 136 archived patches from `011` and `010` | All three `011` Ember targets fired (OPA, Svelte 2 and Elixir). All 13 named 6/6 controls and 106 unrelated patches stayed silent. Of 14 other patches in the target families, six fired and eight stayed silent. These 14 lack a target or control label and are reported separately. |

Archive replay reads candidate patches and control grades under `~/tmp-analysis/run-2026-12-31-{3,2}`. The check reports a skip if no archives are present. Git 1 passed 6/6 and is a control. Git 2 passed 5/6 and is in the unrelated group.

## Live Paired Executable Trial (`trials/brownfield-blinded-hidden-symbol-and-reason-pair-audit/`)

- **Design:** 8 multi-file brownfield workspaces (2 Sub A stub collisions, 2 Sub B fallback reasons, 2 Sub C clause polarity + real manifest, 2 clean controls) × 2 arms (`stock` vs `hidden-symbol-namespace-collision-and-fallback-reason-pair-audit`) × 2 pinned endpoints (`meta/muse-ember-1.1`, `deepseek/deepseek-flash`) = **32 blinded episodes**.
- **Calibration:** 4-task stock pilot ran first (`3/8 = 37.5%` stock pass rate, `$0.01544`).
- **Delivery Policy:** Identical neutral prompt across all arms and tasks; `detectHiddenSymbolAndReasonPairGaps` ran on the first green test `tool_result` (`max 1` bullet, `0` finish holds).

The recorded episodes used the original detector. The offline check now also covers a mixed pair in which only the call uses a populated list. The detector looks for inline lists or local options on single-line assertions in the same test. It does not trace arbitrary data flow. The trial results below describe the original run.

### Results (`$0.06417` total spend across 32 episodes)

| Model | Arm | Pass | Sub A (Stub Collision) | Sub B (Reason Pair) | Sub C (Polarity/Manifest) | Controls Preserved | Control False Prompts | Discriminating Tests | Net Gains / Losses | Turns | Spend | Verdict |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `deepseek/deepseek-flash` | `stock` | 4/8 | 0/2 | 1/2 | 1/2 | 2/2 | 0/2 | 1/6 | — | 43 | $0.01553 | — |
| `deepseek/deepseek-flash` | `audit` | **8/8** | **2/2** | **2/2** | **2/2** | **2/2** | **0/2** | **6/6** | **+4 / 0** | 50 | $0.02324 | **`advance`** |
| `meta/muse-ember-1.1` | `stock` | 6/8 | 1/2 | 2/2 | 1/2 | 2/2 | 0/2 | 0/6 | — | 92 | $0.01183 | — |
| `meta/muse-ember-1.1` | `audit` | 6/8 | **2/2** | 1/2 | 1/2 | **2/2** | **0/2** | **3/6** | 0 (`+2/-2`) | 93 | $0.01358 | **`retire`** |
| **Combined** | **stock → audit** | **10/16 → 14/16** | **1/4 → 4/4** | **3/4 → 3/4** | **2/4 → 3/4** | **4/4 → 4/4** | **0/4 (0.0%)** | **1/12 → 9/12** | **+6 / 2 (net +4)** | **135 → 143** | **$0.06417** | **`advance` (DeepSeek) / `retire` (Ember)** |

### Error Analysis & Promotion Notes

- **DeepSeek Flash Sweep (`advance`):** Cleared every pre-registered threshold with a perfect **8/8** pass rate (`+4` gains, `0` losses, `6/6` discriminating tests, `0%` control FP, only `+7` turns total).
- **Ember 1.1 (`retire` for builder advisory):** Stock already solved `6/8` tasks (`4/6` targets) on these compact workspaces, leaving little headroom (`+2` gains on Sub A / real manifest offset by `-2` non-adherence misses on Python tasks where the non-blocking 1-bullet advisory did not force edits). Notably, Ember still lifted discriminating test authoring from `0/6 → 3/6`, rescued Sub A `1/2 → 2/2`, and had `0/2` control FP.
- **Promotion Recommendation:** Promote as a `$0` pre-F0 / post-repair 1-bullet green-test advisory + reviewer block (`0` finish holds) for `deepseek/deepseek-flash`; keep out of the builder advisory for `meta/muse-ember-1.1` (consider only for isolated review, where the false-prompt rate on new patches remains unknown).

## Reproducing

```bash
# Offline gate: 16 synthetic fixtures + 8 executable workspaces + 136 real 011/010 runs
node research/interventions/hidden-symbol-namespace-collision-and-fallback-reason-pair-audit/check.mjs

# Live 4-task stock difficulty pilot
node research/interventions/hidden-symbol-namespace-collision-and-fallback-reason-pair-audit/runner.mjs --pilot

# Full 32-episode blinded paired trial + analysis
TRIAL_CONCURRENCY=6 node research/interventions/hidden-symbol-namespace-collision-and-fallback-reason-pair-audit/runner.mjs
node research/interventions/hidden-symbol-namespace-collision-and-fallback-reason-pair-audit/analyze.mjs
```
