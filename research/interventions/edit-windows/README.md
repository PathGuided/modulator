# Which extra lines can make an ambiguous edit unique?

## Transfer gate

**Observation.** In the [public PG17 trace](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1), one of 95 native edit calls reported duplicate text. The disputed replacement on combined turn 184 had a 163-character target. Another call at 186 included the same target and 306 extra preceding characters plus another change. It failed to match. Turn 189 repeated the replacement with 180 preceding characters and failed. Turn 192 succeeded with 73 following characters. The successful target was in earlier Bash results on turns 58, 102, 181, 185 and 191. Neither failed expansion appeared there. Other edits occurred between retries. This one sequence cannot establish how often a different hint would help.

**Mechanism.** Borrow minimum distinguishing substrings from text indexing. In [describeEditTarget](../../../src/edit-target.mjs) after a native multi-edit reports multiple matches, test complete lines on both sides of each literal match. Give the caller choices that preserve the exact text already sent, avoid the other replacements in the same file and fit the existing message budget. Do not choose the intended site or write anything. [Lexical hints](../lexical-scope-edit-disambiguator/README.md) prefer expanding upward and do not check the other replacements.

**Runtime signal.** Use the compound request, Pi error and current bounded file already obtained by [captureEditTarget](../../../src/adapters/pi/observations.mjs). Require unambiguous sibling targets and exact text. If choices are incomplete or stale, leave selection and reinspection to the caller. A direct comparison with the existing feedback must include a control that simply widens both sides.

**Falsification.** Invoke native Pi on genuine multi-hunk changes in multi-file public commits. Check that every proposed choice can be copied without including another edit, and that the intended choice yields the precise requested file. Audit a complete reference and corrupted candidates before scoring. Count source disclosure, byte cost and fallback separately. A choice can be unique but semantically wrong. Recovery still requires model judgment.

## Calibration and final design

A scripted active Pi build received today's multi-match response after an actual two-hunk refusal. The first suggested block included the other edit. Copying that block exactly would create an overlap. The script verifies the existing quoted feedback and that no file was written. The single-hunk error takes a different routing path and is outside this study.

Initially, two natural cases (`dabe278d`, `55bdcbf4`) saturated the current approach when allowing callers to trim the shown windows. We added a near-sibling stress test and kept natural and stressed results separate. A second calibration on `a386affa` and a generated two-handler source with an adjacent change gave stock one pass of two. The grader accepted the complete reference and rejected a wrong occurrence, omitted change, extra write and refusal. Eight rejection probes include a changed file, overlapping siblings and excessive disclosure.

The primary unit combines a real two-hunk request with a separate stress variant. In public multi-file commits, select one literal changed span occurring two to five times and another changed span with a unique match in the same file. Use zero-context deleted or replaced lines. The caller submits the unique hunk first. Replay only those two changes. In a fresh copy add a third replacement, a comment on the nearest unique line within two intervening lines of one occurrence. Alternate which side wins ties. The original ambiguous target, both changes and intended file stay fixed. Neither file is executed.

Stock gets credit if a caller could trim any verbatim window in the actual `current` fact into a safe retry. The two alternatives show only additional lines and a line number for each possible site. The symmetric control grows equally on both sides up to three lines each, stopping at a file edge. The shortest version tries both directions independently under the same bounds and minimizes additional UTF-8 bytes. Both require all choices to be disjoint from sibling edits and unique in the current file. If any option is missing or the fact exceeds 2,048 bytes, retain the current feedback unchanged. No source outside the file already inspected enters either hint.

## Results

**Hold.** The shortest windows added two complete pairs over both controls, with no stock losses. Registration required four over stock and two over symmetric. The shortest alternative lowered surrounding source volume by 70% and fact volume by 60% across both variants. It made 31 offers in 32 histories, retaining the original feedback once.

| Feedback | Both histories complete | Original sites | Stress sites | Surrounding source bytes | Fact bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Current | 13/16 | 37/38 | 35/38 | 11,968 | 28,154 |
| Symmetric | 13/16 | 38/38 | 35/38 | 9,393 | 20,351 |
| Shortest | 15/16 | 38/38 | 37/38 | 3,582 | 11,371 |

Every proposed choice was tested with the installed Pi editor against an independent splice of the original request at that site. The 220 supported choices all produced the corresponding exact file in memory. These are repeated alternatives, not independent tasks. Without the added sibling, current feedback covered every site in 15 of 16 jobs. Both alternatives covered all 16. With the added sibling, at least one printed stock range intersected a sibling edit in 14 of 16 jobs. Callers could often trim the block and still get a unique retry. In the stress variant of `0b84fbc9`, even the shortest approach fell back and left one of three sites unsupported.

Source volume counts surrounding text in the suggested windows. The stock count excludes repeated copies of the original target and ignores declaration labels. The compact count includes all supplied prefix and suffix bytes. Fact volume includes instructions, delimiters and labels before the harness quotes the message. Neither number estimates tokens, time saved, source the caller has never seen or model behavior.

## Why a smaller hint may hurt

A separate post-panel example contains two functions called `fast` and `safe`. Their next lines differ, so the shortest choices uniquely identify positions but show neither function name. The current lexical feedback names both. A caller asked to modify `safe` could need another read. Even an exact, nonoverlapping edit can change the wrong function. Keep the current default. A future comparison should measure correct site selection with and without the enclosing names.

The mechanism assumes the same text during retry. It checks current matches, counts and siblings, and cannot prove an unchanged revision. A production path would still need ordinary fresh validation, user permissions and the ability to decline every choice. The study does not infer that any archived failure would have been avoided.

## Reproduce

Use a full Git clone, Node 24.9, installed Pi 1.10.0 and default Git diff settings. The panel uses 16 different files from 16 historical changes. Each source file belongs to a multi-file commit, but only one file per change is edited in this replay. The [plan](trials/windows/plan.json) and [scorecard](trials/windows/result.json) specify task order. The active script stops at two scripted turns, after checking delivery and confirming the failed batch made no write. Only the optional final command needs the two public PG17 transcript archives. It checks aggregate text relationships without executing any recorded command.

```sh
d=research/interventions/edit-windows
node "$d/active.mjs"
node "$d/check.mjs"
node "$d/analyze.mjs"
node "$d/trace.mjs" "$PG17_ARCHIVE_DIR"
```
