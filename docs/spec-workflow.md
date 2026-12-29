# Write a spec and build it

This page shows one small spec, what to check before you build it, and what a build looks like. The commands differ a little for each coding agent. [The guide of your agent](../README.md#supported-coding-agents) has them.

**Contents**
- [An example spec](#an-example-spec)
- [What to check before you build](#what-to-check-before-you-build)
- [What a build looks like](#what-a-build-looks-like)
- [When a finish is held](#when-a-finish-is-held)
- [After the build](#after-the-build)

## An example spec

The spec command writes a file like this. The project here is a small TypeScript service, and the goal was "Add rate-limit headers to /api/search".

````markdown
# Rate-limit headers on /api/search

## Overview & Scope

A client of `GET /api/search` that sends too many requests gets a `429` and does not know when to try again. Every response of this route now says how many requests are left and when the count starts again.

### Target files
- `src/limits/rate-limit.ts` — return the limit, the remaining requests and the reset time
- `src/api/search.ts` — set the headers
- `test/search.test.ts` — check the headers

### Out of scope
- Other routes
- The limit itself, which stays at 60 requests a minute

### Brownfield invariants
- The status and the body of every response stay as they are.

## Shared Contracts

- **Function:** `checkLimit(key: string): { allowed: boolean; limit: number; remaining: number; resetAt: number }`
- **`remaining`:** requests left after this one. It is `0` for a refused request, never negative.
- **`resetAt`:** Unix time in whole seconds, rounded up.
- **Headers:** `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`. A `429` also has `Retry-After`, in whole seconds and at least `1`.

## Requirements

### REQ-1: Headers on allowed requests
- A `200` response has the three `X-RateLimit-*` headers with the values from `checkLimit`.
- The first request of a window has `X-RateLimit-Remaining: 59`.

### REQ-2: Headers on refused requests
- Request 61 in a window gets a `429` with `X-RateLimit-Remaining: 0` and `Retry-After`.

### REQ-3: Headers on failed searches
- A `400` for a missing `q` counts as a request and has the three headers.

## Acceptance & Verification

### Verification commands

```sh
npm test
npm run typecheck
```

### Failure hypotheses to reject
- **REQ-1:** The remaining count is read before the request is counted, so the first response says 60.
- **REQ-2:** `Retry-After` is `0` in the last second of a window, so clients retry at once.
- **REQ-3:** The headers are set after the validation, so a `400` has none.

### Regression suites to preserve
- `test/search.test.ts`, without weaker assertions
````

A small change needs 2 to 4 requirements. A larger one needs one for every contract between modules and every way to fail.

## What to check before you build

The build follows the spec, so read it as the person who has to accept the result.

- **Scope:** are these the right files, and does "Out of scope" name what you do not want touched?
- **Contracts:** are names, types, units and limits exact? "Unix time in whole seconds, rounded up" leaves nothing to guess. "A timestamp" does.
- **Requirements:** can you tell for each one, from the outside, whether it is met? Are the failures in it, and not only the normal case?
- **Commands:** do they run in this project?
- **Failure hypotheses:** does each requirement name a likely mistake that a test has to catch?
- **Your decisions:** the agent settles open questions by itself and writes the answer down. Look for answers that you would give differently.

You can edit the file, or tell the agent what to change.

`modulator check-spec spec.md` asks a model for sentences that two developers would read differently. It needs Pi, and the provider of the model bills the request. See [its options](cli-and-configuration.md#pre-build-ambiguity-check-modulator-check-spec).

## What a build looks like

This is a build of the example spec in the terminal UI of Pi, with a scripted model. The lines that start with `Modulator ·` are for you only. The model does not get them.

![A build in Pi: Modulator holds the finish until the typecheck passes, the agent corrects a type error, and the build is accepted](https://github.com/PathGuided/modulator/releases/download/docs-media/pi-build.gif)

A smaller build as text, shortened:

```text
[skill] modulator-build
spec.md

Modulator · this build can run two self-reviews and up to two more to check repairs. Your provider bills each review. Use /modulator review-off to skip reviews

read src/app.ts
edit src/app.ts
Modulator · reminder: require a passing project typecheck for the current revision after TypeScript source or tsconfig edits

modulator_complete_build summary="Swapped the operands."
[ts-typecheck-before-finish] TypeScript source or tsconfig files changed since the last passing typecheck. Run the repository's
typecheck command without a pipe or `; echo`, which hide the result, and resolve compiler errors before finishing.
Modulator · finish held: typecheck has not passed since the last edit

$ npx tsc --noEmit
modulator_complete_build summary="Swapped the operands." tests_run=["npx tsc --noEmit"]
Build completion accepted.
Modulator · started a review of the changes
Modulator · checks passed, finish allowed
```

Other agents show the same kind of lines in their own way. Each guide has an example.

## When a finish is held

You do not have to do anything. The agent gets the reason, runs the missing check, corrects what it finds and finishes again.

- **The same check cannot hold a build forever.** There is a [limit](../packs/README.md#unresolved-checks-and-self-review). After it, the build ends, and the agent or a line tells you that the check is still open.
- **"Finish not checked"** means that a check could not run, for example because no compiler is installed. Run it yourself.
- **A check that does not fit your project** can be turned off: add its rule to [`disabled_rules`](cli-and-configuration.md#repository-modulatorconfigjson).
- **OpenCode 1.x and Kilo Code** cannot hold a finish. Run the commands of the spec yourself there.

## After the build

- Compare the report of the agent with the requirements in the spec.
- The review command lets the agent read the changes against the spec again. A new session, or another model, has a fresh view.
- `modulator witness --spec spec.md` lets another model test the uncommitted changes, after a build in any agent. It needs Pi, and the provider bills the requests. See [its options](cli-and-configuration.md#standalone-witness-check-modulator-witness).
- Keep the spec with the change or delete it. Modulator does not need it after the build.
