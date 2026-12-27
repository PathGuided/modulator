// Post-run parity audit. Construct a tracked repository and compare the
// scored prompts with prompts generated from the full production snapshot.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildSecondLookPrompt, changeSnapshot, extractInterfaceCone } from './baseline.mjs';
import * as shipped from '../../../src/harness/second-look.mjs';
import { scan } from './scan.mjs';
import { project, projects, request } from './projects.mjs';

for (const [stage, group] of Object.entries(projects)) for (const [name, t] of Object.entries(group)) {
  const spec = project(t);
  const root = mkdtempSync(join(tmpdir(), 'tracked-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  try {
    git('init', '--quiet');
    mkdirSync(join(root, spec.catalog), { recursive: true });
    mkdirSync(join(root, dirname(spec.policy)), { recursive: true });
    for (let i = 0; i < 405; i++) writeFileSync(join(root, spec.catalog, 'item' + i + '.mjs'),
      'export const item' + i + ' = ' + i + ';\n');
    for (const [path, data] of Object.entries(spec.base)) writeFileSync(join(root, path), data);
    git('add', '-f', '--', 'src');
    assert.equal(git('ls-files', '-z').split('\0').filter(Boolean).length, 408);
    const tree = git('write-tree').trim();
    const base = git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit-tree', tree, '-m', 'Track the initial worker and catalog before updating the policy').trim();
    git('update-ref', 'HEAD', base);
    writeFileSync(join(root, spec.policy), spec.proposed[spec.policy]);
    assert.equal(git('ls-files', '--others', '--exclude-standard'), '');
    const diff = changeSnapshot(root);
    assert.equal(diff, git('diff', '--no-ext-diff', '--no-textconv', '--no-color', '--', spec.policy));
    const stock = extractInterfaceCone(root, diff);
    const { rescue } = scan(root, spec.policy);
    for (const [arm, interfaceCone] of Object.entries({ stock, rescue })) {
      assert.deepEqual(buildSecondLookPrompt({ task: spec.task, diff, interfaceCone }), request(spec, arm));
    }
    if (process.argv.includes('--compare-runtime')) {
      const current = shipped.changeSnapshot(root);
      assert.equal(current, diff);
      const interfaceCone = shipped.extractInterfaceCone(root, current);
      assert.equal(interfaceCone, rescue);
      assert.deepEqual(shipped.buildSecondLookPrompt({ task: spec.task, diff: current, interfaceCone }), request(spec, 'rescue'));
    }
    console.log(stage, name, 'tracked HEAD and index prompts match');
  } finally { rmSync(root, { recursive: true, force: true }); }
}
