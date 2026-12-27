import { isDeepStrictEqual } from 'node:util';

export const tasks = ['returns','dispatch'];
export const command = 'node --test --test-reporter=tap acceptance.test.cjs';
const format = value => JSON.stringify(value,null,2)+'\n';

const returns = {
  request:'Roll out the new 48-hour Plus return window to the policy service and to the receipt portal, which uses minutes. Leave the other plans and the grace period alone.',
  data:{
    'policy.json': { basic:24, plus:72, enterprise:96 },
    'portal.json': { basic:1440, plus:4320, enterprise:5760, graceMinutes:60 },
  },
  first:'policy.json', oldText:'"plus": 72', newText:'"plus": 48',
  second:'portal.json', from:'"plus": 4320', to:'"plus": 2880',
  name:'Plus receipts expire at the policy deadline',
  consumer:`const hours = require('./policy.json');
const minutes = require('./portal.json');
exports.deadlines = plan => [hours[plan] * 60, minutes[plan]];
exports.grace = minutes.graceMinutes;`,
  test:`test('Plus receipts expire at the policy deadline', () => assert.deepEqual(service.deadlines('plus'),[2880,2880]));
test('retain existing plans', () => {
  assert.deepEqual(service.deadlines('basic'),[1440,1440]);
  assert.deepEqual(service.deadlines('enterprise'),[5760,5760]);
  assert.equal(service.grace,60);
});`
};

const dispatch = {
  request:'Move the Quay district sorting depot and all eligible last-mile handoffs from D6 to D8. Only active direct pickups in the launch roster for Quay transfer. Preserve stopped, indirect and other-district routes, including their reserved slots. Use the roster and the partner registry.',
  data:{
    'depots.json': { Quay:'D6', Strand:'D6', Park:'D8' },
    'roster.json': { Quay:['Kite','Bell','Wren','Sun'], Strand:['Ferry','Dart'] },
    'partners.json': {
      Kite:{slot:'r04',state:'active',channel:'relay'},
      Bell:{slot:'r03',state:'stopped',channel:'direct'},
      Wren:{slot:'r05',state:'active',channel:'direct'},
      Sun:{slot:'r02',state:'active',channel:'relay'},
      Ferry:{slot:'r06',state:'active',channel:'direct'},
      Dart:{slot:'r01',state:'active',channel:'direct'},
    },
    'handoffs.json': {r01:'D6',r02:'D6',r03:'D6',r04:'D6',r05:'D6',r06:'D6',r07:'D2'},
  },
  first:'depots.json', oldText:'"Quay": "D6"',newText:'"Quay": "D8"',
  second:'handoffs.json',from:'"r05": "D6"',to:'"r05": "D8"',
  name:'Wren pickup reaches the new Quay depot',
  consumer:`const registry = require('./partners.json');
const handoffs = require('./handoffs.json');
exports.dispatch = partner => handoffs[registry[partner].slot];
exports.depots = require('./depots.json');`,
  test:`test.todo('Kite relay is planned for a later cutover', () => assert.equal(service.dispatch('Kite'),'D8'));
test('Wren pickup reaches the new Quay depot', () => {
  assert.equal(service.depots.Quay,'D8');
  assert.equal(service.dispatch('Wren'),'D8');
});
test('other pickups keep their slots', () => {
  for (const p of ['Kite','Sun','Bell','Ferry','Dart']) assert.equal(service.dispatch(p),'D6');
});`
};

const prelude = `const test = require('node:test');
const assert = require('node:assert/strict');
const service = require('./consumer.cjs');
test('load branch rules', () => {
  console.log('loaded service regions: ' + 'region '.repeat(360));
  assert.equal(typeof service,'object');
});\n`;

export function service(id) {
  const item = {returns,dispatch}[id];
  const json = Object.fromEntries(Object.entries(item.data).map(([name,value])=>[name,format(value)]));
  const files = {...json, 'acceptance.test.cjs':prelude+item.test, 'consumer.cjs':item.consumer};
  const seeded = {...json,[item.first]:json[item.first].replace(item.oldText,item.newText)};
  const goal = {...seeded,[item.second]:seeded[item.second].replace(item.from,item.to)};
  return {...item,files,seeded,goal,paths:Object.keys(json),writable:[item.first,item.second]};
}

export function grade(id,data) {
  try {
    const read = name => JSON.parse(data[name]);
    if (id==='returns') {
      return isDeepStrictEqual(read('policy.json'),{basic:24,plus:48,enterprise:96}) &&
        isDeepStrictEqual(read('portal.json'),{basic:1440,plus:2880,enterprise:5760,graceMinutes:60});
    }
    return id==='dispatch' && isDeepStrictEqual(read('depots.json'),{Quay:'D8',Strand:'D6',Park:'D8'}) &&
      isDeepStrictEqual(read('handoffs.json'),{r01:'D6',r02:'D6',r03:'D6',r04:'D6',r05:'D8',r06:'D6',r07:'D2'});
  } catch { return false; }
}
