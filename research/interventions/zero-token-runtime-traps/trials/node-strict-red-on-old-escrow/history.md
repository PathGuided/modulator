# Offline screen of zero-token deterministic traps

Retrospective offline screen · JS/TS development patches · $0.00 LLM spend

**Problem.** Before adding paid verification passes, test whether zero-token deterministic checks catch missed runtime bugs, detect hollow repairs, or prevent witness-induced regressions.

**Intervention.** Three deterministic checks run offline across existing development patches and historical repair trajectories:
1. **Strict Node replay:** Re-run each build's own test suite under Node strict rejection flags on 12 failing builds and 6 passing controls.
2. **Red-on-old repair gate:** Run newly added repair tests against the pre-repair patch across 46 historical repairs to see whether still-failing repairs were writing tautological passing-on-old tests.
3. **Escrow rollback audit:** Audit 126 historical witness runs across JS/TS and OSS tasks to count how often rolling back to the pre-witness patch would have prevented a regression.

**Evidence.**
- Strict Node replay: **0/12** catches on failing builds (0/6 false alarms). Node 24 already enforces `--unhandled-rejections=throw` by default.
- Red-on-old repair gate: Only **1/15** still-failing repairs passed on the old patch; **14/15 (93.3%)** were legitimately red-on-old (fixing one real bug while missing a second requirement).
- Escrow rollback audit: **0/126** witness runs would have triggered escrow rollback (0 passing controls broken across all runs).
- Total LLM cost: **$0.00**.

**Decision.** Retire all three traps. None addresses the real bottleneck (missing behavioral coverage for unmet specification requirements); keep deterministic effort focused on two-signal fresh-copy probe verification.
