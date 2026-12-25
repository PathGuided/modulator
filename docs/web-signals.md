# Web component guidance

Each reminder can fire once per build session. A read can orient the agent before it edits. A separate check looks for evidence of a new mistake. [Pack discovery](cli-and-configuration.md#automatic-stack-packs) uses project manifests to load candidates. At read time the adapter checks the nearest owner again and looks for the relevant API. This keeps a React dependency elsewhere in a workspace from turning every TSX file into a React component.

| Rule | Evidence in the owning project | What to check |
| --- | --- | --- |
| [react-hooks](../packs/stack/react/pack.json) | A React dependency and a call to a directly imported React effect hook in JS, JSX, TS or TSX | Keep hook order stable. Check cleanup and dependencies for subscriptions. |
| [angular-components](../packs/stack/angular/pack.json) | An `@angular/core` dependency and a TypeScript component decorator imported from it | Determine which component or module supplies the template dependencies. |
| [vue-api](../packs/stack/vue/pack.json) | A Vue dependency and `defineProps` in a Vue single-file component’s `script setup` | Preserve reactive updates without mutating the parent’s values. |
| [convex-docs](../packs/stack/convex/pack.json) | A Convex dependency and a function registered through the package’s `convex/_generated/server` module | Check local generated guidance and types before changing a function contract. |
| [valdi-api](../packs/stack/valdi/pack.json) | A Valdi Bazel declaration or `valdi_core` dependency and a TSX class extending an imported Valdi component | Follow the render lifecycle of the target framework. |

## Review new risks after an edit

These rules compare the current file with the [reconstructed previous text](stack-signals.md#type-safety-fallible-functions-and-server-boundaries) after a successful native edit. They require an increase in the number of matching sites. Existing problems, ambiguous replacements and full rewrites stay silent. A read reminder does not consume the edit reminder.

| Rule | Potential consequence and evidence | Close alternative left alone |
| --- | --- | --- |
| `react-hook-order` | A new hook immediately under a condition or after a guarded return can change [hook order](https://react.dev/reference/rules/rules-of-hooks). | A guard inside an effect, or a branch that completes before an unconditional hook. |
| `react-async-effect` | An async [effect callback](https://react.dev/reference/react/useEffect) returns a promise where React expects optional cleanup. | Starting an async function inside a synchronous callback. |
| `angular-import-scope` | An explicitly non-standalone component now declares its own [imports](https://angular.dev/api/core/Component). | Imports on a standalone component or in a nested provider. |
| `vue-prop-mutation` | A direct prop write or in-place array operation through a `defineProps` binding can [change parent state](https://vuejs.org/guide/components/props.html#mutating-object-array-props). | Sorting a copy. |
| `convex-arguments` | A public Convex handler takes a second argument in an arrow function, function expression or object method without a visible [runtime argument validator](https://docs.convex.dev/functions/validation). | Internal functions, a handler that only takes a context or a validator provided through an object spread. |
| `valdi-react-hook` | A newly introduced React hook in a Valdi component file can indicate a renderer mix-up. Check ownership before changing the lifecycle. | An instance method with a similar name. A separate React component in the same file can still be a false positive. |

For Vue `push` and `pop`, the prop needs a recognizable array declaration because navigation objects have methods with the same names. Untyped arrays can go undetected. Valdi checks the workspace, build and package declarations together in the nearest marked directory. A nested project cannot acquire a match solely from a parent declaration.

The comparisons recognize common syntax. A one-for-one replacement, a local alias or a complex guard may evade them. The object checks skip computed keys and spreads. They cannot prove a component is correct. No rule here blocks a finish or executes a command.

## Version evidence and scope

The JavaScript package checks read dependencies and development dependencies from the nearest `package.json`. Their messages distinguish a local or hoisted release from a declared major or an unknown version. A team rule can set `when.params` to `{"signal":"angular-components","major":19}` on the `stack_signal` detector to require an installed Angular 19 release. Declared ranges, prereleases, a different framework’s version and missing installations cannot satisfy the condition. Valdi uses target evidence only.

These lexical checks favor direct named imports. They can miss aliases, re-exports, indirect functions, complex handler types and generated or custom build layouts. The package checks skip source beyond 262,144 UTF-16 code units. An API match makes the guidance relevant. It cannot show that the code is incorrect. The signal facts keep IDs and version evidence only. They contain no file contents. Disable an individual rule by ID in `disabled_rules`.

Run `node --test test/web-signals.test.mjs` for a mixed project, silent cases and version replay.
