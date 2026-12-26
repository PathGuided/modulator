# A package export checklist changed one result per route

Retrospective record · 26 December 2026 · [Pilot](../ruff-package-export/result.json) · [Fresh comparisons](../../../../trials/stack-replications.md)

**Question.** Does checking indexed, named-only and retired imports improve on the shipped advice when fixing Ruff F401 in package initializers?

**Evidence.** Sixteen new cases, two attempts per condition, three conditions and 192 sessions cost $0.118337. Ember 1.1 via Meta fell from 32 to 31 passes because of one index error. HY4.1 Flash via Tencent FP8 went from 31 to 32 with one correction. In silence Ember passed all 32 and Flash passed 28 with four cutoffs.

**Decision.** Hold both. The case author used the same release grammar and independent examples. One gain on a task near ceiling leaves the value of the added wording uncertain. See the [aggregate scorecard](../../../../trials/stack-replications.csv).
