# Can a builder still find a stored report after compaction?

## Observed failure

At `11fa644e`, passing a public multi-file [harness patch](https://github.com/PathGuided/modulator/commit/95a06297) through the default storage transform produced a 2,502-character preview with a path in a sample scratch directory. Forcing a shortening removed all 2,502 characters. The command and exit code remained. If that command had inspected a working diff, running it again after further edits could return different evidence.

## Transfer gate

- **Concept.** As in [Git's object store](https://git-scm.com/book/en/v2/Git-Internals-Git-Objects), distinguish a historical object from the mutable name that points to it. A handle is useful only when it still identifies the earlier bytes. An untrusted report can also print text resembling a storage header.
- **Integration.** [The Pi controller](../../../src/adapters/pi/pi-hooks.mjs) returns the adapter's verified `storedArtifactPath`. [The Bash harness](../../../src/harness/session.mjs) keeps only the exit code in the result details. Carry the path and capture identity privately for that result. At [shortening](../../../src/harness/compaction.mjs), let the original command retain a bounded historical handle when a long preview would disappear. Never turn shell text into a new authorization or run a command taken from it.
- **Setting.** Replay real multi-file changes in a disposable checkout through the actual Bash runner, active rule engine, offload writer and compactor. Advance the working tree after the first diff. Compare ordinary shortening, keeping the first header line, trusting the original delivery alone and checking whether the stored bytes still match. Preserve the task, operator messages, recent results, the existing 500-character short-output ceiling and the record budget.
- **Prediction and risk.** A verified handle can retain access to the earlier report without repeating an obsolete command. Keeping an unverified line may revive a missing or altered report. Extra context can crowd out other steps. Check matching content, wrong captures, changed files, spoofed headers and preservation of recent context independently. A model could remember a path in its own note or never need the old report. This screen measures availability only.

Other studies examined [what reaches storage](../stream-buffer/README.md), [which source symbols survive](../compaction-ledger-merge/README.md) or [how a reader follows an active pointer](../shell-report-window/README.md). Here the question is whether the earlier address survives shortening at all.

## Results

**Advance only to checking how often the need arises.** Every alternative retained all eight intact reports. Verifying the captured bytes mattered on the four deliberately challenged histories. The study has no evidence that changed artifacts are common or that an agent would use a surviving path.

| Shortening policy | Intact paths retained | Challenged paths retained | Correct decisions |
| --- | ---: | ---: | ---: |
| Stock | 0/8 | 0/4 | 4/12 |
| Copy the first header | 8/8 | 4/4 | 8/12 |
| Bind at delivery | 8/8 | 3/4 | 9/12 |
| Bind and check bytes | 8/8 | 0/4 | 12/12 |

[Scores](trials/diffs/result.json) count an intact path only if the matching step kept its exit status, the path was exact and the previous file still contained the original report. On challenged cases, correct behavior meant leaving the old step without an address. Each `retained` and `wrong` bit follows the [plan](trials/diffs/plan.json) order. The header cost 95 bytes plus the machine-specific path. Both bound labels used 34 bytes plus the path. Verified retention adds a filesystem check and potentially a full reread of each candidate. All 48 arm and history combinations completed with zero invalid or cutoff outcomes, no provider calls and $0 cost per pass. Model turns and provider latency do not apply.

### What the checks detect

A pasted storage header lacked a receipt for its Bash result. The in-memory binding rejected it. Deletion, appended output and a same-size byte substitution all left the original binding intact. Only the final policy rechecked the file. Unscored checks also cover a symlink replacement, copied or changed result messages, a path outside the expected storage root, overlong output and loss of an older step under pressure.

The [prototype](identity.mjs) ties the receipt to the delivered object in a weak map. A cloned transcript or resumed session has no receipt, so it cannot create a new handle this way. File checks describe the instant of shortening. The path can still change before the next use. No shell command is constructed from a path. A future implementation would need a fresh check at consumption and a total I/O allowance across many results.

## Reproduction and limits

[Fixtures](captures.mjs) reconstruct three to eight modified source and test modules per historical commit. Each parent is staged in a disposable repository. The child versions produce a working diff through `runBash` and the active build controller. An additional newline then changes the next diff. The earlier bytes remain in the stored file unless the test deliberately modifies or removes it. For the copied-header case the actual earlier preview is printed by a different command with no storage receipt. The command safety bound is the harness's 120 seconds.

[Trial replay](trial.mjs) supplies both results, the task and an operator correction to the stock compactor. It forces shortening at a 6,000-token window without a model note. It simulates the proposed behavior by substituting a short result on the evicted side and running the compactor again. A different cutoff or omitted-step count vetoes the substitution. No production code changes. These historical files come from a single repository. Forced compaction and deliberate corruption provide no incidence or cost-saving estimate.

Run from a checkout with Git history and dependencies installed. Tested with Node 24.9.

```sh
node research/interventions/report-identity/check.mjs
node research/interventions/report-identity/analyze.mjs
```

Calibration used two separate commits and yielded 1/2 stock, 1/2 header, 1/2 bound and 2/2 verified. The [grader](grade.mjs) rejects missing, wrong, suffixed or overlong handles and a missing recent turn. The analyzer reruns the registered histories and compares every saved count. Local artifact paths must leave room within the 500-character short-output cap.

A useful follow-up would first count public build histories where a stored report was evicted, no note or later command retained its address, and the agent subsequently needed the earlier report. Measuring that overlap would determine whether a live navigation study is worthwhile.
