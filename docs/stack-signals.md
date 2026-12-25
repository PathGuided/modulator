# Guidance at a file operation

A project may load several [stack packs](../packs/README.md). In a build, Pi, DSH and OpenCode check the actual file and its nearest project before showing any of these reminders. Each rule can speak once per session, and in Pi, Claude Code and OpenCode again after a [compaction](cli-and-configuration.md#reminders-after-a-compaction) removed its reminder. A reminder neither runs a generator nor gives permission to run it.

| Rule | When it can help | When it stays quiet |
| --- | --- | --- |
| [go-generate](../packs/stack/go/pack.json) | A native read, edit or write touches a Go file with a standard generated header under a Go module. Trace the generator and change the inputs. | A handwritten file, an example of the header in code, or a file without a readable owning module. |
| [prisma-client](../packs/stack/prisma/pack.json) | A native edit or write touches a schema with a Prisma client generator in a package that declares `prisma` or `@prisma/client`. Check which callers and types need refreshing. | A read, a schema without a client generator, or a sibling package without the dependency. |

For example, changing `apps/shop/prisma/schema.prisma` can affect queries in the shop app. Check that package’s generation scripts and local instructions. If CI owns generation, leave the generated files alone. A schema edit alone tells us neither whether types changed nor whether a migration is authorized.

## When an edit changes the risk

The [behavior catalog](../research/behavior/catalog.tsv) identifies generated-code ownership, stale clients, server boundaries and SDK compatibility as concerns in project instructions. A generic reminder can arrive on a read, long before the edit that creates the problem. Each rule below gets its own turn to speak after a successful native edit. These checks identify review opportunities. Whether they improve the result needs a separate experiment.

| Rule | Evidence in the edited file | Why intervene here |
| --- | --- | --- |
| [go-generated-edit](../packs/stack/go/pack.json) | Both versions have a standard generated header in an owning Go module. The text after the package clause changes after stripping ordinary comments. | A patch to a generated symbol can disappear on the next run. Trace it to the generator input and preserve unrelated work. This reminder replaces `go-generate` for that edit. Disabling it restores the general rule. |
| [prisma-output-edit](../packs/stack/prisma/pack.json) | Both versions of a JS or TS file carry the Prisma generated banner. The file sits inside a [client generator output](https://www.prisma.io/docs/orm/v7/prisma-schema/overview/generators) declared relative to a schema in the owning package. | A hand-edited type can mask a problem in the schema or caller. Check the source before the client is regenerated. A CI-owned generation step stays with CI. |
| [next-client-server](../packs/stack/nextjs/pack.json) | An App Router page or layout newly combines a leading `'use client'` directive with `import 'server-only'` or a runtime import from `next/headers`. Either side can be new. | The [client boundary](https://nextjs.org/docs/app/getting-started/server-and-client-components) now includes a server dependency. Isolate the interaction and keep sensitive request data on the server. Type-only imports, existing conflicts and packages declaring both routers stay quiet. |
| [expo-native-dependency](../packs/stack/expo/pack.json) | Both manifests declare `expo` and `react-native` in runtime dependencies. A supported native dependency is added or its version changes, subject to [Expo installer exclusions](https://docs.expo.dev/versions/latest/config/package-json/). | A JavaScript dependency change may require different native permissions, plugin configuration or a refreshed development build. Check the [SDK and native workflow](https://docs.expo.dev/workflow/using-libraries/) before proposing installs. The reminder makes no claim of a version mismatch. |

The Expo check recognizes simple numeric versions with optional `~` or `^` for `expo-audio`, `expo-camera`, `expo-contacts`, `expo-image-picker`, `expo-local-authentication`, `expo-location`, `expo-notifications` and `expo-secure-store`. It uses the same [installed or declared version evidence](behavior-context.md) as API guidance. It skips removal, development-only dependencies and workspace aliases.

Prisma requires a literal relative output directory. A folder name like `generated/` alone cannot qualify. Custom banners and nested packages can prevent detection. Go changes to formatting inside the body can still qualify. Neither check identifies whether the edit was a sanctioned repair.

## When several rules match the same edit

An edit to a Next.js route can introduce an unsafe type assertion and trigger a typecheck. The default limit is two messages per turn. When an edit-only stack reminder competes for space, Modulator gives it a slot ahead of a verification reminder and general context for that edit. In this example the agent sees the type warning and the typecheck, even if this is its first contact with the route.

If the same edit also creates a client and server conflict, the two edit-specific messages can take both slots. The typecheck still holds the finish until its requirement is met. Hosts that tie verification to message selection keep their original order. Team precedence and the stable rule ID order within each group still apply. Messages already sent earlier in the turn still count toward the limit.

## Limits and controls

- The Go check recognizes a line starting with `// Code generated ` and ending with ` DO NOT EDIT.` in the leading comments within the first 16 KiB. It does not identify the generator executable.
- The Prisma check recognizes `schema.prisma` and `prisma/schema.prisma` relative to the nearest package. It looks for a generator block with a literal `prisma-client` or `prisma-client-js` provider. Custom locations and split schemas can go undetected.
- Detection skips common fixture, test and dependency folders, paths deeper than 32 components, files over 1 MiB except for Go header reads, and links outside the checkout. A malformed or linked owner manifest cannot supply evidence from an ancestor. Failed and cancelled tools do not qualify. Shell-only changes are outside this detector.
- Use `modulator explain` to inspect loaded packs. [Explicit stack selection](cli-and-configuration.md#automatic-stack-packs) replaces automatic discovery. Disable a rule by its ID in `disabled_rules` without affecting other checks.
- The `stack_signal` detector replays the adapter’s recorded signal IDs. It does not open files during replay. The signal list carries no source text.

Run `node --test test/stack-signals.test.mjs test/framework-context.test.mjs` for offline examples of delivery, suppression and replay.

## Type safety, fallible functions and server boundaries

- **TypeScript** — `typescript-safety` compares the count of line directives `@ts-ignore` and `@ts-nocheck` and casts `as any` and `as unknown as` before and after a native edit in a TypeScript project. A replacement of one escape with another can go undetected.
- **Rust** — `rust-error` looks for an increase in panic sites such as `unwrap()` or `expect()` inside functions returning `Result` in a Cargo package’s `src/` tree. It skips ordinary test functions and test modules, then checks later production functions. It cannot decide whether a panic is justified.
- **Next.js** — `next-boundary` looks for a server import when reading an App Router page or layout. It skips type-only imports, explicit client components and ambiguous Expo routes. The [version reminder](behavior-context.md) may also apply.

For TypeScript, Rust and the four edit checks above, the adapter uses the current file and up to 16 exact replacements to reconstruct the previous text. Each replacement must have a single, nonempty match. Files and reconstructed inputs are limited to 131,072 UTF-16 code units. Missing edits, ambiguous anchors, whole-file writes and shell edits stay silent. The comparisons use lexical patterns. Macros, unusual quoting, nested functions and generated code can fool them. Only IDs enter the signal list. Expo records bounded version facts separately.

For guidance after a failed build, migration or dependency check, see [stack diagnostic recovery](stack-diagnostics.md).
