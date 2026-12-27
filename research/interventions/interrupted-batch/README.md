# What survives cancellation between file calls?

An interrupted read batch saves only the user request in [the harness regression](../../../test/harness.test.mjs). A previous write or edit could already have reached disk. Check a fresh multi-file checkout with scripted replies in the live harness before proposing a change.

- In [runCalls and saveSession](../../../src/harness/session.mjs), inspect a successful write and edit followed by a cancelled read. Compare disk, event log, transcript, saved session and the complete first continued model request. Check whether earlier turns survive and whether a normal mixed batch preserves its successful calls.
- Use real native Pi file operations and the existing abort signal. Inject cancellation between tool calls or immediately after a write returns. No inspection of other sessions or real projects. No model or external calls.
- A separate resume note might identify effects that would otherwise be repeated or lost. It must preserve the existing refusal to restore partial batches and grant no check, review or completion credit. A different workspace can have the same HEAD, so any retained fact requires fresh validation.
- This focused reproduction concerns observable state only. It cannot measure how often a model repeats or overwrites anything. No runtime change.

## Transfer gate for the offline comparison

1. **Where is the loss?** The [discovery probe](reproduce.mjs) used real Pi writes and edits in six scripted harness runs. Four cancellations left one or two changed files, no result for those paths in the restored events and no affected path in the first continued request. Both noncancelled controls retained the mixed batch, including an ordinary failed read. A prior read-only turn survived. Inspect `events.jsonl`, `transcript.json` and `session.json` separately. The first contains the results, the second can end at the unanswered assistant turn and the last omits that turn from the retained messages. The session file still contains raw events, which [readEvents](../../../src/harness/saved-session.mjs) prunes past the conversation.
2. **Which mechanism?** Borrow the separation of recovery metadata from committed state in [write-ahead logging](https://www.postgresql.org/docs/current/wal-intro.html). Retain a bounded side record of observed file effects only for interrupted turns. There is no redo or undo. Identify invoked mutations, compare byte fingerprints before and after and recheck on continuation. Keep an error with changed bytes explicitly uncertain. A matching fingerprint establishes byte equality only. The method cannot establish authorship or identify changes made and reverted between observations.
3. **What changes for a builder?** At [runFileCall, runCalls and saveSession](../../../src/harness/session.mjs) observe only invoked native write and edit paths, with no tool arguments, excerpts or check outputs in the side record. Apply the advisory to the first continued request after the ordinary reader validates the saved session. Keep assistant turns, gates, checks, ledger and tool history intact. Compare stock, a generic interruption notice, affected names alone, a snapshot that assumes the last observation still holds and the checked record. Use actual Pi operations and the active harness on fresh temporary Git projects. Simulate an I/O failure after a write and one mid-write. Keep model calls and automatic replay out of this screen.
4. **Benefit and harm.** The builder can see which files need inspection before retrying anything. A stale notice can incorrectly suggest an earlier change remains after an owner restores or replaces a file. Reject unbounded, unsafe or unsupported paths, distinguish an incomplete or uncertain mutation, test multiple paths, read-only interruption, no visible change and completed batches. Do not use advisory state as proof of a pass. No conclusion about builder behavior follows from this screen.

Before registration, calibrate on an interrupted single write and a disjoint read-only interruption. Require stock 1/2. Check the grader against a complete advisory and reject missing names, pending names, stale state, leaked data, invented check credit and an incomplete write presented as acknowledged. Exclude calibration and discovery from the scored projects.

## The first continued request

Eleven of the 15 scripted histories interrupted a batch after one or more files changed. Across those histories, the first resumed requests named only **one of 12 affected files**, from an earlier read showing obsolete bytes. The harness dropped every result from the interrupted turn on restoration. A list of names alone identified all 12 files. **Rechecking added information over a snapshot only in the two deliberately changed workspaces.** One file had returned to its initial bytes. Another had different contents again.

| Additional information in the request | Exact affected path sets on changed histories | Complete status on changed histories | Silent controls | Total added bytes |
| --- | ---: | ---: | ---: | ---: |
| Stock | 0/11 | 0/11 | 4/4 | 0 |
| Generic notice | 0/11 | 0/11 | 4/4 | 847 |
| Names alone | 11/11 | 0/11 | 4/4 | 1,417 |
| Snapshot | 11/11 | 9/11 | 4/4 | 2,051 |
| Rechecked | 11/11 | 11/11 | 4/4 | 2,037 |

The exact status score requires an explicit effect record including paths, current comparison and uncertainty. Stock, the generic notice and names alone can only pass the four silence controls by construction. A model may solve the task with any of those arms. The meaningful comparison for rechecking is the snapshot, which has exactly the same fields. Notes added 166–256 bytes when rechecked. Counts exclude message framing, file reads and side-record storage.

- **Partial and late failures.** Pi returned an error after writing three bytes in one fixture and after writing all bytes in another. Both remained uncertain. Seeing the same bytes again cannot certify a completed operation. A separate cancellation immediately after a successful write kept the acknowledged effect.
- **Silence.** An interrupted read, an identical write, a failed unmatched edit and a complete mixed batch all stayed silent. In the last case both changes were already visible in the retained tool results. Calling the same path twice produced a single entry. Pending writes never ran.
- **Evidence isolation.** A successful fixed `git diff --check` with a printed marker ran before cancellation. The marker and its tool result were absent after resume. The model-only attachment left the preceding request intact. It never entered the saved session or gate logic. This checks preservation of existing isolation at the request boundary. It does not exercise a downstream model's interpretation of a check.

## How to reproduce

Use Node 24, the repository dependencies and a locally installed Pi coding agent (tested with 1.10.0). Ensure the temporary directory is disposable and outside the checkout. From this directory run the following with a clean environment. The runner uses a temporary home, fresh Git projects and fixed scripted replies. It never asks Pi for a model.

```sh
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node check.mjs
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node analyze.mjs
```

[Calibration and seven invalid records](check.mjs) precede the [frozen plan](trials/continuation/plan.json). The [runner](analyze.mjs) verifies the plan hash and reproduces the [results](trials/continuation/result.json). Ordered fields follow the tasks in the plan. `disk` counts changed files immediately after the first session. `log` lists final-batch tool results with errors marked `!`. `raw` and `restored` are the IDs from saved and retained tool-result events respectively. `visible` counts affected path names literally present in the stock request. `names` grades the set in the added record. `bytes` counts added text only.

## Smallest host path to test next

1. In [the harness](../../../src/harness/session.mjs), observe paths after validation, immediately around invoked native writes and edits. Keep the first and last fingerprints per path in the current batch. Discard them on success. On orderly cancellation save the bounded side record separately from messages and events.
2. Bind that record to a trusted session and checkout. Keep [saved-session validation](../../../src/harness/saved-session.mjs) and pruning unchanged. Reject malformed data. Reobserve before the first continued request and add only a transient notice at the model boundary. Do not reconstruct tool results, replay anything or grant verification credit.
3. [The simulation](workspace.mjs) serializes the side record in memory and evaluates all arms on the same active request before the scripted reply. [The observer](effects.mjs) limits records to eight relative paths, 160 characters each and observations to 64 KiB per regular file. Unsupported names or excess paths set an omission flag. Unsupported observations yield unknown status. The actual host would need secure persistence, protection against untrusted session replacement, a bound on repeated reads and stronger safeguards against concurrent directory replacement. The study assumes trusted fixtures, orderly abort and no races during individual observations. Abrupt process death, Bash writes, permissions and metadata-only changes remain outside scope.

Advance only to a controlled builder comparison of stock, names and rechecked status. Measure rereads, duplicate writes and owner changes preserved during repair. These are controlled reproductions in the real host with injected interruptions. They establish neither natural frequency nor an improvement in builds.
