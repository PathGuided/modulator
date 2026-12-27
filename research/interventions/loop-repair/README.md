# Can a CPU location help builders repair a stalled service check?

**Failure.** The [earlier multi-file timeout study](../timeout-inflight-liveness-triage/README.md) ended with ten timed-out stock builds. Its successful static hints depend on modified files. On a fresh checkout there can be no modified hunk to show. A [background CPU sampler](https://github.com/PathGuided/modulator/pull/619) found a delayed loop three times but missed an immediate one in all three repeats. Can the location help a builder fix the cause?

**Mechanism.** On a direct Node command explicitly run under profiling in a trusted workspace, append at most two project locations to the timeout result in `src/harness/bash.mjs`. Use the worker and sampling rule from the prior study. Keep the hard kill and the original status. In both arms run the same sampler. Isolate what the builder sees. There are no earlier edits on the initial timeout. Do not insert any hints from the task author or grader.

**Test.** Two independent service workspaces with executable JS, layered configuration, tests and documented behavior. Compare initial checkout failures using pinned builders, native Pi read and edit, and a fixed check. Limit changes to JSON data. Grade configuration meaning independently of the visible smoke check. Require a fresh pass after the last edit. Preserve unrelated services. Check reference repairs, bypasses, invalid data and wrong-scope mutations before registration.

**Prediction and reversal.** Profiling could save an aimless scan of many adapters or a blind rerun. A shared hot helper may instead draw attention away from the data supplied by its caller. The observable outcome is accepted work, with lookup count, repeat timeouts, elapsed time and cost as secondary measures. A ceiling in the controls ends the screen for that route.

## Result

**Hold on all three families.** Every stock and hinted build repaired the correct settings and ran a fresh passing check. Nobody encountered a second timeout. All 72 calls cost $0.00355558. The [scorecard](trials/pilot/result.json) covers twelve builds on two distinct tasks.

| Family | Stock → hint, turns | Stock → hint, successful read calls | Stock → hint, dollars per acceptance |
|---|---|---|---|
| DeepSeek Flash | 13 → 11 | 30 → 31 | 0.000405 → 0.000376 |
| Mistral Nano | 10 → 9 | 22 → 26 | 0.000331 → 0.000266 |
| HY Flash | 14 → 15 | 34 → 34 | 0.000189 → 0.000210 |

The small differences cannot establish cost savings. Builders could batch native reads of short files. All had access to a sorted file inventory. The initial command observation is shared across families and excluded from elapsed times.

For routing, the observed hot function was the resolver and the caller was the affected service. The builder needed to restore delegation instead of bypassing it. For paging, the hot function identified the service, but the live check alone could pass while failover stayed broken. Each exercise admits a green but wrong repair. Both were rejected by the independent grader.

The initial routing implementation used a string lookup and produced no qualifying frame in four development checks. The prospective comparison used an indexed representation and required observed frames on both first commands before any calls. The 150 ms initialization models a delayed stall. Immediate hangs and deployments without a clear profile remain outside this comparison.

## Reproduction

The worker and preload are pinned by digest in `check-command.mjs`. Use Node 24.9.0, project dependencies and the sibling `loop-sample` directory from [the sampling study](https://github.com/PathGuided/modulator/pull/619/commits/9c839266fece0064019a7f7651e6915708afa590). If that study is in a separate checkout, set `SAMPLER` to its `research/interventions/loop-sample/async.mjs`. Run `node check.mjs` and `node score.mjs pilot` from this directory. Timing can affect observed frames. Reconstructing paid results requires the private receipt file as a second argument after `pilot`. Never run provider calls as part of verification.
