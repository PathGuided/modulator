# Can we reuse only the committed base of a witness replay?

A fresh [witness workspace](../../../src/adapters/pi/witness.mjs) per check includes both committed code and current changes. Caching the whole private workspace in the probe-template screen missed a changed untracked input twice. Git status looked the same. Simply rechecking the list of changed paths would still lose the failure.

Borrow the distinction between immutable content and a mutable working set. Inside [createIsolatedWorkspace](../../../src/adapters/pi/isolated-review.mjs), save the private bare repository immediately after the shallow fetch and before Git creates the worktree. On a later probe in the same serial replay, reuse it only when the checkout root and full base commit are identical. Give each probe its own complete private copy. Resolve current HEAD, create the private worktree, diff the live checkout, apply the patch, mirror untracked files and copy installed dependencies every time. No paths or decisions supplied by a model. No reuse across requests. Keep single probes unchanged.

Compare stock and the private base with the stale whole-workspace strategy on a different multi-file service. Use a changed checkout between successive checks, a changed commit, dependency writes by probes and legitimate fixes as well as regressions. The no-refresh control should discriminate on two calibration tasks. Require references and mutation checks before registration. Record the command savings and wall time separately. The benefit is faster feedback without shortening verification.

A stale base, reused pointer or shared config could corrupt this comparison. Copying large Git objects can cost more than fetching. A write during snapshotting can still race. Workspaces contain trusted scripts only. Neither scratch directories nor a Git copy provide an OS sandbox. No runtime deployment or provider calls.

## Result

Hold. Reusing only the base avoided 38 of 64 fetches (59%). The median paired three-probe time ratio was 0.880. Both repeats were faster in aggregate, but the plan required a ratio of 0.85 or less. The local file change took slightly longer in aggregate. Both methods detected the regression that defeated the [full template](https://github.com/PathGuided/modulator/pull/696) in a related service. These are separate projects and timing runs.

| Arm | P/F/I/C batches | Fetches | All batches (s) | Three checks, repeat 1 (s) | Three checks, repeat 2 (s) |
|---|---|---:|---:|---:|---:|
| Stock | 24/0/0/0 | 64 | 48.10 | 20.05 | 20.52 |
| Base | 24/0/0/0 | 26 | 43.01 | 18.15 | 18.12 |

Each arm ran 64 probes on twelve variants of one service, twice per variant. Only nine variants used three probes. A changed default HEAD caused a fresh fetch. The pinned baseline kept the old delay in HEAD while reflecting current files. No skips, timeouts, model turns or provider costs. Cost was $0 per pass. The fixture measures ordinary changes between probes, excluding the time spent on the controlled update. It does not cover simultaneous writers, very large repositories or other filesystems. Concurrent load makes close timing comparisons uncertain.

The stale calibration control keeps serving the initial inputs by withholding the between-probe update. It missed the changed delay. We dropped it from the panel given that failure and the earlier result. The first collection stopped on the first single-check assignment before grading because the allocation assertion read the mode field as the number of probes. We corrected the count and excluded update duration from replay equality along with elapsed duration. We restarted the entire schedule with the same frozen plan, fixtures, candidate and grader. No measurements from the aborted attempt enter these results.

## Reproduce

Use macOS with Node 24.9 and Git 2.49. Run from the repository root with commit 9667793d available locally. The loader checks the two source digests and inserts hooks in memory. The serial replay checks all observations except timings.

```sh
D=research/interventions/probe-base
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/analyze.mjs"
node "$D/analyze.mjs" --replay
```

For new measurements use --measure with a new log path outside the repository. Stored observations follow paired execution order, then its reverse. Score marks use plan order.
