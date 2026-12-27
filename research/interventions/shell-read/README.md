# Which reads become obsolete after a successful command?

**Observed failure.** In a disposable copy of a Go development module, upgrading the language version and then running `go mod tidy` silently added an indirect dependency. An active Pi builder still saw the earlier manifest. A scripted full replacement adding a comment lost the dependency and failed `go mod tidy -diff`. A fresh read preserved it. Two other discovery cases involved removing documentation support and formatting source. All three stay out of the panel.

**Transfer.** [Optimistic concurrency control](https://doi.org/10.1145/319566.319567) validates a read set before committing work. Here the host compares what was read against a change across a tool call. This is an analogy. A change need not mean the builder will overwrite it. The [failed-command study](../failed-shell-delta/README.md) needs literal paths and an error. [Resume labels](https://github.com/PathGuided/modulator/pull/641) compare historical reads to HEAD. This study addresses silent success during one uninterrupted build, including uncommitted text that was never in HEAD.

**Delivery.** In [runCalls](../../../src/harness/session.mjs), observe recent source reads immediately before Bash, compare with the checkout afterwards, then check the result batch for newer reads before attaching names to the successful shell result. Preserve the earlier messages, tool call IDs and command status. The detector sees the delivered native read text, paths, file bytes and successful command result. It has no command dictionary, hidden task names or model input. The offline screen shares one real Pi history across all policies, constructs the proposed suffix in memory and grades its names. No runtime behavior changes.

**Prediction and reversal.** A missing line in a displayed excerpt can justify a fresh read even when the original file was dirty. Changing an unseen method should leave the builder alone. Naming every modified file could distract it. Identical lines elsewhere and insertions inside a preview can defeat line matching. Do not infer fault, causation, behavior or savings from detection.

**Calibration and grading.** Use two separate module formatting jobs. Require one stock pass, correct references, and failures for missing, extra, repeated and substituted paths before scheduling. The independent fixture key names the files with a material displayed change that remains unrefreshed. Test untouched files, mixed reads, direct prior edits, same-batch refresh and pointer previews. All commands operate on generated multi-file modules with offline dependencies. No project code runs.

## Results

**Advance to behavioral testing only.** [Twenty prospective histories](trials/silent/plan.json) met the registered detector threshold. All 20 commands succeeded silently. In 10 histories at least one previously displayed change needed attention. The [scorecard](trials/silent/result.json) counts exact sets across those 20 histories, with one set of observations per history shared across five policies.

| Policy | Exact sets | Missed names | Extra names | Proposed bytes |
| ---|---:|---:|---:|---:|
| Silence | 10/20 | 11 | 0 | 0 |
| All changed read paths | 12/20 | 0 | 8 | 1,021 |
| Suppress complete rereads | 15/20 | 0 | 5 | 895 |
| Require a matching complete read | 17/20 | 2 | 1 | 543 |
| Check displayed lines and refreshes | 20/20 | 0 | 0 | 602 |

The visible policy gained eight exact sets against all changed read paths and lost none. Its three gains over the complete-read policy came from the refreshed page (s07), the earlier partial read (s10) and the changed head of an offloaded result (s14). A changed method outside the earlier page or preview stayed silent. Byte totals cover the proposed additions only. No model calls, spend, priced passes or model-specific verdicts.

**A separate failure after scoring.** A Go file included its own function as a multiline raw string. The formatter changed the visible declaration, leaving the same text inside the string. The partial-read detector missed the change because the old line still existed elsewhere. The changed-path control caught it. This case is in [check.mjs](check.mjs), outside the registered denominator. Before a pilot, test line positions on duplicate code, moves and insertions and count natural exposures. This perfect panel score does not warrant deployment.

## Design and limits

- [The detector](detect.mjs) checks up to eight prior reads of top-level regular files up to 64 KiB. It uses full-text equality or disappearance of a displayed line of at least eight trimmed characters. It ignores output from failed or noisy commands. A fresh full read suppresses the name. An aligned page also suffices when it shows every changed line and line counts agree. A result removed from the transcript no longer qualifies.
- [The runner](run.mjs) uses actual active Pi file tools and Bash. It snapshots candidate files at the request preceding the shell batch and again at the next request. Only reads may follow Bash in that batch. It checks the exit, output, views and inventory changes and renders the proposed suffix on copies of the delivered result. No tool executes a command chosen by a model. There is no compaction or continuation. Each session intentionally ends after three scripted turns. No unexpected cutoffs occurred.
- The 20 isolated workspaces reuse one generated package design. Fifteen exercise formatting, four use local dependency cleanup and one adds a module replacement. Those counts do not represent independent projects. Root-only paths, line movement, identical text, larger files and concurrent writers limit transfer. The checker can read up to 1 MiB across both observations per command. It cannot establish which process caused a change.
- The [public PG17 transcripts](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) each contained only one native read of a bounded Markdown range. All 46 tracked Go sources in three approved development snapshots were already formatted. The three discovery changes used deliberate setup in one development module. Saving a comment from stale full-file text failed all three follow-up consistency checks. Reading again first passed all three. Narrow edits preserved both dependency changes and failed safely on changed spacing. These observations establish reachability, with no estimate of natural write errors.

## Verification

From this directory run `node check.mjs` for calibration, grader checks and the separate counterexample. Run `node analyze.mjs` to replay the panel and verify the scorecard against its frozen plan. Use the repository dependencies, installed Pi, Go and Git. The runner uses temporary checkouts, offline Go modules and the harness's standard Bash guard.
