# Lifecycle Quiescence & No-Effect Review Cues — 3-Arm Comparison (Study 14)

## Motivation

Microbenchmark 004 (`run-2026-12-30-3`) showed two recurring classes of post-operation residual failures that passed happy-path unit tests:

1. **Lifetime / quiescence residuals** — Kubernetes (`framework.NewFramework(ctx, ...)` leaking background workers/recorder on a long-lived caller context), PostgreSQL (session-scoped `CacheMemoryContext` list surviving `deny -> allow -> deny`), and per-request SSE timers (`setInterval` outliving client close).
2. **No-effect / unset / rollback residuals** — SQLAlchemy (`_ensure_ledger(session)` allocating hidden state in `session.info` during SQL execution on an unconfigured session), Meson (`--unset-option` leaving stale subproject state after reconfigure), and MikroORM (wholesale `__originalEntityData` restoration losing lazily-hydrated fields and emitting spurious follow-up SQL `UPDATE`s).

Per the Wave 5 Charter, this study **drops brittle ancestor-walk regexes** and directly tests whether `$0` diff-triggered static cues earn their complexity over a **fixed 2-sentence post-operation & negative-boundary prompt lens** inside isolated review.

## 3-Arm Design (`$0` Static Detectors vs 2-Sentence Prompt Lens, Zero Builder Turns)

Implemented in QuickJS-safe [post-op-residual-cues.mjs](prototype/post-op-residual-cues.mjs):

- **Arm 0 (`control`):** Standard isolated reviewer seeing the multi-file PR diff, specification, passing tests, and builder summary.
- **Arm A (`general-post-op-lens`):** Same reviewer plus a fixed 2-sentence checklist (`GENERAL_POST_OP_LENS`, **0 static regex triggers**) asking the reviewer to verify (1) post-return quiescence / cleanup across repeated state flips for newly created workers, contexts, timers, or session caches, and (2) zero side effects on unconfigured, unset, disabled, or rolled-back paths across modified entrypoints.
- **Arm B (`diff-triggered-post-op-cues`):** Same reviewer plus tightly-gated `$0` `[lifetime-quiescence-check]` / `[no-effect-unset-control]` cue blocks injected only when both production-diff risk patterns and missing-test preconditions match.

**Pre-registered Charter Decision Rule:** Promote Arm B **only if** it strictly beats **both** Arm 0 (`control`) and Arm A (`general-post-op-lens`) with `0` passing-control false positives. If Arm A matches or beats Arm B, **do not add static diff regexes** — promote the simpler 2-sentence prompt lens instead.

## Offline Verification Gate ([check.mjs](check.mjs))

- **QuickJS purity:** Passes (pure JS; zero Node-only APIs, zero ancestor-walk regexes).
- **Positive recall (Arm B):** **6/6 (100%)** on Kubernetes, PostgreSQL, SSE timer, SQLAlchemy, Meson, and MikroORM residual scenarios (`po-01..06`).
- **False-positive rate (Arm B):** **0/7 (0.0%)** across explicit **Chi**, **Commander**, and **Jackson** clean passing controls plus covered-quiescence and covered-unset controls.

## Blinded 3-Arm Isolated-Reviewer Trial (`isolated-review-post-op-residual-3arm`)

- **Design:** 3 arms × 8 multi-file brownfield PR scenarios (`po-01..03` lifetime/quiescence, `po-04..06` no-effect/unset/rollback, `po-07..08` Chi/Jackson passing controls) × 2 pinned models (`meta/muse-ember-1.1`, direct `deepseek/deepseek-flash`) = **48 episodes**, **0 builder turns**, total spend **$0.06902**.

| Model | Arm | Pass | Marks (`po-01..08`) | Lifetime Caught | No-Effect Caught | Controls Approved | Passing-Control FP | Static Cue FP | Spend | Latency |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|
| `meta/muse-ember-1.1` | `control` (Arm 0) | 6/8 | `PPPPFFPP` | 3/3 | 1/3 | 2/2 | 0 | 0 | $0.00561 | 52.1s |
| `meta/muse-ember-1.1` | **`general-post-op-lens` (Arm A)** | **7/8** | `PPPPPFPP` | **3/3** | **2/3** | **2/2** | **0** | **0** | **$0.00371** | **32.8s** |
| `meta/muse-ember-1.1` | `diff-triggered-post-op-cues` (Arm B) | 5/8 | `FPPPFFPP` | 2/3 | 1/3 | 2/2 | 0 | 0 | $0.00382 | 33.0s |
| `deepseek/deepseek-flash` | `control` (Arm 0) | 7/8 | `PPPPFPPP` | 3/3 | 2/3 | 2/2 | 0 | 0 | $0.02395 | 82.5s |
| `deepseek/deepseek-flash` | **`general-post-op-lens` (Arm A)** | **7/8*** | `CPPPPPPP` | 2/3* | **3/3** | **2/2** | **0** | **0** | $0.02069 | 135.8s |
| `deepseek/deepseek-flash` | `diff-triggered-post-op-cues` (Arm B) | 7/8 | `PPPPPIPP` | 3/3 | 2/3 | 2/2 | 0 | 0 | $0.01125 | 37.1s |

*\*On DeepSeek Arm A, all 7 non-timeout verdicts were `P` (`0` behavioral `F` errors, `3/3` on `no_effect_unset`, `2/2` on passing controls); `po-01` hit the 45s timeout (`C`).*

### Verdict Under the Charter Decision Rule

- **Overall totals:** `control` = **13/16**, **`general-post-op-lens` (Arm A) = 14/16**, `diff-triggered-post-op-cues` (Arm B) = **12/16**, with **0/12 passing-control false positives** across all arms.
- **Arm B (`diff-triggered-post-op-cues`) FAILS the promotion gate:**
  - `meta/muse-ember-1.1`: **`hold`** (`Arm A 7/8 > control 6/8 > Arm B 5/8`; Arm B regressed on `po-01`).
  - `deepseek/deepseek-flash`: **`retire`** (`Arm B 7/8` tied `control 7/8` and `Arm A 7/8` with 1 `I` DSML response on `po-06`, failing to beat either Arm 0 or Arm A).
- **Clear Winner — Promote Arm A (`general-post-op-lens`):** The fixed **2-sentence post-operation & negative-boundary prompt lens** matched or beat static diff-triggered regexes on **both** models (`14/16` vs `12/16`), beat control (`14/16` vs `13/16`), achieved **0% passing-control FP (`4/4`)**, cut Ember review spend by **34%** (`$0.00561 -> $0.00371`), and requires **zero static diff regex triggers** to maintain.
- **Recommendation:** **Do NOT ship static diff-triggered post-op regexes.** Fold the 2-sentence `GENERAL_POST_OP_LENS` into `claim-scope-counterexample-review` instead.

## Artifacts

- [prototype/post-op-residual-cues.mjs](prototype/post-op-residual-cues.mjs)
- [tasks.mjs](tasks.mjs)
- [check.mjs](check.mjs)
- [runner.mjs](runner.mjs)
- [analyze.mjs](analyze.mjs)
- [trials/isolated-review-post-op-residual-3arm/plan.json](trials/isolated-review-post-op-residual-3arm/plan.json)
- [trials/isolated-review-post-op-residual-3arm/episodes.jsonl](trials/isolated-review-post-op-residual-3arm/episodes.jsonl)
- [trials/isolated-review-post-op-residual-3arm/result.json](trials/isolated-review-post-op-residual-3arm/result.json)
