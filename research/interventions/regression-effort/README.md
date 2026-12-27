# Does a newly broken test justify one higher-effort turn?

[Phase control](../phase-adaptive-reasoning-controller/README.md) and [cumulative surprise](../blackbox-sprt-effort-escalator/README.md) react to broad activity or errors. A failing suite alone cannot distinguish an unfinished repair from one that undoes another requirement. The [sequential verification histories](https://github.com/PathGuided/modulator/pull/682) exposed reversals after later repairs. Test whether a specific reversal justifies additional reasoning.

## Transfer gate

1. Use feedback control in [runSession](../../../src/harness/session.mjs). Compare the two latest complete flat TAP reports from the same command across a successful edit. Use high effort on the next request only when one passing test goes red while a different failing test goes green. Reset to low immediately. Restrict to DeepSeek builds at the inherited [low floor](../../../src/config/family-policy.mjs). Keep explicit preferences untouched in any deployment.
2. Use command, successful tool results, TAP version, plan and unique test identities only. Reject missing, skipped, duplicate, inconsistent or incomplete evidence. Compare static low, one high request on a failing check after the edit, and one high request on a reversal. Keep all messages and tools constant. An unusual test name or a flaky check can make this signal unreliable.
3. Seed two checks around a real edit in a multi-file service. Hand control to a live builder to repair both manifests, run tests and finish. Include an unfinished migration with no regression. Hold discovery at low and vary the next request only. The broader arm already represents escalation on the shared failure. Omit a full-session high arm because that would also vary later calls.
4. Check complete and broken configurations and corrupted TAP histories. Calibrate detection on separate histories before registration. Measure accepted builds, actual reasoning tokens, charges, turns and elapsed time. Extra reasoning may waste money or lead to needless changes. An acceptance ceiling is inconclusive on improvement.

## Hold on DeepSeek V4.1 Flash

Hold on DeepSeek. Reversal scored PP against PF for static low and broad escalation. All six final configurations were correct. The only extra pass over stock came on freight, where both used low throughout. Keep inherited low. Do not credit identical effort schedules with a treatment effect.

| Task | Policy | First effort | Calls | First reasoning tokens | Total reasoning tokens | Seconds | USD | Mark |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| Returns | Stock | Low | 4 | 55 | 77 | 12.510 | 0.0002124 | P |
| Returns | Reversal | High | 4 | 141 | 158 | 9.474 | 0.0004600 | P |
| Returns | Any remaining failure | High | 7 | 94 | 165 | 14.182 | 0.0003053 | P |
| Freight | Stock | Low | 6 | 12 | 113 | 6.465 | 0.0001728 | F |
| Freight | Reversal | Low | 3 | 12 | 12 | 8.494 | 0.0001210 | P |
| Freight | Any remaining failure | High | 6 | 12 | 112 | 7.147 | 0.0004137 | F |

Four scripted turns read the files, run the suite, write a migration and rerun the suite. Returns fixed one test and broke another. All three builders passed, including stock, so the high request rescued no failure. Freight fixed two tests and left one failing. Both stock and broad escalation reached the five-command refusal guard before checking the finished files. Reversal completed verification without refusals. The two low schedules had the same initial request. The separate runs diverged despite zero temperature.

[The six builds](trials/pilot/result.json) used 30 live calls and cost $0.001685238948. Cost per accepted build was $0.0003852 for stock, $0.0002905 for reversal and $0.0007190 for broad escalation. These ratios depend on the two refusal stops. No invalid replies or length cutoffs occurred. Timing includes harness work under variable host load. The calibration measured two scripted fallback-only repairs, one sufficient and one insufficient. Live configuration accuracy reached a ceiling. A small restricted command list and one service template limit generalization.

## Reproduce from the repository root

Use Node 24.9, Pi 1.10.0 and an external TMPDIR. The checks cover malformed test streams, changed commands, missing edits, group and fallback mutations, and resetting effort after one request.

```sh
D=research/interventions/regression-effort
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/score.mjs"
```

For a paid rerun supply OPENROUTER_API_KEY in a clean environment and give run.mjs a fresh private ledger path outside the repository. Score that ledger with score.mjs to check each route, effort level, charge and final grade.
