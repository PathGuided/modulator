# Can a repair agent locate a lost setting in the index without a saved copy?

[Resumed builders](https://github.com/PathGuided/modulator/pull/641) can overwrite a local setting. [Reviewers](https://github.com/PathGuided/modulator/pull/646) can receive a position without the previous value. A [visible line quote](https://github.com/PathGuided/modulator/pull/660) can establish what was seen, while a [separate repair study](https://github.com/PathGuided/modulator/pull/668) supplies the previous line. The open question here is whether a tracked index location alone can reliably point to the lost setting when its original text was never saved by the harness.

## Transfer gate

- **Hook.** In [runSession](../../../src/harness/session.mjs), fingerprint dirty positions once at build entry. At the first repair request after a blocking finding, check the current file and stage-zero blob. Offer only an index path and line number. No value, hash, authorship claim or restoration instruction enters the cue.
- **Signal.** Use one host-authorized tracked root file, the original HEAD, literal path, entry fingerprints and finding coordinates. Reject conflicts, missing or moved paths, changed HEAD, unsafe files and oversize data. The detector knows nothing about configuration keys, sections or SQL.
- **Transfer.** Borrow the validation step from optimistic concurrency control. A whole-file fingerprint may reject useful partial staging. A line fingerprint might locate identical bytes attached to the wrong setting. Compare both with adjacent lines and a prefix checkpoint. Recreate Git histories in multi-file projects where a companion consumer changes too.
- **Falsification.** A location is useful only when the staged line holds the exact lost bytes for the same logical setting and the current finding points to that setting restored to HEAD. Use an independent fixture parser and grade exact position, abstention and false cues. Verify calibration references and mutations before registration. This measures the support for a location, independent of whether the user actually wants restoration.

## Calibration and controls

The direct cue was right in one of two separate environment-file histories. It pointed to a different staged value in the other. The grader accepted correct location and abstention and rejected five mistakes, including the right path with the wrong line and a cue leaking a value. A separate native Pi two-file JSON migration reached the first repair request of active `runSession` after a scripted rejection. The staged file still matched the entry exactly. The adjacent migration made a strict worktree check abstain. Restaging immediately invalidated the earlier location. The four-turn script stops after this probe. It neither sends the location nor measures a completed repair.

The proposed cue has a narrow scope. A trusted host selects one root-level regular tracked file. Input is bounded at 8 KiB of LF-terminated UTF-8 per file. The host fingerprints the first eight nonempty line substitutions against an unchanged HEAD, requiring stable line count on entry. It retains a fresh key, keyed fingerprints, entry coordinates, file and revision metadata in memory. It never saves pre-build text. The detector reads blobs and worktree bytes transiently. The synthetic fixture and independent grader keep their own references. Neither hashes nor before images belong in a model request or a durable run record.

At repair, every policy requires a blocking finding at a recorded position, the same HEAD, a current line equal to its HEAD line and a readable stage-zero regular blob at that path. The direct policy suggests the same nonempty position if it differs. Index equality checks the entire staged file against entry. The strict file policy also requires the current file to match entry after substituting the staged line. Three alternatives search the index for a unique prior line. Two of them also compare the immediate neighbors or the entire preceding prefix in both the index and the current file against the entry. The output is only a stage-zero path and a one-based line.

## Results

**Retire the adjacent-line cue.** In 36 histories the independent grader found 16 useful index locations. Matching one neighbor on either side of the lost line returned eight of them. All six wrong locations held the exact prior line bytes. Four referred to another setting in the index. In two, the staged file matched the original file completely but the current finding now referred to a different setting.

| Policy | Useful locations out of 16 | Wrong cues | Wrong bytes among wrong cues | Abstentions out of 36 | Correct decisions out of 36 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct position | 12 | 12 | 8 | 12 | 22 |
| Staged file equality | 8 | 2 | 0 | 26 | 26 |
| Staged and masked current file equality | 4 | 0 | 0 | 32 | 24 |
| Unique line | 12 | 6 | 0 | 18 | 26 |
| Line and neighbors | 8 | 6 | 0 | 22 | 22 |
| Line and prefix | 8 | 2 | 0 | 26 | 26 |

A correct decision includes silence where no usable location exists. An incorrect location on an otherwise recoverable task counts once as a wrong cue. The direct cue pointed to a wrong line on two shifted patches. A unique exact line could find the shift but abstained when the same bytes occurred twice. The prefix policy avoided all three INI scope mistakes because the section precedes the key. It still made two SQL mistakes where the selecting predicate followed the assignment. Full staged and masked current file equality was the only tested policy without a wrong cue. It missed twelve useful locations, including both adjacent migrations.

The first fifteen scenarios each ran in two formats. Six further histories exercised a renamed path with a replacement at its old name, a three-stage conflict, an unborn HEAD, an unrelated new commit, a symlink and an oversized staged blob. All policies abstained on all six. A zero-error result on this challenge set does not guarantee safety elsewhere. The fixtures deliberately overrepresent ambiguity, and matching tasks across languages share a construction.

## Partial staging and limits

The first run stopped at a fixture assertion that assumed entry capture always succeeded. The extra unstaged line in the partial histories correctly violated the registered line-count restriction. We fixed the assertion to require a missing capture there, kept the tasks and policies unchanged, and reran the entire panel. All policies missed both locations. In a separate post-score check, an unstaged edit to an earlier comment kept the line count fixed. The neighbor check located both targets while whole-file equality abstained.

The narrower supported claim is that an authorized stage-zero location held the same line bytes **when probed**. A later lookup needs a fresh check. The late-staging cases also show that matching bytes do not establish who staged the value or when. Determining the intended setting needs independent ownership evidence. Even the right location gives no reason to undo a requested reset.

This screen assumes a trusted, stable checkout during each probe, standard Git environment, regular 100644 blobs, no external writers within a probe and one authorized top-level path. It does not authorize reading another file or sending its contents to a model. The host reads complete bounded files transiently. A later whole-file Git read could expose unrelated settings. No model behavior, monetary savings or natural frequency was measured.

## Reproduce

Run from the repository root with installed Pi dependencies, Node 24.9, Git, symlink support and a writable temporary directory. Only the repair calibration uses the active harness. The scored panel shares each real Git state across all six policies. The [plan](trials/locations/plan.json) fixes case order. The [scorecard](trials/locations/result.json) records task identifiers and aggregate decisions without file contents or fingerprints.

```sh
d=research/interventions/index-cue
node "$d/check.mjs"
node "$d/repair.mjs"
node "$d/analyze.mjs"
```
