# Which lines should a reviewer see when the caller preview fills up?

## Transfer gate

The [locality trial](https://github.com/PathGuided/modulator/pull/589) addressed cases where a file scan never reaches a changed producer. In a separate look at 40 recent Modulator changes through 75f4e699 touching `src`, 27 named multiple eligible sources. In 22 of these the second-look preview filled all 55 lines. For example, replaying 8f2a8de5 filled the preview without showing any of the five direct function calls from untouched modules under `src` that a compiler associated with changed files. This observation does not establish that those calls needed repair.

- **Mechanism.** Borrow priority scheduling. Inside `extractInterfaceCone` in `src/harness/second-look.mjs`, favor examples of actual calls over the first textual occurrences of an exported name. Compare prioritizing all candidate invocations with prioritizing only calls linked by a relative named import. Test whether giving different changed modules turns prevents one popular library consuming the whole budget.
- **Trigger.** The existing 400-file pool, the same changed paths from the diff and a full 55-line preview with at least two source paths. No additional source reads, tools, diff changes or language model calls. No path received from an import is opened. Other contexts keep the stock preview.
- **Transfer.** Reconstruct real multi-file historical changes from earlier commits. Use a separate TypeScript compiler oracle to check the path, line and text of directly bound calls from unchanged production modules. Cross-file behavior matters because the reviewer has no workspace tools. This is a visibility test. It cannot tell whether the reviewer will reopen or fix a defect.
- **Harms and checks.** Reordering can evict useful dependencies, aliases, dynamic uses or a distant caller. Check the loss of previously visible exact call sites and dependency lines alongside coverage. Calibrate on two disjoint examples, verify correct calls and reject wrong files, line numbers, shadowing and strings before scoring.

## [Earlier multi-source changes](trials/history/result.json)

**Advance rotation to behavioral calibration.** At least one direct call per labelled producer appeared on 31 of 38 changes, up from seven with stock. No previously passing change failed. Rotation added only two visible sites over ungrouped import priority in aggregate. The difference was which producers received them.

| Selection | Complete changes / 38 | Producers represented / 83 | Call sites / 1,163 | Lost stock sites | Displaced rows | Bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Shipped | 7 | 21 | 32 | 0 | 0 | 116,591 |
| Invocation first | 16 | 38 | 113 | 0 | 594 | 128,129 |
| Relative import first | 25 | 62 | 225 | 0 | 553 | 131,148 |
| Rotate by producer | 31 | 72 | 227 | 0 | 564 | 131,029 |

Starting before the scouting window, we took 80 first-parent revisions touching `src`. Sixty had multiple source paths under the size limit, 55 filled the preview and 38 had at least one labelled call. We used tracked eligible blobs at each revision, the actual first-parent diff and the current harness. We verified the instrumented stock view against production. Nothing from a sampled revision executed. Results are dependent across revisions, including repeat callers. There were no invalid outcomes or cutoffs, and no provider calls.

The compiler independently matched direct named function imports and exact invocation lines within `src`. Its labels cover export consumers whether or not the specific change affects them. The selector uses regular expressions, including for aliases, and never sees compiler output. It can still mistake comments and locally shadowed names for calls. It retains stock lines resembling invocations and imported dependency sections. At most 18 additional lines go to call excerpts, with the remainder filled from stock. None of the three approaches lost a dependency line. The [plan](trials/history/plan.json) allowed 15% more bytes. Rotation used 12.4% more and displaced up to 18 original rows per change. Lost prose, import declarations or other context can matter, even with zero measured site losses.

In the scorecard each denominator records sites then producers. The stats arrays use the listed columns in plan order. A site is one compiler-labelled invocation, so two calls on a single line may share the same visible evidence.

## Behavioral transfer gate

In the historical screen, rotation made call sites visible for more producers even when the ungrouped import selector found almost as many calls. Test this separately at the actual pre-review boundary. Use two changed modules and several untouched consumers of a shared configuration default. The reviewer's stock context already fills 55 lines. All comparison arms get a nonempty preview and the same stock second-look instructions. Preserve the repository, Git diff, tools and initial changes. Compare breadth-first stock, relative import priority and rotation. Drop the unfiltered invocation selector after its weaker historical coverage.

Evaluate the pair of a reviewer and a separate builder on the finished files. The reviewer can abstain. On delivery the builder can inspect every project module and make native Pi edits. Require exact public behavior from the settings and preserve all bytes beyond the explicitly requested string substitutions. Validate trusted reference clients separately, reject four or more independent mutant edits per task and never run generated code. Overlooking an interaction can leave a bad setting, and unnecessary review can spoil a correct one. Track reopenings separately from final correctness and bill both roles.

### [Calibration](trials/pilot/result.json)

Both pairings qualified under the [pilot rule](trials/pilot/plan.json). The webhook consumer prepended `x-` to a value already containing the prefix. Only rotation exposed this line, prompted a review and ultimately yielded the correct name. All arms preserved the correct report download. Both pairings took two turns in stock and linked and five with rotation. No tool rejections, invalid outcomes or cutoffs occurred. The two shared tasks cost $0.001308401232 across 18 responses.

| Reviewer → builder | Stock / linked / rotate passes | USD | USD/pass | ms |
| --- | --- | --- | --- | --- |
| DeepSeek → Mistral | 1 / 1 / 2 | .000123 / .000182 / .000431 | .000123 / .000182 / .000215 | 2258 / 2253 / 6315 |
| Mistral → DeepSeek | 1 / 1 / 2 | .000118 / .000127 / .000327 | .000118 / .000127 / .000164 | 1604 / 1551 / 6292 |

The next comparison holds each proposed patch fixed and varies the untouched caller. Compare whether a reviewer reopens the right variant and whether the builder preserves conforming work. A new delivered review adds paid turns, so record the incremental dollars and seconds per additional accepted change.

### [Matched worker panel](trials/panel/result.json)

**Advance both reviewer pairings to independent replication.** Both met the [registered rule](trials/panel/plan.json). Each reviewer reopened only the four incompatible variants with rotation. Both other selectors prompted no reopenings. Both builders restored the correct behavior in all four and made no edit to any compatible variant. A nonempty review alone does not establish that its reasoning was correct.

| Reviewer → builder | Selection | P/F/I/C | Turns | USD | USD/pass | Experiment ms |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| DeepSeek → Mistral | Stock | 4/4/0/0 | 8 | .000357 | .000089 | 16,821 |
| DeepSeek → Mistral | Linked | 4/4/0/0 | 8 | .000456 | .000114 | 13,585 |
| DeepSeek → Mistral | Rotate | 8/0/0/0 | 21 | .001725 | .000216 | 30,326 |
| Mistral → DeepSeek | Stock | 4/4/0/0 | 8 | .000467 | .000117 | 10,145 |
| Mistral → DeepSeek | Linked | 4/4/0/0 | 8 | .000499 | .000125 | 7,741 |
| Mistral → DeepSeek | Rotate | 8/0/0/0 | 20 | .001317 | .000165 | 24,404 |

The eight shared workspaces are four paired changes involving URL encoding, a template filename, a region lookup and a topic name. In each pair, stock and linked produced identical review prompts between variants. Only the rotating arm showed the worker's application of the setting. Each changed two production modules in a 25-file Git tree. The 73 paid replies cost $0.004821536868 across all arms. All pins matched. The two pairings added $0.000342 and 3.38 seconds or $0.000213 and 3.56 seconds respectively per extra accepted patch over stock. Timings include workspace creation and instrumenting all selectors. This is a quality gain at increased cost.

**Limitations.** The grader measures exact patch preservation. All four compatible callers also accept the alternative setting needed by the incompatible caller. The offline checks verify this. No compatible patch was edited in any condition, so those alternatives did not change grading. Every relevant worker sorted last after 22 consumers of the common setting. Reversing the linked queue would have exposed the same line on every project. The paid study demonstrates the effect of making this line visible under that ordering. It cannot establish a unique advantage over reverse order. There was one attempt per condition with a common scaffold. A new study should vary file order and include multi-line argument lists.

## Exploratory check of complete arguments

The registered measure gives credit for showing the first line. We also required visibility through the last argument and closing parenthesis, rejecting clipped intermediate lines. For the 188 labels sharing a start line with another identifier invocation, we required the farthest end on that line. We reversed the first 128 linked candidates as an extra control on the same 38 changes.

| Selection | First lines | Full invocations | Producers with a full call | Changes with all labelled producers represented by a full call |
| --- | ---: | ---: | ---: | ---: |
| Stock | 32 | 29 | 18 | 6 |
| Invocation first | 113 | 104 | 34 | 13 |
| Linked | 225 | 210 | 57 | 20 |
| Rotate | 227 | 212 | 66 | 25 |
| Reverse linked | 272 | 255 | 62 | 20 |

No selector lost a complete stock call. Reverse order showed the most complete calls in aggregate. Rotation covered the most producers. These measures target different review needs. The 15 partial calls under rotation remain a reason for caution.

## Reproduction

Use Node 24, Git, TypeScript 5.9.2 and Pi 1.10.0. Set `TSC_JS` to the compiler module if installed outside normal resolution. The history replay uses the [locality study](https://github.com/PathGuided/modulator/pull/589) helpers in the sibling `cone-locality` directory. If it is in a separate checkout, set `CONE_STUDY_DIR` to that study directory. The renderer comes from the Git blob at `a86d10b1`, which includes locality recovery for single-source changes. The earlier multi-source replay predates that change. We checked the same scores on the pinned renderer. The history commands require local access to the sampled revisions.

```sh
study=research/interventions/call-first
node "$study/check.mjs"
node "$study/analyze.mjs"
node "$study/analyze.mjs" --replay
node "$study/context.mjs"
node "$study/check-live.mjs"
node "$study/score-live.mjs" pilot
node "$study/score-live.mjs" panel
```

The saved-score commands run without Git history or provider credentials. For a new billed run, set `OPENROUTER_API_KEY` and pass `pilot` or `panel` and an unused private path outside the checkout to `node "$study/run.mjs"`. The same arguments to `score-live.mjs` reconstruct charges and paired outcomes from that checkpoint.
