// node --test test/build-tool-signals.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { stackFileFacts } from '../src/adapters/stack-signals.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { buildToolScenarios } from '../src/eval/build-tool-scenarios.mjs';
import { runCoverageScreen } from '../src/eval/coverage-screen.mjs';
import { discoverPacks } from '../src/packs/index.mjs';

const jar = 'shop/gradle/wrapper/gradle-wrapper.jar';
const properties = 'shop/gradle/wrapper/gradle-wrapper.properties';
const url = 'distributionUrl=https\\://mirror.invalid/dists/gradle-8.10.2-bin.zip';
const archive = url + '\ndistributionSha256Sum=' + 'a'.repeat(64) + '\n';
const launcher = 'CLASSPATH="$APP_HOME/gradle/wrapper/gradle-wrapper.jar"\nexec java -cp "$CLASSPATH" org.gradle.wrapper.GradleWrapperMain';
const script = 'plugins { java }';
const settings = 'rootProject.name = "shop"\ninclude(":cart")\ninclude(":orders")';
const config = 'fix = true\n';
const source = 'service/src/export.py';

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'modulator-build-tools-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(path, text) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    return path;
  }
  function setup() {
    write(jar, 'inert placeholder');
    write(properties, archive);
    write('shop/gradlew', launcher);
    write('shop/settings.gradle.kts', settings);
    write('shop/cart/build.gradle.kts', script);
    write('service/ruff.toml', config);
    write(source, 'import csv');
  }
  function discover() {
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', '-f', '.'], { cwd: root });
    const result = discoverPacks({ registry: createDefaultRegistry(), repoPath: root, detectStacks: true, includeUniversal: false });
    assert.ok(result.ok, result.errors.join('\n'));
    return Object.fromEntries(result.packs.map(p => [p.pack_id, p.detected_from]));
  }
  const facts = (path, tool = 'read', input) => stackFileFacts({ usesDetector: () => true }, root, 'build', tool, path, input);
  const hits = (...args) => facts(...args).stack_signals ?? [];
  return { root, write, setup, discover, facts, hits };
}

test('Gradle scopes a complete wrapper to its build and literal direct includes', t => {
  const { setup, hits, write } = project(t);
  setup();
  const cart = 'shop/cart/build.gradle.kts';
  const expected = ['gradle-wrapper'];
  assert.deepEqual(hits(cart), expected);
  assert.deepEqual(hits('shop/settings.gradle.kts'), expected);
  assert.deepEqual(hits(write('shop/build.gradle', script), 'edit'), expected);
  assert.deepEqual(hits(write('shop/other/build.gradle.kts', script)), []);
  assert.deepEqual(hits(write('sibling/build.gradle', script)), []);
  assert.deepEqual(hits(write('shop/cart/src/main/java/Cart.java', 'class Cart {}')), []);
  for (const text of ['// include(":cart")', '/*\ninclude(":cart")\n*/', settings + '\nproject(":cart").projectDir = file("x")']) {
    write('shop/settings.gradle.kts', text);
    assert.deepEqual(hits(cart), []);
  }
  for (const text of [
    'include(":orders", ":cart") // production modules',
    "include ':cart'", "include ':orders', 'cart'",
  ]) {
    write('shop/settings.gradle.kts', text);
    assert.deepEqual(hits(cart), expected, text);
  }
  for (const text of [
    'include(":cart:checkout", ":orders")', 'include(":cart", other)',
    'include(":orders") // include(":cart")', 'include(":orders", ":cart-api")',
  ]) {
    write('shop/settings.gradle.kts', text);
    assert.deepEqual(hits(cart), [], text);
  }
  write('shop/settings.gradle.kts', settings);
  write('shop/cart/settings.gradle', 'rootProject.name = "independent"');
  assert.deepEqual(hits(cart), []);
});

test('Gradle ignores license headers and standalone line comments without hiding ambiguous ownership', t => {
  const { setup, hits, write } = project(t);
  setup();
  const license = '/*\r\n * Copyright Example\r\n * SPDX-License-Identifier: MIT\r\n */\r\n';
  const cart = 'shop/cart/build.gradle.kts';
  const check = text => {
    write('shop/settings.gradle.kts', text);
    return hits(cart);
  };
  assert.deepEqual(check(license + settings), ['gradle-wrapper']);
  assert.deepEqual(check('  // includeBuild("old")\ninclude(":orders", ":cart")'), ['gradle-wrapper']);
  assert.deepEqual(check(license + settings + '\n// project(":cart").projectDir = file("old")'), ['gradle-wrapper']);
  for (const text of [
    license + settings + '\nincludeBuild("other")',
    license + settings + '\nproject(":cart").projectDir = file("other")',
    '/* unfinished\n' + settings,
    '/* outer\n/* inner */\n' + settings + '\n*/',
    '/*\ninclude(":cart")\n*/\ninclude(":orders")',
    '/* license */ includeBuild("other")\n' + settings,
  ]) assert.deepEqual(check(text), [], text);
});

test('wrapper detection rejects partial, linked and unpinned tooling and recognizes batch launchers', t => {
  const { root, write, setup, discover, hits } = project(t);
  setup();
  const file = 'shop/settings.gradle.kts';
  for (const bad of [url.replace('8.10.2', 'latest'), url + '\n' + url, '#' + url, url + '\ndistributionSha256Sum=bad']) {
    write(properties, bad);
    assert.deepEqual(hits(file), []);
  }
  write(properties, url);
  write('shop/gradlew', '# gradle/wrapper/gradle-wrapper.jar org.gradle.wrapper.GradleWrapperMain');
  assert.deepEqual(hits(file), []);
  assert.equal(discover()['pathguided-stack-gradle'], undefined);
  write('shop/gradlew.bat', 'java -jar "%APP_HOME%\\gradle\\wrapper\\gradle-wrapper.jar"');
  assert.deepEqual(hits(file), ['gradle-wrapper']);
  assert.equal(discover()['pathguided-stack-gradle'], 'shop/gradlew.bat');
  rmSync(join(root, jar));
  assert.deepEqual(hits(file), []);
  symlinkSync(join(root, properties), join(root, jar));
  assert.deepEqual(hits(file), []);
  assert.equal(discover()['pathguided-stack-gradle'], undefined);
});

test('a pinned archive change is distinct from a mirror move and a reconciled checksum', t => {
  const { setup, write, hits } = project(t);
  setup();
  const change = (oldText, newText) => hits(write(properties, newText), 'edit', { oldText, newText });
  const prior = archive.replace('8.10.2', '8.10.1');
  assert.deepEqual(change(prior, archive), ['gradle-wrapper-checksum']);
  assert.deepEqual(change(prior, url), ['gradle-wrapper-checksum']);
  assert.deepEqual(change(prior, archive.replace('a'.repeat(64), 'b'.repeat(64))), []);
  assert.deepEqual(change(archive, archive.replace('mirror.invalid', 'alt.invalid')), []);
  assert.deepEqual(change(url, archive.replace('bin', 'all')), []);
  assert.deepEqual(hits(properties), []);
  assert.deepEqual(hits(properties, 'edit'), []);
});

test('Ruff recognizes explicit automatic fixes and ignores comments, examples, inheritance and other settings', t => {
  const { write, hits } = project(t);
  write(source, 'import csv');
  const path = 'service/pyproject.toml';
  for (const text of [
    '[tool.ruff]\nfix = true # apply', '[project]\nname="service"\n[tool.ruff]\nfix-only=true',
    '[tool.ruff]\nfix = false\nfix-only = true', '[tool.ruff]\nfix-only=true\nfix=false',
    '[tool.ruff]\nfix-only = false\nfix = true',
  ]) {
    assert.deepEqual(hits(write(path, text)), []);
    assert.deepEqual(hits(source), ['ruff-write-mode']);
    assert.deepEqual(hits(source, 'edit'), []);
  }
  for (const text of [
    '[tool.ruff.lint]\nfix=true', '[tool.ruff]\nunsafe-fixes=true', '[tool.ruff]\nfix=false',
    '[tool.ruff]\nfix=false\nfix-only=false', '[tool.ruff]\nfix=false\nfix-only=true\nfix-only=false',
    '[tool.ruff]\n# fix = true', '[tool.ruff]\nfix="true"', '[tool.ruff]\nfix=true\nfix=false',
    '[tool.ruff]\nfix=true\nextend="../ruff.toml"', '[tool.other]\nfix=true',
    '[project]\ndescription="""\n[tool.ruff]\nfix=true\n"""', '[tool.ruff]\n[tool.other]\nfix=true',
  ]) {
    write(path, text);
    assert.deepEqual(hits(source), [], text);
  }
});

test('Ruff respects competing configs and nested Python project boundaries', t => {
  const { setup, write, discover, hits } = project(t);
  setup();
  assert.deepEqual(hits(source), ['ruff-write-mode']);
  assert.deepEqual(hits('service/ruff.toml'), ['ruff-write-mode']);
  assert.deepEqual(hits(write('service/child/pyproject.toml', '[project]')), []);
  assert.deepEqual(hits(write('service/child/task.py', 'import csv')), []);
  assert.deepEqual(hits(write('other/task.py', 'import csv')), []);
  assert.deepEqual(hits(write('service/.venv/task.py', 'import csv')), []);
  assert.deepEqual(hits(write('service/tests/task.py', 'import csv')), []);
  write('service/.ruff.toml', 'fix = false');
  assert.deepEqual(hits(source), []);
  assert.deepEqual(hits('service/ruff.toml'), []);
  assert.equal(discover()['pathguided-stack-ruff'], 'service/.ruff.toml');
});

test('Ruff diagnostics need project configuration but no automatic writes', t => {
  const { write, discover, hits } = project(t);
  const config = 'service/pyproject.toml';
  write(source, 'import csv');
  for (const text of [
    '[tool.ruff]\nline-length = 99', '[tool.ruff]\nfix = false',
    '[tool.ruff.lint] # local checks\nselect = ["F"]',
  ]) {
    write(config, text);
    assert.equal(discover()['pathguided-stack-ruff'], config);
    assert.deepEqual(hits(source), []);
  }
  for (const text of [
    '[tool.ruffle]', '# [tool.ruff]', '[project]\ndependencies = ["ruff"]',
    "[project]\ndescription = '''\n[tool.ruff]\n'''",
  ]) {
    write(config, text);
    assert.equal(discover()['pathguided-stack-ruff'], undefined);
  }
});

test('development scenarios agree with actual mixed-checkout facts and deliver the named reminders offline', async t => {
  const { setup, discover, facts } = project(t);
  setup();
  assert.deepEqual(discover(), { 'pathguided-stack-gradle': 'shop/gradlew', 'pathguided-stack-ruff': 'service/ruff.toml' });
  for (const item of buildToolScenarios) {
    const [event] = item.events;
    const input = event.path === properties ? { oldText: '8.10.1', newText: '8.10.2' } : undefined;
    assert.deepEqual(facts(event.path, event.tool, input), event.observations.facts, item.id);
  }
  const result = await runCoverageScreen({ scenarios: buildToolScenarios });
  assert.equal(result.offline, true);
  assert.ok(result.items.every(item => item.trigger === 'hit'));
  assert.ok(result.items.every(item => !/mirror\.invalid|8\.10\.2/.test(item.message)));
});
