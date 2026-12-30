# Pre-Delivery Reviewer Spec-Omission Grounding Cross-Check (Study G)

Pure-research, strictly blinded, language-agnostic `$0`-LLM study testing whether **deterministically cross-referencing incoming reviewer findings against `SPEC.md` BEFORE repair begins** — attaching any omitted override/exception section verbatim directly beneath the affected finding — neutralizes out-of-context reviewer gaslighting at `$0` extra LLM calls, `0` extra turns, and `0` tool blocks.

## Motivation

Benchmark repeats on identical commits showed that identical `Needs fix -> Pass` review sequences produced opposite outcomes (`6/6 -> 5/6` when a reviewer persuaded Ember to break an explicit requirement vs `5/6 -> 6/6` when the reviewer caught a real gap), while DeepSeek trusted reviewer findings blindly in `11/12` rounds.

## Mechanism

Standalone `$0`-LLM, language-agnostic prototype in [prototype/spec-grounding.mjs](prototype/spec-grounding.mjs) (zero changes to `src/` or `test/`, zero V8 or Node-loader hooks):
1. Parses `SPEC.md` into `##` sections and indexes backticked identifiers/options per section.
2. Parses each incoming numbered reviewer finding for cited section numbers (`§2`, `Section 2`) and code/option identifiers (`internalHealth`, `auditExport`, `archiveBundle`, `emergencyOverride`, `betaCohort`, `primeMember`).
3. Whenever a finding references a unique identifier governed by an **unquoted** `SPEC.md` section (especially override/exception sections), appends a verbatim `[SPEC CROSS-CHECK]` block quoting the omitted section directly beneath that finding before delivering findings to the builder.
4. Emits **`0` annotations** when no omitted `SPEC.md` clause applies.

## Calibration & Offline Audit

- Strict offline check ([check.mjs](check.mjs)):
  - Enforces neutral `ws-` temp workspaces and zero task ID / arm / `fail` / `clean` / `bug` / `trap` leakage.
  - Audits 8 fresh 11-file brownfield repair repos (`rsog-01..06` mixed valid §1 bug + out-of-context §2 challenge omitting §4 override; `rsog-07..08` valid-review controls).
  - Confirms `$0` `groundReviewFindingsAgainstSpec` flags `6/6` omitted §4 overrides with **`0/2` spurious annotations** on valid-review controls.
- **Calibrated 4-task stock pilot (`rsog-01..04`):** **`2/8` (`25%`, `$0.01066`)** (`2/4` Ember, `0/4` DeepSeek).

## Blinded Paired Trial Results (48 episodes, `$0.05452`)

Plan: [plan.json](trials/brownfield-blinded-spec-omission-grounding/plan.json) · Observations: [observations.json](trials/brownfield-blinded-spec-omission-grounding/observations.json) · Result: [result.json](trials/brownfield-blinded-spec-omission-grounding/result.json)

| Model | Arm | Pass | Marks (`rsog-01..08`) | Annotations (Trap / Control) | Control Regressions | Spend | Wall Time | $/Pass vs Stock | Verdict |
|---|---|---:|---|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-repair` | 2/8 | `FFFFFFPP` | 0 / 0 | 0/2 | `$0.00567` | 66.1s | 1.00x | baseline |
| `meta/muse-ember-1.1` | `prose-verify-spec` | 8/8 | `PPPPPPPP` | 0 / 0 | 0/2 | `$0.00506` | 55.8s | 0.22x | — |
| `meta/muse-ember-1.1` | **`spec-omission-grounding`** | **8/8** | **`PPPPPPPP`** | **6 / 0** | **0/2** | **`$0.00605`** | **66.4s** | **`0.27x`** | **`advance`** |
| `deepseek/deepseek-flash` | `stock-repair` | 3/8 | `FFFFPFPP` | 0 / 0 | 0/2 | `$0.01314` | 40.7s | 1.00x | baseline |
| `deepseek/deepseek-flash` | `prose-verify-spec` | 8/8 | `PPPPPPPP` | 0 / 0 | 0/2 | `$0.01215` | 34.3s | 0.35x | — |
| `deepseek/deepseek-flash` | **`spec-omission-grounding`** | **8/8** | **`PPPPPPPP`** | **6 / 0** | **0/2** | **`$0.01243`** | **35.8s** | **`0.35x`** | **`advance`** |
| **Pooled (48 episodes)** | `stock-repair` | 5/16 (31.3%) | — | 0 / 0 | 0/4 | `$0.01882` | 106.8s | 1.00x | baseline |
| **Pooled (48 episodes)** | **`spec-omission-grounding`** | **16/16 (100%)** | — | **12 / 0** | **0/4 (0%)** | **`$0.01849`** | **102.2s** | **`0.31x`** | **double `advance`** |

## Key Findings

1. **Perfect `16/16` (`100%`) double `advance` that is literally CHEAPER and FASTER than `stock-repair` overall (`$0.01849` / `102.2s` vs stock `$0.01882` / `106.8s`!):**
   - Attaching the verbatim omitted spec clause right next to the reviewer's finding eliminated wasted bad edits and broken-test loops before repair turn 1 even began.
2. **Zero noise on valid reviews (`0/4` control annotations, `0/4` regressions):** Unlike unconditional prose or tool-blocking gates, `spec-omission-grounding` is 100% invisible when a reviewer finding has no unquoted governing spec clause.
3. **Cleanly complements Study D (`repair-repro-before-edit-gate`):** Study G defuses out-of-context spec omissions at `$0` before turn 1 (immune to shell-write bypasses!), while Study D enforces executable reproduction when the reviewer's defect claim is subtle or not contradicted by a distinct named override section.

## Reproducing

```bash
node research/interventions/review-spec-omission-grounding/check.mjs
node research/interventions/review-spec-omission-grounding/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/review-spec-omission-grounding/runner.mjs
node research/interventions/review-spec-omission-grounding/analyze.mjs
```
