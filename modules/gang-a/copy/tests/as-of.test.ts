import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { books, writeAll } from "../invented/sources.ts";
import { main as command } from "../run.ts";
import { Engine } from "../store.ts";

const dir = mkdtempSync(join(tmpdir(), "gang-a-as-of-"));
let at: { from: string; days: string };
const refusal = (f: () => unknown): string => { try { f(); } catch (e) { return (e as { code?: string }).code ?? String(e); } return "none"; };
const main = (...argv: string[]): number => command(argv, { books: books(), today: "2027-01-11" });

beforeAll(() => {
  at = writeAll(dir);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("F2 copy/run.ts make --as-of", () => {
  test("F2 refuses --as-of for an output below /var/lib, even /var/lib/gang-a/install", () => {
    const root = join(dir, "fake-root");
    mkdirSync(join(root, "var/lib/gang-a/install"), { recursive: true });
    process.env["GANG_A_ROOT"] = root;
    try {
      const out = join(root, "var/lib/gang-a/install/rehearsal-day");
      expect(refusal(() => main("make", `--from=${at.from}`, `--days=${at.days}`, `--out=${out}`, "--as-of=2027-01-05"))).toBe("live_store_refused");
      expect(existsSync(out)).toBe(false);
    } finally {
      delete process.env["GANG_A_ROOT"];
    }
  });

  test("F2 refuses malformed --as-of day", () => {
    expect(refusal(() => main("make", `--from=${at.from}`, `--days=${at.days}`, `--out=${join(dir, "bad")}`, "--as-of=yesterday"))).toBe("option_wrong");
  });

  test.skipIf(!Engine.here())("F2 writes a store containing only records and results before the given day", () => {
    const out = join(dir, "cut-2027-01-05");
    expect(main("make", `--from=${at.from}`, `--days=${at.days}`, `--out=${out}`, "--as-of=2027-01-05")).toBe(0);
    const t = new Engine(join(out, "sqlite"));
    const records = t.all("lesson_record").map((o) => String(o.props["lesson_on"]));
    const sittings = t.all("sitting").map((o) => String(o.props["taken_on"] ?? ""));
    const reminders = t.all("reminder").find((o) => o.key === "R-CLOSED")?.props["status"];
    expect(records.every((d) => d < "2027-01-05")).toBe(true);
    expect(sittings.every((d) => d !== "" && d < "2027-01-05")).toBe(true);
    expect(reminders).toBe("open");
  }, 180_000);
});
