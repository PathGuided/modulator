# CEGIS: Can minimal counterexamples enable repair where check IDs cannot?

**Hold (inconclusive).** CEGIS repaired `event-dispatcher` (F→P) in both models — a complex interacting-rules task where #472 showed 0 repairs. But CEGIS failed on `token-bucket` (F→F→F) where generic feedback succeeded. Overall repair rate: 50% for both arms. Sample too small and confounded by temperature variation.

## Concept

**CEGIS (Counterexample-Guided Inductive Synthesis)** from formal methods. Instead of check IDs ("CHK-3 failed"), the host provides **minimal counterexamples**: specific input → expected output → actual output. This externalizes diagnosis to the host, addressing the #472 finding that models can't self-diagnose.

## Design

Multi-iteration repair loop (up to 3 iterations):
1. Model generates code from spec
2. Host tests, finds failing cases
3. Host provides counterexamples (arm-specific format)
4. Model refines → repeat

**Arms:**
- `generic-feedback`: "N tests failed, review the spec" (no specifics)
- `cegis-counterexample`: Specific input → expected vs actual (e.g., "Scenario 'cancel-same-priority': expected ['a','b','c'], got ['a']")

## Results

| Task | Model | Generic | CEGIS |
|------|-------|---------|-------|
| sliding-window | hy4.1 | I→I→I | I→I→I |
| event-dispatcher | hy4.1 | P (T1) | **F→P** ✅ |
| lease-manager | hy4.1 | P (T1) | P (T1) |
| token-bucket | hy4.1 | **F→P** ✅ | F→F→F ❌ |
| sliding-window | deepseek | P (T1) | P (T1) |
| event-dispatcher | deepseek | P (T1) | **F→P** ✅ |
| lease-manager | deepseek | P (T1) | P (T1) |
| token-bucket | deepseek | P (T1) | P (T1) |

**Repair rate (where T1 failed):** CEGIS 2/4 (50%), Generic 1/2 (50%)

## Key Observation

CEGIS repaired `event-dispatcher` — a complex task with interacting rules (cancel + priority) — in **both models**. This is the kind of task where #472 showed 0 repairs with check IDs. The specific counterexample ("Scenario 'cancel-same-priority': expected ['a','b','c'], got ['a']") may be more actionable than "CHK-cancel-same-priority failed."

But CEGIS failed on `token-bucket` where generic succeeded — possibly because the counterexample format was too verbose or the model over-corrected.

## Limitations

1. **Small sample**: 4 tasks, 2 models, 1 repeat
2. **Temperature confound**: temp 0.2 causes Turn 1 variation between arms
3. **No ddmin minimization**: Counterexamples are raw test cases, not minimized
4. **Stateful tasks only**: No stateless functions with minimizable inputs

## Next Steps

1. Replicate with 8+ tasks, 3+ repeats
2. Add delta-debugging minimization for stateless functions
3. Focus on interacting-rules tasks where CEGIS showed promise
4. Compare CEGIS vs check-ids directly (not just generic)

## Offline reproduction

```sh
node research/interventions/cegis/check.mjs
```
