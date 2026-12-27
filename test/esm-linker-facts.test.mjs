import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildEsmLinkerFactsNote, usesBundlerModuleResolution } from '../src/adapters/pi/esm-linker-facts.mjs';

function makeWorkspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'mod-esm-linker-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'packages/legacy-core/src'), { recursive: true });
  mkdirSync(join(root, 'packages/domain/src/rules/tax'), { recursive: true });
  mkdirSync(join(root, 'packages/service/src'), { recursive: true });

  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'mono', private: true, workspaces: ['packages/*'] }),
  );
  writeFileSync(
    join(root, 'packages/legacy-core/package.json'),
    JSON.stringify({
      name: '@acme/legacy-core',
      type: 'commonjs',
      exports: { '.': './src/factory.cjs' },
    }),
  );
  writeFileSync(
    join(root, 'packages/legacy-core/src/factory.cjs'),
    'function createSuite() {\n  return {\n    computeFee(x) { return x * 2; },\n    currency: "USD",\n  };\n}\nmodule.exports = createSuite();\n',
  );
  writeFileSync(
    join(root, 'packages/domain/package.json'),
    JSON.stringify({
      name: '@acme/domain',
      type: 'module',
      exports: { './rules': './src/rules/tax/index.mjs' },
    }),
  );
  writeFileSync(
    join(root, 'packages/domain/src/rules/tax/index.mjs'),
    'export function applyTax(n) { return n * 1.1; }\n',
  );
  writeFileSync(
    join(root, 'packages/service/package.json'),
    JSON.stringify({ name: '@acme/service', type: 'module' }),
  );
  writeFileSync(
    join(root, 'packages/service/src/index.mjs'),
    [
      "import { computeFee } from '@acme/legacy-core';",
      "import { applyTax } from '@acme/domain/src/rules/tax';",
      "import { helper } from './helper';",
      'export const run = (x) => applyTax(computeFee(helper(x)));',
    ].join('\n') + '\n',
  );
  writeFileSync(
    join(root, 'packages/service/src/helper.mjs'),
    'export function helper(x) { return x + 1; }\n',
  );
  return root;
}

test('buildEsmLinkerFactsNote diagnoses dynamic CJS, package exports subpath, and relative extension in one pass', (t) => {
  const root = makeWorkspace(t);
  const stderr = `Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: Package subpath './src/rules/tax' is not defined by "exports" in ${root}/packages/domain/package.json imported from ${root}/packages/service/src/index.mjs`;

  const hit = buildEsmLinkerFactsNote(root, stderr);
  assert.ok(hit, 'expected ESM linker fact note');
  assert.match(hit.text, /dynamic CommonJS — use default import \+ destructure; keys: \[computeFee, currency\]/);
  assert.match(hit.text, /@acme\/domain\/rules.*packages\/domain\/src\/rules\/tax\/index\.mjs.*ESM exports: \[applyTax\]/);
  assert.match(hit.text, /disk target is '\.\/helper\.mjs'.*ESM exports: \[helper\]/);
});

test('buildEsmLinkerFactsNote skips cleanly when tsconfig uses moduleResolution bundler or non-ESM error', (t) => {
  const root = makeWorkspace(t);
  const stderr = `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${root}/packages/service/src/helper' imported from ${root}/packages/service/src/index.mjs`;

  assert.equal(buildEsmLinkerFactsNote(root, 'TypeError: x is not a function'), null);
  writeFileSync(join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { moduleResolution: 'bundler' } }));
  assert.equal(usesBundlerModuleResolution(root), true);
  assert.equal(buildEsmLinkerFactsNote(root, stderr), null);
});

test('buildEsmLinkerFactsNote recovers standalone Node file:// SyntaxError headers and ignores working CJS property siblings', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mod-esm-header-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'hdr', type: 'module' }));
  // Working sibling CJS module: dynamic default + explicit property export (and commented-out fake export must NOT count)
  writeFileSync(
    join(root, 'src/good.cjs'),
    'module.exports = function base() {};\nmodule.exports.okHelper = () => 1;\n',
  );
  writeFileSync(
    join(root, 'src/broken.cjs'),
    'module.exports = create();\n// module.exports.missingFn = () => 2;\nfunction create() { return { missingFn() { return 2; } }; }\n',
  );
  const entryPath = join(root, 'src/entry.mjs');
  const importLine = "import { missingFn } from './broken.cjs';";
  writeFileSync(
    entryPath,
    `import { okHelper } from './good.cjs';\n${importLine}\nexport const v = okHelper() + missingFn();\n`,
  );

  const stderr = [
    `file://${entryPath}:2`,
    importLine,
    '         ^^^^^^^^^',
    "SyntaxError: Named export 'missingFn' not found. The requested module './broken.cjs' is a CommonJS module, which may not support all module.exports as named exports.",
  ].join('\n');

  const hit = buildEsmLinkerFactsNote(root, stderr);
  assert.ok(hit, 'expected header-recovered linker note');
  assert.match(hit.text, /src\/broken\.cjs.*dynamic CommonJS/);
  assert.equal(hit.text.includes('src/good.cjs'), false, 'working CJS property sibling must not be flagged');
});
