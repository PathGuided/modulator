# Contribute to Modulator

## Set up

You need Git and Node.js 22.19 or later.

```sh
git clone https://github.com/PathGuided/modulator.git
cd modulator
npm install --omit=peer
```

`--omit=peer` leaves out Pi. Leave the option away if you work on the Pi extension.

## Report a problem

Use the [bug form](https://github.com/PathGuided/modulator/issues/new/choose) and name your coding agent and its version, because each agent has its own adapter. For a security problem, follow [SECURITY.md](SECURITY.md).

## Change something

1. For anything larger than a fix, open an issue first and describe the problem.
2. Keep one topic in each pull request.
3. Run the tests of what you changed, for example `node --test test/codex-adapter.test.mjs`. You do not need the whole suite.
4. Say what you checked, and in which version of the coding agent. A real session is better evidence than a passing test alone. The [adapter guides](docs/adapters/README.md) show how to set one up.
5. Add a line to `CHANGELOG.md` if users will notice the change.

CI does not start by itself. A maintainer starts it when it is needed.

| Where | What |
| --- | --- |
| `packs/` | The rules, as JSON. Start with [how to write a rule](docs/team-rules.md). |
| `src/core/`, `src/detectors/`, `src/transforms/` | The rule engine, which is the same for every coding agent |
| `src/adapters/<agent>/` | The connection to one coding agent |
| `docs/adapters/` | One guide for each coding agent |
| `research/` | Trials and their results. See the [index](research/STATUS.md). |

## Rules

A rule needs evidence that the problem occurs in real sessions. A new rule for one project belongs in [that project's own pack](docs/team-rules.md), where it needs no pull request.

The text of the bundled rules and skills has been tested as it is. Changes to it need new evidence, so please open an issue before you edit it.

## Licence

Contributions are under the [Apache License 2.0](LICENSE).
