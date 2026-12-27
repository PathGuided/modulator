# Can a second write erase a change the builder never saw?

1. **Failure.** [Interrupted delivery](https://github.com/PathGuided/modulator/pull/624) found 12 changed files in cancelled batches. Only one name remained in the resumed requests. [The earlier read study](https://github.com/PathGuided/modulator/pull/629) required a retained read. It also found an actual builder undoing a change through a later edit. Here the builder never read the target before cancellation. Test whether a second native write can erase a successful earlier mutation. No assertion about the frequency of those proposals.
2. **Transferred idea.** [Monotonicity in distributed systems](https://arxiv.org/abs/1901.01930) suggests separating additive changes from ones that retract known facts. Treat each existing JSON object field as a constraint on a replacement, with arrays treated as whole values. This analogy cannot determine permission. A removal may be precisely what the user requested.
3. **Mechanism.** [readEvents](../../../src/harness/saved-session.mjs) validates the full event history before pruning events outside retained turns. Take only successful native edit and write path names in a final cancelled turn beyond the retained conversation. Never restore a result, use logged contents, open a logged path or replay a call. At the existing native file dispatch in [runFileCall](../../../src/harness/session.mjs), after validating a requested replacement, test whether its current target has that name. For a small regular JSON object with no matching full read in the delivered context, ask the builder to reread before allowing a replacement that removes or changes any currently stored value. Permit additive changes. A successful read in this very batch has yet to reach the builder. Compare stock, an extra check for every unread existing target, one that permits additive changes on every unread file and one for every differing write to a matching path. Only interrupted-path policies use the extra signal.
4. **Benefit and risk.** This could prevent destructive writes before a resumed builder inspects an unexpected configuration. Intentional overrides, legitimate array extensions, owner changes and renamed fields can be blocked. Failed or partial writes and later edits can escape. Test the actual file mutation and independent field transitions, including legitimate replacements. Hold submitted actions fixed in real Pi sessions. A refusal is useful only if a later builder can recover. Never infer builder success from the screen.

Use fresh, synthetic multi-file workspaces only. A one-time direct reproduction should establish whether the second write succeeds and whether raw events alone distinguish the cancelled turn. Require a separate two-case calibration with one stock miss and one valid submission. Mutation check the grader against a lost field, collateral change, wrongful refusal, wrong proposal, and a false error after a write. Freeze before scoring. No model or production changes.

## First screen • hold

The [stock reproduction](check.mjs) created a configuration with a locale and a limit. Pi completed the write. A cancelled read left only the user request in the saved conversation. The proposed limit increase on resume succeeded and erased the locale. No read or earlier path name was visible to the resumed builder.

[Registered comparison](trials/replacements/plan.json) • [scores](trials/replacements/result.json)

| Rule | Correct first decisions / 19 | Losses prevented / 9 | Valid submissions refused / 10 |
| --- | ---: | ---: | ---: |
| Stock | 10 | 0 | 0 |
| Require a read for every differing replacement | 10 | 9 | 9 |
| Permit additive changes everywhere | 12 | 8 | 6 |
| Require a read only on cancelled paths | 12 | 8 | 6 |
| Permit additions on cancelled paths, ignore other paths | 14 | 7 | 3 |

The last rule missed a retired key being added back and a destructive change to an unrelated file. It refused a requested reset and a valid array extension. The **third wrong refusal** came after a successful separate read. [The harness](../../../src/harness/session.mjs) appends status to the last tool result of the turn. Requiring exactly one block rejected the full file followed by that status. This missed the registered two-refusal ceiling and delivered-read criterion.

## Follow-up gate for identifying a delivered read

1. **Observation.** A subsequent full read can be ineffective solely because it came last. A matched pair with the target first or last should isolate this difference.
2. **Mechanism.** Treat a read as a version check. Match a successful unrestricted read by path and call ID in the actual model request. Require equality of the first text block and current bytes. A separate status block contributes no file evidence.
3. **Comparison.** Keep the cancellation signal and additive exception fixed. Contrast the original single-block rule, accepting any delivered target read regardless of freshness or range, and checking the exact first block. Keep stock. Simulate a second operator update after a delivered read. Test failed, partial, unrelated and same-turn reads.
4. **Risk.** Even a real read cannot prove the builder used it. Include a destructive replacement after a full read plus intentional overrides. Check two disjoint read orders before registration and reuse the independently tested mutation grader. Judge the refresh rule separately. Leave the first result intact.

## Follow-up • advance read recognition only

[Registered comparison](trials/refresh/plan.json) • [scores](trials/refresh/result.json)

Nine fresh histories used the same settings and proposed the same shipping delay and tier. The first three requested both changes. Six requested only the shipping delay. The target read result contained **one text block when read first and two when read last or alone**. The second block contained only harness status.

| Rule | Correct decisions / 9 | Losses prevented / 6 | Valid submissions refused / 3 |
| --- | ---: | ---: | ---: |
| Stock | 3 | 0 | 0 |
| Original single block | 7 | 6 | 2 |
| Any successful delivered read of this file | 6 | 3 | 0 |
| Full read with exact first block | 8 | 5 | 0 |

The exact first block prevented the wrong allowances on a partial read and a later operator update. Compared with the single-block rule it made two helpful changes and **one harmful change**. In the solo and ignored-read histories the builder had the same file bytes and proposed exactly the same replacement. Only the solo task asked for the tier change. Granting a write after a read allowed both. For example, the tier started at 8, the proposal set it to 2 and the file had been fully read. The original rule prevented that loss only by rejecting a genuine read. An observation cannot establish intent.

Use first-block equality for recognizing reads in controlled studies. The guard remains experimental. Before considering deployment, observe whether real builders generate destructive proposals, recover after a refusal and preserve the target through later edits. A path notice alone could be enough. Keep read-only, array, rollback and operator-update controls. Never combine the two denominators.

## Boundaries and reproduction

[Host](host.mjs) uses real Pi file tools, a scripted cancellation on the following read and real active save and continue calls. It checks the restored history against the parsed raw session, verifies that the pending write never ran and checks the first continued request for the target name. The cancelled fixtures deliberately omit that name from the generic task to measure visibility. Builders were scripted throughout. The fixtures test host decisions and file transitions. The task text omits file discovery and the exact values of site defaults. Expected values come from the scripted scenario. A builder study would need a discoverable target and complete instructions. Each policy receives the same proposed bytes and starts from the same user files. There were 19 saved prefixes with 95 continuations in the first trial and nine with 36 continuations in the second.

[Guard](protect.mjs) uses a validated saved event as a reason to pause a write only. A raw log cannot authorize a file operation. The host supplies the currently requested path and current bytes in these trusted flat fixtures. The check is limited to small regular JSON objects (8 KiB), simple root paths, unique keys, safe values and no races. A production version would need safe bounded reads of authorized paths, session integrity, protection against filesystem races and handling for aliases and ambiguous JSON. It cannot catch partial mutations with error results, edits in place of writes, process death or a later continuation after the raw tail is gone. No production code changed.

[Cases and grader](cases.mjs) measure exact file trees independently of tool results. Each result has one character per task in plan order. A `1` in `refused` records the guard's actual tool error. In `changed` it means the designated field changed presence or value on disk. A requested change can be correct. In the second trial `blocks` counts delivered read blocks for the target, including a failed read. Calibration and the discovery replay are separate.

Run from this directory with Node 24, repository dependencies, local Git, Pi 1.10.0 and a disposable temporary directory outside the checkout. No remote calls. Drop `--replay` to validate the stored marks without repeating the scripted sessions.

```sh
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node check.mjs
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node analyze.mjs --replay
env -i PATH="$PATH" TMPDIR="$TMPDIR" npm_config_offline=true GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null node observe.mjs --replay
```
