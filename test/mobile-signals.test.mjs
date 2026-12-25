// node --test test/mobile-signals.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import { stackFileFacts } from '../src/adapters/stack-signals.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { discoverPacks } from '../src/packs/index.mjs';

const gradle = 'dependencies { implementation("androidx.compose.material3:material3:1.3.0") }';
const kotlin = 'package shop\nimport androidx.compose.material3.Text\n';
const manifest = `// swift-tools-version: 6.0
import PackageDescription
let package = Package(
  name: "Store", platforms: [.iOS(.v16)],
  products: [.library(name: "Store", targets: ["Store"])],
  targets: [
    .target(name: "Store", dependencies: [.target(name: "Dependency")]),
    .target(name: "Custom", path: "Elsewhere"),
    .testTarget(name: "Specs")
  ]
)`;
const pubspec = 'name: shop\ndependencies:\n  flutter: # use local SDK\n    sdk: flutter\n';
const dart = 'import "package:flutter/widgets.dart";\n';

function workspace(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'mobile-signals-'));
  t.after(() => rmSync(tmp, { force: true, recursive: true }));
  const root = join(tmp, 'repo');
  function write(path, text) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    return path;
  }
  const signals = (path, tool = 'read', input) =>
    stackFileFacts({ usesDetector: () => true }, root, 'build', tool, path, input).stack_signals ?? [];
  return { tmp, root, write, signals };
}

test('Compose needs a production source, an active import and its own Gradle evidence', t => {
  const { write, signals } = workspace(t);
  write('build.gradle.kts', gradle);
  const file = 'src/main/java/shop/Cart.kt';
  assert.deepEqual(signals(write(file, kotlin)), ['compose-api']);
  assert.deepEqual(signals(file, 'edit'), []);
  const child = write('feature/src/main/kotlin/Cart.kt', kotlin);
  write('feature/build.gradle', "android { buildFeatures { compose true } }");
  assert.deepEqual(signals(child), ['compose-api']);
  write('feature/build.gradle', 'android { buildFeatures.compose = true }');
  assert.deepEqual(signals(child), ['compose-api']);
  for (const text of [
    'android { buildFeatures.compose = false }\n' + gradle,
    'android { buildFeatures { compose = true } }\nandroid.buildFeatures.compose = false',
    '// ' + gradle, '/* outer /* inner */ ' + gradle + ' */',
    gradle.replace('implementation', 'testImplementation'),
    'android { buildFeatures { compose = false } }\n' + gradle,
  ]) {
    write('feature/build.gradle', text);
    assert.deepEqual(signals(child), []);
  }
  for (const source of [
    'import com.example.compose.Text', 'import androidx.compose.ui.test.junit4.*',
    '/* example\n' + kotlin + '*/', 'val example = """\n' + kotlin + '"""',
  ]) assert.deepEqual(signals(write(file, source)), []);
  for (const path of ['src/androidTest/java/Cart.kt', 'src/commonMain/kotlin/Cart.kt', 'src/main/java/CartTest.kt']) {
    assert.deepEqual(signals(write(path, kotlin)), [], path);
  }
});

test('SwiftUI checks Apple platforms and production target membership, including nested packages', t => {
  const { write, signals } = workspace(t);
  const file = 'Sources/Store/Cart.swift';
  write('Package.swift', manifest);
  assert.deepEqual(signals(write(file, 'import SwiftUI // shipping')), ['swift-ui']);
  assert.deepEqual(signals(write(file, '@preconcurrency import SwiftUI')), ['swift-ui']);
  assert.deepEqual(signals(write(file, 'public import SwiftUI')), ['swift-ui']);
  assert.deepEqual(signals(file, 'write'), []);
  for (const name of ['Specs', 'Custom', 'Dependency', 'Unknown']) {
    assert.deepEqual(signals(write('Sources/' + name + '/Cart.swift', 'import SwiftUI')), [], name);
  }
  assert.deepEqual(signals(write('Tests/Store/Cart.swift', 'import SwiftUI')), []);
  for (const source of ['import UIKit', 'import SwiftUIHelpers', '/*\nimport SwiftUI\n*/', 'let note = """\nimport SwiftUI\n"""']) {
    assert.deepEqual(signals(write(file, source)), []);
  }
  write(file, 'import SwiftUI');
  write('Package.swift', manifest.replace('platforms: [.iOS(.v16)],', ''));
  assert.deepEqual(signals(file), []);
  write('Package.swift', manifest);
  write('Sources/Store/Package.swift', '// unrelated package');
  assert.deepEqual(signals(file), []);
});

test('Flutter checks the SDK in the nearest production dependency list and ignores generated Dart', t => {
  const { write, signals } = workspace(t);
  write('pubspec.yaml', pubspec);
  const file = write('lib/cart.dart', dart);
  assert.deepEqual(signals(file), []);
  assert.deepEqual(signals(file, 'edit'), ['flutter-check']);
  assert.deepEqual(signals(file, 'write'), ['flutter-check']);
  for (const path of ['test/cart.dart', 'lib/cart_test.dart', 'lib/cart.freezed.dart', 'lib/cart.pbjson.dart', 'lib/generated/cart.dart', 'bin/cart.dart']) {
    assert.deepEqual(signals(write(path, dart), 'edit'), [], path);
  }
  assert.deepEqual(signals(write(file, '// GENERATED CODE - DO NOT MODIFY BY HAND\n' + dart), 'edit'), []);
  assert.deepEqual(signals(write(file, '// Generated by a schema tool.\n' + dart), 'edit'), []);
  const nested = write('other/lib/cart.dart', dart);
  write('other/pubspec.yaml', 'dependencies:\n  flutter: { sdk: flutter }');
  assert.deepEqual(signals(nested, 'edit'), ['flutter-check']);
  write('other/pubspec.yaml', pubspec + '    version: ">=3.0.0"\n');
  assert.deepEqual(signals(nested, 'edit'), ['flutter-check']);
  for (const spec of [
    pubspec + '    path: ../flutter', pubspec + '  flutter: { sdk: flutter }',
    'dependencies:\n  flutter: { sdk: flutter, path: ../other }',
    pubspec.replace('dependencies:', 'dev_dependencies:'), 'environment:\n  flutter: ">=3.0.0"',
    pubspec.replace('flutter: #', 'flutter_test: #'), 'dependencies:\n  flutter:\n    git:\n      sdk: flutter',
    'dependencies:\n  flutter:\n    path: ../flutter',
  ]) {
    write('other/pubspec.yaml', spec);
    assert.deepEqual(signals(nested, 'edit'), []);
  }
});

const composable = kotlin + 'import androidx.compose.runtime.*\n@Composable private fun Cart()';
const state = 'var expanded by mutableStateOf(false)';
const view = 'import SwiftUI\nstruct Cart: View';
const observed = '@ObservedObject private var model = CartModel()';
const generator = '// GENERATED CODE - DO NOT MODIFY BY HAND';

test('Compose distinguishes com.example packages from example Android projects', t => {
  const { write, signals } = workspace(t);
  const src = composable + ' { ' + state + ' }';
  for (const root of ['app', 'example/app']) {
    write(root + '/build.gradle.kts', gradle);
    for (const dir of ['java', 'kotlin']) {
      const file = write(root + '/src/main/' + dir + '/com/example/shop/Cart.kt', src);
      assert.deepEqual(signals(file), root === 'app' ? ['compose-api'] : []);
      const edit = { oldText: '', newText: state };
      assert.deepEqual(signals(file, 'edit', edit), root === 'app' ? ['compose-state'] : []);
    }
  }
});

test('Compose state must be newly allocated in the composable itself', t => {
  const { write, signals } = workspace(t);
  write('build.gradle.kts', gradle);
  const path = 'src/main/java/shop/Cart.kt';
  function edit(text, newText = state, oldText = '') {
    return signals(write(path, text), 'edit', { oldText, newText });
  }
  const risky = composable + ' { ' + state + ' }';
  assert.deepEqual(edit(risky), ['compose-state']);
  assert.deepEqual(edit(risky.replace('Cart()', 'Cart(onSave: () -> Unit)')), ['compose-state']);
  assert.deepEqual(edit(risky.replace('Cart()', 'Cart(onSave: () -> Unit = {})')), ['compose-state']);
  const typed = 'val expanded: MutableState<Boolean> = mutableStateOf(false)';
  assert.deepEqual(edit(risky.replace(state, typed), typed), ['compose-state']);
  assert.deepEqual(edit(composable.replace('Cart()', 'Cart(onSave: () -> Unit = { ' + state + ' })') + ' {}'), []);
  assert.deepEqual(edit(risky, 'import androidx.compose.runtime.*'), []);
  assert.deepEqual(edit(risky, state, state.replace('false', 'true')), []);
  assert.deepEqual(edit(risky + '\n// ' + state), []); // Ambiguous replacement
  assert.deepEqual(edit(risky.replace('runtime.*', 'runtime.Composable')), []);
  assert.deepEqual(edit(risky.replace('@Composable', '')), []);
  assert.deepEqual(edit(composable + ' = Unit\nfun init() { ' + state + ' }'), []);
  for (const body of [
    'var expanded by remember { mutableStateOf(false) }',
    'val stable = remember { ' + state + '\n expanded }',
    'onClick { ' + state + ' }',
    '/* commented /* ' + state + ' */ behavior */',
    'val example = """' + state + '"""',
  ]) assert.deepEqual(edit(composable + ' { ' + body + ' }', body), [], body);
  write('build.gradle.kts', 'android { buildFeatures.compose = false }');
  assert.deepEqual(edit(risky), []);
});

test('SwiftUI distinguishes a newly constructed observed object from injection and nested declarations', t => {
  const { write, signals } = workspace(t);
  write('Package.swift', manifest);
  const path = 'Sources/Store/Cart.swift';
  function edit(body, start = view, oldString = '') {
    return signals(write(path, start + ' { ' + body + ' }'), 'edit', { oldString, newString: body });
  }
  assert.deepEqual(edit(observed), ['swift-observed-object']);
  assert.deepEqual(edit('@ObservedObject var model: CartModel = .init()'), ['swift-observed-object']);
  assert.deepEqual(edit(observed, view + ', Equatable'), ['swift-observed-object']);
  assert.deepEqual(edit(observed, view, observed.replace('CartModel', 'OldModel')), []);
  assert.deepEqual(edit(observed, view.replace('View', 'ViewModel')), []);
  for (const body of [
    '@ObservedObject var model: CartModel', '@ObservedObject var model = CartModel.shared',
    '@ObservedObject var model: CartModel = .shared', '@ObservedObject var model: CartModel = .current()',
    '@StateObject private var model = CartModel()', 'struct Helper { ' + observed + ' }',
    '/* ' + observed + ' */', 'let sample = """' + observed + '"""',
  ]) assert.deepEqual(edit(body), [], body);
  write('Package.swift', manifest.replace('.target(name: "Store"', '.testTarget(name: "Store"'));
  assert.deepEqual(edit(observed), []);
});

test('Flutter generated binding edits need a matching filename, leading warning and local SDK owner', t => {
  const { write, signals } = workspace(t);
  write('pubspec.yaml', pubspec);
  const path = 'lib/generated/cart.g.dart';
  const text = generator + '\npart of "cart.dart";';
  assert.deepEqual(signals(write(path, text), 'edit'), ['flutter-generated']);
  assert.deepEqual(signals(path, 'read'), []);
  assert.deepEqual(signals(path, 'write'), []);
  assert.deepEqual(signals(write('lib/cart.pb.dart', '// Generated code. Do not modify.\n' + dart), 'edit'), ['flutter-generated']);
  assert.deepEqual(signals(write('lib/large.g.dart', text + '\n// '.padEnd(1100 * 1024, 'x')), 'edit'), ['flutter-generated'], 'over the source limit');
  assert.deepEqual(signals(write(path, dart + text), 'edit'), []);
  assert.deepEqual(signals(write('lib/cart.dart', text), 'edit'), []);
  assert.deepEqual(signals(write('test/cart.g.dart', text), 'edit'), []);
  write('subpackage/pubspec.yaml', 'name: pure_dart');
  assert.deepEqual(signals(write('subpackage/lib/cart.g.dart', text), 'edit'), []);
});

test('Pi discovers three mobile stacks and delivers only the relevant reminder once in a mixed workspace', async t => {
  const { root, tmp, write } = workspace(t);
  write('apps/android/build.gradle', "dependencies { implementation 'androidx.compose.ui:ui:1.6.0' }");
  write('apps/android/demo/build.gradle.kts', gradle);
  write('apps/ios/Package.swift', manifest);
  write('apps/mobile/pubspec.yaml', pubspec);
  const android = write('apps/android/src/main/java/shop/Checkout.kt', kotlin);
  const ios = write('apps/ios/Sources/Store/CartView.swift', 'import SwiftUI\n');
  const mobile = write('apps/mobile/lib/cart.dart', dart);
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  const registry = createDefaultRegistry();
  const found = discoverPacks({ registry, repoPath: root, detectStacks: true, includeUniversal: false });
  assert.ok(found.ok, found.errors.join('\n'));
  assert.deepEqual(Object.fromEntries(found.packs.map(p => [p.pack_id, p.detected_from])), {
    'pathguided-stack-jetpack-compose': 'apps/android/build.gradle',
    'pathguided-stack-swiftui': 'apps/ios/Package.swift',
    'pathguided-stack-flutter': 'apps/mobile/pubspec.yaml',
  });
  const adapter = createPiAdapter({ cwd: root, scratchDir: join(tmp, 'scratch') });
  const engine = createEngine({ registry, capabilities: adapter.getCapabilities(), packs: found.packs.map(p => p.pack) });
  const pi = createPiHookController({ cwd: root, role: 'build', adapter, engine });
  await pi.onSessionStart({ session_id: 'mobile' });
  let call = 0;
  async function result(toolName, path, isError = false, input = {}) {
    await pi.onTurnStart();
    const event = { toolName, toolCallId: String(++call), input: { path, ...input } };
    await pi.onToolCall(event);
    const response = await pi.onToolResult({ ...event, isError, content: [{ type: 'text', text: 'ok' }] });
    return response?.content.at(-1).text;
  }
  for (const [tool, path, label] of [['read', android, /Compose/], ['read', ios, /SwiftUI/], ['edit', mobile, /Flutter/]]) {
    assert.equal(await result(tool, path, true), undefined);
    assert.match(await result(tool, path), label);
    assert.equal(await result(tool, path), undefined);
  }
  // The first reminders have already fired. Targeted edits have separate limits.
  for (const [path, source, newText, label] of [
    [android, composable + ' { ' + state + ' }', state, /mutableStateOf/],
    [ios, view + ' { ' + observed + ' }', observed, /@ObservedObject/],
    ['apps/mobile/lib/cart.g.dart', generator + '\npart of "cart.dart";', 'part of "cart.dart";', /generator warning/],
  ]) {
    write(path, source);
    const input = { oldText: '', newText };
    assert.equal(await result('edit', path, true, input), undefined);
    assert.match(await result('edit', path, false, input), label);
    assert.equal(await result('edit', path, false, input), undefined);
  }
  assert.deepEqual(engine.getOpenObligations('mobile'), []);
});
