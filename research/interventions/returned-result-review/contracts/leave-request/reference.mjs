const LEVELS = ['team_lead', 'manager', 'director'];
const DAY_MS = 86400000;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isString = (v) => typeof v === 'string';

// Day number of a well-formed date, or null.
function dayNumber(text) {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(text);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 2000 || y > 2099) return null;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return date.getTime() / DAY_MS;
}

// 0 is Sunday, 6 is Saturday.
const isWeekend = (n) => [0, 6].includes(new Date(n * DAY_MS).getUTCDay());

function hasShape(input) {
  if (!isObject(input)) return false;
  const strings = ['request_id', 'reason', 'today', 'start_date', 'end_date'];
  return strings.every((k) => isString(input[k]))
    && typeof input.annual_balance === 'number'
    && typeof input.carry_balance === 'number'
    && Array.isArray(input.holidays) && input.holidays.every(isString)
    && Array.isArray(input.blackouts)
    && input.blackouts.every((b) => isObject(b) && isString(b.start) && isString(b.end));
}

function validate(input) {
  if (!hasShape(input)) return ['E_FIELD'];
  const { request_id, reason, annual_balance, carry_balance, holidays, blackouts } = input;
  const today = dayNumber(input.today);
  const start = dayNumber(input.start_date);
  const end = dayNumber(input.end_date);
  const pairs = blackouts.map((b) => [dayNumber(b.start), dayNumber(b.end)]);
  const errors = [];

  if (!/^LR-[0-9]{6}$/.test(request_id)) errors.push('E_REQUEST_ID');
  const length = [...reason].length;
  if (length < 1 || length > 60) errors.push('E_REASON');
  const dates = [today, start, end, ...holidays.map(dayNumber), ...pairs.flat()];
  if (dates.includes(null)) errors.push('E_DATE');
  const reversed = ([a, b]) => a !== null && b !== null && b < a;
  if (reversed([start, end]) || pairs.some(reversed)) errors.push('E_ORDER');
  if (today !== null && start !== null && start <= today) errors.push('E_NOT_FUTURE');
  if (start !== null && end !== null && end >= start && end - start + 1 > 60) errors.push('E_SPAN');
  const offDay = (n, text) => n !== null && (isWeekend(n) || holidays.includes(text));
  if (offDay(start, input.start_date) || offDay(end, input.end_date)) errors.push('E_WORKDAY');
  const inRange = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
  if (!inRange(annual_balance, 40) || !inRange(carry_balance, 10)) errors.push('E_BALANCE');
  if (new Set(holidays).size !== holidays.length) errors.push('E_DUPLICATE_HOLIDAY');
  return errors;
}

export default function evaluate(input) {
  const errors = validate(input);
  if (errors.length) return { status: 'invalid', errors };

  const today = dayNumber(input.today);
  const start = dayNumber(input.start_date);
  const end = dayNumber(input.end_date);
  const holidays = new Set(input.holidays.map(dayNumber));

  const counted = [];
  for (let n = start; n <= end; n++) {
    if (!isWeekend(n) && !holidays.has(n)) counted.push(n);
  }
  const workingDays = counted.length;

  const carryEnd = dayNumber(`${input.start_date.slice(0, 4)}-03-31`);
  const eligible = counted.filter((n) => n <= carryEnd).length;
  const carryUsed = Math.min(input.carry_balance, eligible, 5);
  const annualUsed = workingDays - carryUsed;
  const advance = input.carry_balance === 0 ? 2 : 0;

  if (annualUsed > input.annual_balance + advance) {
    return { status: 'ok', working_days: workingDays, carry_used: 0, annual_used: 0, decision: 'rejected', approver: null };
  }

  let level = workingDays <= 3 ? 0 : workingDays <= 10 ? 1 : 2;

  const touches = input.blackouts.some((b) => {
    const from = dayNumber(b.start);
    const to = dayNumber(b.end);
    return counted.some((n) => n >= from && n <= to);
  });
  if (touches) level = Math.max(level, 1);

  if (start - today < 14) level = Math.min(level + 1, 2);

  return { status: 'ok', working_days: workingDays, carry_used: carryUsed, annual_used: annualUsed, decision: 'pending', approver: LEVELS[level] };
}
