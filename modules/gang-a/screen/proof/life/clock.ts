/**
 * The day of the invented class as the clock of host, service and runner. Bun loads it before each of them (`BUN_OPTIONS`, set by evening.mjs);
 * `GANG_A_CLOCK` names the file with the seconds from now by which they live later. The engine has the same file (`--now`).
 */
import { readFileSync } from "node:fs";

const file = process.env["GANG_A_CLOCK"], by = file ? Number(readFileSync(file, "utf8")) * 1000 : 0, Real = Date;
if (by) globalThis.Date = class extends Real { constructor(...a: unknown[]) { super(...((a.length ? a : [Real.now() + by]) as [number])); } static override now(): number { return Real.now() + by; } } as DateConstructor;
