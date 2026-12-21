/**
 * The kernel of the bridges of decision D180: ABAP syntax of releases newer than what
 * `@abaplint/core` parses or types, which the rewrite pass writes as calls of ZRAP_EML.
 *
 * - `DELETE DUPLICATES FROM itab` (9.19): keeps the first row of each value, in the order of the
 *   table, without sorting it.
 * - the built-in functions factorial, binomial (9.15), erf, erfc, erf_inv, erfc_inv, gamma,
 *   log_gamma and gamma_lower (9.16), computed in binary floating point (type f).
 */

import { raise } from "./http.js";
import { abapGlobal, abapString, type AbapData } from "./convert.js";

type Input = Record<string, AbapData> | undefined;

/** The data object behind a field symbol. */
function pointee(data: AbapData): AbapData {
  return typeof data?.getPointer === "function" ? data.getPointer() : data;
}

/** The value of a numeric argument (a number, or a text convertible to one). */
async function numeric(data: AbapData): Promise<number> {
  const value = pointee(data);
  // a float gives its text with a decimal comma (get), its number with getRaw
  const exact: unknown = typeof value?.getRaw === "function" ? value.getRaw() : undefined;
  const raw: unknown = typeof exact === "number" ? exact : (value?.get?.() ?? value);
  const n = typeof raw === "bigint" ? Number(raw) : Number(String(raw).trim() === "" ? "0" : String(raw).trim());
  if (Number.isNaN(n)) {
    return raise("cx_sy_conversion_no_number", `${String(raw)} cannot be converted to a number`);
  }
  return n;
}

/** ABAP conversion of a number to type i: rounded half away from zero. */
const toInteger = (n: number): number => Math.sign(n) * Math.round(Math.abs(n));

const flag = (data: AbapData): boolean => data !== undefined && String(pointee(data)?.get?.() ?? "").trim() !== "";

// ------------------------------------------------------------------------------------------
// DELETE DUPLICATES

/** The values that identify a row: the components named, the whole row, or the primary key. */
function keyValues(table: AbapData, row: AbapData, comparing: string): AbapData[] {
  if (comparing === "*") {
    return [row];
  }
  if (comparing !== "") {
    return comparing.split(/\s+/).map((path) => component(row, path));
  }
  const options = table.getOptions?.();
  if (options?.keyType === "EMPTY" || String(options?.keyType ?? "").toLowerCase() === "empty") {
    return [];
  }
  const fields: string[] = options?.primaryKey?.keyFields ?? [];
  if (fields.length === 0) {
    return standardKey(row);
  }
  return fields.map((f) => (f.toUpperCase() === "TABLE_LINE" ? row : component(row, f)));
}

function component(row: AbapData, path: string): AbapData {
  let value = row;
  for (const name of path.toLowerCase().split("-")) {
    value = value?.get?.()[name];
    if (value === undefined) {
      throw new Error(`DELETE DUPLICATES … COMPARING ${path.toUpperCase()}: no such component`);
    }
  }
  return value;
}

/** The standard key: the character-like and byte-like components, substructures expanded. */
function standardKey(row: AbapData): AbapData[] {
  const abap = abapGlobal();
  const t = abap.types;
  if (!(row instanceof t.Structure)) {
    return [row];
  }
  const values: AbapData[] = [];
  for (const value of Object.values(row.get() as Record<string, AbapData>)) {
    if (value instanceof t.Structure) {
      values.push(...standardKey(value));
    } else if ([t.Character, t.Numc, t.Date, t.Time, t.String, t.Hex, t.HexUInt8, t.XString].some((c) => c !== undefined && value instanceof c)) {
      values.push(value);
    }
  }
  return values;
}

/** A text that equal values share (the buckets of the comparison). */
function fingerprint(value: AbapData): string {
  const abap = abapGlobal();
  if (value instanceof abap.types.Structure) {
    return `{${Object.values(value.get() as Record<string, AbapData>).map(fingerprint).join("\u0001")}}`;
  }
  if (typeof value?.array === "function") {
    return `[${(value.array() as AbapData[]).length}]`;
  }
  const raw: unknown = value?.get?.();
  return typeof raw === "object" ? "ref" : String(raw).trimEnd();
}

export function deleteDuplicates(input: Input): void {
  const abap = abapGlobal();
  const table = pointee(input?.["table"]);
  const comparing = abapString(input?.["comparing"]).trim().toUpperCase();
  const rows = [...(table.array() as AbapData[])];
  const kept = new Map<string, AbapData[][]>();
  const remove: number[] = [];
  rows.forEach((row, index) => {
    const key = keyValues(table, row, comparing);
    if (key.length === 0) {
      return;
    }
    const print = key.map(fingerprint).join("\u0002");
    const bucket = kept.get(print) ?? [];
    if (bucket.some((other) => other.every((v, i) => abap.compare.eq(v, key[i]) === true))) {
      remove.push(index);
    } else {
      bucket.push(key);
      kept.set(print, bucket);
    }
  });
  const hashed = abap.types.HashedTable !== undefined && table instanceof abap.types.HashedTable;
  for (const index of remove.reverse()) {
    if (hashed) {
      table.deleteFrom(rows[index]);
    } else {
      table.deleteIndex(index);
    }
  }
  abap.builtin.sy.get().subrc.set(remove.length > 0 ? 0 : 4);
}

// ------------------------------------------------------------------------------------------
// Built-in functions

const SQRT_PI = Math.sqrt(Math.PI);
const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];

function logGammaPositive(x: number): number {
  // Lanczos (g = 7), for x >= 0.5
  const z = x - 1;
  let a = LANCZOS[0] as number;
  const t = z + 7.5;
  for (let i = 1; i < 9; i++) {
    a += (LANCZOS[i] as number) / (z + i);
  }
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

export function gamma(x: number): number {
  if (Number.isInteger(x) && x > 0 && x <= 171) {
    let product = 1;
    for (let i = 2; i < x; i++) {
      product *= i;
    }
    return product;
  }
  if (x < 0.5) {
    return Math.PI / (Math.sin(Math.PI * x) * gamma(1 - x));
  }
  return Math.exp(logGammaPositive(x));
}

export function logGamma(x: number): number {
  if (x < 0.5) {
    return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - logGamma(1 - x);
  }
  if (Number.isInteger(x) && x <= 171) {
    return Math.log(gamma(x));
  }
  return logGammaPositive(x);
}

/** erf by its series with positive terms (|x| < 2.5), erfc by its continued fraction beyond. */
export function erf(x: number): number {
  if (Math.abs(x) >= 2.5) {
    return Math.sign(x) * (1 - erfcLarge(Math.abs(x)));
  }
  let term = x;
  let sum = x;
  for (let n = 1; n < 200 && Math.abs(term) > 1e-17 * Math.abs(sum); n++) {
    term *= (2 * x * x) / (2 * n + 1);
    sum += term;
  }
  return (2 / SQRT_PI) * Math.exp(-x * x) * sum;
}

export function erfc(x: number): number {
  if (x >= 2.5) {
    return erfcLarge(x);
  }
  if (x <= -2.5) {
    return 2 - erfcLarge(-x);
  }
  return 1 - erf(x);
}

/** erfc(x), x >= 2.5: continued fraction (modified Lentz). */
function erfcLarge(x: number): number {
  const tiny = 1e-300;
  let f = x;
  let c = x;
  let d = 0;
  for (let n = 1; n < 500; n++) {
    const a = n / 2;
    d = x + a * d;
    d = Math.abs(d) < tiny ? tiny : d;
    c = x + a / c;
    c = Math.abs(c) < tiny ? tiny : c;
    d = 1 / d;
    const delta = c * d;
    f *= delta;
    if (Math.abs(delta - 1) < 1e-16) {
      break;
    }
  }
  return Math.exp(-x * x) / (f * SQRT_PI);
}

/** Inverse of erf on (-1, 1): the approximation of Giles, then Newton steps on erf. */
export function erfInv(y: number): number {
  const w0 = -Math.log((1 - y) * (1 + y));
  let x: number;
  if (w0 < 5) {
    const w = w0 - 2.5;
    let p = 2.81022636e-8;
    for (const c of [3.43273939e-7, -3.5233877e-6, -4.39150654e-6, 0.00021858087, -0.00125372503, -0.00417768164, 0.246640727, 1.50140941]) {
      p = c + p * w;
    }
    x = p * y;
  } else {
    const w = Math.sqrt(w0) - 3;
    let p = -0.000200214257;
    for (const c of [0.000100950558, 0.00134934322, -0.00367342844, 0.00573950773, -0.0076224613, 0.00943887047, 1.00167406, 2.83297682]) {
      p = c + p * w;
    }
    x = p * y;
  }
  for (let i = 0; i < 3; i++) {
    const error = erf(x) - y;
    x -= error / ((2 / SQRT_PI) * Math.exp(-x * x));
  }
  return x;
}

/** Inverse of erfc on (0, 2): Newton steps on erfc, which keeps its precision near 0. */
export function erfcInv(y: number): number {
  if (y > 1) {
    return -erfcInv(2 - y);
  }
  let x = y > 1e-8 ? erfInv(1 - y) : Math.sqrt(-Math.log(y * SQRT_PI * Math.sqrt(-Math.log(y))));
  for (let i = 0; i < 50; i++) {
    const step = (erfc(x) - y) / (-(2 / SQRT_PI) * Math.exp(-x * x));
    x -= step;
    if (Math.abs(step) <= 1e-16 * Math.max(1, Math.abs(x))) {
      break;
    }
  }
  return x;
}

/** The regularized lower incomplete gamma function P(a, x): series, or 1 - Q by continued fraction. */
export function gammaP(a: number, x: number): number {
  if (x === 0) {
    return 0;
  }
  const gln = logGamma(a);
  if (x < a + 1) {
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 0; n < 10000; n++) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-16) {
        break;
      }
    }
    return sum * Math.exp(-x + a * Math.log(x) - gln);
  }
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 10000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    d = Math.abs(d) < tiny ? tiny : d;
    c = b + an / c;
    c = Math.abs(c) < tiny ? tiny : c;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-16) {
      break;
    }
  }
  return 1 - Math.exp(-x + a * Math.log(x) - gln) * h;
}

/** x such that P(a, x) = p, 0 <= p < 1 (Halley steps, as in Numerical Recipes). */
export function gammaPInverse(a: number, p: number): number {
  if (p <= 0) {
    return 0;
  }
  const gln = logGamma(a);
  const a1 = a - 1;
  const lna1 = a > 1 ? Math.log(a1) : 0;
  const afac = a > 1 ? Math.exp(a1 * (lna1 - 1) - gln) : 0;
  let x: number;
  if (a > 1) {
    const pp = p < 0.5 ? p : 1 - p;
    const t = Math.sqrt(-2 * Math.log(pp));
    x = (2.30753 + t * 0.27061) / (1 + t * (0.99229 + t * 0.04481)) - t;
    if (p < 0.5) {
      x = -x;
    }
    x = Math.max(1e-3, a * Math.pow(1 - 1 / (9 * a) - x / (3 * Math.sqrt(a)), 3));
  } else {
    const t = 1 - a * (0.253 + a * 0.12);
    x = p < t ? Math.pow(p / t, 1 / a) : 1 - Math.log(1 - (p - t) / (1 - t));
  }
  for (let j = 0; j < 100; j++) {
    if (x <= 0) {
      return 0;
    }
    const error = gammaP(a, x) - p;
    const t = a > 1 ? afac * Math.exp(-(x - a1) + a1 * (Math.log(x) - lna1)) : Math.exp(-x + a1 * Math.log(x) - gln);
    if (t === 0) {
      break;
    }
    const u = error / t;
    const dx = u / (1 - 0.5 * Math.min(1, u * (a1 / x - 1)));
    x -= dx;
    if (x <= 0) {
      x = 0.5 * (x + dx);
    }
    if (Math.abs(dx) < 1e-15 * x) {
      break;
    }
  }
  return x;
}

/** binomial( n k ) with the special cases of SAP for n <= 0. */
export function binomial(n: number, k: number): number {
  if (n === 0) {
    return 0;
  }
  if (n < 0) {
    if (k >= 0) {
      return (k % 2 === 0 ? 1 : -1) * binomial(-n + k - 1, k);
    }
    if (k <= n) {
      return ((n - k) % 2 === 0 ? 1 : -1) * binomial(-k - 1, n - k);
    }
    return 0;
  }
  if (k < 0 || k > n) {
    return 0;
  }
  const m = Math.min(k, n - k);
  if (m <= 5000) {
    // exact while it fits, rounded once at the end
    let big = 1n;
    for (let i = 1; i <= m; i++) {
      big = (big * BigInt(n - m + i)) / BigInt(i);
    }
    return Number(big);
  }
  return Math.round(Math.exp(logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1)));
}

/** The result of a function in type f; an infinite result is an arithmetic overflow, as in ABAP. */
async function result(name: string, value: number): Promise<AbapData> {
  if (!Number.isFinite(value)) {
    return raise("cx_sy_arithmetic_overflow", `${name}: the result is too large for the type f`);
  }
  return new (abapGlobal().types.Float)().set(value);
}

const outOfDomain = (name: string, value: string): Promise<never> => raise("cx_sy_arg_out_of_domain", `${name}( ${value} ): the argument is outside the domain of the function`);

export function installBridges(kernel: AbapData): void {
  kernel.delete_duplicates = async (input: Input): Promise<void> => {
    deleteDuplicates(input);
  };
  kernel.math_factorial = async (input: Input): Promise<AbapData> => {
    const n = toInteger(await numeric(input?.["n"]));
    if (n < 0) {
      return outOfDomain("factorial", String(n));
    }
    if (n > 170) {
      return raise("cx_sy_arithmetic_overflow", `factorial( ${n} ): the result is too large for the type f`);
    }
    return result("factorial", gamma(n + 1));
  };
  kernel.math_binomial = async (input: Input): Promise<AbapData> => {
    const n = toInteger(await numeric(input?.["n"]));
    const k = toInteger(await numeric(input?.["k"]));
    return result("binomial", binomial(n, k));
  };
  kernel.math_erf = async (input: Input): Promise<AbapData> => result("erf", erf(await numeric(input?.["arg"])));
  kernel.math_erfc = async (input: Input): Promise<AbapData> => result("erfc", erfc(await numeric(input?.["arg"])));
  kernel.math_erf_inv = async (input: Input): Promise<AbapData> => {
    const y = await numeric(input?.["arg"]);
    if (Math.abs(y) === 1) {
      return raise("cx_sy_arithmetic_overflow", `erf_inv( ${y} ): pole of the function`);
    }
    return Math.abs(y) > 1 ? outOfDomain("erf_inv", String(y)) : result("erf_inv", erfInv(y));
  };
  kernel.math_erfc_inv = async (input: Input): Promise<AbapData> => {
    const y = await numeric(input?.["arg"]);
    if (y === 0 || y === 2) {
      return raise("cx_sy_arithmetic_overflow", `erfc_inv( ${y} ): pole of the function`);
    }
    return y < 0 || y > 2 ? outOfDomain("erfc_inv", String(y)) : result("erfc_inv", erfcInv(y));
  };
  kernel.math_gamma = async (input: Input): Promise<AbapData> => {
    const x = await numeric(input?.["arg"]);
    return x <= 0 && Number.isInteger(x) ? outOfDomain("gamma", String(x)) : result("gamma", gamma(x));
  };
  kernel.math_log_gamma = async (input: Input): Promise<AbapData> => {
    const x = await numeric(input?.["arg"]);
    return x <= 0 && Number.isInteger(x) ? outOfDomain("log_gamma", String(x)) : result("log_gamma", logGamma(x));
  };
  kernel.math_gamma_lower = async (input: Input): Promise<AbapData> => {
    const a = await numeric(input?.["arg"]);
    const limit = await numeric(input?.["limit"]);
    const inverse = flag(input?.["inverse"]);
    const normalized = flag(input?.["normalized"]);
    if (a <= 0 || (inverse && (!normalized || limit < 0 || limit >= 1)) || (!inverse && limit < 0)) {
      return outOfDomain("gamma_lower", `arg = ${a} limit = ${limit}`);
    }
    if (inverse) {
      return result("gamma_lower", gammaPInverse(a, limit));
    }
    const p = gammaP(a, limit);
    return result("gamma_lower", normalized ? p : p * gamma(a));
  };
}
