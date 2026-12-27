import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporary } from '../stream-buffer/matrix.mjs';

export const calibration = [['lumen',5,8,'vary'],['rivet',18,24,'vary']];
export function compile([stem,count,paths,kind]) {
  return temporary(cwd => {
    const file = (name,source) => writeFileSync(join(cwd,name),source);
    file('abi.h','#define SLOT(n) ((n) == MODULE ? 1 : -1)\n');
    const lines = [];
    const failed = kind === 'early' ? 0 : Math.floor(count/2);
    let cause,headline;
    const ok = kind === 'success';
    for (let i=0;i<count;i++) {
      const name = stem+'_'+i+'.c';
      const group = kind === 'twins' ? i%2 : kind === 'same' ? 0 : i;
      const expected = !ok && i === failed ? 99 : group;
      file(name,'#include "abi.h"\nint entry_'+i+'[SLOT('+expected+')];\n');
      const flags = Array.from({length:paths},(_,j) =>
        '-Iinclude/'+stem+'/'+(kind==='scatter'? i : kind==='twins'? group : 'lib')+'/api_'+j);
      const mid = Math.floor(paths/2);
      flags.splice(kind==='first'?0:kind==='last'?flags.length:mid,0,'-DMODULE='+group);
      if (kind === 'swap' && i%2) [flags[mid+1],flags[mid+2]] = [flags[mid+2],flags[mid+1]];
      if (kind === 'insert' && i%3 === 0) flags.splice(mid,0,'-DMODE=0','-UMODE');
      const args = [...flags,'-fsyntax-only',name];
      lines.push(['cc',...args].join(' '));
      const run = spawnSync('cc',args,{cwd,encoding:'utf8',timeout:30000,env:{PATH:'/usr/bin:/bin',TMPDIR:cwd,HOME:cwd}});
      assert.equal(run.status,(!ok && i===failed)?1:0,run.error?.message ?? run.stderr);
      if (run.status) {
        assert.ok(run.stderr.includes('negative size'));
        cause = lines.at(-1);
        headline = run.stderr.split('\n')[0];
        assert.ok(headline.includes(name+':') && headline.includes('error:'));
        lines.push(run.stderr.trimEnd());
      }
    }
    if (kind === 'collision') lines.push('[opt1] = compiler output');
    if (kind === 'many') lines.push(...Array.from({length:110},(_,i) => 'step '+i));
    if (kind === 'utf8') lines.push('résumé • 完了');
    if (kind === 'padding') lines.push('building shared stages\n'.repeat(360));
    return {raw:lines.join('\n')+'\n',status:ok ? 0 : 1,cause,headline};
  });
}
