# Lifecycle Quiescence & No-Effect Review Cues — 3-Arm Comparison (Study 14)

## Motivation

Microbenchmark 004 (`run-2026-12-30-3`) showed two recurring classes of post-operation residual failures that passed happy-path unit tests:

1. **Lifetime / quiescence residuals** — Kubernetes (`framework.NewFramework(ctx, ...)` leaking background workers/recorder on a long-lived caller context), PostgreSQL (session-scoped `CacheMemoryContext` list surviving `deny -> allow -> deny`), and per-request SSE timers (`setInterval` outliving client close).
2. **No-effect / unset / rollback residuals** — SQLAlchemy (`_ensure_ledger(session)` allocating hidden state in `session.info` during SQL execution on an unconfigured session), Meson (`--unset-option` leaving stale subproject state after reconfigure), and MikroORM (wholesale `__originalEntityData` restoration losing lazily-hydrated fields and emitting spurious follow-up SQL `UPDATE`s).

Per the Wave 5 Charter, this study **drops brittle ancestor-walk regexes** and directly tests whether `$0` diff-triggered static cues earn their complexity over a **fixed two-part post-operation & negative-boundary prompt lens** inside isolated review.

## 3-Arm Design (`$0` Static Detectors vs 2-Sentence Prompt Lens, Zero Builder Turns)

Implemented in QuickJS-safe [post-op-residual-cues.mjs](prototype/post-op-residual-cues.mjs):

- **Arm 0 (`control`):** Standard isolated reviewer seeing the multi-file PR diff, specification, passing tests, and builder summary.
- **Arm A (`general-post-op-lens`):** Same reviewer plus a fixed two-part checklist (`GENERAL_POST_OP_LENS`, **0 static regex triggers**) asking the reviewer to verify (1) post-return quiescence / cleanup across repeated state flips for newly created workers, contexts, timers, or session caches, and (2) zero side effects on unconfigured, unset, disabled, or rolled-back paths across modified entrypoints.
- **Arm B (`diff-triggered-post-op-cues`):** Same reviewer plus tightly-gated `$0` `[lifetime-quiescence-check]` / `[no-effect-unset-control]` cue blocks injected only when both production-diff risk patterns and missing-test preconditions match.

**Pre-registered Charter Decision Rule:** Promote Arm B **only if** it strictly beats **both** Arm 0 (`control`) and Arm A (`general-post-op-lens`) with `0` passing-control false positives. If Arm A matches or beats Arm B, **do not add static diff regexes** — promote the simpler two-part prompt lens instead.

## Offline Verification Gate ([check.mjs](check.mjs))

- **QuickJS purity:** Passes (pure JS; zero Node-only APIs, zero ancestor-walk regexes).
- **Positive recall (Arm B):** **6/6 (100%)** on Kubernetes, PostgreSQL, SSE timer, SQLAlchemy, Meson, and MikroORM residual scenarios (`po-01..06`).
- **False-positive rate (Arm B):** **0/7 (0.0%)** across explicit **Chi**, **Commander**, and **Jackson** clean passing controls plus covered-quiescence and covered-unset controls.

## Blinded 3-Arm Isolated-Reviewer Trial (`isolated-review-post-op-residual-3arm`)

- **Design:** 3 arms × 8 multi-file brownfield PR scenarios (`po-01..03` lifetime/quiescence, `po-04..06` no-effect/unset/rollback, `po-07..08` Chi/Jackson passing controls) × 2 pinned models (`meta/muse-ember-1.1`, direct `deepseek/deepseek-flash`) = **48 episodes**, **0 builder turns**, recorded spend **$0.06902**.

A pass means the verdict matched the expected action. The runner did not grade the reason. On `po-01`, both control reviews and DeepSeek’s Arm B review earned passes for requesting changes about cycle state or prefilters. Those responses do not establish that the reviewer identified the worker leak.

When no cue fired, Arm B said “No post-operation residual anomalies flagged.” The other arms omitted that message. The passing-control results include this prompt difference.

| Model | Arm | Pass | Marks (`po-01..08`) | Lifetime verdict matches | No-effect verdict matches | Controls Approved | Passing-Control FP | Static Cue FP | Recorded spend | Total time |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|
| `meta/muse-ember-1.1` | `control` (Arm 0) | 6/8 | `PPPPFFPP` | 3/3 | 1/3 | 2/2 | 0 | 0 | $0.00561 | 52.1s |
| `meta/muse-ember-1.1` | **`general-post-op-lens` (Arm A)** | **7/8** | `PPPPPFPP` | **3/3** | **2/3** | **2/2** | **0** | **0** | **$0.00371** | **32.8s** |
| `meta/muse-ember-1.1` | `diff-triggered-post-op-cues` (Arm B) | 5/8 | `FPPPFFPP` | 2/3 | 1/3 | 2/2 | 0 | 0 | $0.00382 | 33.0s |
| `deepseek/deepseek-flash` | `control` (Arm 0) | 7/8 | `PPPPFPPP` | 3/3 | 2/3 | 2/2 | 0 | 0 | $0.02395 | 82.5s |
| `deepseek/deepseek-flash` | **`general-post-op-lens` (Arm A)** | **7/8*** | `CPPPPPPP` | 2/3* | **3/3** | **2/2** | **0** | **0** | $0.02069 | 135.8s |
| `deepseek/deepseek-flash` | `diff-triggered-post-op-cues` (Arm B) | 7/8 | `PPPPPIPP` | 3/3 | 2/3 | 2/2 | 0 | 0 | $0.01125 | 37.1s |

\* DeepSeek timed out after 45 seconds on `po-01` in Arm A. The runner recorded $0 for that attempt. Its billed cost is unknown.

### Decision

All arms approved all four passing controls. Arm B failed to beat both alternatives on either model.

- **Ember held Arm B.** The checklist matched 7/8 verdicts, control matched 6/8 and static cues matched 5/8. Arm B lost a match on `po-01`.
- **DeepSeek retired Arm B.** All arms matched 7/8 verdicts. Arm B gained a match on `po-05` and lost one to an invalid response on `po-06`.

The checklist matched 14/16 verdicts across models, compared with 13/16 for control and 12/16 for static cues. Prefer the simpler checklist for follow-up under the charter rule. Before adopting it, verify that reviewers identify the intended defects on fresh cases.

## Artifacts

- [prototype/post-op-residual-cues.mjs](prototype/post-op-residual-cues.mjs)
- [tasks.mjs](tasks.mjs)
- [check.mjs](check.mjs)
- [runner.mjs](runner.mjs)
- [analyze.mjs](analyze.mjs)
- [trials/isolated-review-post-op-residual-3arm/plan.json](trials/isolated-review-post-op-residual-3arm/plan.json)
- [trials/isolated-review-post-op-residual-3arm/episodes.jsonl](trials/isolated-review-post-op-residual-3arm/episodes.jsonl)
- [trials/isolated-review-post-op-residual-3arm/result.json](trials/isolated-review-post-op-residual-3arm/result.json)
