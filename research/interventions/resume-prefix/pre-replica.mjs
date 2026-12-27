import assert from 'node:assert/strict';
import { build,settings } from './service.mjs';
import { normalized } from './expose.mjs';

for (const task of Object.keys(settings)) {
  const a = await build(task,'stock','offline/scripted');
  const b = await build(task,'local','offline/scripted');
  assert(JSON.stringify(normalized(a))===JSON.stringify(normalized(b)));
  console.log(task,a.map(r=>JSON.stringify(r.messages).length));
}
