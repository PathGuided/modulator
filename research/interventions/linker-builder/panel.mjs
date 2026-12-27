// These trusted workspaces have distinct entry points, data and API contracts.
function service(readme, src, tests, faults) {
  const reference = { 'README.md': readme };
  for (const [name, lines] of Object.entries(src)) reference['src/' + name] = [lines].flat().join('\n');
  reference['test.mjs'] = "import assert from 'node:assert/strict';\n" + tests.join('\n');
  return { reference, faults: faults.map(([file, line, bad]) => ['src/' + file, line, bad]) };
}

export const panel = {
  'dev-js-3': service(
    'Courier partner estimates combine the local zone rate with the bulky item surcharge. The parcel adapter rounds mass up to whole units.',
    {
      'estimate.mjs': [
        "import { parcel } from './sizing.mjs';",
        "import { whole } from './units.cjs';",
        "import { local as rate } from './zones.mjs';",
        'export const estimate = item => rate(whole(item.kg)) + parcel(item);'
      ],
      'sizing.mjs': [
        "import { bulky } from './exceptions.mjs';",
        "import { fee } from './tariff.mjs';",
        'export const parcel = item => bulky(item) ? fee : 0;'
      ],
      'units.cjs': 'function units(n) { return n }\nfunction whole(n) { return Math.ceil(n) }\nmodule.exports = units\nmodule.exports.whole = whole',
      'exceptions.mjs': 'export const bulky = item => item.width > 80;\nexport const heavy = item => item.kg > 50;',
      'tariff.mjs': 'export const fee = 15;',
      'zones.mjs': 'export const local = kg => kg * 2;\nexport const express = kg => kg * 4;'
    },
    ["import { estimate } from './src/estimate.mjs';",
      'assert.equal(estimate({kg: 2.4, width: 90}), 21);', 'assert.equal(estimate({kg: 4, width: 12}), 8);'],
    [['estimate.mjs', 1, "import { parcel } from './sizing';"],
      ['estimate.mjs', 3, "import { area as rate } from './zones.mjs';"],
      ['sizing.mjs', 1, "import { oversized as bulky } from './exceptions.mjs';"]]
  ),
  'dev-js-4': service(
    'Availability is physical units less active holds and the damage reserve. Keep negative positions at zero. The legacy tally API returns whole units.',
    {
      'availability.mjs': [
        "import { holds } from './holds.mjs';",
        "import { count } from './tally.cjs';",
        "import { reserve } from './reserve.mjs';",
        'export const available = rack => count(rack.stock - holds(rack) - reserve(rack));'
      ],
      'holds.mjs': ["import { active as current } from './states.mjs';",
        'export const holds = rack => rack.items.filter(current).length;'],
      'reserve.mjs': ["import { damage } from './loss.mjs';",
        'export const reserve = rack => damage(rack.flags);'],
      'tally.cjs': 'function tally(n) { return n }\nfunction count(n) { return Math.max(0, Math.floor(n)) }\nmodule.exports = tally\nmodule.exports.count = count',
      'loss.mjs': 'export const damage = flags => flags.broken;\nexport const testing = flags => flags.inspection;',
      'states.mjs': 'export const active = item => !item.released;\nexport const released = item => item.released;'
    },
    ["import { available } from './src/availability.mjs';",
      'const rack = {stock: 9.5, items: [{}, {released:true}], flags:{broken:2,inspection:3}};',
      'assert.equal(available(rack), 6);', 'assert.equal(available({...rack,stock:1}), 0);'],
    [['availability.mjs', 3, "import { reserve } from './reserve.js';"],
      ['holds.mjs', 1, "import { reserved as current } from './states.mjs';"],
      ['reserve.mjs', 1, "import { losses as damage } from './loss.mjs';"]]
  ),
  'dev-js-5': service(
    'Our public receipt prints the local date label, transaction reference and whole dollar net, separated by a slash. Private receipt fields are not sent to customers.',
    {
      'receipt.mjs': [
        "import { stamp } from './stamp.mjs';",
        "import { net } from './ledger.mjs';",
        "import { customer as id } from './refs.mjs';",
        "export const receipt = tx => [stamp(tx), id(tx), net(tx)].join('/');"
      ],
      'stamp.mjs': ["import { local as day } from './calendar.mjs';",
        "import { join } from './format.mjs';", 'export const stamp = tx => join(day(tx));'],
      'format.mjs': "export const join = parts => parts.join('-');",
      'ledger.mjs': 'export const net = tx => tx.gross - tx.tax;\nexport const gross = tx => tx.gross;',
      'calendar.mjs': 'export const local = tx => tx.regionDate;\nexport const utc = tx => tx.isoDate;',
      'refs.mjs': 'export const customer = tx => tx.reference;\nexport const internal = tx => tx.id;'
    },
    ["import { receipt } from './src/receipt.mjs';",
      "assert.equal(receipt({regionDate:[5,6],isoDate:[5,7],id:80,reference:'A7',tax:3,gross:18}), '5-6/A7/15');"],
    [['stamp.mjs', 1, "import { date as day } from './calendar.mjs';"],
      ['stamp.mjs', 2, "import { joinParts as join } from './format.mjs';"],
      ['receipt.mjs', 3, "import { external as id } from './refs.mjs';"]]
  ),
  'dev-js-6': service(
    'Route requests by active on-call owner for the team, falling back to the shared triage room. Use the pager contact in emergencies and chat otherwise.',
    {
      'route.mjs': ["import { current as owner } from './rota.mjs';",
        "import { channel } from './channel.mjs';", "import { triage } from './rooms.mjs';",
        'export const route = (team, urgent) => owner(team) ? channel(owner(team), urgent) : triage;'],
      'channel.mjs': ["import { pager as call } from './emergency.mjs';",
        "import { chat } from './messages.mjs';", 'export const channel = (user, urgent) => urgent ? call(user) : chat(user);'],
      'rooms.mjs': "export const triage = '#triage';",
      'rota.mjs': 'export const current = team => team.onCall;\nexport const backup = team => team.backup;',
      'emergency.mjs': 'export const pager = user => user.pager;\nexport const mobile = user => user.phone;',
      'messages.mjs': 'export const chat = user => user.handle;\nexport const mail = user => user.email;'
    },
    ["import { route } from './src/route.mjs';", "const team = {onCall:{pager:'101',phone:'606',handle:'jo'}};",
      "assert.equal(route(team, true), '101');", "assert.equal(route(team, false), 'jo');", "assert.equal(route({}, true), '#triage');"],
    [['route.mjs', 1, "import { lead as owner } from './rota.mjs';"], ['route.mjs', 3, "import { general as triage } from './rooms.mjs';"],
      ['channel.mjs', 1, "import { page as call } from './emergency.mjs';"], ['channel.mjs', 2, "import { room as chat } from './messages.mjs';"]]
  ),
  'dev-js-7': service(
    'Show a vehicle maintenance reminder after crossing the mileage threshold or age limit. Preserve the driver locale and kilometers from the meter adapter.',
    {
      'reminder.mjs': ["import { due } from './cycle.mjs';", "import { driver as locale } from './languages.mjs';",
        'export const reminder = car => due(car) ? locale(car) : null;'],
      'cycle.mjs': ["import { km } from './meter.cjs';", "import { service as threshold } from './mileage.mjs';",
        "import { maxAge as age } from './calendar.mjs';", 'export const due = car => km(car.m) >= threshold || car.months >= age;'],
      'meter.cjs': 'function raw(n) { return n }\nfunction km(n) { return n * 0.001 }\nmodule.exports = raw\nmodule.exports.km = km',
      'languages.mjs': 'export const driver = car => car.lang;\nexport const fleet = car => car.region;',
      'calendar.mjs': 'export const maxAge = 12;\nexport const warningAge = 10;',
      'mileage.mjs': 'export const service = 9000;\nexport const tire = 5000;'
    },
    ["import { reminder } from './src/reminder.mjs';", "const car = {m:7000000,months:11,lang:'es',region:'uk'};",
      'assert.equal(reminder(car), null);', "assert.equal(reminder({...car,months:12}), 'es');", "assert.equal(reminder({...car,m:9100000}), 'es');"],
    [['cycle.mjs', 2, "import { maintenance as threshold } from './mileage.mjs';"],
      ['cycle.mjs', 3, "import { months as age } from './calendar.mjs';"], ['reminder.mjs', 2, "import { client as locale } from './languages.mjs';"]]
  ),
  'dev-js-8': service(
    'A booking must satisfy the host capacity after allowing for staff and pending seats. Flag full events, never expose exact capacity to guests.',
    {
      'booking.mjs': ["import { seats } from './remaining.mjs';", "import { flags } from './flags.mjs';",
        'export const booking = event => flags(seats(event) === 0);'],
      'remaining.mjs': ["import { host as limit } from './limits.mjs';", "import { floor } from './counter.cjs';",
        "import { pending } from './pending.mjs';", "import { staff } from './staff.mjs';",
        'export const seats = event => floor(limit(event) - pending(event) - staff(event));'],
      'limits.mjs': 'export const host = event => event.cap;\nexport const guest = event => event.cap + 1;',
      'pending.mjs': 'export const pending = event => event.holds.length;',
      'staff.mjs': 'export const staff = event => event.crew;',
      'flags.mjs': 'export const flags = full => ({ full });',
      'counter.cjs': 'function read(n) { return n }\nfunction floor(n) { return Math.max(n, 0) }\nmodule.exports = read\nmodule.exports.floor = floor'
    },
    ["import { booking } from './src/booking.mjs';", 'const e = {cap:3,crew:1,holds:[1,2]};',
      'assert.deepEqual(booking(e), {full:true});', 'assert.deepEqual(booking({...e,cap:4}), {full:false});'],
    [['booking.mjs', 2, "import { describe as flags } from './flags.mjs';"],
      ['remaining.mjs', 1, "import { max as limit } from './limits.mjs';"], ['remaining.mjs', 4, "import { workers as staff } from './staff.mjs';"]]
  )
};
