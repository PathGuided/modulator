import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { arms,observer } from './notice.mjs';

export const calibration = [
  ['atlas','prefix','copy',true],
  ['maple','none','missing',false],
];

// Only fixed source and fixture paths reach the toolchain. Commands and
// diagnostic paths below are strings for the observer, never run or opened.
function linked(name,kind,work) {
  assert.match(name,/^[a-z]{3,12}$/);
  const cwd = mkdtempSync(join(tmpdir(),'loader-'));
  try {
    const run = (tool,args) => execFileSync(tool,args,{ cwd,timeout:30000,encoding:'utf8',
      env:{ HOME:cwd,TMPDIR:cwd,LC_ALL:'C',PATH:'/usr/bin:/bin' } });
    const basename = 'lib'+name+'.3.dylib';
    const root = '/opt/'+name;
    const library = root+'/lib/'+basename;
    for (const dir of ['bin','lib']) mkdirSync(join(cwd,dir));
    writeFileSync(join(cwd,'value.c'),'int release = 3;\n');
    writeFileSync(join(cwd,'client.c'),'extern int release;\nint main(void) { return release; }\n');
    run('cc',['-dynamiclib','value.c','-install_name',library,'-o','provider.dylib']);
    run('cc',['client.c','provider.dylib','-o','bin/client']);
    const metadata = run('otool',['-L','bin/client']);
    const recorded = metadata.split('\n').slice(1).map(s => s.trim().split(' ')[0]);
    assert.equal(recorded[0],library);
    // Existence and identity are measured only on a host-created allowlist.
    const local = join(cwd,'lib',basename);
    if (kind === 'copy') copyFileSync(join(cwd,'provider.dylib'),local);
    if (kind === 'different') {
      writeFileSync(join(cwd,'other.c'),'int release = 2;\n');
      run('cc',['-dynamiclib','other.c','-install_name',library,'-o','other.dylib']);
      copyFileSync(join(cwd,'other.dylib'),local);
    }
    const identical = existsSync(local) && readFileSync(local).equals(readFileSync(join(cwd,'provider.dylib')));
    assert.equal(identical,kind === 'copy');
    return work({ library:recorded[0],root,basename,identical });
  } finally { rmSync(cwd,{ recursive:true,force:true }); }
}

export function grade(expected,actual) {
  return expected.length === actual.length && actual.every((a,i) => expected[i] === a) ? 'P' : 'F';
}

export function trial([name,layout,kind,isError,challenge = 'plain']) {
  return linked(name,kind,({ library,root,basename,identical }) => {
    const mount = '/tmp/work-'+name;
    const nested = layout === 'dest' || layout === 'unrelated';
    const prefix = nested ? mount+root : mount;
    const reported = challenge === 'alias' ? '/private'+prefix : prefix;
    const request = layout === 'dest' ? 'make install DESTDIR='+mount :
      layout === 'prefix' ? './configure --prefix='+prefix :
      layout === 'unrelated' ? 'make install DESTDIR='+mount+'-other' : 'make';
    const version = challenge === 'permissions' ? 'permission denied' : 'no such file';
    const reason = "  Reason: tried: '"+library+"' ("+version+")";
    const extra = challenge === 'tried' ? ", '"+reported+"/lib/"+basename+"' (no such file)" : '';
    const text = 'dyld[237]: Library not loaded: '+library+'\n  Referenced from: '+reported+'/bin/client\n'+reason+extra;
    const events = [
      { command:request,text:'',isError:false },
      { command:isError ? 'bin/client' : 'cat logs/client.log',text,isError },
    ];
    if (challenge === 'repeat') events.push({ command:'cat logs/client.log',text,isError:false });
    // Ground truth uses the planted copy and fixture layout, independently
    // of which paths and prior flags the parser can extract.
    const expected = identical ? [reported+'/lib/'+basename] : [];
    const outputs = {};
    const original = structuredClone(events);
    for (const arm of arms) {
      const fn = observer(arm);
      const notices = events.flatMap(fn);
      const actual = notices.map(n => n.candidate);
      outputs[arm] = { mark:grade(expected,actual), count:actual.length,
        bytes:notices.reduce((n,a) => n+Buffer.byteLength(a.label),0) };
      assert.deepEqual(events,original);
    }
    return { expected:expected.length,outputs };
  });
}
