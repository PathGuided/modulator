# Which saved Pi reads can a resumed builder trust?

1. **Observed problem.** [Labeling obsolete reads](https://github.com/PathGuided/modulator/pull/641) improved two model families on a small root configuration read. Its detector requires the exact bytes of a HEAD blob and a single path component. Can it see a change to an actual nested source, a dirty file or a path read as `./name`? A much earlier read may already have a fresh replacement in the retained conversation.
2. **Mechanism.** Transfer [representation validators](https://www.rfc-editor.org/rfc/rfc9110.html#section-8.8) to the content actually returned by Pi. Capture a short-lived fingerprint only after confirming the native read equals a full observed file. On resume compare that evidence with the retained message and current bytes. The Git commit need not be the version the builder saw.
3. **Where and controls.** At [runFileCall](../../../src/harness/session.mjs) after the path check, observe small native reads. Apply the original label to the first resumed request, preserving the saved transcript and all later status blocks. Compare the unchanged published detector, an extension to simple nested and dot-relative paths, direct text comparison, the retained successful event and a fingerprint. Hold real Pi calls, order, disk and resumed requests fixed. [Shell rewrites](https://github.com/PathGuided/modulator/pull/653) use before-command observations and a same-batch refresh. Here no shell call, edit log or evidence of the change is available at resume.
4. **Risk and decision.** Measure exact read IDs that still need a warning. Count superseded historical observations separately from genuinely incorrect labels. The newest full view may supersede older ones while a partial view cannot certify a whole file. Edited transcripts, stale path spellings, line endings, transformations and repeated reads can make simple mismatch misleading. Keep the cap and omit unsupported paths. No conclusion about a model's use of the tag.

Use only disposable worktrees with source blobs from the public development checkout of Cobra. Do not execute those sources. Test two disjoint calibration cases and check the grader before registration. Calibration revealed the saved tool-result event already carries the exact native output on these small files. Test whether this cheaper way to validate the retained payload avoids new metadata. Keep labels and file access within the experimental harness. No runtime changes or provider calls.

## Advance existing event validation to broader checks

In the [registered comparison](trials/views/plan.json) the original detector recognized changed root reads with and without the separate harness status. It missed nested paths, `./` spellings, dirty files, untracked files and ordinary CRLF working copies of LF blobs. On three histories it tagged a genuinely obsolete earlier result after another full read. Those labels are historically accurate. They count against the **latest-view** objective because a newer view was already available.

| Trigger | Exact decisions / 20 | Latest changed IDs tagged / 13 | Older stale IDs tagged / 3 | Other labels |
| --- | ---: | ---: | ---: | ---: |
| Original HEAD check | 7 | 2 | 3 | 0 |
| Nested and dot-relative HEAD check | 12 | 7 | 3 | 0 |
| Latest eligible read per path with HEAD | 14 | 7 | 0 | 0 |
| Plain mismatch on latest view | 19 | 13 | 0 | 1 |
| Existing tool-result evidence | 18 | 11 | 0 | 0 |
| New fingerprint at read time | 18 | 11 | 0 | 0 |

The original trigger labeled five of 16 changed IDs if historical copies also count. Both versions of the broader HEAD comparison found seven latest IDs. Requiring the latest eligible view eliminated three historical labels, improving two exact decisions. In the third case a second read was also obsolete by resume and needed a label itself.

[The event check](identify.mjs) requires a successful native read of the same path and call ID, a complete saved event with the same first text block and byte count, and a different file on disk. The full saved event matters. When `events` is missing, the reader can reconstruct events from messages and those provide no independent confirmation. Use the existing status-preserving tag in the first continued request. Ignore the other blocks for file equality only when they are the known status suffix. The fingerprint arm independently checks actual bytes at native read time, then round-trips IDs, normalized paths and hashes in memory. The two rules agreed throughout. Existing evidence avoids an extra read and additional persistence at tool time in this sample.

### What the two misses mean

- **Message-only session.** The nested HEAD rule found the changed file. Neither event nor fingerprint evidence was available. The comparison deliberately charges both for abstaining. Combining the checks could be a useful follow-up.
- **Stored preview.** Pi returned all 7,056 bytes of `cobra_test.go` at the native boundary. The active harness replaced the visible full text with a pointer and selected lines. The registered script marked this changed target as needing a label, so both evidence checks incur a miss. There was no complete payload left to validate. In an [unscored paired probe](preview.mjs), plain mismatch labeled the preview even with an unchanged file. It cannot distinguish storage from obsolescence. In the scored histories plain mismatch also labeled the manually redacted, unchanged source.

The active first block equaled the original bytes in 17 of 20 cases. The exceptions were the redaction, a bounded read and the stored preview. CRLF bytes survived intact and the status stayed separate. One changed target differed only in line endings. A technically accurate label there could still be inconvenient.

## Scope and reproduction

These are controlled changes to 20 distinct [Cobra source files](https://github.com/spf13/cobra/tree/7e347144575b042e329f09a3d14110197f6d293a). [The host](project.mjs) takes only those blobs and the two calibration blobs from a local public development checkout. It stages disposable Git projects, applies comment or line-ending changes, runs the actual save and resume flows and verifies annotations on copies of the same first request. It makes no Go builds, provider calls or changes to the source checkout. The distribution deliberately stresses path and history boundaries. It cannot estimate hit rates in real projects, user preference for historical labels or model behavior.

Only simple relative paths with up to four components, no symlinks or hard links and files up to 8 KiB are supported by the experimental readers. A shared host would need to protect parent path traversal against concurrent replacement, respect the active file access policy and bind evidence to a trusted session and workspace. The current comparison assumes a private checkout. A validated event is neither authorization to open a path nor a guarantee that a user-edited log is authentic. A stored preview is a separate delivery problem. No production code changed.

[Results](trials/views/result.json) follow plan order. In each `ids` column, `a` indicates a label on the first read and `b` on the next read. Empty means no label. `raw` and `status` flag exact first payload and separate status on the first read. `size` is the original worktree byte count. The [grader](grade.mjs) assigns reference IDs from the controlled history. The two calibration cases were 1/2 for the original detector and 2/2 for both evidence policies. [Checks](check.mjs) also reject five incorrect label sets and test path exclusions.

From this directory use Node 24, Pi 1.10.0, Git and repository dependencies. `node analyze.mjs` verifies saved marks without additional files. For native replays, point `DEV_GO` at the local development checkout containing the pinned Cobra revision and `READ_LABEL` at [revalidate.mjs from the original label study](https://github.com/PathGuided/modulator/blob/6a90bff7bf6be174b18c414378e74e046beeeb01/research/interventions/read-revalidation/revalidate.mjs). The runner checks the detector digest. Set `TMPDIR` to a disposable location outside the checkout.

```sh
env -i PATH="$PATH" TMPDIR="$TMPDIR" DEV_GO="$DEV_GO" READ_LABEL="$READ_LABEL" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node check.mjs
env -i PATH="$PATH" TMPDIR="$TMPDIR" DEV_GO="$DEV_GO" READ_LABEL="$READ_LABEL" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node analyze.mjs --replay
env -i PATH="$PATH" TMPDIR="$TMPDIR" DEV_GO="$DEV_GO" READ_LABEL="$READ_LABEL" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node preview.mjs
```
