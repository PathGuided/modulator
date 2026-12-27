import assert from 'node:assert/strict';
import { enough } from './oracle.mjs';
import { session } from './sessions.mjs';

const path = 'x.txt';
const files = { [path]: { head: 'a', stage: 'b', current: 'c' } };
const make = (kind, a, b, name = path) => ({ kind, text: '+++ b/' + name + '\n-' + a + '\n+' + b + '\n' });
const net = make('net', 'a', 'c'), first = make('staged', 'a', 'b'), last = make('unstaged', 'b', 'c');
const views = [net, first, last].map(v => ({ ...v, text: 'diff --git a/x.txt b/x.txt\n' + v.text }));
assert(enough({ files, views }));
assert(enough({ files: { [path]: { ...files[path], stage: 'c' } }, views: views.slice(0, 1) }));
for (let i = 0; i < 3; i++) assert(!enough({ files, views: views.filter((_, j) => j !== i) }));
assert(!enough({ files, views: views.map(v => ({ ...v, text: v.text.replace('b/x.txt\n-', 'b/y.txt\n-') })) }));
assert(!enough({ files: { [path]: { ...files[path], stage: 'new' } }, views }));
assert(!enough({ files, views: [...views, { kind: 'note', text: 'old\n' }], untracked: 'new' }));

const staged = await session([true, 'net ready'], true);
const hidden = await session([false, 'net later'], true);
assert(staged.stock && hidden.stock);
assert(staged.local && !hidden.local);
assert(!staged.all && !hidden.all);
console.log({ staged, hidden });
