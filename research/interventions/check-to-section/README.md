# Can $0-LLM check-to-section mapping replace model-based fault localization?

**Hold on all 4 models. Section-mapped feedback (37.5%) UNDERPERFORMS raw check IDs (50.0%) and generic feedback (43.8%).** Across 64 prospective calls ($0.0353, 1 cutoff), the $0-LLM check-to-section mapping did not improve synthesis accuracy over simpler alternatives. Any feedback beats none (25.0%), but the specific section mapping adds cognitive load without benefit.

**Deterministic host-side mapping from acceptance check IDs to spec sections, providing targeted feedback at zero marginal cost — automating what prior work (Finding 46/E9) did manually and what Finding 48/E11a does at $0.013/call with a model.**

## Failure observed and prior evidence

Prior experiments on calibrated benchmark tasks (private agent-eval-benchmarks FINDINGS.md) established:

- **Finding 46 (E9)**: Naming the right spec section when repairing fixes **12/22** vs **0/22** for a wrong section (Fisher p=0.0001). Location is the bottleneck, not repair ability. But "the section was picked by hand from the grader's failed checks, which no product has."
- **Finding 48 (E11a)**: Muse Ember can pick the right section without grader knowledge — **19/22** correct at **$0.013/call**. Product-viable but costs money per call.
- **Finding 13**: Most failures (40/59) are "one stated requirement implemented wrongly" — a single section-level defect in otherwise finished work.

The gap: E9 shows the ceiling (grader-informed section naming) but requires manual mapping. E11a automates it but at $0.013/call. No product has a **$0-LLM deterministic mapping** from check IDs to spec sections.

## Borrowed mechanism: analogy versus evidence

**Information retrieval / technical communication**: When a system reports errors using internal identifiers (check IDs), translating those identifiers into human-readable locations (spec sections) reduces the cognitive load of fault localization. This is analogous to how compiler error messages map internal error codes to source line numbers, or how stack traces map memory addresses to function names.

The transfer: acceptance graders report results as check IDs (e.g., `req-3-conditional-cas-mutations`). Specs are organized into sections. A deterministic mapping from check IDs to sections — defined at authoring time, executed at runtime for free — gives the model the same targeted guidance that E9 provided manually.

This is an engineering mechanism, not a claim about model internals. The question is whether section-mapped feedback improves synthesis accuracy over generic or raw-check-ID feedback.

## What changes for the agent and what stays fixed

Four arms use identical model routes, sampling parameters (`temperature: 0.2`, `max_tokens: 24000`), output contract (single fenced JavaScript block), and independent `node:vm` hidden verification:

- **`no-feedback` (control):** Spec with numbered sections only. No prior attempt information.
- **`generic-feedback`:** Spec + "A previous implementation attempt failed N of M acceptance checks. Review all sections carefully." No specific checks or sections named.
- **`check-ids`:** Spec + raw failed check IDs (e.g., "CHK-2, CHK-4"). No section mapping.
- **`section-map` (candidate):** Spec + failed check IDs mapped to spec sections (e.g., "CHK-2 → Section 2 (Page Boundaries), CHK-4 → Section 3 (Empty and Edge Cases). Focus on these sections when implementing.")

**Held constant:** task specifications, section texts, model routes, sampling parameters, grading.

**Predicted gain:** `section-map` > `check-ids` > `generic-feedback` > `no-feedback` in pass rates. The section mapping directs attention to where prior attempts failed, reducing the search space.

**Predicted harm regime:** When the prior failed checks are misleading (the model's own approach would fail different checks), the section mapping could direct attention away from the actual problem. When all sections are equally important, the mapping adds noise without signal.

## Trial design (`trials/section-feedback`)

Four original JavaScript modules, each with 4 numbered spec sections and 5 acceptance checks. Each task simulates a prior attempt that failed 2 specific checks, mapped to 2 specific sections:

| Task | Prior Failed Checks | Mapped Sections |
|------|--------------------|-----------------|
| `cursor-pagination` | CHK-2, CHK-4 | Section 2 (Page Boundaries), Section 3 (Edge Cases) |
| `config-merger` | CHK-2, CHK-4 | Section 2 (Type Coercion), Section 4 (Null/Undefined) |
| `debounce-control` | CHK-2, CHK-4 | Section 2 (Leading Edge), Section 4 (Cancel/Flush) |
| `lru-cache-ttl` | CHK-2, CHK-4 | Section 2 (LRU Eviction), Section 3 (TTL Expiration) |

## Prospective results (`trials/section-feedback`)

64 calls across 4 models × 4 tasks × 4 arms. **$0.0353 total, 1 cutoff.**

### Overall arm totals

| Arm | Pass Rate | Cost |
|-----|-----------|------|
| `no-feedback` | 4/16 (25.0%) | $0.0107 |
| `generic-feedback` | 7/16 (43.8%) | $0.0082 |
| `check-ids` | **8/16 (50.0%)** | $0.0094 |
| `section-map` | 6/16 (37.5%) | $0.0070 |

### Per-model results

| Model | no-feedback | generic | check-ids | section-map | Verdict |
|-------|------------|---------|-----------|-------------|---------|
| `tencent/hy4.1-flash` | 1/4 | 2/4 | 2/4 | 1/4 | hold |
| `deepseek/deepseek-v4.1-flash-1214` | 1/4 | 1/4 | 2/4 | 1/4 | hold |
| `mistralai/mistral-5-nano` | 1/4 | 2/4 | 2/4 | 2/4 | hold |
| `meta/muse-ember-1.1` | 1/4 | 2/4 | 2/4 | 2/4 | hold |

### Key findings

1. **Raw check IDs outperform section-mapped feedback** (50.0% vs 37.5%). The section mapping adds indirection without benefit — models may use raw check IDs as anchors for self-diagnosis more effectively than section references.
2. **Any feedback beats none** (25.0% no-feedback vs 37.5-50.0% with feedback). The prior attempt report itself is valuable regardless of format.
3. **Two floor-effect tasks**: `cursor-pagination` and `lru-cache-ttl` failed in all 16 arms each — too hard for single-turn synthesis regardless of feedback.
4. **E9/E11a context difference**: Those gains (12/22 section naming, 19/22 Ember picking) were in multi-turn repair with live grader feedback. Single-turn simulated feedback may not capture the same dynamics.

### Why the intervention underperformed

- The 'Focus on these sections' instruction may cause models to neglect other sections
- Section references add reading load without adding actionable information beyond what raw check IDs provide
- The simulated prior-attempt feedback lacks the interactive diagnostic loop of real multi-turn repair

## Offline reproduction

```sh
node research/interventions/check-to-section/check.mjs
node research/interventions/check-to-section/analyze.mjs
node research/trials/registry.mjs
```
