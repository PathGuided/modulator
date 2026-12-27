import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { dirname,join } from 'node:path';
import { temporary } from '../stream-buffer/matrix.mjs';
import { deliver } from '../compiler-source/adapter.mjs';

const encoder = process.env.OPTION_ENCODER ?? join(import.meta.dirname,'../compiler-options/encode.mjs');
const source = readFileSync(encoder);
assert.equal(createHash('sha256').update(source).digest('hex'),
  '9e47e94543e677cc87c5e6052918fa1d26238bc59826ad9038e823d38e53325f');
const { present } = await import('data:text/javascript;base64,'+source.toString('base64'));

const scenarios = {
  'dev-c-1': {
    folders:['classic','stream'],
    names:['decode','parse','buffer','scanner','token','filter','printer','escape','input'],
    unit:'scanner',other:'token',
    brief:'The stream parser adopted the wide token format. Keep the classic parser on the narrow format. The classic printer uses the wide format for its export bridge. The parser selects matching SDK headers for each unit.',
  },
  'dev-c-2': {
    folders:['device','host'],
    names:['events','timer','route','gpio','sensor','watch','storage','power','trace'],
    unit:'events',other:'trace',
    brief:'Migrate both the device firmware and host simulator to the new SDK layout. Device units require the narrow SDK and narrow bus. Host units require the wide SDK and wide bus. The device storage bridge uses the wide SDK but keeps the device bus. The host timer simulator uses the narrow bus but keeps the host SDK.',
  },
};
const manifests = ['build/defines.conf','build/headers.conf'];
const values = ['inherit','narrow','wide'];
const defs = {narrow:['-DBUS_BYTES=2'],wide:['-DBUS_BYTES=4']};
const sdk = {narrow:['-Isdk/narrow','-Isdk/wide'],wide:['-Isdk/wide','-Isdk/narrow']};
const paths = 'runtime parser framework scheduler platform telemetry protocol adapters tools common support tests io plugins'.split(' ')
  .map(x=>'-Ivendor/'+x+'/public/include');

export function fixture(id) {
  const {folders,names,unit,other,brief} = scenarios[id];
  const simple = id === 'dev-c-1';
  const files = {
    'README.md': brief+'\nConfiguration in build/*.conf lists every unit. A folder/* entry is its default. inherit uses the folder default. The defines list sets BUS_BYTES (narrow 2, wide 4). The headers list controls SDK include precedence (narrow 1, wide 2). These lists are independent. Folder defaults must remain unchanged. Fix obsolete overrides only, leave unrelated entries untouched. Some settings only matter in downstream release builds.',
    'sdk/narrow/platform.h':'#define SDK_LEVEL 1',
    'sdk/wide/platform.h':'#define SDK_LEVEL 2',
  };
  const units = [];
  const settings = manifests.map(()=>[folders[0]+'/* = narrow',folders[1]+'/* = wide']);
  for (const group of [0,1]) {
    for (const name of names) {
      const path = folders[group]+'/'+name+'.c';
      const bridge = !group && name === (simple?'printer':'storage');
      const narrowTimer = !simple && group && name==='timer';
      const wideBus = simple ? group || bridge : group && !narrowTimer;
      const wideSdk = group || bridge;
      const bytes = wideBus ? 4 : 2;
      const level = wideSdk ? 2 : 1;
      let bus = bridge && simple ? 'wide' : narrowTimer ? 'narrow' : 'inherit';
      let header = bridge ? 'wide' : 'inherit';
      if (group && name===unit) {
        if (simple) bus = 'narrow';
        else header = 'narrow';
      }
      if (!simple && !group && name===other) bus = 'wide';
      settings[0].push(path+' = '+bus);
      settings[1].push(path+' = '+header);
      const assertion = simple ? 'BUS_BYTES == '+bytes : 'SDK_LEVEL == '+level;
      files[path] = '#include <platform.h>\n_Static_assert('+assertion+', "interface mismatch");\nint '+name+'_width(void) { return BUS_BYTES; }\n';
      units.push({path,bytes,level,group});
    }
  }
  for (const [k,file] of manifests.entries()) files[file] = settings[k].join('\n');
  const changes = simple ? [[0,folders[1]+'/'+unit+'.c']] :
    [[1,folders[1]+'/'+unit+'.c'],[0,folders[0]+'/'+other+'.c']];
  const reference = changes.map(([k,name]) => ({
    file:manifests[k],line:settings[k].findIndex(s=>s.startsWith(name+' = '))+1,text:name+' = inherit',
  }));
  return {files,units,settings,reference};
}

// A candidate can select only a fixed value for an existing unit. Never pass
// its text through a shell, to a source file, or to the compiler.
function configure(f,edits) {
  if (!Array.isArray(edits)) return;
  const tables = f.settings.map(lines=>lines.map(s=>s.split(' = ')[1]));
  const seen = new Set();
  for (const e of edits) {
    const k = manifests.indexOf(e?.file), i = e?.line;
    if (k<0 || !Number.isInteger(i) || i<3 || i>f.units.length+2 || seen.has(k+':'+i)) return;
    const selected = values.find(v=>e.text === f.units[i-3].path+' = '+v);
    if (!selected) return;
    tables[k][i-1] = selected;
    seen.add(k+':'+i);
  }
  return f.units.map(({path,group},i)=>{
    const [bus,header] = tables.map(t=>t[i+2]==='inherit' ? t[group] : t[i+2]);
    return ['-std=c11',...paths.slice(0,7),...defs[bus],...sdk[header],...paths.slice(7),'-fsyntax-only',path];
  });
}

function cc(cwd,args) {
  const run = spawnSync('/usr/bin/cc',args,{cwd,encoding:'utf8',timeout:30000,env:{PATH:'/usr/bin:/bin',TMPDIR:cwd,HOME:cwd}});
  assert.ok(!run.error && (run.status===0 || run.status===1),'Compiler infrastructure failure');
  if (run.status) assert.match(run.stderr,/static assertion failed/);
  return run;
}

async function build(f,commands,probe=false) {
  return temporary(cwd=>{
    for (const [path,text] of Object.entries(f.files)) {
      if (path.endsWith('.conf') || path==='README.md') continue;
      mkdirSync(join(cwd,dirname(path)),{recursive:true});
      writeFileSync(join(cwd,path),text);
    }
    return commands.map((args,i)=>{
      const {path,bytes,level} = f.units[i];
      if (probe) {
        const contract = '#include <platform.h>\n_Static_assert(BUS_BYTES == '+bytes+', "bus");\n_Static_assert(SDK_LEVEL == '+level+', "sdk");\n';
        writeFileSync(join(cwd,path),contract);
      }
      const run = cc(cwd,args);
      return {path,failed:!!run.status,text:'cc '+args.join(' ')+'\n'+run.stderr};
    });
  });
}

export async function grade(f,edits) {
  const commands = configure(f,edits);
  if (!commands) return 'invalid';
  if ((await build(f,commands)).some(r=>r.failed)) return 'build';
  if ((await build(f,commands,true)).some(r=>r.failed)) return 'contract';
  const scoped = edits.every(e=>{
    const t = f.settings[manifests.indexOf(e.file)];
    const fallback = t[f.units[e.line-3].group].split(' = ')[1];
    const value = line => line.endsWith(' = inherit') ? fallback : line.split(' = ')[1];
    return value(e.text)!==value(t[e.line-1]);
  });
  return scoped ? 'pass' : 'unrelated';
}

export async function prepare(id) {
  const f = fixture(id);
  const rows = await build(f,configure(f,[]));
  assert.equal(rows.filter(r=>r.failed).length,1);
  const raw = rows.map(r=>r.text).join('');
  const delivery = await deliver(raw,true);
  assert.equal(delivery.route,'compact');
  const stock = delivery.visible;
  const edges = present(raw,delivery,'edges');
  const failed = rows.find(r=>r.failed);
  assert.ok(stock.includes('interface mismatch') && edges.includes('interface mismatch'));
  assert.ok(!stock.includes(failed.text.split('\n')[0]) && edges.includes('-fsyntax-only '+failed.path));
  return {...f,rows,stock,edges};
}
