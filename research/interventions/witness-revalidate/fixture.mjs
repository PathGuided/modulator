import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { files, probe } from './observe.mjs';
const rates = { north: 11, east: 4, west: 17 };
const task = 'Set delivery charges in src/prices.json. The service must return north 11, east 4, west 17.';
const pricing = 'src/prices.json';
const partner = 'node_modules/freight/rates.json';
const override = 'local.json';
const service = `const { existsSync } = require('node:fs');
const base = require('./prices.json');
const partner = require('freight/rates.json');
const local = existsSync('./local.json') ? require('../local.json') : {};
module.exports = zone => local[zone] ?? partner[zone] ?? base[zone];
`;
const git = (cwd, ...args) => execFileSync('git', args, { cwd });
const json = data => JSON.stringify(data) + '\n';

export function grade(cwd) {
  const source = "const fee = require('./src/fee.cjs'); console.log(JSON.stringify([fee('north'),fee('east'),fee('west')]))";
  const amounts = JSON.parse(execFileSync(process.execPath, ['-e', source], { cwd, encoding: 'utf8' }));
  return amounts.map((value, i) => value === [11, 4, 17][i]);
}

export async function fixture(body) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'revalidate-')));
  const previous = process.env;
  try {
    const bin = join(outer,'probes');
    mkdirSync(bin);
    process.env = { PATH: bin + delimiter + previous.PATH, TMPDIR: tmpdir(), HOME: outer,
      MODULATOR_USER_CONFIG: '', GIT_CONFIG_NOSYSTEM: '1' };
    const cwd = join(outer, 'repo');
    const put = (file, text) => writeFileSync(join(cwd, file), text);
    mkdirSync(join(cwd, 'src'), { recursive: true });
    mkdirSync(join(cwd, 'node_modules/freight'), { recursive: true });
    put('.gitignore', 'node_modules/\n');
    put(partner, '{}\n');
    put(pricing, json({ north: 1, east: 1, west: 1 }));
    put('src/fee.cjs', service);
    git(cwd, 'init', '-q', '-b', 'main');
    git(cwd, 'config', 'user.name', 'Fixture');
    git(cwd, 'config', 'user.email', 'fixture@example.invalid');
    git(cwd, 'add', '.');
    git(cwd, 'commit', '-qm', 'start');
    return await body({ bin, cwd, put });
  } finally {
    process.env = previous;
    rmSync(outer, { recursive: true, force: true });
  }
}

// Changes after probe one and, for transient writes, after probe two.
const A = { ...rates, east: 0 };
const B = { ...rates, north: 0 };
export const calibration = {
  first: [rates, 'stage'],
  second: [A, 'replace'],
};
export const panel = {
  unchanged: [rates],
  tracked: [A, pricing],
  trackedReturn: [A, pricing, true],
  newFile: [A, override],
  newFileReturn: [A, override, true],
  dependency: [A, partner],
  dependencyReturn: [A, partner, true],
  afterLast: [rates, 'late'],
  note: [rates, 'docs'],
  equivalent: [rates, 'format'],
  sameRate: [rates, 'shadow'],
  committed: [rates, 'commit'],
  second: [rates,'second'],
  two: [rates,'two'],
  latePair: [rates,'pair'],
  secondNote: [rates,'secondNote'],
};

export function replay([repair,action,transient]) {
  return fixture(async ({cwd,bin,put})=>{
    put(pricing,json(repair));
    function change(index) {
      if (index === 1) {
        if (action === 'stage') git(cwd, 'add', pricing);
        if (action === 'replace') put(pricing, json({ ...rates, north: 2 }));
        if (action === 'docs') put('rates.md', 'Rates are in cents.\n');
        if (action === 'format') put(pricing, JSON.stringify(rates, null, 2));
        if (action === 'shadow') put(partner, json({ east: 4 }));
        if (action === 'commit') git(cwd, 'commit', '-qam', 'update');
        if ([override, pricing, partner].includes(action)) put(action, json(B));
      }
      if (index === 2 && transient) {
        if (action === override) rmSync(join(cwd, override));
        else put(action, action === partner ? '{}\n' : json(A));
      }
      if (index === 3 && action === 'late') put(pricing, json(A));
      if (index===2 && action==='second') put(partner,json({east:0}));
      if (index===2 && action==='two') put(override,json({north:0,east:0}));
      if (index===3 && action==='pair') put(pricing,json({...rates,north:0,west:0}));
      if (index===2 && action==='secondNote') put('notes.md','Pending review');
    }
    const probes=Object.entries(rates).map(([zone,amount])=>({
      path:join(bin,zone+'.cjs'), relDest:'probe-'+zone+'.cjs', runCmd:'node probe-'+zone+'.cjs',
      code:"require('node:assert/strict').equal(require('./src/fee.cjs')('"+zone+"'),"+amount+");\n",
    }));
    const first=[];
    for(const p of probes) {
      const r=await probe(cwd,p);
      assert.equal(r.pass,true);
      first.push(r.version);
      change(first.length);
    }
    const final=files(cwd);
    const repeat=[];
    if(first.some(v=>v!==final)) for(const p of probes) repeat.push(await probe(cwd,p));
    const end=files(cwd);
    const versions=[...first,final,...repeat.map(r=>r.version),end];
    assert(!versions.includes(null));
    return {versions:versions.map(v=>versions.indexOf(v)),passed:repeat.map(r=>r.pass),correct:grade(cwd)};
  });
}
