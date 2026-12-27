# Getting Started with Modulator

Choose the path that matches what you want to do first:

- **[Track A: Use Modulator in your harness (2 minutes)](#track-a-use-modulator-in-your-harness-2-minutes)** — install or load Modulator in Pi, DeepSeek Harness (`dsh`), Hermes Agent, Claude Code, Codex, Antigravity CLI, or OpenCode for daily work. Start with [`modulator init`](#set-up-a-project-with-modulator-init), which prints the commands for the harnesses you have.
- **[Track B: `$0` disposable sandbox lab (10 minutes)](#track-b-0-disposable-sandbox-lab)** — explore the `modulator` CLI, `.modulator/pack.json` trust approval, local rule distillation, offline PG17 replay, and adapter compatibility checks without an API key or permanent changes to your home directory.

**Contents**
- [Track A: Use Modulator in your harness (2 minutes)](#track-a-use-modulator-in-your-harness-2-minutes)
  - [Set up a project with `modulator init`](#set-up-a-project-with-modulator-init)
  - [Save your own settings](#save-your-own-settings)
  - [Pi (`7/7` capabilities + 4 skills)](#pi-77-capabilities--4-skills)
  - [DeepSeek Harness `dsh` (`5/7` capabilities, headless)](#deepseek-harness-dsh-57-capabilities-headless)
  - [Hermes Agent](#hermes-agent)
  - [Claude Code (`3/7` capabilities, `4/7` with a reviewer)](#claude-code-37-capabilities-47-with-a-reviewer)
  - [Codex (`3/7` capabilities)](#codex-37-capabilities)
  - [Antigravity CLI (`3/7` capabilities)](#antigravity-cli-37-capabilities)
  - [OpenCode (`2/7` capabilities, headless)](#opencode-27-capabilities-headless)
  - [What runs in each setup](#what-runs-in-each-setup)
  - [See what a session did with `modulator summary`](#see-what-a-session-did-with-modulator-summary)
- [Track B: `$0` disposable sandbox lab](#track-b-0-disposable-sandbox-lab)
  - [1. Prerequisites and temporary workspace](#1-prerequisites-and-temporary-workspace)
  - [2. Zero-cost offline verification (`$0`)](#2-zero-cost-offline-verification-0)
  - [3. Authoring and trusting a `.modulator/` team pack](#3-authoring-and-trusting-a-modulator-team-pack)
  - [4. Local distillation (`modulator distill`)](#4-local-distillation-modulator-distill)
  - [5. Live harness checks in the sandbox (Pi, `dsh`, OpenCode)](#5-live-harness-checks-in-the-sandbox-pi-dsh-opencode)
  - [6. Optional 1-turn checkpoint screener](#6-optional-1-turn-checkpoint-screener)
  - [7. Inspecting local records and cleanup](#7-inspecting-local-records-and-cleanup)
- [Next steps](#next-steps)

---

## Track A: Use Modulator in your harness (2 minutes)

All harnesses share the same project files in `.modulator/`, [your own config](cli-and-configuration.md#your-own-config), the approvals of team packs and the `MODULATOR_*` variables.

### Set up a project with `modulator init`

You need the `modulator` command from a [source checkout](../README.md#install). Run `npm link` once in that checkout, then run `init` in your project:

```sh
modulator init
```

It names the project's [stacks](cli-and-configuration.md#automatic-stack-packs) and prints the commands that start each harness it finds on `PATH` (`pi`, `dsh`, `opencode`, `kilo`, `claude`, `codex`, `agy`, `omp`, `cursor`, `cline`, `strix`, `hermes`). It does not start or install anything. A project needs no config file, so `init` writes one only when you choose something for the project:

```sh
modulator init --mode silent          # write .modulator/config.json with a mode
modulator init --stack go,rust        # write a fixed list of stacks
modulator init --write-repo-config    # write the file without a choice, to edit it
```

- **Languages added later:** Modulator detects the stacks at every session start, also in a repository with several languages. A `stacks` list turns that off. Earlier versions of `init` wrote such a list. If yours leaves out a detected stack, `init` names it. Remove the line to use detection again.
- **Existing config:** with one of the options above, `init` does not change a config that differs from the new one. `--force` replaces the whole file and names the settings it removed. Add `--dry-run` to see the file without writing it.
- **Windows:** `init` prints commands for PowerShell, or for a POSIX shell in Git Bash. Choose with `--shell <posix|powershell|cmd>`.
- **OpenCode:** 1.x cannot hold a finish, so it does not start when the config names a stack with a finish check. The printed command turns those checks off with `OPENCODE_MODULATOR_DISABLE_RULES`. Leave that variable out on OpenCode 2.x, which can run them.
- **Another model for the review:** `--review-model <provider/model>` adds the model to the printed Pi, `dsh`, Claude Code and `modulator-harness` commands. The project config cannot store it, but [your own config](#save-your-own-settings) can, for Pi, `dsh`, Claude Code and Codex.
- **Probes by another model:** `--witness <provider/model[,provider/model]>` adds the [witness check](cli-and-configuration.md#witness-check-in-pi) by one or two models to the printed Pi, `dsh`, Claude Code and `modulator-harness` build commands. `init` also prints the setting for your own config. It is the cross-model check to try first, because the builder gets only failures that Modulator reproduced. Each provider bills its requests, and the model can run shell commands in a copy that is not a sandbox. If you save the models, Pi, `dsh` and Claude Code builds use them too. OpenCode has no witness check.
- **Let `init` choose the witness:** `--witness auto` looks for a provider that has a credential in Pi's configuration or a standard variable such as `OPENAI_API_KEY`, and takes a model of another family than your build's. It needs Pi or `dsh` to run that model. If there is none, it uses `self`. The output gives the choice and the reason, also as `witness_auto` with `--json`. Check the model before you save it, because its provider bills each search.
- **One model only:** `--witness self` lets the build's own model write the probes in a new session, in every harness that has the check. Use `self:<thinking>` to set its thinking level. A model of another family is the stronger check.
- **Save the choices once:** `--write-user-config` puts the models you name in [your own config](#save-your-own-settings), and also the [style preferences](../packs/opinion/README.md) of `--opinions <names>`. The printed commands then need no options for them. It keeps the other settings there, saves the previous version as `config.json.bak`, and refuses a file inside the project.
- **An extra check after review:** `--second-look <provider/model>` adds a separate second look to the [Pi](cli-and-configuration.md#second-look-in-pi), [`dsh`](adapters/dsh-adapter.md#second-look), [Claude Code](adapters/claude-code-adapter.md#isolated-review-and-second-look) and [`modulator-harness`](headless-harness.md#second-look) build commands. OpenCode has no reviews. You can choose different models for the two steps. The provider of each model bills its requests and receives your changes and the task.
- **Credentials:** to count providers, `init` parses Pi's `auth.json` and `models.json` on your machine and keeps only the provider names. `--witness auto` also reads the listed model names, the default model in `settings.json`, and whether a provider has a key there or in its environment variable. `init` does not print or store any credential.
- **Other options:** `--cwd <dir>` and `--json`.

### Save your own settings

To use the same settings in every project and harness, save them once in your own config:

```sh
modulator config set opinions functional-js,minimal-changes
modulator config set witness_models provider/model-a,other-provider/model-b
modulator config show                                  # each setting and where it comes from

modulator init --witness auto --write-user-config      # or let init choose the witness
```

`modulator config path` prints where the file is: `~/.config/modulator/config.json` on macOS and Linux, `%APPDATA%\modulator\config.json` on Windows. See [your own config](cli-and-configuration.md#your-own-config) for all settings.

`witness_models` takes one or two names, each `provider/model[:thinking]` or `self[:thinking]`. It turns on the billed [witness check](cli-and-configuration.md#witness-check-in-pi) for each `build` in Pi, `dsh` and Claude Code. It replaces the review by the build's own model, unless you choose a review model. `review_model` and `second_look_model` turn on a billed review and second look for each `build` in Pi, `dsh`, Claude Code and Codex. The other harnesses have none of these checks. `modulator-harness` reads this file only with `--use-user-config`. Flags and environment variables override this file, and a repository's `.modulator/config.json` cannot set these models.

| Harness | Witness check for one session | Reads `witness_models` | Skip it for one session |
| --- | --- | --- | --- |
| [Pi](cli-and-configuration.md#witness-check-in-pi) | `--modulator-witness <models>` or `PI_MODULATOR_WITNESS=<models>` | Yes | `PI_MODULATOR_WITNESS=""` |
| [`dsh`](adapters/dsh-adapter.md#witness-check) | `DSH_MODULATOR_WITNESS=<models>` | Yes | `DSH_MODULATOR_WITNESS=""` |
| [Claude Code](adapters/claude-code-adapter.md#witness-check) | `CLAUDE_MODULATOR_WITNESS=<models>` | Yes | `CLAUDE_MODULATOR_WITNESS=""` |
| [`modulator-harness`](headless-harness.md#witness-check) | `--witness <models>` or `MODULATOR_WITNESS=<models>` | With `--use-user-config` | Leave out the flag and set `MODULATOR_WITNESS=""` |

`MODULATOR_WITNESS` also works in Pi, `dsh` and Claude Code, where the variable of the harness overrides it.

### Pi (`7/7` capabilities + 4 skills)

Requires Node.js `>= 22.19.0` and [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) `>= 1.9`.

```sh
pi install git:github.com/PathGuided/modulator
```

Modulator defaults to the **`chat`** role (recovery and output-compaction rules only; zero start-prompt bytes and zero automatic review sessions). Finish checks, stack rules, and self-review need the **`build`** role. For coding work, start Pi in your repository with:

```sh
pi --modulator-role build
```

If you did not choose a role, Modulator shows one notice per session when the agent first edits a source file, because `chat` does not check that code. See [the default role](cli-and-configuration.md#notice-in-the-default-role).

To make `build` the default, add `export MODULATOR_ROLE=build` to your Bash or Zsh profile and start a new shell. Run these commands inside Pi:

```text
/modulator status
/modulator explain
/modulator build
/modulator stack none
/modulator silent
/modulator active
```

In a TypeScript or Elixir project, Modulator [loads the matching stack pack automatically](cli-and-configuration.md#automatic-stack-packs). `/modulator status` names the file that caused it, and `/modulator stack none` turns it off for the session.

When you want structured planning, implementation with completion gates, or an independent audit, invoke the bundled skills:

```text
/skill:modulator-spec   "Add rate-limit headers to /api/search"
/skill:modulator-build  .modulator/specs/add-rate-limit-headers/spec.md
/skill:modulator-review .modulator/specs/add-rate-limit-headers/spec.md HEAD~1..HEAD
```

> **Note on `build` charges:** `/skill:modulator-build` also starts `build`. Finishing a `build` on an eligible workhorse model runs one isolated same-model review session by default. [Some `build` rules, including this review, do not apply to frontier models](../README.md#roles-and-model-billing). Pass `--modulator-no-review`, set `MODULATOR_NO_REVIEW=1`, or run `/modulator review-off` to skip automatic review.

### DeepSeek Harness `dsh` (`5/7` capabilities, headless)

Clone [`PathGuided/modulator`](https://github.com/PathGuided/modulator) and create a 3-line Cordis patch pointing at `src/adapters/dsh/plugin.mjs`. 18 of the 23 universal rules and the stack packs activate. The three time limits are off because `dsh` already limits commands.

An active build with changes can start one [automatic review](adapters/dsh-adapter.md#self-review-of-a-build). The provider bills the review and receives your changes, messages and any attached spec. Set `DSH_MODULATOR_DISABLE_RULES=fresh-self-review` to skip it.

```yaml
# modulator-patch.yml
- insert:
    - id: modulator
      name: "/absolute/path/to/modulator/src/adapters/dsh/plugin.mjs"
```

```sh
MODULATOR_ROLE=build \
MODULATOR_STACK=typescript-node \
dsh --profile headless --patch ./modulator-patch.yml "Implement and verify the change"
```

See the [`dsh` adapter guide](./adapters/dsh-adapter.md) for YAML config keys and tool-mapping details.

### Hermes Agent

Follow the [Hermes plugin setup](adapters/hermes-adapter.md#setup) once, which also turns on the `build` role. Hermes can then request another turn after file edits, and start one [review](adapters/hermes-adapter.md#review-of-a-build) of the change. Your provider bills the review.

### Claude Code (`3/7` capabilities, `4/7` with a reviewer)

`modulator init` prints two commands. The first writes the hook settings to a file in your home folder, and the second starts Claude Code with them:

```sh
claude --settings "$HOME/modulator-claude.json"
```

In the `build` role, a finish is held while a required check is open. Reviews are off until you choose a reviewer, because each one is billed. To load the hooks in every session of a project, put them in `.claude/settings.json` instead. See the [Claude Code adapter guide](./adapters/claude-code-adapter.md).

### Codex (`3/7` capabilities)

`modulator init` prints two commands. The first writes the hook settings to a file in your home folder, and the second starts Codex with them:

```sh
CODEX_MODULATOR_ROLE=build codex -c "hooks=$(cat "$HOME/modulator-codex.toml")"
```

Codex asks you to review the hooks at the first start. Trust them there before you use `codex exec`, which skips untrusted hooks without a message. In the `build` role, a finish is held while a required check is open. See the [Codex adapter guide](./adapters/codex-adapter.md).

### Antigravity CLI (`3/7` capabilities)

`modulator init` prints two commands. The first adds a small plugin to `agy`, and the second starts a build:

```sh
AGY_MODULATOR_ROLE=build agy
```

The plugin runs in every `agy` session. Without the variable, a session gets only the safety and recovery rules. In the `build` role, a finish is held while a required check is open. See the [Antigravity CLI adapter guide](./adapters/agy-adapter.md).

### OpenCode (`2/7` capabilities, headless)

Point `opencode.json` at `src/adapters/opencode/plugin.mjs` via a `file://` URL. OpenCode 1.x does not support `change_output`, `refuse_finish` or `isolated_review`, so the plugin turns the bundled rules that need them off and names them when it starts. In particular, nothing holds a `build` open until its checks pass:

```json
{
  "plugin": ["file:///absolute/path/to/modulator/src/adapters/opencode/plugin.mjs"]
}
```

```sh
MODULATOR_ROLE=build \
opencode run "Inspect the repository and summarize its layout."
```

Kilo Code uses the same plugin interface as OpenCode 1.x. See the [Kilo Code adapter guide](./adapters/kilo-adapter.md) for its plugin file and variables.

OpenCode 2.x can hold a finish and shorten output. It needs the folder instead of the file, in your global config. See [OpenCode 2.x](./adapters/opencode-adapter.md#opencode-2x).

If you name a stack with `MODULATOR_STACK` on 1.x, activation stops when that stack pack has a finish check. Leave the stack to [automatic detection](./cli-and-configuration.md#automatic-stack-packs), or disable that check. See the [OpenCode adapter guide](./adapters/opencode-adapter.md) for replacing finish-refusal stack rules with `tool_result` reminders in `.modulator/pack.json`.

### What runs in each setup

| Setup | What runs in a coding session | Hooks checked on | Extra billed requests |
| --- | --- | --- | --- |
| Pi, as installed (`chat`) | Help after a failed edit, a missing path or a cut-off write, and shorter long output. Failing tests do not hold a finish. | Pi `1.10.0` | None |
| Pi with `--modulator-role build` | Also workspace facts, reminders, time limits for commands, stack checks, held finishes and self-review. The model gets two more tools, `modulator_artifact` and `modulator_complete_build`. | Pi `1.10.0` | Self-review, optional second look and witness check, held finishes, cut-off replies |
| Pi with `/skill:modulator-build` | The same rules, because the skill switches the session to `build`. The skill also puts its own instructions, about 6.5 KB, in your prompt. They ask for a requirements matrix on complex specs. | Pi `1.10.0` | The same as `build` |
| `dsh` with `MODULATOR_ROLE=build` | Build checks and self-review with the host's command time limits | `dsh` `0.3.0-rc.4`, headless | Self-review, optional second look and witness check, held finishes |
| Claude Code with the hooks and the `build` role | Workspace facts, help after failed calls, reminders, stack checks and held finishes. It cannot shorten output. | `2.1.358`, `claude -p` | Held finishes; self-review, second look and witness check only if you turn them on |
| Codex with the hooks and the `build` role | Workspace facts, help after failed commands, reminders, refused searches, stack checks, held finishes, and reviews if you choose a reviewer. It cannot shorten output. | `0.180.0` | Held finishes |
| Antigravity CLI with the plugin and the `build` role | Workspace facts, help after failed calls, reminders, refused searches, stack checks and held finishes. It cannot shorten output or review a build. | `1.6.4` | Held finishes |
| Hermes Agent with the `build` role | Workspace facts, reminders, shorter long output, refused searches, stack checks, held finishes and self-review | `1.1.1` | Self-review, held finishes |
| OpenCode 1.x with `MODULATOR_ROLE=build` | Workspace facts, help after failed calls, reminders and refused searches outside the project. It does not mention tests that start to fail, and it cannot hold a finish or shorten output. | `1.18.31`, `opencode run` | None |
| OpenCode 2.x with `MODULATOR_ROLE=build` | The same as 1.x, and shorter long output, stack checks and held finishes | `2.6.7` | Held finishes |

This table says which rules run. It does not say how much a setup improves results.

The extra requests and how to avoid them:

- **Self-review** starts at most one review session for each `build` session, on models that are [not excluded](../README.md#roles-and-model-billing). In `dsh`, set `DSH_MODULATOR_DISABLE_RULES=fresh-self-review` to skip both review and second look. In Pi, turn both off with `--modulator-no-review`, `MODULATOR_NO_REVIEW=1` or `/modulator review-off`.
- **Held finishes:** when a check is open, the model has to continue, up to a [limit](../packs/README.md#unresolved-checks-and-self-review). To stop one check from doing this, add its rule to [`MODULATOR_DISABLE_RULES`](cli-and-configuration.md#cross-harness-settings).
- **Cut-off replies:** `build` in Pi continues a reply that reached the output limit, at most twice per session. `chat` does not.

To see this for yourself, run a scripted session from a source checkout. It makes no model calls and needs no API key, `dsh` or OpenCode. The Pi setups need an installed Pi.

```sh
npm run rehearse                                            # all setups
npm run rehearse -- pi-build --model anthropic/claude-opus-5 # one setup, with another model's rules
```

For each setup it lists the rules that reached the model with their text, the rules that did not trigger, and the rules that are off with the reason. Pi itself runs in the rehearsal. For `dsh` and OpenCode, the real plugin runs in a stand-in host, so use the [live checks](#5-live-harness-checks-in-the-sandbox-pi-dsh-opencode) to test your installed version.

### See what a session did with `modulator summary`

After a session, run:

```sh
modulator summary
```

```text
Modulator session 01a2ac5a-c18e-7785-8df5-93c00c34f68a (latest)
build, active | openrouter/deepseek/deepseek-v3.2 | 14 turns | 6m 12s | $0.0142
Held:      finish held 1 time by ts-typecheck-before-finish (1 of 1 check later passed)
Review:    needs-fix; 1 blocking finding
Caught:    1 truncated write (1 later fixed)
Output:    2 large stored outside the chat
Skipped:   1 rule match (cooldown)
```

- **Which session:** the one with the newest record on this machine, from any project, because records do not name the project. A review that a build started is part of that build, so its own session is not chosen. Use `--session <id>` for another one, or `--file <path>` for an exported file.
- **Review verdicts and findings:** records only show whether a review passed. To keep the verdict and the number of findings, start Pi with `MODULATOR_CAPTURE_EVENTS=1`. This stores [raw events](cli-and-configuration.md#local-storage-and-privacy), so read what they contain first.
- **Witness check:** a `Witness:` line appears if a reproduced counterexample held the finish. With `MODULATOR_CAPTURE_EVENTS=1` it also says how many times. Session records do not hold the number of searches, probes or cleared replays, and a search that found nothing leaves no line. If the agent finished although a probe still failed, Pi showed a notice at the end of the build.
- **"Later passed" and "later fixed"** mean that the check passed after Modulator stepped in. They do not prove that Modulator was the reason.
- **Turns, time and spend** run up to the last record. Spend is left out if the harness did not report it.
- **DSH and OpenCode:** if you gave them their own state folder, pass it with `--state-dir`. `modulator-harness` stores no records, so its runs do not appear here.
- `--json` prints the same counts for scripts.

---

## Track B: `$0` disposable sandbox lab

Use this self-contained lab when you want to test pack authoring, fail-closed adapter rejection, offline trace replay, and local distillation without touching `~/.local/state/modulator` or spending API credits.

### 1. Prerequisites and temporary workspace

Start at the root of a full [source checkout](../README.md#install) with Node.js `>= 22.19.0`, npm, Git, and Bash (the walkthrough uses test fixtures and archived reports that live in the repository). Optional live host checks in Section 5 use Pi `>= 1.9`, `@deepseek-ai/dsh@0.3.0-rc.4` (Node.js `^24.22.3 || >=26.13.1`), or OpenCode `1.18.31`.

Open a clean subshell whose `EXIT` trap removes the temporary directories automatically when you leave:

```sh
bash --noprofile --norc
```

Initialize the sandbox inside that subshell:

```sh
MODULATOR_ROOT="$PWD"
MODULATOR_LAB="$(mktemp -d /tmp/modulator-lab.XXXXXXXX)" || exit 1
readonly MODULATOR_LAB
trap 'rm -rf -- "$MODULATOR_LAB"' EXIT
SANDBOX="$MODULATOR_LAB/repo"
STATE="$MODULATOR_LAB/state"
WORK="$MODULATOR_LAB/work"
mkdir -p "$SANDBOX" "$STATE" "$WORK" || exit 1
unset "${!MODULATOR_@}" "${!PI_MODULATOR_@}" "${!DSH_MODULATOR_@}" "${!OPENCODE_MODULATOR_@}"
unset DSH_LIVE_ADAPTER OPENCODE_LIVE_ADAPTER
export MODULATOR_ROOT MODULATOR_STATE_DIR="$STATE"
git -C "$SANDBOX" init -q
git -C "$SANDBOX" config user.email "dev@example.com"
git -C "$SANDBOX" config user.name "Developer"
mkdir -p "$SANDBOX/db/migrations"
printf 'CREATE TABLE items (id INT);\n' > "$SANDBOX/db/migrations/001_init.sql"
git -C "$SANDBOX" add .
git -C "$SANDBOX" commit -q -m "Add sample migration"
```

Run the remaining commands from `$MODULATOR_ROOT` unless a snippet changes directories in a subshell.

### 2. Zero-cost offline verification (`$0`)

Run the scripted TypeScript simulation (active vs. silent build + finish gate) and the deterministic [PostgreSQL 17 replay](./replay/pg17-v2-replay.md):

```sh
npm run demo
node scripts/pg17-replay.mjs
```

If Pi is installed globally on `PATH`, you can also run the full test suite and isolated package smoke check:

```sh
npm test
npm run smoke
```

Inspect the built-in detector, transform, and `{fact}` registries (add `--json` for full schemas):

```sh
node src/cli/modulator.mjs detectors
node src/cli/modulator.mjs transforms
node src/cli/modulator.mjs facts
```

Compare how the three adapter profiles evaluate the unmodified universal + TypeScript packs. Pi (`7/7`) can run every rule. `dsh` (`5/7`) supports `fresh-self-review` and supplies its own command time limits. `opencode` (`2/7`) fails closed with `UNSUPPORTED_CAPABILITY`, because the command names a stack whose finish check OpenCode cannot run:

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

for adapter in pi dsh; do
  node src/cli/modulator.mjs explain --adapter "$adapter" --stack typescript-node \
    --repo "$SANDBOX" --state-dir "$STATE"
done

expect_modulator_rejection UNSUPPORTED_CAPABILITY explain --adapter opencode \
  --stack typescript-node --repo "$SANDBOX" --state-dir "$STATE"
```

Verify local storage boundaries and provider data-flow disclosures:

```sh
node src/cli/modulator.mjs records data-flow --repo "$SANDBOX" --state-dir "$STATE"
```

### 3. Authoring and trusting a `.modulator/` team pack

Scaffold a starter team pack in `$SANDBOX/.modulator/`, stamp its SHA-256 digest, and validate it against all three adapters. Because the starter rule (`migration-needs-rollback`) uses `do.tell` on `tool_result`, it requires only `tell` and passes validation across `pi`, `dsh`, and `opencode`:

```sh
node src/cli/modulator.mjs rule init --repo "$SANDBOX" --id sandbox-team
node src/cli/modulator.mjs rule digest "$SANDBOX/.modulator/pack.json" --write

for adapter in pi dsh opencode; do
  node src/cli/modulator.mjs rule validate "$SANDBOX/.modulator/pack.json" \
    --repo "$SANDBOX" --adapter "$adapter"
done
```

Even when schema-valid, an unapproved team pack is skipped at runtime. Inspect both `.modulator/pack.json` and `.modulator/config.json` before approving the digest in the sandbox trust store:

```sh
expect_modulator_rejection '[unapproved] sandbox-team' trust check \
  --repo "$SANDBOX" --state-dir "$STATE"
cat "$SANDBOX/.modulator/pack.json" "$SANDBOX/.modulator/config.json"

node src/cli/modulator.mjs trust approve --pack-id sandbox-team \
  --repo "$SANDBOX" --state-dir "$STATE"
node src/cli/modulator.mjs trust check --repo "$SANDBOX" --state-dir "$STATE"
node src/cli/modulator.mjs trust list --repo "$SANDBOX" --state-dir "$STATE"
node src/cli/modulator.mjs trust revoke sandbox-team \
  --repo "$SANDBOX" --state-dir "$STATE"
```

Any later content edit changes the canonical SHA-256 digest and requires `rule digest --write`, `rule validate`, and fresh `trust approve`. See the [Rule Packs guide](../packs/README.md).

### 4. Local distillation (`modulator distill`)

Run the offline distillation pipeline against the committed session fixture (`test/fixtures/events.session.valid.json`) at `$0`:

```sh
# 1. Cluster failure opportunities (threshold lowered to 1 for this small fixture)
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

cat "$WORK/review.md"
```

Run a Stage 1 silent trial on the drafted rule and export normalized events and observer records:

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

The fixture produces `non_interference: PASS`, `verdict: audit_required`, and `not_enough_runs`. On real session transcripts, audit every ID in `audit_sample_ids`, write `$WORK/labels.json` (`true` = false positive, `false` = valid opportunity), and re-run `distill trial` with `--labels "$WORK/labels.json"` before advancing to screening.

### 5. Live harness checks in the sandbox (Pi, `dsh`, OpenCode)

#### Local `$0` mock-server adapter suites (`dsh` and OpenCode)

If you want to verify the real headless binaries against an in-process `127.0.0.1` mock OpenAI SSE server without spending API credits:

```sh
# Optional: install @deepseek-ai/dsh@0.3.0-rc.4 into the disposable sandbox (requires Node ^24.22.3 || >=26.13.1)
DSH_DIR="$MODULATOR_LAB/dsh"
mkdir -p "$DSH_DIR"
printf '{"name":"dsh-preview","private":true,"type":"module"}\n' > "$DSH_DIR/package.json"
npm --prefix "$DSH_DIR" install --ignore-scripts --no-audit --no-fund @deepseek-ai/dsh@0.3.0-rc.4
DSH_BIN="$DSH_DIR/node_modules/.bin/dsh"

DSH_LIVE_ADAPTER=1 DSH_LIVE_DIR="$DSH_DIR" \
  node --test --test-name-pattern='live .*local-mock end-to-end' test/dsh-adapter.test.mjs

# Optional: if opencode 1.18.31 is on PATH
OPENCODE_LIVE_ADAPTER=1 OPENCODE_BIN="$(command -v opencode)" \
  node --test --test-name-pattern='Opt-in Live .*Local-Mock' test/opencode-adapter.test.mjs
```

#### Optional live-provider prompts (incurs model charges)

```sh
# Headless Pi build (auto-review disabled to avoid a second model session)
(cd "$SANDBOX" && \
  MODULATOR_STATE_DIR="$STATE" \
  pi -p --no-session --no-extensions -e "$MODULATOR_ROOT/extensions/modulator.ts" \
    --modulator-role build \
    --modulator-stack typescript-node \
    --modulator-no-review \
    -- "Inspect the repository layout and list the files present.")

# Headless DeepSeek Harness (after creating $WORK/modulator-patch.yml)
node -e 'console.log("- insert:\n    - id: modulator\n      name: " + JSON.stringify(process.argv[1]))' \
  "$MODULATOR_ROOT/src/adapters/dsh/plugin.mjs" > "$WORK/modulator-patch.yml"

(cd "$SANDBOX" && \
  MODULATOR_ROLE=build \
  MODULATOR_STACK=typescript-node \
  DSH_MODULATOR_DISABLE_RULES=fresh-self-review \
  MODULATOR_STATE_DIR="$STATE" \
  "$DSH_BIN" --profile headless --patch "$WORK/modulator-patch.yml" \
    "Inspect the repository and summarize its layout.")

# Headless OpenCode
node -e 'console.log(JSON.stringify({plugin: [require("node:url").pathToFileURL(process.argv[1]).href]}))' \
  "$MODULATOR_ROOT/src/adapters/opencode/plugin.mjs" > "$SANDBOX/opencode.json"

(cd "$SANDBOX" && \
  MODULATOR_ROLE=build \
  MODULATOR_STATE_DIR="$STATE" \
  opencode run "Inspect the repository and summarize its layout.")
```

### 6. Optional 1-turn checkpoint screener

Validate the 1-turn continuation execution plan on the Section 4 sample exports at `$0` (`--dry-run`):

```sh
node scripts/screen-checkpoints.mjs \
  --rule-id "$RULE_ID" \
  --events "$WORK/events.jsonl" \
  --records "$WORK/records.jsonl" \
  --rule-file "$WORK/draft-pack.json" \
  --include-all-opportunities \
  --dry-run
```

For real rule evaluation (at least five audited baseline misses; omit `--include-all-opportunities`), inspect `--dry-run` first, confirm you are authorized to send the reconstructed prefixes to your provider, and cap spend with `--max-spend-usd`. Run `node scripts/screen-checkpoints.mjs --help` for OpenAI-compatible and Pi runner flags.

### 7. Inspecting local records and cleanup

Render scorecards for the sandbox state directory and the Section 4 trial records, then test opt-in redacted export:

```sh
node src/cli/modulator.mjs scorecard --state-dir "$STATE"
node src/cli/modulator.mjs scorecard "$WORK/records.jsonl" --markdown

node src/cli/modulator.mjs records export \
  --opt-in \
  --state-dir "$STATE" \
  --repo "$SANDBOX" \
  --out "$WORK/exported-records.jsonl"
```

Copy any files from `$WORK` that you want to keep, then exit the subshell to remove `$MODULATOR_LAB` cleanly:

```sh
exit
```

---

## Next steps

- Browse the bundled rules in [Universal](../packs/universal/README.md), [TypeScript on Node](../packs/stack/typescript-node/README.md), and [Elixir](../packs/stack/elixir/README.md), or read the [Rule Packs architecture](../packs/README.md).
- Check the [7-capability adapter matrix and new-harness guide](./adapters/README.md).
- Look up every CLI subcommand, flag, and privacy setting in the [CLI & Configuration Reference](./cli-and-configuration.md).
- Read the [Evaluation Protocols](./evaluation/README.md) and the [PathGuided Workhorses study](https://pathguided.com/reports/workhorses).
