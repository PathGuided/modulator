# Explicit Ruff flags saved calls but lost authorized repairs

Retrospective record · 26 December 2026 · [Pilot](../ruff-uninterrupted/result.json) · [Fresh comparisons](../../../../trials/stack-replications.md)

**Question.** On projects recognized by the corrected detector, do exact flags reduce unwanted writes without impeding repairs? The primary comparison changed the shipped warning to explicit commands. Silence was an extra control.

**Evidence.** Twenty fresh projects, two attempts per condition, 240 sessions and 541 requests cost $0.168535. Ember 1.1 via Meta and HY4.1 Flash via Tencent FP8 each passed 39/40 with either message. Both routes recovered an incomplete attempt and lost one accepted repair. Ember lost the remaining diagnostics. Flash hit a cutoff. Neither produced any unauthorized writes, even in silence.

**Decision.** Hold both. Calls fell from 99 to 62 on Ember and from 112 to 67 on Flash, but neither met the repair requirement. The [scorecard](../../../../trials/stack-replications.csv) retains primary results and digests. Test inspection-only wording separately from authorized repairs.
