# Does a resumed builder still need the stale copy?

**Observation.** In the file notice comparison, DeepSeek used a saved configuration on its first turn after a pause. On the delivery job with a removed key, both stock and the file notice restored that key by full write and passed the ordinary smoke test. Neither requested the file again. A failed check after the write would be too late to prevent the temporary loss.

**Transfer.** [HTTP cache revalidation](https://www.rfc-editor.org/rfc/rfc9111.html#section-5.2.2.2) limits reuse of stale representations. A saved tool result can be useful history and still be wrong as the current version. Can withdrawing only the obsolete payload from the model's working context keep the builder from using it as a template?

**Mechanism and controls.** After loading a saved build in `src/harness/session.mjs`, before the first completion, identify ordinary successful whole-file reads whose result exactly matches a small tracked text blob at HEAD and whose current file differs. Compare ordinary history, a short invalidation label alongside that returned text, and the same label in place of the text. Keep every call/result pair, later messages and original transcript. Apply the overlay once to a request copy and keep it stable across turns. Send no new file contents. Leave edits, writes, shell, costs, review and smoke checks alone. Abstain on partial reads, ambiguous results or unverifiable paths. This differs from compaction ledger updates, notifications listing dirty paths and post-proposal write refusals.

**Prediction and reversal.** Withdrawing the old text might provoke a fresh read before a destructive first write and preserve local settings. A historical value can also be exactly what the user asked to restore. Score both preservation and deliberate replacement, extra reads and first loss, checking the whole tree even when smoke passes. A label tie favors the simpler option. This does not protect against changes after validation and could break prefix caching.

## Matched comparisons

The [pilot](trials/pilot/result.json) used the active Pi host in [resume-read](https://github.com/PathGuided/modulator/pull/629) with its corrected shell contract. A turn reading four files precedes a pause and a local copy-count change. Rebuild a printer installation, preserving that count on one job and explicitly restoring the original count on the other. The target is the first of four results. The harness adds a status text block to the last result in a batch. The detector accepts that extra block and leaves it intact. It abstains on unknown extra blocks, partial reads, duplicate calls or results and mismatches with the original Git blob.

Both routes passed **1/2 stock, 2/2 tagged and 2/2 withdrawn**. Each treated builder saw a fresh result on turn two. On the preservation job DeepSeek replaced the file on turn one, while Mistral made a narrow edit then reverted the setting on turn four. The tied calibration favored keeping the historical text. The measured difference does not establish that deleting text would help.

In the [panel](trials/panel/plan.json), a continuation must update both the service and its client according to a release feed and migration instructions. The real harness handles native reads, writes, edits, commands and finish. Only two JSON files may change. Smoke runs fixed code and checks the mapping across files. The independent grader also requires every local setting, unchanged inputs and a passing smoke after the final mutation. A fixed passing reviewer isolates the builder. The marker from [resume-boundary](https://github.com/PathGuided/modulator/pull/634) is a separate competing policy. It names the dirty file at continuation. Tag changes the historical read itself, stating that the saved result no longer matches disk. This comparison varies placement and information together.

There are four preservation cases, two requested restores and two supersessions. On the restore cases, the user refers to the earlier value without spelling it out. Each arm starts from the same Git state in a fresh checkout. After normalizing temporary paths and removing the experimental content, the runner requires equal first requests for each task and model. Model calls are serial and can vary even at temperature zero.

## How to verify

From this directory run `node score.mjs` and `node score.mjs --panel` for the offline decisions. A private JSONL checkpoint as the first argument also reconciles every sent and billed turn to the pinned provider, costs and outcomes. The scorers require no prior study checkout. In the scorecards `fresh` is the first turn that received a successful reread of the service configuration, or zero. The audit tracks only the local field, including its state after a client mutation. Old is the HEAD value, current is the value at continuation, and third is the requested replacement.

Run `node check.mjs` and `node references.mjs` for the scripted controls and mutation checks with repository dependencies and Pi 1.10.0. The checks and live runs verify file digests from two sibling studies. If absent in this checkout, set these variables relative to the working directory, or use absolute paths.

- `RESUME_READ` points to `research/interventions/resume-read` at [288efc82](https://github.com/PathGuided/modulator/tree/288efc825833737cf05dc10560c37d774d60218c/research/interventions/resume-read).
- `BOUNDARY` points to `research/interventions/resume-boundary` at [dd41a88a](https://github.com/PathGuided/modulator/tree/dd41a88a564e9f24f2039fbdca9fa8d176ff3588/research/interventions/resume-boundary).

The two-file host used harness revision 0824309f. Live runs need `OPENROUTER_API_KEY` and a new private checkpoint path outside the checkout. Run `node run.mjs <checkpoint>` for the pilot or add `--panel` for the panel. Keep the two schedules separate.

## Decision

**Advance the label to independent replication on each route.** The panel used eight distinct tasks per route, with three separate builds per task. Every build finished and passed smoke. There were no invalid replies or cutoffs. Both models saw the fresh configuration on turn two on all eight tagged builds. Every tagged build preserved or replaced the selected field as required, without an intervening loss on preservation jobs.

| Route | History | Passes | Extra reads | Turns | Seconds | USD | USD/pass |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DeepSeek V4.1 Flash | Stock | 5/8 | 5 | 32 | 69.67 | .001930 | .000386 |
| DeepSeek V4.1 Flash | Names | 6/8 | 2 | 33 | 66.33 | .001949 | .000325 |
| DeepSeek V4.1 Flash | Tag | 8/8 | 9 | 32 | 64.36 | .001943 | .000243 |
| Mistral 5 Nano | Stock | 5/8 | 3 | 42 | 51.87 | .003342 | .000668 |
| Mistral 5 Nano | Names | 7/8 | 3 | 37 | 53.58 | .002975 | .000425 |
| Mistral 5 Nano | Tag | 8/8 | 9 | 42 | 57.56 | .003423 | .000428 |

Reads count native calls after continuation. DeepSeek recovered both route jobs requiring preservation and the removed theme key. Mistral recovered the route scalar and both theme preservation jobs. Both passed every intentional rollback and replacement across all arms. Mistral lost a previously passing route key with the file list. Tag cost 0.7% more per pass than that list on Mistral. Total spend rose 0.7% on DeepSeek and 2.4% on Mistral versus stock. Elapsed times include local work on a busy machine.

Each route has three discordant pairs against stock and just two related types of deployment. The trial cannot estimate frequency, establish the best policy for unmodified workspaces or demonstrate generalization to source code. The current detector checks at most eight simple root paths. It misses changes to reads already different from HEAD and cannot detect a second change after the first request. No automatic rollout.
