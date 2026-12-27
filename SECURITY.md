# Security policy

## Report a vulnerability

Report it in private: open the [Security tab](https://github.com/PathGuided/modulator/security) of this repository and choose **Report a vulnerability**. Do not open a public issue.

Include the coding agent and its version, the Modulator commit or version, and the smallest set of steps that shows the problem. Remove keys, tokens and private code first.

Fixes go to the `main` branch and the next release. Older versions get no fixes.

## What Modulator can do on your machine

Modulator runs inside your coding agent, with your user's permissions. It has no server and sends no telemetry.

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
