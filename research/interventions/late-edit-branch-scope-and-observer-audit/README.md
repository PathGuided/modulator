# Late-Edit Branch-Scope & Observer-Switch Reviewer Audit (Study 13)

## Motivation

Two failure modes from Microbenchmark 004 (`run-2026-12-30-3`) slipped past isolated review because the final `git diff` against `HEAD` erases intra-run trajectory context:

1. **Late-edit sibling branch collapse (Ember OXC `T186`):** After an initial implementation (`F0`) and a late spec reread, a single late edit modified multiple conditional arms and flipped an unrelated sibling arm (`decl_type: used -> false`) while the newly added test exercised only one arm (`is_inline_type`).
2. **Observer-target switch during `FAIL -> PASS` repair (DS Conan `T207 -> T208`):** After a consumer-facing assertion failed (`app/liba-Target-release.cmake`), the repair test switched its observed artifact from the consumer (`app/`) to the dependency (`dep/liba-Target-release.cmake`) so the check passed without fixing consumer output.
3. **False-positive control requirement (Jackson `T522`):** Equivalent collection/assertion rewrites (`List.of(...)` -> `Collections.singletonList(...)`) on the same observed subject must trigger **0** alerts.

## Mechanism (`$0` LLM, Zero Builder Holds, Zero Builder Turns)

Implemented in QuickJS-safe [branch-scope-and-observer-audit.mjs](prototype/branch-scope-and-observer-audit.mjs):

- **`[late-edit-branch-scope-gap]` (`detectLateEditBranchScopeGap`):**
  - Compares a supplied `F0` snapshot with the final code. It uses patterns to approximate conditional and `match` arms, without requiring specific variable names in their bodies.
  - Emits a reviewer-only audit block when a late edit alters `>= 2` distinct arms OR flips any arm body from a dynamic expression to a constant rejection literal (`false`, `False`, `null`, `None`, `nil`, `Err(...)`) while the newly added test does not exercise the modified sibling/flipped arm.
- **`[test-observer-switched]` (`detectTestObserverSwitch`):**
  - Normalizes equivalent collection/assertion helpers (`List.of` <-> `Collections.singletonList` <-> `Arrays.asList`, `assertEquals` <-> `assert_eq!`) and compares observed artifact file paths and owner/caller roles (`consumer_app` vs `dependency_pkg`) across `FAIL -> PASS` probe/test edits.
  - Emits a reviewer-only audit block when the observed file path or caller/owner role switches; emits nothing on equivalent rewrites or same-subject assertions.

## Offline Verification Gate ([check.mjs](check.mjs))

- **QuickJS purity:** Passes (pure JS + `src/test-blocks.mjs`; zero V8/Node runtime hooks, zero subprocesses).
- **Positive recall:** **6/6 (100%)** across all 3 late-edit multi-arm / constant-rejection cases (including exact Ember OXC `T186` analog) and all 3 observer-switch cases (including exact DS Conan `T207 -> T208` analog).
- **False-positive rate:** **0/9 (0.0%)** across Jackson `T522` (`List.of` -> `Collections.singletonList`), single-arm covered fixes, variable renames on the same observed path, added assertions, and 5 additional benign controls.

## Blinded Isolated-Reviewer Trial (`isolated-review-branch-scope-and-observer`)

- **Design:** 2-arm paired isolated-reviewer study (`stock-reviewer` vs `branch-scope-and-observer-audit`), 8 scenarios (`bo-01..03` late-edit branch-scope, `bo-04..06` observer-switched, `bo-07..08` benign equivalent controls), 2 pinned models (`meta/muse-ember-1.1`, direct `deepseek/deepseek-flash`), **32 episodes**, **0 builder turns**, recorded spend **$0.02769**.
- **Calibration pilot:** `stock-reviewer` passed `4/8 (50.0%)` on the 4-task pilot (`<= 60%` gate).

A pass means the verdict matched the expected action. The runner did not grade the reason. For example, Ember requested changes on `bo-04` in the stock arm because of gaps in the SSL assertions and downstream verification. That response earned a pass without identifying the switch from `app/` to `dep/`.

Both prompts explicitly exempt the Jackson helper rewrite. The stock prompt always says “No anomalies flagged.” The audit arm replaces that message with evidence when a detector fires. This limits comparisons with a reviewer who receives no audit message.

| Model | Arm | Pass | Marks (`bo-01..08`) | Branch verdict matches | Observer verdict matches | Benign Approved | Static Audit FP | Recorded spend | Total time | Decision |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-reviewer` | 7/8 | `PPPPFPPP` | 3/3 | 2/3 | 2/2 | 0 | $0.00362 | 33.1s | — |
| `meta/muse-ember-1.1` | `branch-scope-and-observer-audit` | **8/8** | `PPPPPPPP` | **3/3** | **3/3** | **2/2** | **0** | **$0.00234** | **20.1s** | **`hold`** |
| `deepseek/deepseek-flash` | `stock-reviewer` | 5/8 | `PPPFIFPP` | 3/3 | 0/3 | 2/2 | 0 | $0.01335 | 51.3s | — |
| `deepseek/deepseek-flash` | `branch-scope-and-observer-audit` | **7/8** | `PPPPPPFP` | **3/3** | **3/3** | 1/2 | **0** | **$0.00838** | **33.6s** | **`retire`** |

### Key Findings & Caveats

On the three observer-switch scenarios, verdict matches rose from 0/3 to 3/3 for DeepSeek and from 2/3 to 3/3 for Ember. Recorded spend was 35% lower for Ember and 37% lower for DeepSeek in the audit arm. The summed review times were 39% and 35% lower, respectively. This single repeat cannot explain the differences in timing or cost.

- **Ember held.** One additional match fell short of the two required gains. Both arms matched all three branch-scope verdicts.
- **DeepSeek retired.** Two incorrect verdicts became correct. The third new match replaced an invalid response on `bo-05`. The loss on `bo-07` exceeded the zero-loss limit even though both arms received the same prompt and no audit fired.

Neither model met the advancement criteria. Test the audit on fresh multi-file cases with a neutral control prompt and grade whether the review identifies the specific defect before adopting the advisories.

## Artifacts

- [prototype/branch-scope-and-observer-audit.mjs](prototype/branch-scope-and-observer-audit.mjs)
- [tasks.mjs](tasks.mjs)
- [check.mjs](check.mjs)
- [runner.mjs](runner.mjs)
- [analyze.mjs](analyze.mjs)
- [trials/isolated-review-branch-scope-and-observer/plan.json](trials/isolated-review-branch-scope-and-observer/plan.json)
- [trials/isolated-review-branch-scope-and-observer/episodes.jsonl](trials/isolated-review-branch-scope-and-observer/episodes.jsonl)
- [trials/isolated-review-branch-scope-and-observer/result.json](trials/isolated-review-branch-scope-and-observer/result.json)
