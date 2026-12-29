// node --test test/review-test-scope.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { reviewTestScopeRefusal } from '../src/review-test-scope.mjs';

test('review test scope checks every shell stage and refuses broad targets and output options', () => {
  for (const command of [
    'node --test', 'CI=1 npm test 2>&1 | tail -20', 'cd pkg && npm run test:unit', 'cmd.exe /c npm.cmd run test',
    'npm exec -- vitest run', 'yarn test --ci', 'pnpm --filter api exec jest --runInBand',
    'bun test .', 'deno test tests/', 'npx --no-install mocha "test/**/*.js"', 'npx playwright test',
    'node --test --require ./setup.js', 'node --test --test-name-pattern=".*"', 'node --test test/*.test.mjs',
    'npm run test -- --reporter dot', 'node --test a.test.js && node --test',
    'git diff || env CI=1 timeout 10s bash -lc "uv run --locked python -m pytest -q > output"',
    'result=$(pytest tests)', 'python -m unittest discover', 'go test ./...', 'go test -race ./... -count=1',
    'python manage.py test', 'go test -count 1', 'pytest -k "not slow"', 'CI="true" npm test',
    'cargo test --workspace', 'cargo test --features example', 'cargo nextest run', 'mix test',
    'make test', 'bundle exec rspec', './gradlew test', 'mvn test', 'dotnet test', 'flutter test',
    'npx vitest@latest run', 'npx --yes jest@29', 'npm run --workspace api test',
    'pnpm run --filter client test', 'yarn workspace client test', 'ctest --output-on-failure', 'tox -e py',
  ]) assert.match(reviewTestScopeRefusal(command) ?? '', /full suite/, command);
});

test('review test scope permits selected files, named cases, inspection and standalone reproductions', () => {
  for (const command of [
    'git diff HEAD && rg "npm test" README.md', "node -e 'console.log(\"node --test\")'",
    "python - <<'PY'\nprint('pytest')\nPY", 'cat test/*.js', 'npm run build',
    'node --test test/a.test.mjs test/b.test.mjs | tail', 'node --test --test-name-pattern="first case"',
    'pnpm exec vitest run src/foo.test.ts', 'npx jest --runTestsByPath tests/auth.test.ts',
    'bun test ./auth.test.ts', 'deno test auth_test.ts', 'uv run python -m pytest tests/test_a.py::test_a',
    'pytest -q tests -k test_a', 'go test ./server', 'go test ./... -run "^TestAuth$"',
    'cargo test user::test_create', 'cargo test --test clients', 'mix test test/app_test.exs:18',
    './gradlew test --tests example.User', 'mvn -Dtest=UserTest test', 'dotnet test --filter Name=User',
    'npx vitest@latest run src/foo.test.ts', 'ctest -R route_handler', 'tox -l',
  ]) assert.equal(reviewTestScopeRefusal(command), null, command);
});

test('tsd requires explicit test files even after a focused runtime check', () => {
  for (const command of [
    'npx ava queue.test.js --match=options && npx tsd 2>&1 | tail -20',
    './node_modules/.bin/tsd --typings index.d.ts', 'pnpm tsd ./pkg', 'node node_modules/tsd/dist/cli.js',
    'tsd --files one.test-d.ts -f "test-d/**/*.ts"', 'tsd --files "!excluded.ts"', 'tsd -- -f one.test-d.ts',
  ]) assert.match(reviewTestScopeRefusal(command) ?? '', /tsd --files/, command);
  assert.doesNotMatch(reviewTestScopeRefusal('npm test && tsd'), /tsd --files/);
  for (const command of [
    'npx tsd --files index.test-d.ts', 'pnpm exec tsd -t index.d.ts -f first.tsx --files=second.ts',
    'node node_modules/tsd/dist/cli.js --files test-d/options.ts', 'tsd --help',
  ]) assert.equal(reviewTestScopeRefusal(command), null, command);
});

test('review test scope checks what the local script runs before accepting a forwarded selector', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'review-scope-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const scripts = { test: 'node --test', release: 'vitest run && npm run build' };
  const save = () => writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts }));
  save();
  const focused = 'npm test -- test/auth.test.mjs';
  assert.equal(reviewTestScopeRefusal(focused, cwd), null);
  assert.ok(reviewTestScopeRefusal('npm run release -- test/auth.test.mjs', cwd));
  scripts.pretest = 'jest';
  save();
  assert.ok(reviewTestScopeRefusal(focused, cwd));
  scripts.pretest = 'tsd';
  save();
  assert.match(reviewTestScopeRefusal(focused, cwd), /tsd --files/);
  delete scripts.pretest;
  scripts.test = 'node --test test/*.test.mjs';
  save();
  assert.ok(reviewTestScopeRefusal(focused, cwd));
  scripts.test = 'tsd';
  save();
  assert.match(reviewTestScopeRefusal('npm test', cwd), /tsd --files/);
  assert.equal(reviewTestScopeRefusal('npm test -- --files index.test-d.ts', cwd), null);
  scripts.posttest = 'jest';
  save();
  assert.match(reviewTestScopeRefusal('npm test', cwd), /tsd --files/);
  assert.doesNotMatch(reviewTestScopeRefusal('npm test -- --files index.test-d.ts', cwd), /tsd --files/);
  scripts.test = 'jest';
  scripts.posttest = 'tsd';
  save();
  assert.doesNotMatch(reviewTestScopeRefusal('npm test', cwd), /tsd --files/);
  assert.match(reviewTestScopeRefusal(focused, cwd), /tsd --files/);
  delete scripts.posttest;
  scripts.test = 'node custom-runner.js';
  save();
  assert.ok(reviewTestScopeRefusal(focused, cwd));
});
