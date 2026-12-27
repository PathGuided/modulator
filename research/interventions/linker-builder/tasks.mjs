// Trusted developer-side examples. Faults refer to original 1-based lines.
const invoice = {
  'README.md': 'The billing endpoint uses the VAT-inclusive subtotal and the domestic courier quote. Refunds bypass shipping. Keep whole-cent rounding.',
  'src/invoice.mjs': `import { gross } from './tax.mjs';
import { dispatch } from './delivery.mjs';
import { cents } from './currency.cjs';
import { rebate } from './member.mjs';
export function invoice(net, kg, vip = false) {
  return cents(gross(net) - rebate(net, vip) + dispatch(kg));
}`,
  'src/delivery.mjs': `import { domestic as cost } from './couriers.mjs';
import { minimum } from './limits.mjs';
export function dispatch(kg) {
  return Math.max(minimum, cost(kg));
}`,
  'src/tax.mjs': 'export const gross = net => net * 1.2;\nexport const sales = net => net * 0.2;',
  'src/couriers.mjs': 'export const domestic = kg => 60 + 15 * kg;\nexport const priority = kg => 200 + 30 * kg;',
  'src/currency.cjs': 'function money(value) { return value }\nfunction cents(value) { return Math.round(value) }\nmodule.exports = money\nmodule.exports.cents = cents',
  'src/member.mjs': 'export const rebate = (net, vip) => vip ? net / 10 : 0;',
  'src/limits.mjs': 'export const minimum = 120;',
  'test.mjs': `import { invoice } from './src/invoice.mjs';
import assert from 'node:assert/strict';
assert.equal(invoice(1000, 10), 1410);
assert.equal(invoice(1000, 2, true), 1220);`
};
const service = {
  'README.md': 'The public analytics endpoint applies a rolling count over accepted event codes. Only confirmed events count. Playback includes dry-run items. The public endpoint does not.',
  'src/summary.mjs': `import { recent as eligible } from './time.mjs';
import { tally } from './rollup.mjs';
import { clamp } from './cap.cjs';
import { publicLimit as limit } from './tiers.mjs';
export function summary(items, now) {
  return clamp(tally(items.filter(item => eligible(item, now))), limit);
}`,
  'src/rollup.mjs': `import { approved as accepted } from './status.mjs';
import { visible } from './channel.mjs';
export function tally(items) {
  return items.filter(item => accepted(item) && visible(item)).length;
}`,
  'src/cap.cjs': 'function cap(n) { return n }\nfunction clamp(n, max) { return Math.min(n, max) }\nmodule.exports = cap\nmodule.exports.clamp = clamp',
  'src/time.mjs': 'export const recent = (item, now) => item.ts >= now - 30;\nexport const historical = (item, now) => item.ts < now - 30;',
  'src/status.mjs': "export const approved = item => item.state === 'confirmed';\nexport const pending = item => item.state === 'pending';",
  'src/channel.mjs': 'export const playback = item => true;\nexport const visible = item => !item.dryRun;',
  'src/tiers.mjs': 'export const publicLimit = 20;\nexport const adminLimit = 100;',
  'test.mjs': `import { summary } from './src/summary.mjs';
import assert from 'node:assert/strict';
const a = { ts: 55, state: 'confirmed' };
assert.equal(summary([a, {...a, dryRun:true}, {...a, ts:10}, {...a, state:'pending'}], 80), 1);`
};

export const tasks = {
  'dev-js-1': {
    reference: invoice,
    faults: [
      ['src/invoice.mjs', 1, "import { vatTotal as gross } from './tax.mjs';"],
      ['src/invoice.mjs', 4, "import { rebate } from './member';"],
      ['src/delivery.mjs', 1, "import { standard as cost } from './couriers.mjs';"]
    ]
  },
  'dev-js-2': {
    reference: service,
    faults: [
      ['src/summary.mjs', 1, "import { live as eligible } from './time.mjs';"],
      ['src/summary.mjs', 4, "import { basic as limit } from './tiers.mjs';"],
      ['src/rollup.mjs', 1, "import { settled as accepted } from './status.mjs';"],
      ['src/rollup.mjs', 2, "import { external as visible } from './channel.mjs';"]
    ]
  }
};
