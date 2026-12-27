# Can a reviewer see a local change that disappeared?

**Observation.** Six incorrect builds in the [resumed file study](https://github.com/PathGuided/modulator/pull/634) restored an earlier value and passed smoke. A scripted reviewer passed every case. That leaves a separate question about real reviewers. The [self-review prompt](../../../src/harness/review.mjs) asks for the change against HEAD. A restored line can disappear from this comparison altogether.

**Transfer.** [Git compares different snapshots](https://git-scm.com/docs/git-diff). Like a paired before-and-after measurement, the choice of starting state determines which changes can be observed. Construct review pairs with identical requests, commits, final files, smoke outcomes and builder reports. Only the starting worktree differs. When that state changes what counts as a correct answer, no inspection of the delivered tree alone can reliably separate the pair.

**Mechanism.** At build entry in `src/harness/session.mjs`, record the path and position of bounded one-line replacements already present in tracked text. At the start of `reviewRunner`, tell the isolated reviewer which of those lines are back at HEAD. Limit inspection to equal-length files with no insertion or deletion hunks. Provide no old file text, expected answers, new tools or verdicts. Keep the exact user request, report, ordinary HEAD diff, review contract and tools unchanged. Compare stock against this record in a real review loop. A list of dirty paths alone cannot distinguish our matched pairs.

**Prediction and harm.** A reviewer might now catch a lost setting. A requested restoration has the same observable transition, so an unconditional block could spoil a correct patch. Include explicit restorations, correct preservation and changes superseded by a new value. Require a concrete blocking finding at the affected file and line to count a detection. This is a test of review accuracy. A review finding does not demonstrate a repaired build.

## Results

**Hold both routes.** In [calibration](trials/pilot/result.json) both ordinary reviewers approved both submissions. DeepSeek still did so with the record. Mistral caught the lost limit and approved the requested restoration. Only Mistral qualified for a [fresh comparison](trials/panel/result.json).

Each reviewer inspected the diff and made four native reads per submission. Each matched pair had the same model-visible starting request in stock and the same files at review. All eight stock verdicts approved the work. With the record, the original grader credited three of the four losses as detected. The reviewer also blocked two requested resets. Paper was the only pair credited with two correct decisions.

The original grader accepted a field name anywhere inside a word. For example, “think” contains the paper setting `ink`. The raw findings were not retained, so we cannot verify that hit. If it were a false positive, the panel score would fall from 5/8 to 4/8, tying stock and meeting the retirement rule. The table preserves the recorded marks. Future runs require a complete identifier.

| Mistral pair | Correct decision on reset | Correct decision on lost setting |
| --- | --- | --- |
| Paper | Yes | Yes |
| Jobs | No | Yes |
| Screen | No | Yes |
| Rate | Yes | No |

The two false alarms were on cases with a reset on line three next to a protected field on line two. The records provided a location without the field name. These results do not identify the cause of the errors.

| Route and stage | Ordinary | With record | Total USD | Total reviewer turns |
| --- | ---: | ---: | ---: | ---: |
| DeepSeek calibration | 1/2 | 1/2 | .001646 | 19 |
| Mistral calibration | 1/2 | 2/2 | .002064 | 19 |
| Mistral matched panel | 4/8 | 5/8 | .005816 | 69 |

There were no invalid responses or cutoffs. No repeated submissions are pooled with calibration. The panel has four distinct tasks and eight histories. Four matched pairs cannot establish generality. Ordinary review cannot reliably distinguish the unseen starting states. Repeated calls may still vary. A clean verdict means approval of the resulting work. A block counts as correct only if the recorded finding meets the rubric. No raw review text is retained.

## Reproduction

From this directory run `node score.mjs` and `node score.mjs --panel` to check the saved decisions offline. An optional private checkpoint path verifies the ordered billing and provider records. Run `node check.mjs` and `node check.mjs --panel` with project dependencies, Git and Pi 1.10.0 to exercise scripted approvals and findings. The checks compare the two delivered snapshots, run smoke, reject misplaced and incomplete findings and verify abstention on other changes and insertions.

The live reviews used the active harness at 0824309f, constrained to native project reads and five fixed shell commands. The harness received a fixed report in the same format as self-review. The record followed that report in the task. Live use requires a new private checkpoint outside the checkout and `OPENROUTER_API_KEY`. Use `node run.mjs <checkpoint>` for calibration and add `--panel` for the paired study. No default session time or turn limit. The comparison excludes staged conflicts, line moves and larger mixed changes. No claim about who caused a reversal.
