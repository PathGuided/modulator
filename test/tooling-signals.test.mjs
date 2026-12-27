// node --test test/tooling-signals.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { inspectStackFile, stackFileFacts } from '../src/adapters/stack-signals.mjs';
import { createStubAdapter, SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { discoverPacks } from '../src/packs/index.mjs';

const python = '[project]\nname = "receipts"\n';
const js = '{"name":"web","packageManager":"pnpm@10.1.0"}';
const compose = 'services:\n  # private\n  worker:\n    image: example.invalid/private-worker\n';
const network = '# private\nresource "example_subnet" "app" {\n  cidr = "10.0.0.0/24"\n}\n';

function project(t) {
  const outer = mkdtempSync(join(tmpdir(), 'modulator-tooling-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const root = join(outer, 'checkout');
  mkdirSync(root);
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    return path;
  };
  const track = () => {
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', '-f', '.'], { cwd: root });
  };
  const match = (path, tool = 'read', input) => inspectStackFile(root, path, tool, undefined, input).filter(c => c.matched).map(c => c.signal);
  const registry = createDefaultRegistry();
  const discover = () => {
    const result = discoverPacks({ repoPath: root, registry, detectStacks: true, includeUniversal: false });
    assert.equal(result.ok, true, result.errors.join('\n'));
    return result.packs;
  };
  return { root, write, track, discover, match, registry };
}

test('uv and pnpm evidence belongs to the touched manifest and stops on conflicting locks', t => {
  const { root, write, match, discover } = project(t);
  write('uv.lock', '');
  write('pnpm-lock.yaml', '');
  const py = write('pyproject.toml', python);
  const pkg = write('package.json', '{"name":"app"}');
  assert.deepEqual(match(py), ['python-env']);
  assert.deepEqual(match(pkg, 'edit'), ['pnpm-choice']);
  assert.equal(discover().length, 2);
  assert.deepEqual(match(write('other/pyproject.toml', python)), []);
  assert.deepEqual(match(write('other/package.json', '{}')), []);
  assert.deepEqual(match(write('other/pyproject.toml', '[tool.uv.workspace]\nmembers = ["src"]')), ['python-env']);
  assert.deepEqual(match(write('other/package.json', js), 'write'), ['pnpm-choice']);
  assert.deepEqual(match(write(py, '[tool.uv]\nmanaged = false')), []);
  assert.deepEqual(match(write(pkg, '{"packageManager":"npm@10"}')), []);
  assert.deepEqual(match(write(pkg, '{"packageManager":true}')), []);
  assert.deepEqual(match(write(pkg, '{"devEngines":{"packageManager":{"name":"yarn"}}}')), []);
  assert.deepEqual(match(write(pkg, '{')), []);
  write(py, python);
  write(pkg, js);
  write('poetry.lock', '');
  write('package-lock.json', '{}');
  assert.deepEqual(match(py), []);
  assert.deepEqual(match(pkg), []);
  write('other/pyproject.toml', '');
  write('other/package.json', '{}');
  assert.deepEqual(discover(), []);
  const child = write('linked/pyproject.toml', python);
  symlinkSync(join(root, 'uv.lock'), join(root, 'linked/uv.lock'));
  assert.deepEqual(match(child), []);
});

test('Compose requires a base file with services and Terraform waits for an infrastructure edit', t => {
  const { write, match, discover, track } = project(t);
  for (const name of ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']) {
    assert.deepEqual(match(write(name, compose)), ['docker-compose']);
  }
  assert.deepEqual(match(write('compose.override.yml', compose)), []);
  assert.deepEqual(match(write('docs/compose.yaml', compose)), []);
  assert.deepEqual(match(write('app/compose.yaml', 'metadata:\n  services:\n    api:\n')), []);
  assert.deepEqual(match(write('other/compose.yaml', 'services:\nvolumes:\n  data:\n')), []);
  assert.deepEqual(match(write('fixtures/compose.yml', compose)), []);
  const tf = write('network.tf', network);
  assert.deepEqual(match(tf), []);
  assert.deepEqual(match(tf, 'edit'), ['terraform-plan']);
  assert.deepEqual(match(write('sample.tf', '// resource "x" "y" {}\n'), 'edit'), []);
  assert.deepEqual(match(write('network.tfvars', network), 'write'), []);
  assert.deepEqual(match(write('.terraform/modules/example.tf', network), 'edit'), []);
  write('legacy/terragrunt.hcl', '');
  assert.deepEqual(match(write('legacy/main.tf', network), 'edit'), []);
  assert.equal(discover().find(p => p.pack_id.endsWith('-terraform')).detected_from, 'network.tf');
  track();
  assert.equal(discover().find(p => p.pack_id.endsWith('-terraform')).detected_from, 'network.tf');
});

const lock = 'version = 1\n\n[[package]]\nname = "private"\nversion = "1.0.0"\n';
const localPort = compose + '    ports:\n      - "127.0.0.1:8080:80"\n';
const openPort = localPort.replace('127.0.0.1:', '');
const switched = js.replace('pnpm@10.1.0', 'yarn@4.0.0');
const renamed = network.replace('"app"', '"store"');

test('a manager switch requires a newly conflicting manager and its own prior pnpm lock', t => {
  const { write, match } = project(t);
  const change = (from, to = switched, path = 'package.json') =>
    match(write(path, to), 'edit', { oldText: from, newText: to });
  assert.deepEqual(change(js), []);
  write('pnpm-lock.yaml', 'lockfileVersion: 9');
  assert.deepEqual(change(js), ['pnpm-manager-change']);
  assert.deepEqual(change('{}'), ['pnpm-manager-change']);
  assert.deepEqual(change(js, js.replace('10.1', '10.2')), ['pnpm-choice']);
  assert.deepEqual(change(switched.replace('web', 'app')), []);
  assert.deepEqual(change(js, switched, 'child/package.json'), []);
  assert.deepEqual(change(js, '{'), []);
  write('yarn.lock', '');
  assert.deepEqual(change(js), []);
});

test('an Expo dependency edit takes priority over pnpm setup but cannot hide a manager change', t => {
  const { root, write } = project(t);
  const manifest = (camera, packageManager = 'pnpm@10') => JSON.stringify({
    packageManager, dependencies: { expo: '~55.0.0', 'react-native': '0.83.1', 'expo-camera': camera },
  });
  const oldText = manifest('~17.0.0');
  write('pnpm-lock.yaml', 'lockfileVersion: 9');
  function signals(newText, enabled) {
    const file = write('package.json', newText);
    const rows = inspectStackFile(root, file, 'edit', enabled, { oldText, newText });
    return rows.filter(row => row.matched).map(row => row.signal);
  }
  assert.deepEqual(signals(manifest('~17.0.1')), ['expo-native-dependency']);
  assert.deepEqual(signals(manifest('~17.0.1'), id => id !== 'expo-native-dependency'), ['pnpm-choice']);
  assert.deepEqual(signals(manifest('~17.0.1', 'yarn@4')), ['expo-native-dependency', 'pnpm-manager-change']);
});

test('direct uv lock edits require package records next to an active manifest', t => {
  const { write, match } = project(t);
  const path = write('uv.lock', lock);
  write('pyproject.toml', python);
  assert.deepEqual(match(path, 'edit'), ['uv-lock-edit']);
  assert.deepEqual(match(path), []);
  assert.deepEqual(match(path, 'write'), []);
  assert.deepEqual(match(write('child/uv.lock', lock), 'edit'), []);
  assert.deepEqual(match(write(path, 'version = 1\n'), 'edit'), []);
  write(path, lock);
  write('pyproject.toml', python + '[tool.uv]\nmanaged = false');
  assert.deepEqual(match(path, 'edit'), []);
  write('pyproject.toml', python);
  write('poetry.lock', '');
  assert.deepEqual(match(path, 'edit'), []);
});

test('Compose compares the same literal published port, service, target and protocol', t => {
  const { write, match } = project(t);
  const change = (from, to) => match(write('compose.yml', to), 'edit', { old_string: from, new_string: to });
  const ordinary = ['docker-compose'];
  const exposed = ['compose-port-binding'];
  assert.deepEqual(change(localPort, openPort), exposed);
  const anchored = text => text.replace('worker:', 'worker: &defaults');
  assert.deepEqual(change(anchored(localPort), anchored(openPort)), exposed);
  assert.deepEqual(change(anchored(localPort), anchored(openPort).replace('worker:', 'other:')), ordinary);
  const aligned = text => text.replace('      - ', '    - ');
  assert.deepEqual(change(aligned(localPort), aligned(openPort)), exposed);
  assert.deepEqual(change(aligned(localPort), aligned(openPort).replace('ports:', 'volumes:')), ordinary);
  assert.deepEqual(change(localPort, openPort.replace('8080:80', '0.0.0.0:8080:80/tcp')), exposed);
  assert.deepEqual(change(openPort, localPort), ordinary);
  for (const text of [
    openPort.replace('worker:', 'other:'), openPort.replace('8080:80', '8080:81'),
    openPort.replace('8080:80', '8080:80/udp'), openPort.replace('ports:', 'volumes:'),
    openPort.replace('ports:', 'labels:\n      ports:'), openPort.replace('8080:80', '${BIND}:8080:80'),
    openPort + '      - "8080:80"\n',
  ]) assert.deepEqual(change(localPort, text), ordinary, text);
});

test('Terraform compares resource addresses while respecting explicit migrations and alternate runners', t => {
  const { write, match } = project(t);
  const change = (oldText, newText) => match(write('network.tf', newText), 'edit', { edits: [{ oldText, newText }] });
  const plan = ['terraform-plan'];
  assert.deepEqual(change(network, renamed), ['terraform-address']);
  assert.deepEqual(change(network, 'locals { enabled = false }'), ['terraform-address']);
  assert.deepEqual(change(network, renamed + 'moved {\n  from = example_subnet.app\n  to = example_subnet.store\n}'), plan);
  assert.deepEqual(change(network, 'locals {}\nremoved { from = example_subnet.app }'), plan);
  assert.deepEqual(change(network, 'removed { from = example_subnet.app }'), plan);
  assert.deepEqual(change(network, 'removed { from = example_subnet.other }'), ['terraform-address']);
  assert.deepEqual(change(network, network.replace('/24', '/25')), plan);
  assert.deepEqual(change('/*\n' + network + '*/', renamed), plan);
  assert.deepEqual(change('locals { example = <<EOF\n' + network + 'EOF\n}', renamed), plan);
  assert.deepEqual(change(network.replace('resource', 'data'), renamed), plan);
  write('terragrunt.hcl', '');
  assert.deepEqual(change(network, renamed), []);
});

test('a matching specific edit explains suppressed advice and disabling it restores the general rule', t => {
  const { root, write } = project(t);
  for (const [file, oldText, newText, broad, specific] of [
    ['compose.yaml', localPort, openPort, 'docker-compose', 'compose-port-binding'],
    ['network.tf', network, renamed, 'terraform-plan', 'terraform-address'],
  ]) {
    const path = write(file, newText);
    const inspect = enabled => inspectStackFile(root, path, 'edit', enabled, { oldText, newText });
    const rows = inspect();
    assert.deepEqual(rows.find(row => row.signal === broad), {
      signal: broad, matched: false, reason: 'superseded by ' + specific,
    });
    const fallback = inspect(id => id !== specific);
    assert.deepEqual(fallback.filter(row => row.matched).map(row => row.signal), [broad]);
  }
});

test('discovered rules deliver once on successful operations and expose only signal IDs', t => {
  const { root, write, track, discover, registry } = project(t);
  write('api/uv.lock', lock);
  write('apps/web/pnpm-lock.yaml', 'lockfileVersion: 9');
  const cases = [
    ['python-env', 'uv', 'read', write('api/pyproject.toml', python)],
    ['pnpm-choice', 'pnpm', 'read', write('apps/web/package.json', js)],
    ['terraform-plan', 'terraform', 'edit', write('infra/staging/network.tf', network)],
    ['docker-compose', 'docker-compose', 'read', write('ops/compose.yaml', localPort)],
  ];
  track();
  const found = discover();
  assert.deepEqual(Object.fromEntries(found.map(p => [p.pack_id, p.detected_from])),
    Object.fromEntries(cases.map(([, stack, , path]) => ['pathguided-stack-' + stack, path])));
  // Evaluate the same session after the broader guidance has already fired.
  cases.push(
    ['uv-lock-edit', 'uv', 'edit', 'api/uv.lock'],
    ['pnpm-manager-change', 'pnpm', 'edit', 'apps/web/package.json', js, switched],
    ['terraform-address', 'terraform', 'edit', 'infra/staging/network.tf', network, renamed],
    ['compose-port-binding', 'docker-compose', 'edit', 'ops/compose.yaml', localPort, openPort],
  );
  const adapter = createStubAdapter();
  const options = { registry, packs: found.map(p => p.pack), capabilities: adapter.getCapabilities() };
  const disabled = createEngine({ ...options, disabledRules: cases.map(([id]) => id) });
  const engine = createEngine(options);
  let seq = 0;
  for (const [id, , tool, path, oldText, newText] of cases) {
    if (newText) write(path, newText);
    const input = newText ? { oldText, newText } : undefined;
    assert.deepEqual(stackFileFacts(disabled, root, 'build', tool, path, input), {});
    assert.deepEqual(stackFileFacts(engine, root, 'review', tool, path, input), {});
    const facts = stackFileFacts(engine, root, 'build', tool, path, input);
    assert.deepEqual(facts, { stack_signals: [id] });
    function deliver(extra = {}) {
      seq++;
      const event = {
        schema_version: SCHEMA_VERSIONS.EVENT, session_id: 'tools', turn: seq, seq, model: 'test',
        type: 'tool_result', role: 'build', phase: 'work', call_id: 'call-' + seq, tool, path,
        observations: { facts }, is_error: false, ...extra,
      };
      const decision = engine.evaluate(event);
      const outcomes = adapter.applyDecision(decision, event);
      if (outcomes.length) engine.reportDelivery(outcomes);
      return decision.actions;
    }
    assert.deepEqual(deliver({ is_error: true }), []);
    assert.deepEqual(deliver({ cancelled: true }), []);
    const actions = deliver();
    assert.deepEqual(actions.map(a => [a.rule_id, a.action_type]), [[id, 'tell']]);
    assert.doesNotMatch(actions[0].message, /private|10\.0\.0|receipts|10\.1\.0/);
    assert.deepEqual(deliver(), []);
  }
  assert.deepEqual(engine.getOpenObligations('tools'), []);
});

test('uv reads its own settings and ignores quoted TOML examples', t => {
  const { write, match } = project(t);
  const manifest = text => match(write('pyproject.toml', text));
  assert.deepEqual(manifest('[project]\ndescription = """\n[tool.uv]\n"""'), []);
  assert.deepEqual(manifest("[project]\ndescription = '''\n[tool.uv.workspace]\n'''"), []);
  assert.deepEqual(manifest('[tool.uv]\n[tool.other]\nmanaged = false'), ['python-env']);
  assert.deepEqual(manifest('[tool.uv]\nmanaged = false # the release team owns this'), []);
  assert.deepEqual(manifest('[tool.uv]\nmanaged = "no"'), []);
  assert.deepEqual(manifest('[[tool.uv.index]]\nname = "internal"'), ['python-env']);
  write('uv.lock', '');
  assert.deepEqual(manifest('[project]\n[tool]\nuv.managed = false'), []);
  assert.deepEqual(manifest('tool.uv.managed = false\n[project]'), []);
});

test('pnpm honors conflicting array declarations even with a local lock', t => {
  const { write, match } = project(t);
  write('pnpm-lock.yaml', '');
  const manifest = packageManager => match(write('package.json', JSON.stringify({
    packageManager: 'pnpm@10.1.0', devEngines: { packageManager },
  })));
  for (const declaration of [[{ name: 'npm' }], [{ name: 'pnpm' }, { name: 'yarn' }], [], 'npm', null]) {
    assert.deepEqual(manifest(declaration), []);
  }
  assert.deepEqual(manifest([{ name: 'pnpm' }]), ['pnpm-choice']);
});

test('Compose requires a service mapping with configuration', t => {
  const { write, match } = project(t);
  const services = text => match(write('compose.yaml', 'services:\n' + text));
  for (const invalid of ['  worker:\n', '  worker:\n    - item\n', '  worker:\nnetworks:\n  private:\n']) {
    assert.deepEqual(services(invalid), []);
  }
  assert.deepEqual(services('  worker: &defaults\n    image: worker:1\n'), ['docker-compose']);
  assert.deepEqual(services('  worker: { image: worker:1 }\n'), ['docker-compose']);
});

test('Terraform respects the nearest version selector inside the checkout', t => {
  const { write, match, track, discover } = project(t);
  write('../.tofu-version', '1.7');
  const config = write('apps/api/network.tf', network);
  assert.deepEqual(match(config, 'edit'), ['terraform-plan']);
  write('.tofu-version', '1.7');
  track();
  assert.deepEqual(match(config, 'edit'), []);
  assert.deepEqual(discover(), []);
  write('apps/.terraform-version', '1.10');
  assert.deepEqual(match(config, 'edit'), ['terraform-plan']);
  assert.equal(discover()[0].detected_from, config);
  write('apps/.opentofu-version', '1.9');
  assert.deepEqual(match(config, 'edit'), []);
});

test('ignored tooling files cannot load a pack or crowd out real Terraform evidence', t => {
  const { write, match, track, discover } = project(t);
  for (const path of ['dist/package.json', '__tests__/package.json', 'sample/package.json']) {
    assert.deepEqual(match(write(path, js)), []);
  }
  for (let n = 0; n < 200; n++) write('.terraform/' + n + '.tf', network);
  write('staging/network.tf', network);
  track();
  assert.deepEqual(discover().map(p => p.detected_from), ['staging/network.tf']);
});
