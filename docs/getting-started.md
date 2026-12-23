# Getting Started with Pi Modulator

This walkthrough verifies Pi Modulator offline at `$0`, scaffolds and approves a `.modulator/` team rule pack in a disposable sandbox, runs the local distillation pipeline, and exercises the Pi, DeepSeek Harness (`dsh`), and OpenCode adapters.

Every command runs from your Pi Modulator checkout root (`$MODULATOR_ROOT`) and writes generated files to temporary directories under `/tmp` so your checkout and default user state remain clean.

## 1. Prerequisites and disposable sandbox

Required for offline CLI and test verification:

- Node.js `>= 22.19.0`
- `git`

Optional for live harness checks:

- [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) `>= 1.9` on `PATH` (also required for `npm run smoke`)
- `@deepseek-ai/dsh@0.3.0-rc.4` (installed in a disposable `/tmp` folder in [Section 6](#6-trying-deepseek-harness-dsh-47-capabilities))
- `opencode` on `PATH` (headless verification tested on OpenCode `1.18.31`; see [Section 7](#7-trying-opencode-27-capabilities))

From the root of your Pi Modulator checkout, create a disposable Git repository (`SANDBOX`), an out-of-repo state directory (`STATE`) for the trust store and local records, and a scratch folder (`WORK`) for distillation outputs:

```sh
MODULATOR_ROOT="$PWD"
SANDBOX="$(mktemp -d /tmp/modulator-sandbox.XXXXXX)"
STATE="$(mktemp -d /tmp/modulator-state.XXXXXX)"
WORK="$(mktemp -d /tmp/modulator-work.XXXXXX)"

git -C "$SANDBOX" init -q
git -C "$SANDBOX" config user.email "dev@example.com"
git -C "$SANDBOX" config user.name "Developer"
mkdir -p "$SANDBOX/db/migrations"
printf 'CREATE TABLE items (id INT);\n' > "$SANDBOX/db/migrations/001_init.sql"
git -C "$SANDBOX" add .
git -C "$SANDBOX" commit -q -m "Initial commit"
```

Keep these shell variables set in the same terminal for the remaining sections.

## 2. Zero-cost offline verification (`$0`)

Run the test suite, zero-API-key demo, Pi install smoke test, and deterministic PostgreSQL 17 offline replay from `$MODULATOR_ROOT`:

```sh
npm test
npm run demo
npm run smoke
node scripts/pg17-replay.mjs
```

- `npm test` runs unit, contract, pack, adapter, replay, distillation, and end-to-end tests with zero network requests.
- `npm run demo` compares active and silent `build` sessions on a simulated TypeScript workspace without calling Pi or a model provider.
- `npm run smoke` installs this checkout into a temporary `PI_CODING_AGENT_DIR` and checks that Pi loads `extensions/modulator.ts`, all 8 CLI flags, and all 4 bundled skills without touching your real Pi configuration. Skip `npm run smoke` if `pi` is not installed yet.
- `node scripts/pg17-replay.mjs` replays the archived PostgreSQL 17 previews against the universal pack and verifies digest determinism (see [`docs/replay/pg17-v2-replay.md`](./replay/pg17-v2-replay.md)).

Inspect the trusted built-in vocabulary before writing or reviewing rules (pass `--json` to any of these for structured output):

```sh
node src/cli/modulator.mjs detectors
node src/cli/modulator.mjs transforms
node src/cli/modulator.mjs facts
```

Inspect resolved rules and adapter capability checks across all three v2 adapters (`pi`, `dsh`, and `opencode`):

```sh
# Pi (7/7 target capabilities): exits 0
node src/cli/modulator.mjs explain --adapter pi --stack typescript-node \
  --repo "$SANDBOX" --state-dir "$STATE"

# dsh (4/7 headless capabilities): exits 1 because fresh-self-review requires isolated_review
node src/cli/modulator.mjs explain --adapter dsh --stack typescript-node \
  --repo "$SANDBOX" --state-dir "$STATE" || true

# OpenCode (2/7 headless capabilities): exits 1 listing rules requiring change_output, refuse_finish, or isolated_review
node src/cli/modulator.mjs explain --adapter opencode --stack typescript-node \
  --repo "$SANDBOX" --state-dir "$STATE" || true
```

Inspect the local storage and model-provider data-flow boundaries:

```sh
node src/cli/modulator.mjs records data-flow --repo "$SANDBOX" --state-dir "$STATE"
```

## 3. Authoring and trusting your first `.modulator/` team pack

Scaffold a starter team pack (`.modulator/pack.json` and `.modulator/config.json`) in `$SANDBOX`, stamp its canonical SHA-256 digest after any edits, and validate it against every adapter capability profile:

```sh
node src/cli/modulator.mjs rule init --repo "$SANDBOX" --id sandbox-team
node src/cli/modulator.mjs rule digest "$SANDBOX/.modulator/pack.json" --write

node src/cli/modulator.mjs rule validate "$SANDBOX/.modulator/pack.json" --repo "$SANDBOX" --adapter pi
node src/cli/modulator.mjs rule validate "$SANDBOX/.modulator/pack.json" --repo "$SANDBOX" --adapter dsh
node src/cli/modulator.mjs rule validate "$SANDBOX/.modulator/pack.json" --repo "$SANDBOX" --adapter opencode
```

The starter rule (`migration-needs-rollback`) uses `do.tell` on `tool_result`, so it requires only `tell` and passes validation for `pi`, `dsh`, and `opencode`.

Team packs fail closed until their SHA-256 digest is explicitly approved for the canonical repository path in the out-of-repo trust store (`$STATE/trust-store.json`):

```sh
# Unapproved pack: exits 1
node src/cli/modulator.mjs trust check --repo "$SANDBOX" --state-dir "$STATE"
echo "exit=$?"

# Inspect $SANDBOX/.modulator/pack.json, then approve by pack ID
node src/cli/modulator.mjs trust approve --pack-id sandbox-team \
  --repo "$SANDBOX" --state-dir "$STATE"

# Approved pack: exits 0
node src/cli/modulator.mjs trust check --repo "$SANDBOX" --state-dir "$STATE"
echo "exit=$?"

# List stored approvals for this repository
node src/cli/modulator.mjs trust list --repo "$SANDBOX" --state-dir "$STATE"

# Revoke approval (subsequent trust check exits 1 again)
node src/cli/modulator.mjs trust revoke sandbox-team \
  --repo "$SANDBOX" --state-dir "$STATE"
```

Any edit to `.modulator/pack.json` changes its canonical digest and requires a fresh `rule digest --write` and `trust approve`. See [`packs/README.md`](../packs/README.md) for pack layering and `.modulator/config.json` details.

## 4. Local distillation (`distill`)

The distillation commands mine recurring failures from local Pi JSONL transcripts or v2 event streams, draft a validated team pack and plain-English review dossier, run a Stage 1 zero-interference silent trial, and compute a lifecycle decision. All commands below run offline at `$0` using the sample v2 session fixture in `test/fixtures/events.session.valid.json`.

```sh
# 1. Mine failure clusters (--min-occurrences 1 for the small single-session fixture; default is 2)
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

Capture the newly drafted rule ID (the last rule added to `$WORK/draft-pack.json`), run the Stage 1 silent trial while exporting observer records and normalized events for checkpoint screening, and compute the Stage 1 lifecycle decision:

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

On the sample fixture, `distill trial` reports `non_interference: PASS` and `verdict: audit_required` because sampled opportunities have not yet been labeled for false positives, so `distill decide` returns `recommendation: not_enough_runs`. In a real workflow, classify each ID in `audit_sample_ids` in a JSON file (`{ "<record_id>": false }`), rerun `distill trial --labels "$WORK/labels.json"`, and proceed to checkpoint screening only if the silent trial passes. See [`skills/modulator-rule/SKILL.md`](../skills/modulator-rule/SKILL.md) for the full promotion gates.

## 5. Trying Pi (`7/7` capabilities)

The Pi extension ([`extensions/modulator.ts`](../extensions/modulator.ts)) targets all seven v2 adapter capabilities (`tell`, `change_input`, `change_output`, `refuse_call`, `refuse_finish`, `isolated_review`, and `cancel_observation`). Live Pi commands send requests to your configured model provider and can incur charges.

### Interactive `chat` mode

Load the extension for one session without modifying your installed Pi packages:

```sh
# From $MODULATOR_ROOT (or pass -e "$MODULATOR_ROOT/extensions/modulator.ts" from $SANDBOX)
PI_MODULATOR_STATE_DIR="$STATE" pi -e ./extensions/modulator.ts
```

Inside the Pi session, inspect and control modulation with `/modulator`:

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

To use the bundled rule-authoring skill (`/skill:modulator-rule`), either install the package (`pi install "$MODULATOR_ROOT"`) or load the skills directory alongside the extension for one session (`pi -e "$MODULATOR_ROOT/extensions/modulator.ts" --skill "$MODULATOR_ROOT/skills"`):

```text
/skill:modulator-rule "Remind us to check database migrations after edits"
```

### Headless `build` mode

Run a single non-interactive build prompt in `$SANDBOX` with the TypeScript stack pack enabled and automatic post-build review disabled (so no extra isolated review session is launched):

```sh
(cd "$SANDBOX" && \
  PI_MODULATOR_STATE_DIR="$STATE" \
  pi -p -e "$MODULATOR_ROOT/extensions/modulator.ts" \
    --modulator-role build \
    --modulator-stack typescript-node \
    --modulator-no-review \
    -- "Inspect the repository layout and list the files present.")
```

Remove `--modulator-no-review` when you want eligible models to run an isolated same-model review at build finish (which can make additional billable requests).

## 6. Trying DeepSeek Harness `dsh` (`4/7` capabilities)

The `dsh` Cordis plugin ([`src/adapters/dsh/plugin.mjs`](../src/adapters/dsh/plugin.mjs)) verifies `tell`, `change_output`, `refuse_call`, and `refuse_finish` in headless mode; `change_input`, `isolated_review`, and standalone plugin `cancel_observation` remain `false`. See [`docs/adapters/dsh-adapter.md`](./adapters/dsh-adapter.md) for full details.

**Verified vs. unverified surfaces:** Headless `dsh --profile headless` with native tools on `@deepseek-ai/dsh@0.3.0-rc.4` is verified. Interactive TUI, Web, SDK, and programmatic tool calling (`tool-registry-ptc`) remain unverified.

### Disposable `@deepseek-ai/dsh@0.3.0-rc.4` install and Cordis patch

Install `@deepseek-ai/dsh@0.3.0-rc.4` outside this checkout so repository dependencies stay empty (note that the preview package declares `engines.node: "^24.22.3 || >=26.13.1"`):

```sh
DSH_DIR="$(mktemp -d /tmp/dsh-preview.XXXXXX)"
printf '{"name":"dsh-preview","private":true,"type":"module"}\n' > "$DSH_DIR/package.json"
npm --prefix "$DSH_DIR" install --ignore-scripts --no-audit --no-fund @deepseek-ai/dsh@0.3.0-rc.4
DSH_BIN="$DSH_DIR/node_modules/.bin/dsh"
```

Create a Cordis patch overlay pointing at this checkout's plugin module:

```sh
cat > "$WORK/modulator-patch.yml" <<EOF
- insert:
    - id: pi-modulator
      name: "$MODULATOR_ROOT/src/adapters/dsh/plugin.mjs"
EOF
```

### Guarantee 2 fail-closed check (`$0`)

Running without disabling `fresh-self-review` fails closed before any model request is sent, printing the capability rejection to `stderr` and halting via fail-closed Cordis barriers:

```sh
(cd "$SANDBOX" && \
  DSH_MODULATOR_ROLE=build \
  DSH_MODULATOR_MODE=active \
  DSH_MODULATOR_STATE_DIR="$STATE" \
  "$DSH_BIN" --profile headless --patch "$WORK/modulator-patch.yml" "Reply with ok.")
```

### Headless compatible subset (live provider)

Disable `fresh-self-review` explicitly so the remaining 18 universal rules and optional stack packs activate cleanly (requires a configured provider in `dsh` and can incur charges):

```sh
(cd "$SANDBOX" && \
  DSH_MODULATOR_ROLE=build \
  DSH_MODULATOR_MODE=active \
  DSH_MODULATOR_STACK=typescript-node \
  DSH_MODULATOR_DISABLE_RULES=fresh-self-review \
  DSH_MODULATOR_STATE_DIR="$STATE" \
  "$DSH_BIN" --profile headless --patch "$WORK/modulator-patch.yml" "Inspect the repository and summarize its layout.")
```

### `$0` local-mock live adapter test

Exercise the real `dsh` binary end-to-end against a local `127.0.0.1` mock OpenAI SSE server with zero paid API calls:

```sh
DSH_LIVE_ADAPTER=1 DSH_LIVE_DIR="$DSH_DIR" node --test test/dsh-adapter.test.mjs
```

Omit `DSH_LIVE_DIR` to let the test install a temporary disposable copy of `@deepseek-ai/dsh@0.3.0-rc.4` automatically.

## 7. Trying OpenCode (`2/7` capabilities)

The OpenCode plugin ([`src/adapters/opencode/plugin.mjs`](../src/adapters/opencode/plugin.mjs)) verifies `tell` (via OpenCode's experimental transform hooks) and `refuse_call` in headless `opencode run`. `change_input`, `change_output`, `refuse_finish`, `isolated_review`, and standalone plugin `cancel_observation` remain `false`. See [`docs/adapters/opencode-adapter.md`](./adapters/opencode-adapter.md) for the rule-by-rule compatibility table.

**Verified vs. unverified surfaces:** Headless `opencode run` (1.18.31) is verified. The interactive TUI (including TUI abort handling) remains unverified.

### Plugin configuration

Add a `file://` plugin entry in `$SANDBOX/opencode.json` pointing to your checkout:

```sh
cat > "$SANDBOX/opencode.json" <<EOF
{
  "plugin": ["file://$MODULATOR_ROOT/src/adapters/opencode/plugin.mjs"]
}
EOF
```

### Guarantee 2 fail-closed barrier check (`$0`)

Running without disabling unsupported rules writes `UNSUPPORTED_CAPABILITY` to `stderr`, installs fail-closed barrier hooks, and exits nonzero with zero model requests:

```sh
(cd "$SANDBOX" && \
  OPENCODE_MODULATOR_ROLE=build \
  OPENCODE_MODULATOR_MODE=active \
  OPENCODE_MODULATOR_STATE_DIR="$STATE" \
  opencode run "Reply with ok.")
```

### Headless compatible subset (live provider)

Explicitly disable the 9 universal rules that require `change_output`, `refuse_finish`, or `isolated_review` (requires a configured provider in OpenCode and can incur charges):

```sh
(cd "$SANDBOX" && \
  OPENCODE_MODULATOR_ROLE=build \
  OPENCODE_MODULATOR_MODE=active \
  OPENCODE_MODULATOR_DISABLE_RULES=diff-hygiene,escalate-advisory,fresh-self-review,green-checkpoint,inspect-diff,offload-large-output,shell-output-compact,trace-test-flaw,triage-findings \
  OPENCODE_MODULATOR_STATE_DIR="$STATE" \
  opencode run "Inspect the repository and summarize its layout.")
```

If you also enable `OPENCODE_MODULATOR_STACK=typescript-node` or `elixir`, disable `ts-typecheck-before-finish` or `elixir-compile-and-test-before-finish` as well (or replace them in an approved `.modulator/pack.json` with `tool_result` rules using only `do.tell`).

### `$0` local-mock live adapter test

Exercise `opencode run` end-to-end against a local `127.0.0.1` mock OpenAI SSE server with zero paid API calls:

```sh
OPENCODE_LIVE_ADAPTER=1 OPENCODE_BIN="$(command -v opencode)" node --test test/opencode-adapter.test.mjs
```

## 8. Optional 1-turn checkpoint screener

`scripts/screen-checkpoints.mjs` compares a single continuation turn with a candidate rule enabled vs. disabled from the same pre-trigger event prefix.

### `$0` dry run

Validate the checkpoint extraction and execution plan produced in [Section 4](#4-local-distillation-distill) without invoking any model provider:

```sh
node scripts/screen-checkpoints.mjs \
  --rule-id "$RULE_ID" \
  --events "$WORK/events.jsonl" \
  --records "$WORK/records.jsonl" \
  --rule-file "$WORK/draft-pack.json" \
  --include-all-opportunities \
  --dry-run
```

`--include-all-opportunities` is passed here because the sample fixture recovered on its first attempt (`within_window=1`, `miss=0`); on real transcripts, omit it to screen baseline misses only.

### Optional live OpenAI-compatible run

Live screening sends reconstructed prefixes to the configured endpoint and can incur charges. Capped HTTP runs (`--max-spend-usd`) require both `--input-price-per-1m` and `--output-price-per-1m`:

```sh
export OPENAI_API_KEY=...
node scripts/screen-checkpoints.mjs \
  --rule-id "$RULE_ID" \
  --events "$WORK/events.jsonl" \
  --records "$WORK/records.jsonl" \
  --rule-file "$WORK/draft-pack.json" \
  --include-all-opportunities \
  --runner openai-compat \
  --base-url "https://api.openai.com/v1" \
  --model "<provider-model-id>" \
  --input-price-per-1m 0.50 \
  --output-price-per-1m 1.50 \
  --max-spend-usd 0.25 \
  --out-json "$WORK/screen.json" \
  --out-md "$WORK/screen.md"
```

Pass `--api-key-env <ENV_VAR>` to read credentials from another environment variable, or `--runner pi --model <provider/model>` to screen through Pi. Run `node scripts/screen-checkpoints.mjs --help` for all options.

## 9. Inspecting local records and cleanup

View the scorecard for local out-of-repo records stored under `$STATE` (populated by live Pi, `dsh`, or OpenCode sessions), or score the silent-trial records generated in Section 4:

```sh
node src/cli/modulator.mjs scorecard --state-dir "$STATE"
node src/cli/modulator.mjs scorecard "$WORK/records.jsonl" --markdown
```

Export local records explicitly with `--opt-in` (default redaction strips secrets and file excerpts; inspect the output before sharing):

```sh
node src/cli/modulator.mjs records export \
  --opt-in \
  --state-dir "$STATE" \
  --repo "$SANDBOX" \
  --out "$WORK/exported-records.jsonl"
```

Remove the disposable directories when finished:

```sh
rm -rf "$SANDBOX" "$STATE" "$WORK" "${DSH_DIR:-}"
```

## Next steps

- Pack format, precedence, and `.modulator/config.json`: [`packs/README.md`](../packs/README.md)
- Adapter capability matrix and Guarantee 2 fail-closed rules: [`docs/adapters/README.md`](./adapters/README.md)
- Evaluation protocol (timing hypothesis and product vs. frontier): [`docs/evaluation/README.md`](./evaluation/README.md) and [`docs/evaluation/timing-and-frontier-protocol.md`](./evaluation/timing-and-frontier-protocol.md)
- Full CLI and Pi command reference: [`README.md`](../README.md)
