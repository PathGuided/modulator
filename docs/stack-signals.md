# Guidance at a file operation

A project may load several [stack packs](../packs/README.md). In a build, Pi, DSH and OpenCode check the actual file and its nearest project before showing any of these reminders. Each rule can speak once per session. A reminder neither runs a generator nor gives permission to run it.

| Rule | When it can help | When it stays quiet |
| --- | --- | --- |
| [go-generate](../packs/stack/go/pack.json) | A native read, edit or write touches a Go file with a standard generated header under a Go module. Trace the generator and change the inputs. | A handwritten file, an example of the header in code, or a file without a readable owning module. |
| [prisma-client](../packs/stack/prisma/pack.json) | A native edit or write touches a schema with a Prisma client generator in a package that declares `prisma` or `@prisma/client`. Check which callers and types need refreshing. | A read, a schema without a client generator, or a sibling package without the dependency. |

For example, changing `apps/shop/prisma/schema.prisma` can affect queries in the shop app. Check that package’s generation scripts and local instructions. If CI owns generation, leave the generated files alone. A schema edit alone tells us neither whether types changed nor whether a migration is authorized.

## Limits and controls

- The Go check recognizes a line starting with `// Code generated ` and ending with ` DO NOT EDIT.` in the leading comments within the first 16 KiB. It does not identify the generator executable.
- The Prisma check recognizes `schema.prisma` and `prisma/schema.prisma` relative to the nearest package. It looks for a generator block with a literal `prisma-client` or `prisma-client-js` provider. Custom locations and split schemas can go undetected.
- Detection skips common fixture, test and dependency folders, paths deeper than 32 components, files over 1 MiB except for Go header reads, and links outside the checkout. A malformed or linked owner manifest cannot supply evidence from an ancestor. Failed and cancelled tools do not qualify. Shell-only changes are outside this detector.
- Use `modulator explain` to inspect loaded packs. [Explicit stack selection](cli-and-configuration.md#automatic-stack-packs) replaces automatic discovery. Disable either rule by its ID in `disabled_rules` without affecting other checks.
- The `stack_signal` detector replays the adapter’s recorded signal IDs. It does not open files during replay. The signal list carries no source text.

Run `node --test test/stack-signals.test.mjs` for offline examples of delivery, suppression and replay.
