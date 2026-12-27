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

## Results

**Hold.** Matching changes tied the simpler returning-line check. It
protected two more updates and interrupted two more deliberate rollbacks.
Neither the [plan](trials/changelogs/plan.json) nor the
[recorded outcome](trials/changelogs/result.json) depends on model calls.

| First-write policy | Correct of 28 | Useful stops | Unnecessary stops | Missed updates |
| --- | ---: | ---: | ---: | ---: |
| Stock | 16 | 0 | 0 | 12 |
| Any change | 11 | 7 | 12 | 5 |
| Returning line | 19 | 4 | 1 | 8 |
| Restored multiplicity | 17 | 7 | 6 | 5 |
| Matching changes | 19 | 6 | 3 | 6 |

All six stale proposals with the full prior text in the conversation
were caught by matching changes. Three requests explicitly authorized
the same restoration. The detector stopped them too. It never interrupted
an integrated update or an authorized annotation. Repeated lines can
align in more than one way. A new edit adjacent to the restoration can
also change the span enough to defeat exact matching.

### A full read request does not guarantee full text

Four cases requested a three-line excerpt. All active policies abstained.
Another six requests specified no range yet did not return the full text.
The two older cachetools files measured 21,021 and 20,093 bytes. Both
cross the [offload threshold](../../../packs/universal/pack.json#L165-L183).
A separate read trace showed 38-line storage references. The newer
change also crossed our 1,024-line cap on current text.

On `cache-2-stale`, three alternatives treated the preview as the old
file and earned a hit. As an exploratory sensitivity check, suppress any
decision where the read text differed from the actual original. Scores
in table order become 16, 10, 18, 16 and 19. This is an oracle available
to the study only. The registered result stands. Before any further
trial, require evidence of complete delivery, preserve path checks and
distinguish an approved restoration from a lost update. Never reopen a
storage path supplied by a saved conversation.

## Evidence and reproduction

Use the last two changelog edits at the following development snapshots.
The [sources](history.mjs) pin each commit and its first parent.
The 28 scenarios share eight changes. They are dependent observations.

- [cachetools](https://github.com/tkem/cachetools/commits/e1d6511a04d61a819c61691965b5bbdc7511418c/CHANGELOG.rst)
- [walkdir](https://github.com/BurntSushi/walkdir/commits/b060d3a17dc1cae51281120a711aa24c55487899/CHANGELOG.md)
- [semver](https://github.com/Masterminds/semver/commits/dd2b995c61c39ddd668b23ac919b04d607be35ab/CHANGELOG.md)
- [dacite](https://github.com/konradhalas/dacite/commits/04e1b80901bfe63d20eb22096737ed412266675f/CHANGELOG.md)

A scripted active session reads a companion checklist and changelog,
then stops after one turn. Replace the changelog in the checkout with
the next revision without moving HEAD. Resume for one native write.
Single-turn limits isolate the interruption and the first action. Every
policy sees the same inputs before the stock write. The grader compares
actual output to the authorized bytes and checks that the companion
file stayed unchanged. A partial read is paired with a scripted stale
proposal even though the transcript alone could not supply its full
text. The marked case intentionally annotates a new line. The rollback
case has the same proposed bytes as the ordinary stale case.

Two unrelated pilot texts gave 1/2 for stock. The pilot exercised both
blocking and allowing a real Pi write. A separate clean reference passed
and three mutations failed. No reviewed project code ran. All policies
cost $0 and $0 per correct decision, with no provider latency or cutoffs.

From the repository root, use Node 24, Git, the installed Pi file tools
and disposable temporary storage. The first two commands need no network.
The full replay uses `gh api` for 16 public texts and checks their digests
and all decisions against the saved result.

```sh
study=research/interventions/revision-hunks
node "$study/check.mjs"
node "$study/analyze.mjs"
node "$study/analyze.mjs" --replay
```
