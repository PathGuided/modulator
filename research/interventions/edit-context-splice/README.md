# Can a multiline edit keep the original spelling of its unchanged context?

## Evidence and transfer gate

The [native write-set experiment](https://github.com/PathGuided/modulator/pull/571) caught changed punctuation outside a replacement. Its guard accepts single-line replacements only. In the [public PG17 archive](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1), 85 of 90 successful edit calls contained a newline in old or new text. The archive shows demand for multiline support. It does not establish punctuation harm. We found no non-ASCII old text in those successes.

There is a separate risk **inside** an old-text span. A builder can type a plain dash instead of a typographic one in both halves of a multiline edit. An exact retry that corrects only the search string still writes the plain dash in the unchanged context.

- Borrow three-way merging. Treat matching leading and trailing lines in the submitted old and new text as context. Reconcile those lines with the file. Keep the submitted change verbatim. Refuse ambiguous matches and differences in the changed region. Require the native editor to accept the original request first. Compare stock, exact-only, correcting only the search text, and restoring source context.
- In `src/harness/pi-model.mjs` the Pi editor can use in-memory operations to stage a proposed write. A real implementation would have to keep `src/harness/session.mjs` path checks and tool hooks, revalidate bytes before commit and report the actual diff. Use only current file bytes and parsed arguments. No guessing file names, changing paths, or retrying a rejected native call.
- Use actual before and after files from public multi-file commits. Create the same source edit with original punctuation and with controlled transcription drift in otherwise unchanged lines. Preserve every other byte. The historical patch is independent of the staged output. A deliberately requested punctuation change must still happen. Reject changes to the wrong occurrence and test disjoint edits.
- Expect fewer accepts with unintended changes. The guard may wrongly decline a valid edit or preserve text a builder intended to replace. Check an exact reference, a missed change, an unrelated modification and a changed context line before registration. Score refusal separately from writing the wrong file contents. This measures conditional correctness, not natural incidence.

## [Historical replay](trials/history/result.json)

**Advance to independent validation only.** Use the same 16 changes for the two request types. The literal control passed all 16 under every policy. For the other request copy, we replaced typographic dashes and quotes with their ASCII counterparts in the unchanged surrounding lines on both sides of the edit. The actual requested changes stayed identical. An accepted pair is correct only when both files equal their historical successors in full.

| Policy | Literal passes | Copied passes | Copied wrong writes | Copied refusals |
| --- | ---: | ---: | ---: | ---: |
| Native Pi | 16 | 0 | 16 | 0 |
| Require literal match | 16 | 0 | 0 | 16 |
| Correct the search string | 16 | 0 | 16 | 0 |
| Veto changed context | 16 | 0 | 0 | 16 |
| Restore context and retry | 16 | 16 | 0 | 0 |

The 16 target files include 14 Markdown documents, one test and one source module. Selection deliberately requires punctuation at risk. The scan takes the first 240 relevant first-parent changes from `68ef288f`, filters for two modified files that permit a unique multiline replacement, and picks at most one new target path per revision. The partner edit uses the original spelling. Changed files outside the pair are excluded. No provider made these transcription mistakes in this replay. No claim about the prevalence of those mistakes follows.

## Two checks after scoring

- Removing every unchanged line at the two ends and applying just the remaining literal replacement passed eight pairs. The other eight had no nonempty two-sided replacement left. This simple comparison cannot locate an insertion without context.
- An ambiguous example starts with `X–Y` and inserts the plain line `X-Y` next to it. If both lines are submitted with hyphens, the prefix-first approach assumes the original comes first. It can place the dash on the wrong line. Requiring prefix-first and suffix-first reconstruction to agree rejects this example and keeps all 16 copied historical targets. This additional check was exploratory. Agreement cannot resolve an unstated desire to change the typography itself.

This is one replacement per file on LF input. The replay stages writes in memory and never evaluates file contents. A production path would need to handle multiple hunks, cancellation, competing writers and differing line endings. No production code changed.

## Reproduce

From the repository root with the referenced Git history, Node 24 and Pi 1.10.0, run these commands offline.

```sh
study=research/interventions/edit-context-splice
node "$study/check.mjs"
node "$study/analyze.mjs" --verify
node "$study/challenge.mjs"
node "$study/data.mjs" | diff "$study/pairs.json" -
```

The last command repeats the historical selection. For the separate frequency check, use `node "$study/incidence.mjs" "$archive"` with the public release asset `pg17-sysver-profiled-transcript.zip` and `unzip` on PATH. This checks only the shape of successful calls in the combined log. A plain ASCII request can still match Unicode in the source.
