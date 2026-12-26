const TIERS = {
  S: { max: 120, notice: 60, rate: 3 },
  M: { max: 180, notice: 240, rate: 7 },
  L: { max: 240, notice: 1440, rate: 15 },
  XL: { max: 240, notice: 2880, rate: 25 },
};

// Minutes on a single local timeline, or null when the value is not a date-time (section 0).
function toMinutes(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  if (year < 2000 || year > 2099 || month < 1 || month > 12 || hour > 23 || minute > 59) return null;
  if (day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  return Date.UTC(year, month - 1, day, hour, minute) / 60000;
}

export default function evaluate(input) {
  const { requestId, department, title, headcount, equipment, durationMinutes, priority, extend } = input;
  const errors = [];

  if (typeof requestId !== 'string' || !/^BR-\d{6}$/.test(requestId)) errors.push('E_ID');
  if (typeof department !== 'string' || !/^[A-Z]{3}$/.test(department)) errors.push('E_DEPT');
  if (typeof title !== 'string' || [...title].length < 3 || [...title].length > 40) errors.push('E_TITLE');
  if (!Number.isInteger(headcount) || headcount < 1 || headcount > 60) errors.push('E_HEADCOUNT');

  if (!Array.isArray(equipment) || !equipment.every((e) => typeof e === 'string' && e !== '')) {
    errors.push('E_EQUIPMENT');
  } else if (new Set(equipment).size !== equipment.length) {
    errors.push('E_DUPLICATE');
  }

  const now = toMinutes(input.now);
  const start = toMinutes(input.start);
  if (now === null) errors.push('E_NOW');
  if (start === null) errors.push('E_START');
  if (start !== null) {
    const date = new Date(start * 60000);
    const weekday = date.getUTCDay();
    if (weekday === 0 || weekday === 6) errors.push('E_WEEKEND');
    if (date.getUTCMinutes() % 15 !== 0) errors.push('E_ALIGN');
  }
  if (now !== null && start !== null && start <= now) errors.push('E_PAST');

  if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 480 || durationMinutes % 15 !== 0) {
    errors.push('E_DURATION');
  }
  if ([priority, extend].some((flag) => flag !== undefined && typeof flag !== 'boolean')) errors.push('E_FLAG');

  if (errors.length) return { valid: false, errors };

  const tier = headcount <= 4 ? 'S' : headcount <= 12 ? 'M' : headcount <= 30 ? 'L' : 'XL';
  const { max, notice: baseNotice, rate } = TIERS[tier];
  const notice = start - now;

  const required = priority && tier !== 'XL' ? Math.min(baseNotice, Math.max(baseNotice / 2, 120)) : baseNotice;
  const maxMinutes = extend && tier !== 'XL' && notice >= 2 * baseNotice ? max + 60 : max;

  const rejected = notice < required;
  const status = rejected ? 'rejected' : durationMinutes > maxMinutes ? 'trimmed' : 'approved';
  const grantedMinutes = rejected ? 0 : Math.min(durationMinutes, maxMinutes);

  let charge = 0;
  if (!rejected) {
    charge = Math.ceil(durationMinutes / 30) * rate;
    if (priority) charge = Math.ceil((charge * 5) / 4);
    charge = Math.min(charge, 150);
  }

  return { valid: true, status, tier, requiredNoticeMinutes: required, maxMinutes, grantedMinutes, charge };
}
