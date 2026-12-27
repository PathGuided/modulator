# Can a resumed builder avoid writing back an obsolete setting?

**Observed failure.** In the [harness](../../../src/harness/session.mjs), an interrupted tool batch can leave successful changes on disk while the unanswered turn is omitted from the saved messages. A resumed builder can still see an earlier version from a retained read. The same discrepancy is possible if a teammate changes a file while the agent is paused. A native full-file write can lose that change. The partial-batch study concerns which paths to flag when a batch is interrupted. Here the signal is independent of the interruption and of the event log.

**Transfer.** [HTTP conditional requests](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1) can prevent lost updates by requiring agreement with a previously seen version. In a coding workspace, the author may already have incorporated a newer value through another tool. Test whether checking the proposed text as well as the changed file avoids needless refusals.

**Runtime mechanism.** At `runFileCall` in `src/harness/session.mjs`, before the first native write of a previously read file on continuation, compare its most recent preserved full read, present contents and the proposed replacement. A guard can return a tool error directing the builder to reread. Do not rewrite the submission, grant check credit, expose new file contents, or infer which actor changed the file. Compare against stock, a refusal on every changed read, and detecting lines that the replacement restores after their removal. This is a check before writing. It cannot close the race with an independent writer.

**Checks and reversals.** Run the real save, load, continue and native write paths on disposable multi-file service checkouts. Use a separate operator update after a complete reading turn. Hold the proposed writes and state fixed across arms. Grade whether each action preserves required changes, allows compatible work and leaves unrelated files alone. Confirm reference edits and reject at least three mutations before registration. An intentionally reverted value, a duplicated line, a deletion or a transcript with only part of a file may defeat the guard. If it works on scripted submissions, test whether actual builders make this error.

A direct probe on `07c0e5c3` retained a full read of a one-key service file, paused, then replaced the operator's new value on resume. The full write succeeded. Reproduce this without cancellation or orphan events. The observer uses only a simple relative path and its last single-block read with no offset or limit. The fixture supplies regular files smaller than 8 KiB. No transcript or Git state is treated as permission to read a new path.

A fourth arm checks field values on JSON objects. For each top-level key changed since the read, test whether the proposed value equals the old value, including absence. This can detect lost additions and removed fields regardless of whitespace. It misses an update to one member of a nested object if another member changed. Deliberate rollbacks resemble stale replacements. A fifth arm walks nested objects, but treats arrays as indivisible. All choices leave unrelated changes alone and return a failed tool result on refusal. Any future implementation would need to recheck after a fresh read reaches the builder.

## Result

Advance to a builder experiment only. The [screen](trials/writes/result.json) ran 130 real save and continue sequences for **26 scripted decisions**. Each arm paused after the initial reading turn. The checkpoint still carried the earlier setting when the builder submitted its first write. These were local, scripted sessions with no provider calls.

| Policy | Correct decisions | Lost updates prevented out of 13 | Valid writes interrupted out of 13 |
|---|---:|---:|---:|
| Stock | 13 | 0 | 0 |
| Any change | 13 | 12 | 12 |
| Removed lines | 14 | 4 | 3 |
| Top-level fields | 17 | 6 | 2 |
| Nested fields | 22 | 11 | 2 |

Six pairs use adjacent revisions of this repository's package manifest as plain data. One submission preserved both revisions. The other dropped the preceding addition. The nested comparison handled all twelve. This construction tests whether the policy recognizes a lost addition. It does not establish that an agent made those mistakes in the original revisions.

The nested rule missed an array extension and a limited read. It challenged explicit instructions to undo a logging change and remove a debug override. A builder could reread and continue after a refusal, but this trial stops at the first write. No rule protects against changes after inspection. The small JSON fixtures exclude large inputs, links, path aliases, duplicate keys and truncated tool output. The guard should stay experimental.

From this directory with repository history, dependencies and Pi 1.10.0 available, run `node check.mjs` for calibration and mutation checks, `node analyze.mjs` for saved decisions and `node analyze.mjs --replay` to repeat the 130 scripted cases. The replay prints one observation per case to standard error.

## Builder calibration

Does a refused stale write actually lead to a successful repair? Continue two paused multi-file release jobs with a newer setting on disk. The first requires preserving the new setting. The second explicitly requests a rollback. The stock model may already choose a safe narrow edit, read again or inspect the diff. Compare ordinary Pi file tools with checking proposed full writes against the last delivered read. A refusal is an ordinary failed tool result. A later read must have reached a model request before it can refresh the view. The guard never modifies a submitted write. Grade the parsed final files and the harness finish, independent of the check output.

Keep a whole-file mismatch control to see whether comparing nested values pays for itself. Use fixed review responses and known commands only. The host, user instructions, current Git diff and initial request stay paired. No interrupted-turn receipt is available in these cases. This tests an independent change during a pause between complete turns.

Both models finished **1/2** stock and **2/2** under each policy in the [calibration](trials/build/result.json). Only DeepSeek had a refusal on the recovered job. Mistral edited without submitting a full write there. The DeepSeek difference justifies a disjoint follow-up. A failed tree comparison does not establish which field changed. No deployment decision follows from the twelve builds.

The first service read was a single block. A final read in a tool batch can carry a separate host status block. This prototype skips such reads, does not canonicalize all path aliases, and can miss a later overwrite. Keep those limits visible in any replication.

## DeepSeek replication

Test the same refusal policies on eight fresh jobs. Each of two schemas has a stale scalar, a key addition or removal, an intentional rollback, and a field superseded with a third value. Hold the original single-block detector fixed. Record independent field states at each tool boundary, including the current bytes before and after rejected writes. Classify previous, intervening, requested third value, other, absent parent and invalid JSON without storing file contents or replies. Count a prevented overwrite only when a proposed stale field was refused and the current value survived that call. Count actual and final stale values separately. Check full tree correctness, fresh passing smoke test and reviewed completion as before.

The expected advantage is preserving unrelated state during regeneration. A narrow edit, independent read or explicit diff inspection may already do that. Deliberate rollbacks test excessive refusal. A third value is the case where a broad refusal can cost more without protecting anything.

The first panel is [incomplete](trials/panel/result.json). The inherited shell allowlist mapped unsupported requests to empty commands. The builder saw a request to supply a nonempty command, without learning why a command was declined. One build had 40 failed Bash results in 46 completed turns. Exclude the entire panel. There were 58 priced responses and one unmatched send. Calibration used the same shell adapter, so its cost and turn differences are unreliable.

## Corrected sandbox

Keep all path and command restrictions. Present the permitted commands in the tool schema and explain a rejected command at the next model request. Never execute an unapproved string or change check credit. Use two disjoint generation tasks for new calibration. Only the originally qualifying DeepSeek route runs here. Test the same guard choices, with field tracking and fresh smoke results, before rerunning a panel. Do not pool the two calibrations.

**Stop here.** In [corrected calibration](trials/corrected/result.json) all three policies scored **1/2**. They passed the requested rollback and failed to preserve the other installation's new alerts setting. On that task every first edit left the intervening field alone, then a second edit on turn four restored its earlier value. Each resulting build passed its visible smoke check. All six builders used native edits exclusively for mutations. Neither full-write check triggered. The field observations establish the reversal but leave its cause open.

The original calibration, interrupted comparison and corrected calibration cost $0.00618503, at least $0.00271728 and $0.00165235 respectively. Do not pool builds or infer natural incidence. These exercises deliberately resume across a local change.

## Builder reproduction

Run `node check-build.mjs`, `node check-panel.mjs` and `node check-corrected.mjs` for scripted references and mutations. Run `node score.mjs` and `node score.mjs --corrected` to verify the saved complete comparisons. A private checkpoint path additionally verifies per-call charges, sequence and routing. No raw events or credentials are needed to check the saved decisions. The interrupted plan has no comparison. The complete trials used the active build harness at revisions `07c0e5c3` and `7e3d7559` respectively.
