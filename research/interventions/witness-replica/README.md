# Does faster witness replay transfer to a linked checkout?

## Transfer gate

1. [Replay](../../../src/adapters/pi/witness.mjs) calls copyProject for every witness. [Isolated review](../../../src/adapters/pi/isolated-review.mjs) normally requests review metadata and fetches the commit each time. [The first study](https://github.com/PathGuided/modulator/pull/706) saved time on one order service. Replicate its combined candidate in the serial witness loop only. Preserve review digest checks and execute all three probes.
2. For each copy, observe the workspace root and current commit with Git, then obtain fresh status and a fresh patch. Only a matching root and chosen base allow a private bare seed to be copied again within this batch. [Reusing mutable files](https://github.com/PathGuided/modulator/pull/696) already missed live changes. Neither service names nor probe results enter this decision.
3. A developer running checks from a nested service in a linked worktree can edit shared translations, install a new ignored dependency or commit midway through replay. Probe writes to Git refs or dependencies must stay private. Compare stock, projection alone and the combination on those changes with independent file inventory and service checks. Cheaper verification benefits users only if all required checks still run against current inputs.
4. Before registration use two calibration histories, a clean service and an untracked locale override. Require the reference to pass both. Reject missing overrides, changed dependency data, wrong fallback language and missing or wrong failed IDs. Verify observations against literal expectations, inventory and original Git state. A timing win with any mismatch fails. Use only authored probes on disposable local projects.

The decision is whether the original savings merit further engineering on independent layouts. This is an offline replication, with no production change or model calls.
