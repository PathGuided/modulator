# Does a fault sweep separate accepted builds from rejected ones?

Retrospective offline check · 26 saved builds of one development task (a durable outbox) from HY4.1 Flash and Muse Ember 1.1 · no model calls

**Problem.** Nineteen of the 26 builds were rejected by the hidden grader. Running each failing hidden check alone on each saved patch showed where: 13 builds failed the check that makes one write fail, 11 of them at the same assertion (the next collection must stage both records). Fifteen failed the crash and capacity check: seven at the assertion after a killed process, eight at assertions about a refused batch. Other checks failed in 11 builds.

**Intervention.** None was run on a model. A scenario written by hand (collect two sources into an existing state folder, observe the staged record ids and event types) was swept over every saved patch and over the grader's reference solution, with 85 faults per build.

**Evidence.**

| Hidden grader verdict | Builds | Sweep reported findings |
|---|---|---|
| Accepted | 7 | 0 |
| Rejected, failed the write-failure check | 13 | 12 |
| Rejected, failed other checks only | 6 | 1 |

The one finding outside the write-failure group was a build that failed the killed-process assertion. An earlier scenario with one source flagged 10 of the 13 and none of the accepted builds. The reference solution had one finding in 85 faults: when deleting a temporary file fails after a commit, the next collection stages the same records twice. The hidden grader does not test that case. A scenario that included the collection time in `observe` reported 79 findings on the reference solution, because a record staged by the second run legitimately carries the later time. Each sweep took about 12 seconds. Cost $0.

Only three of the 19 rejected builds failed nothing but write-failure and killed-process assertions. The sweep does not see refused batches or the other failing checks.

**Decision.** Advance to a paid test of the open question: whether each model can write a usable scenario and repair its build from the report. The scenario here was written with knowledge of the hidden check, so the counts are a ceiling for a model-written one.
