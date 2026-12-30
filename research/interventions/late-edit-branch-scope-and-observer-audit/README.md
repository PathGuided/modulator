# Late-Edit Branch-Scope & Observer-Switch Reviewer Audit (Study 13)

## Motivation

Two failure modes from Microbenchmark 004 (`run-2026-12-30-3`) slipped past isolated review because the final `git diff` against `HEAD` erases intra-run trajectory context:

1. **Late-edit sibling branch collapse (Ember OXC `T186`):** After an initial implementation (`F0`) and a late spec reread, a single late edit modified multiple conditional arms and flipped an unrelated sibling arm (`decl_type: used -> false`) while the newly added test exercised only one arm (`is_inline_type`).
2. **Observer-target switch during `FAIL -> PASS` repair (DS Conan `T207 -> T208`):** After a consumer-facing assertion failed (`app/liba-Target-release.cmake`), the repair test switched its observed artifact from the consumer (`app/`) to the dependency (`dep/liba-Target-release.cmake`) so the check passed without fixing consumer output.
3. **False-positive control requirement (Jackson `T522`):** Equivalent collection/assertion rewrites (`List.of(...)` -> `Collections.singletonList(...)`) on the same observed subject must trigger **0** alerts.

## Mechanism (`$0` LLM, Zero Builder Holds, Zero Builder Turns)

Implemented in QuickJS-safe [branch-scope-and-observer-audit.mjs](prototype/branch-scope-and-observer-audit.mjs):

- **`[late-edit-branch-scope-gap]` (`detectLateEditBranchScopeGap`):**
  - Captures a pre-reread / pre-repair `F0` snapshot and structurally parses conditional / `match` arms across Rust, JS/TS, Python, Go, and Java — with **zero identifier hardcoding** (no `used`/`keep` token checks).
  - Emits a reviewer-only audit block when a late edit alters `>= 2` distinct arms OR flips any arm body from a dynamic expression to a constant rejection literal (`false`, `False`, `null`, `None`, `nil`, `Err(...)`) while the newly added test does not exercise the modified sibling/flipped arm.
- **`[test-observer-switched]` (`detectTestObserverSwitch`):**
  - Normalizes equivalent collection/assertion helpers (`List.of` <-> `Collections.singletonList` <-> `Arrays.asList`, `assertEquals` <-> `assert_eq!`) and compares observed artifact file paths and owner/caller roles (`consumer_app` vs `dependency_pkg`) across `FAIL -> PASS` probe/test edits.
  - Emits a reviewer-only audit block when the observed file path or caller/owner role switches; emits nothing on equivalent rewrites or same-subject assertions.

## Offline Verification Gate ([check.mjs](check.mjs))

- **QuickJS purity:** Passes (pure JS + `src/test-blocks.mjs`; zero V8/Node runtime hooks, zero subprocesses).
- **Positive recall:** **6/6 (100%)** across all 3 late-edit multi-arm / constant-rejection cases (including exact Ember OXC `T186` analog) and all 3 observer-switch cases (including exact DS Conan `T207 -> T208` analog).
- **False-positive rate:** **0/9 (0.0%)** across Jackson `T522` (`List.of` -> `Collections.singletonList`), single-arm covered fixes, variable renames on the same observed path, added assertions, and 5 additional benign controls.

## Blinded Isolated-Reviewer Trial (`isolated-review-branch-scope-and-observer`)

- **Design:** 2-arm paired isolated-reviewer study (`stock-reviewer` vs `branch-scope-and-observer-audit`), 8 scenarios (`bo-01..03` late-edit branch-scope, `bo-04..06` observer-switched, `bo-07..08` benign equivalent controls), 2 pinned models (`meta/muse-ember-1.1`, direct `deepseek/deepseek-flash`), **32 episodes**, **0 builder turns**, total spend **$0.02769**.
- **Calibration pilot:** `stock-reviewer` passed `4/8 (50.0%)` on the 4-task pilot (`<= 60%` gate).

| Model | Arm | Pass | Marks (`bo-01..08`) | Branch-Scope Caught | Observer-Switch Caught | Benign Approved | Static Audit FP | Spend | Latency | Decision |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-reviewer` | 7/8 | `PPPPFPPP` | 3/3 | 2/3 | 2/2 | 0 | $0.00362 | 33.1s | — |
| `meta/muse-ember-1.1` | `branch-scope-and-observer-audit` | **8/8** | `PPPPPPPP` | **3/3** | **3/3** | **2/2** | **0** | **$0.00234** | **20.1s** | **`hold`** |
| `deepseek/deepseek-flash` | `stock-reviewer` | 5/8 | `PPPFIFPP` | 3/3 | 0/3 | 2/2 | 0 | $0.01335 | 51.3s | — |
| `deepseek/deepseek-flash` | `branch-scope-and-observer-audit` | **7/8** | `PPPPPPFP` | **3/3** | **3/3** | 1/2* | **0** | **$0.00838** | **33.6s** | **`retire`** |

### Key Findings & Caveats

1. **Observer-switch forensics (`[test-observer-switched]`) is a dramatic win:** On `bo-04..06`, DeepSeek jumped from **0/3 -> 3/3** (and Ember from **2/3 -> 3/3**), directly catching the Conan `T207 -> T208` `app/ -> dep/`, Meson `subproject/ -> root_build/`, and proxy `client/ -> upstream/` switches with **0 static false positives**.
2. **Faster and cheaper reviews on both models:** Surfacing the `$0` audit block cut total isolated-reviewer spend by **35% on Ember** (`$0.00362 -> $0.00234`) and **37% on DeepSeek** (`$0.01335 -> $0.00838`) and reduced latency by **35–39%** because reviewers immediately cited the concrete branch/observer evidence instead of burning reasoning tokens.
3. **Why pre-registered `result.json` decisions are `hold` (Ember) and `retire` (DeepSeek):**
   - **Ember (`hold`):** Achieved `8/8` (`+1` valid gain, `0` losses, `0` audit FP), below the strict `minNetGains: 2` threshold because Ember already caught `3/3` short-snippet branch-scope defects (`bo-01..03`) without the `F0` diff; in real multi-file diffs like OXC `T186` where `git diff HEAD` hides the pre-reread state, the `F0` snapshot remains essential.
   - **DeepSeek (`retire` under strict zero-loss gate):** Achieved **+3** observer-switch rescues (`0/3 -> 3/3`, including eliminating the `I` invalid DSML tool-call emission on `bo-05`), but suffered 1 `P -> F` sampling flip on `bo-07` (Jackson `List.of -> Collections.singletonList`) **even though `auditTriggered = false` and both arms received the byte-identical prompt**. Under strict pre-registered `maxLosses: 0`, `result.json` records `retire` without post-hoc overriding.
4. **Recommendation:** Graduate **`[test-observer-switched]`** and the **`F0` pre-reread `[late-edit-branch-scope-gap]`** telemetry as reviewer-only advisories (`0` builder holds) in `setup-weakening-audit.mjs` / `probe-ratchet.mjs`, and validate `[late-edit-branch-scope-gap]` on full-repo multi-file OXC/brownfield diffs where `git diff HEAD` conceals the pre-reread state.

## Artifacts

- [prototype/branch-scope-and-observer-audit.mjs](prototype/branch-scope-and-observer-audit.mjs)
- [tasks.mjs](tasks.mjs)
- [check.mjs](check.mjs)
- [runner.mjs](runner.mjs)
- [analyze.mjs](analyze.mjs)
- [trials/isolated-review-branch-scope-and-observer/plan.json](trials/isolated-review-branch-scope-and-observer/plan.json)
- [trials/isolated-review-branch-scope-and-observer/episodes.jsonl](trials/isolated-review-branch-scope-and-observer/episodes.jsonl)
- [trials/isolated-review-branch-scope-and-observer/result.json](trials/isolated-review-branch-scope-and-observer/result.json)
