// Separate exploratory check on Git 2.49.0. No change to the scored capture.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { snapshot } from './snapshot.mjs';

const cwd = mkdtempSync(join(tmpdir(), 'review-attributes-'));
try {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  git('init', '-q');
  function commit(text) {
    writeFileSync(join(cwd, 'release.txt'), text);
    git('add', 'release.txt');
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Update release');
    return git('rev-parse', 'HEAD').trim();
  }
  const base = commit('old\n');
  const head = commit('new\n');
  const read = async () => {
    const page = await snapshot({ cwd, base, head }).page({ offset: 0 });
    return page.slice(page.indexOf('\n') + 1);
  };
  const before = await read();
  writeFileSync(join(cwd, '.gitattributes'), '*.txt -diff\n');
  const after = await read();
  const pinned = git('--attr-source=' + head, '--no-replace-objects', 'diff',
    '--no-ext-diff', '--no-textconv', '--no-color', base, head, '--');
  console.log(git('--version').trim(), {
    beforeHasText: before.includes('+new'),
    afterHasText: after.includes('+new'),
    afterHasBinaryMarker: after.includes('Binary files'),
    pinningAttributesRestored: pinned === before,
  });
} finally { rmSync(cwd, { recursive: true, force: true }); }
