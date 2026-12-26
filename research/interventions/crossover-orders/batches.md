# When does pairing every record help?

**Advance to replication for adapters that process two rows at a time.** At six calls per adapter, covering all 15 unordered pairs found 5.600 of six injected faults in expectation. It recovered 74.9% of random selection’s remaining misses and 81.3% of spread’s. Neither clean adapter raised a false alarm. No batch fault lost detection against either comparator.

| How the same mutations run | Random | Spread | All 15 batch pairs |
| --- | ---: | ---: | ---: |
| Three disjoint pairs per call | 4.404 | 3.867 | **5.600** |
| Every consecutive pair per call | 5.318 | **6.000** | 5.800 |

The [previous enumeration](explain.md#can-another-balanced-design-fix-both-problems) produced a schedule covering every possible pairing of six records while retaining 24 of 30 directed neighbors. We [registered](trials/batches/plan.json) that schedule and fresh faults before scoring. Each line below is one call. Each two-digit group is one batch.

```text
01 23 45
10 32 54
24 15 30
35 41 02
43 50 21
52 04 13
```

The [study](batches.mjs) passes synthetic receipts for two arms on three tasks through the real [paired scorer](../../trials/paired.mjs). It compares marks, total charges and elapsed times with a hand-computed scorecard. The adapters simulate discarding a repeated price or duration, clipping a combined charge, merging invalid and cutoff outcomes, reusing a task’s first grade, or carrying an invalid grade into a later failure. We ran each mutation both within disjoint pairs and across every consecutive pair.

## What changes the verdict?

Four faults each need one particular unordered pair. They have distinct revealing orders but the same geometry. Spread tries only 9 of the 15 batch pairs, catching each such fault 60% of the time under uniform relabeling. Random catches each 73.9% of the time. Full pair coverage guarantees detection. The task-grade fault has three possible triggering pairs and also surfaced in every full-coverage suite.

Direction still matters. The last fault requires invalid followed by failure. Both structured schedules try 18 of 30 directed pairs inside batches, giving 60% detection. In a stream, spread tries all 30 directed neighbors and the batch schedule tries 24. This one fault explains the reversal. Choose based on how the adapter processes inputs before testing. The two-row result says little about other batch sizes or how common these faults are.

## Reproduce

Run `node research/interventions/crossover-orders/batches.mjs --check` from the repository root. The [scorecard](trials/batches/result.json) records exact probabilities and a separate replay of 32 seeded suites. The replay combines both processing modes and clean adapters. The registered decision uses only exact batch rates and clean controls.

Each adapter has 720 possible input orders. Average structured results over all labelings. For a fault visible in k orders, q random orders without replacement detect it with probability 1 − C(720 − k, q) / C(720, q). An exploratory budget comparison sums these probabilities over the six batch faults. Random reaches 5.535 at 13 calls and 5.604 at 14. This compares mean detections on chosen faults. The study measures neither elapsed savings nor model performance. All monetary fields in the synthetic receipts are examples.
