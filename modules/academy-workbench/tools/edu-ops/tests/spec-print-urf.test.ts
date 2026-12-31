import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runPrintApply, runPrintPlan, documentFormatFor, parseIppResponse, TAG, IPP_GET_PRINTER_ATTRIBUTES, IPP_PRINT_JOB, type IppTransport, type PrintConfig } from '../src/print.ts';
import { encodeUrf, parsePnm, urfTurnsBack, type PixelPage } from '../src/raster-urf.ts';

// Synthetic values only: an invented printer, no PC, no network, no host store.
const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'edu-ops-urf-test-'));
  chmodSync(d, 0o700);
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** An independent reader of the format: every page as pixels, and the end of the data met exactly. */
function decodeUrf(u: Uint8Array): Array<PixelPage & { duplex: number; dpi: number }> {
  const view = new DataView(u.buffer, u.byteOffset, u.byteLength);
  expect(Buffer.from(u.subarray(0, 8)).toString('latin1')).toBe('UNIRAST\0');
  const pages: Array<PixelPage & { duplex: number; dpi: number }> = [];
  let i = 12;
  for (let n = view.getUint32(8); n > 0; n--) {
    const channels = (u[i]! / 8) as 1 | 3;
    expect(u[i + 1]).toBe(channels === 3 ? 1 : 0);
    const duplex = u[i + 2]!;
    const width = view.getUint32(i + 12);
    const height = view.getUint32(i + 16);
    const dpi = view.getUint32(i + 20);
    i += 32;
    const data = new Uint8Array(width * height * channels);
    for (let y = 0; y < height; ) {
      const again = u[i++]!;
      const row: number[] = [];
      while (row.length < width * channels) {
        const b = u[i++]!;
        expect(b).not.toBe(128);
        const px = b < 128 ? 1 : 257 - b;
        const run = [...u.subarray(i, i + px * channels)];
        i += px * channels;
        for (let r = b < 128 ? b + 1 : 1; r > 0; r--) row.push(...run);
      }
      expect(row.length).toBe(width * channels);
      for (let r = 0; r <= again; r++) data.set(row, (y + r) * width * channels);
      y += again + 1;
    }
    pages.push({ width, height, channels, data, duplex, dpi });
  }
  expect(i).toBe(u.length);
  return pages;
}

const noise = (width: number, height: number, channels: 1 | 3, seed: number): PixelPage => {
  let x = seed;
  const data = new Uint8Array(width * height * channels);
  for (let i = 0; i < data.length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    // Long runs, short runs and single pixels, and some equal lines.
    data[i] = Math.floor(i / (width * channels)) % 5 < 2 ? 255 : (x >> 16) % 3 === 0 ? 0 : 200;
  }
  return { width, height, channels, data };
};

const PRINTER: PrintConfig = { printerHost: 'printer.example', printerPort: 631, printerPath: '/ipp/print', pc: null };
const attr = (name: string, values: string[]) => values.map((v, k) => ({ tag: TAG.keyword as number, name: k === 0 ? name : '', v }));

function printerThatTakes(formats: string[], urf: string[]): IppTransport & { sent: Array<{ format: string; bytes: Uint8Array }> } {
  const sent: Array<{ format: string; bytes: Uint8Array }> = [];
  const answer = (id: number, groups: Array<[number, Array<{ tag: number; name: string; v: string | number }>]>): Uint8Array => {
    const out: number[] = [2, 0, 0, 0, 0, 0, 0, id & 255];
    for (const [tag, attrs] of groups) {
      out.push(tag);
      for (const a of attrs) {
        const v = typeof a.v === 'number' ? [0, 0, a.v >> 8, a.v & 255] : [...Buffer.from(a.v)];
        out.push(a.tag, 0, a.name.length, ...Buffer.from(a.name), 0, v.length, ...v);
      }
    }
    out.push(3);
    return new Uint8Array(out);
  };
  return {
    sent,
    async post(body, path) {
      const req = parseIppResponse(body);
      if (req.status === IPP_GET_PRINTER_ATTRIBUTES) return answer(req.requestId, [[4, [...attr('document-format-supported', formats), ...attr('urf-supported', urf)]]]);
      if (req.status === IPP_PRINT_JOB) {
        sent.push({ format: String(req.groups[0]!.attrs['document-format']![0]), bytes: new Uint8Array(readFileSync(path!)) });
        return answer(req.requestId, [[2, [{ tag: TAG.integer, name: 'job-id', v: 7 }]]]);
      }
      return answer(req.requestId, [[2, [{ tag: TAG.integer, name: 'job-id', v: 7 }, { tag: TAG.enum, name: 'job-state', v: 9 }]]]);
    },
  };
}

/** A PDF of flat one-color pages, drawn without a font. */
function pdfOf(path: string, grays: number[]): void {
  const objs = ['', '<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${grays.length} /Kids [${grays.map((_, k) => `${3 + k * 2} 0 R`).join(' ')}] >>`];
  grays.forEach((g, k) => {
    const c = `${g} g 0 0 36 72 re f\n`; // the left half only: a turned page has it on the right
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] /Contents ${4 + k * 2} 0 R >>`, `<< /Length ${c.length} >>\nstream\n${c}endstream`);
  });
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  for (let n = 1; n < objs.length; n++) {
    at[n] = out.length;
    out += `${n} 0 obj\n${objs[n]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${at.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(path, out);
}

describe('edu_ops_print_r11_format_the_printer_takes', () => {
  test('an Apple raster decodes to the very same pixels, gray and color, and only the back side is turned', () => {
    for (const c of [1, 3] as const) {
      const pages = [noise(131, 40, c, 1), noise(131, 40, c, 2), noise(9, 3, c, 3)];
      const plain = decodeUrf(encodeUrf(pages, 3, { dpi: 300, sides: 'one-sided', turnBack: false }));
      expect(plain.map((p) => [p.width, p.height, p.duplex, p.dpi])).toEqual([[131, 40, 1, 300], [131, 40, 1, 300], [9, 3, 1, 300]]);
      plain.forEach((p, k) => expect(Buffer.compare(p.data, pages[k]!.data)).toBe(0));
      const turned = decodeUrf(encodeUrf(pages, 3, { dpi: 300, sides: 'two-sided-long-edge', turnBack: true }));
      expect(Buffer.compare(turned[0]!.data, pages[0]!.data)).toBe(0);
      expect(Buffer.compare(turned[2]!.data, pages[2]!.data)).toBe(0);
      const back = turned[1]!;
      expect(back.duplex).toBe(3);
      expect([...back.data.subarray(0, c)]).toEqual([...pages[1]!.data.subarray(pages[1]!.data.length - c)]);
      expect(Buffer.compare(back.data, pages[1]!.data)).not.toBe(0);
    }
    expect(() => encodeUrf([noise(4, 4, 1, 1)], 2, { dpi: 300, sides: 'one-sided', turnBack: false })).toThrow();
    expect(() => parsePnm(new Uint8Array(Buffer.from('P6\n2 2\n255\nshort')))).toThrow();
  });

  test('the format follows what the printer says: PDF first, no answer is PDF, Apple raster only with a known back side', () => {
    const says = (formats: string[], urf: string[]) => ({ formats, urf });
    expect(documentFormatFor(undefined, 'two-sided-long-edge')?.format).toBe('application/pdf');
    expect(documentFormatFor({ unavailable: 'printer_unreachable' }, 'two-sided-long-edge')?.format).toBe('application/pdf');
    expect(documentFormatFor(says(['image/urf', 'application/pdf'], ['DM3']), 'two-sided-long-edge')?.format).toBe('application/pdf');
    expect(documentFormatFor(says(['image/urf'], ['DM3']), 'two-sided-long-edge')).toEqual({ format: 'image/urf', turnBack: true });
    expect(documentFormatFor(says(['image/urf'], ['DM2']), 'two-sided-long-edge')).toBeNull();
    expect(documentFormatFor(says(['image/urf'], []), 'one-sided')).toEqual({ format: 'image/urf', turnBack: false });
    expect(documentFormatFor(says(['image/jpeg'], []), 'one-sided')).toBeNull();
    expect(['DM1', 'DM3', 'DM4'].map((d) => [urfTurnsBack([d], 'two-sided-long-edge'), urfTurnsBack([d], 'two-sided-short-edge')])).toEqual([[false, false], [true, false], [false, true]]);
  });

  test('a printer without PDF is sent the approved pages as Apple raster, once, and the derived file is gone afterwards', async () => {
    const dir = tmp();
    const file = join(dir, 'a.pdf');
    pdfOf(file, [0, 0]);
    const printer = printerThatTakes(['image/urf', 'image/jpeg'], ['W8', 'SRGB24', 'DM3']);
    const deps = { transport: printer, sleep: async () => {} };
    const plan = (await runPrintPlan({ files: [file], storeDir: dir, config: PRINTER }, deps)) as { plan: string; planSha256: string };
    const done = (await runPrintApply({ planPath: plan.plan, approve: plan.planSha256, storeDir: dir, config: PRINTER }, deps)) as { status: string };
    expect(done.status).toBe('printed');
    expect(printer.sent.map((s) => s.format)).toEqual(['image/urf']);
    const pages = decodeUrf(printer.sent[0]!.bytes);
    expect(pages.map((p) => [p.width, p.height, p.channels, p.duplex])).toEqual([[300, 300, 3, 3], [300, 300, 3, 3]]);
    const at = (p: PixelPage, x: number, y: number) => p.data[(y * p.width + x) * p.channels]!;
    expect(at(pages[0]!, 20, 150)).toBeLessThan(30);
    expect(at(pages[0]!, 280, 150)).toBeGreaterThan(225);
    expect(at(pages[1]!, 20, 150)).toBeGreaterThan(225);
    expect(at(pages[1]!, 280, 150)).toBeLessThan(30);
    const spool = join(dir, 'edu-ops-print', 'spool', plan.planSha256);
    expect(readdirSync(spool).filter((f) => f.includes('urf'))).toEqual([]);
    await runPrintApply({ planPath: plan.plan, approve: plan.planSha256, storeDir: dir, config: PRINTER }, deps);
    expect(printer.sent.length).toBe(1);
  });

  test('a copy that cannot be made in the format of the printer is answered as not sent, never as unknown', async () => {
    const dir = tmp();
    const file = join(dir, 'a.pdf');
    pdfOf(file, [0, 0]);
    const printer = printerThatTakes(['image/urf'], ['W8', 'SRGB24', 'DM3']);
    const deps = { transport: printer, sleep: async () => {} };
    const plan = (await runPrintPlan({ files: [file], storeDir: dir, config: PRINTER }, deps)) as { plan: string; planSha256: string };
    const run = (cmd: string) => ({ status: cmd.includes('pdftoppm') ? 1 : 0, stdout: 'Pages: 2\n', stderr: '' });
    const done = (await runPrintApply({ planPath: plan.plan, approve: plan.planSha256, storeDir: dir, config: PRINTER }, { ...deps, run })) as unknown as { stoppedAt: unknown; papers: Array<{ state: string; printed: string }>; nextStep: string };
    expect(done.stoppedAt).toEqual({ reasonCode: 'raster_failed', seq: 1 });
    expect(done.papers.map((p) => [p.state, p.printed])).toEqual([['not_sent', 'no']]);
    expect(done.nextStep).not.toContain('unknown');
    expect(printer.sent).toEqual([]);
  });

  test('a printer that takes neither format is refused at plan time, before any plan file or Print-Job', async () => {
    const dir = tmp();
    const file = join(dir, 'a.pdf');
    pdfOf(file, [0]);
    const printer = printerThatTakes(['image/jpeg'], []);
    const planOut = join(dir, 'plan.json');
    await expect(runPrintPlan({ files: [file], storeDir: dir, config: PRINTER, planOut }, { transport: printer })).rejects.toMatchObject({ reasonCode: 'print_format_unsupported' });
    expect(existsSync(planOut)).toBe(false);
    expect(readdirSync(join(dir, 'edu-ops-print', 'spool'))).toEqual([]);
    expect(printer.sent).toEqual([]);
  });
});
