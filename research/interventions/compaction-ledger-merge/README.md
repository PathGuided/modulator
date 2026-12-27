# Can a second compaction replace a superseded read?

The [freshness replay](../compaction-read-freshness/README.md) kept both
the old and new limits after a full reread across two compactions. The
[declaration replay](../compaction-declarations/README.md) also showed
that matching visible lines cannot establish whether code still behaves
the same. We can answer a narrower question using the order of observations.
When two long reads cover the same source, which one should the symbol
list display?

## Transfer gate

- **Integration.** In [the harness compactor](../../../src/harness/compaction.mjs),
  carry the entries behind a previous ledger into the next one. Use the
  latest qualifying read and at most six recent failed repairs. Keep
  structured entries separate from provider messages. The harness can
  save this bounded index alongside a session and restore it only when it
  reproduces the visible ledger exactly.
- **Trigger.** A record created by the harness meets another compaction.
  Use only the existing file tool arguments, results, and failed verification
  evidence. The host need not parse an arbitrary path from rendered text,
  reopen a file or ask a model. Keep ordinary steps and protected user text.
- **Controls and harm.** Compare the shipped compactor with the merge on
  identical scripted multi-turn histories. A second look at the same
  source should remove the earlier value. A different module, a disjoint
  read window or a comment edit without a reread must retain its evidence.
  Keep test failures from both rounds within the existing cap. Blanket edit
  invalidation already lost useful guards, so exclude it. Preserve the
  shipped handling of short and failed reads.
- **Oracle.** Measure the final visible ledger for a small multi-file project
  under output pressure. Require the expected declarations and ordered
  failures, with no obsolete or duplicate entries. Before registration,
  exercise the grader on a correct record and faults that keep superseded
  text, erase the sibling or lose previous failures. Calibrate with two
  separate modules. This checks what a builder sees. It cannot measure
  acceptance or establish the current contents of files the builder
  did not reread.

## Results

The [paired replay](trials/repeated-reads/result.json) corrected eight
of twelve histories with zero losses. Stock passed four. The merge passed
all twelve and emitted one ledger per history.

- Seven corrections removed earlier or repeated values after a long
  reread. These included rereading the same page, restoring the original
  file after another compaction, and continuing a saved session.
- The eighth kept the latest six failed repairs across both rounds.
  Stock showed seven because it applied the cap to each ledger separately.
- Both arms passed the failed read, short read, comment edit and disjoint
  page cases. The grader counted declarations and ordered failures across
  blocks. Merely reducing the number of blocks earned no credit.

Across the final ledgers, the character count fell from 5,614 to 3,547.
Each arm cost $0 with zero invalid records and zero cutoffs. The
[registered criteria](trials/repeated-reads/plan.json) support advancing
the harness correction. No inference ran, so there are no model-specific
cost, latency or repair outcomes.

## Scope

Each fixture uses real temporary source files and scripted calls and
shell output. The host identifies a read by the full path argument and
starting line. Another page can retain useful code elsewhere in the file.
Overlapping reads with different starting lines and aliases for the same
file can still disagree. Short reads remain in ordinary historical steps
while only long reads with matching lines replace an excerpt. An edit
by itself cannot prove that a particular excerpt changed.

The harness saves the bounded index separately in the session file and
restores it only when its rendered text matches. Old sessions without
this index keep their existing blocks as history. Budget pressure can
still shorten or omit evidence. The change is specific to headless
harness compaction with file tools.

## Reproduce

Use Node 24 in a checkout with the registered baseline commit available.
The first command runs the calibration, mutation checks and paired replay.
The second grades the saved declaration and failure identities again.

```sh
study=research/interventions/compaction-ledger-merge
node "$study/check.mjs"
node "$study/analyze.mjs"
```
