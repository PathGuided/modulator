# Strix Adapter

[Strix](https://github.com/usestrix/strix) is an agent for security tests: it looks for vulnerabilities in code and running apps, and can also fix them. The adapter in [`src/adapters/strix/`](../../src/adapters/strix/index.mjs) adds the Modulator engine to its scans of a local folder. It holds a scan open until the checks of a `build` pass, refuses calls that a rule forbids, and adds reminders.

**Experimental.** Strix has no plugins or hooks. The [launcher](../../src/adapters/strix/launch.py) is a small Python program that replaces two functions of Strix in memory, the one that starts a scan and the one that builds an agent, and then runs Strix with your options. It starts [`hook.mjs`](../../src/adapters/strix/hook.mjs) with `node` for each event and uses the hook code of the [Claude Code adapter](./claude-code-adapter.md). It needs Node.js 22.19 or later and has no other dependencies.

## Setup

`modulator init` prints the command. It needs [uv](https://docs.astral.sh/uv/), and runs the tested version of Strix in an environment of its own, with your existing Strix settings:

```sh
STRIX_MODULATOR_ROLE=build uv run --no-project --python '>=3.12' --with strix-agent==1.8.1 \
  python <modulator>/src/adapters/strix/launch.py --target .
```

Use it in place of `strix --target .`. Every option of `strix` works. If you installed `strix-agent` with pip or pipx, you can also start `launch.py` with the Python of that installation. The program from the Strix install script has no such Python.

The launcher depends on internal functions of Strix, so another version can need changes here. If a function is missing, the launcher stops with a message and starts no scan. Report problems with it [here](https://github.com/PathGuided/modulator/issues), not to Strix.

Without the variable, a scan has the `chat` role, with only the safety and recovery rules. That role fits a scan that only looks for vulnerabilities.

If the `node` on your `PATH` is older than 22.19, set `STRIX_MODULATOR_NODE` to the path of a newer one. When a check cannot run, the model is asked once to tell you that the rules are not in force, and the scan continues without them.

## Which scans have rules

Strix works in a container. It mounts a local folder there, live and writable, so its changes land in your files and Modulator can check them.

- **A scan of a local folder** has rules. With several folders, only the first has them.
- **A scan of a URL, a domain or a repository URL without a local folder** is unchanged: there is no project to check.
- **A sandbox that does not mount the folder** works on a copy, so such a scan is also unchanged.

## Capabilities

| Flag | Value | Mechanism |
| --- | --- | --- |
| `tell` | `true` | Project facts in the instructions of each agent, and text after the result of a call |
| `refuse_call` | `true` | The call does not run, and its result is the reason |
| `refuse_finish` | `true` | `finish_scan` of the main agent returns the reason, and the scan continues |
| `isolated_review` | `false` | Not implemented. After a build, you can run [`modulator witness`](../cli-and-configuration.md#standalone-witness-check-modulator-witness) |
| `change_input` | `false` | Not implemented |
| `change_output` | `false` | Not implemented |
| `cancel_observation` | `false` | Not implemented |

If a team rule or a stack you name needs a capability that is `false`, or a setting is invalid, Modulator refuses the calls it observes, with the reason, until you correct it.

The adapter turns these bundled rules off itself:

- `limit-root-search-time`, `limit-test-time` and `limit-command-time`: Strix returns to the model after 30 seconds at most.
- `offload-large-output` and `shell-output-compact`: Strix already limits command output and stores the rest in a file.
- `batch-calls`: the adapter does not observe which calls ran in one batch.
- `fresh-self-review`: Strix has no review through Modulator.

## Tools and limits

The adapter observes `exec_command` and `apply_patch`. It does not observe other tools, such as the browser, the proxy and MCP tools. File checks compare the files themselves, so they also notice what another tool or a script changed.

- **Finishes:** an unchanged state is refused once, and a second attempt without a change ends the scan. At most `STRIX_MODULATOR_MAX_FINISH_REFUSALS` finishes in a row are blocked (default `3`). A scan that ends in another way, for example at its budget, is not held. When the limit ends a hold, `strix.log` names the checks that are still open.
- **Long checks:** a test suite or type check that runs in a terminal (`tty`) counts once the model has polled it to its end. A command in the background proves nothing.
- **Checks run in the container**, with its tools. Installed packages with native code for macOS or Windows can fail there.
- **Subagents** get reminders and refusals, but only the main agent is held. Its checks compare the files, and so include what a subagent changed.
- **Missing files:** the reminder after a failed command names the folder of the project in the container, not the files nearby.

## Configuration

A `STRIX_MODULATOR_*` variable replaces the shared `MODULATOR_*` one. The [variables of the Antigravity CLI adapter](./agy-adapter.md#configuration) all exist with this prefix and mean the same, including `STRIX_MODULATOR_AUTO_BUILD`. `modulator explain --adapter strix` shows the rules that apply.

A scan writes nothing of Modulator inside the checkout. `strix-sessions/` in the state folder holds one private JSON file per scan. [What it contains](./claude-code-adapter.md#storage) is the same as for Claude Code.

## What is verified

- [`test/strix-adapter.test.mjs`](../../test/strix-adapter.test.mjs) runs the real launcher and `hook.mjs` in Git checkouts, with a stand-in for the parts of Strix 1.8.1 that the launcher uses.
- Live headless scans on Linux with the Docker sandbox. One completed a change with two subagents. In others, a failed read and a failed patch got reminders, the finish was held, a polled type check failed, and the scan ended after the correction and a passing type check.

Not verified: the terminal UI, a resumed scan, several targets, macOS and Windows.
