# Which files changed before a shell edit failed?

**Decision.** The detector recovered 14 of 15 exact file sets. [Mistral repeated more insertions with the notice](#what-the-builders-did), and DeepSeek had no calibration headroom. Keep the detector as research evidence and retire the notice.

## Failure and evidence

In [the public PG17 vanilla build](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1), a Python script in Bash wrote two headers before an assertion failed on turn 184. The retry on turn 185 repeated both insertions. Turn 197 exposed a duplicate struct member. The builder found two occurrences on turn 198 and removed the duplicate on turn 199. A second duplication survived. The [published patch](../../../examples/pg17-sysver/artifacts/vanilla.patch#L2881-L2897) adds the same `ExecStampSystemTime` prototype twice.

The retry preceded compaction on turn 189. The compaction summary omitted both the struct member and its header, but compaction cannot explain why the retry happened. The intervention belongs immediately after the failure, before another tool choice. The [existing detector](../../../src/detectors/universal-build.mjs) skips failed shell rewrites. A generic preference for native edits would not identify which files changed.

## Transfer gate

- **Mechanism.** Borrow a before-image from [database recovery](https://www.sqlite.org/lockingv3.html#rollback). A shell command lacks transaction isolation and can leave earlier writes in place. Compare file contents at the start and end of a failed call. Report only observed differences. Never undo a change, execute a stored command or infer that an edit was correct.
- **Integration.** At `openCalls` and `onToolResult` in [Pi's hooks](../../../src/adapters/pi/pi-hooks.mjs), use the existing shell rewrite signal and bounded observations of checkout files with literal paths in the command. A nonzero result can carry a short list of paths whose bytes changed. No task text, future action or model-specific features are needed. Other writers can change the same file during the interval.
- **Controls.** Compare shipped behavior, all mentioned files, the dirty set, new dirty paths, file metadata and content equality. Historical commands are inert evidence only. Use disjoint public source revisions in disposable workspaces and independently record the actual effects. Distinguish observations of earlier work from a new change to an already dirty file.
- **Gain and harm.** A builder could avoid inserting the same field twice. A false alert could make it skip necessary work. Compare exact sets and count spurious names separately. Check no writes before failure, repeated identical writes, pre-existing edits, incomplete path visibility and an unrelated writer. Verify the grader against omissions, wrong files, overreporting and duplicates before registration.

## What the archive shows

Of 64 Bash calls containing `.write_text(` in this one build, 9 failed. Of the 13 containing multiple such calls, three failed. Reading the straight-line Python source up to the traceback line gives the following histories.

| Turn | Write calls before assertion | Next action |
| --- | ---: | --- |
| 79 | 0 | Retried the catalog changes |
| 184 | 2 | Repeated both header insertions |
| 259 | 1 | After a printed success marker, retried only the other file |

The archive has no file snapshots between calls. [The reconstruction](archive.mjs) checks the published command and error order and uses the patch hunks as stand-ins for the affected files. Only reviewed completed writes receive changed bytes. The detector finds the intended sets of zero, two and one files. The literal scan on turn 184 includes four include paths from embedded C in addition to the three source files. These are visibility checks on discovery cases. They cannot establish that every real file passed the size cap, that every write changed bytes or that the builder would act on the report.

## Independent detector comparison

[Plan](trials/partial/plan.json) · [Result](trials/partial/result.json)

A clean prefix write and an early failure outside the panel gave 1/2 stock, 2/2 content. The grader rejected omission, substitution, an extra name and duplication. Each of the 15 scored histories uses a different public Modulator revision. Stage the parent bytes, inject any earlier edits and apply trusted writes in a disposable checkout. The detector sees an inert excerpt containing the path operands and the two observations. The oracle compares the full inventory before and after. All arms share the same bytes. This tests detection only. Stock leaves the ordinary Bash result intact and supplies no separate list.

| Arm | Exact sets | Missed names | Extra names |
| --- | ---: | ---: | ---: |
| Stock | 4/15 | 13 | 0 |
| Mentioned | 1/15 | 1 | 24 |
| Dirty afterward | 9/15 | 2 | 5 |
| Newly dirty | 10/15 | 5 | 0 |
| Byte length | 13/15 | 2 | 0 |
| Size, inode or mtime | 11/15 | 1 | 3 |
| Content | 14/15 | 1 | 0 |

Two cases write two files before failure. Three make changes to an already edited file, including two with a dirty neighbor. Others cover a single prefix change, a rewrite with identical bytes, two extra identical writes alongside a real change, a return to clean contents, two early failures and a successful call. A path available only in a variable defeats all path-based arms. One deliberately selected equal-length change accounts for the entire gain over size. The fixed pre-edit timestamp gives metadata a clear signal on every rewrite, even a redundant one. A common envelope for byte accounting would cost content 881 bytes in total and at most 116 per notice here.

[The first-workspace-change study](https://github.com/PathGuided/modulator/pull/585) detects whether a batch changed anything. A retry needs file names for one failure, including changes on paths that were already dirty. [Partial write recovery](../../../src/partial-write.mjs) checks for incomplete source syntax. Both header insertions here were complete.

The screen advances only to a retry simulation. These are selected challenges, with no incidence estimate. At most eight recognized relative paths fit and only the first 32,768 command characters are visible. The prototype skips missing, large and symlinked files. Under stable fixture conditions it reads up to 8 MiB per call across both observations, including on successful calls. A production design would need race-safe bounded reads and measurement of that cost. Concurrent edits are indistinguishable from the shell's own changes. A separate check demonstrates that even a path mentioned in a comment can produce an alert if another writer changes it.

## Retry decision gate

A path list could prevent a second insertion or save a read. It could also lead an agent to skip unfinished work when a different writer changed a file. Test both on disjoint stack packs from this repository. Prior shell scripts are inert messages. A deterministic simulation applies a fixed metadata edit across files until a version assertion fails. The only generated actions are optional reads of the exact current pack files and a terminal list of paths on which to repeat the insertion once. Compare the full resulting bytes of every file with an independently constructed target. The output must contain each requested insertion exactly once, including on a file with unrelated concurrent work. Use the identical history, available reads, task and output contract for stock, all literal paths and verified differences. The active control supplies names without telling the builder what to do.

## What the builders did

[Calibration](trials/calibration/result.json) · [Retry plan](trials/retry/plan.json) · [Retry result](trials/retry/result.json)

The [simulation](retry.mjs) asks for a preview catalog prefix on each stack pack description. A prior script has an unnecessary version check in its loop. The traceback identifies the assertion line without naming the file. An editor will apply the prefix once for every submitted path with no version check. Rereads are optional. The completion can request any path order or repeat a path. The grader compares every resulting byte against the target, recording duplicate and missing prefixes separately. It rejects an outside path, a lost owner edit and a missed prefix on an independently edited file. The fixed retry cannot itself overwrite the owner. A stale overwrite is a grader mutation only.

On two calibration histories DeepSeek read every file in every arm and passed both. Stop at ceiling. Mistral read nothing, repeated the two completed inserts on the first history and passed the early failure in all arms. Only Mistral qualified. The five fresh histories use 19 different files. Each row below shows a single run per history. Neither the source packs nor the earlier histories appear in the other phase.

| Stage and model | Arm | Exact | Duplicate inserts | Reads | Turns | Elapsed s | USD | USD/pass |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Calibration DeepSeek | Stock | 2/2 | 0 | 7 | 4 | 9.869 | .000627399 | .000313700 |
| Calibration DeepSeek | Mentioned | 2/2 | 0 | 7 | 4 | 22.233 | .000889070 | .000444535 |
| Calibration DeepSeek | Content | 2/2 | 0 | 7 | 4 | 13.032 | .000716105 | .000358052 |
| Calibration Mistral | Stock | 1/2 | 2 | 0 | 2 | 2.256 | .000072468 | .000072468 |
| Calibration Mistral | Mentioned | 1/2 | 2 | 0 | 2 | 2.071 | .000065622 | .000065622 |
| Calibration Mistral | Content | 1/2 | 2 | 0 | 2 | 2.744 | .000075042 | .000075042 |
| Scored Mistral | Stock | 2/5 | 6 | 6 | 7 | 8.117 | .000452058 | .000226029 |
| Scored Mistral | Mentioned | 2/5 | 6 | 0 | 5 | 10.893 | .000214818 | .000107409 |
| Scored Mistral | Content | 1/5 | 8 | 0 | 5 | 7.209 | .000184980 | .000184980 |

**Retire the path notice for this setting.** All three arms repeated completed edits on h03, h04 and h06. All preserved the independent owner change on h04 and applied the still-required prefix there. On h05, the script printed two progress lines. Stock checked all three files and correctly selected only the third. Mentioned also chose only the third without reading. Content chose all three without reading. On h07 the script failed before any writes, and all arms passed. Even when the notice is absent in both stock and content, the model can choose different reads. These small samples cannot attribute the h05 regression to a specific cause.

Total billed cost across both phases was $0.00329756238, with no invalids or length cutoffs. Time includes local session setup and provider responses. Both models used low reasoning at their [approved pins](../../../docs/current-pinned-providers.md). A constrained list of fixed insertions is easier to grade than a full repair. This does not establish the effect in unrestricted builds. The study changes no runtime behavior.

## Reproduce

From this directory, use Node 24, Git history including the listed commits, repository dependencies and Pi 1.10.0. Set `TMPDIR` to a disposable scratch directory. The first three checks need no provider. The fourth additionally needs `unzip` and the unchanged public release archive.

```sh
node check.mjs
node analyze.mjs
node behavior.mjs
node archive.mjs "$archive"
```

The stored marks use task order in each plan. Retry indices are zero-based positions in the listed files. An index of -1 denotes an outside path. The behavior check regrades stored actions against the pinned files. A separate paid replication requires an externally supplied OpenRouter key and a fresh output file outside the checkout. Use `node run.mjs calibration "$scratch/calibration.jsonl"` and then `node behavior.mjs calibration "$scratch/calibration.jsonl"` to summarize the checkpoint. The scored phase uses `retry` in place of `calibration` for the qualifying route. No raw completions are stored.
