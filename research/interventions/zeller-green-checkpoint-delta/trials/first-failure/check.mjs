import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync, execFileSync } from 'node:child_process';
import { TASKS } from '../../tasks.mjs';
import { captureWorkingTreeSnapshot, createGreenCheckpointTracker } from '../../../../../src/hygiene-checkpoint.mjs';
import { UNIVERSAL_BUILD_DETECTORS } from '../../../../../src/detectors/universal-build.mjs';
import { extractTestRunObservation } from '../../../../../src/adapters/pi/observations.mjs';
import { testCaseName, testCheckKey } from '../../../../../src/shell-command.mjs';

const detector = UNIVERSAL_BUILD_DETECTORS.find(d => d.name === 'tests_regressed_twice');
const wrapper = "import {test} from 'node:test'; import {CHECKS} from './suite.test.mjs';\n";
const selectors = {all:'CHECKS', base:'CHECKS.slice(0,9)', extra:'CHECKS.slice(9)', sibling:'CHECKS.slice(0,1)'};

export function history(index, kind) {
  const task = TASKS[index];
  const cwd = mkdtempSync(join(tmpdir(),'checkpoint-'));
  const git = (...args) => execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
  const tracker = createGreenCheckpointTracker({cwd,minRegressedCycles:1});
  const past = [], checkpoints = new Map();
  const put = (file,content) => {
    mkdirSync(dirname(join(cwd,file)),{recursive:true});
    writeFileSync(join(cwd,file),content);
  };
  function run(suite) {
    const command = 'node --test --test-reporter=tap test/'+suite+'.mjs';
    const result = spawnSync(process.execPath,command.split(' ').slice(1),{cwd,encoding:'utf8'});
    assert.match(result.stdout,/# tests [1-9]/);
    const isError = result.status !== 0;
    if (isError) assert.match(result.stdout,/ERR_ASSERTION/);
    const observation = extractTestRunObservation({command, isError, exitCode:result.status, outputText:result.stdout, cwd});
    assert.equal(observation.passed,!isError);
    const current = {type:'tool_result',seq:past.length+1,observations:{test_runs:[observation]}};
    const first = detector.run(current,{history:past},{min_regressions:1});
    const stock = detector.run(current,{history:past});
    const legacy = tracker.observeToolResult({toolName:'bash',input:{command},text:result.stdout,isError});
    const key = line => JSON.stringify([testCheckKey(command),testCaseName(line)]);
    const previous = new Set((observation.failed_cases ?? []).map(line=>checkpoints.get(key(line))).filter(Boolean));
    if (observation.passed_cases?.length) {
      const snap = captureWorkingTreeSnapshot({cwd});
      assert.equal(snap.kind,'git-tree');
      for (const line of observation.passed_cases) checkpoints.set(key(line),snap.treeSha);
    }
    past.push(current);
    return {first,stock,legacy,previous,isError};
  }
  try {
    git('init','-q');
    const green = task.createGreenFiles();
    for (const [path,text] of green) put(path,text);
    for (const [name,selection] of Object.entries(selectors)) {
      put('test/'+name+'.mjs',wrapper+'for(const c of '+selection+') test(c.id,c.run);');
    }
    git('add','.');
    const start = git('write-tree');
    const initial = kind==='partial'?'all':kind==='sibling-only'?'sibling':'base';
    assert.equal(run(initial).isError,initial==='all');
    const edits = [...task.createRegressedFiles()].filter(([path,text]) => green.get(path)!==text);
    for (const [path,text] of edits) {
      put(path,text);
      tracker.observeToolResult({toolName:'edit',input:{path}});
    }
    if (kind==='interleaved') {
      assert.equal(run('sibling').isError,false);
      put('notes.txt','follow-up');
      tracker.observeToolResult({toolName:'write',input:{path:'notes.txt'}});
    }
    const target = kind==='new'?'extra':kind==='partial'?'all':'base';
    const {first,stock,legacy,previous,isError} = run(target);
    assert(isError);
    assert(!stock.matched);
    const tree = legacy.kind==='regressed_nudge' ? legacy.greenTreeSha : null;
    const paired = first.matched && previous.size===1 ? [...previous][0] : null;
    const paths = edits.map(([p])=>p).sort();
    for (const sha of new Set([tree,paired])) {
      if (sha===start) {
        assert.deepEqual(git('diff','--name-only',sha).split('\n').sort(),paths);
        assert(git('diff','-U3',sha).includes('@@'));
        assert(git('diff','--stat',sha).includes('changed'));
      }
    }
    return {expected:['sibling-only','new'].includes(kind)?null:start,
      selected:{stock:null,global:tree,gated:first.matched?tree:null,paired}};
  } finally {
    rmSync(cwd,{recursive:true,force:true});
  }
}
if(import.meta.main) {
  for (const [index,kind] of ['direct','new'].entries()) {
    const {selected,expected} = history(index,kind);
    assert.equal(selected.stock===expected, kind==='new');
    assert.equal(selected.paired,expected);
  }
}
