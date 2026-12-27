import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { run } from './host.mjs';

const app = 'services/mail worker';
const lib = app + '/node_modules/mail-style/suffix.json';
const override = 'shared/fr CA.json';
const service = `
const fs = require('node:fs');
const suffix = require('mail-style/suffix.json');
const translations = require('../../shared/catalog.json');
module.exports = locale => {
  const name = '../../shared/' + locale + '.json';
  const text = fs.existsSync(name) ? require(name) : translations[locale.split(' ')[0]] ?? translations.en;
  return text + suffix;
};
`;
function digest(root, name = '') {
  const h = createHash('sha256');
  for (const entry of readdirSync(join(root,name), { withFileTypes:true }).sort((a,b)=>a.name<b.name?-1:1)) {
    const p = name + entry.name;
    if (p === '.git' || p === '.env' || p === 'services/mail worker/witness.cjs') continue;
    const bytes = entry.isDirectory() ? digest(root, p+'/') : readFileSync(join(root,p)).toString('base64');
    h.update(JSON.stringify([p,bytes]));
  }
  return h.digest('hex');
}
const probes = [
  ['greeting','de','Hallo!'], ['regional','fr CA','Bonjour!'], ['fallback','it','Hello!'],
];
function check([id, locale, expected]) {
  return Buffer.from(`
const fs = require('node:fs');
const { readFileSync, readdirSync } = fs;
const { createHash } = require('node:crypto');
const { join } = require('node:path');
const git = (...args) => require('node:child_process').execFileSync('git', args, {encoding:'utf8'}).trim();
${digest.toString()}
const output = require('./render.cjs')(${JSON.stringify(locale)});
const receipt = { id:'${id}', output, tree:digest('../..'), base:git('rev-parse','HEAD'), exposed:fs.existsSync('../../.env'), tags:git('tag') };
git('tag','local-${id}');
fs.writeFileSync('../../shared/catalog.json','{}');
fs.writeFileSync('node_modules/mail-style/suffix.json','"?"');
fs.appendFileSync(process.env.RECEIPTS, JSON.stringify(receipt)+'\\n');
require('node:assert/strict').equal(output,${JSON.stringify(expected)});
`);
}

export async function observe(task, arm, mutant = '') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'witness-linked-')));
  try {
    const primary = join(dir,'primary'), root = join(dir,'locale branch');
    mkdirSync(primary);
    mkdirSync(join(dir,'probes'));
    const git = (...args) => execFileSync('git', ['-c','user.name=Mail','-c','user.email=mail@example.invalid',...args],
      {cwd:dir,encoding:'utf8'}).trim();
    const work = (...args) => git('-C',root,...args);
    const put = (name, text) => {
      mkdirSync(dirname(join(root,name)),{recursive:true});
      writeFileSync(join(root,name),text);
    };
    const catalog = (en, de = 'Hallo') => put('shared/catalog.json',JSON.stringify({en,de,fr:'Bonjour'}));
    git('-C',primary,'init','--template=','-q','-b','main');
    git('-C',primary,'commit','--allow-empty','--no-gpg-sign','-qm','init');
    git('-C',primary,'worktree','add','-q','-b','translations',root);
    put('.gitignore','node_modules/\n.env\n');
    put('.env','excluded fixture');
    put(app+'/render.cjs', service);
    put(lib,'"!"');
    catalog('Hello');
    if (['remove','rename'].includes(task)) put(override,'"Salut"');
    work('add','.');
    work('commit','--no-gpg-sign','-qm','mail');
    const head = work('rev-parse','HEAD');
    if (task === 'mixed') {
      catalog('Welcome','Servus');
      work('add','shared/catalog.json');
      catalog('Hello','Servus');
    }
    if (task === 'repair') catalog('Hey','Servus');
    if (task === 'dependency') put(lib,'"."');
    if (task === 'replace' || task === 'local') put(override,'"Allo"');
    if (mutant === 'language') catalog('Ciao');
    if (mutant === 'dependency') put(lib,'"?"');
    if (mutant === 'override') rmSync(join(root,override));
    const state = () => [work('rev-parse','HEAD'),work('write-tree'),work('status','--porcelain'),work('tag'),
      digest(root),readFileSync(join(root,'.env'),'utf8')];
    let before = state();
    const first = before[4];
    function update() {
      assert.deepEqual(state(),before);
      switch (task) {
        case 'replace': put(override,'"Salut"'); break;
        case 'dependency': put(lib,'"!"'); break;
        case 'remove': work('rm','-q',override); break;
        case 'rename': work('mv',override,'shared/it.json'); break;
        case 'mixed': catalog('Hi'); break;
        case 'repair': catalog('Hello'); break;
        case 'pin':
        case 'move':
          catalog('Welcome');
          work('add','shared/catalog.json');
          work('commit','--no-gpg-sign','-qm','new default');
          break;
      }
      before = state();
    }
    const path = join(dir,'seen');
    const batch = probes.map(p => ({ id:p[0], code:check(p), path:join(dir,'probes',p[0]+'.cjs'),
      relDest:'witness.cjs', runCmd:'node witness.cjs' }));
    const row = await run(arm,batch,{root:join(root,app), baseSha:task==='pin'?head:null,
      env:{PATH:process.env.PATH,TMPDIR:dir,RECEIPTS:path}},dir,update);
    assert.deepEqual(state(),before);
    assert.equal(before[3],'');
    assert.deepEqual(readdirSync(join(dir,'reviews')),[]);
    assert(!readdirSync(dir).some(n=>n.startsWith('base-')));
    const receipts = readFileSync(path,'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(receipts.length,3);
    return {...row, reads:receipts.map(({tree,base,...r},i) => ({...r,
      exact:tree===(i?before[4]:first), current:base===(i && task==='move'?before[0]:head)}))};
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
}
