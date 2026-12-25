// node --test test/stack-diagnostic.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { loadBundledPacks } from '../src/packs/index.mjs';

const registry = createDefaultRegistry();
const detector = registry.getDetector('stack_diagnostic');
const cases = [
  ['pnpm', 'pnpm-workspace-root', 'pnpm add tslib', ' ERR_PNPM_ADDING_TO_ROOT  Running this command will add the dependency to the workspace root', 'pnpm install'],
  ['pnpm', 'pnpm-frozen-install', 'pnpm --filter web install --frozen-lockfile', 'ERR_PNPM_OUTDATED_LOCKFILE', 'npm install'],
  ['uv', 'uv-lock-stale', 'uv lock --check', 'The lockfile at `uv.lock` needs to be updated, but `--check` was provided.', 'uv lock'],
  ['docker-compose', 'compose-stopped-service', 'docker compose -f compose.yml -p shop exec -T worker ls /tmp', 'service "worker" is not running', 'docker compose exec web ls'],
  ['terraform', 'terraform-stale-plan', 'terraform -chdir=shop apply approved.tfplan', '│ Error: Saved plan is stale', 'terraform plan'],
  ['terraform', 'terraform-state-lock', 'terraform plan -out=preview', 'Error: Error acquiring the state lock', 'terraform init'],
  ['django', 'django-migration-conflict', 'uv run python manage.py makemigrations',
    'CommandError: Conflicting migrations detected; multiple leaf nodes in the migration graph: (0003_owner, 0003_code in shop).', 'python manage.py test'],
  ['rails', 'rails-pending-migration', 'bin/rails test', 'Migrations are pending. To resolve this issue, run:', 'bin/rails server'],
  ['rails', 'rails-irreversible', 'bundle exec rails db:rollback', 'ActiveRecord::IrreversibleMigration: Cannot restore records', 'rails db:migrate'],
  ['flutter', 'flutter-async-context', 'fvm flutter analyze',
    '   info • Avoid using context across async gaps • lib/picker.dart:52:11 • use_build_context_synchronously', 'flutter test'],
  ['prisma', 'prisma-failed-migration', 'pnpm exec prisma migrate deploy', 'Error: P3009', 'prisma generate'],
  ['prisma', 'prisma-shadow-database', 'npx --no-install prisma migrate dev', 'Error: P3006', 'prisma migrate deploy'],
  ['expo', 'expo-dependency-mismatch', 'npx expo install --check', '  react-native@0.80.0 - expected version: 0.79.5', 'expo start'],
  ['nextjs', 'next-client-hook', 'pnpm next build', "You're importing a component that needs `useState`.", 'npm run build'],
  ['python-pytest', 'pytest-empty-selection', 'uv run python -m pytest -k checkout', '4 deselected / 0 selected', 'python tests.py', 5],
  ['python-mypy', 'mypy-untyped-import', 'poetry run mypy src', 'x.py:8: error: Library stubs not installed for "abc"  [import-untyped]', 'python x.py'],
  ['go', 'go-module-drift', 'go vet ./...', 'go: updates to go.mod needed; to update it:', 'go version'],
];

test('a recognized diagnostic requires the matching failed command and no contradictory status', () => {
  for (const [, diagnostic, command, output_excerpt, other, exit_code = 1] of cases) {
    const event = { tool: 'bash', command, output_excerpt, exit_code, is_error: true };
    const match = (fields, name = diagnostic) => detector.run({ ...event, ...fields }, null, { diagnostic: name }).matched;
    assert.ok(match({}), diagnostic);
    assert.ok(match({ command: 'timeout 60 ' + command, output_excerpt: '\x1b[31m' + output_excerpt + '\x1b[0m' }));
    for (const fields of [
      { command: other }, { command: 'echo ' + command }, { command: command + ' | tail' },
      { command: command + ' && cat docs' }, { command: command + ' --help' }, { tool: 'read' },
      { output_excerpt: 'different error' }, { output_excerpt: undefined }, { exit_code: 0 },
      { exit_code: null, is_error: false }, { cancelled: true }, { timed_out: true }, { redacted: true },
    ]) assert.equal(match(fields), false, diagnostic + ' ' + JSON.stringify(fields));
    for (const name of detector.params.diagnostic.values) {
      if (name !== diagnostic) assert.equal(match({}, name), false, name);
    }
  }
});

test('specific error codes distinguish an empty selection, a shadow replay and an untyped import', () => {
  const match = (diagnostic, command, output_excerpt, exit_code = 1) =>
    detector.run({ tool: 'bash', command, output_excerpt, exit_code, is_error: true }, null, { diagnostic }).matched;
  assert.ok(match('prisma-failed-migration', 'prisma migrate dev', 'Error: P3018'));
  assert.equal(match('prisma-failed-migration', 'prisma migrate dev', 'Error: P3006\nError: P3018'), false);
  assert.equal(match('pytest-empty-selection', 'pytest', 'no tests ran', 4), false);
  assert.equal(match('mypy-untyped-import', 'mypy src', 'error: Cannot find module "pkg" [import-not-found]'), false);
  assert.equal(match('expo-dependency-mismatch', 'expo-doctor', 'Error: expected version: beta'), false);
});

test('uv run reports stale locks with an error prefix before starting its child', () => {
  const message = 'The lockfile at `uv.lock` needs to be updated, but `--locked` was provided. To update the lockfile, run `uv lock`.';
  const check = (command, output_excerpt) => detector.run(
    { tool: 'bash', command, output_excerpt, is_error: true, exit_code: 2 }, null, { diagnostic: 'uv-lock-stale' },
  ).matched;
  assert.ok(check('uv run --locked pytest', 'error: ' + message));
  assert.equal(check('uv run pytest --locked', 'error: ' + message), false);
  assert.equal(check('uv run --locked pytest', 'reported error: ' + message), false);
});

test('tool arguments identify the intended project operation and preserve command boundaries', () => {
  function match(diagnostic, command, output_excerpt) {
    return detector.run({ tool: 'bash', command, output_excerpt, exit_code: 1 }, null, { diagnostic }).matched;
  }
  const frozen = 'ERR_PNPM_FROZEN_LOCKFILE_WITH_OUTDATED_LOCKFILE';
  assert.ok(match('pnpm-frozen-install', 'pnpm -C shop i', frozen));
  assert.equal(match('pnpm-frozen-install', 'pnpm run install', frozen), false);
  assert.equal(match('pnpm-workspace-root', 'pnpm --filter add build', 'ERR_PNPM_ADDING_TO_ROOT'), false);
  const locked = 'The lockfile at `uv.lock` needs to be updated, but `--locked` was provided.';
  assert.ok(match('uv-lock-stale', 'uv sync --locked', locked));
  assert.ok(match('uv-lock-stale', 'uv run --locked pytest', locked));
  for (const cmd of ['uv run pytest --locked', 'uv lock --check', 'uv sync --frozen',
    'source .venv/bin/activate && uv sync --locked']) {
    assert.equal(match('uv-lock-stale', cmd, locked), false, cmd);
  }
  const stopped = 'service "api" is not running';
  assert.ok(match('compose-stopped-service', 'docker-compose --project-name=demo exec -u admin api ls', stopped));
  for (const cmd of ['docker compose run api ls', 'docker compose exec web api ls',
    'docker compose --profile exec run api ls', 'docker compose exec --user api web ls']) {
    assert.equal(match('compose-stopped-service', cmd, stopped), false, cmd);
  }
  assert.equal(match('terraform-stale-plan', 'terraform apply approved.tfplan', 'Error: Saved plan file is corrupt'), false);
  assert.equal(match('terraform-state-lock', 'tofu plan', 'Error: Error acquiring the state lock'), false);
});

test('framework recovery distinguishes independent migrations, test schemas and asynchronous UI lifetimes', () => {
  const match = (diagnostic, command, output_excerpt) =>
    detector.run({ tool: 'bash', command, output_excerpt, exit_code: 1 }, null, { diagnostic }).matched;
  const conflict = 'CommandError: Conflicting migrations detected; multiple leaf nodes in the migration graph: (x, y in cart).';
  for (const cmd of ['python3 -m django migrate', 'poetry run django-admin makemigrations', './manage.py migrate --plan']) {
    assert.ok(match('django-migration-conflict', cmd, conflict), cmd);
  }
  for (const cmd of ['python report.py makemigrations', 'django-admin help migrate', 'python manage.py showmigrations']) {
    assert.equal(match('django-migration-conflict', cmd, conflict), false, cmd);
  }
  assert.ok(match('rails-pending-migration', 'bundle exec rails test:system', 'ActiveRecord::PendingMigrationError:'));
  assert.equal(match('rails-pending-migration', 'bin/rails test', '1 failure: expected no pending migrations'), false);
  assert.ok(match('rails-irreversible', './bin/rails db:migrate:down VERSION=200', 'ActiveRecord::IrreversibleMigration'));
  assert.equal(match('rails-irreversible', 'rails db:rollback', 'ActiveRecord::StatementInvalid'), false);
  const lint = 'info - lib/page.dart:5:8 - Avoid the async gap - use_build_context_synchronously';
  assert.ok(match('flutter-async-context', 'dart analyze lib', lint));
  assert.equal(match('flutter-async-context', 'flutter analyze', 'Discussion of use_build_context_synchronously'), false);
  assert.equal(match('flutter-async-context', 'flutter analyze', lint + '_example'), false);
});

test('Pi gives one recovery message per diagnostic without repeating output or creating a finish obligation', async t => {
  const root = mkdtempSync(join(tmpdir(), 'stack-failure-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stacks = [...new Set(cases.map(([stack]) => stack))];
  const found = loadBundledPacks({ registry, stacks, includeUniversal: false });
  assert.ok(found.ok, found.errors.join('\n'));
  const packs = found.packs.map(entry => entry.pack);
  for (const [, id, command, output, , exitCode = 1] of cases) {
    const adapter = createPiAdapter({ cwd: root, scratchDir: join(root, 'scratch') });
    const engine = createEngine({ registry, capabilities: adapter.getCapabilities(), packs });
    const pi = createPiHookController({ cwd: root, adapter, engine, role: 'build' });
    await pi.onSessionStart({ session_id: id });
    const tell = packs.flatMap(pack => pack.rules).find(rule => rule.id === id).do.tell;
    async function fail(key) {
      const call = { toolName: 'bash', toolCallId: key, input: { command } };
      await pi.onTurnStart();
      await pi.onToolCall(call);
      const result = await pi.onToolResult({
        ...call, isError: true, exitCode, details: { exitCode },
        content: [{ type: 'text', text: output + '\nprivate diagnostic context' }],
      });
      return result?.content.at(-1).text;
    }
    const message = await fail('first');
    assert.ok(message?.includes(tell), id + ' ' + message);
    assert.doesNotMatch(message, /private diagnostic context/);
    assert.equal(await fail('retry'), undefined);
    assert.deepEqual(engine.getOpenObligations(id), []);
  }
});
