# Can a builder still edit its transcript after resuming?

[DeepSeek reused cached input after a minute](https://github.com/PathGuided/modulator/pull/734) with a stable transcript reference. The original implementation changed ordinary command behavior in [seven shell cases](https://github.com/PathGuided/modulator/pull/733). Requiring a specific first line protected all 15 tested cases, but a scripted editor already knew the line. A builder might omit it or use an obsolete path after resuming. Test that cost of preserving the prefix before considering a runtime change.

## Transfer gate

1. In [systemPrompt](../../../src/harness/session.mjs), advertise a stable quoted shell variable and the exact first line from the shell study. In [runBash](../../../src/harness/bash.mjs), replace that line with a non-exported assignment to the current path. Retain the stock path and execution if the caller supplies the variable, BASH_ENV or SHELLOPTS. Nothing changes in the checkout or the production harness.
2. Use only build role, Bash availability, current run path, caller environment and command text. No context classification. The first line is an explicit request by the builder. Access remains optional during ordinary work. Compare to stock on DeepSeek at low effort, where a billing benefit was observed. Drop unconditional binding after the shell regressions and Mistral after misses on its uninterrupted cache controls.
3. Read a retired inventory and a current manifest during a multi-file service migration. Resume one migration from a saved session and keep the other uninterrupted to check for harms. The user wants the old tool output shortened with a trusted maintenance command and two data changes made using the current manifest. Let the builder issue its own calls. Check whether it edits the active transcript, preserves the prior one and finishes the migration. Grade the prefix before the transcript edit. A successful edit intentionally changes the prefix afterwards.
4. Before registering, check correct reference migrations, stale output, a missing companion edit, a lost override, edits to the original transcript and a request that never sees the edit. Compare the first resumed request, first editor attempt, eventual edit, final files, turns and entire bill. This is a deliberate test of an advertised capability. It cannot estimate how often builders choose to edit transcripts or the net savings in ordinary sessions.

## Hold on DeepSeek

Hold for DeepSeek. Both arms scored FF. The explicit reference preserved the resumed prefix, but only the uninterrupted stock build applied the edit. All four runs stopped after unsupported commands. Keep the absolute path. The restricted command surface prevents a general conclusion about editor usability.

| Migration | Reference | Prefix retained | Editor attempts | Applied | Refused commands | Calls | Seconds | USD |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| Shipping | Stock | Yes | 1 | Yes | 3 | 7 | 14.117 | 0.0004010 |
| Shipping | Explicit | Yes | 0 | No | 6 | 6 | 12.320 | 0.0003576 |
| Insurance, resumed | Stock | No | 3 | No | 3 | 5 | 12.999 | 0.0007222 |
| Insurance, resumed | Explicit | Yes | 4 | No | 4 | 7 | 19.029 | 0.0007566 |

These are [four live builds](trials/checked/result.json) using two scripted reads before the handoff. Both resumed sessions left the original transcript intact. The explicit insurance session mentioned the editor four times without the exact first line. Mentions need not be valid invocations. The fixture accepts only literal forms of trusted commands and maps the public filename to the active file. Variants outside the list were refused. Both arms stopped before completing verification. The measured $0.002237403384 has no cost per pass. No invalid responses or length cutoffs occurred. Prefix equality here measures local projected messages, not provider cache hits. The scripted calibration yielded one of two joint stock passes because only one history resumed. It did not predict autonomous tool use.

The [initial attempt](trials/pilot/result.json) stopped after a filter turned unsupported commands into empty calls and the builder repeated them. It cost $0.006263209404 plus one uncertain charge reserved at $0.00975274. No outcomes from it enter this comparison. The [replacement plan](trials/checked/plan.json) restarted every job with an accurate refusal and a stop after three consecutive refused turns or five refusals. A batch can cross that threshold. The source and frozen inputs here reproduce the replacement. No production changes.

## Reproduce from the repository root

Use Node 24.9, Pi 1.10.0, Git history including 319e1c0d and an external TMPDIR. The checks include a missing opt-in, unsupported commands, protected source writes, data mutations and stale transcript evidence.

```sh
D=research/interventions/transcript-opt-in
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/score.mjs"
```

For a paid rerun supply OPENROUTER_API_KEY in a clean environment and give run.mjs a fresh private ledger path outside the repository. Pass that same path to score.mjs to recompute the comparison.
