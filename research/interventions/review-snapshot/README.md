# Can one Git command keep every review page on the intended revision?

[Earlier scripted reviews](https://github.com/PathGuided/modulator/pull/661) recovered 18 long patches with the Pi page helper at the cost of 110 Git commands. After two same-size edits between pages it silently returned a mixture of revisions. The alternative of enlarging Bash capture keeps a single response, but still sends a pointer and requires additional reads.

## Transfer gate

- **Integration.** [prepareReview](../../../src/cli/harness.mjs) already resolves the requested head and merge base. Pass those host-owned IDs and the private workspace to [runSession](../../../src/harness/session.mjs) for CLI reviews. Admit a read-only review tool alongside Pi read. Use a session-local materialized result, borrowing the database cursor principle of binding every page to the same result.
- **Trigger.** Only an explicit patch request for that prepared review may start the fixed diff. No path or shell command is accepted. Reject unknown input, absent revision IDs, mismatched continuations and captures beyond 512 KiB. No interception of Bash. Mutable build reviews lack the required commit pair and stay outside scope.
- **Realism.** Prepare disposable CLI reviews of distinct multi-file histories. Use the active harness, installed Pi, actual Git and scripted requests. After the first response, change, rename or remove files. Score text delivered across turns against the original patch. Distinguish the original review target from the current workspace. Neither untracked changes nor ordinary file reads are covered by the snapshot.
- **Falsification.** The strong control is a comparably sized Bash capture plus native reads. Compare stock and the unmodified Pi helper too. Require no loss of exact patches and count requests, Git commands and delivered bytes. Check independent clean and corrupted reconstructions on disjoint calibration ranges before registering the score. Probe oversize, invalid and stale requests separately.

## Before scoring

In two disjoint ranges, stock and Pi each recovered the stationary 37,520-byte patch and failed the 79,090-byte patch after two same-size edits. An eightfold Bash buffer and the bound capture recovered both. An independent long Unicode line survived exact reconstruction after the branch moved. The grader rejected a missing page, repeated page, reversed order and changed ending. The same check refused an oversized diff, missing object, extra parameters including path and command, stale and wrong-session cursors, wrong offsets and absent IDs.

The runner reuses the [previous comparison's harness approach](https://github.com/PathGuided/modulator/pull/661). Here each pair of projected revisions becomes a local repository. The real CLI helper prepares the detached review, and the script retains its two commit IDs from fixture setup. Linear history makes the first revision the merge base. The runner admits the named page tool through an in-memory module hook for two arms and widens the collector in another. Only git diff HEAD runs through Bash. A scripted reviewer follows continuation notices or native Pi read offsets through the live harness. Its terminal verdict solely stops collection.

Approximate sizes from broader src and test diffs informed sampling. Twelve separate fifteen-commit ranges include shorter and longer patches. Adjacent ranges can share a boundary revision, and all come from the same project. The previous study and these calibration cases contributed no scored changes to the panel. Six stationary cases include four larger patches. Six nonstationary cases exercise same-size edits, staged renames and staged deletions between requests. The target always remains the original review. This tests a mechanism under deliberate stress and cannot estimate the rate of concurrent edits.

## Results

**Advance only to a behavioral pilot on prepared reviews.** The bound cursor matched all 12 exact returns from the large buffer. It saved 17 tool calls (32%) and 41,935 bytes of delivered text (2.35%) relative to that control. Against the Pi helper it used the same number of tool calls and one sixth as many retrieval Git commands.

| Method | Stationary exact | After edits exact | Tool calls | Retrieval Git commands | Visible UTF-8 bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock Bash and Pi read | 2/6 | 1/6 | 35 | 12 | 792,792 |
| Eightfold Bash and Pi read | 6/6 | 6/6 | 53 | 12 | 1,784,116 |
| Pi reviewDiff | 6/6 | 0/6 | 36 | 72 | 1,775,342 |
| Bound cursor | 6/6 | 6/6 | 36 | 12 | 1,742,181 |

The 12 patches contained 1,736,861 bytes in total. Stock sent less text because Bash omitted content. All six altered cases retained their original bytes under the large buffer and the bound cursor. Pi returned the later patch twice. Four more reconstructions matched neither version. A renamed path can correctly appear under its old name when reviewing the original commit. A subsequent ordinary read of that path could still fail or display a different version.

These are 48 scripted active reviews with no provider calls. Each tool result counts once, including continuation markers, status and previews. Artifact paths are normalized to `<artifact>` for reproducibility. The bound cursor sends the requested tracked diff only. The Pi control also sends status, a useful extra on mutable workspaces. Git counts cover the fixed retrieval commands, one per Bash request, two per Pi page and the actual capture count for the bound arm. CLI setup, fixture mutations, host observations and grading are outside these counts. Delivered bytes and tool calls do not measure billed tokens, latency, retained context, tool selection or verdict quality.

## Limits and reversal

The cursor stores the decoded output of one command for one review and releases it after the last page. The 512 KiB limit applies to captured stdout. Total memory also includes decoding, child process buffers and delivered messages. A failed or oversized capture yields no page. The scored panel ranges from 41,535 to 361,148 bytes. For larger reviews a caller still needs another strategy, such as explicitly scoped reads. Single-use cursors can also strand a caller if a response is lost.

An **exploratory test after scoring** changed an untracked `.gitattributes` before a fresh capture. With the same commit IDs, Git 2.49.0 returned a binary marker for a previously visible text change. Passing `--attr-source=<head>` restored the patch in that fixture. This option was absent from the registered arm. Commit pinning fixes the requested objects, while local attributes can still affect rendering at capture time. Check attribute sources and Git compatibility before a pilot. A follow-up should also measure actual demand for long patches and compare against per-file queries. In the earlier size census, none of the 49 multi-file diffs remaining after excluding research exceeded stock capture.

## Reproduce

Use a full project clone with the historical objects, default Git settings, Node 24.9, installed Pi dependencies and a writable temporary directory. The runner pads the fixture path to match the recorded artifact preview budget. If the resolved temporary directory exceeds 59 UTF-8 bytes, set `TMPDIR` to a shorter writable path. The optional attribute probe requires Git with `--attr-source` support. Run from the repository root.

```sh
d=research/interventions/review-snapshot
node "$d/check.mjs"
node "$d/analyze.mjs"
node "$d/attributes.mjs"
```

The [plan](trials/commits/plan.json) fixes the task order. The [scorecard](trials/commits/result.json) includes paired marks, tool calls, command counts and normalized bytes. No runtime changes.
