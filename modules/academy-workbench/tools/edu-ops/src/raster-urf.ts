import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { RASTER_DPI, defaultCommandRunner, pdfPageCount, type CommandRunner } from './raster-pdf.ts';
import { refuse } from './types.ts';

/**
 * Apple raster (`image/urf`), the driverless format of printers that take no PDF (specs/edu-ops/lesson-and-print.md R11).
 * Layout as CUPS writes it (cups/raster-stream.c, cupsRasterWriteHeader for CUPS_RASTER_WRITE_APPLE): "UNIRAST\0", the page
 * count, then for each page a 32-byte header and PackBits-like lines (a repeat count of the line, then runs of whole pixels).
 */
export const URF_FORMAT = 'image/urf' as const;

export type UrfDuplex = 'one-sided' | 'two-sided-long-edge' | 'two-sided-short-edge';
/** One page of 8-bit samples: 1 channel (gray) or 3 channels (sRGB), rows from the top, no padding. */
export interface PixelPage {
  width: number;
  height: number;
  channels: 1 | 3;
  data: Uint8Array;
}

/** Reads one binary PNM page (P5 gray or P6 RGB, 8 bits), as poppler writes it. */
export function parsePnm(bytes: Uint8Array): PixelPage {
  const bad = (): never => refuse('system_error', 'raster_failed', ['pnm'], 'The rendered page is not a binary 8-bit PNM image.');
  const fields: string[] = [];
  let i = 0;
  while (fields.length < 4) {
    while (i < bytes.length && bytes[i]! <= 0x20) i++;
    if (bytes[i] === 0x23) {
      while (i < bytes.length && bytes[i] !== 0x0a) i++;
      continue;
    }
    let word = '';
    while (i < bytes.length && bytes[i]! > 0x20) word += String.fromCharCode(bytes[i++]!);
    if (!word) return bad();
    fields.push(word);
  }
  i++;
  const [magic, w, h, max] = fields;
  const channels = magic === 'P6' ? 3 : magic === 'P5' ? 1 : bad();
  const width = Number(w);
  const height = Number(h);
  if (max !== '255' || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return bad();
  const data = bytes.subarray(i, i + width * height * channels);
  if (data.length !== width * height * channels) return bad();
  return { width, height, channels, data };
}

/** The page turned by 180 degrees (the back side of a sheet when the printer names DM3). */
export function rotate180(page: PixelPage): PixelPage {
  const { channels: c, data } = page;
  const out = new Uint8Array(data.length);
  for (let from = 0, to = data.length - c; from < data.length; from += c, to -= c) {
    for (let k = 0; k < c; k++) out[to + k] = data[from + k]!;
  }
  return { ...page, data: out };
}

function encodeLine(line: Uint8Array, c: number, out: number[]): void {
  const pixels = line.length / c;
  const same = (a: number, b: number): boolean => {
    for (let k = 0; k < c; k++) if (line[a * c + k] !== line[b * c + k]) return false;
    return true;
  };
  let x = 0;
  while (x < pixels) {
    let run = 1;
    while (x + run < pixels && run < 128 && same(x, x + run)) run++;
    if (run > 1 || x + 1 === pixels) {
      out.push(run - 1);
      for (let k = 0; k < c; k++) out.push(line[x * c + k]!);
      x += run;
      continue;
    }
    let lit = 1;
    while (x + lit < pixels && lit < 128 && !(x + lit + 1 < pixels && same(x + lit, x + lit + 1))) lit++;
    if (lit === 1) out.push(0);
    else out.push(257 - lit);
    for (let k = x * c; k < (x + lit) * c; k++) out.push(line[k]!);
    x += lit;
  }
}

const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function encodePage(page: PixelPage, dpi: number, duplex: UrfDuplex): Uint8Array {
  const { width, height, channels: c, data } = page;
  const chunks: Uint8Array[] = [];
  chunks.push(
    new Uint8Array([
      8 * c, // bits per pixel
      c === 3 ? 1 : 0, // sRGB or gray
      duplex === 'one-sided' ? 1 : duplex === 'two-sided-short-edge' ? 2 : 3,
      4, // print quality: normal
      0, 0, 0, 0, 0, 0, 0, 0,
      ...be32(width),
      ...be32(height),
      ...be32(dpi),
      0, 0, 0, 0, 0, 0, 0, 0,
    ]),
  );
  const stride = width * c;
  let y = 0;
  let out: number[] = [];
  while (y < height) {
    const line = data.subarray(y * stride, (y + 1) * stride);
    let again = 0;
    while (again < 255 && y + again + 1 < height) {
      const next = data.subarray((y + again + 1) * stride, (y + again + 2) * stride);
      if (Buffer.compare(line, next) !== 0) break;
      again++;
    }
    out.push(again);
    encodeLine(line, c, out);
    y += again + 1;
    if (out.length > 65_536) {
      chunks.push(Uint8Array.from(out));
      out = [];
    }
  }
  chunks.push(Uint8Array.from(out));
  return Buffer.concat(chunks);
}

/**
 * Does the back side have to be turned by 180 degrees? `urf-supported` names it: DM1 never, DM3 on the long edge, DM4 on the
 * short edge (CUPS cupsBackSide Normal, Rotated, ManualTumble). DM2 (mirrored) and no DM at all: null, not supported here.
 */
export function urfTurnsBack(urf: readonly string[], sides: UrfDuplex): boolean | null {
  if (sides === 'one-sided') return false;
  if (urf.includes('DM1')) return false;
  if (urf.includes('DM3')) return sides === 'two-sided-long-edge';
  if (urf.includes('DM4')) return sides === 'two-sided-short-edge';
  return null;
}

/** One URF document; `turnBack` turns every second page (urfTurnsBack). */
export function encodeUrf(pages: Iterable<PixelPage>, count: number, options: { dpi: number; sides: UrfDuplex; turnBack: boolean }): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array([...Buffer.from('UNIRAST\0', 'latin1'), ...be32(count)])];
  let n = 0;
  for (const page of pages) {
    const turn = options.turnBack && n % 2 === 1;
    parts.push(encodePage(turn ? rotate180(page) : page, options.dpi, options.sides));
    n++;
  }
  if (n !== count || n === 0) refuse('system_error', 'raster_failed', ['urf'], `The document has ${n} rendered pages, expected ${count}.`);
  return Buffer.concat(parts);
}

/** The approved image-only PDF as URF, page by page (one page of A4 color at 300 dpi is 26 MB uncompressed). */
export function pdfToUrf(input: string, options: { sides: UrfDuplex; gray: boolean; turnBack: boolean; tmpRoot: string; run?: CommandRunner }): Uint8Array {
  const run = options.run ?? defaultCommandRunner;
  const count = pdfPageCount(input, run);
  if (count === null || count < 1) return refuse('system_error', 'raster_failed', ['pdfinfo', input], 'The print copy cannot be read by poppler.');
  const work = mkdtempSync(join(options.tmpRoot, 'edu-ops-urf-'));
  const pages = function* (): Generator<PixelPage> {
    for (let n = 1; n <= count; n++) {
      const res = run('pdftoppm', ['-r', String(RASTER_DPI), '-f', String(n), '-l', String(n), ...(options.gray ? ['-gray'] : []), input, join(work, 'p')], { timeoutMs: 120_000 });
      const file = readdirSync(work)[0];
      if (res.status !== 0 || !file) return refuse('system_error', 'raster_failed', ['pdftoppm'], 'pdftoppm failed to render the print copy.');
      yield parsePnm(new Uint8Array(readFileSync(join(work, file))));
      rmSync(join(work, file));
    }
  };
  try {
    return encodeUrf(pages(), count, { dpi: RASTER_DPI, sides: options.sides, turnBack: options.turnBack });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
