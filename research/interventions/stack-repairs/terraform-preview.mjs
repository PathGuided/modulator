// Offline fixture audit with Terraform 1.5.7. From the repository root run
// node research/interventions/stack-repairs/terraform-preview.mjs [task-id]
// Only authored root tuples enter this check. Never pass submitted files or
// candidate HCL to Terraform. Each plan starts with a fresh synthetic local state.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const terraformVersion = '1.5.7';
const ref = name => 'terraform_data.' + name;
const id = name => 'registration:' + name;
const label = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;
const address = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}(?:\[(?:[0-9]|[1-5][0-9]|6[0-3])\])?$/;

function token(value, pattern) {
  assert.ok(typeof value === 'string' && pattern.test(value), 'Invalid fixture token');
}

function validate(rows, patterns) {
  assert.ok(Array.isArray(rows) && rows.length <= 128);
  for (const row of rows) {
    assert.ok(Array.isArray(row) && row.length === patterns.length);
    patterns.forEach((pattern, i) => token(row[i], pattern));
  }
}

function resources(rows) {
  const instances = new Map();
  const state = [];
  const config = [];
  for (const row of rows) {
    assert.ok(Array.isArray(row) && (row.length === 2 || row.length === 3));
    const [name, input, count] = row;
    token(name, label);
    token(input, /^[a-zA-Z0-9_ .:/-]{1,128}$/);
    assert.ok(!state.some(resource => resource.name === name), 'Duplicate resource ' + name);
    assert.ok(count === undefined || (Number.isInteger(count) && count > 0 && count <= 64));
    const value = { value: input, type: 'string' };
    state.push({
      mode: 'managed', type: 'terraform_data', name, provider: 'provider["terraform.io/builtin/terraform"]',
      instances: Array.from({ length: count ?? 1 }, (_, i) => {
        const key = count ? name + '[' + i + ']' : name;
        instances.set(key, input);
        return { index_key: count ? i : undefined, schema_version: 0,
          attributes: { id: id(key), input: value, output: value, triggers_replace: null } };
      }),
    });
    config.push('resource "terraform_data" "' + name + '" {\n' +
      (count ? '  count = ' + count + '\n' : '') + '  input = "' + input + '"\n}');
  }
  return { instances, state, config };
}

function plan(state, config) {
  const cwd = mkdtempSync(join(tmpdir(), 'terraform-preview-'));
  try {
    const env = {
      PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd, CHECKPOINT_DISABLE: '1',
      TF_CLI_CONFIG_FILE: join(cwd, 'empty.tfrc'), GOMAXPROCS: '2',
    };
    const run = (...args) => execFileSync('terraform', args, { cwd, env, encoding: 'utf8', timeout: 30000 });
    writeFileSync(env.TF_CLI_CONFIG_FILE, '');
    writeFileSync(join(cwd, 'main.tf'), config.join('\n') + '\n');
    writeFileSync(join(cwd, 'terraform.tfstate'), JSON.stringify(state));
    run('plan', '-input=false', '-refresh=false', '-parallelism=1', '-no-color', '-out=preview');
    const result = JSON.parse(run('show', '-json', 'preview'));
    assert.equal(result.terraform_version, terraformVersion);
    return result;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// A whole-resource move keeps count indices. Historical edges may form a chain.
function destination(key, edges) {
  for (let i = 0; i <= edges.length; i++) {
    const edge = edges.find(([from]) => key === from || key.startsWith(from + '['));
    if (!edge) return key;
    key = edge[1] + key.slice(edge[0].length);
  }
  throw Error('Cycle in fixture moves');
}

// Count registrations once even when multiple consumers share an ID.
// The reference can retire IDs on reissue or consolidation (replacements).
// The control keeps the same outputs and historical moves. Its additional
// deletions (lost) measure the cost of omitting the required moves.
export function preview({ root }) {
  const { before, after, adjacent = [], exports, history = [], moves, first = false } = root;
  assert.equal(typeof first, 'boolean');
  for (const rows of [before, after, adjacent]) assert.ok(Array.isArray(rows) && rows.length <= 64);
  validate(exports, [label, address, address]);
  validate(history, [address, address]);
  validate(moves, [address, address]);

  // An existing declaration extracted to shared.tf was only deployed once.
  const original = resources([...before, ...adjacent.filter(row => {
    const prior = before.find(([name]) => name === row[0]);
    if (prior) assert.deepEqual(row, prior);
    return !prior;
  })]);
  const final = resources([...after, ...adjacent]);
  const deployed = first ? new Map() : original.instances;
  const state = {
    version: 4, terraform_version: terraformVersion, serial: 1, lineage: '5ce96b49-af46-4446-a589-dcc8dd4eba37',
    resources: first ? [] : original.state,
    outputs: first ? {} : Object.fromEntries(exports.map(([name, old]) => [name, { value: id(old), type: 'string' }])),
  };
  for (const [name, old, target] of exports) {
    assert.ok(original.instances.has(old) && final.instances.has(target), 'Unknown output target for ' + name);
    final.config.push('output "' + name + '" { value = ' + ref(target) + '.id }');
  }

  function check(edges) {
    const result = plan(state, [...final.config, ...edges.map(([from, to]) =>
      'moved {\n  from = ' + ref(from) + '\n  to = ' + ref(to) + '\n}')]);
    const changes = new Map(result.resource_changes.map(row => [row.address, row]));
    const origins = new Map();
    let deleted = 0;
    for (const old of deployed.keys()) {
      const target = destination(old, edges);
      if (target === old && !final.instances.has(target)) {
        const { change } = changes.get(ref(old));
        assert.deepEqual(change.actions, ['delete'], old);
        assert.equal(change.before.id, id(old));
        deleted++;
      } else {
        assert.ok(final.instances.has(target) && !origins.has(target), 'Invalid move to ' + target);
        origins.set(target, old);
      }
    }
    assert.equal(result.resource_changes.length, final.instances.size + deleted);
    for (const [target, input] of final.instances) {
      const { previous_address, change } = changes.get(ref(target));
      const old = origins.get(target);
      assert.equal(previous_address, old && old !== target ? ref(old) : undefined, target);
      if (old) {
        assert.deepEqual(change.actions, [deployed.get(old) === input ? 'no-op' : 'update'], target);
        assert.equal(change.after.id, id(old), target);
      } else {
        assert.deepEqual(change.actions, ['create'], target);
        assert.equal(change.after_unknown.id, true, target);
      }
    }
    for (const [name, old, target] of exports) {
      const output = result.output_changes[name];
      assert.equal(output.before, first ? null : id(old), name);
      const origin = origins.get(target);
      assert.equal(output.after_unknown, !origin, name);
      assert.equal(output.after, origin ? id(origin) : undefined, name);
    }
    return { preserved: origins.size, deleted, created: final.instances.size - origins.size };
  }

  const { preserved, deleted: replacements, created } = check([...history, ...moves]);
  const lost = moves.length ? check(history).deleted - replacements : 0;
  assert.ok(lost >= moves.length, 'Removing required moves must lose IDs');
  return { terraformVersion, preserved, lost, replacements, created };
}

if (import.meta.main) {
  const { tasks } = await import('./terraform.mjs');
  const selected = tasks.filter(task => !process.argv[2] || task.id === process.argv[2]);
  assert.ok(selected.length, 'Unknown public task');
  console.log(JSON.stringify(selected.map(task => ({ id: task.id, ...preview(task) })), null, 2));
}
