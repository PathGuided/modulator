# Can a fuzzy edit preserve every byte outside the requested replacements?

A two-hunk Pi 1.10.0 edit changed a delivery label from “2–5 days” to
“2-5 days” while updating a numeric field beside it. The other hunk used
a plain hyphen in place of a dash elsewhere. [Reproduce it](check.mjs).
Pi normalizes the base for **all** hunks when one needs a fuzzy match,
then rewrites the affected lines. A punctuation change in a regular
expression can change which inputs match.

## Transfer gate

- Borrow the idea of tracking [database write ranges](https://apple.github.io/foundationdb/developer-guide.html#conflict-ranges). Compute the intervals that
  an operation may replace and compare its proposed output with a splice
  of the original bytes. Modulator's [previousText](../../../src/adapters/edit-evidence.mjs)
  already checks whether a native edit can be reconstructed after a write.
  The experiment checks before writing. The analogy gives no evidence of
  frequency or benefit on autonomous builds.
- In the headless build with Pi file tools, [openPiFileTools](../../../src/harness/pi-model.mjs)
  creates the editor. Its operations can observe the read buffer and
  proposed write inside Pi's file mutation queue. A veto can stop a bad
  proposal. An alternative is to stage it and retry once with exact source
  spans, rechecking bytes before commit. Keep the actual native diff and
  success status of the accepted call. Preserve the normal path checks,
  tool validation, errors and edit hooks in [runFileCall](../../../src/harness/session.mjs).
  This would require runtime integration. The experiment works in memory.
- Compare stock Pi, refusing all fuzzy matches, vetoing any unverified
  output and retrying with exact original text. Keep file contents, script,
  editor and intended replacements fixed. The guard sees just the file
  and parsed request. The oracle knows the original target strings.
- Expect fewer changes outside the requested spans and fewer refusals
  than a blanket ban. Non-unique matches, uncertain Unicode boundaries
  and changes between reads should stop a retry. Conservative refusals
  can lose correct stock edits. Measure losses alongside collateral edits.

## What changed in the parser

In [the parser](../../../src/spec-parser.mjs), a comment hunk used a hyphen
where the file contained an em dash. A second, exact hunk added a call to
`trimEnd()` before matching a path. Pi changed the delimiter class on that
line from `[—–:(,-]` to `[--:(,-]`. The second class accepts the digit
`4` and rejects the em dash. The original does the reverse. Pi's success
message reported two replacements. Its `details.diff` showed the extra
change. A separate heading edit also lost dash alternatives 77 lines
from the comment.

## Paired results

[Plan](trials/native/plan.json) · [Marks and affected histories](trials/native/result.json)

Each of 18 histories uses a related file edit followed by a target edit.
The [fixtures](cases.mjs) pin the original source to `d6cbb86d`. Two
histories add a byte order mark and CRLF. The same 18 histories supply
all four arms. They reuse sources and deliberately concentrate on
typographic differences. These are scripted Pi calls with in-memory file
operations. No provider requests or paid tokens were used.

| Policy | Pass | Wrong writes | Valid edits refused | Correct refusals |
| --- | ---: | ---: | ---: | ---: |
| Stock Pi 1.10.0 | 8 | 10 | 0 | 3 |
| Require literal targets | 6 | 0 | 12 | 4 |
| Veto unverified bytes | 9 | 0 | 9 | 4 |
| Veto plus one exact retry | 18 | 0 | 0 | 4 |

**Advance to a broader offline replay.** The retry gained nine against
veto alone, ten against stock and twelve against strict matching with no
paired loss. Nine native proposals changed bytes outside the intended
spans. One more matched only two dots inside the expansion of a single
ellipsis. Both guards refused that edit. Every arm preserved native
refusals for duplicate, overlapping and missing targets. The case named
`clean-pair` also contained an unrelated em dash and stock changed it.

The [guard](guard.mjs) checks unique, disjoint source substrings and
maps a small set of punctuation and spacing variants back to original
positions. An ellipsis can expand to three dots only as a whole. It
computes a byte reference from the original text and all requested
replacements. If the [native proposal](native.mjs) differs, the retry
changes only the old text to its original spelling. A second proposal
must match the reference exactly. Nothing is committed between proposals.
The [grader](grade.mjs) instead uses independently declared literal
targets and expected status, checking both files after each call.

## Limits and falsification

In an additional challenge outside the registered histories, a file
contained the fullwidth letter `Ａ`. Pi correctly replaced `Ａ1` when
asked for `A1`. The guard refused this useful edit because its mapping
does not cover that spelling. It also excludes multiline replacements,
files above 1 MiB and more than 16 hunks. It cannot protect text inside
a replacement from the author's own transcription error.

The experiment verifies bytes in memory. Live use would need a fresh
read inside Pi's file mutation queue, preservation of the accepted diff
and hook accounting, and protection against intervening changes. An
in-memory equality check cannot guarantee atomicity against external
writers. One additional native invocation was needed on nine histories.
Measure this cost along with false refusals on ordinary edits.

The [public PG17 release](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1)
establishes that grouped edits occur. Counting native edit starts with
more than one replacement in `profiled-1/events.jsonl` gives 50 of 95,
including repair. Four of the 50 errored. Do not add the duplicate repair
stream. Inspection of the 90 successful edit diffs found no candidate
Unicode folding in this sample. This study gives no natural incidence
rate, autonomous patch success or evidence for a model-specific policy.

## Reproduce

With Node 24, host Pi 1.10.0 and the pinned Git object available, run
these from the repository root. The first check includes two disjoint
calibration histories, five grader mutants, a changed-snapshot challenge,
the original diff and the fullwidth-letter challenge. The second reruns
all four policies and compares the complete scorecard to the saved result.

```sh
node research/interventions/edit-integrity/check.mjs
node research/interventions/edit-integrity/analyze.mjs
```
