# Framework guidance in a mixed workspace

A checkout can contain a web app, a mobile app and a shared library. Loading both framework packs makes both rules available. **The file the agent touches determines which reminder it receives.** The goal is to catch a decision made from memory while the agent can still check the relevant API.

For example, suppose each folder under `apps/` has its own `package.json`.

| File the agent reads | Dependency in the owning package | Reminder in an active build |
| --- | --- | --- |
| `apps/web/src/app/page.tsx` | `next` with 16.2.1 installed at the checkout root | Check the installed Next.js guide if available, or a matching reference. The reminder includes 16.2.1. |
| `apps/mobile/app/index.tsx` | `expo` declared as `~55.0.0`, no local installation | Confirm the SDK and consult its API reference. The reminder labels major 55 as unconfirmed. |
| `apps/shared/app/index.tsx` | Neither | None |
| `apps/web/src/lib/format.ts` | `next` | None |

## When a reminder appears

1. At startup, [automatic stack detection](cli-and-configuration.md#automatic-stack-packs) looks for `next` and `expo` in `dependencies` or `devDependencies`. Run `modulator explain` from the project to see which manifests caused a pack to load. An explicit stack selection such as `"stacks": ["nextjs", "expo"]` in `.modulator/config.json` replaces discovery. It leaves the file checks in place.
2. In `build`, Pi, DSH and OpenCode resolve a file's path within the project. After a successful `read`, `edit` or `write`, the rule requires the same dependency in the nearest package manifest. An unreadable, linked or malformed manifest stops the search. A nested package cannot inherit a parent app's dependency.
3. The JavaScript or TypeScript file must match one of the locations below, relative to that package. If a single package declares both frameworks, files in the shared `app/` locations produce no reminder.

| Pack and rule | Locations |
| --- | --- |
| [Next.js](../packs/stack/nextjs/pack.json) · `nextjs-api-reference` | `app/`, `pages/`, `src/app/`, `src/pages/`, root `next.config` files, and `middleware`, `proxy` or `instrumentation` files at the package root or in `src/` |
| [Expo](../packs/stack/expo/pack.json) · `expo-api-reference` | `app/`, `src/app/`, root `App` components and `app.config` scripts |

The path filter skips common test, fixture, generated and dependency directories, declaration files, `.test` and `.spec` files, and paths longer than 32 components. It does not parse imports. A helper inside a route directory may still qualify. Files changed only through a shell command do not qualify.

Both rules use `tell`. Each allows two reminders per session, with an eight-turn cooldown shared across packages for that rule. They never block a finish, run a command, fetch a reference or require proof that the agent followed the advice. The offline tests check delivery in active mode. Measuring whether the advice improves code needs a separate comparison.

## Version evidence and team rules

Starting at the owning package and moving toward the project root, Modulator looks for the nearest `node_modules/next` or `node_modules/expo`. This includes hoisted packages. It reads a bounded `package.json` inside the project and requires the matching name and a numeric release like `16.2.1`. A broken installation or prerelease cannot supply a confirmed version. Without that evidence the reminder can show a declared major from a simple dependency such as `^16.0.0`, or say the version is unknown. It never quotes a raw dependency string.

To limit a team rule to an installed major, use the following `when` clause. A declaration alone cannot trigger it.

```json
{
  "event": "tool_result",
  "role": "build",
  "detector": "framework_source",
  "params": { "framework": "nextjs", "major": 16 }
}
```

The detector accepts `nextjs` or `expo`. Omit `major` to allow unconfirmed versions. The `{framework_version}` placeholder renders the evidence. The detector uses the adapter's recorded facts, so replay can evaluate an event without reading today's checkout.

Run `node --test test/framework-context.test.mjs` from this repository to exercise the example and adapter hooks offline.
