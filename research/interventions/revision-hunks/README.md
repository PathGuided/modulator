# Can a resumed write erase a newer changelog entry?

## What happened in development history?

The [sd manual](https://github.com/chmln/sd/commits/44febdf86343c653255ae4f20f5e1882dad6be17/gen/sd.1)
changed eight times through the pinned development revision. Each version
fits in a single native read. For each of six adjacent triples, take the
first revision as a saved read and the second as the current file. Try
applying the third revision's changes to the first, requiring each replaced
block or insertion predecessor to occur exactly once.

Three transplants succeeded. All three silently lost intervening material.
One dropped option documentation, one reset the release version and one
lost the [empty replacement argument](https://github.com/chmln/sd/commit/61285dfe828a3e51e19e21fbbf7f68ed624efce1).
That last result still contained all three occurrences of `across` in the
[next update](https://github.com/chmln/sd/pull/328). It differed from the
upstream manual on only one line. These are constructed overwrites using
real history. They do not establish how often a model does this. The
public PG17 profiled build had three native writes, none following a native
read of the same path. Exclude both sources from scoring.

## Mechanism and transfer

Borrow the [three-way comparison](https://git-scm.com/docs/git-merge-file)
used for merging versions. Use the file on disk as the common coordinate
system. Compare two sets of line changes, one taking the disk back to
the saved read and one taking it to the proposed file. The same interval
with the same replacement in both sets indicates a possible lost update.
Deleting an intervening insertion can match even when no old line returns.
Unlike the [conflict study](../khanna-pierce-diff3-conflict-slice/README.md),
there are no conflict markers or unmerged index entries.

At the first native `write` in [a continued build](../../../src/harness/session.mjs),
after existing path checks but before executing the tool, consider a
single request to reread. Compare silence, any change, a returning old
line, a line count restored to its old value and matching changes in
current-file coordinates. Only use the same authorized target. Never
read a different path from a saved conversation. No automatic merge,
shell interception or extra privileges. The prototype wraps the tool in
an isolated test checkout. No shipped behavior changes.

## Expected benefit and risk

A targeted refusal could protect a new entry without interfering with
a full rewrite that already includes the entry. A requested rollback
can have exactly the same three texts as an accidental overwrite. An
explicit partial read does not supply the baseline. A single question
cannot fix missing evidence or establish intent. Compare with simpler
rules before considering a builder study.

The [prospective screen](trials/changelogs/plan.json) evaluates whether
the host should intervene on the first write. It measures neither patch
acceptance after a refusal nor the probability of seeing a stale write.
