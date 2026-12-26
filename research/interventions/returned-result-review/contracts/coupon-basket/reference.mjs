const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const asObject = (x) => (isObject(x) ? x : {});
const matches = (x, re) => typeof x === 'string' && re.test(x);
const whole = (x, min, max) => Number.isInteger(x) && x >= min && x <= max;

function parseDate(s) {
  if (!matches(s, /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)) return null;
  const [y, m, d] = s.split('-').map(Number);
  if (y < 2000 || y > 2099) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date;
}

function validate(input) {
  const errors = [];
  const fail = (failed, code) => { if (failed) errors.push(code); };
  const { basket_id, date, note, items, coupons } = input;

  fail(!matches(basket_id, /^BK-[0-9]{6}$/), 'E_BASKET_ID'); // 1.1
  const day = parseDate(date);
  fail(day === null, 'E_DATE'); // 1.2
  fail(day !== null && day.getUTCDay() === 0, 'E_SUNDAY'); // 1.3
  fail(note !== undefined && !(typeof note === 'string' && [...note].length <= 40), 'E_NOTE'); // 1.4
  fail(!(Array.isArray(items) && items.length >= 1 && items.length <= 20), 'E_ITEMS'); // 1.5

  if (Array.isArray(items)) {
    const lines = items.map(asObject);
    const skuOk = (l) => matches(l.sku, /^[A-Z]{3}-[0-9]{4}$/);
    const skus = lines.filter(skuOk).map((l) => l.sku);
    fail(!lines.every(skuOk), 'E_SKU'); // 1.6
    fail(!lines.every((l) => whole(l.quantity, 1, 99)), 'E_QUANTITY'); // 1.7
    fail(!lines.every((l) => whole(l.unit_price_cents, 1, 1000000)), 'E_PRICE'); // 1.8
    fail(new Set(skus).size !== skus.length, 'E_DUPLICATE_SKU'); // 1.9
  }

  fail(!(Array.isArray(coupons) && coupons.length <= 2), 'E_COUPONS'); // 1.10

  if (Array.isArray(coupons)) {
    const list = coupons.map(asObject);
    const typeOk = (c) => c.type === 'percent' || c.type === 'fixed';
    const typed = list.filter(typeOk);
    fail(!list.every(typeOk), 'E_COUPON_TYPE'); // 1.11
    fail(!list.every((c) => matches(c.code, /^[A-Z0-9]{4,10}$/)), 'E_COUPON_CODE'); // 1.12
    fail(!typed.every((c) => whole(c.value, 1, c.type === 'percent' ? 50 : 100000)), 'E_COUPON_VALUE'); // 1.13
    fail(new Set(typed.map((c) => c.type)).size !== typed.length, 'E_DUPLICATE_TYPE'); // 1.14
  }

  return errors;
}

export default function evaluate(input) {
  const errors = validate(input);
  if (errors.length) return { ok: false, errors }; // 1.15

  let subtotal = 0;
  let eligible = 0;
  for (const line of input.items) {
    const amount = line.quantity * line.unit_price_cents; // 2.1
    subtotal += amount;
    if (line.gift_card !== true) eligible += amount; // 2.2
  }

  const percentCoupon = input.coupons.find((c) => c.type === 'percent');
  const fixedCoupon = input.coupons.find((c) => c.type === 'fixed');

  let percent = percentCoupon ? Math.floor((eligible * percentCoupon.value + 50) / 100) : 0; // 2.3, 2.4

  let fixed = 0;
  const rejected = [];
  if (fixedCoupon) {
    if (eligible - percent >= 2500) fixed = fixedCoupon.value; // 2.5, 2.6
    else rejected.push(fixedCoupon.code);
  }

  const cap = Math.floor((eligible * 40) / 100); // 3.1
  let excess = Math.max(0, percent + fixed - cap); // 3.2
  const offFixed = Math.min(excess, fixed);
  fixed -= offFixed;
  excess -= offFixed;
  percent -= excess;

  const delivery = eligible - percent - fixed >= 5000 ? 0 : 495; // 3.3

  return {
    ok: true,
    subtotal_cents: subtotal,
    eligible_cents: eligible,
    percent_discount_cents: percent,
    fixed_discount_cents: fixed,
    delivery_cents: delivery,
    total_cents: subtotal - percent - fixed + delivery, // 3.4
    rejected_codes: rejected,
  };
}
