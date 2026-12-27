# When can Pi retract an exception warning?

[Ordered edits](https://github.com/PathGuided/modulator/pull/694) exposed two ways to silence a useful warning by simply rerunning the shipped detector. One caller mentioned the new exception in a comment. Another caught the exception and rethrew it. The ordinary parallel Pi challenge already got four projects right across three repeats. But after splitting each caller repair into an import and a handler edit, one otherwise identical batch delivered 0, 2 and 1 stale locations across three runs. No evidence yet establishes how often real builders issue those calls.

## Transfer gate

1. Apply the idea of a positive control. Absence of a second detection is weak evidence that a caller was repaired. Test whether a restricted, explicit source transformation gives stronger evidence. In `src/adapters/pi/exception-contract-guard.mjs`, expose the original function, exception and caller metadata already assembled while formatting the note. Keep pending notes in `src/adapters/pi/pi-hooks.mjs` until `onTurnEnd`. Remove only verified sites and correct the count. Preserve deduplication and note charges. No runtime change here.
2. Use only a shipped exception warning associated with a successful native edit, pre-edit and final caller source, and the updated producer. Recognize a simple nullable lookup migrated to a typed catch with the same fallback and a rethrow for unrelated exceptions. Reject ambiguous imports or extra logic. The location may be outdated even when a real problem remains.
3. Record actual next-request evidence from the installed Pi SDK, active Modulator, default parallel execution and native edits. Compare policies on the same observed inputs, including quiet sessions. Use fresh projects with multiple caller files, split edits, partial fixes, incorrect status codes, wrong error identity, comments and rethrows. Do not engineer sleeps or queue barriers.
4. Grade the set of caller paths with remaining behavioral regressions by independently running the authored final handlers. Require the clean reference and reject at least three mutants before registration. Distinguish a missing stock warning from an additional suppression caused by the filter. A successful delivery screen could justify further investigation. It cannot show changes in model quality or cost.

## [Default parallel Pi](trials/default-parallel/result.json)

**The synchronous screen met its advancement rule. A separate async challenge blocks rollout.** Split import and handler edits can leave a stale note in the next request even with parallel execution. Waiting to see a typed catch, an unchanged fallback and a rethrow removed 26 of 29 stale paths. The filter preserved all 30 reported paths that were still broken.

| Policy | Exact caller sets / 39 | Paths shown | Stale paths | Broken paths omitted / 36 | Newly lost |
|---|---:|---:|---:|---:|---:|
| Shipped | 11 | 59 | 29 | 6 | 0 |
| Rerun detector | 20 | 17 | 0 | 19 | 13 |
| Match instanceof | 20 | 17 | 0 | 19 | 13 |
| Require positive evidence | 30 | 33 | 3 | 6 | 0 |

The [plan](trials/default-parallel/plan.json) covers 13 related services repeated three times. Pi 1.10.0 ran the real native edits under its default parallel scheduling. Scripted responses used the Mistral build profile with review off. All 39 traces contained a warning, including 25 with stale paths. Each policy filtered that same observed input offline. The positive filter gained 19 exact sets across nine services and lost none. Both simpler controls gained 17 and lost eight. No invalid sessions, cutoffs or paid calls. These comparisons measure locations only. We did not send altered messages, observe model responses or estimate savings.

In `option`, the builder received a warning about both adapters even though only the sync handler still needed work. The narrow filter retained that handler. On `message` it kept a stale path because equivalent code used extra braces. In `grant`, merely mentioning the new error in a comment hid a real problem before the filter could act. Existing omissions remain omissions. The detector can also quote old source even if the path remains correct.

### Challenge after scoring

[An earlier caller study](../async-infection-caller-guard/README.md) motivated a combined change. Modify `dispatch` to make the producer async in the same edit that changes the exception. Both consumers still invoke it synchronously. Both now return undefined on a successful lookup. On three independent default Pi runs the filter removed **2/2, 1/1 and 1/1** reported broken paths. A synchronous catch cannot compensate for the changed return type. This change lies outside the original test cases but within reach of the proposed filter. Require evidence that the producer changed only its failure branch before testing this in a live builder continuation.

## Reproduction

From the repository root use Node 24 with Git, Pi 1.10.0 on PATH and a disposable directory as `TMPDIR`.

```sh
D=research/interventions/handled-caller
node "$D/check.mjs"
node "$D/analyze.mjs"
node "$D/analyze.mjs" --capture
node "$D/challenge.mjs"
```

The first command checks two disjoint calibration projects and rejects wrong imports, changed fallback values, rethrows, swallowed exceptions and automatic semicolon insertion. The second independently executes the authored service probes and scores the [recorded caller sets](trials/default-parallel/observations.json). The columns are truth, stock, refreshed, typed and positive. H means HTTP, S means sync and a dash means no paths. The third command samples a new schedule and prints fresh observations. The fourth runs the exploratory async challenge. Scheduling can change which paths are exposed on each fresh run. No sleeps or forced completion order.

For these scripted batches the initial checkout and the verified post-batch source supply the before and after states. In production use bounded first snapshots and structured detector fields. The replay extractor handles only trusted note formats from these fixtures. A source-pattern check of the caller cannot prove that the producer is unchanged elsewhere, and silent suppression based on this prototype would be unsafe.
