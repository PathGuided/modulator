# Project tooling reminders

These [stack signals](stack-signals.md) offer guidance after a successful native file operation during a build. Each rule can appear once per session, or again after a [compaction](cli-and-configuration.md#reminders-after-a-compaction) removed it. They never execute commands, install dependencies, grant access or block completion. Follow explicit project and CI instructions first.

| Pack and rule | Local evidence | Decision |
| --- | --- | --- |
| [uv](../packs/stack/uv/pack.json) · `python-env` | A `pyproject.toml` with a `tool.uv` section or a `project` section beside `uv.lock` | Use the project's environment and preserve its dependency selection. |
| [pnpm](../packs/stack/pnpm/pack.json) · `pnpm-choice` | A readable `package.json` object with a versioned pnpm `packageManager` or an adjacent `pnpm-lock.yaml` | Check the version and scope changes to the owning workspace package. |
| [Docker Compose](../packs/stack/docker-compose/pack.json) · `docker-compose` | A base `compose.yaml`, `compose.yml`, `docker-compose.yaml` or `docker-compose.yml` with a top-level services map and a service configuration | Check the project, service and whether the task needs a running container or a new one. |
| [Terraform](../packs/stack/terraform/pack.json) · `terraform-plan` | An edited or written `.tf` configuration with a recognizable leading block | Review the full plan locally when authorized. Submit the diff to the review runner when it owns planning. Applying changes needs separate authorization. |

For example, an app under `apps/shop` with a pnpm pin qualifies when its manifest is read. A neighboring package without a pin or its own lockfile stays quiet, even if a pnpm lockfile exists at the repository root.

## When a specific edit changes the advice

| Rule | Edit evidence | Decision |
| --- | --- | --- |
| `uv-lock-edit` | A direct edit to a versioned `uv.lock` with package records, beside an active uv manifest | Confirm the input dependency, who may regenerate the lock and whether unrelated pins changed. |
| `pnpm-manager-change` | A manifest that previously qualified for pnpm now names a version of npm, Yarn or Bun while its local pnpm lock remains | Confirm a migration is intended before installing or replacing locks. Existing conflicting managers stay quiet. |
| `compose-port-binding` | A short port mapping loses its explicit `127.0.0.1` binding in favor of `0.0.0.0` or an omitted address, with the same service, host port, container port and protocol | Check the effective host address and intended audience. The file alone cannot establish actual exposure. |
| `terraform-address` | A resource address disappears from a configuration file without a recognized `moved` or `removed` declaration accounting for it | Check for a move elsewhere in the module and verify any proposed replacement or destruction is intentional. |

These checks run only on edits. The last three compare the saved file with the prior text reconstructed from exact replacements. They skip ambiguous replacements, deletions without surrounding text, files over 131,072 UTF-16 code units and edits with more than 16 replacements. The Compose check skips variables, duplicate bindings and long syntax. The Terraform check skips heredocs and recognizes simple, unindexed addresses with `from` first in the migration block.

On a matching Compose or Terraform edit, the specific rule takes precedence. In an Expo app, a native dependency change also takes precedence over the general pnpm reminder. A simultaneous switch of package manager still gets its own warning. The broader rule stays available for a later ordinary operation. Disabling the specific rule restores the broader reminder on that edit. Each rule retains its own session limit, so a repeated risky edit can be silent. The uv and pnpm edit checks already qualify on different evidence from the ordinary manifest reminders.

Claude Code reloads packs for each hook. A successful manifest edit can remove the evidence that previously identified pnpm. For that result alone, automatic discovery checks the exact replacement and the remaining lockfile on the same eligible manifest. The next hook uses the current files again. Neither version of the manifest is saved with the event.

## Scope and limits

- Discovery checks root manifests and Compose files plus tracked candidates up to three folders down. Terraform discovery uses tracked files even at the root. It skips example, dependency and output folders before selecting up to 200 candidates per tool. Explicit stack selection replaces discovery. Use `modulator explain` to see which packs loaded.
- Native reads, edits and writes can trigger the first three rules. Terraform reads stay quiet. A loaded pack still checks the resolved file at the operation. The adapter records only signal IDs for these rules. Source text and command output never supply any part of a reminder.
- The ordinary manager reminders stay quiet when they find competing or linked lockfiles, a conflicting package manager declaration or a disabled uv project. A pnpm declaration must agree with every entry in `devEngines.packageManager`. The uv check ignores multiline examples and honors `managed = false` in `[tool.uv]` or the corresponding dotted setting. A marker does not establish that the tool is installed.
- The checks recognize common file shapes. They may miss custom names, inline service maps, unusual TOML or HCL layouts and workspace members with only a parent lockfile. Terraform skips folders with a local Terragrunt configuration. Starting at the file, it searches up to the checkout root for the nearest version selector. A `.tofu-version` or `.opentofu-version` there suppresses the reminder. A closer `.terraform-version` allows it. Documentation, virtual environments, downloaded modules and common fixture folders are excluded.
- Disable a single rule through `disabled_rules` in repository config. A trusted team rule can override the same ID. To reproduce the checks offline from the repository root, run `node --test test/tooling-signals.test.mjs`.
