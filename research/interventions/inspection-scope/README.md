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
