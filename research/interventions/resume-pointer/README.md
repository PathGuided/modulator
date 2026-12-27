# Can a resumed builder still follow a stored read?

## Evidence

The [storage transform](../../../src/transforms/store-and-reference.mjs) advertises a file and indexed pages. The [adapter](../../../src/adapters/pi/adapter.mjs) deliberately grants native reads only for the current session's own captures. The [saved session parser](../../../src/harness/saved-session.mjs) retains the old display. A continuation builds a new adapter. This can strand a valid page reference even when the original source is unchanged. The [read coverage study](../resume-coverage) addressed stale file labels. Here the question is whether one native read can reach a historical page.

## Transfer

Borrow the distinction between a logical page and its physical backing from virtual memory. The advertised line range belongs to the capture. The source file may start much earlier. A useful historical location needs a valid source mapping, independent of the old scratch filename.

## Trigger and controls

On [harness continuation](../../../src/harness/session.mjs) with active native tools, consider saved native reads whose results still show both a pointer and page index. Test the existing instruction against pointing to the original file with unchanged coordinates, adjusting by the source offset and guarding the mapping against changes in the captured slice. Use the saved command, result header and ordinary bounded checkout data only. Never restore old storage permissions, retrieve the prior capture through another channel or execute commands from a saved transcript.

Start with a same-session and a continuation attempt to read the indexed page using actual stock native tools. Keep the artifact, source data and selected landmark fixed. Test changed source and off-by-one harm. If the resumed attempt already works, stop. If a gap exists, use two disjoint calibration projects and a clean reference plus at least three faulty maps before freezing a schedule.

## Prediction and harm

Locating a current equivalent page could save a failed request and a second oversized read. A moved line, stale checkpoint or a generated paging suffix could instead point to unrelated data. A mapping is advice only. Measure the actual result and separate abstention from successful recovery. A scripted page request tests the mechanism. A gain would support a later behavioral test.

## Discovery and proposed metadata

A disposable project confirmed the boundary. An original read beginning at line 160 returned a 482-line stored result for 480 requested lines, including a pagination notice. Native read of the stored result succeeded in the same session. A fresh active session with the same retained pointer denied the same operation. The page beginning at capture line 160 actually started at source line 319. This exploratory history is excluded from scoring.

A separate candidate would store bounded per-page fingerprints alongside the saved record at the original native result. It could revalidate the indexed lines independently when other rows changed. Compare with the existing short capture fingerprint, page heading agreement and bare offset correction. On a match, annotate the old index with the original relative source path and adjusted coordinates. Otherwise warn that the earlier copy is unavailable to native read. No old file permissions or saved tool events change.
