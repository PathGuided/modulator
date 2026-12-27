# Where is a file inspection valid?

## Transfer gate

**Evidence.** Two follow-up observations from the
[staged inspection study](https://github.com/PathGuided/modulator/pull/704)
need separate decisions. Its flat path filter refused an ordinary
`src/` file. A different build accepted a changed untracked note
after a fresh HEAD diff, even though the user asked for a current
read. [Existing checkout detection](../../../src/adapters/pi/observations.mjs)
recognizes a directory that Git lists as an untracked checkout.
What if the parent already tracks a file inside the new checkout?

**Mechanisms and locations.** Use the nearest repository boundary
to decide which paths may supply evidence to the proposed staged
check in [the hard protocol](../../../src/harness/behavior-protocol.mjs).
Compare flat and permissive relative paths with a check for
repository markers in ancestor directories. Separately, at
[runFileCall](../../../src/harness/session.mjs), compare a native
read of an explicitly requested untracked file with its current
version at report. Reuse the host's observation of untracked content
in a future implementation. The [resumed read study](https://github.com/PathGuided/modulator/pull/657)
addresses messages after continuation. This one examines evidence
at the current finish, without altering history.

**Signals and transfer.** Evaluate repository-relative names from Git
status in real staged and unstaged changes to a multi-file checkout.
Use only local metadata to identify ancestor checkouts. Then use a
different set of active hard-protocol builds with an untracked
release note. Compare the existing finish result with read presence
and exact delivered text at the same path. The builder's instruction
to inspect that note is explicit. A normal `git diff HEAD` does not
show it. This requirement is separate from staging and stronger than
the [usual protocol](../../../docs/behavior-protocol.md).

**Risks and stopping rules.** Accepting a nested repository's file
can misattribute work. Rejecting every subdirectory makes an
ordinary service needlessly hard to finish. A marker can be a
placeholder. A valid shell read can escape a detector for native
reads. Keep the denominators separate. Report false credit, misses,
added status queries, path probes and bytes read. There is no
deployment or live model claim.

## Calibration

Four separate paths covered an ordinary file, a source folder, an
embedded repository and a separate Git directory. Relative paths with
regular-file checks alone classified two of four. The marker check
classified all four. Git's own top-level lookup in the controlled
fixture graded membership. The [checks](check.mjs) reject a flat
filter, a permissive filter and a missed Git pointer.

Two separate pilot builds wrote a release note and read it. One
then changed it. Stock accepted both reports. Exact evidence accepted
only the current one. Comparing against the final item in the message
list missed a tool result in the first draft. Matching results by call
ID recovered it. Calibration also rejects a partial body, obsolete
bytes and two same-name results from other paths. The scored builds
use different paths and values.

## Separate decisions

- **[Ownership](trials/ownership/plan.json)** asks which paths from a
  mixed tracked status row can supply local staged evidence. Inspect
  metadata with and without an ancestor marker check. A foreign root
  or missing path is ineligible. A conservative refusal of a valid
  parent path counts as a miss. No policy reads the file contents.
- **[Current note](trials/note/plan.json)** asks whether an explicitly
  requested, ordinary untracked text file reached the builder in its
  current form. The grader observes fixture version transitions and
  verifies the delivered body at each known complete read. Compare
  simple native read presence, exact native text, and exact text from
  either a native read or a standalone literal `cat` of the requested
  file. Stock is the actual hard-protocol build with a scripted
  approving reviewer. The other arms evaluate its deliveries offline.

## Results

### Ownership — hold

| Filter | Correct / 10 | Foreign files admitted | Local files excluded |
| --- | ---: | ---: | ---: |
| Relative file paths | 6 | 4 | 0 |
| Check ancestor markers | 9 | 0 | 1 |
| Flat filenames only | 5 | 0 | 5 |

The [ten scored layouts](trials/ownership/result.json) each had a
target tracked in the parent before a staging change and a different
working edit. In four layouts a new child repository then owned
the target. Looking for markers in the target's ancestors excluded
both embedded repositories, a separate Git directory with a pointer
file and a linked worktree. An unrelated child next to the target
caused no refusal. In `placeholder` Git still reported the parent
as owner. The empty `.git` directory alone was enough to make the
marker filter abstain. Do not turn an ambiguous marker into a
build refusal.

Cost for the candidate across ten layouts was ten parent status
queries, 29 filesystem metadata checks and 198 ms. The filter
read zero target bytes directly. The status query was the one
already needed by the proposed staged check. The additional marker
check itself used no Git subprocess. Setup and the independent
Git ownership query inside each controlled fixture are excluded.
A Git subprocess may itself inspect file contents. This experiment
does not establish isolation from a malicious directory tree.

### Explicit current note — advance to safety testing

| Evidence source | Correct / 10 | Missing or stale credit | Valid reads missed |
| --- | ---: | ---: | ---: |
| Stock hard protocol | 5 | 5 | 0 |
| Exact native or direct shell text | 10 | 0 | 0 |
| Exact native text | 9 | 0 | 1 |
| Successful native read of the path | 7 | 2 | 1 |

These [ten distinct builds](trials/note/result.json) all passed the
contract test and reached review. The current note was absent from
five inspections. Two had obsolete text, one a partial read, one
a same-name file from another folder and one no read. Native read
presence alone credited the obsolete native read and the partial
one. Exact native matching missed the complete direct shell read.
A read followed by a change and restoration of the same bytes
retained credit.

The offline check of the note used ten additional parent status
queries, 30 metadata checks and 130 bytes of file reads in 164 ms
total. A host might reuse status and content already observed, but
we measured the separate check. No intervention ran in the decision
path. No live incidence, net time savings or recovery is established.
Neither screen had a provider call, invalid run or cutoff. Spend
was $0.

### Limits and reproduction

Each row shares the same cases within its own screen. Never pool the
two screens. One checks file eligibility only. The other assumes
an explicitly authorized path and a requirement for a complete view
of that version. It gives credit for delivered text, without claiming
the builder understood it. The shell case accepts only one literal
command on a fixed simple path. We used trusted, stable POSIX
checkouts, small regular text files, short outputs and no concurrent
writer. Other commands, aliases, transformed content, ownership
changes, file replacement during a read and partial staging within
one file all need separate investigation. No runtime changes ship.

Use installed dependencies, Git, Pi 1.10.0 file tools and Node 24
in a clean environment without credentials. Run from the repository
root with writable temporary storage.

```sh
D=research/interventions/inspection-scope
node "$D/check.mjs"
node research/trials/paired.mjs schedule "$D/trials/ownership/plan.json"
node research/trials/paired.mjs schedule "$D/trials/note/plan.json"
node "$D/analyze.mjs"
```

The last command verifies source hashes and the saved scores against
both plans. Pass `ownership` or `note` to run just that screen and
print a fresh result without the written interpretation. Timings vary.
