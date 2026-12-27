import assert from 'node:assert/strict';
import { prepare,grade } from './workspace.mjs';
import { build } from './builder.mjs';

for (const id of ['dev-c-1','dev-c-2']) {
  const f = await prepare(id);
  const ref = f.reference;
  const first = ref[0];
  const replace = (file,line,value)=>({file,line,text:f.files[file].split('\n')[line-1].split(' = ')[0]+' = '+value});
  const corrections = id==='dev-c-1'
    ? [[...ref,replace('build/defines.conf',9,'inherit')],'build']
    : [[first],'contract'];
  const examples = [
    [[], 'build'],
    corrections,
    [[...ref,replace('build/headers.conf',3,'wide')],id==='dev-c-1'?'contract':'build'],
    [[...ref,replace('build/headers.conf',4,'narrow')],'unrelated'],
    [[replace(first.file,1,'wide')],'invalid'],
    [[{...first,text:first.text+' -DOTHER=2'}],'invalid'],
    [[...ref,first],'invalid'],
    [[{...first,file:'../outside'}],'invalid'],
  ];
  for (const [edits,expected] of examples) assert.equal(await grade(f,edits),expected);
  assert.equal(await grade(f,ref),'pass');
  const explicit = ref.map(e=>replace(e.file,e.line,e.file.includes('headers') || id==='dev-c-1'?'wide':'narrow'));
  assert.equal(await grade(f,explicit),'pass');
  const call = (name,args)=>({id:name,type:'function',function:{name,arguments:JSON.stringify(args)}});
  let i=0;
  const example = await build(f,'edges',async messages=>{
    if (i) assert.ok(messages.at(-1).content.includes('cc '));
    const tool_calls = i++ ? [call('submit',{edits:ref})] : [
      call('read',{path:'README.md'}),call('search',{text:'inherit'}),call('recheck',{path:f.units[0].path}),
    ];
    return {finish_reason:'tool_calls',message:{role:'assistant',tool_calls}};
  });
  assert.deepEqual(example.edits,ref);
  console.log(id,'two correct patches accepted, eight mutants rejected. Bytes',Buffer.byteLength(f.stock),Buffer.byteLength(f.edges));
}
