import { randomBytes } from 'node:crypto';
import { buildSshArgv, powershellEncodedCommand } from '../../edu-ops-pdf/src/index.ts';
import { ippServiceQuery, parseAnnouncements, type AnnouncedService } from './dns-sd.ts';
import {
  PRINTER_URL_RE,
  defaultSshRunner,
  documentFormatFor,
  getJobsRequest,
  ippAnswerIsWhole,
  jobsOf,
  parseIppResponse,
  plainText,
  printerAttributesOf,
  printerAttributesRequest,
  printerUriOf,
  printerUrlOf,
  redactJobRow,
  type ChosenPrinter,
  type IppTransport,
  type PrintSetting,
  type PrinterAddress,
  type PrinterAttributes,
  type PrinterInk,
  type RedactedJobRow,
  type SshRunner,
} from './print.ts';
import { EduOpsError, refuse } from './types.ts';

/**
 * Which printers the teacher's PC can reach now (specs/edu-ops/lesson-and-print.md R12, R13). The PC only carries bytes: it
 * sends one multicast question and one Get-Printer-Attributes to each address, with what Windows brings, and hands the raw
 * answers back. They are read here, and nothing of them but a checked address, port and path goes into a command.
 */
export const DISCOVERY_MS = 20_000;
const LISTEN_MS = 2_500;
/** What one ssh with a PowerShell start costs beside its work (measured 2026-12-24: 1.5 to 2.3 s). */
const PC_START_MS = 2_500;
const ASK_MS = 2_500;
/** What the listening must leave of the time: one more start and a second for the answers. */
const ASK_LEAST_MS = PC_START_MS + 1_000;
/** Longer than in a search: the usual printer may have to wake up. */
const ASK_DEFAULT_MS = 8_000;
export const MAX_PRINTERS = 16;
/** cmd.exe, the usual shell of a Windows sshd, takes 8191 characters with its own name and switches in them. */
const MAX_COMMAND_CHARS = 8_100;
const MAX_PACKETS = 64;
const MAX_ANSWER_BYTES = 64 * 1024;

export type AskAnswer = Uint8Array | 'no_answer';
export type AskRequestBuilder = (uri: string) => Uint8Array;
export interface PrinterPc {
  /** The raw DNS-SD answers with the address each came from. */
  listen(timeoutMs: number): Array<{ sender: string; packet: Uint8Array }>;
  ask(targets: readonly PrinterAddress[], waitMs: number, timeoutMs: number, requestOf?: AskRequestBuilder): Promise<AskAnswer[]>;
}

/** Tailnet addresses (100.64/10) are left out: the question is for the Wi-Fi the PC is on. */
export function buildListenPowerShell(query: Uint8Array): string {
  return (
    "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';" +
    `$q=[Convert]::FromBase64String('${Buffer.from(query).toString('base64')}');$to=New-Object Net.IPEndPoint([Net.IPAddress]::Parse('224.0.0.251'),5353);$us=@();` +
    "foreach($n in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()){if($n.OperationalStatus -ne 'Up'){continue};foreach($a in $n.GetIPProperties().UnicastAddresses){" +
    "if($a.Address.AddressFamily -ne 'InterNetwork' -or $a.Address.ToString() -match '^(127|100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7]))\\.'){continue};" +
    'try{$us+=New-Object Net.Sockets.UdpClient(New-Object Net.IPEndPoint($a.Address,0))}catch{}}};' +
    '$sw=[Diagnostics.Stopwatch]::StartNew();$sent=0;$got=0;' +
    `while($sw.ElapsedMilliseconds -lt ${LISTEN_MS}){if($sent -lt 2 -and $sw.ElapsedMilliseconds -ge $sent*1000){foreach($u in $us){try{[void]$u.Send($q,$q.Length,$to)}catch{}};$sent++};` +
    `foreach($u in $us){while($u.Available -gt 0 -and $got -lt ${MAX_PACKETS}){$e=New-Object Net.IPEndPoint([Net.IPAddress]::Any,0);try{$b=$u.Receive([ref]$e);$got++;'R:'+$e.Address+':'+[Convert]::ToBase64String($b)}catch{break}}};Start-Sleep -Milliseconds 25};` +
    "foreach($u in $us){$u.Close()};'END'"
  );
}

/** One request for all: only the printer's own URI differs, and it is put in on the PC, so that the command stays short. */
export function buildAskPowerShell(targets: readonly PrinterAddress[], waitMs: number, requestOf: AskRequestBuilder = printerAttributesRequest): string {
  const urls = targets.map(printerUrlOf);
  if (urls.some((u) => !PRINTER_URL_RE.test(u)) || !Number.isInteger(waitMs)) refuse('invalid_input', 'print_transport_invalid', ['printer-url'], 'Printer URL is invalid.');
  const whole = Buffer.from(requestOf(''));
  const at = whole.indexOf('printer-uri') + 'printer-uri'.length;
  const [head, tail] = [whole.subarray(0, at), whole.subarray(at + 2)].map((b) => b!.toString('base64'));
  return (
    "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';Add-Type -AssemblyName System.Net.Http;[Net.ServicePointManager]::Expect100Continue=$false;" +
    `$h=[Convert]::FromBase64String('${head}');$t=[Convert]::FromBase64String('${tail}');` +
    '$o=New-Object Net.Http.HttpClientHandler;$o.AllowAutoRedirect=$false;$o.UseProxy=$false;$c=New-Object Net.Http.HttpClient($o);' +
    `$c.Timeout=[TimeSpan]::FromMilliseconds(${waitMs});$c.MaxResponseContentBufferSize=${MAX_ANSWER_BYTES};` +
    `$k=@();foreach($u in @(${urls.map((u) => `'${u}'`).join(',')})){$i=[Text.Encoding]::ASCII.GetBytes('ipp'+$u.Substring(4));` +
    '[byte[]]$b=$h+[byte[]](($i.Length -shr 8),($i.Length -band 255))+$i+$t;$d=New-Object Net.Http.ByteArrayContent(,$b);' +
    "$d.Headers.ContentType=[Net.Http.Headers.MediaTypeHeaderValue]::Parse('application/ipp');$k+=$c.PostAsync($u,$d)};" +
    `try{[void][Threading.Tasks.Task]::WaitAll([Threading.Tasks.Task[]]$k,${waitMs + 200})}catch{};` +
    "for($n=0;$n -lt $k.Count;$n++){$r='-';try{if($k[$n].Status -eq 'RanToCompletion' -and [int]$k[$n].Result.StatusCode -eq 200){$r=[Convert]::ToBase64String($k[$n].Result.Content.ReadAsByteArrayAsync().Result)}}catch{};'P:'+$n+':'+$r};'END'"
  );
}

export function createPrinterPc(setting: PrintSetting, run: SshRunner = defaultSshRunner): PrinterPc {
  const { pc } = setting;
  if (!pc) return refuse('invalid_input', 'print_pc_not_configured', ['EDU_OPS_PDF_PC_TARGET'], 'The PC target, identity and known_hosts are not configured (pc-executor config).');
  const lines = (script: string, timeoutMs: number, what: string): string[] => {
    const args = [...buildSshArgv({ connectTimeoutSec: 5, identityFile: pc.identityFile, knownHostsFile: pc.knownHostsFile }), '-T', pc.target, powershellEncodedCommand(script)];
    const res = run('ssh', args, timeoutMs);
    const out = res.stdout.split(/\r?\n/);
    if (!out.includes('END')) refuse('system_error', 'print_pc_unreachable', ['ssh', what], 'The PC did not answer in time; check that it is on and connected.');
    return out;
  };
  return {
    listen(timeoutMs) {
      return lines(buildListenPowerShell(ippServiceQuery(randomBytes(2).readUInt16BE(0))), timeoutMs, 'printer_search')
        .flatMap((line) => {
          const m = /^R:([\d.]{7,15}):([A-Za-z0-9+/]{1,12000}={0,2})$/.exec(line);
          return m ? [{ sender: m[1]!, packet: new Uint8Array(Buffer.from(m[2]!, 'base64')) }] : [];
        })
        .slice(0, MAX_PACKETS);
    },
    async ask(targets, waitMs, timeoutMs, requestOf) {
      const answers: AskAnswer[] = targets.map(() => 'no_answer');
      if (targets.length === 0) return answers;
      for (const line of lines(buildAskPowerShell(targets, waitMs, requestOf), timeoutMs, 'printer_question')) {
        const m = /^P:(\d{1,2}):([A-Za-z0-9+/]+={0,2})$/.exec(line);
        if (m && Number(m[1]) < answers.length) answers[Number(m[1])] = new Uint8Array(Buffer.from(m[2]!, 'base64'));
      }
      return answers;
    },
  };
}

/** Without a PC of its own a transport reaches one printer, the setting's, and finds none (tests that hand in a transport). */
export function printerPcOf(transport: IppTransport): PrinterPc {
  return {
    listen: () => [],
    ask: (targets, _waitMs, _timeoutMs, requestOf = printerAttributesRequest) =>
      Promise.all(targets.map((t) => transport.post(requestOf(printerUriOf(t))).catch(() => 'no_answer' as const))),
  };
}

const WHY = {
  no_answer: 'It does not answer: off, asleep or on another network.',
  answer_too_large: 'Its answer is too large to be one of a printer.',
  answer_invalid: 'Its answer is broken.',
  printer_refused: 'It refuses to say what it can do.',
  format_unsupported: 'It takes neither PDF nor Apple raster.',
  not_accepting_jobs: 'It accepts no jobs now.',
} as const;
type WhyNot = keyof typeof WHY;

export interface ListedPrinter {
  id: string | null;
  name: string | null;
  model: string | null;
  /** The printer of the host's setting. */
  default: boolean;
  usable: boolean;
  whyNot: { code: WhyNot; text: string } | null;
  state: string | null;
  accepting: boolean | null;
  queuedJobs: number | null;
  /** What someone has to see to at the printer (paper, cover, ink), in the printer's own keywords. */
  attention: string[];
  formats: string[];
  twoSided: boolean | null;
  color: boolean | null;
  ink: PrinterInk[];
  jobs?: RedactedJobRow[] | null;
  jobsUnavailable?: 'no_answer' | 'answer_too_large' | 'answer_invalid' | 'printer_refused';
  address?: string;
}
interface Seen {
  target: PrinterAddress;
  listed: ListedPrinter;
  attributes: PrinterAttributes | null;
}

function read(target: PrinterAddress, answer: AskAnswer, instance: string | null, isDefault: boolean): Seen {
  let attributes: PrinterAttributes | null = null;
  let code: WhyNot | null = null;
  if (answer === 'no_answer') code = 'no_answer';
  else if (answer.length > MAX_ANSWER_BYTES) code = 'answer_too_large';
  else if (!ippAnswerIsWhole(answer)) code = 'answer_invalid';
  else {
    try {
      attributes = printerAttributesOf(answer);
      code = !documentFormatFor(attributes, 'one-sided') ? 'format_unsupported' : attributes.accepting === false ? 'not_accepting_jobs' : null;
    } catch (error) {
      code = error instanceof EduOpsError && error.reasonCode === 'printer_refused' ? 'printer_refused' : 'answer_invalid';
    }
  }
  const a = attributes;
  return {
    target,
    attributes,
    listed: {
      id: a?.id ?? null,
      name: a?.name ?? plainText(instance),
      model: a?.makeModel ?? null,
      default: isDefault,
      usable: code === null,
      whyNot: code === null ? null : { code, text: WHY[code] },
      state: a?.state ?? null,
      accepting: a?.accepting ?? null,
      queuedJobs: a?.queuedJobs ?? null,
      attention: (a?.reasons ?? []).filter((r) => r !== 'none'),
      formats: a?.formats ?? [],
      twoSided: !a || a.sides.length === 0 ? null : a.sides.includes('two-sided-long-edge') && documentFormatFor(a, 'two-sided-long-edge') !== null,
      color: a?.color ?? null,
      ink: a?.ink ?? [],
    },
  };
}

const defaultOf = (s: PrintSetting): PrinterAddress | null => (s.printerHost ? { printerHost: s.printerHost, printerPort: s.printerPort, printerPath: s.printerPath } : null);

function announced(pc: PrinterPc, timeoutMs: number): AnnouncedService[] {
  const found = new Map<string, AnnouncedService>();
  for (const { sender, packet } of pc.listen(timeoutMs)) {
    try {
      for (const s of parseAnnouncements(packet, sender)) {
        const url = printerUrlOf({ printerHost: s.address, printerPort: s.port, printerPath: s.path });
        if (PRINTER_URL_RE.test(url) && s.path.length <= 63 && !found.has(url)) found.set(url, s);
      }
    } catch {
      // Someone on the Wi-Fi sent a packet that is no DNS answer: it names no printer.
    }
  }
  return [...found.values()];
}

/**
 * One printer at two addresses (Wi-Fi and cable) or under two paths. An id made of names alone is shared by two printers of one
 * model, so it counts only at one host: papers must not go to the wrong one of two.
 */
const isSame = (a: Seen, b: Seen): boolean => !!a.attributes?.id && a.attributes.id === b.attributes?.id && (a.attributes.idFrom === 'uuid' || a.target.printerHost === b.target.printerHost);

/** One entry for each printer: at the address of the setting, else at the first where it can be used. */
function onePerPrinter(all: readonly Seen[]): Seen[] {
  const out: Seen[] = [];
  for (const s of all) {
    const at = out.findIndex((o) => isSame(o, s));
    if (at < 0) out.push(s);
    else if (!out[at]!.listed.default && !out[at]!.listed.usable && s.listed.usable) out[at] = s;
  }
  return out;
}

/** Everything the PC can reach within DISCOVERY_MS; the setting's printer is in it also when it does not answer. */
async function search(setting: PrintSetting, pc: PrinterPc, askDefault: boolean, clock: () => number): Promise<{ seen: Seen[]; notAsked: number; end: number }> {
  const end = clock() + DISCOVERY_MS;
  const fallback = askDefault ? defaultOf(setting) : null;
  const known = defaultOf(setting);
  const others = announced(pc, DISCOVERY_MS - ASK_LEAST_MS).map((s) => ({ instance: s.instance, target: { printerHost: s.address, printerPort: s.port, printerPath: s.path } }));
  const all = [
    ...(fallback ? [{ instance: null, target: fallback }] : []),
    ...others.filter((o) => !known || printerUriOf(o.target) !== printerUriOf(known)),
  ];
  const asked = all.slice(0, MAX_PRINTERS);
  const targets = () => asked.map((a) => a.target);
  while (asked.length > 1 && powershellEncodedCommand(buildAskPowerShell(targets(), ASK_MS)).length > MAX_COMMAND_CHARS) asked.pop();
  const left = Math.floor(end - clock());
  let answers: AskAnswer[] = asked.map(() => 'no_answer');
  if (left > PC_START_MS) {
    try {
      answers = await pc.ask(targets(), Math.min(ASK_MS, left - PC_START_MS), left);
    } catch (error) {
      if (!(error instanceof EduOpsError && error.reasonCode === 'print_pc_unreachable')) throw error;
    }
  }
  const seen = asked.map((a, i) => read(a.target, answers[i]!, a.instance, fallback !== null && i === 0));
  return { seen: onePerPrinter(seen), notAsked: all.length - asked.length, end };
}

type JobsUnavailable = 'no_answer' | 'answer_too_large' | 'answer_invalid' | 'printer_refused';
function readJobs(answer: AskAnswer, upTimeSeconds?: number | null): { jobs: RedactedJobRow[] | null; jobsUnavailable?: JobsUnavailable } {
  if (answer === 'no_answer') return { jobs: null, jobsUnavailable: 'no_answer' };
  if (answer.length > MAX_ANSWER_BYTES) return { jobs: null, jobsUnavailable: 'answer_too_large' };
  if (!ippAnswerIsWhole(answer)) return { jobs: null, jobsUnavailable: 'answer_invalid' };
  try {
    const res = parseIppResponse(answer);
    if (res.status > 0x00ff) return { jobs: null, jobsUnavailable: 'printer_refused' };
    return { jobs: jobsOf(res).map((j) => redactJobRow(j, upTimeSeconds)) };
  } catch {
    return { jobs: null, jobsUnavailable: 'answer_invalid' };
  }
}

export async function runPrintPrinters(
  input: { setting: PrintSetting; verbose?: boolean; jobs?: boolean },
  pc: PrinterPc,
  clock: () => number = () => performance.now(),
): Promise<Record<string, unknown>> {
  const start = clock();
  const { seen, notAsked, end } = await search(input.setting, pc, true, clock);
  const jobMap = new Map<Seen, { jobs: RedactedJobRow[] | null; jobsUnavailable?: JobsUnavailable }>();
  if (input.jobs) {
    const requestJobs: AskRequestBuilder = (uri) => getJobsRequest(uri, 'not-completed');
    const live = seen.filter((s) => s.attributes !== null);
    for (const s of seen) jobMap.set(s, { jobs: null, jobsUnavailable: 'no_answer' });
    const toAsk = [...live];
    while (toAsk.length > 1 && powershellEncodedCommand(buildAskPowerShell(toAsk.map((s) => s.target), ASK_MS, requestJobs)).length > MAX_COMMAND_CHARS) {
      toAsk.pop();
    }
    const left = Math.floor(end - clock());
    if (toAsk.length > 0 && left > PC_START_MS) {
      try {
        const answers = await pc.ask(toAsk.map((s) => s.target), Math.min(ASK_MS, left - PC_START_MS), left, requestJobs);
        for (let i = 0; i < toAsk.length; i++) {
          const s = toAsk[i]!;
          jobMap.set(s, readJobs(answers[i]!, s.attributes?.upTimeSeconds));
        }
      } catch (error) {
        if (!(error instanceof EduOpsError && error.reasonCode === 'print_pc_unreachable')) throw error;
      }
    }
  }
  const printers = seen.map((s) => ({
    ...s.listed,
    ...(input.jobs ? jobMap.get(s) : {}),
    ...(input.verbose ? { address: printerUriOf(s.target) } : {}),
  }));
  return {
    status: 'listed',
    printers,
    ...(notAsked > 0 ? { notAsked } : {}),
    seconds: Math.round((clock() - start) / 100) / 10,
    nextStep: printers.some((p) => p.usable)
      ? 'Choose one with: edu-ops print plan --file <pdf> --printer <id>'
      : 'No printer that can be used answers the PC. Check that the printer is on and on the same Wi-Fi as the PC, then run this again.',
  };
}

const nameOf = (s: Seen) => `${s.listed.id ?? '-'} "${s.listed.name ?? '?'}"${s.listed.whyNot ? ` (${s.listed.whyNot.code})` : ''}`;

/**
 * The printer of a plan (R13). With `wanted` the one of that id or name. Without: the setting's when it answers, and else a
 * refusal that names what does answer, because papers of pupils never go to a printer nobody chose.
 */
export async function choosePrinter(
  input: { setting: PrintSetting; wanted?: string; /** The teacher's command as typed, without a printer. */ command: string },
  pc: PrinterPc,
  clock: () => number = () => performance.now(),
): Promise<ChosenPrinter> {
  const { setting, wanted } = input;
  if (wanted !== undefined) {
    const { seen } = await search(setting, pc, true, clock);
    const name = plainText(wanted)?.toLowerCase();
    const byId = seen.filter((s) => s.listed.id !== null && s.listed.id === wanted);
    const hits = byId.length > 0 ? byId : seen.filter((s) => name !== undefined && s.listed.name?.toLowerCase() === name);
    if (hits.length === 0) refuse('invalid_input', 'print_printer_not_found', ['--printer', ...seen.map(nameOf)], 'No printer of that id or name answers the PC now; see edu-ops print printers.');
    if (hits.length > 1) refuse('invalid_input', 'print_printer_ambiguous', ['--printer', ...hits.map(nameOf)], 'More than one printer has that id or name; choose by the other of the two (edu-ops print printers).');
    const { listed, attributes, target } = hits[0]!;
    if (!listed.usable || !attributes) return refuse('invalid_input', 'print_printer_unusable', ['--printer', listed.whyNot?.code ?? 'no_answer'], `This printer cannot be used now. ${listed.whyNot?.text ?? WHY.no_answer}`);
    return { address: target, name: listed.name, from: 'choice', attributes };
  }
  const usual = defaultOf(setting);
  let absent = 'No printer is set.';
  if (usual) {
    const [answer] = await pc.ask([usual], ASK_DEFAULT_MS, ASK_DEFAULT_MS + DISCOVERY_MS);
    const s = read(usual, answer!, null, true);
    // A printer that answers is the printer, also when it cannot print this: runPrintPlan then says why.
    if (s.attributes) return { address: usual, name: s.listed.name, from: 'setting', attributes: s.attributes };
    absent = `The printer of the setting cannot be used. ${s.listed.whyNot?.text ?? WHY.no_answer}`;
  }
  const { seen } = await search(setting, pc, false, clock);
  const usable = seen.filter((s) => s.listed.usable);
  if (usable.length !== 1) {
    return refuse(
      'system_error',
      'print_printer_absent',
      seen.map(nameOf),
      usable.length === 0
        ? `${absent} No other printer that can be used answers. Check that the printer is on and on the same Wi-Fi as the PC.`
        : `${absent} ${usable.length} other printers can be used. Ask the teacher which one, then run the same command with --printer <id>.`,
    );
  }
  const { id, name } = usable[0]!.listed;
  // The id, never the name, in a command that is meant to be pasted: the name was chosen by whoever set the printer up.
  const how = id ? `Only with the teacher's yes, run: ${input.command} --printer ${id}` : 'It has no id; choose it by its name (edu-ops print printers).';
  return refuse('system_error', 'print_printer_absent', [nameOf(usable[0]!)], `${absent} One other can be used: "${name ?? '?'}". ${how}`);
}

/** The PC of a command: the real one, or what a test hands in. */
export function printerPcFor(setting: PrintSetting, deps: { transport?: IppTransport; ssh?: SshRunner }): PrinterPc {
  return deps.transport ? printerPcOf(deps.transport) : createPrinterPc(setting, deps.ssh);
}

/** One word of a command line for a POSIX shell. */
export const shellWord = (word: string): string => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);
