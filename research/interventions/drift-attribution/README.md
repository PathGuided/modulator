# Can Git tell which edit to mention after a sibling check?

## Transfer gate

1. **Failure.** [Interleaved checks](https://github.com/PathGuided/modulator/pull/525) restored lost regression reminders in scripted Pi sessions by remembering edits per suite. It also linked an edit to an unrelated later failure after a sibling check passed. How could Pi preserve a useful lead while avoiding stale associations?
2. **Mechanism.** Borrow snapshot validation from optimistic concurrency control. When a named check regresses, compare the Git revision just after the pending edit with the one at failure. Suppress the filename on a mismatch. [Counterfactual replay](../counterfactual-replay/README.md) suggests an independent way to grade that decision. In a disposable fixture only, check whether restoring the edited file alone clears the same assertion.
3. **Trigger and controls.** The candidate would run beside the repair ledger in `src/adapters/pi/pi-hooks.mjs` before it associates files with failures. Use `captureObservationsForEvent` in `src/adapters/pi/observations.mjs`, which already captures Git on successful edits and recognized tests. Compare unconditional per-suite attribution, path-set equality, full diff identity and always withholding the filename on the same observations. Every arm still reports the regression. Hold the exact command, assertion identity and edit constant. The shipped hook clears its buffer at the sibling check, so rerunning its reminder delivery would repeat the earlier experiment.
4. **Prediction and harm.** A revision digest should catch drift in an already dirty path. An unrelated generated log could suppress a helpful lead. Inputs outside Git could make two opposite restoration outcomes indistinguishable. Test that limitation directly before considering any model trial.

This offline decision concerns one pending edit after an intervening passing command. It does not measure repair quality, justify a rollback or require a model.

## Result

**Retire Git equality as sufficient evidence for a filename.** Across 11 episodes, the digest recovered five decisions and lost two against per-suite attribution. It caught rewrites to both an already dirty file and an existing untracked file. It also withheld useful leads when a report appeared or unrelated notes changed.

| Filename rule | Correct decisions | Wrong leads | Useful leads missed |
| --- | ---: | ---: | ---: |
| Pending edit | 5/11 | 6 | 0 |
| Same paths | 6/11 | 3 | 2 |
| Same Git snapshot | 8/11 | 1 | 2 |
| Always abstain | 6/11 | 0 | 5 |

### Why the ambiguity matters

Two runs start with the same committed files. A price test passes. The agent replaces rounding with flooring, then a separate label check passes. In each run the price test now gets 2 when it expects 3.

- In `stable` the input stays at 2.7. Restoring the old function recovers the original result.
- In `ignored` a local override excluded from Git starts at 3.2 and changes to 2.2 after the sibling check. Both implementations now fail.

The replay compares the entire Git observations, edited path and text, commands, test statuses and normalized case names. They match exactly. The same ambiguity survives adding a generated report to both runs. A deterministic rule using only these signals must miss at least one member of each pair, so it can score at most 9/11 here. Other observations, such as the test's actual inputs, could distinguish them.

When evidence is limited to these signals, Pi can confidently name the regressed assertion. If a wrong lead is unacceptable, withhold the causal claim about the file. A successful restoration in the grader means the earlier implementation would pass under the **current** inputs. It does not establish sole cause or justify reverting work.

## Reproduce

From the repository root with Git and Node 24, point `TMPDIR` at disposable scratch storage. Each episode creates and removes one fixture there.

```sh
d=research/interventions/drift-attribution
node "$d/check.mjs"
node research/trials/paired.mjs schedule "$d/trials/git-snapshot/plan.json"
node "$d/analyze.mjs" --check
```

Calibration matched 1/2 decisions under per-suite attribution. The reference passed and all three mutants failed. The scored episodes each ran three checks around one edit, followed by two grader-only checks with the edit undone and reapplied. All four policies shared those observations. The 44 decisions came from 11 controlled episodes of one fixture, with no invalid runs or session cutoffs. Provider spend was $0. No model behavior, latency benefit or real-world prevalence was measured.
