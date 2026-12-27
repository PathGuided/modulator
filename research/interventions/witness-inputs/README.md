# How much Git state does witness replay actually need?

[Reusing a committed base](https://github.com/PathGuided/modulator/pull/699) avoided 38 of 64 fetches but reduced median time by only 12% on batches of three checks. [Reusing mutable files](https://github.com/PathGuided/modulator/pull/696) missed changes. Neither observation answers whether each fresh copy builds information the witness path discards.

## Transfer gate

1. Apply database projection at the boundary between [copyProject](../../../src/adapters/pi/witness.mjs) and [createIsolatedWorkspace](../../../src/adapters/pi/isolated-review.mjs). The former consumes the working directory and omitted links. The latter calls [captureGitObservation](../../../src/adapters/pi/observations.mjs) to obtain a branch, diff digest, hygiene findings and status, then calls Git for the root and patch again. Review completion uses that digest to detect changes. The witness copy does not. Leave reviews and verification credit untouched.
2. On each disposable witness copy only, combine worktree detection, checkout root and HEAD in one Git request. Use fresh porcelain status, the existing nested-checkout rule and fresh patch application. Skip the redundant observation patch, branch and file digests. Require an unambiguous full commit ID and canonical root. Fall back to ordinary observation for unsupported layouts. No shared writable workspace or reuse of mutable inputs.
3. Compare stock, projection, committed-base reuse and both together. Use the actual serial witness loop on trusted multi-file services. Check current state including staged, untracked and ignored dependency changes between checks. Exercise pinned and moving bases. Measure elapsed time through cleanup and count relevant processes. Recheck all probes and retain failure IDs. This is not a proposal to skip verification.
4. A shorter query can miss a path with spaces, a nested checkout or a rename source. Use a deliberately tracked-only calibration comparator on two disjoint cases. Require the reference to pass, reject at least three corruptions and check boundary states before registering. Incorrect working bytes can hide a regression even if a test happens to pass. Neither this screen nor a clean timing win establishes safety for untrusted code or a production rollout.

## Advance the combination to replication

Every arm matched the expected files, symlink targets, required Git base bytes, prices and failed checks across all 24 batches. The combination reduced median paired elapsed time by 26.7% against stock and 16.7% against narrower queries alone. Total three-check time fell in both blocks. Narrow queries alone saved 13.3% on the median pair and missed the 15% threshold.

| Setup | P/F/I/C batches | Root and observation Git calls | Fetches | All seconds | Triple seconds by block | Median triple ratio to stock |
|---|---|---:|---:|---:|---:|---:|
| Stock | 24/0/0/0 | 410 | 60 | 38.68 | 15.12, 15.87 | 1.000 |
| Projection | 24/0/0/0 | 120 | 60 | 32.42 | 12.52, 13.61 | 0.867 |
| Base reuse | 24/0/0/0 | 410 | 26 | 32.79 | 11.99, 13.49 | 0.843 |
| Both | 24/0/0/0 | 120 | 26 | 30.21 | 10.48, 11.42 | 0.733 |

Each arm executed 60 probes across twelve variants of one order service, twice per variant. The median ratios use sixteen three-probe batches. Counts cover observation and root discovery, with fetches counted separately. They exclude patch application, dependency listing and the probes' own Git commands. The clock includes all these steps through cleanup and excludes time in the scripted builder update. No skipped checks, timeouts or model calls. Cost was $0 per pass.

The first attempt stopped before grading the first stock assignment. Its query assertion had assumed a dirty checkout after a builder commit. Stock correctly omits the observation diff on a clean tree. We corrected the expected count and restarted the full schedule, keeping the plan, intervention and grader fixed. The interrupted timing is excluded.

## Scope and verification

The instrumentation imports the recorded source in memory. It changes disposable witness copies only. A production implementation would need to keep this narrow result away from the review gate, handle cancellation, enforce scratch ownership and fall back on copy failures. Invalid status data fails the experiment. Static unsupported roots take the ordinary path. These local timings under concurrent machine load are not a general speed guarantee. No rule here can authorize skipping a check.

Use Node 24.9, Git 2.49, macOS and commit 67942d19 available locally. Run from the repository root.

```sh
D=research/interventions/witness-inputs
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/analyze.mjs"
node "$D/analyze.mjs" --replay
```

The offline replay verifies recorded measurements and reruns all assignments, checking everything except timings. For fresh timings use --measure with a new external log path. Stored observations use the first paired block in shuffled task order, then the exact reverse. Marks use plan order.
