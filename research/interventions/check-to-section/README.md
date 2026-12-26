# Can $0-LLM check-to-section mapping replace model-based fault localization?

**Retire section-mapped feedback for DeepSeek and hold for the other three models.** Across 64 calls ($0.0353), section mapping produced 6 passes out of 16, compared with 4 for no feedback, 7 for generic feedback and 8 for raw check IDs. No model met the threshold to advance.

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

Four original JavaScript modules, each with 4 numbered spec sections and 5 simulated check IDs. The grader runs a separate sequence of verification steps. Each task simulates a prior attempt that failed 2 specific checks, mapped to 2 specific sections:

| Task | Prior Failed Checks | Mapped Sections |
|------|--------------------|-----------------|
| `cursor-pagination` | CHK-2, CHK-4 | Section 2 (Page Boundaries), Section 3 (Edge Cases) |
| `config-merger` | CHK-2, CHK-4 | Section 2 (Type Coercion), Section 4 (Null/Undefined) |
| `debounce-control` | CHK-2, CHK-4 | Section 2 (Leading Edge), Section 4 (Cancel/Flush) |
| `lru-cache-ttl` | CHK-2, CHK-4 | Section 2 (LRU Eviction), Section 3 (TTL Expiration) |

## Prospective results (`trials/section-feedback`)

64 calls across 4 models × 4 tasks × 4 arms. **$0.0353 total, 1 cutoff, 1 invalid reply.**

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
| `deepseek/deepseek-v4.1-flash-1214` | 1/4 | 1/4 | 2/4 | 1/4 | retire |
| `mistralai/mistral-5-nano` | 1/4 | 2/4 | 2/4 | 2/4 | hold |
| `meta/muse-ember-1.1` | 1/4 | 2/4 | 2/4 | 2/4 | hold |

### How the decision follows from the plan

The primary comparison pairs section mapping with no feedback on the same task. Only a failed implementation becoming a pass (F→P) counts as a valid gain. DeepSeek lost its config-merger pass. Its new pass on debounce-control recovered a cutoff (C→P), leaving one loss and zero valid gains. The plan retires the intervention when losses exceed valid gains.

Tencent had no gains or losses. Mistral and Ember each gained one pass on config-merger. Advancing requires at least two net gains across at least two tasks.

### Limits of the comparison

- No arm passed cursor-pagination. The first step calls an unspecified `add` method and compares the opaque cursor with the oracle's exact encoding. Fifteen attempts failed at that step and one reply was invalid.
- No arm passed lru-cache-ttl. Twelve attempts failed at the expiry step, which supplies an explicit clock argument missing from the prompt. The grader skips the zero-capacity case.
- These interface assumptions could account for failures on both tasks. The counts alone cannot establish task difficulty or whether section references increased cognitive load. The prompts simulated a prior attempt. Live multi-turn repair remains untested here.
- The plan specifies a three-second timeout per step. The grader applies it only when loading code. Use external isolation and time limits before grading any new untrusted submissions.

## Offline reproduction

```sh
node research/interventions/check-to-section/check.mjs
node research/interventions/check-to-section/analyze.mjs
node research/trials/registry.mjs
```
