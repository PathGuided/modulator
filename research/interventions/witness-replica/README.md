# Does faster witness replay transfer to a linked checkout?

**Advance the combination for further engineering.** In 16 paired batches it cut median paired elapsed time by 25.7% versus stock and 13.6% versus projection alone. It was faster on 15 and 11 of those pairs respectively. Across eight distinct builder histories and two timing blocks, every arm ran all 48 probes and preserved the same 16 expected assertion failures.

| Setup | P/F/I/C batches | Observation and root calls | Fetches | First block (s) | Reverse block (s) | Total (s) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Stock | 16/0/0/0 | 310 | 48 | 16.37 | 15.25 | 31.62 |
| Projection | 16/0/0/0 | 96 | 48 | 13.84 | 12.79 | 26.62 |
| Both | 16/0/0/0 | 96 | 18 | 12.06 | 11.99 | 24.05 |

The combination cut **total** elapsed time by 23.9% versus stock and 9.7% versus projection. The [registered threshold](trials/linked/plan.json) used median paired ratios. Timing includes replay through cleanup except for the scripted builder update. Query counts exclude patch application, dependency discovery and probe commands. No timeouts or model turns. Cost was $0 per pass.

In both commit cases, the builder changed the English fallback between checks. A pinned base allowed two seed hits and kept the old Git commit. A moving base required a fresh fetch and allowed one hit. Both exposed the changed working translation. Removing a regional override restored the fallback while renaming it to Italian created a new failure. These outcomes come from controlled edits on one additional service.

The one-minute host load average rose from 33 to 81 during the run. Reversing order helps bound order effects but cannot establish speedups on other machines. The next decision needs bounded, cancellable copying, fresh-fetch fallback and validation beyond this local filesystem. The probes were trusted. No adversarial isolation or concurrent mutation within a copy was tested.

## Transfer gate

1. [Replay](../../../src/adapters/pi/witness.mjs) calls copyProject for every witness. [Isolated review](../../../src/adapters/pi/isolated-review.mjs) normally requests review metadata and fetches the commit each time. [The first study](https://github.com/PathGuided/modulator/pull/706) saved time on one order service. Replicate its combined candidate in the serial witness loop only. Preserve review digest checks and execute all three probes.
2. For each copy, observe the workspace root and current commit with Git, then obtain fresh status and a fresh patch. Only a matching root and chosen base allow a private bare seed to be copied again within this batch. [Reusing mutable files](https://github.com/PathGuided/modulator/pull/696) already missed live changes. Neither service names nor probe results enter this decision.
3. A developer running checks from a nested service in a linked worktree can edit shared translations, install a new ignored dependency or commit midway through replay. Probe writes to Git refs or dependencies must stay private. Compare stock, projection alone and the combination on those changes with independent file inventory and service checks. Cheaper verification benefits users only if all required checks still run against current inputs.
4. Before registration use two calibration histories, a clean service and an untracked locale override. Require the reference to pass both. Reject missing overrides, changed dependency data, wrong fallback language and missing or wrong failed IDs. Verify observations against literal expectations, inventory and original Git state. A timing win with any mismatch fails. Use only authored probes on disposable local projects.

The decision is whether the original savings merit further engineering on independent layouts. This is an offline replication, with no production change or model calls.

## What a pass means

Each assignment starts a separate linked worktree. A German greeting runs first. The builder updates the checkout before the Canadian French and Italian checks. Canadian French should use French unless a regional dictionary overrides it. Italian normally falls back to English. The service loads an ignored suffix dependency relative to its nested working directory and dictionaries from outside that directory.

Each probe records its result, workspace file digest, commit, tags and presence of a synthetic ignored environment file. It writes a local tag and corrupts the disposable dictionary and dependency before asserting its output. The grader checks the ordered observations, current input digest against the builder, expected Git base, absence of prior tags and exact set of failed assertions. A batch can pass the study with failing assertions if those failures are expected. Missing observations, leaked writes and incomplete cleanup invalidate the run.

The clean and local calibration histories both passed under stock, projection and the combination. A deliberately tracked-only copy passed just the clean case and lost the regional override. The grader rejected a missing override, incorrect fallback and stale suffix plus altered receipts. Correctness is a prerequisite for measuring savings, so the stock reference has to pass every batch.

## Reproduce

Use Node 24.9, Git 2.49 and macOS. Run from the repository root. Scoring the recorded data is offline and needs no Git history. Executing the fixture needs Pi sources from commit 67942d19 and the two hash-checked modules from [the replicated implementation](https://github.com/PathGuided/modulator/pull/706). If those exact modules are absent locally, fetch the PR head containing f0be62b6 with Git first. The loader changes module URLs only.

```sh
D=research/interventions/witness-replica
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/analyze.mjs"
```

For fresh execution, set TMPDIR to a private external scratch directory. Use a disposable home and a clean environment with Node and Git on PATH. Run `node "$D/check.mjs"` for calibration and `node "$D/analyze.mjs" --replay` to verify the non-timing observations. For independent timing use `node "$D/analyze.mjs" --measure "$TMPDIR/new.jsonl"` with a new checkpoint path. The report goes to stdout. Remove your scratch data after review.
