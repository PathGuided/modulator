# Can earlier install arguments help interpret a loader failure?

## Evidence and transfer gate

The [published PG17 traces](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) contain six complete macOS loader diagnostics in five successful Bash results. A log reader can succeed while printing a failure from an earlier process. Vanilla showed the first library rejection at turn 167 after a configure command supplied a prefix on 165. The next turn already included a library path. In the profiled trace an install command included a staging directory. Turn 319 showed the loader seeking a library outside that tree, and turn 320 listed a sibling library. A later log read repeated the same process failure.

A distinct issue persisted in the profiled run. A shell reported a missing client executable on turn 328. After the install prefix and invocation changed, turn 331 reached SQL statements and returned rows. The test still failed. This is no evidence that a library hint would have resolved the executable issue or saved those turns.

- **Mechanism.** Borrow the distinction between a recorded dependency and its installation location from dynamic linking. Join the executable named by a complete loader diagnostic to a literal earlier `--prefix` or `DESTDIR` argument. If the recorded library is outside that tree and the diagnostic did not already list the sibling location, name one unverified layout to inspect. Do not infer that the earlier install succeeded.
- **Boundary.** In active build mode at `onToolResult` in [Pi hooks](../../../src/adapters/pi/pi-hooks.mjs), the command text and shell result are already visible. The [Node linker facts](../../../src/adapters/pi/esm-linker-facts.mjs) concern JavaScript module interfaces on failed calls. This screen observes macOS loader text even on a successful log read. Any note is separate. Preserve the full result and status. Never stat or open reported paths, change the environment, supply a command, reclassify a test or waive verification.
- **Transfer.** Use the two retrospective streams for visibility only. No independent native loader incident surfaced in public issues of the permitted development projects. Use separate disposable native builds for an independent mechanism check. Read binary dependency metadata without executing the artifacts. Simulate the diagnostic envelope. Hold the inputs fixed across silence, an exit-status gate, direct sibling inference and an argument match. Test both nested staging and a relocated prefix.
- **Gain and reversal.** A useful candidate identifies where a staged copy actually contains the intended library. A report can be stale, quoted or unrelated. A matching folder need not contain a matching library. Score missing and spurious suggestions separately, with a negative for a mismatched file. Validate the grader against wrong directories, wrong versions, omissions and extra candidates before registration.

## Discovery replay before registration

[The archive check](archive.mjs) verifies both public digests. The loader reports refer to programs under `/private/tmp` while the earlier command arguments used `/tmp`. Literal comparison found neither first report. A macOS spelling rule for comparison only recovered one per stream, as did looking for a sibling library without using any history. A nested suffix alone worked on the profiled run only. Gating on a failed shell call found neither. Each rule suppresses repeat reports of the same executable and library pair.

On vanilla, the computed directory matched the next command's explicit library search path. On profiled, the next turn's output contained the exact candidate path. Neither comparison establishes binary identity. In the fresh screen, the key question is whether requiring earlier argument evidence reduces bad leads enough to offset missed libraries. The candidate is only a location relative to the named executable. A suggested folder may be absent or contain a different version.

## Independent mechanism screen

[Plan](trials/staged/plan.json) · [Results](trials/staged/result.json)

**Advance to independent evidence collection only.** No agent saw these notices. A setup check found 1/2 for stock and 2/2 for the argument match on separate packages. The grader accepted the exact reference and rejected omissions, wrong folders, wrong versions and duplicate or extra suggestions.

Each of the 14 fresh packages contains a program linked against a library with an absolute install name. [The fixture](stage.mjs) builds the pair in a disposable directory with Apple clang. It checks the recorded name with `otool -L`. The command history, missing-file message, invocation paths and shell statuses are simulated. The physical fixture contains either an exact copy of the linked provider, a different provider with the same install name or no provider at the candidate location. The grader reads only its own fixture paths. Nothing loads or executes the new binaries.

The target is exactly one correct relative location when the identical copy exists, silence otherwise. Only six histories contain a useful copy. Stock retains both paths from the diagnostic and offers no additional candidate. Its eight passes are the negative cases. This score cannot tell whether the builder already knew where to look.

| Policy | Exact / 14 | Useful / 6 | Missed | False leads | Total note bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock | 8 | 0 | 6 | 0 | 0 |
| Argument match on failed calls only | 9 | 2 | 4 | 1 | 475 |
| Sibling alone | 8 | 6 | 0 | 6 | 1,458 |
| Nested prefix alone | 7 | 2 | 4 | 3 | 607 |
| Literal argument match | 8 | 2 | 4 | 2 | 635 |
| Argument match with macOS spelling rule | 11 | 5 | 1 | 2 | 1,111 |

The spelling rule matters on the three copied libraries under `/private/tmp` whose command arguments used `/tmp`. Compared with sibling inference alone, using earlier arguments suppresses four wrong suggestions on p07–p10, at the price of missing p06 where no argument was available. The remaining mistakes are p11, where the sibling was absent, and p12, where a different provider shared its name. A match cannot establish file identity. The original result stays unchanged even when a candidate is wrong.

[The observer](notice.mjs) keeps up to 64 prior Bash results and extracts only literal install arguments in the first simple part of each command. It compares strings and never resolves a filesystem alias. It skips unsupported layouts, non-missing-file reasons, reports over 65,536 characters and sibling paths explicitly tried in the same spelling. It suppresses duplicate program and library pairs and caps notices at four per session. The longest final note was 160 bytes. After the first scoring pass the wording was narrowed from an outside-prefix assertion to different prefixes, since one might nest within the other. A complete rerun kept every mark and updated note lengths.

Both archive histories were discovery cases from one project. The disposable builds test the association mechanism independently of those paths. They do not supply another observed incident, an estimate of how often prefixes help or evidence that a library is safe to load. A replayed log can contain arbitrary text. Never use a diagnostic as permission to inspect locations, choose a binary, change a search path or dismiss a failing check. Further study needs another real incident before a builder comparison.

## Reproduce

Run from this directory on macOS with Node 24, Apple clang and `otool`. Set `TMPDIR` to scratch storage. The archive check needs `unzip` and the unmodified vanilla and profiled transcript archives from the release above, in that order. The observer reads their commands as data. It writes no transcript content.

```sh
node check.mjs
node analyze.mjs
node archive.mjs "$vanillaArchive" "$profiledArchive"
```
