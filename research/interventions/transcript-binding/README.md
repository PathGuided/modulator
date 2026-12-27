# Can a stable transcript reference leave Bash commands alone?

## Transfer gate

1. [The harness](../../../src/harness/session.mjs) advertises a run-specific transcript path in the system message and re-reads that file after Bash calls. A continuation changes that path. The [prefix study](https://github.com/PathGuided/modulator/pull/730) preserved six DeepSeek cache hits in six stable continuations using a named variable. Its [shell](../../../src/harness/bash.mjs) implementation starts Bash with the transcript in its environment and runs export -n before each command. That occurs after Bash startup and can affect command state. Check the actual shell contract independently.
2. Use late binding only for a Bash command in the current run. Compare stock, removal from the export list, a quoted assignment without initial export, assignment on an exact reference, and explicit first-line opt-in. The conditional policies fall back to the original transcript path on conflicting caller or startup settings. Neither adds filesystem access, global configuration or a new tool. Require unchanged ordinary commands even when a command contains a literal example of the reference.
3. Replay an active multi-file service through save and continuation. Read the advertised location, shorten an old tool result and check the following request. Compare projected prefixes, observable command outputs, status, ordinary child environments, startup behavior, prior transcript and checkout. Preserve legitimate Git state changes even when that costs a prefix match. Use isolated local fixtures and benign hand-written commands only.
4. Calibrate on two disjoint histories and reject stale transcript edits, child leakage, changed command state and accidental suppression of changed inputs. A stable prefix is useful only with a working editor. Count fallback explicitly. Test ordinary shell behavior and literal paths with spaces and punctuation. Advance only to further testing on safe gains. No paid calls, cache or timing estimates, rollout or adversarial isolation claims.

## Result

**Advance explicit opt-in to a usability test.** All four bindings preserved the exact projected prefix in all nine eligible continuations. They differed in what an ordinary shell and its children observed. Only explicit opt-in preserved every tested behavior while keeping those prefixes.

| Binding | Shell and editor intact | Eligible prefixes | Stock fallback on conflicts | Joint P/F/I/C |
| --- | ---: | ---: | ---: | ---: |
| Original absolute path | 15/15 | 0/9 | 4/4 | 6/9/0/0 |
| Inherit then remove export | 8/15 | 9/9 | 0/4 | 7/8/0/0 |
| Always assign | 9/15 | 9/9 | 0/4 | 8/7/0/0 |
| Assign on quoted mention | 14/15 | 9/9 | 4/4 | 14/1/0/0 |
| Explicit first line | 15/15 | 9/9 | 4/4 | 15/0/0/0 |

The [registered score](trials/shell/plan.json) includes fallback policy. The shell and editor column separately counts preserved output, exit code, child environment, transcript editing and file integrity. Stock uses the absolute path throughout. All arms preserved the prior transcript, the project and the distinction between a real Git change and an uninterrupted session. Each arm cost $0. There were no provider calls.

- **Inherit then remove export.** Both startup probes observed the transcript path before Bash removed it from the export list. In one of these, a readonly variable then prevented the editor from working. A caller's exported value disappeared from the project child in another history. An added setup line changed `LINENO`. Ordinary commands inspecting `$_`, variable presence or a literal example also changed output.
- **Always assign.** A caller's exported variable remained exported when reassigned. Automatic export had the same exposure. A readonly variable interfered with the ordinary command and prevented the edit. Starting the assignment on the same line preserved the line number but changed other shell state.
- **Quoted mention.** An ordinary here-document documented the exact quoted reference. The text match changed a subsequent variable-presence check despite there being no request to edit a transcript.
- **Explicit first line.** Only the agreed first line is replaced with a single-quoted assignment. On presence of `MODULATOR_TRANSCRIPT`, `BASH_ENV` or `SHELLOPTS`, the original path remains in the prompt and Bash receives the original command. The fixture edited the correct file in every case, including directory names with spaces, an apostrophe, shell punctuation, a newline or non-ASCII characters.

The scripted editor already knows to include the marker. For example, it invokes the fixture's editor this way.

```sh
# use current transcript
node edit.cjs "$MODULATOR_TRANSCRIPT"
```

The next test should check whether builders supply the exact line and quote the variable correctly. A coincidental first-line match would still opt in. The opted-in Bash process sees the assignment in its command string, can change its own variable and can deliberately disclose it. The [observations](trials/shell/result.json) establish compatibility only on these controlled commands and this Bash version. No model performance, external cache use, isolation from hostile commands or cross-platform compatibility was measured.

## Method

One local Node service supplies routing data, a policy file, a consumer and a transcript editor. Each session has four scripted turns. The first two read data or edit the policy. After continuing the saved session, an ordinary command and the editor run in a single batch. The last turn sees the shortened result. The uninterrupted control stays in one run. All arms use the real harness, Pi file tools and Bash execution path. In-memory hooks freeze the harness sources, pass a fixture environment to Bash and change only how the transcript location is advertised and bound.

A separate unmodified Bash call supplies expected ordinary output and exit status. Synthetic child programs classify the reserved variable as absent, original caller sentinel or unexpected. A synthetic startup file also runs one child before each command. No real user settings are required. The editor is restricted to a transcript within the disposable fixture. The grader checks the project, both transcripts, a successful edit receipt and what the next request sees.

The prefix comparison uses the [same projected tools and messages](../review-repair-effort/wire.mjs) through the prior request, with the generated system message first. The nine eligible cases require equality. A working-tree edit between requests must remain visible. Four controlled startup or caller environments require stock fallback, which gives up prefix stability. These are compatibility checks and do not establish a billing effect.

## Reproduce

Use macOS Bash 3.2, Node 24.9, Pi 1.10.0, repository dependencies and Git history containing 319e1c0d. From the repository root, set TMPDIR to a new private scratch directory outside the checkout. The fixture shell receives only its explicit synthetic fields. Run Node in an isolated environment too.

```sh
D=research/interventions/transcript-binding
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/analyze.mjs"
node_bin=$(command -v node)
clean_node() {
  env -i PATH="$(dirname "$node_bin"):/usr/bin:/bin" HOME="$TMPDIR" TMPDIR="$TMPDIR" \
    MODULATOR_USER_CONFIG='' GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
    "$node_bin" "$@"
}
clean_node "$D/check.mjs"
clean_node "$D/analyze.mjs" fresh.jsonl
```

The first analysis verifies saved observations. The final command repeats all assignments, writes an exclusive checkpoint under TMPDIR and prints the fresh report. Remove your scratch data after review. Calibration used separate continuous and split histories. Stock passed only the continuous one. The four bindings passed both. The grader rejected a lost edit, altered output or status, child or startup exposure, broken integrity and an unchanged prefix after a genuine state change.
