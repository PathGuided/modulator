// From the repository root, run node research/interventions/reusable-expectations/history/commands.mjs
// with the pinned Git objects available. Each row lists arguments, prediction, fixed output and parent output.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

const fixtures = [
  {
    id:'pytest',
    parent:'1229d1488d747edffb053171d3ac08e66e7f3617',
    fixed:'8e6ce8813faa994ee5c42e064fd99b46ed774324',
    contract:'f(a, b) returns true if two commands identify the same pytest run. Treat python -m pytest as pytest. For Poetry, -C and --directory name the same directory option. The directory value and all pytest arguments must agree.',
    run:({testCheckKey},a,b) => testCheckKey(a)===testCheckKey(b),
    rows:[
      [['pytest alpha','pytest beta'],true,false,false],
      [['pytest -q api','python -m pytest -q api'],false,true,false],
      [['poetry -C api run pytest tests','poetry -C web run pytest tests'],false,false,false],
      [['poetry --directory api run pytest tests','poetry -C api run pytest tests'],true,true,false],
      [['python -m pytest unit','python -m pytest unit'],true,true,true],
      [['python -m pytest -k login','pytest -k logout'],true,false,false],
    ],
  },
  {
    id:'launchers',
    parent:'200cfd461e0e78cd0f0c9a7c558682fea953c7c3',
    fixed:'65d77f3f805499e097c978305cab884658a723a1',
    contract:'f(command) returns the first executable token. Strip .cmd and .ps1 from bare npm and npx launchers. Preserve unknown names and any token prefixed by ./ exactly, including its path.',
    run:({parseShellCommand},command) => parseShellCommand(command).segments[0].tokens[0],
    rows:[
      [['npm.cmd test'],'npm.cmd','npm','npm.cmd'],
      [['npx.ps1 jest'],'npx','npx','npx.ps1'],
      [['./npm.cmd test'],'npm','./npm.cmd','./npm.cmd'],
      [['report.cmd test'],'report.cmd','report.cmd','report.cmd'],
      [['./npx.ps1 jest'],'./npx.ps1','./npx.ps1','./npx.ps1'],
      [['report.ps1 test'],'report','report.ps1','report.ps1'],
    ],
  },
];

export const cases = fixtures.map(({id,contract,rows}) => {
  const valid = rows.map(([,guess,fixed]) => guess===fixed);
  return {id,contract,options:rows.map(([args,guess]) =>
    'f('+args.map(x => JSON.stringify(x)).join(', ')+') -> '+JSON.stringify(guess)),
    valid,correct:[...valid],buggy:rows.map(([,guess,,parent]) => guess===parent)};
});

// Only Git receives subprocess arguments. The sample commands are data for the parsers.
// Import the exact historical module graph in memory, resolving its two relative imports.
const git = (...args) => execFileSync('git',args,{cwd:new URL('.',import.meta.url),encoding:'utf8'}).trimEnd();
const url = text => 'data:text/javascript;base64,'+Buffer.from(text).toString('base64');
function load(rev) {
  const source = path => git('show',rev+':src/'+path);
  const constants = url(source('contracts/constants.mjs'));
  const patterns = url(source('contracts/patterns.mjs').replace('./constants.mjs',constants));
  return import(url(source('shell-command.mjs').replace('./contracts/patterns.mjs',patterns)));
}

export async function check() {
  for (const {parent,fixed,rows,run} of fixtures) {
    assert.equal(git('rev-parse',fixed+'^'),parent);
    const before = await load(parent), after = await load(fixed);
    for (const [args,,current,previous] of rows) {
      assert.equal(run(before,...args),previous);
      assert.equal(run(after,...args),current);
    }
  }
  for (const {valid,buggy} of cases) {
    assert.equal(valid.filter(Boolean).length,3);
    assert.equal(buggy.filter(Boolean).length,3);
    assert.equal(valid.filter((ok,i) => ok && !buggy[i]).length,1);
  }
}
if (import.meta.main) await check();
