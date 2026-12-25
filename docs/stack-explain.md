# Explain stack guidance for one file

From the checkout root, compare operations on an existing file.

```sh
modulator explain --file prisma/schema.prisma
modulator explain --file prisma/schema.prisma --operation edit --json
```

The first command inspects a read. The Prisma client reminder requires an edit or write, so its row says `different operation`. The second checks whether the **current** schema has a client generator and sits in a supported location under a package that declares Prisma. An unrelated package in the same workspace cannot supply that dependency.

Use `--repo` to choose the root. The path can be relative to that root or absolute. The target must resolve to a regular file inside the checkout. Missing files, directories, unsafe control characters and links that leave the checkout are refused. The report uses a repository-relative path and omits source text, manifest contents and rule messages.

## What the report means

The report uses the same adapter, stack selection, pack trust, overrides and rule disablement as `modulator explain`. It focuses on `stack_signal` and `framework_source` rules for the build role. Use plain `modulator explain` to inspect the complete pack list, activation errors and other rules such as checks required before finishing.

| Status | Meaning |
| --- | --- |
| `evidence` | The selected operation and current file satisfy the detector's file conditions. |
| `silent` | A condition failed. The reason identifies the operation, file scope, package evidence or version constraint. |
| `disabled` | The resolver disabled this rule. The reason identifies the source, such as repository config or a model condition. |
| `overridden` | A different pack replaced this definition. |
| `unavailable` | The detector could not inspect the required evidence. |

The command accepts `read` (default), `edit` and `write`. All three inspect the file as it exists on disk. They supply no proposed content, perform no edit, and start no session. A rule that needs new edit text may therefore stay silent. Delivery still depends on a successful tool result, the actual model, session limits, cooldowns and other runtime policy.

## Compare environments

```sh
modulator explain --repo . --adapter opencode2 --file app/page.tsx --json
modulator explain --stack nextjs --file app/page.tsx --operation write
```

A declaration such as `^16.1.0` can identify a Next.js project. A rule requiring major 16 also needs a matching installed release. Add `--model ID` to test model conditions.

With `--json`, a successful inspection returns `ok`, `file`, `adapter`, `role`, `operation` and `rules`. Each row includes `rule_id`, `pack_id`, `status` and `reason`. A row can include a `version` label or `model_pending: true` for an unresolved model condition. An empty list has a top-level `reason`. If any unapproved packs were skipped, `unapproved_packs_skipped` is true.

Exit code 0 means inspection completed, including an empty list or all silent rules. Code 1 indicates a file or activation error. Code 2 indicates invalid arguments, including `--operation` without `--file`.
