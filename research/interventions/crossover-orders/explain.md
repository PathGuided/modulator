# Independent replication on pack reports

**Hold.** Across 14 injected adapter faults the revised six orders gained 0.281 detections over random. Even a perfect schedule could only gain 0.881. The [registered](trials/explain/plan.json) target of one extra fault proved unreachable. The gain over Williams, per-fault loss limit and clean control requirements all passed.

A different author froze the [faults](explain-fixture.mjs) before inspecting the [original studies](README.md), then registered the same comparison used on tool calls. We passed six rule entries through each adapter and the production [report builder](../../../src/packs/explain.mjs). The expected report specifies each row, its origin, order, status, grouping and totals. The unmodified input and JSON round trip matched on all 720 orders each. All injected faults were observable.

| Exact detection | Random | Williams | Revised |
| --- | ---: | ---: | ---: |
| Expected count of 14 | 13.119 | 13.300 | 13.400 |
| Drop a final rejected rule | 66.7% | 100% | 100% |
| Collapse matching rule IDs within two-row batches | 99.6% | 90% | 100% |
| Collapse matching packs within two-row batches | 91.3% | 80% | 80% |
| Collapse matching rule IDs across the page break | 73.9% | 60% | 60% |

## Why the page break matters

The last fault triggers only when the third and fourth rows share a rule ID. In the revised template `0 2 1 4 5 3`, those labels differ by three modulo six. Williams also puts opposite labels there. The six shifts therefore try only three unordered pairs across the break, each twice. Three entries share a rule ID. Of the 20 ways to place those entries on six labels, eight choose one label from each opposite pair and escape detection. Coverage of all directed neighbors across the whole suite still leaves this particular position exposed.

A follow-up could vary which pairs straddle page breaks. Test it on fresh faults. This report contains several easy, correlated faults, including two with identical triggers. It offers no estimate of production risk or agent performance.

## Reproduce

From the repository root run `node research/interventions/crossover-orders/explain.mjs --check`. This verifies the [saved per-fault probabilities](trials/explain/result.json), decision and 32 seeded replays per arm. Exact means use every label permutation for the structured designs and six draws without replacement for random. Replays share the same faults.
