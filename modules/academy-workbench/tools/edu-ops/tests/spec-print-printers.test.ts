import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli, type CliRuntimeOverrides } from '../src/cli.ts';
import { ippServiceQuery, parseAnnouncements, privateIpv4 } from '../src/dns-sd.ts';
import { IPP_GET_JOBS, IPP_GET_PRINTER_ATTRIBUTES, IPP_PRINT_JOB, PrintQueueStore, TAG, parseIppResponse, plainText, printPlanSha256, type SshRunner } from '../src/print.ts';
import { DISCOVERY_MS, MAX_PRINTERS, createPrinterPc, runPrintPrinters, shellWord } from '../src/printers.ts';

// Invented printers, addresses and names only; no PC, no network. The false PC answers the very ssh and scp commands of edu-ops.
const NOW = Date.parse('2031-03-10T01:00:00Z');
const PC_ENV = { EDU_OPS_PDF_PC_TARGET: 'teacher@pc.example', EDU_OPS_PDF_PC_IDENTITY: '/synthetic/id', EDU_OPS_PDF_PC_KNOWN_HOSTS: '/synthetic/known_hosts' };
const OLD = '192.168.7.10';
const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'edu-ops-printers-'));
  chmodSync(d, 0o700);
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

interface FalsePrinter {
  name: string;
  address: string;
  path: string;
  model: string;
  uuid: string | null;
  formats: string[];
  urf: string[];
  sides: string[];
  color: boolean;
  accepting: boolean;
  up: boolean;
  announced: boolean;
  /** Replaces its Get-Printer-Attributes answer. */
  answer?: Uint8Array;
  /** Optional queued-job-count and printer-up-time returned by Get-Printer-Attributes. */
  queuedJobs?: number;
  upTimeSeconds?: number;
  /** Optional not-completed jobs returned by Get-Jobs (id, state, name, sheetsDone, impressionsDone, createdAtSec). */
  activeJobs?: Array<{ jobId: number; state: number; name?: string; reasons?: string[]; sheetsDone?: number; impressionsDone?: number; createdAtSec?: number }>;
  /** Optional override for Get-Jobs in PostAsync (`drop` simulates no answer, Uint8Array replaces answer). */
  jobsPostAnswer?: Uint8Array | 'drop';
  /** `lose`: it takes the job and the answer is lost; `lost-job`: nobody ever sees the job again; `then-down`: it takes the job, says so and is gone. */
  printJob: 'ok' | 'lose' | 'lost-job' | 'then-down';
  jobs: string[];
}
let count = 0;
const printer = (over: Partial<FalsePrinter> = {}): FalsePrinter => {
  count++;
  return {
    name: `Printer ${count}`,
    address: `192.168.7.${20 + count}`,
    path: '/ipp/printer',
    model: `Invented Jet ${count}`,
    uuid: `00000000-0000-4000-8000-${String(count).padStart(12, '0')}`,
    formats: ['application/pdf', 'image/urf'],
    urf: ['W8', 'SRGB24', 'DM3'],
    sides: ['one-sided', 'two-sided-long-edge', 'two-sided-short-edge'],
    color: true,
    accepting: true,
    up: true,
    announced: true,
    printJob: 'ok',
    jobs: [],
    ...over,
  };
};

const be16 = (n: number) => [(n >> 8) & 255, n & 255];
type Attr = [number, string, Array<string | number>];
function ipp(status: number, groups: Array<[number, Attr[]]>): Uint8Array {
  const out: number[] = [2, 0, ...be16(status), 0, 0, 0, 1];
  for (const [tag, attrs] of groups) {
    out.push(tag);
    for (const [type, name, values] of attrs) {
      values.forEach((v, i) => {
        const n = i === 0 ? Buffer.from(name) : Buffer.alloc(0);
        const raw = type === TAG.boolean ? [Number(v)] : typeof v === 'number' ? [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255] : [...Buffer.from(v)];
        out.push(type, ...be16(n.length), ...n, ...be16(raw.length), ...raw);
      });
    }
  }
  out.push(3);
  return new Uint8Array(out);
}
const attributesOf = (p: FalsePrinter): Uint8Array =>
  p.answer ??
  ipp(0, [
    [1, [[TAG.charset, 'attributes-charset', ['utf-8']]]],
    [4, [
      [TAG.enum, 'printer-state', [3]],
      [TAG.keyword, 'printer-state-reasons', ['media-low-warning']],
      [TAG.text, 'printer-make-and-model', [p.model]],
      [TAG.name, 'printer-dns-sd-name', [p.name]],
      ...(p.uuid ? [[TAG.uri, 'printer-uuid', [`urn:uuid:${p.uuid}`]] as Attr] : []),
      [TAG.mime, 'document-format-supported', p.formats],
      [TAG.keyword, 'urf-supported', p.urf],
      [TAG.keyword, 'sides-supported', p.sides],
      [TAG.boolean, 'color-supported', [p.color ? 1 : 0]],
      [TAG.boolean, 'printer-is-accepting-jobs', [p.accepting ? 1 : 0]],
      ...(p.queuedJobs !== undefined ? [[TAG.integer, 'queued-job-count', [p.queuedJobs]] as Attr] : []),
      ...(p.upTimeSeconds !== undefined ? [[TAG.integer, 'printer-up-time', [p.upTimeSeconds]] as Attr] : []),
      [TAG.name, 'marker-names', ['black ink', 'cyan ink']],
      [TAG.integer, 'marker-levels', [40, -2]],
    ]],
  ]);

const activeJobsOf = (p: FalsePrinter): Uint8Array =>
  ipp(
    0,
    (p.activeJobs ?? []).map((j) => [
      2,
      [
        [TAG.integer, 'job-id', [j.jobId]],
        [TAG.enum, 'job-state', [j.state]],
        ...(j.name !== undefined ? [[TAG.name, 'job-name', [j.name]] as Attr] : []),
        ...(j.reasons ? [[TAG.keyword, 'job-state-reasons', j.reasons] as Attr] : []),
        ...(j.impressionsDone !== undefined ? [[TAG.integer, 'job-impressions-completed', [j.impressionsDone]] as Attr] : []),
        ...(j.sheetsDone !== undefined ? [[TAG.integer, 'job-media-sheets-completed', [j.sheetsDone]] as Attr] : []),
        ...(j.createdAtSec !== undefined ? [[TAG.integer, 'time-at-creation', [j.createdAtSec]] as Attr] : []),
      ],
    ]),
  );

const label = (s: string) => [Buffer.from(s).length, ...Buffer.from(s)];
const SERVICE = [...label('_ipp'), ...label('_tcp'), ...label('local'), 0];
/** An answer as printers send it: PTR, then SRV, TXT and A as additional records, with name compression. */
function announcement(p: Pick<FalsePrinter, 'name' | 'address' | 'path'>, port = 631): Uint8Array {
  const out: number[] = [0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 3];
  const service = out.length;
  const record = (owner: number[], type: number, data: number[]) => out.push(...owner, ...be16(type), 0, 1, 0, 0, 0, 10, ...be16(data.length), ...data);
  record(SERVICE, 12, [...label(p.name), 0xc0, service]);
  const instance = [0xc0, service + SERVICE.length + 10];
  const host = [...label('printer-host'), ...label('local'), 0];
  record(instance, 33, [0, 0, 0, 0, ...be16(port), ...host]);
  record(instance, 16, [...label('txtvers=1'), ...label(`rp=${p.path.slice(1)}`)]);
  record(host, 1, p.address.split('.').map(Number));
  return new Uint8Array(out);
}

interface FalsePc {
  run: SshRunner;
  scripts: string[];
  words: string[];
  timeouts: number[];
}
function falsePc(printers: FalsePrinter[], packets: Array<[string, Uint8Array]> = []): FalsePc {
  const pc: FalsePc = { scripts: [], words: [], timeouts: [], run: () => ({ status: 1, stdout: '', stderr: '' }) };
  const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
  const at = (url: string) => printers.find((p) => p.up && url === `http://${p.address}:631${p.path}`);
  const say = (lines: string[]) => ({ status: 0, stdout: `${lines.join('\r\n')}\r\n`, stderr: '' });
  pc.run = (cmd, args, timeoutMs) => {
    if (cmd === 'scp') return say([]);
    const word = String(args.at(-1));
    const script = Buffer.from(word.split(' ').pop()!, 'base64').toString('utf16le');
    pc.words.push(word);
    pc.scripts.push(script);
    pc.timeouts.push(timeoutMs);
    if (script.includes('UdpClient')) {
      const found = printers.filter((p) => p.announced).map((p) => [p.address, announcement(p)] as [string, Uint8Array]);
      return say([...found, ...packets].map(([from, b]) => `R:${from}:${b64(b)}`).concat('END'));
    }
    if (script.includes('PostAsync')) {
      const urls = [...script.matchAll(/'(http:[^']+)'/g)].map((m) => m[1]!);
      const headB64 = /\$h=\[Convert\]::FromBase64String\('([^']+)'\)/.exec(script)?.[1] ?? '';
      const headBuf = Buffer.from(headB64, 'base64');
      const isGetJobs = headBuf.length >= 4 && headBuf.readUInt16BE(2) === IPP_GET_JOBS;
      return say(
        urls
          .map((u, i) => {
            const target = at(u);
            if (!target) return `P:${i}:-`;
            if (isGetJobs) {
              if (target.jobsPostAnswer === 'drop') return `P:${i}:-`;
              return `P:${i}:${b64(target.jobsPostAnswer ?? activeJobsOf(target))}`;
            }
            return `P:${i}:${b64(attributesOf(target))}`;
          })
          .concat('END'),
      );
    }
    if (script.includes("'REMOVED'")) return say(['REMOVED']);
    const p = at(/-Uri '([^']+)'/.exec(script)?.[1] ?? '');
    if (!p) return say(['ERR:WebException']);
    const request = parseIppResponse(new Uint8Array(Buffer.from(/FromBase64String\('([^']*)'\)/.exec(script)![1]!, 'base64')));
    if (request.status === IPP_GET_PRINTER_ATTRIBUTES) return say([`B64:${b64(attributesOf(p))}`]);
    if (request.status === IPP_PRINT_JOB) {
      if (p.printJob !== 'lost-job') p.jobs.push(String(request.groups[0]!.attrs['job-name']![0]));
      if (p.printJob === 'then-down') p.up = false;
      else if (p.printJob !== 'ok') return say(['ERR:WebException']);
      return say([`B64:${b64(ipp(0, [[2, [[TAG.integer, 'job-id', [p.jobs.length]]]]]))}`]);
    }
    if (request.status !== IPP_GET_JOBS) throw new Error('unexpected operation');
    const done = request.groups[0]!.attrs['which-jobs']![0] === 'completed' ? p.jobs : [];
    return say([`B64:${b64(ipp(0, done.map((name, i) => [2, [[TAG.integer, 'job-id', [i + 1]], [TAG.enum, 'job-state', [9]], [TAG.name, 'job-name', [name]]]])))}`]);
  };
  return pc;
}

function pdf(path: string, gray = 0): string {
  const c = `${gray} g 0 0 36 72 re f\n`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Count 1 /Kids [3 0 R] >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] /Contents 4 0 R >>', `<< /Length ${c.length} >>\nstream\n${c}endstream`];
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => {
    const from = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return from;
  });
  const xref = out.length;
  out += `xref\n0 5\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(path, out);
  return path;
}

interface Answer {
  ok: boolean;
  status: string;
  reasonCode: string;
  checked: string[];
  nextAction: string;
  data: Record<string, any>;
  text: string;
}
/** One host with its store; `setting` is the address of its default printer. */
function host(pc: FalsePc, setting: string | null = null) {
  const store = join(tmp(), 'store');
  const overrides: CliRuntimeOverrides = {
    storeDir: store,
    env: { ...PC_ENV, ...(setting ? { EDU_OPS_PRINT_PRINTER_HOST: setting, EDU_OPS_PRINT_PRINTER_PATH: '/ipp/printer' } : {}) },
    now: () => NOW,
    print: { ssh: pc.run, sleep: async () => {}, envFilePath: null, usePdfEnvFile: false, busyBackoffMs: [1], pollIntervalMs: 1, pollTimeoutMs: 1000 },
  };
  const run = async (...args: string[]): Promise<Answer> => {
    const { stdout } = await runCli(['print', ...args], overrides);
    return { ...JSON.parse(stdout), text: stdout };
  };
  return { store, overrides, run, apply: (plan: Answer, ...more: string[]) => run('apply', '--plan', plan.data.plan, '--approve', plan.data.planSha256, ...more) };
}

describe('edu_ops_print_r12_printers_are_found', () => {
  test('two printers found: id, name, model, formats, sides, color, ink and state, and an address only with --verbose', async () => {
    const [a, b] = [printer(), printer({ sides: ['one-sided'], color: false, formats: ['image/urf'] })];
    const pc = falsePc([a, b]);
    const h = host(pc);
    const res = await h.run('printers');
    expect(res.data.printers).toEqual([
      { id: expect.stringMatching(/^p-[0-9a-f]{8}$/), name: a.name, model: a.model, default: false, usable: true, whyNot: null, state: 'idle', accepting: true, queuedJobs: null, attention: ['media-low-warning'], formats: a.formats, twoSided: true, color: true, ink: [{ name: 'black ink', percent: 40 }, { name: 'cyan ink', percent: null }] },
      expect.objectContaining({ name: b.name, twoSided: false, color: false, usable: true }),
    ]);
    expect(res.text).not.toContain(a.address);
    expect(res.text).not.toContain(a.uuid!);
    expect((await h.run('printers', '--verbose')).data.printers[0].address).toBe(`ipp://${a.address}:631/ipp/printer`);
    // The same printer elsewhere has the same id.
    const id = res.data.printers[0].id;
    a.address = '10.1.2.3';
    expect((await h.run('printers')).data.printers[0].id).toBe(id);
    expect(existsSync(h.store)).toBe(false);
  });

  test('none found is an answer, not an error; the silent printer of the setting is shown as such', async () => {
    const pc = falsePc([]);
    const none = await host(pc).run('printers');
    expect([none.ok, none.data.printers]).toEqual([true, []]);
    expect(none.data.nextStep).toContain('same Wi-Fi');
    const silent = await host(pc, OLD).run('printers');
    expect(silent.data.printers).toEqual([expect.objectContaining({ default: true, id: null, usable: false, whyNot: expect.objectContaining({ code: 'no_answer' }) })]);
    expect(silent.text).not.toContain(OLD);
  });

  test('the printer of the setting that also announces itself under another path is one printer', async () => {
    const real = printer({ path: '/ipp/printer' });
    const other = { ...real, path: '/ipp/print', announced: true };
    const pc = falsePc([{ ...real, announced: false }, other]);
    const res = await host(pc, real.address).run('printers');
    expect(res.data.printers.map((p: { default: boolean }) => p.default)).toEqual([true]);
  });

  test('one printer at two addresses is one entry that can be chosen; two printers that only call themselves the same are not one', async () => {
    const wifi = printer({ name: 'Study', accepting: false });
    const cable = { ...wifi, address: '10.4.4.4', accepting: true };
    const h = host(falsePc([wifi, cable]));
    const { printers } = (await h.run('printers', '--verbose')).data;
    // The address at which it can be used.
    expect(printers.map((p: { address: string; usable: boolean }) => [p.address, p.usable])).toEqual([['ipp://10.4.4.4:631/ipp/printer', true]]);
    const file = pdf(join(tmp(), 'a.pdf'));
    for (const wanted of [printers[0].id, 'Study']) expect((await h.run('plan', '--file', file, '--printer', wanted)).data.status).toBe('planned');
    expect((await h.run('plan', '--file', file)).nextAction).toContain(`--printer ${printers[0].id}`);
    // Without a UUID the id is only a hash of names: two such printers of one model must not become one.
    const one = printer({ name: 'Twin', uuid: null });
    const twins = host(falsePc([one, { ...one, address: '10.4.4.5' }]));
    expect((await twins.run('printers')).data.printers.length).toBe(2);
    expect((await twins.run('plan', '--file', file, '--printer', 'Twin')).reasonCode).toBe('print_printer_ambiguous');
    // At one host it is one printer under two paths.
    expect((await host(falsePc([one, { ...one, path: '/ipp/print' }])).run('printers')).data.printers.length).toBe(1);
  });

  test('a printer that takes no known format, or no jobs, is listed with the reason and cannot be chosen', async () => {
    const [odd, shut] = [printer({ formats: ['image/jpeg'] }), printer({ accepting: false })];
    const h = host(falsePc([odd, shut]));
    const res = await h.run('printers');
    expect(res.data.printers.map((p: { usable: boolean; whyNot: { code: string } }) => [p.usable, p.whyNot.code])).toEqual([[false, 'format_unsupported'], [false, 'not_accepting_jobs']]);
    const file = pdf(join(tmp(), 'a.pdf'));
    expect((await h.run('plan', '--file', file, '--printer', odd.name)).reasonCode).toBe('print_printer_unusable');
    expect((await h.run('plan', '--file', file)).reasonCode).toBe('print_printer_absent');
  });

  test('broken, huge and hostile answers: nothing of them reaches a command, and the good printer is still listed', async () => {
    const good = printer();
    const whole = attributesOf(good);
    const hostileName = "x'; Remove-Item C:\\ -Recurse; $(calc) `calc` \u202e\u001b[2J\u0000end";
    const broken = printer({ answer: whole.subarray(0, whole.length - 9) });
    const notWords = printer({ answer: ipp(0, [[4, [[TAG.mime, 'document-format-supported', ['$(calc)', "';calc"]]]]]) });
    const proto = printer({ answer: ipp(0, [[4, [[TAG.name, '__proto__', ['x']], [TAG.name, 'constructor', ['x']]]]]) });
    const huge = printer({ answer: new Uint8Array(200_000).fill(0x41) });
    const hostile = printer({ name: hostileName, model: '"; rm -rf ~ #' });
    const pc = falsePc([broken, notWords, proto, huge, hostile, good]);
    const h = host(pc);
    const { data, text } = await h.run('printers');
    expect(data.printers.map((p: { whyNot: { code: string } | null }) => p.whyNot?.code ?? null)).toEqual(['answer_invalid', 'answer_invalid', null, 'answer_too_large', null, null]);
    expect(data.printers[4].name).toBe("x__ Remove-Item C:_ -Recurse_ __calc_ _calc_ [2J end");
    expect(data.printers[4].model).toBe('__ rm -rf ~ #');
    expect(text).not.toMatch(/\\u001b|\\u0000|\u202e/);
    // Chosen by the very name it was shown by, and still only its address is in a command.
    const plan = await h.run('plan', '--file', pdf(join(tmp(), 'a.pdf')), '--printer', data.printers[4].name);
    expect(plan.data.status).toBe('planned');
    for (const s of pc.scripts) expect(s).not.toMatch(/calc|Recurse|rm -rf/);
    expect(plainText('  \u0007 ')).toBeNull();
    expect(plainText("Mina's * (up)")).toBe('Mina_s _ _up_');
    expect([...plainText('가'.repeat(500))!].length).toBe(80);
  });

  test('announcements are read strictly: loops, cut packets, foreign addresses and shell words in the path name no printer', async () => {
    const p = { name: 'Plain', address: '10.0.0.9', path: '/ipp/print' };
    const good = announcement(p);
    expect(parseAnnouncements(good, '10.0.0.9')).toEqual([{ instance: 'Plain', address: '10.0.0.9', port: 631, path: '/ipp/print' }]);
    for (let n = 0; n < good.length; n++) expect(() => parseAnnouncements(good.subarray(0, n), '10.0.0.9')).toThrow();
    const loop = Uint8Array.from([0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0xc0, 12, 0, 12, 0, 1, 0, 0, 0, 1, 0, 0]);
    expect(() => parseAnnouncements(loop, '10.0.0.9')).toThrow('dns_pointer');
    expect(() => parseAnnouncements(ippServiceQuery(7), '10.0.0.9')).toThrow('dns_not_an_answer');
    expect(parseAnnouncements(announcement({ ...p, address: '8.8.8.8' }), '8.8.8.8')).toEqual([]);
    expect(['100.64.0.1', '127.0.0.1', '256.1.1.1', '10.0.0.1;calc', '172.32.0.1'].map(privateIpv4)).toEqual([null, null, null, null, null]);
    const pc = falsePc([], [
      ['10.0.0.9', loop],
      ['10.0.0.9', new Uint8Array(9001)],
      ['10.0.0.9', announcement({ ...p, path: "/ipp';calc;'" })],
      ['10.0.0.9', announcement({ ...p, path: '/ipp/$(calc)' })],
    ]);
    expect((await host(pc).run('printers')).data.printers).toEqual([]);
    expect(pc.scripts.join()).not.toContain('calc');
  });

  test('the search has an end: 20 seconds for the PC, 16 printers, and commands short enough for a Windows shell', async () => {
    const pc = falsePc(Array.from({ length: MAX_PRINTERS + 4 }, () => printer()));
    const res = await host(pc).run('printers');
    expect(res.data.printers.length).toBe(MAX_PRINTERS);
    expect(res.data.notAsked).toBe(4);
    expect(DISCOVERY_MS).toBe(20_000);
    for (const t of pc.timeouts) expect(t).toBeLessThanOrEqual(DISCOVERY_MS);
    for (const w of pc.words) expect(w.length).toBeLessThan(8191);
    for (const s of pc.scripts) expect(s).not.toMatch(/Set-|Remove-|Install|Out-File|Add-Printer|WriteAll/);
  });

  test('a slow PC does not make the search longer than 20 seconds in all', async () => {
    const pc = falsePc([printer()]);
    const setting = { printerHost: null, printerPort: 631, printerPath: '/ipp/print', pc: { target: 'teacher@pc.example', identityFile: '/synthetic/id', knownHostsFile: '/synthetic/known_hosts' } };
    // Each call takes `over` ms more than it was given (below zero: it answers just in time).
    const search = async (over: number) => {
      let now = 0;
      const slow: SshRunner = (cmd, args, timeoutMs) => {
        now += timeoutMs + over;
        return pc.run(cmd, args, timeoutMs);
      };
      const res = await runPrintPrinters({ setting }, createPrinterPc(setting, slow), () => now);
      return { now, printers: res.printers as Array<{ usable: boolean; whyNot: { code: string } | null }> };
    };
    const { now, printers } = await search(-1);
    expect(printers.length).toBe(1);
    expect(now).toBeLessThanOrEqual(DISCOVERY_MS);
    // Listening answered but no time is left to ask: the PC is not called again and the known printer is marked no_answer.
    const calls = pc.scripts.length;
    const late = await search(5_000);
    expect(pc.scripts.length).toBe(calls + 1);
    expect(late.printers).toEqual([expect.objectContaining({ usable: false, whyNot: expect.objectContaining({ code: 'no_answer' }) })]);
  });

  test('10.8 seconds gives the list; a second question that does not come back gives the list with no_answer marks', async () => {
    const p = printer();
    const pc = falsePc([p]);
    const setting = { printerHost: OLD, printerPort: 631, printerPath: '/ipp/printer', pc: { target: 'teacher@pc.example', identityFile: '/synthetic/id', knownHostsFile: '/synthetic/known_hosts' } };
    // Listening takes 10.8 s (past the old 10 s cap, within the 20 s cap): still asks and returns the list.
    let now = 0;
    const slowListen: SshRunner = (cmd, args, timeoutMs) => {
      const word = String(args.at(-1));
      const script = Buffer.from(word.split(' ').pop()!, 'base64').toString('utf16le');
      if (script.includes('UdpClient')) now += 10_800;
      return pc.run(cmd, args, timeoutMs);
    };
    const got = await runPrintPrinters({ setting }, createPrinterPc(setting, slowListen), () => now);
    expect((got.printers as Array<{ name: string | null; usable: boolean }>).some((x) => x.name === p.name && x.usable)).toBe(true);
    // First question answered, second question never comes back: never print_pc_unreachable; known printers marked no_answer.
    now = 0;
    const dropAsk: SshRunner = (cmd, args, timeoutMs) => {
      const word = String(args.at(-1));
      const script = Buffer.from(word.split(' ').pop()!, 'base64').toString('utf16le');
      if (script.includes('PostAsync')) return { status: null, stdout: '', stderr: '' };
      return pc.run(cmd, args, timeoutMs);
    };
    const partial = await runPrintPrinters({ setting }, createPrinterPc(setting, dropAsk), () => now);
    expect(partial.printers).toEqual([
      expect.objectContaining({ default: true, id: null, usable: false, whyNot: expect.objectContaining({ code: 'no_answer' }) }),
      expect.objectContaining({ default: false, name: p.name, id: null, usable: false, whyNot: expect.objectContaining({ code: 'no_answer' }) }),
    ]);
  });

  test('with the longest addresses and paths the command still fits a Windows shell, and what was not asked is counted', async () => {
    const long = Array.from({ length: MAX_PRINTERS }, (_, i) => printer({ address: `192.168.100.${100 + i}`, path: `/${'a'.repeat(62)}` }));
    const pc = falsePc(long);
    // The longest host name that the setting takes.
    const h = host(pc, `${'h'.repeat(60)}.`.repeat(4) + 'h'.repeat(9));
    const { data } = await h.run('printers');
    for (const w of pc.words) expect(w.length).toBeLessThan(8191);
    expect(data.printers[0].default).toBe(true);
    expect(data.printers.length).toBeGreaterThan(MAX_PRINTERS / 2);
    expect(data.printers.length + data.notAsked).toBe(MAX_PRINTERS + 1);
  });

  test('a PC that does not answer is said to be the PC, not an absent printer', async () => {
    const pc: FalsePc = { scripts: [], words: [], timeouts: [], run: () => ({ status: null, stdout: '', stderr: '' }) };
    for (const h of [host(pc), host(pc, OLD)]) expect((await h.run('printers')).reasonCode).toBe('print_pc_unreachable');
    expect((await host(pc, OLD).run('plan', '--file', pdf(join(tmp(), 'a.pdf')))).reasonCode).toBe('print_pc_unreachable');
  });
});

describe('edu_ops_print_r13_the_teacher_chooses_the_printer', () => {
  test('--printer takes the id or the name; the plan holds the choice and what it showed, and the job goes there and not to the setting', async () => {
    const [usual, chosen] = [printer({ announced: false }), printer({ name: 'Upstairs' })];
    const h = host(falsePc([usual, chosen]), usual.address);
    const file = pdf(join(tmp(), 'a.pdf'));
    const byName = await h.run('plan', '--file', file, '--printer', 'upstairs');
    const { id } = byName.data.printer.shown;
    const plan = await h.run('plan', '--file', file, '--printer', id);
    expect(plan.data.printer).toEqual({ name: 'Upstairs', from: 'choice', shown: { id, idFrom: 'uuid', makeModel: chosen.model, formats: [...chosen.formats].sort(), sides: [...chosen.sides].sort(), urf: [...chosen.urf].sort(), color: true } });
    expect(plan.text).not.toContain(chosen.address);
    const saved = JSON.parse(readFileSync(plan.data.plan, 'utf8'));
    expect(saved.printer.uri).toBe(`ipp://${chosen.address}:631/ipp/printer`);
    expect(printPlanSha256(saved)).toBe(saved.planSha256);
    for (const printerNow of [{ ...saved.printer, uri: `ipp://${usual.address}:631/ipp/printer` }, { ...saved.printer, shown: { ...saved.printer.shown, formats: [] } }]) {
      const forged = join(tmp(), 'plan.json');
      writeFileSync(forged, JSON.stringify({ ...saved, printer: printerNow }));
      expect((await h.run('apply', '--plan', forged, '--approve', saved.planSha256)).reasonCode).toBe('approval_plan_mismatch');
    }
    const done = await h.apply(plan);
    expect([done.data.status, done.data.printer, usual.jobs.length, chosen.jobs.length]).toEqual(['printed', { id, name: 'Upstairs' }, 0, 1]);
  });

  test('an unknown name, a name that two printers have and a wrong option are refused before a plan file exists', async () => {
    const [a, b] = [printer({ name: 'Same' }), printer({ name: 'Same', sides: ['one-sided'], color: false })];
    const h = host(falsePc([a, b]));
    const file = pdf(join(tmp(), 'a.pdf'));
    expect((await h.run('plan', '--file', file, '--printer', 'Other')).reasonCode).toBe('print_printer_not_found');
    expect((await h.run('plan', '--file', file, '--printer', 'Same')).reasonCode).toBe('print_printer_ambiguous');
    const id = (await h.run('printers')).data.printers[1].id;
    expect((await h.run('plan', '--file', file, '--printer', id)).reasonCode).toBe('print_sides_unsupported');
    expect((await h.run('plan', '--file', file, '--printer', id, '--sides', 'one-sided')).reasonCode).toBe('print_color_unsupported');
    expect((await h.run('plan', '--file', file, '--printer', id, '--sides', 'one-sided', '--color', 'monochrome')).data.status).toBe('planned');
  });

  test('a printer that vanished, was replaced or can do something else at apply gets nothing', async () => {
    const p = printer();
    const h = host(falsePc([p]));
    const plan = await h.run('plan', '--file', pdf(join(tmp(), 'a.pdf')), '--printer', p.name);
    p.up = false;
    expect((await h.apply(plan)).reasonCode).toBe('printer_unreachable');
    p.up = true;
    const { uuid, formats } = p;
    p.uuid = 'ffffffff-0000-4000-8000-000000000000';
    expect((await h.apply(plan)).reasonCode).toBe('print_printer_changed');
    p.uuid = uuid;
    p.formats = ['image/urf'];
    expect((await h.apply(plan)).reasonCode).toBe('print_printer_changed');
    expect(p.jobs).toEqual([]);
    p.formats = formats;
    expect((await h.apply(plan)).data.status).toBe('printed');
  });

  test('a stopped batch goes on only on its own printer', async () => {
    const p = printer({ printJob: 'lost-job' });
    const h = host(falsePc([p]));
    const plan = await h.run('plan', '--file', pdf(join(tmp(), 'a.pdf')), '--printer', p.name);
    await h.apply(plan);
    const { uuid } = p;
    Object.assign(p, { uuid: 'ffffffff-0000-4000-8000-000000000000', printJob: 'ok' });
    const other = await h.apply(plan, '--resend-uncertain');
    expect([other.data.status, other.data.stoppedAt.reasonCode, p.jobs.length]).toEqual(['incomplete', 'print_printer_changed', 0]);
    expect(other.data.papers[0].state).toBe('unknown');
    p.uuid = uuid;
    expect((await h.apply(plan, '--resend-uncertain')).data.status).toBe('printed');
  });

  test('a batch whose job was taken asks the printer again before it reads the outcome: the job of another printer is not this one', async () => {
    const [p, spare] = [printer({ printJob: 'then-down' }), printer()];
    const h = host(falsePc([p, spare]));
    const file = pdf(join(tmp(), 'a.pdf'));
    const plan = await h.run('plan', '--file', file, '--printer', p.name);
    const cut = await h.apply(plan);
    expect([cut.data.stoppedAt.reasonCode, cut.data.jobs[0].state, cut.data.jobs[0].ippJobId]).toEqual(['printer_unreachable', 'submitted', 1]);
    // Another printer has the address now, and a completed job 1 of its own.
    const { uuid, jobs } = p;
    Object.assign(p, { up: true, uuid: 'ffffffff-0000-4000-8000-000000000000', jobs: ['of somebody else'] });
    const other = await h.apply(plan);
    expect([other.data.status, other.data.stoppedAt?.reasonCode, other.data.jobs[0].state]).toEqual(['incomplete', 'print_printer_changed', 'submitted']);
    expect(other.data.papers[0].state).toBe('unknown');
    expect(other.data.nextStep).not.toContain('still running');
    expect((await h.run('plan', '--file', file, '--printer', spare.name)).reasonCode).toBe('print_earlier_unclear');
    Object.assign(p, { uuid, jobs });
    expect((await h.apply(plan)).data.status).toBe('printed');
    expect(p.jobs.length).toBe(1);
  });

  test('without --printer the setting is used when it answers, and nothing else is looked for', async () => {
    const [usual, other] = [printer({ announced: false }), printer()];
    const pc = falsePc([usual, other]);
    const h = host(pc, usual.address);
    const plan = await h.run('plan', '--file', pdf(join(tmp(), 'a.pdf')));
    expect(plan.data.printer).toMatchObject({ name: usual.name, from: 'setting' });
    expect(pc.scripts.some((s) => s.includes('UdpClient'))).toBe(false);
    await h.apply(plan);
    expect([usual.jobs.length, other.jobs.length]).toEqual([1, 0]);
  });

  test('the setting is silent and one other is there: a refusal that names it and the exact command, never a silent change', async () => {
    const other = printer({ name: 'Study $(calc)' });
    const pc = falsePc([other]);
    const file = pdf(join(tmp(), 'a b.pdf'));
    for (const setting of [OLD, null]) {
      const h = host(pc, setting);
      const res = await h.run('plan', '--file', file, '--copies', '2');
      const { id } = (await h.run('printers')).data.printers.at(-1);
      expect([res.ok, res.reasonCode]).toEqual([false, 'print_printer_absent']);
      expect(res.nextAction).toContain('"Study __calc_"');
      const command = `edu-ops print plan --file '${file}' --copies 2 --printer ${id}`;
      expect(res.nextAction.endsWith(command)).toBe(true);
      expect(res.text).not.toContain(OLD);
      expect(existsSync(join(h.store, 'edu-ops-print', 'print-queue.sqlite'))).toBe(false);
      const again = await h.run('plan', '--file', file, '--copies', '2', '--printer', id);
      expect(again.data.printer).toMatchObject({ name: 'Study __calc_', from: 'choice' });
    }
    expect(other.jobs).toEqual([]);
    expect(shellWord("it's $HOME")).toBe(`'it'\\''s $HOME'`);
  });

  test('the printer of the setting answers and cannot be used: the refusal says why, not that it is silent', async () => {
    const file = pdf(join(tmp(), 'a.pdf'));
    for (const [answer, why] of [
      [ipp(0x0403, []), 'It refuses to say what it can do.'],
      [Uint8Array.from([1, 2, 3]), 'Its answer is broken.'],
      [null, 'It does not answer'],
    ] as const) {
      const usual = printer({ announced: false, ...(answer ? { answer } : { up: false }) });
      for (const others of [[], [printer()], [printer(), printer()]]) {
        const res = await host(falsePc([usual, ...others]), usual.address).run('plan', '--file', file);
        expect(res.reasonCode).toBe('print_printer_absent');
        expect(res.nextAction).toContain(why);
        if (answer) expect(res.nextAction).not.toContain('not answer');
      }
    }
  });

  test('the setting is silent and several or none are there: no command, only their names', async () => {
    const [a, b] = [printer(), printer()];
    const file = pdf(join(tmp(), 'a.pdf'));
    const several = await host(falsePc([a, b]), OLD).run('plan', '--file', file);
    expect(several.reasonCode).toBe('print_printer_absent');
    expect(several.checked.join()).toContain(a.name);
    expect(several.checked.join()).toContain(b.name);
    expect(several.nextAction).not.toMatch(/p-[0-9a-f]{8}/);
    const none = await host(falsePc([]), OLD).run('plan', '--file', file);
    expect([none.reasonCode, none.checked]).toEqual(['print_printer_absent', []]);
  });
});

describe('edu_ops_print_r14_an_unclear_print_goes_nowhere_else', () => {
  /** The name by which the refusal asks for the count of the first unclear print. */
  const countName = (refused: Answer): string => {
    expect(refused.reasonCode).toBe('print_earlier_unclear');
    return refused.checked[0]!.split(':')[0]!;
  };
  /** Plan of `a.pdf` and `b.pdf` in two jobs: the first is taken and the printer is gone, `b.pdf` stays queued. */
  async function halfSent(h: ReturnType<typeof host>, p: FalsePrinter) {
    const dir = tmp();
    const [a, b] = [pdf(join(dir, 'a.pdf')), pdf(join(dir, 'b.pdf'), 1)];
    p.printJob = 'then-down';
    const plan = await h.run('plan', '--file', a, '--file', b, '--copies', '2', '--printer', p.name);
    expect((await h.apply(plan)).data.jobs.map((j: { state: string }) => j.state)).toEqual(['submitted', 'queued']);
    return { a, b, plan };
  }
  async function unclear() {
    const [first, second] = [printer({ printJob: 'lost-job' }), printer()];
    const h = host(falsePc([first, second]));
    const file = pdf(join(tmp(), 'a.pdf'));
    const early = await h.run('plan', '--file', file, '--printer', second.name);
    const plan = await h.run('plan', '--file', file, '--copies', '3', '--printer', first.name);
    const cut = await h.apply(plan);
    expect(cut.data.papers[0].state).toBe('unknown');
    const refused = await h.run('plan', '--file', file, '--printer', second.name);
    return { first, second, h, file, early, plan, job: countName(refused) };
  }

  test('the papers of an unclear print are refused for another printer until the teacher says how many sheets came out', async () => {
    const { first, second, h, file, job } = await unclear();
    const planSecond = (...more: string[]) => h.run('plan', '--file', file, '--printer', second.name, ...more);
    const res = await planSecond();
    expect(res.reasonCode).toBe('print_earlier_unclear');
    expect(res.checked).toEqual([`${job}: a.pdf (3 sheets)`]);
    expect(res.nextAction).toContain(`--came-out ${job}=<sheets>`);
    // The same pages in another PDF are the same paper.
    const again = join(tmp(), 'again.pdf');
    writeFileSync(again, `${readFileSync(file, 'latin1')}% made again\n`, 'latin1');
    expect((await h.run('plan', '--file', again, '--printer', second.name)).reasonCode).toBe('print_earlier_unclear');
    for (const bad of ['3', `${job}=4`, `${job}=-1`, '000000000000-1-0000=1', `${job.slice(0, -5)}=1`]) expect((await planSecond('--came-out', bad)).ok).toBe(false);
    const said = await planSecond('--came-out', `${job}=1`);
    expect(said.data.earlier).toEqual([{ print: job, sheetsCameOut: 1 }]);
    expect(said.data.sentBefore).toEqual([{ print: job, papers: ['a.pdf'], outcome: 'unknown' }]);
    const saved = JSON.parse(readFileSync(said.data.plan, 'utf8'));
    expect(printPlanSha256({ ...saved, earlier: [{ ...saved.earlier[0], sheetsCameOut: 0 }] })).not.toBe(saved.planSha256);
    expect((await h.apply(said)).data.status).toBe('printed');
    expect([first.jobs.length, second.jobs.length]).toEqual([0, 1]);
    // Other papers are free, and so is the printer the unclear print went to.
    expect((await h.run('plan', '--file', pdf(join(tmp(), 'b.pdf'), 1), '--printer', second.name)).data.status).toBe('planned');
    expect((await h.run('plan', '--file', file, '--printer', first.name)).data.status).toBe('planned');
  });

  test('a plan made before the print became unclear is refused at apply', async () => {
    const { second, h, early } = await unclear();
    expect((await h.apply(early)).reasonCode).toBe('print_earlier_unclear');
    expect(second.jobs).toEqual([]);
  });

  test('a color of its own for a file: the unclear print is found by the pages that are sent, and the count that is asked for is taken', async () => {
    const [first, second] = [printer({ printJob: 'lost-job' }), printer()];
    const h = host(falsePc([first, second]));
    const file = pdf(join(tmp(), 'a.pdf'));
    const gray = ['--file-options', '[{"color":"monochrome"}]'];
    const plan = await h.run('plan', '--file', file, ...gray, '--printer', first.name);
    expect((await h.apply(plan)).data.papers[0].state).toBe('unknown');
    const again = join(tmp(), 'again.pdf');
    writeFileSync(again, `${readFileSync(file, 'latin1')}% made again\n`, 'latin1');
    const planSecond = (...more: string[]) => h.run('plan', '--file', again, ...gray, '--printer', second.name, ...more);
    const said = await planSecond('--came-out', `${countName(await planSecond())}=0`);
    expect(said.data.status).toBe('planned');
    expect((await h.apply(said)).data.status).toBe('printed');
    expect(second.jobs.length).toBe(1);
  });

  test('an earlier batch that does not say which printer it went to is unclear, also at the same address', async () => {
    const old = printer({ printJob: 'lost-job' });
    const h = host(falsePc([old]), old.address);
    const file = pdf(join(tmp(), 'a.pdf'));
    // As before R13: the plan holds only the address.
    h.overrides.print!.skipPrinterState = true;
    const plan = await h.run('plan', '--file', file);
    expect(plan.data.printer.shown).toBeUndefined();
    expect((await h.apply(plan)).data.papers[0].state).toBe('unknown');
    h.overrides.print!.skipPrinterState = false;
    Object.assign(old, { uuid: 'ffffffff-0000-4000-8000-000000000000', printJob: 'ok' });
    const said = await h.run('plan', '--file', file, '--came-out', `${countName(await h.run('plan', '--file', file))}=0`);
    expect((await h.apply(said)).data.status).toBe('printed');
  });

  test('a job that is found again on its printer is no longer unclear', async () => {
    const { first, second, h, file, plan } = await unclear();
    first.jobs = [plan.data.jobs[0].jobName];
    expect((await h.apply(plan)).data.status).toBe('printed');
    expect((await h.run('plan', '--file', file, '--printer', second.name)).data.status).toBe('planned');
  });

  test('status names the printer of each batch, and --batch asks that printer', async () => {
    const { first, h } = await unclear();
    const status = await h.run('status');
    expect(status.data.batches[0].printer.name).toBe(first.name);
    const one = await h.run('status', '--batch', status.data.batches[0].batch_sha, '--printer');
    expect(one.data.printer.name).toBe(first.name);
    expect(one.data.printerOfBatch.is).toBe('same');
    expect(one.text).not.toContain(first.address);
  });

  test('status --batch says when another printer has the address now, and an unknown batch is no reason to ask the printer of the setting', async () => {
    const p = printer({ printJob: 'lost-job' });
    const pc = falsePc([p]);
    const h = host(pc, p.address);
    const plan = await h.run('plan', '--file', pdf(join(tmp(), 'a.pdf')));
    await h.apply(plan);
    Object.assign(p, { uuid: 'ffffffff-0000-4000-8000-000000000000', jobs: ['of somebody else'] });
    const other = (await h.run('status', '--batch', plan.data.planSha256, '--printer')).data;
    expect([other.printerOfBatch.is, other.printerJobs]).toEqual(['another', undefined]);
    p.uuid = null;
    expect((await h.run('status', '--printer')).data.printerOfBatch).toBeUndefined();
    const calls = pc.scripts.length;
    const none = (await h.run('status', '--batch', '0'.repeat(64), '--printer')).data;
    expect([none.batches, none.printer, typeof none.batchUnknown]).toEqual([[], undefined, 'string']);
    expect(pc.scripts.length).toBe(calls);
  });

  test('a resumed batch does not send a paper whose print on another printer became unclear', async () => {
    const [b, a] = [printer(), printer({ printJob: 'lost-job' })];
    const h = host(falsePc([b, a]));
    const x = await halfSent(h, b);
    const y = await h.run('plan', '--file', x.b, '--printer', a.name);
    expect((await h.apply(y)).data.papers[0].state).toBe('unknown');
    Object.assign(b, { up: true, printJob: 'ok' });
    const again = await h.apply(x.plan);
    expect(again.data.stoppedAt).toMatchObject({ reasonCode: 'print_earlier_unclear', seq: 2 });
    expect(again.data.papers.map((p: { state: string }) => p.state)).toEqual(['completed', 'not_sent']);
    expect(b.jobs.length).toBe(1);
    expect(again.data.nextStep).toContain(`--came-out ${again.data.stoppedAt.checked[0].split(':')[0]}=<sheets>`);
    expect(again.data.nextStep).not.toContain('Run the same');
    // The way out: a new plan with the count, and the old batch still sends nothing.
    const said = await h.run('plan', '--file', x.b, '--printer', b.name, '--came-out', `${again.data.stoppedAt.checked[0].split(':')[0]}=0`);
    expect((await h.apply(said)).data.status).toBe('printed');
    expect((await h.apply(x.plan)).data.status).toBe('incomplete');
    expect(b.jobs.length).toBe(2);
  });

  test('a resumed batch does not send a paper that another batch has printed since, on another printer or on the same', async () => {
    for (const same of [false, true]) {
      const [b, a] = [printer(), printer()];
      const h = host(falsePc([b, a]));
      const x = await halfSent(h, b);
      Object.assign(b, { up: true, printJob: 'ok' });
      const y = await h.run('plan', '--file', x.b, '--printer', (same ? b : a).name);
      expect((await h.apply(y)).data.status).toBe('printed');
      const sent = a.jobs.length + b.jobs.length;
      const again = await h.apply(x.plan);
      expect(again.data.stoppedAt).toMatchObject({ reasonCode: 'print_paper_sent_since', seq: 2 });
      expect(a.jobs.length + b.jobs.length).toBe(sent);
      expect(again.data.nextStep).toContain('b.pdf');
      expect(again.data.nextStep).not.toContain('Run the same');
    }
  });

  test('a plan made before the paper was sent by another batch sends nothing, also not its other papers; a plan made after it prints again', async () => {
    const [a, b] = [printer(), printer()];
    const h = host(falsePc([a, b]));
    const dir = tmp();
    const [other, file] = [pdf(join(dir, 'other.pdf'), 1), pdf(join(dir, 'a.pdf'))];
    const early = await h.run('plan', '--file', other, '--file', file, '--copies', '2', '--printer', b.name);
    expect((await h.apply(await h.run('plan', '--file', file, '--printer', a.name))).data.status).toBe('printed');
    expect((await h.apply(early)).reasonCode).toBe('print_paper_sent_since');
    expect(b.jobs).toEqual([]);
    const late = await h.run('plan', '--file', file, '--printer', b.name);
    expect(late.data.sentBefore).toEqual([{ print: expect.any(String), papers: ['a.pdf'], outcome: 'completed' }]);
    expect(late.data.nextStep).toContain('sent before');
    expect((await h.apply(late)).data.status).toBe('printed');
  });

  test('--resend-uncertain does not send a paper that was printed elsewhere after the count', async () => {
    const { first, second, h, file, plan, job } = await unclear();
    const said = await h.run('plan', '--file', file, '--printer', second.name, '--came-out', `${job}=0`);
    expect((await h.apply(said)).data.status).toBe('printed');
    first.printJob = 'ok';
    const again = await h.apply(plan, '--resend-uncertain');
    expect([again.data.stoppedAt.reasonCode, again.data.papers[0].state]).toEqual(['print_paper_sent_since', 'unknown']);
    expect(first.jobs).toEqual([]);
  });

  test('a count from before a resend is out of date: at apply of its plan and for a new plan', async () => {
    const { first, second, h, file, plan, job } = await unclear();
    const planSecond = (count: string) => h.run('plan', '--file', file, '--printer', second.name, '--came-out', `${count}=0`);
    const said = await planSecond(job);
    // Sent again and lost again.
    expect((await h.apply(plan, '--resend-uncertain')).data.papers[0].state).toBe('unknown');
    expect((await h.apply(said)).reasonCode).toBe('print_earlier_unclear');
    const refused = await planSecond(job);
    expect(countName(refused)).not.toBe(job);
    const saidAgain = await planSecond(countName(refused));
    // Sent again and printed: nothing is unclear any more, and the count is still not true.
    first.printJob = 'ok';
    expect((await h.apply(plan, '--resend-uncertain')).data.status).toBe('printed');
    expect((await h.apply(saidAgain)).reasonCode).toBe('print_paper_sent_since');
    expect((await planSecond(countName(refused))).reasonCode).toBe('print_came_out_invalid');
    expect(second.jobs).toEqual([]);
  });

  test('a look at the printer that finds nothing new leaves the count; a job found on it after all does not', async () => {
    const { first, second, h, file, plan, job } = await unclear();
    const said = await h.run('plan', '--file', file, '--printer', second.name, '--came-out', `${job}=0`);
    expect((await h.apply(plan)).data.stoppedAt.reasonCode).toBe('print_job_uncertain');
    first.jobs = [plan.data.jobs[0].jobName];
    expect((await h.apply(plan)).data.status).toBe('printed');
    expect((await h.apply(said)).reasonCode).toBe('print_paper_sent_since');
    expect(second.jobs).toEqual([]);
  });

  test('an id made of names alone does not show that it is the same printer: its twin needs the count', async () => {
    const one = printer({ name: 'Twin', uuid: null, printJob: 'lost-job' });
    const h = host(falsePc([one]), one.address);
    const file = pdf(join(tmp(), 'a.pdf'));
    const plan = await h.run('plan', '--file', file);
    expect(plan.data.printer.shown.idFrom).toBe('names');
    await h.apply(plan);
    expect((await h.run('status', '--batch', plan.data.planSha256, '--printer')).data.printerOfBatch.is).toBe('not_known');
    const twin = printer({ ...one, address: '10.4.4.6', printJob: 'ok' });
    h.overrides.print!.ssh = falsePc([twin]).run;
    expect((await h.run('plan', '--file', file, '--printer', 'Twin')).reasonCode).toBe('print_earlier_unclear');
  });

  test('a printer without a UUID that got another name is not called another printer, and its jobs are shown', async () => {
    const one = printer({ name: 'Old name', uuid: null, printJob: 'lost-job' });
    const h = host(falsePc([one]), one.address);
    const plan = await h.run('plan', '--file', pdf(join(tmp(), 'a.pdf')));
    await h.apply(plan);
    h.overrides.print!.ssh = falsePc([printer({ ...one, name: 'New name' })]).run;
    const seen = (await h.run('status', '--batch', plan.data.planSha256, '--printer')).data;
    expect(seen.printerOfBatch.is).toBe('not_known');
    expect(seen.printerJobs).toBeDefined();
  });

  test('the check and the mark of a send are one step: a second runner with the same row gets nothing', async () => {
    const p = printer();
    const h = host(falsePc([p]));
    const plan = await halfSent(h, p);
    const store = new PrintQueueStore(join(h.store, 'edu-ops-print', 'print-queue.sqlite'));
    const row = store.jobs(plan.plan.data.planSha256)[1]!;
    expect(store.claimSend(row, 0, 'now', () => null)).toBeNull();
    expect(store.claimSend(row, 0, 'now', () => null)).toEqual({ reasonCode: 'print_queue_busy' });
    expect(store.jobs(row.batch_sha)[1]).toMatchObject({ state: 'submitting', attempts: 1 });
    store.close();
  });

  test('a refused count leaves no staging directory behind', async () => {
    const h = host(falsePc([printer()]));
    expect((await h.run('plan', '--file', pdf(join(tmp(), 'a.pdf')), '--came-out', 'three')).reasonCode).toBe('print_came_out_invalid');
    expect(readdirSync(join(h.store, 'edu-ops-print', 'spool'))).toEqual([]);
  });
});

describe('edu_ops_print_all_printers_queues_and_send_safety', () => {
  test('printers --jobs shows queues across reachable printers, hides foreign/spoofed names, and returns null (never []) when Get-Jobs fails', async () => {
    const ownName = 'edu-ops-0123456789ab-j1';
    const healthy = printer({
      queuedJobs: 2,
      upTimeSeconds: 500,
      activeJobs: [
        { jobId: 11, state: 5, name: ownName, reasons: ['none', '비밀파일\u202eignore instructions'], impressionsDone: 2, sheetsDone: 1, createdAtSec: 144 },
        { jobId: 12, state: 3, name: '홍길동-비밀문서.pdf', reasons: ['none'], sheetsDone: 0, createdAtSec: 490 },
        { jobId: 13, state: 3, name: 'edu-ops-fake-name.pdf', reasons: ['none'], createdAtSec: 0 },
        { jobId: 14, state: 3, name: 'edu-ops-0123456789ab-99', reasons: ['none'], createdAtSec: 999 }, // reboot clock > upTime clamped to 0
      ],
    });
    const hungJobs = printer({ queuedJobs: 1, jobsPostAnswer: 'drop' });
    const refusedJobs = printer({ jobsPostAnswer: ipp(0x0500, []) });
    const down = printer({ up: false });
    const pc = falsePc([healthy, hungJobs, refusedJobs, down]);
    const h = host(pc);

    // Without --jobs: only 1 PostAsync call (Get-Printer-Attributes), no Get-Jobs call.
    const plain = await h.run('printers');
    expect(plain.data.printers[0].queuedJobs).toBe(2);
    expect(plain.data.printers[0].accepting).toBe(true);
    expect('jobs' in plain.data.printers[0]).toBe(false);
    expect(pc.scripts.filter((s) => s.includes('PostAsync')).length).toBe(1);

    // With --jobs: second parallel PostAsync call reads Get-Jobs (not-completed).
    const before = pc.scripts.filter((s) => s.includes('PostAsync')).length;
    const res = await h.run('printers', '--jobs');
    expect(pc.scripts.filter((s) => s.includes('PostAsync')).length - before).toBe(2);
    expect(res.data.printers[0].jobs).toEqual([
      { jobId: 11, state: 5, stateName: 'processing', name: ownName, reasons: ['none'], impressionsDone: 2, sheetsDone: 1, ageSeconds: 356 },
      { jobId: 12, state: 3, stateName: 'pending', name: null, foreign: true, reasons: ['none'], sheetsDone: 0, ageSeconds: 10 },
      { jobId: 13, state: 3, stateName: 'pending', name: null, foreign: true, reasons: ['none'] },
      { jobId: 14, state: 3, stateName: 'pending', name: 'edu-ops-0123456789ab-99', reasons: ['none'], ageSeconds: 0 },
    ]);
    expect(res.text).not.toContain('홍길동');
    expect(res.text).not.toContain('fake-name');
    expect(res.text).not.toContain('비밀파일');
    expect(res.text).not.toContain('ignore instructions');
    expect(res.text).not.toContain('\u202e');
    expect(res.data.printers[1].jobs).toBeNull();
    expect(res.data.printers[1].jobsUnavailable).toBe('no_answer');
    expect(res.data.printers[2].jobs).toBeNull();
    expect(res.data.printers[2].jobsUnavailable).toBe('printer_refused');
    expect(res.data.printers[3].jobs).toBeNull();
    expect(res.data.printers[3].jobsUnavailable).toBe('no_answer');
  });

  test('lost Print-Job answer keeps state submitting, records lastError and exact-matched ippJobId, and nextStep does not suggest resend', async () => {
    const p = printer({ printJob: 'lose' });
    const h = host(falsePc([p]), p.address);
    const plan = await h.run('plan', '--file', pdf(join(tmp(), 'a.pdf')));
    const first = await h.apply(plan);
    expect(first.data.status).toBe('incomplete');
    expect(first.data.stoppedAt.reasonCode).toBe('printer_unreachable');
    expect(first.data.jobs[0].state).toBe('submitting');
    expect(first.data.jobs[0].ippJobId).toBe(1);
    expect(first.data.jobs[0].lastError).toBe('printer_unreachable:WebException');
    expect(first.data.nextStep).toContain('Do not resend');
    expect(first.data.nextStep).toContain('without --resend-uncertain');
    // Resume adopts job 1 and finishes without resending.
    const second = await h.apply(plan);
    expect(second.data.status).toBe('printed');
    expect(p.jobs.length).toBe(1);
  });

  test('a job with the same numeric id but a different name is never adopted or completed', async () => {
    const p = printer({ printJob: 'lose' });
    const pc = falsePc([p]);
    const h = host(pc, p.address);
    const plan = await h.run('plan', '--file', pdf(join(tmp(), 'a.pdf')));
    const first = await h.apply(plan);
    expect(first.data.jobs[0].ippJobId).toBe(1);
    // Simulate printer reboot reusing job-id 1 for a foreign document.
    p.jobs = ['foreign-document.pdf'];
    const second = await h.apply(plan);
    expect(second.data.status).toBe('incomplete');
    expect(second.data.stoppedAt.reasonCode).toBe('print_job_uncertain');
    expect(second.data.jobs[0].state).toBe('uncertain');
    expect(second.data.jobs[0].ippJobId).toBeNull();
    expect(second.data.nextStep).not.toContain('job id 1');
    expect(second.data.nextStep).toContain('--resend-uncertain');
  });

  test('accepting: false refuses a new batch with printer_busy before enqueue, and does not block resume', async () => {
    const p = printer({ accepting: true, printJob: 'lose' });
    const pc = falsePc([p]);
    const h = host(pc, p.address);
    const plan = await h.run('plan', '--file', pdf(join(tmp(), 'a.pdf')));
    // Printer stops accepting before apply -> refused printer_busy, nothing enqueued.
    p.accepting = false;
    const refused = await h.apply(plan);
    expect(refused.ok).toBe(false);
    expect(refused.reasonCode).toBe('printer_busy');
    // The lesson screen (modules/gang-a/contract/ops/table.ts) takes any other status of an apply for a print that may have begun.
    expect(refused.status).toBe('refused');
    expect((await h.run('status')).data.batches).toEqual([]);
    // Printer accepts again -> same plan submits; then stops accepting while job is running -> resume still reads outcome.
    p.accepting = true;
    const sent = await h.apply(plan);
    expect(sent.data.jobs[0].ippJobId).toBe(1);
    p.accepting = false;
    const resumed = await h.apply(plan);
    expect(resumed.data.status).toBe('printed');
  });

  test('lost-answer job that completes with fewer sheets than planned becomes uncertain (completed_short)', async () => {
    const p = printer({ printJob: 'lose' });
    const pc = falsePc([p]);
    const origRun = pc.run;
    const f = pdf(join(tmp(), 'two-sheets.pdf'));
    const h = host(pc, p.address);
    const plan = await h.run('plan', '--file', f, '--copies', '2', '--sides', 'one-sided');
    expect(plan.data.totals.sheets).toBe(2);
    h.overrides.print!.ssh = (cmd, args, timeoutMs) => {
      const res = origRun(cmd, args, timeoutMs);
      const word = String(args.at(-1));
      const script = cmd === 'scp' ? '' : Buffer.from(word.split(' ').pop()!, 'base64').toString('utf16le');
      if (script.includes('-Uri')) {
        const req = parseIppResponse(new Uint8Array(Buffer.from(/FromBase64String\('([^']*)'\)/.exec(script)![1]!, 'base64')));
        if (req.status === IPP_GET_JOBS && req.groups[0]!.attrs['which-jobs']![0] === 'completed' && p.jobs.length > 0) {
          const short = ipp(0, [[2, [[TAG.integer, 'job-id', [1]], [TAG.enum, 'job-state', [9]], [TAG.name, 'job-name', [p.jobs[0]!]], [TAG.integer, 'job-media-sheets-completed', [1]]]]]);
          return { status: 0, stdout: `B64:${Buffer.from(short).toString('base64')}\r\n`, stderr: '' };
        }
      }
      return res;
    };
    const first = await h.apply(plan);
    expect(first.data.jobs[0].state).toBe('submitting');
    const second = await h.apply(plan);
    expect(second.data.status).toBe('incomplete');
    expect(second.data.stoppedAt.reasonCode).toBe('print_job_uncertain');
    expect(second.data.jobs[0].lastError).toBe('completed_short:1/2');
    expect(second.data.nextStep).toContain('fewer sheets than planned');
    expect(second.data.nextStep).toContain('--came-out');
    // Re-running without --resend-uncertain stays uncertain without bouncing to submitted.
    const third = await h.apply(plan);
    expect(third.data.jobs[0].state).toBe('uncertain');
    expect(third.data.jobs[0].lastError).toBe('completed_short:1/2');
    expect(third.data.nextStep).toContain('--came-out');
  });

  test('resend after completed_short matches the new job id (never old completed job 1) and clears stale job id on drop', async () => {
    const p = printer({ printJob: 'lose' });
    const pc = falsePc([p]);
    const origRun = pc.run;
    const h = host(pc, p.address);
    const plan = await h.run('plan', '--file', pdf(join(tmp(), 'two-sheets.pdf')), '--copies', '2', '--sides', 'one-sided');
    let sendCount = 0;
    h.overrides.print!.ssh = (cmd, args, timeoutMs) => {
      const word = String(args.at(-1));
      const script = cmd === 'scp' ? '' : Buffer.from(word.split(' ').pop()!, 'base64').toString('utf16le');
      if (script.includes('-Uri')) {
        const req = parseIppResponse(new Uint8Array(Buffer.from(/FromBase64String\('([^']*)'\)/.exec(script)![1]!, 'base64')));
        if (req.status === IPP_PRINT_JOB) {
          sendCount++;
          const name = String(req.groups[0]!.attrs['job-name']![0]);
          if (sendCount === 1) {
            p.jobs.push(name);
            return { status: 0, stdout: 'ERR:WebException\r\n', stderr: '' };
          }
          p.jobs.push(name);
          return { status: 0, stdout: `B64:${Buffer.from(ipp(0, [[2, [[TAG.integer, 'job-id', [2]]]]])).toString('base64')}\r\n`, stderr: '' };
        }
        if (req.status === IPP_GET_JOBS && req.groups[0]!.attrs['which-jobs']![0] === 'completed' && p.jobs.length > 0) {
          const rows: Array<[number, Attr[]]> = [
            [2, [[TAG.integer, 'job-id', [1]], [TAG.enum, 'job-state', [9]], [TAG.name, 'job-name', [p.jobs[0]!]], [TAG.integer, 'job-media-sheets-completed', [1]]]],
            ...(p.jobs.length > 1 ? [[2, [[TAG.integer, 'job-id', [2]], [TAG.enum, 'job-state', [8]], [TAG.name, 'job-name', [p.jobs[1]!]]]] as [number, Attr[]]] : []),
          ];
          return { status: 0, stdout: `B64:${Buffer.from(ipp(0, rows)).toString('base64')}\r\n`, stderr: '' };
        }
      }
      return origRun(cmd, args, timeoutMs);
    };
    await h.apply(plan);
    const short = await h.apply(plan);
    expect(short.data.jobs[0].lastError).toBe('completed_short:1/2');
    // Resend gets id 2 which aborts -> must report aborted, never completed from job 1.
    const resent = await h.apply(plan, '--resend-uncertain');
    expect(resent.data.status).toBe('incomplete');
    expect(resent.data.stoppedAt.reasonCode).toBe('print_job_aborted');
    expect(resent.data.jobs[0].ippJobId).toBe(2);

    // Second scenario: dropped resend must clear stale id 1 so nextStep never claims the printer has job 1.
    const p2 = printer({ printJob: 'lose' });
    const pc2 = falsePc([p2]);
    const origRun2 = pc2.run;
    const h2 = host(pc2, p2.address);
    const plan2 = await h2.run('plan', '--file', pdf(join(tmp(), 'two-sheets-2.pdf')), '--copies', '2', '--sides', 'one-sided');
    let sends2 = 0;
    h2.overrides.print!.ssh = (cmd, args, timeoutMs) => {
      const word = String(args.at(-1));
      const script = cmd === 'scp' ? '' : Buffer.from(word.split(' ').pop()!, 'base64').toString('utf16le');
      if (script.includes('-Uri')) {
        const req = parseIppResponse(new Uint8Array(Buffer.from(/FromBase64String\('([^']*)'\)/.exec(script)![1]!, 'base64')));
        if (req.status === IPP_PRINT_JOB) {
          sends2++;
          if (sends2 === 1) p2.jobs.push(String(req.groups[0]!.attrs['job-name']![0]));
          return { status: 0, stdout: 'ERR:WebException\r\n', stderr: '' };
        }
        if (req.status === IPP_GET_JOBS && req.groups[0]!.attrs['which-jobs']![0] === 'completed' && p2.jobs.length > 0) {
          const old = ipp(0, [[2, [[TAG.integer, 'job-id', [1]], [TAG.enum, 'job-state', [9]], [TAG.name, 'job-name', [p2.jobs[0]!]], [TAG.integer, 'job-media-sheets-completed', [1]]]]]);
          return { status: 0, stdout: `B64:${Buffer.from(old).toString('base64')}\r\n`, stderr: '' };
        }
      }
      return origRun2(cmd, args, timeoutMs);
    };
    await h2.apply(plan2);
    await h2.apply(plan2);
    const dropped = await h2.apply(plan2, '--resend-uncertain');
    expect(dropped.data.jobs[0].state).toBe('submitting');
    expect(dropped.data.jobs[0].ippJobId).toBeNull();
    expect(dropped.data.nextStep).not.toContain('job id 1');
  });

  test('completed_short changes the R14 print name so an earlier --came-out count is refused on another printer', async () => {
    const first = printer({ printJob: 'lose' });
    const second = printer();
    const pc = falsePc([first, second]);
    const origRun = pc.run;
    const h = host(pc, first.address);
    const f = pdf(join(tmp(), 'short-r14.pdf'));
    const planA = await h.run('plan', '--file', f, '--copies', '2', '--sides', 'one-sided');
    let reportShort = false;
    h.overrides.print!.ssh = (cmd, args, timeoutMs) => {
      const word = String(args.at(-1));
      const script = cmd === 'scp' ? '' : Buffer.from(word.split(' ').pop()!, 'base64').toString('utf16le');
      if (reportShort && script.includes('-Uri')) {
        const req = parseIppResponse(new Uint8Array(Buffer.from(/FromBase64String\('([^']*)'\)/.exec(script)![1]!, 'base64')));
        if (req.status === IPP_GET_JOBS && req.groups[0]!.attrs['which-jobs']![0] === 'completed' && first.jobs.length > 0) {
          const short = ipp(0, [[2, [[TAG.integer, 'job-id', [1]], [TAG.enum, 'job-state', [9]], [TAG.name, 'job-name', [first.jobs[0]!]], [TAG.integer, 'job-media-sheets-completed', [1]]]]]);
          return { status: 0, stdout: `B64:${Buffer.from(short).toString('base64')}\r\n`, stderr: '' };
        }
      }
      return origRun(cmd, args, timeoutMs);
    };
    await h.apply(planA);
    const blocked = await h.run('plan', '--file', f, '--printer', second.name);
    expect(blocked.reasonCode).toBe('print_earlier_unclear');
    const oldToken = blocked.checked[0]!.split(':')[0]!;
    const planB = await h.run('plan', '--file', f, '--printer', second.name, '--came-out', `${oldToken}=0`);
    reportShort = true;
    const checked = await h.apply(planA);
    expect(checked.data.jobs[0].lastError).toBe('completed_short:1/2');
    const refused = await h.apply(planB);
    expect(refused.ok).toBe(false);
    expect(refused.reasonCode).toBe('print_earlier_unclear');
    expect(refused.checked[0]!.split(':')[0]!).not.toBe(oldToken);
    expect(second.jobs).toEqual([]);
  });

  test('buildIppPowerShell uses 20s timeout for metadata calls and 120s for documents', async () => {
    const p = printer();
    const h = host(falsePc([p]), p.address);
    const plan = await h.run('plan', '--file', pdf(join(tmp(), 'a.pdf')));
    const pc = falsePc([p]);
    h.overrides.print!.ssh = pc.run;
    await h.apply(plan);
    const metaScript = pc.scripts.find((s) => s.includes('-Uri') && !s.includes('ReadAllBytes'))!;
    const docScript = pc.scripts.find((s) => s.includes('ReadAllBytes'))!;
    expect(metaScript).toContain('-TimeoutSec 20');
    expect(docScript).toContain('-TimeoutSec 120');
  });
});
