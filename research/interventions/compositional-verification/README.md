# Compositional Verification: Decompose, Generate, Compose

**Retire. Compositional generation is 3.3x more expensive per pass with lower pass rate (3/4 vs 4/4).** Monolithic generation solved all tasks on first attempt. Decomposition adds 3x call overhead without quality benefit.

## Concept

Decompose complex specs into independently verifiable units. Model generates each unit separately (simpler prompts), then a composition step combines them with an explicit contract. Process intervention — changes the generation process, not just prompt text (unlike #460 SCC grouping).

## Results

| Arm | Pass | Cost | Calls | Cost/Pass |
|-----|------|------|-------|-----------|
| Monolithic | 4/4 | $0.000492 | 4 | $0.000123 |
| Compositional | 3/4 | $0.001234 | 12 | $0.000411 (3.3x) |

## Key Findings

1. **Monolithic solved everything**: Both tasks (event-dispatcher, lease-manager) passed on first attempt with a single call. The specs weren't complex enough to benefit from decomposition.
2. **Composition is a new failure point**: The compose step produced invalid output for lease-manager with hy4.1.
3. **3x cost overhead**: 3 calls (2 units + 1 compose) vs 1 call, with no quality improvement.

## When Might This Work?

- Specs with 10+ interacting rules where monolithic generation consistently fails
- Domains where unit specs are truly independent (low coupling)
- When per-call cost is negligible relative to quality improvement

## Distinction from #460

#460 (SCC grouping) was prompt-level: showed all rules together with "satisfy simultaneously" language. This trial was process-level: separate generation calls for each unit. Both failed — prompt engineering and process decomposition don't help when models can handle the full spec.
