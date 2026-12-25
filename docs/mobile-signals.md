# Mobile guidance in a mixed checkout

A repository can contain Android, Apple and Flutter projects alongside shared code. [Automatic discovery](cli-and-configuration.md#automatic-stack-packs) makes each matching pack available. The file operation and the nearest build manifest decide which reminder appears. For example, reading a Kotlin test or a Swift file in an undeclared target leaves the corresponding reminder available for the next eligible read.

| Pack and rule | Evidence in the owning project | Trigger in a build |
| --- | --- | --- |
| [Jetpack Compose](../packs/stack/jetpack-compose/pack.json) · `compose-api` | `build.gradle.kts` or `build.gradle` enables Compose in Android build features or names an AndroidX Compose dependency through `implementation` or `api`. | Read a Kotlin file in `src/main/java/` or `src/main/kotlin/` with an AndroidX Compose import. Check the component against the resolved libraries, especially for Material and Material 3. |
| [SwiftUI](../packs/stack/swiftui/pack.json) · `swift-ui` | `Package.swift` declares an Apple deployment platform and a production target. | Read a Swift file with `import SwiftUI` under `Sources/<target>/`. Review API availability and state ownership across the view lifecycle. |
| [Flutter](../packs/stack/flutter/pack.json) · `flutter-check` | `pubspec.yaml` declares a direct `flutter` dependency with `sdk: flutter`. | Edit or write Dart code under `lib/`. Check which local wrapper and SDK the package uses before choosing analysis or a focused test. |

Only successful native file operations in `build` qualify. Each rule can speak once per session. Failed reads, shell commands, common test locations and files outside the checkout stay quiet. These [file reminders](stack-signals.md) never run tools, impose finish checks or grant permission to run a command.

If the project requires a current local check in each affected Flutter package, the separate [flutter-strict profile](../packs/stack/flutter-strict/README.md) adds that finish requirement by explicit selection. For teams enabling both Flutter packs, disabling `flutter-check` keeps the generated-file advice and avoids duplicate reminders about verification.

## Reminders after an edit

Each of these rules has its own session limit. An earlier API or SDK reminder leaves the corresponding edit rule available.

- **`compose-state`** looks for a new local `val` or `var` that assigns or delegates directly to `mutableStateOf` inside an imported AndroidX `@Composable` function. Ask which owner should retain the value and which keys should reset it. A value created inside `remember` or an event callback stays quiet.
- **`swift-observed-object`** looks for a new `@ObservedObject` property initialized with a constructor such as `CartModel()` in a SwiftUI `View` struct. Check whether the view owns the model or receives it from its parent. Injection, shared instances and `@StateObject` stay quiet.
- **`flutter-generated`** looks for a direct edit under `lib/` with both a generated suffix (such as `.g.dart` or `.freezed.dart`) and a generator warning against manual changes on the first line. Check the generator input and who may regenerate. Reads and whole-file writes stay quiet.

The two state checks compare direct declarations in the saved source with the file reconstructed from exact replacements. The count must increase. They skip ambiguous replacements, whole-file writes, files over 128 Ki characters and edits with more than 16 replacements. They recognize simple declarations and imports. Aliases, nested scopes and complex signatures can hide a match.

## Boundaries

- A closer manifest stops the search, including when it cannot supply enough evidence. Naming a pack explicitly still requires a qualifying operation and local evidence.
- Compose checks literal dependency coordinates and simple build features. Shared source sets, custom layouts and builds that rely solely on aliases can go undetected.
- Swift detection reads literal Swift Package Manager platform and target lists. Custom source paths, explicit file lists, excluded paths, test targets and Xcode-only projects are outside this check.
- Flutter accepts a direct SDK entry in a block or a single-field inline map. Conflicting sources or duplicate Flutter entries keep the reminder silent. A development-only Flutter dependency or an SDK version constraint alone cannot activate the pack. The SDK reminder skips common generated filenames and files with a generated-code header.
- These checks read bounded source and manifest text. They cannot resolve conditional compilation, install or inspect an SDK, or establish the actual version used by a build. The event records only the matching signal IDs for these rules.

Run `node --test test/mobile-signals.test.mjs` from the repository root for offline examples of project detection, negative cases and delivery.
