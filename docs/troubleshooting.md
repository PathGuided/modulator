# Check that Modulator works

These commands read the files of your coding agents. They do not change them.

`modulator` is the command of the installed package. In a checkout, use `node src/cli/modulator.mjs` instead.

## Find problems

Go to your project folder, and run:

```sh
modulator doctor
```

The command prints one line for each check:

| Mark | Meaning |
|---|---|
| `ok` | The check passed. |
| `FAIL` | Something needs a fix. The next line tells you what to do. |
| `?` | Modulator cannot know this. It is not a failure. |
| `-` | Information, such as a coding agent that has no setup. |

The exit code is 0 when nothing needs a fix, and 1 when something does. `--json` prints the same results for a program.

It checks:

- The Node.js version, and the version of `node` on `PATH`. Coding agents start the hooks with that `node`.
- The state folder. It must be writable, and outside the project.
- The user config and the project config.
- For each coding agent that it finds: the setup of Modulator, the files that the setup leads to, and a second copy.

A setup often leads to a missing file after you move or delete a checkout.

Limits:

- Codex runs only the hooks that you trust. The command cannot know which ones you trust. Open `/hooks` in Codex.
- Strix keeps no setup. There is nothing to check.
- A setup that you give on the command line, such as `omp -e` or a settings file in another place, is not found. The files that `modulator init` prints for your home folder are found.
- The command does not start a coding agent. To see that the hooks run, do some work in it, and then run `modulator status`.

## Show what applies here

```sh
modulator status
```

It shows:

- The mode, the role, the activity-notice preference, the stacks, the opinions, the disabled rules and the models, each with its source. The settings are those that Pi reads from this shell. Use `--adapter claude-code`, or another host, to see what that host reads. A host can also get settings from its own setup, and a build command in a session changes the role of that session only.
- The coding agents on this machine, and the setup of Modulator in each.
- The last recorded session in this project.

`--json` prints the same facts for a program.

## Watch what Modulator does

Some coding agents have no place to show a line when Modulator does something. Run this in a second terminal, in your project folder:

```sh
modulator summary --follow
```

It prints one line for each new action, for example:

```text
Modulator · showed the current lines after a failed edit (claude-code)
Modulator · finish held: typecheck has not passed since the last edit (claude-code)
Modulator · the checks that held the finish passed (claude-code)
```

The name of the coding agent follows the line when the records tell it. Press Ctrl+C to stop.

The command reads the records. A finish that passes adds no record, so the last line says only that the checks which held it passed. Another check can still be open.

The command does not print the lines that are not records, such as `Modulator · on` and `Modulator · finish not checked`. In silent mode, Modulator sends nothing, so there are no lines.

## Which sessions belong to this project

Modulator writes a small `.project` file next to the records of a session. It contains the path of the checkout. Sessions that an older version recorded have no such file. `status` and `summary --follow` leave them out, unless the coding agent keeps a session file that names the project. `modulator summary` still shows the latest session of the machine.

## Show the version

```sh
modulator --version
```
