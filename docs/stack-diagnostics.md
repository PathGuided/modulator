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

## Dependency and operations failures

| Rule | Evidence | Decision |
| --- | --- | --- |
| `pnpm-workspace-root` | A direct pnpm add reports ERR_PNPM_ADDING_TO_ROOT | Identify the actual importer and dependency class. A [root dependency](https://pnpm.io/cli/add#--ignore-workspace-root-check) needs a reason beyond satisfying the command. |
| `pnpm-frozen-install` | A pnpm install reports ERR_PNPM_OUTDATED_LOCKFILE or ERR_PNPM_FROZEN_LOCKFILE_WITH_OUTDATED_LOCKFILE | Review the manifests, pinned version and [lock settings](https://pnpm.io/errors). Preserve the frozen verification step even when an update is authorized. |
| `uv-lock-stale` | uv reports a stale lock under `lock --check`, `sync --locked` or a leading `run --locked` | Identify what changed in the owning project and who can refresh the lock. A [frozen run](https://docs.astral.sh/uv/concepts/projects/sync/) can skip the very check that failed. |
| `compose-stopped-service` | Compose exec names the same [service](https://docs.docker.com/reference/cli/docker/compose/exec/) in its command and its stopped-service error | Verify the project and service instance. A fresh container cannot establish what was present in the original container. |
| `terraform-stale-plan` | Terraform apply rejects a stale saved plan | Reconcile intervening changes and get the [replacement plan](https://developer.hashicorp.com/terraform/cli/commands/apply) reviewed. The previous review covered different changes. |
| `terraform-state-lock` | A Terraform planning or state-changing operation explicitly reports failure to acquire the lock | Coordinate with the current writer. Check ownership before invoking any [lock recovery](https://developer.hashicorp.com/terraform/language/state/locking) process. |

These rules require a failed direct invocation. They recognize a subset of literal CLI options, including common pnpm filters, Compose project selection and Terraform’s `-chdir=` form. A failure inside an arbitrary script provides too little evidence. No rule can inspect the actual lock owner, workspace policy, container or approval record.

## Framework failures

| Rule | Evidence | Decision |
| --- | --- | --- |
| `django-migration-conflict` | Django migration commands identify multiple leaves in one migration graph | Compare branch dependencies and effects before deciding whether [a merge migration](https://docs.djangoproject.com/en/5.2/ref/django-admin/#cmdoption-makemigrations-merge) is appropriate. A conflicting data operation needs its own resolution. |
| `rails-pending-migration` | A Rails test or system test stops on a pending migration | Check the [test database and schema setup](https://guides.rubyonrails.org/testing.html#the-test-database) and the team’s permissions. A pending test schema alone gives no authority to change a shared database. |
| `rails-irreversible` | A rollback, down or redo operation reports an [irreversible migration](https://guides.rubyonrails.org/active_record_migrations.html#throwing-an-error-to-prevent-reverts) | Stop retries and confirm database state with the owner. Compare a forward fix with restoration from verified data. |
| `flutter-async-context` | A Dart or Flutter analyzer failure includes a located [context lifetime diagnostic](https://dart.dev/tools/diagnostics/use_build_context_synchronously) | Review the async boundary and the mounted state of the context actually used. A check on an unrelated widget cannot protect that use. |

The Django check accepts literal manage.py calls and recognized Django CLI launchers. The Rails checks support a Rails executable or binstub, including an explicit Bundler invocation. Flutter and Dart accept direct or FVM analyzer commands. A successful analysis containing an informational lint stays quiet. The Flutter reminder belongs to the advisory pack. A separately enabled verification requirement uses its own evidence.

## Limits

The command must resolve to a supported standalone invocation. The detector understands common Python runners and explicit JavaScript tool invocations such as `pnpm exec prisma migrate deploy`. It cannot determine what an opaque package script ran. It skips pipelines, compound commands (including `source .venv/bin/activate && pytest`), dynamic arguments, redacted commands, cancellations and timeouts. It checks at most 4,096 command characters and the first 16,384 characters of the available excerpt. Missing exit codes can prevent a match. Localized output and newer diagnostics may go unrecognized.

A diagnostic can be misleading. The advice contains no shell output and grants no authority to modify a database, dependencies or files. No command is executed or rewritten. Disable a rule by ID in `disabled_rules` to leave the pack’s other checks active.

Run `node --test test/stack-diagnostic.test.mjs` for matching errors, close alternatives and delivery through Pi. The shell results are synthetic. These checks establish that the message reaches the build. Use separate model trials to measure the effect on recovery.
