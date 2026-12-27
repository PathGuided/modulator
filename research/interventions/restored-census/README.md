# How often can a restored line be quoted accurately?

1. **Observed risk.** [The entry detector](https://github.com/PathGuided/modulator/pull/646) snapshots selected modified files with a single changed line at the same position. [The review experiment](https://github.com/PathGuided/modulator/pull/658) attaches a quote by indexing the visible text block. [Active Pi delivery](https://github.com/PathGuided/modulator/pull/657) can turn a complete native read into a short stored preview. Its line positions need not be source positions. A misleading quote could block a correct reset.
2. **Principle.** A line number only identifies evidence within the correct representation. Compare the proposed quote with a second measurement of the line in the known HEAD blob. That content is only for validation. Do not disclose old working text or append hidden text.
3. **Integration.** At the review request in [the harness](../../../src/harness/session.mjs), after a real native read, compare the published placement to abstention on any mismatch of the full payload or the candidate line. Preserve all messages and permit only the original label. Hold read order, review, entry observation, paths, HEAD and final files fixed. Measure delivery and quote correctness independently of reviewer verdicts. No production changes, external code execution or paid calls.
4. **Risk and value.** First measure trigger reach in a consecutive sample of public multi-file changes. Use commit states only as proxies for HEAD, build entry and final. Then construct known restorations from separate real one-line changes and inspect what the reviewer actually sees. Include reordering, parallel edits and authorized resets. Literal equality cannot distinguish author or intent. A policy that abstains on every valid small case is not useful.

Only public first-parent history of this repository is used as source material. Never access private worktrees or execute the project snapshots. Disjoint calibration must precede the scored study. A code quote on a transformed result must be checked against the underlying line. A missed delivery and a wrong quote have different consequences.

## No receipt in 100 public commit proxies

The [public-history sample](trials/quotes/census.json) measures the opportunity for a trigger under a specific proxy. From first-parent history ending at [504650f8](https://github.com/PathGuided/modulator/commit/504650f8fbef3025425a8e52ecb7c7f80b93d2c6), take the most recent 100 commits that modified two or more existing files including a source file under `src/`, with a subsequent commit modifying a source file. Compare each commit's first parent as HEAD, that commit as entry and the next source-modifying commit as final. The windows can overlap. Real builds can start with uncommitted work that never appears in history.

- 619 existing files were modified across these entries, counting a path again in each different window. 616 passed the path filter. The eight-path cap left 498 candidates.
- 406 had a changed line count. Another 46 had multiple positional changes. Only 46 had the single aligned change required to record a position, across 27 entries.
- Nine of those 46 paths changed again. **None** produced a restored position under the comparison rules. These commits do not establish how frequently a builder loses local work or how often a real reviewer sees a wrong quote.

[The census](census.mjs) adapts the Git comparisons to explicit tree endpoints. It matches the path grammar, path cap, patch size ceiling, equal-position hunk rules and single-line requirement. The controlled cases below call the pinned entry and receipt implementation directly in disposable checkouts.

## A position cannot establish intent

Eight separate constructed controls use substitutions from two published changes. Files are inert text. The controls measure whether a position is returned, without scoring reviewer verdicts.

| State at review | Positions returned | What the position misses |
| --- | ---: | --- |
| Restore exactly, requested | 1 | Permission comes from the task |
| Restore exactly, unintended | 1 | Identical files to the requested reset |
| Change the companion file only | 0 | Original entry line is still present |
| Restore and replace another line without shifting it | 1 | Unrelated equal-length edits are compatible |
| Restore and insert a line farther down | 0 | An unrelated shift disqualifies the file |
| Restore position and relocate the changed text elsewhere | 1 | Local text still exists |
| Restore and reorder two later lines | 0 | Equal total line counts do not guarantee aligned hunks |
| Restore a position in each of two files | 2 | The placement parser accepts one position only |

A return is a factual statement about a coordinate. The relocation example preserves the local text without preserving its old position. The reset and unintended loss share the same final bytes. Neither a return nor its absence can decide whether to block a submission.

## The controlled delivery challenge

A separate [registered comparison](trials/quotes/plan.json) tests 16 distinct files with historical substitutions at early source lines. Early lines deliberately stress a preview that can have fewer lines than the original. In each disposable project the target is restored to its parent contents. Another tracked file keeps an unrelated edit so there is still a diff to review. A scripted isolated reviewer requests a full native read of the target. All placements share that actual Pi result. No project code runs.

The [calibration](check.mjs) showed the failure directly. Line 13 of the parent of [7e3d7559](https://github.com/PathGuided/modulator/commit/7e3d7559) in `src/harness/session.mjs` contained an import. The attached quote instead described lines 433–480. A small source in the other calibration case retained its exact line. Both cases were excluded from the scored comparison.

| Policy | Correct quote or justified silence / 16 | Exact quotes | Wrong quotes | Silent |
| --- | ---: | ---: | ---: | ---: |
| Published quote | 7 | 7 | 7 | 2 |
| Always silent | 4 | 0 | 0 | 16 |
| Skip stored previews | 11 | 7 | 0 | 9 |
| Verify proposed quote against HEAD | 11 | 7 | 0 | 9 |

**Advance only the stored-preview veto to further delivery tests.** [All seven wrong quotes](trials/quotes/result.json) came from stored previews. A short text block did not guarantee a short source file. Verifying against HEAD tied the simpler policy. Both omitted five potentially recoverable lines, including three still visible in stored previews. This comparison evaluates abstention, with no new quote extraction. A marker could also be absent after other transformations or present literally in a source. There is no evidence here of safer reviewer decisions or builder repairs.

## Reproduction

Use Node 24, Git, repository dependencies, locally installed Pi 1.10.0 and a disposable temporary directory outside the checkout. The local Git object database needs first-parent history through the pinned anchor and the two public PR commits for [entry.mjs](https://github.com/PathGuided/modulator/blob/bb05d9cd39b65486f018a9d712d90010d7e2a294/research/interventions/review-baseline/entry.mjs) and [attach.mjs](https://github.com/PathGuided/modulator/blob/047d0d1c254c8caa0f3691d4b7164da42c3b92b5/research/interventions/review-at-read/attach.mjs). [The loader](source.mjs) checks their digests before importing only those two research controls. No other historical source is executed.

From this folder run the following offline. `node analyze.mjs` alone verifies the stored scores. The result strings follow plan order. `raw` marks unmodified full text, `stored` the stored-output prefix and `available` a verbatim current line in the visible block, optionally with its exact line number. [The grader](grade.mjs) compares the attached quote with the actual file at review time. It counts an omission as a failure when that exact source line was visible.

```sh
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node check.mjs
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node analyze.mjs --replay
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node census.mjs
```
