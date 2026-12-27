# Which passing probes need another run?

[The moving checkout study](https://github.com/PathGuided/modulator/pull/731) produced seven false passes in twelve scripted histories. Rejecting every mixed set also lost three valid passes. Can we recover the right list of failures with fewer repeated executions than replaying the entire set on drift?

## Transfer gate

1. Borrow optimistic validation from database transactions. In [replayWitnesses](../../../src/adapters/pi/witness.mjs), fingerprint the regular files in each private copy before adding a probe. At the [harness settlement boundary](../../../src/harness/witness.mjs), compare each version with the final tree. A matching first pass needs no repeat. Retest only mismatches once, checking the new copy and the checkout again. Missing evidence or continued motion means unknown.
2. Use per-copy equality only, including untracked files and ignored dependencies when materialized. Do not infer dependencies from file extensions or module loads. Compare against keeping stock passes and repeating all three on any observed drift. The same histories, signed-off fixture commands and final contents apply to all three. No production code or authority to execute additional commands changes.
3. Replay three trusted checks against a multi-file delivery service with concurrent changes scheduled between isolated executions. Include persistent and transient changes, harmless drift and compound defects. Repeat the actual frozen probes on the final tree. Share those measurements across shadow schedules. Independently call the service in a new process to check the exact set of broken regions.
4. Calibrate on two separate histories. Check the reference and three individual defects. Reject missing fingerprints, a moving recheck, a wrong failure set and a stale prior pass. Expect fewer repeated probes on partial drift. Late changes may require every probe. Equal visible bytes cannot certify time, environment, Git metadata, empty directories or nondeterminism. Only consider trusted deterministic probes and bounded inputs.

## Advance to engineering validation

Selective replay matched every final failure set, improving from 6/16 to 16/16. Full replay after drift also reached 16/16 but needed 42 additional executions against 21 selective. Stock missed 12 individual defects in 10 histories.

| Policy | Exact histories | Missed defects | Additional probes | Total probes |
| --- | ---: | ---: | ---: | ---: |
| Original passes | 6/16 | 12 | 0 | 48 |
| Full replay on drift | 16/16 | 0 | 42 | 90 |
| Selective replay | 16/16 | 0 | 21 | 69 |

All three schedules use the same 16 histories. The runner measured the union of requested rechecks once, then scored which observations each policy used. Counts are per-policy execution requirements. Selective replay cut extra executions in half and total executions by 23.3% relative to full rechecking on drift. The offline comparison used no provider, model, reasoning tokens or paid calls. No invalid checks or timeouts occurred. Timing was outside the design.

On a temporary override the first and last probes used the final files. Only the middle one needed repetition. On a late change all three needed repetition. The full file comparison still invalidates evidence after an unrelated note changes. Qualifying mixed copies alone would have discarded useful passes. Replaying the mismatches can establish whether a change mattered.

The first twelve scenarios revisit the delivery fixture from [PR 731](https://github.com/PathGuided/modulator/pull/731). Four more cover a change after the second check, two simultaneous failures, two late failures and a harmless note after the second check. Each probe uses a separate call to the production replay function. This omits model search, review and the surrounding finish loop. The harness would need to retain each probe's version while it still owns the frozen checks. Do not automatically repeat arbitrary commands. Evaluate fingerprint overhead and changes during the extra checks on authorized deterministic probes. Keep unknown on unsupported state.

## Reproduction

From the repository root on POSIX with Node 24.9, set TMPDIR to disposable storage outside the checkout. The collection command runs only authored fixtures. Compare rows independently of collection date.

```sh
D=research/interventions/witness-revalidate
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/collect.mjs"
node "$D/analyze.mjs"
```
