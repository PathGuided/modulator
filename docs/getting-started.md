# Getting Started with Pi Modulator

Start with a disposable repository. You can try the CLI, approve a sample migration rule and replay a recorded session without a provider key. The optional host sections separate local tests from prompts that can incur model charges.

## 1. Prerequisites and disposable sandbox

Use the full [source checkout](../README.md#install) with Node.js `>= 22.19.0`, npm, Git and Bash. Start at the checkout root. The guide uses test fixtures and archived reports that are outside the npm package.

Optional host checks need the following tools.

- [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) `>= 1.9` for the integration tests, smoke test and Pi sessions. The tests need the Pi agent and Pi AI packages. A global Pi installation supplies them.
- [DeepSeek Harness](#6-trying-deepseek-harness-dsh-47-capabilities) `0.3.0-rc.4` for the headless plugin. Section 6 installs it in the sandbox and lists its stricter Node.js requirement.
- [OpenCode](#7-trying-opencode-27-capabilities) on `PATH` for the headless plugin. The tested version is `1.18.31`.

Start a separate Bash shell. Use it for all remaining commands. It will discard the temporary files when you exit.

```sh
bash --noprofile --norc
```

Create the workspace in that shell. The setup clears inherited Modulator overrides so the examples use their own trust store and records. Live hosts still use their own credentials and may save configuration, caches or history outside the workspace.

```sh
MODULATOR_ROOT="$PWD"
MODULATOR_LAB="$(mktemp -d /tmp/pi-modulator.XXXXXXXX)" || exit 1
readonly MODULATOR_LAB
trap 'rm -rf -- "$MODULATOR_LAB"' EXIT
SANDBOX="$MODULATOR_LAB/repo"
STATE="$MODULATOR_LAB/state"
WORK="$MODULATOR_LAB/work"
mkdir -p "$SANDBOX" "$STATE" "$WORK" || exit 1
unset "${!PI_MODULATOR_@}" "${!DSH_MODULATOR_@}" "${!OPENCODE_MODULATOR_@}"
unset MODULATOR_SHADOW DSH_LIVE_ADAPTER OPENCODE_LIVE_ADAPTER
export PI_MODULATOR_STATE_DIR="$STATE"
git -C "$SANDBOX" init -q
git -C "$SANDBOX" config user.email "dev@example.com"
git -C "$SANDBOX" config user.name "Developer"
mkdir -p "$SANDBOX/db/migrations"
printf 'CREATE TABLE items (id INT);\n' > "$SANDBOX/db/migrations/001_init.sql"
git -C "$SANDBOX" add .
git -C "$SANDBOX" commit -q -m "Add a sample migration"
```

Run the snippets from `$MODULATOR_ROOT` unless they change directories themselves. Stop if setup fails.

## 2. Zero-cost offline verification (`$0`)

Run the simulated TypeScript demo and [PostgreSQL 17 replay](./replay/pg17-v2-replay.md) without Pi or provider calls. The demo compares active and silent builds. The replay checks that repeated runs produce the same digest.

```sh
npm run demo
node scripts/pg17-replay.mjs
```

If Pi is installed and available on `PATH`, you can also run the repository tests and installation smoke check. Some tests use loopback servers. The smoke check uses a temporary Pi agent directory and checks the extension, eight flags and four skills.

```sh
npm test
npm run smoke
```

List the built-in detectors, transforms and facts before writing a rule. Add `--json` to any command for structured output.

```sh
node src/cli/modulator.mjs detectors
node src/cli/modulator.mjs transforms
node src/cli/modulator.mjs facts
```

Compare the three adapter profiles. Pi should load the universal and TypeScript packs. The other two adapters should reject unsupported rules. The helper checks the exit code and diagnostic, and prints the output so you can inspect the affected rules. Stop on an unexpected result.

```sh
expect_modulator_rejection() {
  local expected="$1" output status=0
  shift
  output="$(node src/cli/modulator.mjs "$@" 2>&1)" || status=$?
  printf '%s\n' "$output"
  if [[ $status != 1 || $output != *"$expected"* ]]; then
    echo "Expected exit 1 with $expected" >&2
    return 1
  fi
}

node src/cli/modulator.mjs explain --adapter pi --stack typescript-node \
  --repo "$SANDBOX" --state-dir "$STATE"

for adapter in dsh opencode; do
  expect_modulator_rejection UNSUPPORTED_CAPABILITY explain --adapter "$adapter" \
    --stack typescript-node --repo "$SANDBOX" --state-dir "$STATE" || break
done
```

Check where records are stored and which data the model provider can receive.

```sh
node src/cli/modulator.mjs records data-flow --repo "$SANDBOX" --state-dir "$STATE"
```

## 3. Authoring and trusting your first `.modulator/` team pack

Create a starter pack and config in `$SANDBOX/.modulator/`. Stamp the digest and check the pack against each adapter profile.

```sh
node src/cli/modulator.mjs rule init --repo "$SANDBOX" --id sandbox-team
node src/cli/modulator.mjs rule digest "$SANDBOX/.modulator/pack.json" --write

node src/cli/modulator.mjs rule validate "$SANDBOX/.modulator/pack.json" --repo "$SANDBOX" --adapter pi
node src/cli/modulator.mjs rule validate "$SANDBOX/.modulator/pack.json" --repo "$SANDBOX" --adapter dsh
node src/cli/modulator.mjs rule validate "$SANDBOX/.modulator/pack.json" --repo "$SANDBOX" --adapter opencode
```

The starter rule (`migration-needs-rollback`) uses `do.tell` on `tool_result`, so it requires only `tell` and passes validation for `pi`, `dsh`, and `opencode`.

A valid, unapproved pack is skipped. Inspect both files before you approve the generated example. The config can select stacks or disable rules independently of pack approval.

```sh
expect_modulator_rejection '[unapproved] sandbox-team' trust check \
  --repo "$SANDBOX" --state-dir "$STATE"
cat "$SANDBOX/.modulator/pack.json" "$SANDBOX/.modulator/config.json"
```

If the example matches what you intend to enable, approve it in the temporary trust store. Verify that the check now succeeds, list the approval and revoke it.

```sh
node src/cli/modulator.mjs trust approve --pack-id sandbox-team \
  --repo "$SANDBOX" --state-dir "$STATE"
node src/cli/modulator.mjs trust check --repo "$SANDBOX" --state-dir "$STATE"
node src/cli/modulator.mjs trust list --repo "$SANDBOX" --state-dir "$STATE"
node src/cli/modulator.mjs trust revoke sandbox-team \
  --repo "$SANDBOX" --state-dir "$STATE"
```

Approval binds the canonical repository path and the pack's SHA-256 digest. After a content change, restamp the digest, validate the pack and review it before approving again. Formatting alone leaves the canonical digest unchanged. See the [pack guide](../packs/README.md).

## 4. Local distillation (`distill`)

The distillation commands mine recurring failures from local Pi JSONL transcripts or v2 event streams, draft a validated team pack and plain-English review dossier, run a Stage 1 zero-interference silent trial, and compute a lifecycle decision. All commands below run offline at `$0` using the sample v2 session fixture in `test/fixtures/events.session.valid.json`.

```sh
# Use one occurrence for this small fixture. The default is two.
node src/cli/modulator.mjs distill mine test/fixtures/events.session.valid.json \
  --min-occurrences 1 \
  --out "$WORK/clusters.json"

# 2. Draft a candidate pack and Markdown review dossier for cluster 0
node src/cli/modulator.mjs distill draft test/fixtures/events.session.valid.json \
  --min-occurrences 1 \
  --cluster 0 \
  --pack-id sandbox-team \
  --repo "$SANDBOX" \
  --pack-out "$WORK/draft-pack.json" \
  --dossier-out "$WORK/review.md"

# Inspect the generated review dossier
cat "$WORK/review.md"
```

Read the new rule ID from the end of the draft pack. Export the observer records and normalized events together, then inspect the lifecycle decision.

```sh
RULE_ID="$(node -e "const p = JSON.parse(require('node:fs').readFileSync(process.argv[1], 'utf8')); console.log(p.rules.at(-1).id)" "$WORK/draft-pack.json")"

node src/cli/modulator.mjs distill trial \
  --rule "$WORK/draft-pack.json" \
  --rule-id "$RULE_ID" \
  --events test/fixtures/events.session.valid.json \
  --repo "$SANDBOX" \
  --state-dir "$STATE" \
  --out "$WORK/trial.json" \
  --records-out "$WORK/records.jsonl" \
  --events-out "$WORK/events.jsonl"

node src/cli/modulator.mjs distill decide --silent "$WORK/trial.json"
```

The sample produces one recovery within the allowed window and zero misses. Expect `non_interference: PASS`, `verdict: audit_required` and a lifecycle recommendation of `not_enough_runs`. The [dry run](#8-optional-1-turn-checkpoint-screener) uses this sample to check the command wiring only.

For your own data, inspect each entry in `audit_sample_ids` against the recorded event. In `$WORK/labels.json`, map each record ID to `true` for a false positive or `false` for a genuine opportunity. Never fill missing labels with a default. Rerun the complete trial command with the same inputs, adding `--labels "$WORK/labels.json"` and choosing fresh output paths. Only advance after the [silent trial gates](../skills/modulator-rule/SKILL.md#silent-trial) pass. Keep the resulting events and records private.

## 5. Trying Pi (`7/7` capabilities)

The Pi extension ([`extensions/modulator.ts`](../extensions/modulator.ts)) targets all seven v2 adapter capabilities (`tell`, `change_input`, `change_output`, `refuse_call`, `refuse_finish`, `isolated_review`, and `cancel_observation`). Live Pi commands send requests to your configured model provider and can incur charges.

### Interactive `chat` mode

Launch Pi inside the sandbox with the extension and skills for one session. The team pack is still revoked after Section 3, so expect the trust check to report it as unapproved. Pi can send prompts and tool results to the configured provider.

```sh
(cd "$SANDBOX" && pi --no-session --no-extensions \
  -e "$MODULATOR_ROOT/extensions/modulator.ts" --skill "$MODULATOR_ROOT/skills")
```

Try these commands inside Pi to inspect and control modulation.

```text
/modulator status
/modulator explain
/modulator silent
/modulator active
/modulator stack typescript-node
/modulator trust check
/modulator review-off
/modulator review-on
```

An optional prompt for the bundled rule-authoring skill can incur charges and change files in the sandbox.

```text
/skill:modulator-rule "Remind us to check database migrations after edits"
```

### Headless `build` mode

After leaving interactive Pi, try a single build prompt with the TypeScript stack enabled. The example disables automatic review to avoid a second model session.

```sh
(cd "$SANDBOX" && \
  PI_MODULATOR_STATE_DIR="$STATE" \
  pi -p --no-session --no-extensions -e "$MODULATOR_ROOT/extensions/modulator.ts" \
    --modulator-role build \
    --modulator-stack typescript-node \
    --modulator-no-review \
    -- "Inspect the repository layout and list the files present.")
```

Remove `--modulator-no-review` when you want eligible models to run an isolated same-model review at build finish (which can make additional billable requests).

## 6. Trying DeepSeek Harness `dsh` (`4/7` capabilities)

The `dsh` Cordis plugin ([`src/adapters/dsh/plugin.mjs`](../src/adapters/dsh/plugin.mjs)) verifies `tell`, `change_output`, `refuse_call`, and `refuse_finish` in headless mode. `change_input`, `isolated_review`, and standalone plugin `cancel_observation` remain `false`. See [`docs/adapters/dsh-adapter.md`](./adapters/dsh-adapter.md) for full details.

The headless tests used native tools on `@deepseek-ai/dsh@0.3.0-rc.4`. Interactive TUI, Web, SDK and programmatic tool calling (`tool-registry-ptc`) remain unverified.

### Disposable `@deepseek-ai/dsh@0.3.0-rc.4` install and Cordis patch

The preview requires Node.js `^24.22.3 || >=26.13.1`. The install contacts the npm registry and keeps dependencies outside the checkout.

```sh
DSH_DIR="$MODULATOR_LAB/dsh"
mkdir -p "$DSH_DIR"
printf '{"name":"dsh-preview","private":true,"type":"module"}\n' > "$DSH_DIR/package.json"
npm --prefix "$DSH_DIR" install --ignore-scripts --no-audit --no-fund @deepseek-ai/dsh@0.3.0-rc.4
DSH_BIN="$DSH_DIR/node_modules/.bin/dsh"
```

For the optional provider example, create a Cordis patch that loads the plugin from this checkout.

```sh
node -e '
  const name = process.argv[1]
  console.log("- insert:\n    - id: pi-modulator\n      name: " + JSON.stringify(name))
' "$MODULATOR_ROOT/src/adapters/dsh/plugin.mjs" > "$WORK/modulator-patch.yml"
```

### Verify rejection with a local mock

The following test runs the real binary against a loopback server. With `fresh-self-review` enabled, it checks that the plugin stops the session before a model request. It also exercises the compatible rules. A regular `dsh` prompt uses the configured provider and can cost money if the patch is missing or fails to load.

```sh
DSH_LIVE_ADAPTER=1 DSH_LIVE_DIR="$DSH_DIR" \
  node --test --test-name-pattern='live .*local-mock end-to-end' test/dsh-adapter.test.mjs
```

### Headless compatible subset (live provider)

This command uses your configured provider and can incur charges. It disables `fresh-self-review` so the remaining 18 universal rules and the TypeScript stack can activate.

```sh
(cd "$SANDBOX" && \
  DSH_MODULATOR_ROLE=build \
  DSH_MODULATOR_MODE=active \
  DSH_MODULATOR_STACK=typescript-node \
  DSH_MODULATOR_DISABLE_RULES=fresh-self-review \
  DSH_MODULATOR_STATE_DIR="$STATE" \
  "$DSH_BIN" --profile headless --patch "$WORK/modulator-patch.yml" "Inspect the repository and summarize its layout.")
```

## 7. Trying OpenCode (`2/7` capabilities)

The OpenCode plugin ([`src/adapters/opencode/plugin.mjs`](../src/adapters/opencode/plugin.mjs)) verifies `tell` (via OpenCode's experimental transform hooks) and `refuse_call` in headless `opencode run`. `change_input`, `change_output`, `refuse_finish`, `isolated_review`, and standalone plugin `cancel_observation` remain `false`. See [`docs/adapters/opencode-adapter.md`](./adapters/opencode-adapter.md) for the rule-by-rule compatibility table.

Tests covered headless `opencode run` on version `1.18.31`. The interactive TUI and its abort handling remain unverified.

### Plugin configuration

For the optional provider example, write a plugin URL that works even when the checkout path contains spaces.

```sh
node -e '
  const url = require("node:url").pathToFileURL(process.argv[1]).href
  console.log(JSON.stringify({plugin: [url]}))
' "$MODULATOR_ROOT/src/adapters/opencode/plugin.mjs" > "$SANDBOX/opencode.json"
```

### Verify rejection with a local mock

Run the headless integration tests with a temporary configuration and loopback server. The rejection test verifies a nonzero exit and zero model requests when unsupported rules are enabled. An ordinary `opencode run` can use the configured provider if the plugin fails to load.

```sh
OPENCODE_LIVE_ADAPTER=1 OPENCODE_BIN="$(command -v opencode)" \
  node --test --test-name-pattern='Opt-in Live .*Local-Mock' test/opencode-adapter.test.mjs
```

### Headless compatible subset (live provider)

This command uses your configured provider and can incur charges. It disables the nine universal rules that require `change_output`, `refuse_finish` or `isolated_review`.

```sh
(cd "$SANDBOX" && \
  OPENCODE_MODULATOR_ROLE=build \
  OPENCODE_MODULATOR_MODE=active \
  OPENCODE_MODULATOR_DISABLE_RULES=diff-hygiene,escalate-advisory,fresh-self-review,green-checkpoint,inspect-diff,offload-large-output,shell-output-compact,trace-test-flaw,triage-findings \
  OPENCODE_MODULATOR_STATE_DIR="$STATE" \
  opencode run "Inspect the repository and summarize its layout.")
```

If you also enable `OPENCODE_MODULATOR_STACK=typescript-node` or `elixir`, disable `ts-typecheck-before-finish` or `elixir-compile-and-test-before-finish` as well (or replace them in an approved `.modulator/pack.json` with `tool_result` rules using only `do.tell`).

## 8. Optional 1-turn checkpoint screener

`scripts/screen-checkpoints.mjs` compares a single continuation turn with a candidate rule enabled vs. disabled from the same pre-trigger event prefix.

### `$0` dry run

Validate the execution plan for the [sample trial](#4-local-distillation-distill) without invoking a provider.

```sh
node scripts/screen-checkpoints.mjs \
  --rule-id "$RULE_ID" \
  --events "$WORK/events.jsonl" \
  --records "$WORK/records.jsonl" \
  --rule-file "$WORK/draft-pack.json" \
  --include-all-opportunities \
  --dry-run
```

The sample recovered on its first attempt (`within_window=1`, `miss=0`). With `--include-all-opportunities`, expect one checkpoint and two planned calls at zero spend.

### Optional live OpenAI-compatible run

**Skip this step for the sample.** Its single recovered opportunity cannot meet the default minimum of five valid checkpoints. For a real study use a candidate that passed an audited silent trial. Select baseline misses by omitting `--include-all-opportunities`. Check the dry run first.

The live runner sends reconstructed conversation prefixes and tool context to the provider and can incur charges. Confirm that you may share the data. Supply a key for that specific endpoint through a credential manager as `SCREEN_API_KEY`. Keep it out of commands and shell history. Set the variables below for your audited rule, approved endpoint, model, input and output rates per million tokens, and authorized dollar limit. The runner estimates spend using those rates. Incorrect rates can understate actual charges.

```sh
node scripts/screen-checkpoints.mjs \
  --rule-id "${AUDITED_RULE_ID:?set the reviewed rule ID}" \
  --events "${AUDITED_EVENTS:?set the audited events path}" \
  --records "${AUDITED_RECORDS:?set the matching observer records path}" \
  --rule-file "${AUDITED_PACK:?set the reviewed pack path}" \
  --runner openai-compat \
  --api-key-env SCREEN_API_KEY \
  --base-url "${PROVIDER_URL:?set the approved API base URL}" \
  --model "${MODEL_ID:?set the provider model ID}" \
  --input-price-per-1m "${INPUT_RATE:?set the model input rate}" \
  --output-price-per-1m "${OUTPUT_RATE:?set the model output rate}" \
  --max-spend-usd "${SPEND_CAP:?set the approved limit}" \
  --out-json "$WORK/screen.json" \
  --out-md "$WORK/screen.md" \
  --dry-run
```

Remove `--dry-run` and the preceding line continuation only after inspecting the plan. A proposed next action does not establish that a command actually ran.

Pass `--api-key-env <ENV_VAR>` to read credentials from another environment variable, or `--runner pi --model <provider/model>` to screen through Pi. Run `node scripts/screen-checkpoints.mjs --help` for all options.

## 9. Inspecting local records and cleanup

Compare the scorecard for the local store under `$STATE` with the observer records from Section 4.

```sh
node src/cli/modulator.mjs scorecard --state-dir "$STATE"
node src/cli/modulator.mjs scorecard "$WORK/records.jsonl" --markdown
```

The temporary store can be empty if you skipped the live sections. Export covers all projects in that store. Default redaction removes file excerpts and masks recognized secret patterns. Inspect the output before sharing. Raw event logs and the trial files under `$WORK` are separate.

```sh
node src/cli/modulator.mjs records export \
  --opt-in \
  --state-dir "$STATE" \
  --repo "$SANDBOX" \
  --out "$WORK/exported-records.jsonl"
```

Save any reports you intend to keep before leaving the Bash shell started in Section 1. Its exit trap removes only the temporary workspace, including the optional `dsh` installation. Host settings, history and caches outside this workspace are unaffected by cleanup.

```sh
exit
```

## Next steps

- Review the [pack format, precedence and configuration](../packs/README.md).
- Check the [adapter capabilities and activation rules](./adapters/README.md).
- Compare the [evaluation plan](./evaluation/README.md) with the [timing and frontier protocol](./evaluation/timing-and-frontier-protocol.md).
- See the [CLI and Pi command reference](../README.md).
