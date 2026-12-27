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

## [Native page results](trials/pages/result.json) · advance to behavioral measurement

Both original-session reads succeeded. **All 15 fresh continuations denied the old native path.** The correct source rows still existed at the adjusted offset in nine of those continuations. The page check recovered all nine and withheld advice for six changed or displaced ranges.

| Suggested operation | Correct / 17 | Recovered after resume / 9 | Attempts on changed ranges / 6 |
| --- | ---: | ---: | ---: |
| Follow existing stored path | 2 | 0 | 6 |
| Warn only | 8 | 0 | 0 |
| Substitute source path | 4 | 2 | 6 |
| Also adjust offsets | 11 | 9 | 6 |
| Also require matching heading | 13 | 9 | 4 |
| Require whole-result match instead | 13 | 5 | 0 |
| Require matching page instead | 17 | 9 | 0 |

A correct decision either returns the complete original group or abstains if it moved or changed. Stock attempted the old path on all six changed cases and was denied every time. The last column measures requests, not disclosure of old data.

The simple heading test missed same-length edits, a deletion and a shorter file. The whole-result check lost usable pages after edits to adjacent records and an append that changed the pagination suffix. The page approach gained four decisions against each and lost none. Results share 17 distinct histories. Each retained native read came from an inventory project with a separate contract file. Equal proposed calls in one build ran once. These are fixed choices guided by a contract, so they cannot show how often a builder would follow an old link.

### What the host would need

The [experiment](replay.mjs) uses an unmodified saved session and a separate, private JSON record of fingerprints. The [mapping](page.mjs) binds the displayed pointer and original input to bounded page ranges. It adds 697–1,004 serialized bytes per capture in this panel. The existing short digest is an advisory content check only. No digest grants access to a file.

All three validation policies share one extra host read of the known project source at continuation. It took 1.1–52 ms per resumed project in the initial run, excluding fingerprinting. A live feature would need to establish permission to do this work before any builder request. Here the runner knows the path in advance, uses a private fixture and admits only small regular files. It never opens the old capture directly. It asks the active adapter for it only to measure the original behavior. Do not replay saved arguments as authority to read files.

This is a one-step retrieval test. It does not locate moved sections, protect against concurrent edits after validation, establish whether the builder still needs the page, or measure token savings. Compare with warning alone and whole-result matching before considering persistent metadata or a runtime change.

## Reproduce

From the checkout root with project dependencies, Git, Node 24.9, native Pi tools and a disposable `TMPDIR`, run these offline checks.

```sh
node research/interventions/resume-pointer/check.mjs
node research/interventions/resume-pointer/analyze.mjs
```

The two disjoint calibration projects gave stock 1/2 and each validation policy 2/2. The grader accepted a clean response and rejected five faulty decisions. Scripted sessions stop after delivery. The runner removes each project, saved session, side record and scratch output. No invalid runs, cutoffs, model calls or inference latency measurements. Spend and cost per correct decision were $0.
