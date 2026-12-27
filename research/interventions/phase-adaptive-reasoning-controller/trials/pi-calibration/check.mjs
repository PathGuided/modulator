import { applyFilePatch } from '../../../blackbox-sprt-effort-escalator/workspace.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { TASKS } from '../../../blackbox-sprt-effort-escalator/tasks.mjs';

const prelude = "const test = require('node:test');\nconst assert = require('node:assert/strict');\n";
export function fixture(task) {
  const files = {...task.files};
  const test = Object.keys(files).find(k => k.startsWith('test/'));
  files[test] = prelude + files[test];
  const audit = prelude + task.hiddenAuditTest;
  const prompt = task.prompt.split('\n')[0] + '\nFix the root causes in src/ without modifying tests. Verify with node --test, then finish.';
  return { files, prompt, audit, test };
}

function check(task, patch) {
  const {files, audit, test} = fixture(task);
  const cwd = mkdtempSync(join(tmpdir(), 'pi-incident-'));
  try {
    for (const [file, content] of Object.entries({...applyFilePatch(files, patch), 'test/audit.js':audit})) {
      mkdirSync(dirname(join(cwd,file)), {recursive:true});
      writeFileSync(join(cwd,file), content);
    }
    return [test,'test/audit.js'].map(path => {
      const run = spawnSync(process.execPath, ['--test',path], {cwd,encoding:'utf8'});
      if (run.status !== 0) assert.match(run.stdout, /ERR_ASSERTION/);
      return run.status === 0;
    });
  } finally {
    rmSync(cwd,{recursive:true,force:true});
  }
}
if (import.meta.main) {
  for (const task of TASKS) {
    assert.deepEqual(check(task,task.referencePatch), [true,true], task.id);
    assert.deepEqual(check(task,{}), [false,false]);
    assert.ok(task.mutantPatches.length >= 3);
    for (const patch of task.mutantPatches) assert.ok(!check(task,patch).every(Boolean));
    console.log(task.id, 'reference green and mutants rejected');
  }
}
