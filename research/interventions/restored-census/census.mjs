// Parent, entry and final are all public commit trees, never private runs.
// Replay the filter with explicit tree endpoints instead of switching HEAD.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { git,blob,anchor,capture,receipt,isolate } from './source.mjs';
import { prepare,companion } from './review.mjs';

const comparison = ['diff','--no-color','--no-ext-diff','--no-textconv','--no-renames','-U0'];
function shape(base,tip,path) {
  const patch = git('--literal-pathspecs',...comparison,base,tip,'--',path);
  if (Buffer.byteLength(patch)>65536) return {kind:'overflow'};
  if (!patch.length) return {kind:'clean',lines:new Set()};
  if (!/^index [0-9a-f]+\.\.[0-9a-f]+ 100(?:644|755)$/m.test(patch)) return {kind:'unsupported'};
  const lines = new Set();
  let total = 0, shifted = false;
  for (const [,a,n,b,m] of patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const left = Number(n??1),right = Number(m??1);
    total += right-left;
    if (a!==b || left!==right) shifted=true;
    for (let i=0;i<right;i++) lines.add(Number(b)+i);
  }
  if (shifted) return {kind:total?'length':'shifted'};
  return lines.size?{kind:lines.size===1?'single':'multiple',lines}:{kind:'unsupported'};
}
function tally() {
  const log = git('log','--first-parent','--no-renames','--format=@@@%H %P','--name-status','-n','550',anchor);
  const commits = log.split('@@@').slice(1).map(item=>{
    const [hash,...files] = item.trimEnd().split('\n');
    const [entry,parent] = hash.split(' ');
    const paths = files.filter(f=>f.startsWith('M\t')).map(f=>f.slice(2));
    return {entry,parent,paths};
  }).filter(c=>c.paths.some(p=>p.startsWith('src/')));
  const rows = [];
  const kinds = {};
  for (const [i,{entry,parent,paths}] of commits.entries()) {
    if (!i || paths.length<2) continue;
    const final = commits[i-1].entry;
    const changes = git('--literal-pathspecs',...comparison,'--name-only','--diff-filter=M','-z',parent,entry,'--');
    assert.ok(Buffer.byteLength(changes)<=65536);
    const all = changes.split('\0').filter(p=>/^(?:[\w-]+\/)*[\w-][\w.-]{0,119}$/.test(p));
    const selected = all.slice(0,8);
    let single = 0, overflow = false, returned = 0, again = 0;
    for (const file of selected) {
      const first = shape(parent,entry,file);
      kinds[first.kind] = (kinds[first.kind]??0)+1;
      if (first.kind==='overflow') overflow=true;
      if (first.kind!=='single') continue;
      single++;
      const [line] = first.lines;
      const after = shape(parent,final,file);
      if (git('diff','--name-only',entry,final,'--',file).length) again++;
      if (after.kind==='overflow') overflow=true;
      if (!after.lines || after.lines.has(line)) continue;
      // Independent literal check of every proposed line. No inference of intent.
      const value = rev=>blob(rev,file).split('\n')[line-1];
      assert.notEqual(value(parent),value(entry));
      assert.equal(value(parent),value(final));
      returned++;
    }
    rows.push({entry:entry.slice(0,12),final:final.slice(0,12),modified:paths.length,
      eligible:all.length,selected:selected.length,single,again,overflow,returned:overflow?0:returned});
    if (rows.length===100) break;
  }
  assert.equal(rows.length,100);
  const sum = key=>rows.reduce((a,r)=>a+r[key],0);
  const summaries = Object.fromEntries(['modified','eligible','selected','single','again','returned'].map(k=>[k,sum(k)]));
  return {anchor,kinds,...summaries,overflow:rows.filter(r=>r.overflow).length,
    captured:rows.filter(r=>!r.overflow && r.single).length,one:rows.filter(r=>r.returned===1).length,
    multiple:rows.filter(r=>r.returned>1).length,rows};
}

// A single change from a public commit. vary unrelated edits without
// changing the restored source line; none of the assembled text is run.
async function controls() {
  const a = isolate(['0c46fbbf','src/detectors/stack-signal.mjs',5]);
  const b = isolate(companion);
  const source = a.base.split('\n');
  const target = a.line-1, next = source.findIndex((s,i)=>i>target+4 && s.trim().length>24);
  assert.ok(next>target && !source.includes(a.edit));
  const rows = [];
  await temporary(async cwd=>{
    const put = prepare(cwd+'/repo',{[a.path]:a.base,[b.path]:b.base});
    const variants = ['reset','loss','unrelated','sameCount','insert','relocated','reordered','multiple'];
    for (const mode of variants) {
      put(a.path,a.entry);
      put(b.path,mode==='multiple'?b.entry:b.base);
      const start = capture(cwd+'/repo');
      const final = [...source];
      if (mode==='unrelated') final[target]=a.edit;
      if (mode==='sameCount') final[next]=b.edit;
      if (mode==='insert') final.splice(next,0,b.edit);
      if (mode==='relocated') final[next]=a.edit;
      if (mode==='reordered') [final[next],final[next+1]] = [final[next+1],final[next]];
      put(a.path,final.join('\n'));
      put(b.path,mode==='multiple'?b.base:b.entry);
      const record = receipt(cwd+'/repo',start);
      rows.push({mode,matches:final[target]===a.current,retained:final.includes(a.edit),
        positions:record?record.split('\n').length-1:0});
    }
  });
  return rows;
}

const report = {...tally(),controls:await controls()};
if (process.argv.includes('--report')) console.log(JSON.stringify(report));
else {
  assert.deepEqual(report,JSON.parse(readFileSync(new URL('./trials/quotes/census.json',import.meta.url))));
  const {rows,...summary} = report;
  console.log(summary);
}
