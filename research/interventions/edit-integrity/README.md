# Can a fuzzy edit preserve every byte outside the requested replacements?

A two-hunk Pi 1.10.0 edit changed a delivery label from “2–5 days” to
“2-5 days” while updating a numeric field beside it. The other hunk used
a plain hyphen in place of a dash elsewhere. [Reproduce it](check.mjs).
Pi normalizes the base for **all** hunks when one needs a fuzzy match,
then rewrites the affected lines. A punctuation change in a regular
expression can change which inputs match.

## Transfer gate

- Borrow the database idea of a write set. Compute the intervals that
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
