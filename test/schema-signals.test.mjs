// node --test test/schema-signals.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import { stackFileFacts } from '../src/adapters/stack-signals.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { discoverPacks } from '../src/packs/index.mjs';

const manage = 'from django.core.management import execute_from_command_line';
const model = 'from django.db import models\nclass Item(models.Model):\n    pass\n';
const gemfile = 'source "https://rubygems.org"\ngem "rails", "~> 7.1"';
const schema = 'ActiveRecord::Schema[7.1].define(version: 1) do\nend\n';
const migration = 'class AddTax < ActiveRecord::Migration[7.1]\nend\n';
const generated = '# This file is auto-generated from the current state of the database. Instead\n';
const skuField = 't.string "sku", null: false';
const snapshot = schema.replace('end\n', '  create_table "items" do |t|\n    ' + skuField + '\n  end\nend\n');

const facts = id => ({ stack_signals: [id] });

function fixture(t) {
  const outer = mkdtempSync(join(tmpdir(), 'schema-check-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const root = join(outer, 'repo');
  const registry = createDefaultRegistry();
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    return path;
  };
  const inspect = (path, tool = 'edit', input) => stackFileFacts({ usesDetector: () => true }, root, 'build', tool, path, input);
  const discover = () => {
    const found = discoverPacks({ registry, repoPath: root, detectStacks: true, includeUniversal: false });
    assert.ok(found.ok, found.errors.join('\n'));
    return found.packs;
  };
  return { outer, root, write, inspect, discover, registry };
}

test('Django requires a local project and a model import in the edited module', t => {
  const { write, inspect, root } = fixture(t);
  const path = write('api/orders/models.py', model);
  write('sibling/manage.py', manage);
  assert.deepEqual(inspect(path), {});
  write('api/manage.py', manage);
  assert.deepEqual(inspect(path, 'read'), {});
  assert.deepEqual(inspect(path), facts('django-schema'));
  assert.deepEqual(inspect(write('api/orders/models/items.py', 'from django.db.models import Model'), 'write'), facts('django-schema'));
  for (const other of ['api/orders/views.py', 'api/orders/migrations/001.py', 'api/tests/models.py', 'api/example/models.py']) {
    assert.deepEqual(inspect(write(other, model)), {}, other);
  }
  for (const body of ['from pydantic import BaseModel', '# from django.db import models', '"""\n' + model + '\n"""']) {
    assert.deepEqual(inspect(write('api/forms/models.py', body)), {});
  }
  for (const text of ['[project]\ndependencies = ["django-stubs"]', '[project]\ndependencies = ["Django"', '{']) {
    write('api/orders/pyproject.toml', text);
    assert.deepEqual(inspect(path), {}, 'a nested boundary stops inheritance');
  }
  write('../external/manage.py', manage);
  write('../external/models.py', model);
  symlinkSync(join(root, '../external'), join(root, 'api/link'), 'junction');
  assert.deepEqual(inspect('api/link/models.py'), {});
});

test('Django distinguishes model and field imports from query helpers and signals', t => {
  const { write, inspect } = fixture(t);
  write('manage.py', manage);
  const check = text => inspect(write('catalog/models/search.py', text));
  for (const text of [
    'from django.db.models import Q, F\nfilters = Q(active=True)',
    'from django.db.models import QuerySet, Manager  # Model helpers',
    'import django.db.models.signals as events',
    'from django.db.models import (\n  Count, # Model\n  Sum,\n)',
  ]) assert.deepEqual(check(text), {}, text);
  for (const text of [
    'from django.db.models import (\n    Model as Record,\n    Q,\n)\nclass Book(Record): pass',
    'from django.db.models import Q, ForeignKey',
    'from django.db.models import CharField',
    'import django.db.models as db\nclass Book(db.Model): pass',
  ]) assert.deepEqual(check(text), facts('django-schema'), text);
});

test('Django discovery accepts complete dependencies and ignores examples, comments and extras', t => {
  const { write, inspect, discover } = fixture(t);
  const path = write('shop/models.py', model);
  for (const source of [
    '[project.optional-dependencies]\ndocs = ["Django"]', '[project]\ndependencies = ["django-filter"]',
    '[project]broken\ndependencies = ["django"]', '[project]\n# dependencies = ["django"]', '[project]\ndependencies = ["Django", unknown]',
  ]) {
    write('pyproject.toml', source);
    assert.deepEqual(discover(), []);
    assert.deepEqual(inspect(path), {});
  }
  for (const source of [
    '[project]\ndependencies = [\n "requests[socks]",\n "Django>=4.2,<6", # pinned\n]', '[tool.poetry.dependencies]\ndjango = "^5"',
  ]) {
    write('pyproject.toml', source);
    assert.equal(discover()[0].detected_from, 'pyproject.toml');
    assert.deepEqual(inspect(path), facts('django-schema'));
  }
  write('manage.py', 'print("local administrative task")');
  assert.deepEqual(inspect(path), facts('django-schema'), 'local pyproject still declares Django');
  write('pyproject.toml', '[tool.format]');
  write('requirements.txt', 'Django~=5.0\n');
  assert.equal(discover()[0].detected_from, 'requirements.txt');
  assert.deepEqual(inspect(path), facts('django-schema'));
});

test('Rails requires an owning declaration and the actual schema or a versioned migration', t => {
  const { write, inspect } = fixture(t);
  const path = write('web/db/schema.rb', schema);
  write('other/Gemfile', gemfile);
  assert.deepEqual(inspect(path), {});
  write('web/Gemfile', gemfile);
  assert.deepEqual(inspect(path, 'read'), facts('rails-migration'));
  assert.deepEqual(inspect(path, 'write'), {});
  const version = write('web/db/migrate/20261224090000_add_tax.rb', migration);
  assert.deepEqual(inspect(version), facts('rails-migration'));
  for (const other of ['web/db/migrate/helper.rb', 'web/db/seeds.rb', 'web/plugins/db/migrate/003_add_tax.rb']) {
    assert.deepEqual(inspect(write(other, migration)), {}, other);
  }
  assert.deepEqual(inspect(write(version, '# ' + migration)), {});
  assert.deepEqual(inspect(write('web/db/schema.rb', 'module Schema\nend')), {});
  for (const text of [
    'gem "sinatra"', 'gem "rails-admin"', '# gem "rails"', 'gem "rails', 'gem "rails",',
    '=begin\ngem "rails"\n=end', '__END__\ngem "rails"',
  ]) {
    write('web/child/Gemfile', text);
    assert.deepEqual(inspect(write('web/child/db/schema.rb', schema), 'read'), {});
  }
});

test('Rails ignores examples inside heredocs and nonmigration Active Record helpers', t => {
  const { write, discover, inspect } = fixture(t);
  const example = text => "puts <<~'EXAMPLE'\n" + text + "\n  EXAMPLE\n";
  const file = write('db/migrate/009_add_tax.rb', migration);
  write('Gemfile', example(gemfile));
  assert.deepEqual(discover(), []);
  assert.deepEqual(inspect(file), {});
  write('Gemfile', example('gem "sinatra"') + gemfile);
  assert.deepEqual(inspect(file), facts('rails-migration'));
  assert.deepEqual(inspect(write(file, example(migration))), {});
  assert.deepEqual(inspect(write(file, 'class Plan < ActiveRecord::Migration::CommandRecorder\nend')), {});
  assert.deepEqual(inspect(write('db/schema.rb', example(schema)), 'read'), {});
});

test('Pi discovers both schema packs and only advises once on successful build operations', async t => {
  const { root, outer, write, discover, registry } = fixture(t);
  write('examples/api/manage.py', manage);
  write('samples/blog/Gemfile', gemfile);
  execFileSync('git', ['init', '-q'], { cwd: root });
  const track = () => execFileSync('git', ['add', '.'], { cwd: root });
  track();
  assert.deepEqual(discover(), []);
  write('services/api/manage.py', manage);
  write('services/web/Gemfile', gemfile);
  const models = write('services/api/catalog/models.py', model);
  const db = write('services/web/db/schema.rb', generated + snapshot.replace(skuField, 't.string "sku"'));
  const djangoPath = 'services/api/catalog/migrations/0003_cleanup.py';
  const railsPath = 'services/web/db/migrate/009_cleanup.rb';
  const remove = 'migrations.DeleteModel(name="Item")';
  const drop = 'drop_table :items';
  track();
  const found = discover();
  assert.deepEqual(found.map(p => p.detected_from).sort(), ['services/api/manage.py', 'services/web/Gemfile']);
  const adapter = createPiAdapter({ cwd: root, scratchDir: join(outer, 'scratch') });
  const options = { registry, capabilities: adapter.getCapabilities(), packs: found.map(p => p.pack) };
  const engine = createEngine(options);
  const pi = createPiHookController({ cwd: root, role: 'build', adapter, engine });
  await pi.onSessionStart({ session_id: 'schema' });
  let index = 0;
  for (const [toolName, path, id, text, newText, oldText = '', after] of [
    ['edit', models, 'django-schema', /affected app/],
    ['read', db, 'rails-migration', /migration history/],
    ['edit', db, 'rails-snapshot-edit', /snapshot diff/, skuField, 't.string "sku"', generated + snapshot],
    ['edit', railsPath, 'rails-removal', /queued jobs/, drop, '',
      'class Cleanup < ActiveRecord::Migration[7.1]\n  def up\n    ' + drop + '\n  end\nend\n'],
    ['edit', djangoPath, 'django-removal', /staged copy/, remove, '',
      'from django.db import migrations\nclass Migration(migrations.Migration):\n    operations = [' + remove + ']\n'],
  ]) {
    if (after) write(path, after);
    const input = newText ? { path, newText, oldText } : { path };
    const disabled = createEngine({ ...options, disabledRules: [id] });
    const fallback = ['rails-removal', 'rails-snapshot-edit'].includes(id) ? facts('rails-migration') : {};
    assert.deepEqual(stackFileFacts(disabled, root, 'build', toolName, path, input), fallback);
    assert.deepEqual(stackFileFacts(engine, root, 'review', toolName, path, input), {});
    async function observe(isError = false) {
      await pi.onTurnStart();
      const event = { toolName, input, toolCallId: 'schema-' + ++index };
      await pi.onToolCall(event);
      const result = await pi.onToolResult({ ...event, isError, content: [{ type: 'text', text: 'ok' }] });
      return result?.content.at(-1).text;
    }
    assert.equal(await observe(true), undefined);
    assert.match(await observe(), text);
    assert.equal(await observe(), undefined);
  }
  assert.deepEqual(engine.getOpenObligations('schema'), []);
});

test('Django reviews new direct removals in the owning migration operations list', t => {
  const { write, inspect } = fixture(t);
  write('api/manage.py', manage);
  const path = 'api/shop/migrations/0007_cleanup.py';
  const migrationFor = op => 'from django.db import migrations, models\n\nclass Migration(migrations.Migration):\n' +
    '    dependencies = [("shop", "0006_add")]\n    operations = [\n        ' + op + ',\n    ]\n';
  const field = 'migrations.RemoveField(\n            model_name="item",\n            name="tax",\n        )';
  const drop = 'migrations.DeleteModel(name="Order")';
  for (const operation of [field, drop]) {
    const input = { oldText: '', newText: operation + ',' };
    write(path, migrationFor(operation));
    assert.deepEqual(inspect(path, 'edit', input), facts('django-removal'));
    assert.deepEqual(inspect(path, 'read', input), {});
    assert.deepEqual(inspect(path, 'write', input), {});
    assert.deepEqual(inspect(path), {});
    assert.deepEqual(inspect(path, 'edit', { oldText: '0005', newText: '0006' }), {});
    assert.deepEqual(inspect(path, 'edit', { oldText: '', newText: 'shop' + operation }), {});
  }
  for (const op of [
    'migrations.RenameModel("Cart", "Order")',
    'migrations.SeparateDatabaseAndState(state_operations=[' + drop + '])',
    '# ' + drop + '\n        migrations.RunPython(copy)',
    'migrations.RunSQL(\'' + drop + '\')',
  ]) {
    write(path, migrationFor(op));
    assert.deepEqual(inspect(path, 'edit', { oldText: '', newText: op }), {}, op);
  }
  const input = { old_string: '', new_string: drop };
  assert.deepEqual(inspect(write(path, migrationFor(drop + ', ' + drop)), 'edit', input), {});
  assert.deepEqual(inspect(write('api/shop/helpers/0007_cleanup.py', migrationFor(drop)), 'edit', input), {});
  write('api/shop/pyproject.toml', '[project]\ndependencies = ["flask"]');
  assert.deepEqual(inspect(write(path, migrationFor(drop)), 'edit', input), {});
});

test('Rails reviews only new forward migration removals, once instead of a generic reminder', t => {
  const { write, inspect } = fixture(t);
  write('web/Gemfile', gemfile);
  const path = 'web/db/migrate/20261224090000_cleanup.rb';
  const migrationFor = (method, body) => 'class Cleanup < ActiveRecord::Migration[7.1]\n  def ' +
    method + '\n    ' + body + '\n  end\nend\n';
  const column = 'remove_column :items, :tax, :decimal';
  const drop = 'drop_table("orders")';
  const several = 'remove_columns :items, :tax, :subtotal, type: :decimal';
  const guarded = 'remove_column :items, :tax if column_exists?(:items, :tax)';
  for (const [method, op] of [['change', column], ['up', drop], ['up', several], ['up', guarded]]) {
    write(path, migrationFor(method, op));
    const input = { old_string: '', new_string: op };
    assert.deepEqual(inspect(path, 'edit', input), facts('rails-removal'));
    assert.deepEqual(inspect(path, 'read', input), facts('rails-migration'));
    assert.deepEqual(inspect(path, 'edit', { oldText: 'CleanupOld', newText: 'Cleanup' }), facts('rails-migration'));
    assert.deepEqual(inspect(path, 'edit', { oldText: op, newText: op }), facts('rails-migration'));
  }
  for (const [method, body] of [
    ['down', column], ['helper', drop], ['up', '# ' + drop],
    ['change', 'reversible do |dir|\n      dir.down do\n        ' + column + '\n      end\n    end'],
    ['up', 'execute <<~SQL\n      ' + column + '\n    SQL'],
    ['change', 'remove_column name, column'], ['change', 'drop_table :orders if false'],
    ['change', column + ' if reverting?'], ['change', drop + ' unless migrating_up?'],
    ['down', several], ['change', 'remove_columns :items, *obsolete'],
    ['change', 'drop_table "order_#{suffix}"'],
  ]) {
    write(path, migrationFor(method, body));
    assert.deepEqual(inspect(path, 'edit', { oldText: '', newText: body }), facts('rails-migration'), body);
  }
  write('web/other/Gemfile', 'gem "sinatra"');
  assert.deepEqual(inspect(write('web/other/db/migrate/003_drop.rb', migrationFor('up', drop)),
    'edit', { oldText: '', newText: drop }), {});
});

test('Rails distinguishes a generated schema directive change from a version bump or comment', t => {
  const { write, inspect } = fixture(t);
  write('Gemfile', gemfile);
  const path = write('db/schema.rb', generated + snapshot);
  const input = { edits: [{ oldString: 't.string "sku"', newString: skuField }] };
  assert.deepEqual(inspect(path, 'edit', input), facts('rails-snapshot-edit'));
  assert.deepEqual(inspect(path, 'read', input), facts('rails-migration'));
  assert.deepEqual(inspect(path, 'write', input), {});
  for (const edit of [
    { oldText: 'version: 0', newText: 'version: 1' },
    { oldText: skuField + ' # new column', newText: skuField },
    { oldText: 't.string  "sku", null:   false', newText: skuField },
    { oldText: 't.boolean "missing"', newText: 't.string "missing"' },
    { oldText: 'x', newText: 'end' },
  ]) assert.deepEqual(inspect(path, 'edit', edit), facts('rails-migration'));
  assert.deepEqual(inspect(write(path, snapshot), 'edit', input), facts('rails-migration'));
});
