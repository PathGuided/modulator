# Can a resumed builder keep its request prefix?

The [harness](../../../src/harness/session.mjs) puts the absolute transcript filename near the top of the system message. [Continue](../../../src/cli/harness.mjs) allocates a fresh run directory, although it restores messages for the same project. One changed prefix byte before the task is enough to rule out full byte-for-byte reuse. [A repair study](https://github.com/PathGuided/modulator/pull/724) also showed why a lower bill alone cannot be attributed to a reasoning change when cached input differs.

## Transfer gate

1. Apply late binding from programming languages. Keep the shell expression for the editable transcript fixed in systemPrompt. Bind its value separately at each [runBash](../../../src/harness/bash.mjs) call. This tests a necessary condition for exact prefix reuse. It gives no guarantee about provider caching.
2. Use only the harness's own per-run path and the presence of Bash. Do not change session identity, original messages, task, permissions, worktree, tool schemas or the transcript editor. Never reuse a previous run's file. Compare the existing path, an inherited variable and a shell-local variable removed from the export list before commands run. Use a fresh environment per child process, with no global assignment.
3. Replay active multi-file sessions with native reads, changes and saved-session continuation. Check the actual first resumed request against the last earlier request, then shorten a previous tool result through the advertised location. Verify visibility on the following turn, preservation of the prior transcript and absence of added environment data in an ordinary child program.
4. Expect full reuse when the only changed system field is the run directory. Changes to the task, cwd, tools or instructions should remain visible. An exported path could leak to project subprocesses, a stale binding could edit an old transcript and added shell setup could change command results. Reject both on any new loss of transcript function. Check measured cache receipts separately before claiming a saving.

## Hold for a state-aware follow-up

The local binding preserved the complete projected prefix in seven of eight continuations. The absolute path preserved none. Both uninterrupted controls passed. Every arm edited the correct copy and retained the earlier run and project. The exported version exposed the transcript name to the ordinary child in all ten histories. Drop it.

| Method | Complete prefix | Child received path | Joint P/F/I/C | Shared bytes / total |
|---|---:|---:|---|---:|
| Absolute | 2/10 | 0/10 | 2/8/0/0 | 52,052 / 115,507 |
| Local | 9/10 | 0/10 | 9/1/0/0 | 106,799 / 115,437 |
| Exported | 9/10 | 10/10 | 0/10/0/0 | 106,799 / 115,437 |

In changes, the earlier session edited settings. A follow-up comparison found the first divergent text with the local binding was the real shift from a clean working tree to a dirty one. Keep that information. Every other active continuation matched, including the case with a successful test. Prefix misses do not represent failed builds.

The plan called for six additional matches, no losses, intact transcript and command behavior, a clean child environment and both uninterrupted controls passing. The local arm meets those written conditions. The frozen scorer also required every prefix to match, so its registered output is hold. Preserve that output and test the meaningful state change explicitly before drawing a cache conclusion.

## Reproduce from the repository root

Use Node 24.9, Pi 1.10.0 and Bash with Git history including 70e8804a. The host verifies the session and shell sources by digest. Other imports come from the checkout. The two calibration cases used 64 rows. Stock preserved only the uninterrupted prefix. The local binding passed both and rejected an old location, omitted edit and changed task.

```sh
D=research/interventions/resume-prefix
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/analyze.mjs"
node "$D/analyze.mjs" --replay
```

Replay ten variants of one service in each arm. Observations follow schedule order. Each scripted history has four builder responses. For a fresh ledger, use --measure followed by a new external path. Compare the tool schemas and messages through the last pre-boundary request after applying the existing [wire projection](../review-repair-effort/wire.mjs) and normalizing the temporary path. Pi reconstructs internal usage fields on restore, so raw session objects can differ even for identical projected input. The compact JSON byte count depends on the host version and environment. A long catalog can produce a shorter request because the harness stores large results separately.

There were no model calls or charges. The script checks the environment of a normal child, with no claim of secrecy against an active shell user. Existing variable collisions, shell initialization, quoting by builders, platform coverage and actual provider cache behavior all need separate checks.
