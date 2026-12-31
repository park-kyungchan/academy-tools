/**
 * Test-only Bun `--preload` tracer and `ONT_FN_READ_ONLY` injector for `gang-a` service.
 * Off unless `GANG_A_ONT_TRACE`, `GANG_A_ONT_FN_READ_ONLY=1`, or `GANG_A_ONT_FN_STATS` is set.
 *
 * When `GANG_A_ONT_TRACE` is unset, tracing (`setPriority`, `Bun.serve`, per-call JSONL) stays off;
 * only `ONT_FN_READ_ONLY=1` injection on verb `fn` (and exit-time count flush when
 * `GANG_A_ONT_FN_STATS` is set) is active.
 *
 * When preloaded into `rehearsal/main.ts` or `rehearsal/effects.ts`, propagates `--preload`
 * to spawned `service/main.ts` only (not `runner/main.ts` or `ont`).
 *
 * In the service process (when `GANG_A_ONT_TRACE` is set):
 * - wraps `node:os` `setPriority` to detect `standsBack` board reads (`service/store.ts:78`);
 * - wraps `Bun.spawn` to log one JSON line per ended `ont` call (monotonic ms, verb,
 *   object type / fn name / batch action types, never a key, value, or text);
 * - wraps `Bun.serve` to log one JSON line per `POST /api/press` (monotonic start/end ms,
 *   `do`, `tap`, HTTP status, answer `is`, `code`);
 * - tees stdout for `fn` calls to observe `first_byte`, `eof`, and integer `elapsed_ms`.
 *
 * For read verbs (`get`, `fn`, `search`), logs a 12-hex HMAC using a random per-process
 * nonce so repeated identical reads within one press can be counted without logging keys.
 */
import { createHmac, randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename } from "node:path";

const TRACE_FILE = process.env["GANG_A_ONT_TRACE"]?.trim() ?? "";
const FN_READ_ONLY = process.env["GANG_A_ONT_FN_READ_ONLY"]?.trim() === "1";
const FN_STATS_FILE = process.env["GANG_A_ONT_FN_STATS"]?.trim() ?? "";

if (TRACE_FILE || FN_READ_ONLY || FN_STATS_FILE) {
  installPreload(TRACE_FILE, FN_READ_ONLY, FN_STATS_FILE);
}

function safeWord(v: unknown): string {
  return typeof v === "string" && /^[A-Za-z_][A-Za-z0-9_.-]{0,79}$/.test(v) ? v : "?";
}

function safeTap(v: unknown): string {
  return typeof v === "string" && /^[A-Za-z0-9_.:-]{1,80}$/.test(v) ? v : "?";
}

function isServiceSpawn(cmd: readonly string[]): boolean {
  if (cmd.length < 2) return false;
  const bin = basename(cmd[0] ?? "");
  if (bin !== "bun") return false;
  return cmd.some((arg) => arg.endsWith("/modules/gang-a/service/main.ts") || arg.endsWith("/service/main.ts"));
}

function isOntSpawn(cmd: readonly string[]): boolean {
  if (cmd.length < 3) return false;
  const bin = basename(cmd[0] ?? "");
  if (bin !== "ont" && bin !== "nt") return false;
  return cmd.includes("--sql-store");
}

function stripOntOptions(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--sql-store" || a === "--now") {
      i++;
      continue;
    }
    if (a.startsWith("--sql-store=") || a.startsWith("--now=")) {
      continue;
    }
    out.push(a);
  }
  return out;
}

function decodeStdinText(stdin: unknown): string | null {
  if (typeof stdin === "string") return stdin;
  if (stdin instanceof Uint8Array) return new TextDecoder().decode(stdin);
  if (stdin instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(stdin));
  if (ArrayBuffer.isView(stdin)) {
    return new TextDecoder().decode(new Uint8Array(stdin.buffer, stdin.byteOffset, stdin.byteLength));
  }
  return null;
}

interface OntMeta {
  verb: string;
  target: string | string[] | null;
  isRead: boolean;
  rawRequest: string | null;
}

function parseOntMeta(cmd: readonly string[], stdin: unknown): OntMeta {
  const args = stripOntOptions(cmd.slice(1));
  const rawRequest = decodeStdinText(stdin);
  let parsed: Record<string, unknown> | null = null;
  if (rawRequest) {
    try {
      const v = JSON.parse(rawRequest);
      if (v && typeof v === "object" && !Array.isArray(v)) {
        parsed = v as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }
  }
  const v0 = args[0] ?? "";
  if (v0 === "get") {
    const id = parsed?.["id"] as Record<string, unknown> | undefined;
    return { verb: "get", target: safeWord(id?.["object_type"]), isRead: true, rawRequest };
  }
  if (v0 === "fn") {
    return { verb: "fn", target: safeWord(args[1]), isRead: true, rawRequest };
  }
  if (v0 === "action" && args[1] === "batch") {
    const actions = Array.isArray(parsed?.["actions"]) ? parsed!["actions"] : [];
    const types = actions.map((a) => safeWord((a as Record<string, unknown> | null)?.["action_type"]));
    return { verb: "action batch", target: types, isRead: false, rawRequest: null };
  }
  if (v0 === "search") {
    return { verb: "search", target: safeWord(parsed?.["object_type"]), isRead: true, rawRequest };
  }
  if (v0 === "log") {
    const target = parsed?.["head_seq"] ? "head_seq" : parsed?.["action_id"] ? "action_id" : safeWord(parsed?.["domain"]);
    return { verb: "log", target, isRead: false, rawRequest: null };
  }
  const verb = args.slice(0, 2).map(safeWord).join(" ") || "?";
  return { verb, target: null, isRead: false, rawRequest: null };
}

function ontVerbOf(cmd: readonly string[]): string {
  const args = stripOntOptions(cmd.slice(1));
  return args[0] ?? "";
}

function withFnReadOnlyEnv(
  maybeOpts: Parameters<typeof Bun.spawn>[1],
): Parameters<typeof Bun.spawn>[1] {
  const baseEnv = (maybeOpts && typeof maybeOpts === "object" && "env" in maybeOpts && maybeOpts.env)
    ? (maybeOpts.env as Record<string, string | undefined>)
    : undefined;
  return {
    ...(maybeOpts ?? {}),
    env: { ...(baseEnv ?? {}), ONT_FN_READ_ONLY: "1" },
  } as Parameters<typeof Bun.spawn>[1];
}

interface StreamScan {
  firstByteAt: number | null;
  eofAt: number | null;
  ontElapsedMs: number | null;
  readOnlyRefused: boolean;
}

function attachStdoutTap(
  proc: Bun.Subprocess,
  wantTiming: boolean,
  wantRefusalCheck: boolean,
): Promise<StreamScan> | null {
  const stdout = proc.stdout;
  if (!stdout || typeof stdout === "number" || typeof (stdout as ReadableStream<Uint8Array>).tee !== "function") {
    return null;
  }
  const [forCaller, forTap] = (stdout as ReadableStream<Uint8Array>).tee();
  try {
    Object.defineProperty(proc, "stdout", { value: forCaller, configurable: true });
  } catch {
    void forTap.cancel().catch(() => {});
    return null;
  }
  return (async (): Promise<StreamScan> => {
    const scan: StreamScan = {
      firstByteAt: null,
      eofAt: null,
      ontElapsedMs: null,
      readOnlyRefused: false,
    };
    const reader = forTap.getReader();
    const decoder = new TextDecoder();
    let tail = "";
    let maybeRefused = false;
    let refusalBuf = "";
    const refusalCap = 4096;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (scan.firstByteAt === null) scan.firstByteAt = performance.now();
        if (wantTiming || wantRefusalCheck) {
          const chunk = decoder.decode(value, { stream: true });
          const joined = tail + chunk;
          if (wantTiming && scan.ontElapsedMs === null) {
            const m = /"elapsed_ms"\s*:\s*(\d+)/.exec(joined);
            if (m) scan.ontElapsedMs = Number(m[1]);
          }
          if (wantRefusalCheck && !scan.readOnlyRefused) {
            if (refusalBuf.length < refusalCap) {
              refusalBuf += chunk.slice(0, refusalCap - refusalBuf.length);
            }
            if (!maybeRefused && joined.includes("read_only_call")) {
              maybeRefused = true;
            }
          }
          tail = joined.slice(-64);
        }
      }
      scan.eofAt = performance.now();
      if (wantRefusalCheck && maybeRefused) {
        try {
          const parsed = JSON.parse(refusalBuf) as { code?: unknown };
          if (parsed && typeof parsed === "object" && parsed.code === "read_only_call") {
            scan.readOnlyRefused = true;
          }
        } catch {
          // Ignore non-JSON or truncated payload; caller checks exit code too.
        }
      }
    } catch {
      scan.eofAt = performance.now();
    }
    return scan;
  })();
}

function installPreload(traceFile: string, fnReadOnly: boolean, fnStatsFile: string): void {
  const selfPath = import.meta.path;
  const origSpawn = Bun.spawn.bind(Bun);
  const isDriver = Bun.argv.some((a) => a.includes("rehearsal/main.ts") || a.includes("rehearsal/effects.ts"));

  if (isDriver) {
    // Only propagate `--preload` to the spawned service process; leave everything else untouched.
    (Bun as { spawn: typeof Bun.spawn }).spawn = ((...spawnArgs: Parameters<typeof Bun.spawn>) => {
      const [cmdOrOpts, maybeOpts] = spawnArgs;
      if (Array.isArray(cmdOrOpts) && isServiceSpawn(cmdOrOpts) && !cmdOrOpts.includes(selfPath)) {
        const nextCmd = [...cmdOrOpts];
        const noEnvIdx = nextCmd.indexOf("--no-env-file");
        const insertAt = noEnvIdx >= 0 ? noEnvIdx + 1 : 1;
        nextCmd.splice(insertAt, 0, "--preload", selfPath);
        return origSpawn(nextCmd, maybeOpts);
      }
      return origSpawn(...spawnArgs);
    }) as typeof Bun.spawn;
    return;
  }

  let fnWithRo = 0;
  let fnRoRefused = 0;
  const flushFnStats = (): void => {
    if (!fnStatsFile) return;
    try {
      appendFileSync(
        fnStatsFile,
        `${JSON.stringify({ pid: process.pid, fn_with_ro: fnWithRo, fn_ro_refused: fnRoRefused })}\n`,
        { mode: 0o600 },
      );
    } catch {
      // Never disturb service shutdown.
    }
  };
  if (fnStatsFile) {
    process.on("exit", flushFnStats);
  }

  // Fast path: W7 tracing is OFF; inject ONT_FN_READ_ONLY=1 only for verb `fn`, with no serve/priority hooks.
  if (!traceFile) {
    (Bun as { spawn: typeof Bun.spawn }).spawn = ((...spawnArgs: Parameters<typeof Bun.spawn>) => {
      const [cmdOrOpts, maybeOpts] = spawnArgs;
      if (!Array.isArray(cmdOrOpts) || !isOntSpawn(cmdOrOpts)) {
        return origSpawn(...spawnArgs);
      }
      if (!fnReadOnly || ontVerbOf(cmdOrOpts) !== "fn") {
        return origSpawn(...spawnArgs);
      }
      fnWithRo++;
      const proc = origSpawn(cmdOrOpts, withFnReadOnlyEnv(maybeOpts));
      if (fnStatsFile) {
        const tap = attachStdoutTap(proc, false, true);
        if (tap) {
          void Promise.all([tap, proc.exited]).then(([scan, exit]) => {
            if (exit !== 0 && scan.readOnlyRefused) fnRoRefused++;
          }, () => {});
        }
      }
      return proc;
    }) as typeof Bun.spawn;
    return;
  }

  const nonce = randomBytes(16);
  const hashRead = (verb: string, raw: string | null): string | null => {
    if (!raw) return null;
    return createHmac("sha256", nonce).update(verb).update("\0").update(raw).digest("hex").slice(0, 12);
  };

  const emit = (row: Record<string, unknown>): void => {
    try {
      appendFileSync(traceFile, `${JSON.stringify(row)}\n`, { mode: 0o600 });
    } catch {
      // Never disturb the service if trace writing fails.
    }
  };

  interface OntRecord {
    seq: number;
    start: number;
    verb: string;
    target: string | string[] | null;
    req_hash: string | null;
    stands_back: boolean;
    fn_read_only: boolean;
    taps: Set<string>;
  }

  interface ActivePress {
    id: number;
    tap: string | null;
    pending: Promise<string | null>;
  }

  let nextOntSeq = 0;
  let nextPressId = 0;
  const inFlightByPid = new Map<number, OntRecord>();
  const activePresses = new Map<number, ActivePress>();
  const requireFn = createRequire(import.meta.url);
  const osMod = requireFn("node:os") as { setPriority: (pid?: number, priority?: number) => void };
  const origSetPriority = osMod.setPriority;

  Object.defineProperty(osMod, "setPriority", {
    configurable: true,
    writable: true,
    value(pidOrPriority?: number, priority?: number): void {
      if (priority !== undefined && typeof pidOrPriority === "number") {
        const rec = inFlightByPid.get(pidOrPriority);
        if (rec) rec.stands_back = true;
      }
      return origSetPriority(pidOrPriority, priority);
    },
  });

  const snapshotActivePressIds = (): number[] => [...activePresses.keys()];

  (Bun as { spawn: typeof Bun.spawn }).spawn = ((...spawnArgs: Parameters<typeof Bun.spawn>) => {
    const [cmdOrOpts, maybeOpts] = spawnArgs;
    if (!Array.isArray(cmdOrOpts) || !isOntSpawn(cmdOrOpts)) {
      return origSpawn(...spawnArgs);
    }
    const meta = parseOntMeta(cmdOrOpts, maybeOpts?.stdin);
    const injectRo = fnReadOnly && meta.verb === "fn";
    const start = performance.now();
    const seq = ++nextOntSeq;
    const pressIdsAtStart = snapshotActivePressIds();
    const rec: OntRecord = {
      seq,
      start,
      verb: meta.verb,
      target: meta.target,
      req_hash: meta.isRead ? hashRead(meta.verb, meta.rawRequest) : null,
      stands_back: false,
      fn_read_only: injectRo,
      taps: new Set<string>(),
    };
    if (injectRo) fnWithRo++;
    const proc = injectRo
      ? origSpawn(cmdOrOpts, withFnReadOnlyEnv(maybeOpts))
      : origSpawn(...spawnArgs);
    const tap = meta.verb === "fn" ? attachStdoutTap(proc, true, injectRo && Boolean(fnStatsFile)) : null;
    const pid = proc.pid;
    inFlightByPid.set(pid, rec);
    const startRefs = pressIdsAtStart.map((id) => activePresses.get(id)).filter((x): x is ActivePress => x !== undefined);
    for (const ap of startRefs) {
      if (ap.tap) rec.taps.add(ap.tap);
    }
    void proc.exited.then(async (exit) => {
      const end = performance.now();
      inFlightByPid.delete(pid);
      const scan = tap ? await tap.catch(() => null) : null;
      if (injectRo && exit !== 0 && scan?.readOnlyRefused) fnRoRefused++;
      for (const ap of startRefs) {
        const resolvedTap = ap.tap ?? (await ap.pending);
        if (resolvedTap) rec.taps.add(resolvedTap);
      }
      const round2 = (n: number): number => Math.round(n * 100) / 100;
      emit({
        kind: "ont",
        seq: rec.seq,
        start: round2(rec.start),
        end: round2(end),
        ms: round2(end - rec.start),
        verb: rec.verb,
        target: rec.target,
        stands_back: rec.stands_back,
        fn_read_only: rec.fn_read_only,
        exit,
        pid,
        ...(rec.req_hash ? { req_hash: rec.req_hash } : {}),
        ...(scan?.firstByteAt !== null && scan?.firstByteAt !== undefined ? { stdout_first_ms: round2(scan.firstByteAt - rec.start) } : {}),
        ...(scan?.eofAt !== null && scan?.eofAt !== undefined ? { stdout_eof_ms: round2(scan.eofAt - rec.start), eof_to_exit_ms: round2(end - scan.eofAt) } : {}),
        ...(scan?.ontElapsedMs !== null && scan?.ontElapsedMs !== undefined ? { ont_elapsed_ms: scan.ontElapsedMs } : {}),
        overlap_press_taps: [...rec.taps],
      });
    }, () => {
      inFlightByPid.delete(pid);
    });
    return proc;
  }) as typeof Bun.spawn;

  const origServe = Bun.serve.bind(Bun);
  (Bun as { serve: typeof Bun.serve }).serve = ((options: Parameters<typeof Bun.serve>[0]) => {
    const opts = options as { fetch?: (req: Request, server: unknown) => Response | Promise<Response> };
    if (typeof opts?.fetch !== "function") {
      return origServe(options);
    }
    const origFetch = opts.fetch;
    const wrappedFetch = async (req: Request, server: unknown): Promise<Response> => {
      let pathname = "";
      try {
        pathname = new URL(req.url).pathname;
      } catch {
        pathname = "";
      }
      if (req.method !== "POST" || pathname !== "/api/press") {
        return await origFetch(req, server);
      }
      const rawBuf = await req.arrayBuffer();
      let doKind = "?";
      let tapVal: string | null = null;
      try {
        const parsed = JSON.parse(new TextDecoder().decode(rawBuf)) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const obj = parsed as Record<string, unknown>;
          doKind = safeWord(obj["do"]);
          if (obj["tap"] !== undefined) {
            tapVal = safeTap(obj["tap"]);
          }
        }
      } catch {
        // Leave doKind/tapVal as default; service validates and answers.
      }
      const nextReq = new Request(req.url, {
        method: req.method,
        headers: req.headers,
        body: rawBuf,
      });
      const start = performance.now();
      const pressId = ++nextPressId;
      const ap: ActivePress = { id: pressId, tap: tapVal, pending: Promise.resolve(tapVal) };
      activePresses.set(pressId, ap);
      let res: Response;
      try {
        res = await origFetch(nextReq, server);
      } catch (e) {
        const end = performance.now();
        activePresses.delete(pressId);
        emit({
          kind: "press",
          start: Math.round(start * 100) / 100,
          end: Math.round(end * 100) / 100,
          ms: Math.round((end - start) * 100) / 100,
          do: doKind,
          tap: tapVal ?? "?",
          status: 500,
          is: "error",
          code: null,
        });
        throw e;
      }
      const end = performance.now();
      activePresses.delete(pressId);
      const resBuf = await res.arrayBuffer();
      let ansIs = "?";
      let ansCode: string | null = null;
      try {
        const parsed = JSON.parse(new TextDecoder().decode(resBuf)) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const obj = parsed as Record<string, unknown>;
          ansIs = safeWord(obj["is"]);
          ansCode = obj["code"] !== undefined ? safeWord(obj["code"]) : null;
        }
      } catch {
        // Non-JSON response body.
      }
      emit({
        kind: "press",
        start: Math.round(start * 100) / 100,
        end: Math.round(end * 100) / 100,
        ms: Math.round((end - start) * 100) / 100,
        do: doKind,
        tap: tapVal ?? "?",
        status: res.status,
        is: ansIs,
        code: ansCode,
      });
      return new Response(resBuf, { status: res.status, statusText: res.statusText, headers: res.headers });
    };
    return origServe({ ...options, fetch: wrappedFetch } as Parameters<typeof Bun.serve>[0]);
  }) as typeof Bun.serve;
}
