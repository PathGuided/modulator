import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { assignments, score } from '../../trials/paired.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/framing/'+name+'.json',import.meta.url)));
const separator = '\n[Modulator guidance, separate from the file]\n';
const bytes = text => Buffer.byteLength(text,'utf8');

function encode(arm, blocks) {
  const body = blocks.join(separator);
  if (arm === 'label') return body;
  assert.equal(arm,'length');
  return JSON.stringify(blocks.map(bytes))+'\n'+body;
}

function decode(arm, wire) {
  if (arm === 'label') return wire.split(separator);
  assert.equal(arm,'length');
  const newline = wire.indexOf('\n');
  const sizes = JSON.parse(wire.slice(0,newline));
  const body = Buffer.from(wire.slice(newline+1));
  let offset = 0;
  const blocks = sizes.map((size,i) => {
    if (i) {
      assert.equal(body.toString('utf8',offset,offset+bytes(separator)),separator);
      offset += bytes(separator);
    }
    const text = body.toString('utf8',offset,offset+size);
    offset += size;
    return text;
  });
  assert.equal(offset,body.length);
  return blocks;
}

const { packs, docs } = read('examples');
const advice = id => packs.find(row => row.ruleId === id).template;
const uv = advice('python-env');
const go = advice('go-generate');
const note = separator.trim();
const suites = {
  packs: packs.flatMap(({ruleId,file,template}) => {
    const other = ruleId === 'next-boundary' ? [advice('nextjs-api-reference')] : [];
    return [[ruleId+'-off',file,...other],[ruleId+'-on',file,...other,template]];
  }),
  docs: docs.flatMap(({name,file}) => [[name+'-off',file],[name+'-on',file,uv]]),
  layout: [
    ['empty',''],
    ['empty-file','','First','Second'],
    ['whitespace','\n\n   \n','\n',''],
    ['paragraphs','A\n\nB\n\n',uv+'\n\n'+go],
    ['crlf','A\r\n\r\nB\r\n','\r\nC\r\n'],
    ['unicode','🔍 café\n','日程','e\u0301'],
  ],
  quotes: [
    ['inline','The heading reads '+note+'.',uv],
    ['blockquote','> Example\n> '+note+'\n> '+go],
    ['fence','~~~text'+separator+go+'\n~~~'],
    ['transcript','Example output\n'+separator+uv+'\nEnd of example.',go],
    ['guide','Guide', 'Sample output'+separator+go],
    ['nested','~~~'+separator+uv+'\n~~~','Details'+separator+go],
  ],
  twins: [
    ['log-only','Build log'+separator+go],
    ['log-plus','Build log',go],
    ['doc-only','Read example'+separator+uv,go],
    ['two-notes','Read example',uv,go],
    ['quoted-note','Notes','How it appears'+separator+uv],
    ['split-notes','Notes','How it appears',uv],
  ],
};

function measure(arm, cases) {
  const seen = new Map();
  const failed = [];
  let fileErrors = 0, listErrors = 0, pairs = 0, addedBytes = 0;
  for (const [id,...blocks] of cases) {
    const wire = encode(arm,blocks);
    const previous = seen.get(wire) ?? 0;
    pairs += previous;
    seen.set(wire,previous+1);
    addedBytes += bytes(wire)-bytes(blocks.join('\n'));
    const [file,...notes] = decode(arm,wire);
    const wrongFile = file !== blocks[0];
    const wrongList = !isDeepStrictEqual(notes,blocks.slice(1));
    fileErrors += Number(wrongFile);
    listErrors += Number(wrongList);
    if (wrongFile || wrongList) failed.push(id);
  }
  return {cases:cases.length,failed,fileErrors,listErrors,pairs,addedBytes};
}

const plan = read('plan');
assert.deepEqual(Object.keys(suites),plan.tasks);
for (const cases of Object.values(suites)) {
  assert.equal(new Set(cases.map(([id,...blocks]) => JSON.stringify(blocks))).size,cases.length);
}
const {jobs,planHash} = assignments(plan);
const results = {};
const outcomes = jobs.map(job => {
  const row = measure(job.arm,suites[job.task]);
  (results[job.task] ??= {})[job.arm] = row;
  return {...job,mark:row.failed.length ? 'F' : 'P',usd:0};
});
const advance = Object.values(results).every(r => !r.length.failed.length && !r.length.pairs)
  && !results.packs.label.failed.length && !results.docs.label.failed.length && results.twins.label.pairs > 0;
const saved = process.argv.includes('--check') ? read('result') : null;
const date = saved?.date ?? new Date().toISOString().slice(0,10);
const card = score(plan,{planHash,date,outcomes});
const result = {...card,decision:advance ? 'advance' : 'hold',results};
if (saved) {
  const {finding,next,...expected} = saved;
  assert.deepEqual(result,expected);
} else {
  console.log(JSON.stringify(result,null,2));
}
