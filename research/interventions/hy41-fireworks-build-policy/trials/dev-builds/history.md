# Fireworks HY4.1 Flash development builds

**Route and controls.** Fireworks `accounts/fireworks/models/hy4p1-flash` with high build reasoning, Pi 1.12.0, Linux bubblewrap, and independently graded development tasks. The control revisions were stock Pi and `5edf83eb` with the default Modulator pack. The alias fix at `99ed3da6` set isolated review, second look, and witness reasoning to low. Runtime experiments were tested on separate committed snapshots.

| Snapshot | Change relative to the preceding snapshot |
| --- | --- |
| `811ebd70` | Omit structured build artifact calls in direct spec builds for heavy builders prone to vacuous verification |
| `411b6705` | Hold finish once for a small slice of affected tests from the starting revision |
| `d83dd25a` | Defer early falsification and consumer guidance to the existing finish and review checks |
| `ec091086` | Give a brief verification planning prompt before editing when the artifact tool is unavailable |

**Matched finish replay.** The no-intervention grade, generic recheck, and executable verifier started from the same saved first draft and session leaf within each task. Both live finish arms used the same verifier-compatible runtime at `d9537e54`. The verifier authored probes at low reasoning on Fireworks.

## Initial 5 GB development cohort

The TypeScript stock run was killed by the memory limit. Nine other stock and alias-fixed runs could be paired. Terminal task passes require the agent to finish within 30 minutes.

| Comparison | Stock or prior variant | Treatment | Final checks | Treatment cost |
| --- | --- | --- | --- | --- |
| Stock to alias-fixed default, nine tasks | 7/9 passed | 6/9 passed | 60/65 to 59/65 | $1.267 vs $0.804 |
| Alias-fixed default to direct build, five tasks | 4/5 passed | 4/5 passed | 34/36 to 34/36 | $0.643 vs $0.530 |

The Cobra draft passed 8/8 checks before and after three needs-fix reviews. The alias-fixed run timed out with those checks still passing. The direct-build cachetools run improved from 7/8 to 8/8 over four standard review passes. The generic and executable finish replays from that same cachetools draft both scored 7/8. They also left the TypeScript draft at 5/6. The executable verifier reported a successful probe repair on TypeScript while the independent grade stayed at 5/6.

Scout and HALO processed a reduced 23-trace sample. Two runs showed review-directed repair and neither re-read the spec after the review in the reduced trace. One reported earlier test commands that Scout did not observe again after the last repair.

The closeout arm passed two of five tasks and scored 28/34 checks. Across the same five tasks, the alias-fixed default also passed two and scored 26/34. The closeout reminder appeared once, on the passing cachetools draft. It did not appear on the two drafts with improved check totals, so those gains cannot be attributed to its delivery.

The generic recheck of the saved 8/8 Cobra draft finished in 2.6 minutes for $0.044 and preserved every graded check.

## 8 GB follow-up

The short test plan and its deferred-audit control tied on the two gradable pairs at one pass and 12/13 checks each. The Python grammar draft gained one first-finish check, from 4/6 to 5/6, but both arms finished at 5/6 and timed out. Go semver passed before review in both arms and completed in 3.7 minutes with the plan versus 6.4 minutes in the control. The TypeScript plan run was killed after saving a 4/6 draft.

Two evaluator batches aborted while deleting read-only test directories. Completed results were graded without further API calls. The unfinished work ran with a cleanup-only evaluator copy under a new run plan. Some interrupted calls have only partial usage receipts.

On four gradable pairs against the original default pack, the alias-fixed pack passed 3/4 versus 4/4. Both scored 31/31 checks. The alias-fixed BuntDB run had a perfect first draft and timed out with all checks still passing.

The original default pack and the direct-build variant had seven gradable pairs at 8 GB. The original pack passed 7/7 and scored 53/53 checks. The direct build passed 6/7 and scored 52/53 checks. The affected-test closeout passed both gradable pairs against direct build, which passed one of the two. The closeout hold did not fire on either pair. The deferred-audit arm removed the observed first-green advisories on those two tasks and tied the closeout control at 2/2 passes and 16/16 checks. Fireworks stopped the remaining TypeScript arms after both saved first drafts.

The executable replay of Cobra also preserved 8/8 checks and finished in 6.9 minutes for $0.061. The original review run from that draft timed out despite preserving the same checks.

## Spend and decision

The campaign recorded $9.546 in estimated spend from completed receipts and the route smoke check. Partial receipts from interrupted attempts accounted for at least another $0.17. Fireworks then rejected 17 assignments with HTTP 412 and reported that the account was suspended. The exact invoice total and reason for suspension are unknown. The raw plans and run results are under `runs/` in the HY4 lab on restory-box.

Keep the Fireworks alias correction. The runtime trials did not establish a repeatable quality gain across stacks. Their commits are preserved on `experiment/hy4-fireworks-runtime-trials`.
