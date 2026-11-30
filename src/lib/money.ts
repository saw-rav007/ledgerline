/**
 * Money is integer cents everywhere. No floats ever touch a money value:
 * parsing is done on the decimal string, formatting by integer division.
 *
 * `Cents` is a branded number that is always a safe integer. Postgres `bigint`
 * values (which drivers may return as string or bigint) are converted with
 * `cents()`, which rejects anything outside Number.MAX_SAFE_INTEGER.
 */

declare const centsBrand: unique symbol;
export type Cents = number & { readonly [centsBrand]: true };

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

const MAX = BigInt(Number.MAX_SAFE_INTEGER);

/** Convert an integer (number, bigint or integer string) to Cents. Throws on non-integers. */
export function cents(value: number | bigint | string): Cents {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new MoneyError(`not an integer cent amount: ${value}`);
    return (value === 0 ? 0 : value) as Cents; // normalise -0
  }
  let big: bigint;
  if (typeof value === 'bigint') big = value;
  else {
    if (!/^-?\d{1,20}$/.test(value))
      throw new MoneyError(`not an integer cent string: ${JSON.stringify(value)}`);
    big = BigInt(value);
  }
  if (big > MAX || big < -MAX) throw new MoneyError(`cent amount out of safe range: ${big}`);
  return cents(parseInt(big.toString(), 10));
}

export const ZERO = 0 as Cents;

// Both patterns are anchored with bounded quantifiers on ≤ 32-char input: no catastrophic backtracking.
// eslint-disable-next-line security/detect-unsafe-regex
const DECIMAL = /^(-)?(\d{1,13})(?:\.(\d{1,2}))?$/;
// eslint-disable-next-line security/detect-unsafe-regex
const GROUPED = /^\d{1,3}(?:,\d{3})+(?=\.|$)/;

/**
 * Parse a decimal money string ("1234.5", "-12.30", "$1,234.56", "(12.00)") into cents.
 * More than two decimal places is an error, never a silent rounding.
 */
export function parseMoney(input: string): Cents {
  if (input.length > 32) throw new MoneyError('money amount too long');
  let s = input.trim();
  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  }
  if (s.startsWith('$')) s = s.slice(1);
  const grouped = GROUPED.exec(s);
  if (grouped) s = grouped[0].replaceAll(',', '') + s.slice(grouped[0].length);
  const m = DECIMAL.exec(s);
  if (!m || m[1]) throw new MoneyError(`invalid money amount: ${JSON.stringify(input)}`);
  const whole = m[2] ?? '0';
  const frac = m[3] ?? '';
  const value = parseInt(whole, 10) * 100 + parseInt((frac + '00').slice(0, 2), 10);
  return cents(negative ? -value : value);
}

/** "1234.56" / "-0.05": the canonical decimal form used in source files. */
export function toDecimal(c: Cents): string {
  const a = Math.abs(c);
  const frac = (a % 100).toString().padStart(2, '0');
  return `${c < 0 ? '-' : ''}${Math.trunc(a / 100)}.${frac}`;
}

/** "$1,234.56" / "-$0.05" for display. */
export function formatCents(c: Cents): string {
  const a = Math.abs(c);
  const digits = Math.trunc(a / 100).toString();
  let whole = '';
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) whole += ',';
    whole += digits[i];
  }
  const frac = (a % 100).toString().padStart(2, '0');
  return `${c < 0 ? '-' : ''}$${whole}.${frac}`;
}

export function add(a: Cents, b: Cents): Cents {
  return cents(a + b);
}
export function sub(a: Cents, b: Cents): Cents {
  return cents(a - b);
}
export function neg(a: Cents): Cents {
  return cents(-a);
}
export function abs(a: Cents): Cents {
  return cents(Math.abs(a));
}
export function sum(values: Iterable<Cents>): Cents {
  let t = 0;
  for (const v of values) {
    t += v;
    if (!Number.isSafeInteger(t)) throw new MoneyError('sum overflow');
  }
  return cents(t);
}
export function isCents(v: unknown): v is Cents {
  return typeof v === 'number' && Number.isSafeInteger(v);
}
