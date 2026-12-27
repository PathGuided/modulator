# Did the incremental build use the changed header?

## Evidence and transfer gate

In the [public PG17 vanilla run](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1), a shell edit touched `src/include/nodes/execnodes.h` at turn 199. Much later, turn 333 showed 32 numbered TAP failures in a tail and a summary of 77 failures out of 229. The command printed its own failing check status but the shell returned success. Seven log inspections over turns 334–336 returned 99,531 characters. Turn 337 ran a clean build and install. The next `make check` passed all 229 tests. No intervening tool call requested a source change.

This is **one** recovery. There are no archived object snapshots. The rebuild, installation, environment and test state could all matter. The profiled run showed dependency tracking flags. The vanilla transcript showed none. Configuration and work differed, so this comparison cannot assign a cause. Of eight Bash results with numbered TAP failures across the two public event streams, the other seven had just one distinct visible failure. [Pipeline status](../pipeline-status/README.md) asks what exit code a builder can see. Here the failure is already conspicuous.

- **Mechanism.** Borrow the cache invalidation rule from incremental compilation. A changed input and the unchanged metadata of a dependent object are evidence worth checking. Follow literal local includes across headers to find consumers. A header can be newer because of a touch or older because a copy restored its timestamp.
- **Host.** A future implementation could compare bounded observations at the Bash boundary in [Pi hooks](../../../src/adapters/pi/pi-hooks.mjs). Keep a baseline across build calls. Only consider a result with multiple distinct visible TAP failures. A possible notice names a changed header and consumers whose objects retain prior metadata. No task labels, expected symbols, rebuild results, build commands from the model or special repository hook enter the decision. The host must never clean, install, rebuild, alter verification credit or suppress the original diagnostics on this signal.
- **Controls.** Compare silence, visible spread alone, any newer header, a newer included header and a changed included header with unchanged consumer objects. Use trusted small C projects built twice in one directory and once in a separate empty output tree. Inspect undefined object symbols without linking or running any compiled output. Keep current source, compiler, required interfaces and test selection identical between incremental and fresh builds.
- **Gain and harm.** Narrow which failures merit investigating stale artifacts before editing working code. Count how often a fresh build resolves all failures and how many additional compilations each policy would suggest. Separate genuine breakage, unrelated inputs, timestamp noise, mixed causes and quiet or narrow effects. A fresh build can still fail. Verify the checker against independent expected symbols and mutations before registration.

## What to do with the result

**Advance to independent incidence review only.** The linked content check found five of six complete recoveries. It suggested two additional investigations that would still leave failures. An initially green build outside the panel failed every check in a fresh directory. The signal cannot certify a pass or justify an automatic rebuild.

[Registered plan](trials/objects/plan.json) · [Scored evidence](trials/objects/result.json)

| Policy | Exact decisions / 11 | Full recoveries found / 6 | Missed | Still failed | Extra compilations | Fresh build ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Silence | 5 | 0 | 6 | 0 | 0 | 0 |
| Four visible failures | 5 | 5 | 1 | 5 | 60 | 1,120 |
| Any newer header | 4 | 3 | 3 | 4 | 42 | 792 |
| Newer included header | 5 | 3 | 3 | 3 | 36 | 681 |
| Changed header and any retained object | 7 | 5 | 1 | 3 | 48 | 902 |
| Changed header and retained dependent object | 8 | 5 | 1 | 2 | 42 | 791 |

The decision is whether to investigate stale output on a **failing** suite. Score an alert as correct only if the separately built tree eliminates every failure. All other failures call for silence under this deliberately strict scoring rule. No arm receives the fresh results until it has decided. These are selected challenges on a single constructed project, so this table measures neither incidence nor actual time saved by users.

In the first five cases the incremental build retained four to six objects that still requested the previous interface. The fresh build resolved them all. Restoring a header timestamp or making it exactly equal to its objects fooled both age tests. Following includes avoided just one false recommendation beyond looking for any changed header and any retained object. That case changed an unrelated header. Fully rebuilt broken code and an unchanged file with a new timestamp also left all six checks failing.

The last three histories explain all the mistakes by the linked content rule.

- **b09** changed a comment. The header digest changed, but the fresh build fixed nothing.
- **b10** mixed stale files with a real client incompatibility. The fresh build removed five failures and left one.
- **b11** had just one stale object. The spread threshold hid the only failure.

The two initially green sentinels are outside the denominator. A build that kept using the old interface passed while its fresh counterpart failed all six checks. A fully rebuilt compatible change passed in both trees. No arm warned on either green result.

## Mechanics and limits

[The fixture](build.mjs) starts with six C consumers referring to the first version of an external integer. Each object contains a data reference. A new header can select another symbol, directly or through an intermediate include. Make tracks the header for a selected number of consumers. A fixed timestamp before each mutation separates cases with newer, restored or equal times. The fixture uses the system compiler only to create object files. The checker reads each unresolved reference using `nm -u` and compares it with its client requirement. The fresh build uses an empty sibling directory and identical sources. There is no invocation of a clean target.

[The probe](probe.mjs) sees numbered TAP results, changed header digests, a literal include graph and object metadata. It treats equal inode, length and modification time as evidence of retention. The prototype scans at most 48 matching flat file names, reads regular source or header files of at most 64 KiB each and follows local quoted includes only. The comparison assumes a previous build observation and a stable checkout. It cannot establish what a compiler read, resolve conditional includes, map separate output layouts or handle racing writers. It would not work unchanged in the original PG17 layout. An independent review should check whether reliable source-to-object links and both observations are available in real builds before spending money on a model trial.

The eleven incremental builds compiled 14 objects in 225 ms after setup. The eleven independent fresh builds compiled 66 in 1,233 ms. The table charges each alert the full fresh build time on that history. This is a hypothetical follow-up cost, excluding the checker and observations. Timings come from one local run and vary on replay. The two calibration cases gave silence 1/2 and the linked content check 2/2. The checker accepted the reference and rejected a stale last consumer, all stale consumers, swapped bindings and a second permutation.

## Reproduce

Run from this directory with Node 24, GNU Make, a C compiler and `nm` on the system path. The recorded tools were Apple clang 21 and GNU Make 3.81. Set `TMPDIR` to a scratch location. Each trial removes only its own disposable directory. The analyzer rechecks the deterministic marks, observations and compilation counts. The archive check additionally needs `unzip` and both unmodified `pg17-sysver-*-transcript.zip` releases linked above. It checks the published digests, command order and visible results as data only.

```sh
node check.mjs
node analyze.mjs
node archive.mjs "$vanillaArchive" "$profiledArchive"
```
