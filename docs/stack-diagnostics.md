# Recovery after a stack command fails

A file reminder can arrive before the agent knows what went wrong. The `stack_diagnostic` detector waits for a failed shell result with both a recognizable command and the corresponding diagnostic. Each rule makes one suggestion per build session. Existing verification requirements remain open until their own checks pass.

| Rule | Evidence | Decision the reminder can improve |
| --- | --- | --- |
| `prisma-failed-migration` | Prisma migration failure code P3009, P3018 or MIGRATION.EXECUTION_FAILED during migrate dev, deploy or status | Identify what was applied and involve the database owner before retrying or altering migration history. See [Prisma recovery](https://www.prisma.io/docs/orm/migrations/rollbacks-and-recovery). |
| `prisma-shadow-database` | Prisma migrate dev reports P3006 | Investigate the [shadow database replay](https://www.prisma.io/docs/orm/v6/reference/error-reference#p3006) before considering changes to the development database. |
| `expo-dependency-mismatch` | A failed Expo install check or Expo Doctor reports a version mismatch | Compare the installed SDK and configured exclusions. Limit repairs to authorized dependencies and repeat the [compatibility check](https://docs.expo.dev/more/expo-cli/#version-validation). |
| `next-client-hook` | Next build or dev reports a [client hook in a server component](https://nextjs.org/docs/messages/react-client-hook-in-server-component) | Trace the import chain. Keep server data access outside the smallest component that needs the hook. |
| `pytest-empty-selection` | Pytest reports an empty run with [exit code 5](https://docs.pytest.org/en/stable/reference/exit-codes.html) | Check collection in the correct project and verify the intended node IDs. A usage error or a failed test needs a different response. |
| `mypy-untyped-import` | Mypy identifies a library without [type information](https://mypy.readthedocs.io/en/stable/error_code_list.html#check-that-import-target-can-be-found-import-untyped) | Check the interpreter and types for that dependency before weakening checks for other imports. A missing module stays outside this rule. |
| `go-module-drift` | Go test, vet, build or list reports that `go.mod` needs changes | Confirm the module and toolchain, inspect [the proposed tidy diff](https://go.dev/ref/mod#go-mod-tidy) where supported and review any metadata changes before repeating the check. |

## Limits

The command must resolve to a supported standalone invocation. The detector understands common Python runners and explicit JavaScript tool invocations such as `pnpm exec prisma migrate deploy`. It cannot determine what an opaque package script ran. It skips pipelines, compound commands, dynamic arguments, redacted commands, cancellations and timeouts. It checks at most 4,096 command characters and the first 16,384 characters of the available excerpt. Missing exit codes can prevent a match. Localized output and newer diagnostics may go unrecognized.

A diagnostic can be misleading. The advice contains no shell output and grants no authority to modify a database, dependencies or files. No command is executed or rewritten. Disable a rule by ID in `disabled_rules` to leave the pack’s other checks active.

Run `node --test test/stack-diagnostic.test.mjs` for matching errors, close alternatives and delivery through Pi. The shell results are synthetic. These checks establish that the message reaches the build. Use separate model trials to measure the effect on recovery.
