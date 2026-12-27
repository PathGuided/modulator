# Does the failed-repair summary show what changed?

The harness keeps a short historical edit preview after a failed check. [The public PG17 archives](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) have 64 successful native edit calls before the initial profiled compaction and 15 in the repair segment. With the current formatter, 48 and 10 respectively would show the same old and new text. Neither segment produced a failed-attempt entry in a direct ledger replay. The prevalence of misleading delivery is unknown. These traces establish a property of the edits only.

Borrow the treatment of unchanged surroundings in [unified diffs](https://www.gnu.org/software/diffutils/manual/html_node/Detailed-Unified.html). The [existing editor comparison](https://github.com/PathGuided/modulator/pull/675) changed generation. This study changes only the retrospective preview in `firstEditPreview` in [the compactor](../../../src/harness/compaction.mjs). Use the same successful call, the first old/new pair and the existing failed-check detection. Find the first unequal character and center a bounded single-line excerpt there, leaving room for unchanged context. Compare the current first line, last line, first differing line, a window on the first change and windows on two separate replacements. No external source lookup, check rerun, stack rule or change to verification credit.

Use native Pi edits to tracked project data, real Node checks of consumer behavior and the actual compactor with only this formatter varied in memory. Grade the visible repair ledger by failing case, file and the specific old and new settings implicated in the failure. The grader's required values and the path that caused a test to fail are unavailable to the formatter. Check two disjoint calibration histories, an accepted reference, omitted or swapped values, wrong location, spurious failures and other mutations before scheduling.

An identifying excerpt might prevent repeating a failed approach. The first difference may be formatting or an unrelated change. A later hunk may matter more. Longer previews can displace another attempt or make newly visible text persist through compaction. Preserve the 60 UTF-16 unit cap per side and test pressure separately. Do not infer causation from timing, or actual model gains from this mechanical screen.

## Results

**Advance to another experiment only.** The [registered comparison](trials/windows/plan.json) met its rule. A second experiment with competing content found a regression. The [marks](trials/windows/result.json) cover nine failing histories in a single service plus one passing control. All policies omitted the passing check correctly. The same marks held at both registered window sizes.

| Preview | Failed checks with both values and test name | All correct | Total attempt characters |
| --- | ---: | ---: | ---: |
| Stock | 2/9 | 3/10 | 876 |
| Last line | 2/9 | 3/10 | 884 |
| First differing line | 3/9 | 4/10 | 966 |
| Window on first change | 6/9 | 7/10 | 1,198 |
| Two windows | 8/9 | 9/10 | 1,292 |

The first window recovers the tail, wide, whitespace and secondary change histories. It misses the fee in the second or third replacement. Two windows recover both second-replacement cases. All policies miss the third. A script initially compared the arm lists in different orders and stopped before scoring. Aligning iteration order with the plan resolved it.

The [exploratory pressure check](pressure.mjs) adds one earlier native read at the 1,550-token setting. A single retained declaration left stock at two of nine. The first window kept three, losing the previously covered head case because the excerpt used the space for the test name. Two declarations removed all nine complete entries for every policy. A future experiment should reserve room for the name and compare at equal **actual** length.

In the separate public workload check, the two sides matched on 58 of 79 successful calls with stock, 20 with the first unequal line, one with the first window and zero with two windows. These are counterfactual renderings of attempted replacements. A difference does not establish relevance. The archives yielded no actual failure records in these segments. No model calls or production changes.

## Replay

Use Node 24, Git, Bash, Pi 1.10 and a checkout containing 2f27f024. The study imports the committed compactor at that revision, resolving its helper imports against the checkout. It applies each candidate in memory. The archive command needs both original public ZIPs in one directory and verifies their digests. No recorded commands run.

```sh
D=research/interventions/repair-preview
node "$D/check.mjs"
node "$D/analyze.mjs"
node "$D/pressure.mjs"
node "$D/archive.mjs" "$PG17_ARCHIVE_DIR"
```
