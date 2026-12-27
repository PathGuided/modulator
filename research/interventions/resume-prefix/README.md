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

## Billing question

The binding screen motivates a narrower calibration on fresh histories where Git status and worktree stay fixed. A real change to an observation must still reach the builder. Limit this question to whether the same shell binding at the same production integration point results in additional reported cached input. The previous hold stands.

Send two successive projected contexts per history from the active harness, using separate service inventories for the uninterrupted control and continuation. Record the second request's reported cached input as a fraction of the preceding request's total prompt. The alternative binding could reduce input charges even with unchanged task results. A different serving worker, long prefix block size or immediate eviction could erase all gains. One history per condition cannot estimate prevalence. The warm-up and later request are replays. Do not feed model responses back into the harness or act on them.

### Advance DeepSeek to replication and hold Mistral

On the one clean continuation, DeepSeek reported 3,712 cached input tokens with the shell binding and zero with stock. The resumed request cost $0.000025816 instead of $0.000224706, 88.5% less, with 78 versus 74 output tokens. Both uninterrupted controls reported 3,712 cached tokens. Estimated resumed input alone fell from $0.000208455 to $0.000008695 using the registered rates.

Mistral reported zero cached tokens everywhere, including the uninterrupted control. Its resumed requests each cost $0.000132024. This does not identify why cache misses occurred. The serving token counts differed across catalogs despite a fixed wire structure.

| Model | Path | Cache P/F/I/C | Cached on relay / billing | Seconds | USD | USD/cache pass |
|---|---|---|---|---:|---:|---:|
| DeepSeek | Stock | 1/1/0/0 | 3,712 / 0 | 8.962 | 0.000693510 | 0.000693510 |
| DeepSeek | Local | 2/0/0/0 | 3,712 / 3,712 | 9.354 | 0.000496432 | 0.000248216 |
| Mistral | Stock | 0/2/0/0 | 0 / 0 | 4.543 | 0.000565224 | — |
| Mistral | Local | 0/2/0/0 | 0 / 0 | 4.477 | 0.000593064 | — |

One uninterrupted relay and one resumed billing history per arm. A pass means at least 60% of the first prompt token count appeared as cached input on the next request. Times and charges include all four requests per row. The 16 requests cost $0.00234823. Scripted next actions deliberately exclude response variation from the replayed context. This tests cache reuse with immediate requests, leaving actual delays, agent behavior and full build costs open.

From the repository root with D set as above, verify receipts.sha256 within the study directory. Run preflight.mjs for paired request and scorer checks, then billing.mjs without arguments for the saved measurements. Use --measure with a new external path and OPENROUTER_API_KEY only for a paid rerun. Use --score with a private ledger to reconstruct measurements.

## Replication design

Test the DeepSeek signal on new resumed histories in a different service. The trigger and binding stay unchanged. Keep the same task and tools within each pair. Vary the preceding request length, a short pause, extra files, and whether the working tree was already dirty. Include a clean-to-dirty transition and an uninterrupted control. Keep Git observations, including real changes, intact. Hold if the effect disappears under mixed order or if the resumed input estimate improves without a meaningful saving on total resumed charges. These are still synthetic projected prompts. The pilot and replication have separate denominators.

### DeepSeek replicated on six stable continuations

All six stable continuations moved from a miss to a hit. Every second request became cheaper. Aggregate second-request spend fell 89.7% and spend including the preceding requests fell 44.7%. The three already-dirty worktrees benefited alongside the three clean ones. On changed, the real Git update remained in the system message and neither arm qualified. Both uninterrupted controls qualified.

| Stable cases only | Cache P/F/I/C | Cached / input | Output | Second USD | Estimated input USD | Both requests USD | Second seconds |
|---|---|---:|---:|---:|---:|---:|---:|
| Stock | 0/6/0/0 | 0 / 20,735 | 234 | 0.001189738 | 0.001138352 | 0.002395177 | 10.40 |
| Local | 6/0/0/0 | 19,840 / 20,729 | 234 | 0.000121977 | 0.000070630 | 0.001325550 | 7.02 |

Including both controls, stock recorded 1/7/0/0 at $0.002970553 per cache pass. Local recorded 7/1/0/0 at $0.000272188 per cache pass. Provider time was 24.89 and 21.25 seconds respectively, excluding programmed waits. These 32 requests cost $0.004875871. No first request in this replication reported any cached tokens. The cache criterion concerns the second request only. No count here measures completed builds.

The histories use different rates and prompt sizes in a shared service template. They use a scripted next action and either no deliberate pause or two seconds. Alternating first arm across histories limits order effects. This establishes a billing effect under these conditions. Advance to delayed sessions with autonomous repairs and check shell compatibility before any default. Do not extrapolate the percentage to total build cost.

The replication uses replica.sha256, pre-replica.mjs and replica.mjs with the same commands as the billing pilot. The ordered measurements follow task groups by first appearance in the frozen schedule. Within groups alternate stock first, then local first, starting with stock. The first mock run received a termination signal before any provider request. A fresh mock completed the full schedule before the one paid run.
