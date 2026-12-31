# Study 29: Lifecycle Consumer Entry-Point & Request-Provenance Pair Audit

- **Status:** `advance` (`deepseek/deepseek-flash`: **+5 net gains, 0 losses**; `meta/muse-ember-1.1`: **+4 net gains, 0 losses, 8/8 pass**; **0.0% control FP**)
- **Intervention Slug:** `lifecycle-consumer-and-request-provenance-audit`
- **Delivery Mode:** `$0` pre-F0 / post-repair **1-bullet green-test advisory** (`tool_result` on first green test run, `max 1` delivery) and/or evidence-backed isolated-reviewer block — **zero mandatory builder finish-refusal holds**.

## Problem & Motivation

Four recurring structural defects slip past both initial `F0` tests and multi-round review repairs when tests rely on zero-dependency doubles or single-path probes:

1. **Sub-check A (`lifecycle_consumer_vs_synthetic_double`):** A dispatcher/server loops over child handlers/plugins and only provisions/initializes specific concrete types via a narrow type-switch or `instanceof` check (skipping arbitrary handlers implementing the generic `Provisioner`/`Initializer` interface). Zero-dependency synthetic test doubles mask the missing setup while real stateful handlers fail on uninitialized state at dispatch time.
2. **Sub-check B (`explicit_refresh_vs_implicit_lazy_load_pair`):** Production code invokes a lazy-load policy check unconditionally without guarding against explicit refresh/reload/alternate-path operations, misclassifying caller-initiated `refresh(..., attribute_names=[...])` on an expired relation as a forbidden implicit lazy load.
3. **Sub-check C (`explicit_vs_derived_provenance_and_nested_kind_pair`):**
   - *Mode C1 (`merged_provenance`):* Trigger-derived replacement candidates are mutated/appended directly into the explicit-request slice/field (`n.forceReplace = append(n.forceReplace, ...)`), collapsing provenance so unchanged-trigger cancellation wrongly cancels an explicit user request.
   - *Mode C2 (`ancestor_kind_overwrite`):* A member-access symbol collector initializes `kind = MemberField` and then overwrites `kind` with `EnvField`/`EnvMethod` whenever its root identifier belongs to the environment, misclassifying nested accesses (`a.b.c`).

## Mechanism (`prototype/lifecycle-and-provenance-audit.mjs`)

A standalone, QuickJS-safe, zero-LLM diff/workspace auditor (`detectLifecycleAndProvenanceGaps` + `buildLifecycleReviewerBlock`):

- **Sub-check A:** Flags narrow concrete-type lifecycle loops lacking generic interface provisioning (`Provisioner`, `Initializer`, `Configurable`, `typeof h.init === 'function'`, `hasattr`); clears only when tests run standalone setup → live dispatch with a real stateful handler.
- **Sub-check B:** Flags unconditional `check_lazy_load` / `checkLazyLoad` calls lacking an explicit refresh/reload/alternate-path guard (`alternate_effective_path`, `is_explicit_refresh`, `SQL_OK`, `from_refresh`, `populate_existing`); clears only when tests pair explicit named refresh (allowed) with implicit lazy access (denied).
- **Sub-check C:** Flags in-place mutation of explicit-request slices/lists in trigger-derivation code (clearing on paired explicit-vs-derived unchanged-trigger tests) OR env-root overwrites of `MemberField` kind (clearing on a single side-by-side probe asserting both root `env_field` and 2-level nested `a.b.c` `member_field`).

## Offline Verification (`check.mjs`)

`node research/interventions/lifecycle-consumer-and-request-provenance-audit/check.mjs` verifies four gates (~5.1s):

| Gate | Scope | Result |
|---|---|---|
| **Blindness & Anti-Leak** | Prototype, tasks, runner | **0** forbidden benchmark/task tokens; **0** spoiler comments |
| **Synthetic Matrix** | 16 fixtures across 5 languages (Go, Python, JS/TS, Java, Rust) | **TP=8, FP=0, TN=8, FN=0** (100% precision & recall) |
| **Executable Workspaces** | 8 multi-file brownfield repos (Go, Python 3, Node ESM) | **6/6** targets flagged live & failing hidden oracles; **2/2** controls silent & passing |
| **Archived Real-Run Replay** | **136** real archived patches (`011` + `010`, DeepSeek + Ember) | **TP=4/4** on all four `011` targets; **10/10** winning `010` `6/6` twins silent; **FP=0 / TN=104 (0.00% FP)** on unrelated runs. The remaining 18 attempts on the target families were unscored |

## Live Paired Executable Trial (`trials/brownfield-blinded-lifecycle-and-provenance-audit/`)

- **Design:** 8 multi-file brownfield workspaces (2 Sub A lifecycle setup, 2 Sub B explicit refresh vs lazy guard, 2 Sub C merged provenance + nested kind overwrite, 2 clean controls) × 2 arms (`stock` vs `lifecycle-consumer-and-request-provenance-audit`) × 2 pinned endpoints (`deepseek/deepseek-flash`, `meta/muse-ember-1.1`) = **32 paired episodes**.
- **Calibration:** 4-task stock pilot ran first (`2/8 = 25.0%` stock pass rate, `$0.01474`).
- **Blinding limitation.** All episodes used the same neutral prompt. The recorded control workspaces exposed “Clean Pipeline Control” and “Clean Loader Control” in their specifications and used the package names `cleanpipe` and `cleanorm`. These clues could affect control behavior. Future runs use neutral names.
- **Delivery.** The recorded runner could check again after a silent first green test. It delivered at most one bullet and imposed no finish holds. Future runs check only the first green test.
- **Scoring.** The original runner graded the workspace even after a session error. The saved episodes contain oracle outcomes without a separate session completion log. Future runs distinguish invalid sessions and cutoffs from failed tests. Only a stock failure paired with an audit pass counts as a gain.

### Results (`$0.06096` total spend across 32 episodes)

| Model | Arm | Pass | Sub A (Lifecycle) | Sub B (Refresh/Lazy) | Sub C (Provenance/Kind) | Controls Preserved | Control False Prompts | Discriminating Tests | Net Gains / Losses | Turns | Spend | Verdict |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `deepseek/deepseek-flash` | `stock` | 2/8 | 0/2 | 0/2 | 0/2 | 2/2 | 0/2 | 0/6 | — | 40 | $0.01445 | — |
| `deepseek/deepseek-flash` | `audit` | **7/8** | **1/2** | **2/2** | **2/2** | **2/2** | **0/2** | **4/6** | **+5 / 0** | 46 | $0.02266 | **`advance`** |
| `meta/muse-ember-1.1` | `stock` | 4/8 | 0/2 | 2/2 | 0/2 | 2/2 | 0/2 | 0/6 | — | 80 | $0.00952 | — |
| `meta/muse-ember-1.1` | `audit` | **8/8** | **2/2** | **2/2** | **2/2** | **2/2** | **0/2** | **6/6** | **+4 / 0** | 99 | $0.01434 | **`advance`** |
| **Combined** | **stock → audit** | **6/16 → 15/16** | **0/4 → 3/4** | **2/4 → 4/4** | **0/4 → 4/4** | **4/4 → 4/4** | **0/4 (0.0%)** | **0/12 → 10/12** | **+9 / 0** | **120 → 145** | **$0.06096** | **`advance`** |

### Error Analysis & Promotion Notes

- **Near-Sweep Lift with Zero Losses:** Combined oracle pass rate jumped from **6/16 (37.5%) → 15/16 (93.8%)** with **+9 net gains, 0 losses**, `0` cutoffs (`C`), `0` invalid (`I`), and **10/12** genuine discriminating tests authored (`0/12` in stock), with **3/4** on A, **3/4** on B and **4/4** on C. The DeepSeek JavaScript refresh episode passed without an advisory or a discriminating test.
- **Zero Control Friction:** **0/4 (0.0%)** control false prompts, **4/4** controls preserved, and only **+6** turns total on DeepSeek Flash across 8 episodes.
- **Promotion Recommendation:** Ready for promotion as a `$0` pre-F0 / post-repair 1-bullet green-test advisory (`max 1` delivery) and evidence-backed isolated-reviewer block (`0` mandatory finish holds) for both `deepseek/deepseek-flash` and `meta/muse-ember-1.1`.

## Reproducing

```bash
# Offline gate: 16 synthetic fixtures + 8 executable workspaces + 136 real 011/010 runs
node research/interventions/lifecycle-consumer-and-request-provenance-audit/check.mjs

# Live 4-task stock difficulty pilot
node research/interventions/lifecycle-consumer-and-request-provenance-audit/runner.mjs --pilot

# Full 32-episode paired trial + analysis
TRIAL_CONCURRENCY=6 node research/interventions/lifecycle-consumer-and-request-provenance-audit/runner.mjs
node research/interventions/lifecycle-consumer-and-request-provenance-audit/analyze.mjs
```
