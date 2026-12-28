# Security policy

## Report a vulnerability

Report it in private: open the [Security tab](https://github.com/PathGuided/modulator/security) of this repository and choose **Report a vulnerability**. Do not open a public issue.

Include the coding agent and its version, the Modulator commit or version, and the smallest set of steps that shows the problem. Remove keys, tokens and private code first.

Fixes go to the `main` branch and the next release. Older versions get no fixes.

## What Modulator can do on your machine

Modulator runs inside your coding agent, with your user's permissions. It has no server and sends no telemetry.

| | |
| --- | --- |
| **Reads** | The files and the Git state of your project, the tool calls and results of the session, and Modulator's own settings. `modulator init` and `modulator doctor` also read the settings of your coding agents, but do not print or store credentials. |
| **Starts** | Its own Node.js programs, Git, and tools that it asks for their version. It does not run your tests or your build. The agent does that. |
| **Stores** | What the rules did, the commands of a session with part of their output, review findings, and output that was too long for the model. With a review, also a copy of the project while it runs, and in some agents your prompts. Common kinds of credentials are masked, but others can remain, so keep it private. All of it goes to a [state folder](docs/cli-and-configuration.md#local-storage-and-privacy) outside the project, `~/.local/state/modulator` by default. Your own settings are in `~/.config/modulator`. |
| **Blocks** | Tool calls that a rule refuses, and the end of a build while a check is open, up to a limit. It never approves a call that your agent would ask you about. |
| **Sends** | Nothing by itself. Reminders become part of the request that your agent sends to its model. A review, the witness check and `check-spec` make requests to a model provider, as below. |

The parts in detail:

| Part | What it does |
| --- | --- |
| Rules | Validated JSON data. A rule cannot contain code. |
| Hooks and plugins | Node.js programs from this repository. They read the project, and they run Git to see what changed. |
| Rules of a repository | `.modulator/pack.json` does nothing until you [approve its digest](docs/team-rules.md). A change needs a new approval. |
| Records | Saved outside the project, on your machine. `modulator records data-flow --repo .` shows the folder and what a model provider receives. |
| Reviews | A build in some agents starts a review on your model provider. The provider then receives your changes, your messages and the spec. See [cost and data flow](docs/roles-and-reviews.md#automatic-self-review-cost-and-data-flow). |
| Witness check | Off unless you name a model. That model writes a small test program, which runs on your machine. |

Modulator is not a sandbox. A refused call stops a common mistake, but it does not contain an agent that tries to get around it. Keep the permission settings of your coding agent.

## In scope

- A repository that runs code or activates rules without your approval, just because you opened it.
- Keys or tokens in saved records or in text for a model or another provider.
- A hook that writes outside its state folder.
- A rule pack that gets around validation.

A wrong or missing reminder is a normal bug. Please use the [bug form](https://github.com/PathGuided/modulator/issues/new/choose) for it.
