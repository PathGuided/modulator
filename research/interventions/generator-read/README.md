# Identify the generator before the first edit

The [13-file generator study](../dolstra-codegen-provenance-guard/README.md) seeded a service read and a generated output read. Eight of ten cases started the output at line 45 or later. Three of those eight withheld a real generated marker. Five had no such marker. On the eight partial reads DeepSeek edited the output in all eight stock episodes, four edits were clobbered, and none passed. With post-edit provenance it edited seven, exhausted six after an advisory and passed one. Mistral edited seven in either condition and passed zero and three respectively. Both routes edited neither of the two outputs with visible markers in either arm. These are different tasks, forced starting reads and six-turn sessions. The contrast establishes exposure, not cause or natural incidence.

[Bazel's action graph](https://bazel.build/query/aquery) connects build actions to inputs and outputs. The existing [generator intervention](https://github.com/PathGuided/modulator/pull/586) looks for that relationship after a mutation. The proposal is to locate the producer during the earlier partial read. A static write site is an investigation lead. It is not permission to run the generator.

## Transfer gate

- In [the active Pi result hook](../../../src/adapters/pi/pi-hooks.mjs), inspect a successful partial native read in a build before returning it. If the visible excerpt lacks a generated marker, show at most one local producer path per artifact. Preserve post-edit recovery. This does not cover Bash-only reads.
- Use bounded tracked files, the package script declaration and static local output binding. No project code executes. The candidate can use a trusted parser supplied by the host. Never resolve parser code from a job. Compare stock, recovering only a hidden banner, early discovery with the shipped recognizer, and a narrower binding check with and without a banner requirement.
- Use fresh multi-file workspaces with a consumer, manifest, script, source contract and output. Follow a native read with a repeat and an edit. Measure whether the first delivered read provides a timely ownership signal, how many producer paths are right, false alarms on manual code, duplicates and the survival of the shipped fallback. No new permissions, checks or refusals.
- Predict fewer misses for unmarked outputs and fewer false alerts on commented or conditional writers. Ambiguous writers, custom loaders and wrappers can defeat static matching. A real binding can be unreachable. Before freezing the plan, check two disjoint calibration repositories with true and false ownership, verify the reference and reject at least three wrong predictions.

Both disjoint calibration repositories used the real native tool loop. A generated output with a hidden marker required a signal and a manual table with a commented-out write did not. Stock delivered no timely signal and scored 1/2. The earlier shipped recognizer falsely matched the comment and scored 1/2. Recovering a hidden marker and the two parser policies scored 2/2 each. The grader passed the reference, then rejected a missing note, a false note, a wrong producer and a duplicate.

## Findings

**Hold the static writer signal.** In [24 histories](trials/partial/result.json), it gave the right producer path on nine of the eleven cases needing one. It also pointed to a write after an unconditional process exit. The [registered decision](trials/partial/plan.json) requires zero false signals.

| Evidence before the first edit | Correct decisions of 24 | True signals of 11 | Correct paths | False signals of 13 | Added bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock | 13 | 0 | 0 | 0 | 0 |
| Hidden marker | 13 | 4 | 0 | 4 | 552 |
| Early use of the shipped recognizer | 15 | 9 | 9 | 7 | 992 |
| Hidden marker and parsed writer | 17 | 4 | 4 | 0 | 248 |
| Parsed writer | 21 | 9 | 9 | 1 | 620 |

All comparisons retained the existing post-edit route. The scripted edit produced a stock advisory in 20 histories. No shadow policy repeated a signal on the second read. A marker alone counted as a true signal on a generated file even when it supplied no location. Already visible markers, ambiguous producers and manual code called for silence.

- The earlier text recognizer matched a string, a comment, an inactive branch, an uncalled helper, an unrelated binding, a write after an exit and a disputed output. The parser rejected six of those. Parsing also handled an aliased import but missed a URL conversion handled by the recognizer. Both missed the asynchronous writer.
- The combined marker and writer check is the conservative candidate. Its observed precision rests on just four signals. It cannot find a writer for an unmarked output even when the script is straightforward.
- A partial read can omit a header that changes how someone interprets an artifact. The prior result does not prove shifting the cue earlier saves edits or improves repairs. The earlier [observations](../dolstra-codegen-provenance-guard/trials/multifile-codegen-derivation-provenance-guard/observations.json) contain counts, not action sequences. DeepSeek's six exhausted episodes with advisories do not establish the exact turn each appeared.

## Scope and reproduction

The [replay](replay.mjs) made 24 active headless builds with real Pi file tools. Each scripted builder read a client and output, repeated the output read and edited that output. The five shadow policies shared the exact delivered reads at the provider boundary. Only the stock messages entered the loop. The independent labels in [cases.mjs](cases.mjs) describe the constructed writer relationships. Generator source is inert test data. No package scripts, generators or live models ran. There were no invalid cases, cutoffs or model charges.

[The candidate](cue.mjs) requires tracked regular files with simple paths. It checks no more than six local generator entrypoints under `scripts/`, bounded to 64 KiB each, with a 128 KiB output cap. It handles direct root-relative string writes and module-relative URL expressions in top-level synchronous calls through named filesystem imports. Nested calls, alternate loaders, wrappers, dynamic scripts and untracked generators can cause misses. Static binding cannot prove runtime ownership. Use only in trusted, stationary fixtures. The earlier text comparator invokes the shipped resolver only for controlled comparisons.

For a separate behavioral experiment, create one `generatorCue(cwd, policy)` per active build. Pass each delivered native read as `{ input, result }`. A nonempty return is a proposed extra note. The prototype has no finish authority and must never launch a generator. Parsing needs a host-supplied dependency. Each eligible path can incur multiple Git lookups. Neither repeated process startup nor adoption was measured as a deployment cost.

Use Node 24.9, Git and Pi 1.10.0. Set `TS_FIVE` to the absolute path of a trusted TypeScript 5.9.3 `bin/tsc` and `TMPDIR` to a disposable scratch directory. Run from the repository root.

```sh
node research/interventions/generator-read/check.mjs
node research/interventions/generator-read/analyze.mjs
```
