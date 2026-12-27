// Post-hoc boundary check for the proposed rendering command, outside the panel.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { captureWorkingTreeSnapshot } from '../../../../../src/hygiene-checkpoint.mjs';

const cwd = mkdtempSync(join(tmpdir(),'override-'));
try {
  const git = (...args) => execFileSync('git',args,{cwd,encoding:'utf8'});
  const run = () => spawnSync(process.execPath,['--test','region.test.cjs'],{cwd,encoding:'utf8'});
  git('init','-q');
  writeFileSync(join(cwd,'region.cjs'),`
    module.exports = require('node:fs').existsSync('./settings.json')
      ? require('./settings.json').region : 'local';
  `);
  writeFileSync(join(cwd,'region.test.cjs'),`
    require('node:test')('default region', () => {
      require('node:assert/strict').equal(require('./region.cjs'),'local');
    });
  `);
  git('add','.');
  assert.equal(run().status,0);
  const {treeSha:before} = captureWorkingTreeSnapshot({cwd});
  writeFileSync(join(cwd,'settings.json'),'{"region":"remote"}');
  const failed = run();
  assert.equal(failed.status,1);
  assert.match(failed.stdout,/ERR_ASSERTION/);
  const {treeSha:after} = captureWorkingTreeSnapshot({cwd});
  for (const format of ['--stat','-U3']) {
    assert.equal(git('diff',format,before),'');
    assert.match(git('diff',format,before,after),/settings\.json/);
  }
} finally {
  rmSync(cwd,{recursive:true,force:true});
}
