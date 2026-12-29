# Modulator for Pi

Modulator is for implementing a spec. You write down what should change, start the build with one command, and Modulator checks the work while Pi does it. For example, it holds a finish while the typecheck has not passed since the last edit.

**Contents**
- [Install](#install)
- [Work from a spec](#work-from-a-spec)
- [What you see](#what-you-see)
- [Cost](#cost)
- [Commands](#commands)
- [Build without a spec](#build-without-a-spec)
- [Update](#update)
- [Remove](#remove)
- [How the adapter works](#how-the-adapter-works)

## Install

You need Node.js 22.19 or later and [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) 1.12 or later.

```sh
pi install git:github.com/PathGuided/modulator
```

Start `pi` in your project. A new session shows that Modulator runs:

```text
Modulator · on. Start with /skill:modulator-spec <goal>
```

Until you start a build, Modulator only helps after a failed tool call and shortens long command output.

The install and the commands were tried on macOS and Linux, not on Windows. [What Modulator reads, stores, blocks and sends](../../SECURITY.md#what-modulator-can-do-on-your-machine) is the same in every agent.

## Work from a spec

**1. Write the spec.** Name the goal. Pi reads your code and writes `spec.md`, and is told to change no other file.

```text
/skill:modulator-spec Add rate-limit headers to /api/search
```

The spec goes to `.modulator/specs/<name>/spec.md`, or to the `.md` path that you name in the request. It has numbered requirements, the contracts between the parts, and the commands that verify the result.

**2. Read the spec and correct it.** The build follows this file, so a wrong requirement is cheaper to fix now than after the build. See [an example, and what to check](../spec-workflow.md).

**3. Build it.** This command turns the checks on for the session.

```text
/skill:modulator-build .modulator/specs/add-rate-limit-headers/spec.md
```

Which checks run depends on your project. In a TypeScript project, for example, a typecheck has to pass after the last edit. Modulator [detects the stack](../cli-and-configuration.md#automatic-stack-packs) by itself.

**4. Review it.** You can ask for a review against the spec at any time, also in a new session or with another model.

```text
/skill:modulator-review .modulator/specs/add-rate-limit-headers/spec.md
```

The command reviews uncommitted changes. If you already committed the build, add the Git range that contains those commits, such as `main..HEAD` for a feature branch based on `main`.

## What you see

When Modulator does something, one dim line in the chat says what. There is nothing to confirm, and the model does not see the lines. This is a build of [the example spec](../spec-workflow.md) with a scripted model:

![A build in Pi: Modulator holds the finish until the typecheck passes, the agent corrects a type error, and the build is accepted](https://github.com/PathGuided/modulator/releases/download/docs-media/pi-build.gif)

The lines at the end of a build:

```text
Modulator · finish held: typecheck has not passed since the last edit
Modulator · started a review of the changes
Modulator · checks passed, finish allowed
```

If a check could not run, a line says that too, so that a finished build does not look checked when it is not:

```text
Modulator · finish not checked: no TypeScript compiler installed or configured
```

The footer shows the role and the checks that are still open, such as `modulator: build · 1 check open`. `/modulator summary` lists what Modulator did in the session.

The lines appear in the terminal UI only. `pi -p`, JSON and RPC output do not have them. To hide them, run `modulator config set notices off` with the [`modulator` command](../../README.md#2-set-up-a-project-with-modulator-init), or put `"notices": "off"` in [your own config](../cli-and-configuration.md#your-own-config). The checks stay on.

## Cost

When a build with changes finishes, Modulator can start two reviews per build session and up to two more to check repairs. Each runs in a separate session with your model by default, and your provider bills each review. The review does not run on [frontier models](../roles-and-reviews.md#frontier-model-exclusions). A line tells you about it when the build starts.

To skip it, use `/modulator review-off` in the session, or start Pi with `--modulator-no-review`. You can also [choose another model for the review](../roles-and-reviews.md#review-by-another-model).

## Commands

| Command | What it does |
| --- | --- |
| `/modulator status` | Shows the role, mode, model and active rules |
| `/modulator summary` | Shows what Modulator did in this session |
| `/modulator explain` | Lists each rule and why it is on or off |
| `/modulator review-off`, `review-on` | Turns the automatic review off or on |
| `/modulator chat` | Turns the build checks off for this session |
| `/modulator silent` | Records what the rules would do, and changes nothing |
| `/modulator off` | Turns Modulator off for this session |

[CLI and configuration](../cli-and-configuration.md) has the settings that you can save and the flags.

## Build without a spec

For a small change, `/modulator build` turns the same checks on, and you describe the task yourself. `pi --modulator-role build` starts a session that way.

## Update

```sh
pi update git:github.com/PathGuided/modulator
```

Plain `pi update` updates only Pi itself. `pi update --extensions` updates all packages.

## Remove

```sh
pi remove git:github.com/PathGuided/modulator
```

Records of earlier sessions stay in the [state folder](../cli-and-configuration.md#local-storage-and-privacy) until you delete them.

## How the adapter works

[`extensions/modulator.ts`](../../extensions/modulator.ts) connects Pi's extension events to the [Pi adapter](../../src/adapters/pi/index.mjs), which supports all seven [adapter capabilities](README.md#supported-harnesses). [Roles and reviews](../roles-and-reviews.md) describes the review, the second look and the witness check. [Unresolved checks in Pi](../cli-and-configuration.md#unresolved-checks-in-pi) describes what a script can read when a build ends with a check still open.
