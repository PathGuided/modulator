# Can a builder see a failed check through a successful tail?

## Evidence and transfer gate

In the [public PG17 traces](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) three commands at turns 486–487 of the combined profiled stream ended in `2>&1 | tail -80`. All three returned success despite visible error text. This is one repair session, including commands for both the backend and preprocessor. We cannot infer the exact process codes from those logs or conclude that the builder believed the checks passed.

- **Mechanism.** Treat a pipeline as several sensors. Bash exposes [individual exit values](https://www.gnu.org/software/bash/manual/html_node/Bash-Variables.html#index-PIPESTATUS). The harness already warns against pipes at startup and recognises masked checks in `src/shell-command.mjs`. At the fresh Bash boundary in `src/harness/bash.mjs`, capture the two values immediately after a simple test command piped to tail. In `src/harness/session.mjs` append the pair beside the existing shell status. Leave the shell exit, check credit, truncation and finish permissions alone. An empty or ambiguous observation earns no credit. Even a plausible observation from a child-writable descriptor is advisory only.
- **Trigger.** Restrict this prototype to one literal verification invocation with a fixed suffix, no other shell syntax. Match its entire command against an allowlist and execute fixed host strings exclusively. Compare stock, an explicit label that the producer status is unknown, and the measured codes. The label controls for simply drawing attention to the pipe. No new action on the user's behalf.
- **Transfer.** Replay two initial Pi reads, two edits across related configuration files and a filtered project check. A real Node process validates resolved policy across customer overrides. Its last lines concern other customers. Builders can inspect, change and verify until they finish. Compare a missed override with a clean change. This concentrates on the decision after a masked check. It excludes the prevalence of pipelines and the production finish gate.
- **Prediction and harm.** Seeing a nonzero code may prompt investigation and repair when the final lines are green. A zero might dissuade builders from running a qualifying check. Track subsequent unpiped checks separately. Grade the complete final configuration independently of the observed check. Confirm both references and reject at least three plausible regressions before freezing the schedule. No change to runtime defaults.

## [Calibration results](trials/calibration/result.json)

**Hold both routes.** Both already repaired the stale override in stock and preserved the clean migration. The [registered rule](trials/calibration/plan.json) required room for a gain and a win over the unknown-status label. No further trial on these tasks.

| Model | Status shown | P/F/I/C | Unfiltered checks | Builds with a final passing check | Turns | Input / output tokens | USD | USD/pass | ms |
| --- | --- | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| DeepSeek | Stock | 2/0/0/0 | 0 | 0 | 6 | 14,201 / 625 | .000428 | .000214 | 9,116 |
| DeepSeek | Unknown | 2/0/0/0 | 3 | 2 | 6 | 14,365 / 489 | .000194 | .000097 | 8,578 |
| DeepSeek | Measured | 2/0/0/0 | 2 | 1 | 6 | 14,415 / 432 | .000170 | .000085 | 7,633 |
| Mistral | Stock | 2/0/0/0 | 2 | 2 | 6 | 12,733 / 1,160 | .000570 | .000285 | 7,667 |
| Mistral | Unknown | 2/0/0/0 | 3 | 2 | 6 | 11,665 / 476 | .000339 | .000169 | 4,266 |
| Mistral | Measured | 2/0/0/0 | 3 | 2 | 6 | 11,689 / 432 | .000439 | .000219 | 4,749 |

Only two distinct tasks, one attempt per cell. Across 36 billed responses the spend was $0.002138600788. Differences in cache use, output lengths and request order could explain price differences. No cost claim follows from this calibration.

Both configurations produced the same last 25 lines. Only the full relay check reported a failing account. The measured arm surfaced producer code 1 on relay and 0 on archive. DeepSeek with measured status skipped the standalone check on archive. Mistral got a passing check on relay with just one unfiltered call in stock. Check counts exclude the scripted pipe. The result arrays follow task order. Errors include failed checks and tool rejections.

The original measured pipeline ran without the registered 120-second
process guard. Those runs completed in seconds. The recorded results
stand. Reruns now use the same 120-second guard for every fixed check
and abort on timeout before reporting any status.

## Reproduce

Use Node 24, Bash and Pi 1.10.0. Run these commands from the repository root.

```sh
study=research/interventions/pipeline-status
node "$study/check.mjs"
node "$study/analyze.mjs"
```

For a billed rerun set `OPENROUTER_API_KEY` and supply `calibration` and a fresh private JSONL path outside the checkout to `node "$study/run.mjs"`. Pass the path alone to the analyzer to reconstruct the totals. The prototype invokes the literal pipeline once in the measured arm using a separate descriptor. All arms use the stock Bash runner. A production version would need descriptor validation and independent trust checks before broadening the command grammar. No generated commands or code execute. The project check and independent JSON grader use parsed objects, so duplicate keys follow Node's last-value semantics.
