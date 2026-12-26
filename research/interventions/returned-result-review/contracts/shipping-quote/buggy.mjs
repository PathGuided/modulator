const FIELDS = ['orderId', 'recipient', 'zone', 'shipDate', 'parcels', 'goodsCents', 'member'];
const ZONE_PERCENT = { A: 100, B: 130, C: 175 };

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isIntegerIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

function isWeekdayDate(v) {
  if (typeof v !== 'string') return false;
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 2000 || y > 2099 || mo < 1 || mo > 12) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  if (d < 1 || d > days) return false;
  // Sakamoto's method: 0 is Sunday, 6 is Saturday.
  const t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  const yy = mo < 3 ? y - 1 : y;
  const dow = (yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) + t[mo - 1] + d) % 7;
  return dow !== 0 && dow !== 6;
}

function validate(input) {
  if (!isObject(input) || !FIELDS.every((f) => Object.hasOwn(input, f))) return ['MISSING_FIELD'];
  const errors = [];
  const { orderId, recipient, zone, shipDate, parcels, goodsCents, member } = input;
  if (typeof orderId !== 'string' || !/^SQ-[0-9]{6}$/.test(orderId)) errors.push('BAD_ORDER_ID');
  if (typeof recipient !== 'string' || [...recipient].length < 1 || [...recipient].length > 30) errors.push('BAD_RECIPIENT');
  if (!['A', 'B', 'C'].includes(zone)) errors.push('BAD_ZONE');
  if (!isWeekdayDate(shipDate)) errors.push('BAD_SHIP_DATE');
  if (!Array.isArray(parcels) || parcels.length < 1 || parcels.length > 5 || !parcels.every(isObject)) {
    errors.push('BAD_PARCEL_COUNT');
  } else {
    const validLabel = (l) => typeof l === 'string' && /^P[1-9]$/.test(l);
    if (!parcels.every((p) => validLabel(p.label))) errors.push('BAD_PARCEL_LABEL');
    if (!parcels.every((p) => isIntegerIn(p.weightGrams, 1, 30000))) errors.push('BAD_WEIGHT');
    const labels = parcels.map((p) => p.label).filter(validLabel);
    if (new Set(labels).size !== labels.length) errors.push('DUPLICATE_LABEL');
  }
  if (!isIntegerIn(goodsCents, 0, 500000)) errors.push('BAD_GOODS_VALUE');
  if (typeof member !== 'boolean') errors.push('BAD_MEMBER');
  return errors;
}

export default function evaluate(input) {
  const errors = validate(input);
  if (errors.length) return { ok: false, errors };

  const { zone, parcels, goodsCents, member } = input;
  const weight = parcels.reduce((sum, p) => sum + p.weightGrams, 0);
  const price = weight <= 2000 ? 655 : weight <= 10000 ? 1145 : weight <= 25000 ? 1895 : 3295;
  const zonedBase = Math.floor((price * ZONE_PERCENT[zone] + 50) / 100);

  const heavy = parcels.filter((p) => p.weightGrams > 15000).length;
  const surchargeCents = heavy * 750;
  const threshold = (member ? 8000 : 10000) + (heavy > 0 ? 5000 : 0);
  const freeShipping = zone !== 'C' && goodsCents >= threshold;
  const baseCents = freeShipping ? 0 : zonedBase;

  const discountCents = member ? Math.floor((baseCents + surchargeCents) / 10) : 0;
  const subtotal = baseCents - discountCents + surchargeCents;
  const capped = subtotal > 4000;
  const totalCents = (capped ? 4000 : subtotal) + (zone === 'C' ? 350 : 0);

  return { ok: true, freeShipping, baseCents, discountCents, surchargeCents, capped, totalCents };
}
