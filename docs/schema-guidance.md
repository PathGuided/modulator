# Migration reminders for Django and Rails

A field change can require a migration even when the application tests pass. The repository determines who writes migration files and who applies them. Each reminder below can appear once in a build. It gives advice, runs no commands and creates no finish gate.

The [behavior catalog](../research/behavior/catalog.tsv) identifies two concerns in project instructions. Django contributors may generate files owned by maintainers. Rails contributors may edit database artifacts outside the migration workflow. The additional checks below apply those concerns to particular edits where a generic policy reminder leaves the next step unclear. They are hypotheses about useful advice. Detection tests alone cannot establish whether they prevent mistakes.

## Django

Suppose you add a field in `catalog/models.py`. Check whether the database schema needs to change and who owns migration files. If contributors generate them, use the project's workflow for that app and inspect the migration for unrelated changes. If maintainers handle generation, describe the field and the pending migration in your handoff. Applying it to a database is a separate decision.

The [django-schema rule](../packs/stack/django/pack.json) responds to a successful native edit or write of `models.py` or a Python module directly under `models/`. It recognizes a Django models namespace import or a direct import of `Model`, `ForeignKey` or a field class. Imports of query helpers and signals alone do not qualify. A model read, an unrelated data class and a model that imports only a custom base class stay quiet.

The nearest Python project must have at least one recognized declaration.

- A `manage.py` that imports `execute_from_command_line` from `django.core.management`.
- A literal Django dependency in `[project]` or a simple Poetry version string in `[tool.poetry.dependencies]` in `pyproject.toml`.
- A direct Django requirement in `requirements.txt`, including a version constraint such as `Django>=4.2,<6`.

A nearer `setup.cfg`, `setup.py` or `Pipfile` also marks a project boundary. Those files alone provide no Django evidence. A requirements file can supply evidence beside a tool-only `pyproject.toml`.

### When a migration might discard values

A rename can appear in a migration as a removal followed by a new field. The new field can have the right name and no historical values. `django-removal` asks whether a rename was intended and whether a staged copy is needed. If the project reserves migrations for maintainers, hand off the risk and the data that must survive.

The rule checks numbered files such as `catalog/migrations/0007_cleanup.py` in the same project scope. It recognizes a conventional `migrations` import from `django.db`, a `Migration(migrations.Migration)` class and an increase in direct `migrations.RemoveField` or `migrations.DeleteModel` calls in its `operations` list. State-only changes nested in `SeparateDatabaseAndState`, Python callbacks and SQL strings stay outside the check.

## Rails

Suppose you inspect `db/schema.rb` before adding a database default. Check existing migrations and local policy. When authorized, create a new migration and inspect the schema Rails regenerates. Preserve applied migrations. If another team manages schema changes, describe the requested default for that team. Whether you may run a migration depends on the target database and the user's instructions.

The [rails-migration rule](../packs/stack/rails/pack.json) responds to a successful native read or edit in a project whose nearest `Gemfile` or `gems.rb` directly declares the `rails` gem. It recognizes two paths relative to that project.

- `db/schema.rb` containing an Active Record schema definition.
- `db/migrate/<version>_<name>.rb` containing an Active Record migration class. The version is a 3–14 digit sequence or timestamp.

A seed script, migration helper or unrelated Ruby file stays quiet. The check skips block comments and common heredocs so examples inside them cannot supply project or migration evidence. A new file created with the write tool also stays quiet.

### When a deployment can still depend on old data

An old worker can still read a column after a new server stops using it. A rollback that recreates an empty column cannot recover its previous values. `rails-removal` asks about readers, queued jobs and data recovery before anyone applies the migration. It detects an increase in direct `remove_column`, `remove_columns` or `drop_table` calls with simple literal identifiers in a conventionally indented `up` or `change` method. A simple trailing `if column_exists?(...)` or `if table_exists?(...)` still qualifies. The check skips other trailing conditions, `down`, nested blocks, helpers and raw SQL.

### When a snapshot changes directly

A fresh test database can load an edited snapshot while existing installations still lack the change. `rails-snapshot-edit` asks contributors to compare the diff with the migration, verify regeneration after a merge repair and preserve unrelated changes. If migrations belong to another team, hand off the missing change.

Both versions of `db/schema.rb` must contain the standard Rails generated header and a schema definition. The rule compares the sequence of lines for `create_table`, `t.*`, `add_index`, `add_foreign_key` and `add_check_constraint` in the definition. It ignores a version bump, comments and changes to spacing outside quoted strings. Reordering directives can trigger review even when the resulting schema would be equivalent.

## Edit evidence and limits

The three specific rules require a successful native edit with enough information to reconstruct the prior text. Each replacement must occur exactly once when undoing up to 16 edits in reverse order. The limit is 131,072 UTF-16 code units per version. A read, a whole-file write or an ambiguous replacement cannot establish the change. The two removal checks count recognized operations, so replacing one removal with another can escape detection. These checks recognize common source patterns without running a language parser.

A specific Rails edit gets only the matching specific reminder. An earlier general read reminder does not consume it. Disabling the specific rule restores the general `rails-migration` reminder when it is still available.

## Scope and controls

[Automatic stack discovery](cli-and-configuration.md#automatic-stack-packs) checks root files and tracked files at most three folders down. At the file operation, the adapter checks ownership again. A declaration in a sibling project cannot supply evidence. The checks skip common test, example and dependency folders, linked owner manifests, paths outside the checkout, paths deeper than 32 components and files over 1 MiB.

The [stack signal mechanism](stack-signals.md) records matching rule IDs for replay. It ignores shell-only changes, failed or cancelled operations, chat and review sessions. Disable a rule by its ID in `disabled_rules` when local policy calls for different advice.

These static checks recognize common declarations. They cannot resolve dynamic dependencies, validate complete manifests, tell whether a model edit affects the schema, identify which migrations have been applied or grant permission to change a database.

From the Modulator checkout, run `node --test test/schema-signals.test.mjs` to reproduce detection and delivery in temporary projects. The scenarios use scripted tool results and need no database or model.
