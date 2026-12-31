/**
 * DNS-SD over multicast (RFC 6762, RFC 6763), only as far as finding IPP printers needs it: one PTR question, and a strict
 * reader of the answers (specs/edu-ops/lesson-and-print.md R12). Every byte of an answer was sent by whoever is on the
 * Wi-Fi: a packet that breaks a rule is dropped as a whole, nothing of it is guessed.
 */
export const IPP_SERVICE = ['_ipp', '_tcp', 'local'] as const;
/** RFC 6762 section 17: a multicast DNS message is at most 9000 bytes with its headers. */
export const MAX_DNS_PACKET_BYTES = 9000;
const MAX_RECORDS = 256;
const TYPE = { A: 1, PTR: 12, TXT: 16, SRV: 33 } as const;

/** One printer service as announced: where it says it is, not yet asked. */
export interface AnnouncedService {
  instance: string;
  address: string;
  port: number;
  /** The `rp` key of its TXT record as an absolute path. */
  path: string;
}

/** The question "which IPP printers are here", asking for the answer straight back to the sender (QU bit). */
export function ippServiceQuery(id: number): Uint8Array {
  const out = [(id >> 8) & 255, id & 255, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
  for (const label of IPP_SERVICE) out.push(label.length, ...Buffer.from(label, 'latin1'));
  out.push(0, 0, TYPE.PTR, 0x80, 1);
  return new Uint8Array(out);
}

/** The canonical text of a private or link-local IPv4 address, else null: a printer on the Wi-Fi has no other one. */
export function privateIpv4(text: string): string | null {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(text)) return null;
  const p = text.split('.').map(Number);
  if (p.some((n) => n > 255)) return null;
  const [a, b] = p as [number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) ? p.join('.') : null;
}

class DnsReader {
  constructor(readonly buf: Uint8Array) {}
  u16(at: number): number {
    if (at + 2 > this.buf.length) throw new Error('dns_truncated');
    return (this.buf[at]! << 8) | this.buf[at + 1]!;
  }
  /** Labels at `at`, and the offset after the name. A pointer must point backwards, so that no loop is possible. */
  name(at: number): { labels: string[]; next: number } {
    const labels: string[] = [];
    let next = -1;
    let limit = at;
    let i = at;
    let bytes = 0;
    for (;;) {
      const len = this.buf[i];
      if (len === undefined) throw new Error('dns_truncated');
      if (len === 0) return { labels, next: next < 0 ? i + 1 : next };
      if ((len & 0xc0) === 0xc0) {
        const to = this.u16(i) & 0x3fff;
        if (to >= limit) throw new Error('dns_pointer');
        if (next < 0) next = i + 2;
        limit = to;
        i = to;
        continue;
      }
      if (len > 63 || i + 1 + len > this.buf.length || (bytes += len + 1) > 255) throw new Error('dns_label');
      labels.push(new TextDecoder('utf-8', { fatal: true }).decode(this.buf.subarray(i + 1, i + 1 + len)));
      i += 1 + len;
    }
  }
}

const keyOf = (labels: readonly string[]) => labels.map((l) => l.toLowerCase()).join('\0');

/** The IPP services one answer packet announces; `sender` stands in when the packet brings no address of its own. */
export function parseAnnouncements(packet: Uint8Array, sender: string): AnnouncedService[] {
  if (packet.length < 12 || packet.length > MAX_DNS_PACKET_BYTES) throw new Error('dns_size');
  const r = new DnsReader(packet);
  if ((r.u16(2) & 0x8000) === 0) throw new Error('dns_not_an_answer');
  const records = r.u16(6) + r.u16(8) + r.u16(10);
  if (r.u16(4) > 16 || records > MAX_RECORDS) throw new Error('dns_records');
  let at = 12;
  for (let q = 0; q < r.u16(4); q++) at = r.name(at).next + 4;
  const instances = new Map<string, string>();
  const srv = new Map<string, { port: number; target: string }>();
  const path = new Map<string, string>();
  const addresses = new Map<string, string[]>();
  for (let n = 0; n < records; n++) {
    const owner = r.name(at);
    const type = r.u16(owner.next);
    const start = owner.next + 10;
    const end = start + r.u16(owner.next + 8);
    if (end > packet.length) throw new Error('dns_truncated');
    const key = keyOf(owner.labels);
    if (type === TYPE.PTR && key === keyOf(IPP_SERVICE)) {
      const { labels } = r.name(start);
      if (labels.length === IPP_SERVICE.length + 1 && keyOf(labels.slice(1)) === key) instances.set(keyOf(labels), labels[0]!);
    } else if (type === TYPE.SRV) {
      srv.set(key, { port: r.u16(start + 4), target: keyOf(r.name(start + 6).labels) });
    } else if (type === TYPE.A && end - start === 4) {
      const address = privateIpv4([...packet.subarray(start, end)].join('.'));
      if (address) addresses.set(key, [...(addresses.get(key) ?? []), address]);
    } else if (type === TYPE.TXT) {
      for (let i = start; i < end; i += 1 + packet[i]!) {
        const text = Buffer.from(packet.subarray(i + 1, Math.min(end, i + 1 + packet[i]!))).toString('latin1');
        if (/^rp=/i.test(text)) path.set(key, `/${text.slice(3).replace(/^\/+/, '')}`);
      }
    }
    at = end;
  }
  const from = privateIpv4(sender);
  return [...instances].flatMap(([key, instance]) => {
    const service = srv.get(key);
    const known = service ? (addresses.get(service.target) ?? []) : [];
    // A printer with two addresses is taken at the one it answered from: that one is reachable.
    const address = from && (known.length === 0 || known.includes(from)) ? from : known[0];
    const port = service?.port ?? 631;
    return address && port > 0 ? [{ instance, address, port, path: path.get(key) ?? '/ipp/print' }] : [];
  });
}
