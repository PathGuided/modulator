# Do fewer schedule queries save time locally?

**Hold the window-count verifier for local use.** It reduced point queries by 74% on the registered mix. Across nine timed blocks, it never saved 20% against both a scan and direct reconstruction in the same block. The [plan](trials/local-cost/plan.json) required seven. All three methods returned every expected verdict.

The [earlier study](confidence.md) counted reads on correct model submissions. This check uses [six new UTC schedules](trials/local-cost/windows.json) and deliberately faulty requests. Each invocation opens the local configuration file, parses it and the incoming JSON request, checks the revision and validates the bitmap. For valid inputs it also decodes and checks the selected windows. One snapshot supplies the count and the point queries, avoiding a separate metadata fetch. Request construction and process startup are excluded.

- **Scan** runs the schedule at each five-minute tick until a mismatch or the end.
- **Bound** uses the [same checker](window-check.mjs) as the earlier study. It rejects excess transitions, probes both sides at the limit and scans below it.
- **Render** rounds both endpoints up to the next tick at or after each endpoint. It fills the resulting half-open ranges in a local buffer, splitting midnight wraps, then compares directly.

The [harness](local-cost.mjs) supplies independently written target ranges. Revision mismatches and short bitmaps are invalid. Correct bitmaps must pass. Flipping the first or last bit and removing every run must fail.

## Results

Times are median microseconds per request across nine blocks. Each cell averages 40 sweeps over six schedules per block. Query totals count one sweep, excluding timing repetitions. Render makes zero point queries.

| Request | Scan queries | Bound queries | Scan µs | Bound µs | Render µs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Correct | 1,728 | 606 | 22.14 | 19.98 | 19.36 |
| First tick wrong | 6 | 4 | 18.71 | 18.31 | 19.57 |
| Last tick wrong | 1,728 | 2 | 22.11 | 18.40 | 18.30 |
| All runs omitted | 391 | 391 | 17.93 | 20.10 | 21.33 |
| **Four cases equally weighted** | **3,853** | **1,003** | **19.59** | **19.56** | **21.02** |
| Stale revision | 0 | 0 | 15.47 | 15.45 | 16.13 |
| Short bitmap | 0 | 0 | 17.55 | 15.12 | 15.75 |

The bound fell back on two correct schedules. One had overlapping windows and the other had a window between ticks. When every run was missing it fell back on all six. First-tick errors were already cheap to find with a scan. Last-tick errors accounted for 1,726 of the 2,850 saved queries.

The pooled row takes the median after averaging the four cases in each block. Pooled block means ranged from 18.29 to 29.82 µs for scan, 18.47 to 22.53 for bound and 16.51 to 29.19 for render. These ranges overlap. Small differences in medians offer little reason to prefer one implementation. The [recorded run](trials/local-cost/result.json) used Node 24.9.0 on one arm64 Mac with a warm filesystem. The selected mix is synthetic. These repetitions cannot estimate production workload frequencies or savings.

## When would slower queries help?

Consider a service where local reconstruction is unavailable. Let S and B denote measured scan and bound times per valid request in one block. Add M microseconds per request for fetching trusted metadata only for bound and L microseconds per serial point query for both methods. To save 20% against scan, the bound must satisfy

```text
B + M + (1003/24) L <= 0.8 (S + (3853/24) L)
```

Across these recorded blocks, the seventh lowest required L gives the crossover for seven wins against scan alone.

| Extra metadata µs per request | Extra µs per query at crossover |
| ---: | ---: |
| 0 | 0.045 |
| 10 | 0.161 |
| 100 | 1.199 |

This sensitivity calculation assumes additive delays without batching, caching or concurrency. It models an extra cost on top of measured local work. It does not measure a remote service. Where trusted endpoints are available, render pays neither extra cost. Bound already beat render by 20% in only one block, so no nonnegative delays of this form can meet the registered decision rule. A useful next test would measure a versioned service that supplies a count and batched point queries while withholding endpoints.

## Reproduce

From this directory, run `node local-cost.mjs --check` to replay verdicts and query counts and recompute the decision from stored timings. Run `node trials/local-cost/sensitivity.mjs` for timing summaries and crossover estimates. Running `node local-cost.mjs` without flags prints a fresh measurement and leaves the registered results untouched.
