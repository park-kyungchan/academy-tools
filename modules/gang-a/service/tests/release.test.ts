/** What the installation reads out of a release (deploy/gang-a, specs/gang-a/install.md) is what the two processes really take and say. */
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runnerSettings } from "../../runner/settings.ts";
import { startService } from "../service.ts";
import { serviceSettings } from "../settings.ts";
import { LOGIN, memory, ORIGIN } from "./house.ts";

test("I4 the settings that a release knows are named beside it, no more and no fewer", () => {
  const named = JSON.parse(readFileSync(join(import.meta.dir, "../../../../deploy/gang-a/settings.json"), "utf8")) as Record<string, string[]>;
  // `zone`, `row_every_s`, and `card_hosts` keep their defaults: host.json has no line for them.
  expect({ service: named["service"]!.toSorted(), runner: named["runner"]!.toSorted() }).toEqual({
    service: Object.keys(serviceSettings.shape).filter((k) => k !== "zone").sort(), runner: Object.keys(runnerSettings.shape).filter((k) => k !== "row_every_s" && k !== "card_hosts").sort(),
  });
});

test("I4 the version that the installation expects is the one that the service says", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gang-a-release-")), page = mkdtempSync(join(tmpdir(), "gang-a-page-"));
  try {
    writeFileSync(join(page, "index.html"), "<!doctype html><title>invented</title>");
    writeFileSync(join(page, "page.js"), "1;");
    const asked = Bun.spawnSync(["bun", join(import.meta.dir, "../page-version.ts"), page]);
    const s = await startService(serviceSettings.parse({ socket: join(dir, "s"), store: dir, state: join(dir, "state"), page, origin: ORIGIN, logins: { [LOGIN]: "t-1" }, journal: join(dir, "journal") }), { store: memory(() => new Date()).store });
    try {
      const health = await (await fetch("http://gang-a/api/health", { unix: join(dir, "s"), headers: { "tailscale-user-login": LOGIN } } as RequestInit)).json() as { version: string };
      expect(asked.stdout.toString().trim()).toBe(health.version);
    } finally { await s.stop(); }
  } finally { for (const d of [dir, page]) rmSync(d, { recursive: true, force: true }); }
});
