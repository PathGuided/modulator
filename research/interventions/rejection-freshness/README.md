# Does a factual rejection still have its evidence at finish?

## Transfer gate

1. **Observed risk.** [Multiple outstanding findings](https://github.com/PathGuided/modulator/pull/176) are normal in Pi. The [adapter test](../../../test/pi-adapter.test.mjs) keeps a valid factual rejection while a sibling finding stays open. [Answer processing](../../../src/adapters/pi/pi-hooks.mjs) checks the citation when the builder first sends it. A later repair can delete the quoted code. At acceptance the user sees the original citation marked unverified, with no distinction between current and missing source. [Toulmin](../toulmin-review-rebuttal-snapping/README.md) handles drift on initial submission. This study varies what changes after a valid submission.
2. **Mechanism.** Use optimistic validation, checking a previously accepted citation again at the final user notice in `answerOpenReview`. Compare retaining the existing notice, warning on any intervening edit, repeating the shipped [source check](../../../src/adapters/pi/isolated-review.mjs), and comparing the whole cited line recorded at submission. Use only a local snapshot of the citation, bounded repository reads and current build revision. Keep the user's requirement quotes separate. Keep evidence out of event logs and avoid automatic execution or additional reviewer calls.
3. **Realism.** Exercise active Pi build hooks in fresh Git checkouts, with an edited service, a policy module and a peer output defect. Script an isolated review that questions an existing behavior and identifies the output defect. Submit the policy evidence first, then repair the output, with or without further source changes. Keep the builder actions, operator opt-ins, scoped verification and review budget identical. Evaluate potential annotations on the actual notice. No change to runtime acceptance.
4. **Reversal.** The user should know when a previously cited line no longer supports the rejection. Reformatting or moving intact behavior can cause a false warning. Conversely an unchanged quoted fragment can survive while behavior changes. Use a separate service probe to grade these risks, with a clean reference and at least three mutants. Check two disjoint calibration histories before registration. Any miss or false alarm blocks a recommendation to automatically reopen findings.

## Result

**Hold.** Pi carried all eleven source citations into the final user notices, plus one requirement quote. Four citations no longer passed the same [source check](../../../src/adapters/pi/isolated-review.mjs) that had accepted them. Two of those four accompanied correct behavior. Four other services violated the disputed behavior even though Pi could still locate the cited words.

The [panel](trials/settlement/observations.json) contains twelve scripted histories. The score asks whether a new marker would correctly flag an actual behavior defect. Stock already calls factual rejections unverified. It gives no additional source-change marker.

| Marker policy | Correct decisions | Flags | False alarms | Missed defects |
| --- | ---: | ---: | ---: | ---: |
| Stock | 6/12 | 0 | 0 | 6 |
| Reviewed diff changed | 7/12 | 11 | 5 | 0 |
| Recheck fragment | 6/12 | 4 | 2 | 4 |
| Also recheck original line | 8/12 | 6 | 2 | 2 |

The [whole-line check](policies.mjs) gained four and lost two against stock. The [plan](trials/settlement/plan.json) required three net gains and zero losses. When the original fragment appears on the specified line, this policy submits the full trimmed source line to the same Pi matcher. That matcher permits drift and whitespace normalization and can match inside a larger line.

- The full line caught two defects the short fragment missed. A later condition excluded the exact cap in `negated`. A comment retained the old expression in `decoy`.
- Both rechecks missed `backup`, where a different function now contained the same line, and `constant`, where the caller supplied a smaller limit.
- Both rechecks flagged the valid reversed comparison in `equivalent` and the move to another file in `moved`. The two flags correctly indicated missing text at the original source but would have interrupted correct builds if used as a defect gate.

A future notice could say whether the original citation still matches. Neither matching nor losing the words establishes whether the reviewer was right. Keep this signal out of automatic decisions to reopen findings.

## What ran

At `c6fb1bae` the [driver](replay.mjs) used Pi 1.10.0 native edits, the shipped active build controller and universal pack, Git workspaces and actual Node test output through the Bash hook. The scripted reviewer read the isolated snapshot, disputed the availability rule and asked for an item unit. The builder rejected the first finding and received a refusal for the second. It then repaired the item unit and sometimes changed the rule. One history moved the file externally. The smoke test exercised a small quantity. An independent [service probe](projects.mjs) checked the unit and availability just below, at and above the requested cap after acceptance.

Every scored history received exactly one review. The driver checked that the final notice included the retained evidence and the finding, and that events omitted the submitted citation. All four policies were scored on the same twelve histories and 93 scripted turns. No candidate notice was sent to a user. The estimate concerns when a marker would fire. There was one service template, no model calls, $0 spent, no invalid histories and no cutoffs. The screen cannot establish incidence, user response or model effects.

From the repository root with dependencies, Git, Node 24 and Pi 1.10.0, set `TMPDIR` to writable scratch outside the checkout. Check the two disjoint calibration histories, the clean service and four mutants, then rescore the published observations.

```sh
d=research/interventions/rejection-freshness
node "$d/check.mjs"
node "$d/analyze.mjs"
```

For a fresh replay, `node "$d/collect.mjs"` prints the scratch directory first. Compare the `rows` array in its `observations.json` with the published [observations](trials/settlement/observations.json).
