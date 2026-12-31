/**
 * Preflight guards run before starting service or runner in the rehearsal house / effects run.
 * Refuses with `ok: false` and exit code 2 on:
 *   - `edu_ops` that is not the false one of this release (by path and SHA-256 digest)
 *   - a network with any interface other than `lo`
 *   - a printer address or LMS address in the settings (or non-false `drive_upload`)
 *   - a Unix socket path longer than the kernel's 107-byte limit
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";
import { join } from "node:path";

export const MAX_UNIX_SOCKET_BYTES = 107;
export const FAKE_DRIVE_PATHS: ReadonlySet<string> = new Set(["/bin/false", "/usr/bin/false"]);
export const FAKE_OPS_SOURCE_PATH = realpathSync(join(import.meta.dir, "house-fake-ops.ts"));

export function sha256Hex(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

export function sha256File(path: string): string {
  return sha256Hex(readFileSync(path));
}

export const FAKE_OPS_SOURCE_SHA256 = sha256File(FAKE_OPS_SOURCE_PATH);

export interface MetricLine {
  name: string;
  value: number | string | boolean | Record<string, unknown> | readonly string[] | null;
  limit: number | string | null;
  ok: boolean | null;
  engine: "sqlite" | "postgresql";
}

export function emitLine(line: MetricLine): void {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

export class GuardError extends Error {
  constructor(readonly code: string, readonly detail: string) {
    super(`${code}: ${detail}`);
  }
}

function shQuote(s: string): string {
  return `'${s.replaceAll("'", "'\\''")}'`;
}

/** Deterministic launcher script placed in `<out>/bin/edu-ops` pointing at this release's `house-fake-ops.ts`. */
export function launcherContent(o: { fakeDir: string; day: string; callLog: string; bunPath?: string; on?: string }): string {
  const bun = o.bunPath ?? process.execPath;
  return [
    "#!/bin/sh",
    `export GANG_A_FAKE_DIR=${shQuote(o.fakeDir)}`,
    `export GANG_A_DAY=${shQuote(o.day)}`,
    ...(o.on !== undefined ? [`export GANG_A_ON=${shQuote(o.on)}`] : []),
    `export GANG_A_CALL_LOG=${shQuote(o.callLog)}`,
    `exec ${shQuote(bun)} ${shQuote(FAKE_OPS_SOURCE_PATH)} "$@"`,
    "",
  ].join("\n");
}

/** Deterministic launcher script placed in `<out>/bin/ont` running the real engine with `--now` shifted by `shiftSec`. */
export function ontLauncherContent(o: { ont: string; shiftSec: number }): string {
  const shift = o.shiftSec === 0 ? 0 : o.shiftSec;
  return [
    "#!/bin/sh",
    "now=$(date +%s)",
    `shifted=$((now + (${shift})))`,
    `exec ${shQuote(o.ont)} --now "$shifted" "$@"`,
    "",
  ].join("\n");
}

export interface GuardInput {
  service: Record<string, unknown>;
  runner: Record<string, unknown>;
  expectedLauncher?: { path: string; sha256: string };
  expectedSource?: { path: string; sha256: string };
  expectedOnt?: { path: string; sha256: string };
  interfaces?: Record<string, NetworkInterfaceInfo[] | undefined>;
}

const BAD_KEY_RE = /(?:^|[_-])(lms|printer_host|printer_url|printer_ip|printer_addr)(?:$|[_-])/i;
const URL_SCHEME_RE = /^(?:https?|ipp|ipps|lpd|socket|tcp|ftp):\/\//i;
const IPV4_RE = /\b\d{1,3}(?:\.\d{1,3}){3}\b/;

function scanForForbiddenAddresses(value: unknown, path: string): GuardError | null {
  if (typeof value === "string") {
    // Allow `service.origin` (required to be https:// by serviceSettings schema) and plain absolute file paths.
    if (path === "service.origin") return null;
    if (path.startsWith("runner.addresses.")) {
      // No printer address at all is allowed in rehearsal settings (fake edu-ops uses synthetic printer ID `p-0a1b2c3d`).
      return new GuardError("printer_address_present", path);
    }
    if (value.startsWith("/")) return null;
    if (URL_SCHEME_RE.test(value) || IPV4_RE.test(value)) {
      const code = /printer/i.test(path) ? "printer_address_present" : "lms_address_present";
      return new GuardError(code, path);
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const err = scanForForbiddenAddresses(value[i], `${path}[${i}]`);
      if (err) return err;
    }
    return null;
  }
  if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      const nextPath = path ? `${path}.${k}` : k;
      if (BAD_KEY_RE.test(k)) {
        const code = /printer/i.test(k) ? "printer_address_present" : "lms_address_present";
        return new GuardError(code, nextPath);
      }
      const err = scanForForbiddenAddresses(v, nextPath);
      if (err) return err;
    }
  }
  return null;
}

export function checkGuards(o: GuardInput): { ok: true } | { ok: false; code: string; detail: string } {
  // 1. Network guard: only `lo` may exist.
  const ifaces = o.interfaces ?? networkInterfaces();
  const nonLo = Object.keys(ifaces).filter((name) => name !== "lo");
  if (nonLo.length > 0) {
    return { ok: false, code: "network_not_isolated", detail: `non_loopback_count:${nonLo.length}` };
  }

  // 2. edu_ops guard: must match expected path AND SHA-256 digest of this release's false edu-ops.
  const eduOps = o.runner["edu_ops"];
  if (typeof eduOps !== "string" || !eduOps.startsWith("/")) {
    return { ok: false, code: "edu_ops_not_fake", detail: "missing_or_relative" };
  }
  if (!existsSync(eduOps)) {
    return { ok: false, code: "edu_ops_not_fake", detail: "missing" };
  }
  const st = lstatSync(eduOps);
  if (st.isSymbolicLink() || !st.isFile()) {
    return { ok: false, code: "edu_ops_not_fake", detail: "not_regular_file" };
  }
  const srcExpected = o.expectedSource ?? { path: FAKE_OPS_SOURCE_PATH, sha256: FAKE_OPS_SOURCE_SHA256 };
  if (o.expectedLauncher) {
    if (eduOps !== o.expectedLauncher.path) {
      return { ok: false, code: "edu_ops_not_fake", detail: "path_mismatch" };
    }
    const actualLauncherSha = sha256File(eduOps);
    if (actualLauncherSha !== o.expectedLauncher.sha256) {
      return { ok: false, code: "edu_ops_digest_mismatch", detail: "launcher_digest" };
    }
  } else {
    let real = "";
    try { real = realpathSync(eduOps); } catch { return { ok: false, code: "edu_ops_not_fake", detail: "unresolvable" }; }
    if (real !== srcExpected.path) {
      return { ok: false, code: "edu_ops_not_fake", detail: "source_path_mismatch" };
    }
  }
  if (!existsSync(srcExpected.path)) {
    return { ok: false, code: "edu_ops_not_fake", detail: "source_missing" };
  }
  if (sha256File(srcExpected.path) !== srcExpected.sha256) {
    return { ok: false, code: "edu_ops_digest_mismatch", detail: "source_digest" };
  }

  // 2b. Optional shifted `ont` launcher guard: must match expected path and SHA-256 digest in both settings.
  if (o.expectedOnt) {
    for (const [label, val] of [["service.ont", o.service["ont"]], ["runner.ont", o.runner["ont"]]] as const) {
      if (val !== o.expectedOnt.path) {
        return { ok: false, code: "ont_not_launcher", detail: label };
      }
    }
    if (!existsSync(o.expectedOnt.path)) {
      return { ok: false, code: "ont_not_launcher", detail: "missing" };
    }
    const ontSt = lstatSync(o.expectedOnt.path);
    if (ontSt.isSymbolicLink() || !ontSt.isFile()) {
      return { ok: false, code: "ont_not_launcher", detail: "not_regular_file" };
    }
    if (sha256File(o.expectedOnt.path) !== o.expectedOnt.sha256) {
      return { ok: false, code: "ont_launcher_digest_mismatch", detail: "ont_launcher_digest" };
    }
  }

  // 3. drive_upload must be /bin/false or /usr/bin/false.
  const drive = o.runner["drive_upload"];
  if (typeof drive !== "string" || !FAKE_DRIVE_PATHS.has(drive)) {
    return { ok: false, code: "drive_upload_not_false", detail: "drive_upload" };
  }

  // 4. Settings scan: no real printer address or LMS address.
  const sErr = scanForForbiddenAddresses(o.service, "service");
  if (sErr) return { ok: false, code: sErr.code, detail: sErr.detail };
  const rErr = scanForForbiddenAddresses(o.runner, "runner");
  if (rErr) return { ok: false, code: rErr.code, detail: rErr.detail };

  // 5. Socket path lengths (kernel limit: 107 bytes for sun_path).
  const svcSock = o.service["socket"];
  if (typeof svcSock !== "string" || Buffer.byteLength(svcSock) > MAX_UNIX_SOCKET_BYTES) {
    return { ok: false, code: "socket_path_too_long", detail: "service.socket" };
  }
  const runSock = o.runner["socket"];
  if (runSock !== undefined && (typeof runSock !== "string" || Buffer.byteLength(runSock) > MAX_UNIX_SOCKET_BYTES)) {
    return { ok: false, code: "socket_path_too_long", detail: "runner.socket" };
  }

  return { ok: true };
}
