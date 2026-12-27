# Can a reviewer recover every file in a long patch?

**Failure.** In an isolated [CLI review](../../../src/cli/harness.mjs) of change `58b5b1e5`, Git printed 122,956 characters across seven files. The Bash collector dropped the middle before offload. Native Pi reads of the pointer succeeded and returned the entire 65,610-character saved text, including the omission marker, but only three file headers. The pointer preview lacked the marker. Discovery controls `60e9fc92` and `31ff738b` recovered complete patches in one and two native reads. None enters scoring.

**Transfer.** [Pi's review extension](../../../extensions/modulator.ts) already uses the [reviewDiff](../../../src/adapters/pi/spawn-review.mjs) helper to transmit a fixed Git query in parts. Transfer cursor pagination to the headless reviewer. The hypothesis is that retrieving consecutive pages can preserve an entire ordered change with bounded result size. A rerun against a changed checkout can mix revisions. A larger fixed capture can be preferable when the same file must remain available. Related studies [signal prior loss](../capture-status/README.md) and [retain addresses through compaction](../report-identity/README.md). The question here is whether a reviewer can retrieve every original byte before compaction.

**Integration and controls.** Expose the existing read-only tool in the review file-tool list at [runSession](../../../src/harness/session.mjs). Use the active harness, installed Pi read tool and real multi-file Git changes. A script requests the patch and follows the supplied continuation offsets. Compare stock Bash plus native pointer reads against larger shell captures and the dedicated page tool. Only the role and selected tool matter. No generated source runs. This tests retrieval after an agent selects a tool. It cannot establish selection, model gains or verdict accuracy.

**Falsification.** Compare the reassembled evidence against a separate full Git capture before any request. Reject dropped or duplicated text, changed bytes and out-of-order changes. Calibrate with two disjoint histories, require one stock pass and audit the grader before registration. Include a separate reversal with a changing checkout. A deployment would need to address extra Git work, stale pages, disclosure and token costs.

## Registration

The grader accepted the original text and rejected a dropped character, duplicate response, substituted addition and reversed lines. On separate calibration spans `44d4c2c0..d49e9ae9` (83,795 characters) and `73703ee4..44d4c2c0` (34,618), stock returned one exact patch and the page tool returned both. An additional calibration probe staged two same-size edits between requests, one near each end of the first patch. The double buffer returned the original. The page helper returned neither version. The status prefix, total length and all 21 file headers survived. This rules out using length and status alone to authorize continuation. Restrict the primary comparison to stationary checkouts.

Use eighteen consecutive six-commit first-parent ranges from the project history. Approximate raw sizes for src and test were inspected when selecting a large-patch region. Exact reconstruction in the narrower staged fixtures is prospective. No scored commit overlaps another or calibration. Adjacent ranges share boundary trees and the same project, so these are correlated stress cases. Expect the known capture thresholds to explain many outcomes. The additional questions are whether the tool survives the active harness and how many requests it uses.

## Results

**Advance to a revision-safe prototype only.** The registered comparison cleared its thresholds exactly on the primary recovery margin. The page tool recovered two more patches than the fourfold buffer, retained the one stock pass and used 24 fewer tool calls than the fourfold buffer.

| Retrieval method | Exact patches out of 18 | File headers out of 482 | Tool calls | Git commands for retrieval |
| --- | ---: | ---: | ---: | ---: |
| Stock Bash and native reads | 1 | 223 | 54 | 18 |
| Double buffer | 8 | 386 | 67 | 18 |
| Fourfold buffer | 16 | 472 | 79 | 18 |
| Pi review pages | 18 | 482 | 55 | 110 |

There were 72 active scripted reviews and no provider calls. All 54 Bash results produced pointers. None of the pointers showed the collector's omission marker. The saved text itself can reveal the omission. Read access worked throughout. The 18 staged patches spanned 14–40 files and 52,816–326,058 UTF-16 code units. The capture limits alone correctly predicted every Bash failure. Headers count occurrences across tasks and say nothing about hunk completeness.

A call is one reviewer request for a tool result. Each page uses two Git commands, status and a fresh diff, so the reduction against the fourfold control comes with **more** work by Git. The last column follows directly from the fixed queries and excludes staging, grading and harness observations. Exact recovery measures the ordered text delivered across turns. Older results can still leave the context. The scripted caller keeps requesting the full diff even if an earlier page would suffice.

## How often could this matter?

A separate size census after registration compared the last 200 first-parent changes ending at `504650f8` with their respective first parents. Of 199 multi-file diffs, 76 exceeded stock capture, 66 exceeded double and 60 exceeded fourfold. **Excluding research files, none of the remaining 49 multi-file diffs exceeded stock** (maximum 55,822 characters). This repository often lands large research artifacts. The scored six-commit ranges intentionally stress a different workload. Neither count estimates how often a reviewer asks for, or needs, a whole patch.

A follow-up should bind each continuation to one immutable snapshot or reject a changed revision before emitting more text. Compare that approach with scoped per-file Git requests, including the cost of extra Git work and model input. First verify that long reviews occur in the target repositories. Keep the current defaults until a separate study measures reviewer decisions.

## Reproduce

Use a full Git checkout with the historical objects, default Git diff settings, Node 24.9 and installed Pi dependencies. Run these from the repository root with a writable temporary directory for the disposable repositories.

```sh
d=research/interventions/review-patch
node "$d/check.mjs"
node "$d/analyze.mjs"
node "$d/incidence.mjs"
```

The [plan](trials/pages/plan.json) fixes the ranges and [scorecard](trials/pages/result.json) lists marks and counts in task order. The runner stages only changed text in a fresh repository, mirroring the base HEAD and uncommitted patch of CLI review. The exploratory discovery used the CLI preparation helper. The scored sessions start at the harness and use the opt-in Pi file tools. The default Bash-only CLI lacks native read. Module hooks in the research process substitute the two collector sizes or admit the page tool to the review tool list. The grade compares the delivered Git diff with an independent capture, excluding status and continuation wrappers. The final scripted verdict only stops the session. No runtime files change.
