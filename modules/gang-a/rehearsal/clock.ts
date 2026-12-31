/**
 * Bun `--preload` clock shifter for the rehearsal copy house (`--as-if=YYYY-MM-DD`).
 * Moves `Date.now()`, `new Date()`, `Date()`, and no-argument `Intl.DateTimeFormat().format()` /
 * `formatToParts()` by `GANG_A_CLOCK_SHIFT_MS` (must be an exact whole number of days).
 * Leaves parsing, explicit times, `Date.UTC`, `instanceof Date`, timers, `performance.now()`,
 * and the machine clock untouched. Throws and ends the process if the variable is missing or invalid.
 */
const DAY_MS = 86_400_000;
const INT_RE = /^-?(?:0|[1-9]\d*)$/;

const rawShift = process.env["GANG_A_CLOCK_SHIFT_MS"];
if (rawShift === undefined || !INT_RE.test(rawShift)) {
  throw new Error("GANG_A_CLOCK_SHIFT_MS must be set to a whole number of days in milliseconds");
}
const parsedShift = Number(rawShift);
if (!Number.isSafeInteger(parsedShift) || parsedShift % DAY_MS !== 0) {
  throw new Error("GANG_A_CLOCK_SHIFT_MS must be a whole number of days in milliseconds");
}
const shiftMs = parsedShift === 0 ? 0 : parsedShift;

const RealDate = globalThis.Date;
const shiftedNow = (): number => RealDate.now() + shiftMs;

const ShiftedDate = new Proxy(RealDate, {
  construct(target, args, newTarget) {
    if (args.length === 0) {
      return Reflect.construct(target, [shiftedNow()], newTarget);
    }
    return Reflect.construct(target, args, newTarget);
  },
  apply() {
    return new RealDate(shiftedNow()).toString();
  },
  get(target, prop, receiver) {
    if (prop === "now") return shiftedNow;
    return Reflect.get(target, prop, receiver);
  },
});

Object.defineProperty(globalThis, "Date", {
  value: ShiftedDate,
  writable: true,
  enumerable: false,
  configurable: true,
});

// Intl.DateTimeFormat().format() and formatToParts() with no argument read the ICU wall clock directly.
const formatDesc = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, "format");
if (formatDesc?.get) {
  const origGet = formatDesc.get;
  const wrappedCache = new WeakMap<Intl.DateTimeFormat, (date?: number | Date) => string>();
  Object.defineProperty(Intl.DateTimeFormat.prototype, "format", {
    configurable: true,
    enumerable: formatDesc.enumerable ?? false,
    get(this: Intl.DateTimeFormat) {
      let fn = wrappedCache.get(this);
      if (!fn) {
        const origFn = origGet.call(this) as (date?: number | Date) => string;
        fn = (date?: number | Date): string => (date === undefined ? origFn(shiftedNow()) : origFn(date));
        wrappedCache.set(this, fn);
      }
      return fn;
    },
  });
}

const origFormatToParts = Intl.DateTimeFormat.prototype.formatToParts;
if (typeof origFormatToParts === "function") {
  Object.defineProperty(Intl.DateTimeFormat.prototype, "formatToParts", {
    configurable: true,
    writable: true,
    value(this: Intl.DateTimeFormat, date?: number | Date) {
      return date === undefined ? origFormatToParts.call(this, shiftedNow()) : origFormatToParts.call(this, date);
    },
  });
}
