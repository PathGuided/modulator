# Can two failure examples cover two independent faults?

## Why test this?

The [retrieval study](../go-report-retrieval/README.md) made one failing test and its location visible on ten Go reports. One example answered the question there. A builder fixing a compound failure needs to notice the second problem too. In the development checkout, several validation tests share a single assertion helper in `args_test.go`. Conversely, one test of inherited flags checks two setup orders on separate lines of `command_test.go`. Distinct test names and distinct locations can each exaggerate the number of faults.

## What changes for the builder?

Try stratified sampling in the first failed-command preview. Reserve two rows. Keep the first source diagnostic for a failed test. For the second, prefer a different test in another source file, then a fresh location, then a different test. A failure location is an observable sampling stratum. It cannot establish what caused the failure.

## Transfer gate

- After a failed Go JSON command exceeds the [shell capture](../../../src/harness/bash.mjs), use the [earlier recorder](../go-failure-history/README.md) to recover diagnostics. Select from the resulting text in the [storage preview](../../../src/transforms/store-and-reference.mjs). Use only explicit failures and source diagnostics from that package and test. Never give the selector task labels, source, patches or prior test outcomes.
- Compare stock, supplemented storage alone, the first two records, the first two distinct tests, and sampling by location. Use the same 4,096-byte ceiling. Keep the panel size, formatter and remaining preview identical between the three selection rules. Score the entire first preview, before searches or follow-up reads.
- Run the unchanged suite on clean code, on each fault separately and on both together. Require independent witnesses from the isolated runs. Score only a test and location that belong to the same fault in the isolated and combined reports. Test false pairings, incomplete rows and accidental credit from unrelated output.
- Use the native development module for feasibility. A live implementation would also need verified reporter identification and separation from test history. Other reporters would need their own adapters for the same fields.

## What could go wrong?

The second slot could rescue an unrelated failure when the first several tests all hit the same helper. It could also hide an independent failure using that helper. The storage budget can drop a fault before selection, and a panel might displace evidence from the normal preview. Count both gains and losses. This screen cannot measure repair quality or the frequency of these situations.

## Results

**Advance only to a comparison across independent projects.** The location rule covered both faults on all eight reports. Taking the first two distinct tests covered four. A simpler post hoc rule covered seven, and we found a real test sequence where the location rule hid a fault.

| First preview | Both faults visible | Individual faults visible |
| --- | ---: | ---: |
| Shipped capture and preview | 0/8 | 0/16 |
| Supplemented storage, unchanged preview | 0/8 | 0/16 |
| First two source records | 1/8 | 9/16 |
| First two distinct failed tests | 4/8 | 12/16 |
| Prefer another file or line | 8/8 | 16/16 |

The [plan](trials/paired-faults/plan.json) treats each pair of changes as one report. The [results](trials/paired-faults/result.json) record one bit for each component in [declaration order](projects.mjs). For instance, on `dev-go-04` several argument checks failed through the same count helper. The first two test names both pointed to the exact-count problem. Selecting a different line exposed a separate range problem. There were four gains and no losses against the first two distinct tests.

All three panels used the same compacted body and exactly 384 bytes for two rows, including unused space. The ceiling was 4,096 bytes. Equal byte counts can have different token costs. The storage transform ran with its default relative pointer, before a real adapter supplies an absolute path. No files were delivered to a model.

The scorer used the full native runs to identify a unique witness for each fault. It required the same package, test and source location in that fault's isolated run and the compound run. If that test also failed in the other isolated run it was ineligible. In the preview it required a labeled failure row or a source record and an explicit fail event for that test. This is a strict measure of visible attribution. The stored artifact can still contain evidence a builder could retrieve.

## What could reverse the result?

We ran three **post hoc** checks outside the decision rule.

- Dropping the explicit status requirement exposed both locations on 2/8 stock previews and 2/8 supplemented previews. Each showed 8/16 individual locations. These scores look only for the test name and location together.
- Keeping the first and last distinct tests at the same byte cost covered 7/8 reports (`PFPPPPPP`). The only miss was `dev-go-04`. Report order may explain much of the improvement.
- We introduced two separate mistakes in the exact-count validator and ran each alone and together against the same unmodified tests. Tests for both faults reported through `args_test.go:90`. The first fault also surfaced in a combined validator at line 519. Preferring that new location showed the first fault twice. Both the first two distinct tests and the first and last distinct tests retained evidence for both faults. This deliberately constructed reversal is excluded from the eight registered reports.

We used one project and eight components, each appearing in two pairs. These counts are descriptive. They cannot establish an independent effect across repositories. Before a repair trial, compare against first and last distinct tests on fresh repositories, including shared helpers and interleaved test output. Aggregate repeated histories within each project and use a paired sign test across independent projects. Stop if ordinary spacing explains the improvement or if losses on shared helpers outweigh gains. No runtime policy changes follow.

## Reproduction

From the repository root, set `DEV_GO` to a development checkout containing Git revision `7e347144575b042e329f09a3d14110197f6d293a`. Use Node 24.9.0, Go 1.26.1, installed repository dependencies and an offline Go module cache. The scripts extract trusted source files to temporary directories. They run the same 183 unchanged top-level tests from two files. They never run generated patches.

```sh
node research/interventions/failure-panel/check.mjs
node research/interventions/failure-panel/analyze.mjs
```

The first command includes calibration and the later reversal probe. The second recomputes the registered marks, verifies the saved results and prints both sensitivity checks. Reporter formatting and ordering may vary across environments.
