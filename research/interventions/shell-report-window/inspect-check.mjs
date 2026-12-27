import assert from 'node:assert/strict';
import { inspect } from './inspect-command.mjs';

const path = '/reports/session-01/output.txt';
const text = 'Alpha\nMISMATCH one\nclient\nMismatch two\nserver\n\n箱\nMISMATCH three\n';
const run = command => inspect(command, path, text);

assert.deepEqual(run(`sed -n '2,4p' "${path}"`), {
  kind: 'sed', left: 2, right: 4, text: 'MISMATCH one\nclient\nMismatch two\n',
});
assert.equal(run(`sed -n "7,20p" ${path}`).text, '箱\nMISMATCH three\n');
assert.equal(run(`sed -n 9,9p ${path}`).text, '');
assert.deepEqual(run(`cat '${path}'`), { kind: 'cat', text });
assert.deepEqual(run(`head -n 2 ${path}`), { kind: 'head', text: 'Alpha\nMISMATCH one\n' });
assert.deepEqual(run(`tail -n 3 ${path}`), { kind: 'tail', text: '\n箱\nMISMATCH three\n' });
assert.deepEqual(run(`grep -n 'MISMATCH one' ${path}`), { kind: 'grep', text: '2:MISMATCH one\n' });
assert.equal(run(`grep -inC1 mismatch ${path}`).text,
  '1-Alpha\n2:MISMATCH one\n3-client\n4:Mismatch two\n5-server\n--\n7-箱\n8:MISMATCH three\n');
assert.equal(run(`grep -B 1 -A2 "client" ${path}`).text,
  'MISMATCH one\nclient\nMismatch two\nserver\n');
assert.equal(run(`grep -F 'M.SMATCH' ${path}`).text, '');
assert.equal(run(`grep -n MISMATCH ${path}`).text, '2:MISMATCH one\n8:MISMATCH three\n');

for (const command of [
  `sed -n '0,4p' ${path}`, `sed -n 4,2p ${path}`, `sed -n '1,2p;4p' ${path}`,
  `cat ${path}.bak`, `cat ${path} ${path}`, `cat '${path}`, `cat ${path} | head`,
  `cat ${path}\ncat ${path}`, `cat ${path} > out`, `cat $(pwd)${path}`,
  `grep -n 'M.SMATCH' ${path}`, `grep '.*' ${path}`, `grep -E MISMATCH ${path}`,
  `grep -A 2 -C3 error ${path}`, `head -n -1 ${path}`, `tail -n +2 ${path}`,
  `cat ${path} && cat ${path}`, `sed -n '1,2p' ${path};`, null,
]) assert.equal(run(command), null, command);

const status = text + 'Exit code 1';
assert.equal(inspect('sed -n 8,9p ' + path, path, status).text, 'MISMATCH three\nExit code 1');
assert.equal(inspect('tail -n 1 ' + path, path, status).text, 'Exit code 1');
