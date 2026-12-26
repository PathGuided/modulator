# Can a configured window count replace a transition count?

**Advance to an integration study for sparse schedules.** The [earlier verifier](transition-count.md) required a trusted exact count of reference transitions. This [trial](trials/transition-bound/plan.json) used only the number of configured windows, available from the length of the configuration array with zero reference label reads. The verifier agreed with exhaustive equality on all 96,879 synthetic pairs. It saved 37.4% of reads across the eight correct daily schedules. Five of those schedules still required a complete scan.

## Why the fallback matters

Each contiguous cyclic window contributes at most two transitions to a union of k windows. The local candidate can be rejected immediately above 2k changes. At exactly 2k, compare both sides of every proposed transition, including across midnight. Every matching bracket forces a distinct reference change with the correct orientation. There is no room for another change between brackets. At a bound of zero one label suffices. Below the bound the verifier scans from tick zero to first mismatch or the end.

For example, the hidden fixture runs from minute 300 through 339 and again for minute 980 alone. A candidate that omits minute 980 matches both sides of its remaining transitions. Its two changes leave room for another two, so the verifier falls back and discovers the omission. The unsafe control accepts this file.

## Reference label reads

The [results](trials/transition-bound/result.json) count each proposed file once per configuration. All three methods stop at first disagreement. Errors on faulty files are false accepts. There were no false rejects.

| Daily method | Reads on 8 correct files | Reads on 11,559 faulty files | False accepts |
| --- | ---: | ---: | ---: |
| Scan | 11,520 | 8,305,284 | 0 |
| Bound with fallback | 7,216 | 1,077,428 | 0 |
| Bound without fallback | 34 | 30,070 | 10 |

On clean files the empty configuration used one read, the overnight schedule eight and the hidden schedule seven because two brackets share a tick. Touching, overlapping, nested, full-day and jointly covering windows each took all 1,440 reads. A separate exhaustive six-tick test crossed 1,333 ordered configurations of up to two windows with all 64 bitmaps. Only the unsafe arm erred, accepting 960 of 83,979 incorrect pairs.

The 87.0% reduction on faulty daily files depends on the fault mix. Single-minute flips account for 11,520 of 11,559 faulty files. The bound rejected 4,305 files before querying any labels. The jointly covering configuration alone cost 1,038,503 reads on faulty files because every candidate required fallback there. The cases are correlated and give no estimate of production fault rates.

## Scope and reproduction

The guarantee requires a stable binary union of contiguous windows and an accurate or conservative upper bound for that same configuration version. A missing rule or a pause within a window can make the bound too low. The verifier scans local candidates, and the grader separately paints each window onto a bitmap. Neither activity is charged as a service query. Where actual endpoints are accessible, compare local merging or direct rendering with this method before adoption. A useful next measurement is the fraction of correct real schedules that reach the bound, alongside service and local processing time.

Run `node transition-bound.mjs --check` in this directory to regenerate measurements and compare them with the saved decision, scores and counts. The [verifier](window-check.mjs) and [fixtures](transition-bound.mjs) run offline with no model calls.
