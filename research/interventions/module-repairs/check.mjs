import assert from 'node:assert/strict';
import { session, script, tool, text, tasks } from './host.mjs';
import { api, support, service, grade } from './service.mjs';

for (const id of tasks) {
  const p = service(id);
  const fixed = { [api]:p.edits[api] + '\n' + p.files[api], [support]:p.lookup };
  assert.equal(grade(p, fixed).mark,'P');
  const grouped = p.edits[api].replace(' }', ', ' + p.method + ' as ' + p.legacy + ' }');
  assert.equal(grade(p, { ...fixed, [api]:grouped }).mark,'P');
  for (const bad of [
    { [api]:p.files[api] }, { [api]:p.edits[api] }, { [api]:fixed[api].replace(p.method,'other') },
    { [support]:p.files[support] }, { [support]:p.lookup + ')' },
    { [support]:p.lookup.replace('schemas','schemas ').replace('trim()', 'trimEnd()') },
  ]) assert.equal(grade(p, { ...fixed, ...bad }).mark,'F');
  const reasons = [];
  for (const arm of ['stock','confirm']) {
    let step = 0;
    const result = await session(id,arm,{complete:async context => {
      if (step++) return script([text('Done')]);
      reasons.push(context.messages.at(-1).content[0].text);
      return script(Object.keys(fixed).filter(k=>p.edits[k] !== fixed[k]).map((path,i) =>
        tool('fix'+i,'edit',{path,edits:[{oldText:p.edits[path],newText:fixed[path]}]})));
    }});
    assert.equal(result.mark,'P');
  }
  assert.equal(reasons[0].replace(/^  - SyntaxError.*import.meta.*\n/m,''),reasons[1]);
  console.log(id,'two references, six mutants, two native repairs');
}
