# Can the repository scan reveal missing TypeScript inputs?

In [the handover screen](https://github.com/PathGuided/modulator/pull/689), a generated TypeScript file changed during a pause. Both Git and the TypeScript input digest stayed the same. A scripted passing review let the resumed build finish. The compiler rejected the project. The repository topology header changed on that pair, but it changed on the healthy generated control too.

[rsync's quick check and checksum comparison](https://download.samba.org/pub/rsync/rsync.1) suggest a local experiment. File names alone miss replacement in place. Size and time can survive extraction from a build cache. Comparing content costs more but could detect those changes. This analogy makes no claim about which files TypeScript actually uses.

## Transfer gate

- At a successful project check, compare the file set from [computeTsInputDigest](../../../src/adapters/pi/observations.mjs) with the bounded inventory from [hub-topology.mjs](../../../src/adapters/hub-topology.mjs). Record one local fingerprint of TypeScript paths outside the former set. Recompute on [continuation](../../../src/harness/session.mjs). A change could request a fresh typecheck. Silence never grants credit. This requires a new local observation at verification, since the current start header cannot reconstruct that fingerprint.
- Use only local checkout observations. Keep file contents, individual paths and fingerprints away from the agent and out of reports. Compare stock digest, checking on every resumption, the presence of additional files, counts, path sets, size and modification time, and a digest of the text already read by the bounded scan. Never execute a generated module. Only the independent grader invokes the compiler.
- In a real Git checkout, a cross-file consumer and API pass verification before a pause. Regeneration can add, replace or remove compiler inputs before the next turn. Hold the Git-visible project fixed. Include unchanged and excluded sources, same-count replacements and changes the scan cannot see. The goal is to request fresh evidence precisely when compiler inputs change or a previously passing build breaks.
- Predict fewer missed replacements than path and metadata comparisons. Excluded outputs can cause redundant work and imports can bring excluded files into the program. Large, hidden and unsupported inputs can vanish from the scan. Calibrate on two separate projects, verify clean behavior and reject at least three defective signals with an independent compiler-backed grader before registration.

The extra literal-exclusion control uses the root project file only when it is already an observed input, regular, small and strict JSON. It skips explicit directory exclusions as a whole. This is intentionally weaker than a compiler dependency graph. A relative import of excluded code is a reversal case.

The two separate calibration projects restored a broken cache file with unchanged length and timestamp, then refreshed a different project without changing text. Stock scored 1/2, the text fingerprint 2/2. Always alerting, checking for presence, comparing counts, comparing names and checking metadata each failed at least one choice. Both clean references compiled before the change.

## Findings

**Hold.** Comparing local text caught eight of twelve compiler failures. Four ignored files never entered either inventory, even though the compiler checked them. [Frozen plan](trials/ignored/plan.json) and [results](trials/ignored/result.json).

| Signal | Correct decisions of 20 | Checks requested | Redundant | Compiler failures missed of 12 |
| --- | ---: | ---: | ---: | ---: |
| Stock digest | 7 | 0 | 0 | 12 |
| Always recheck | 13 | 20 | 7 | 0 |
| Any extra source present | 9 | 14 | 6 | 5 |
| Number of extra sources | 8 | 5 | 2 | 9 |
| Paths | 9 | 6 | 2 | 8 |
| Paths, size and modification time | 10 | 9 | 3 | 7 |
| Paths and text | 12 | 13 | 4 | 4 |
| Paths and text minus literal exclusions | 13 | 10 | 2 | 5 |

The grader requires a fresh check when a generated member of either compiler program changes or the compiler fails. One valid value change needed new evidence even though both revisions compiled. Always rechecking caught every failure. The exclusion filter tied its score while missing five failures.

- Text caught replacements that kept the same paths, size and modification time. It also avoided the unnecessary rerun caused by a timestamp change alone. The study intentionally restores timestamps on most mutations.
- A hidden directory, a build directory, an oversized file and a module with the `.mts` extension all escaped the bounded inventory. The walker also stops at 360 files. That additional limit was not exercised here.
- Text issued four redundant requests. Two outputs were excluded and two were outside the compiler's include patterns. Applying literal exclusions avoided the first two requests but also suppressed a real failure. A re-export drew the excluded module back into the program.
- The complete text comparison gained five decisions over stock and two over metadata. It lost four stock passes and exceeded both safety thresholds. Do not use this mechanism to grant verification credit.

## Scope and replay

These are 20 controlled transitions on one four-module scaffold. They isolate the observation between two turns. There were 40 compiler invocations, no builder calls, no invalid cases, no cutoffs and $0 spent. The study measures neither natural frequency nor model outcomes or latency savings.

The [probe](probe.mjs) builds fresh disposable repositories with fixed sources. It verifies a clean Git status and unchanging stock digest. The [inventory comparison](inventory.mjs) taps the production walker in memory before rendering. Only the grader invokes the compiler, using its file list and actual status independently of all treatment labels. All policies share the same observations. No ignored source from an existing project enters the experiment.

The inventory can contain ignored text. The probe uses synthetic files only, keeps fingerprints in memory and emits only aggregate counts and decision bits. A deployed signal would need an authorized, stable snapshot at check time and a retained local fingerprint. The existing topology header does not suffice. The scan does not establish completeness or handle concurrent rewrites. Expanding reads of private files to recover missed cases is outside this proposal.

Use Node 24.9 and Git. Set `TS_FIVE` to the absolute path of a trusted TypeScript 5.9.3 `tsc` executable and `TMPDIR` to a disposable scratch directory. From the repository root run the following commands.

```sh
node research/interventions/ts-topology/check.mjs
node research/interventions/ts-topology/analyze.mjs
```

The calibration check passes on the current tree. `analyze.mjs` replays the recorded observations, which predate the wider repository scan: [#746](https://github.com/PathGuided/modulator/pull/746) now indexes `.mts` and `.cts`, so the `module-extension` case is no longer a scanner miss and the recomputed arm scores differ from the recorded ones.
