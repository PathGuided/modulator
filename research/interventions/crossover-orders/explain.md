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

## Can another balanced design fix both problems?

An exploratory [enumeration](positions.mjs) after the replication checked all position-balanced designs for six orders of six items. Each item occurs once in each column. Relabel the items so the first order reads 012345, then sort rows by their first item. These operations preserve all coverage counts. This leaves 9,408 reduced Latin squares to check. Equivalent schedules can occur more than once in this enumeration.

Only two reduced squares cover all 30 directed neighboring pairs. **Both cover only nine of the 15 unordered pairs in batches of two, and three at the page break.** This limitation extends beyond schedules built by shifting labels.

A different choice depends on the known failure.

- For duplicate suppression within two-row batches, 48 squares cover all 15 unordered pairs. The best of them cover 24 directed neighboring pairs.
- To exercise six different unordered pairs across the page break, 5,568 squares qualify. At best these reach 27 directed neighboring pairs and at most 13 within-batch pairs. The two maxima need not occur together.

The enumeration prints a concrete schedule for each choice. It establishes a coverage tradeoff, leaving the impact on fresh defects unmeasured.

## Reproduce

From the repository root run `node research/interventions/crossover-orders/positions.mjs` to enumerate the designs. For the replication, run `node research/interventions/crossover-orders/explain.mjs --check`. This verifies the [saved per-fault probabilities](trials/explain/result.json), decision and 32 seeded replays per arm. Exact means use every label permutation for the structured designs and six draws without replacement for random. Replays share the same faults.
