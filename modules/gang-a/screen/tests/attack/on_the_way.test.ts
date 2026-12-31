/**
 * Attack d — on_the_way (R72 to R74).
 * Ten real-lesson harm scenarios over the real Service + Jobs + Runner + MemoryStore + fake edu-ops (and Desk).
 */
import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { BYTES, bytesIn } from "../../../contract/bounds.ts";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { itemKey, PUPILS, TODAY } from "../../../contract/invented/class.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { noteKey, paperKey } from "../../../contract/keys.ts";
import type { Board, BookUnit, PressAnswer, Settings } from "../../../contract/messages/api.ts";
import { jobAnswer } from "../../../contract/messages/api.ts";
import type { Press } from "../../../contract/messages/press.ts";
import { Both, JUDGED } from "../../../runner/tests/both.ts";
import { LOGIN, ORIGIN } from "../../../service/tests/house.ts";
import { Desk } from "../../desk.ts";
import { model as otwModel } from "../../jobs/model/on-the-way.ts";
import type { Transport } from "../../transport/port.ts";

const houses: Both[] = [];
const desks: Desk[] = [];

afterEach(async () => {
  for (const d of desks.splice(0)) d.close();
  for (const h of houses.splice(0)) await h.close();
  sweep();
});

async function openHouse(): Promise<Both> {
  const b = new Both();
  houses.push(b);
  return await b.open();
}

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
/** Valid PNG magic header + distinct payload bytes so service/photos.ts accepts the image. */
const png = (...tail: number[]): Uint8Array<ArrayBuffer> => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...tail]);

async function putPhoto(b: Both, digest: string, bytes: Uint8Array): Promise<Response> {
  return await fetch(`http://gang-a/api/photo/${digest}`, {
    unix: b.settings.socket,
    method: "PUT",
    headers: { "tailscale-user-login": LOGIN, origin: ORIGIN },
    body: bytes,
  } as RequestInit);
}

function transportOf(b: Both, line: { on: boolean } = { on: true }): Transport {
  const check = () => { if (!line.on) throw new Error("offline"); };
  return {
    board: async (part) => { check(); return (await (await b.ask(`/api/board?day=${TODAY}&part=${part}`)).json()) as Board; },
    book: async (edition) => { check(); return ((await (await b.ask(`/api/book/${encodeURIComponent(edition)}`)).json()) as { units: BookUnit[] }).units; },
    press: async (p) => { check(); return (await (await b.ask("/api/press", p)).json()) as PressAnswer; },
    outbox: async (taps) => { check(); return ((await (await b.ask("/api/outbox", { taps })).json()) as { answers: PressAnswer[] }).answers; },
    aside: async (tap, then) => { check(); return ((await (await b.ask("/api/aside", { tap, then })).json()) as { aside: never[] }).aside; },
    putPhoto: async (digest, file) => { check(); await putPhoto(b, digest, new Uint8Array(await file.arrayBuffer())); },
    photo: (digest) => `/api/photo/${digest}`,
    here: async () => { check(); await b.ask("/api/health"); },
    events: () => () => {},
    job: async (kind, ask) => {
      check();
      const answer = jobAnswer.parse(await (await b.ask(`/api/job/${kind}`, ask)).json());
      return { view: answer.view, example: false, answer };
    },
    read: async (student, again) => { check(); await b.ask("/api/read", { student, again }); },
    card: (item) => `/api/card/${encodeURIComponent(item)}`,
    page: (digest, n) => `/api/page/${digest}/${n}`,
    settings: async () => { check(); return (await (await b.ask("/api/settings")).json()) as Settings; },
    keepSettings: async (s) => {
      check();
      await fetch("http://gang-a/api/settings", {
        unix: b.settings.socket,
        method: "PUT",
        headers: { "tailscale-user-login": LOGIN, origin: ORIGIN },
        body: JSON.stringify(s),
      } as RequestInit);
    },
  };
}

test("R74 talk without pupil, marked sheet without pupil, and contents photo without book are each refused while thought and other photo pass", async () => {
  const b = await openHouse();
  const bytes = png(1, 2, 3, 4);
  const digest = sha256(bytes);
  expect((await putPhoto(b, digest, bytes)).status).toBeLessThan(300);

  expect(await b.press({
    do: "keep_note",
    tap: "atk-ow1-talk-nop",
    kind: "talk",
    way: "spoken",
    text: "Talked in the hallway",
  })).toMatchObject({ is: "refused", code: "talk_needs_pupil" });

  expect(await b.press({
    do: "keep_photo",
    tap: "atk-ow1-sht-nop1",
    kind: "marked_sheet",
    digest,
  }, [`photo:${digest}`])).toMatchObject({ is: "refused", code: "sheet_needs_pupil" });

  expect(await b.press({
    do: "keep_photo",
    tap: "atk-ow1-toc-nob1",
    kind: "contents_page",
    digest,
  }, [`photo:${digest}`])).toMatchObject({ is: "refused", code: "contents_need_book" });

  expect(await b.press({
    do: "keep_note",
    tap: "atk-ow1-thought1",
    kind: "thought",
    way: "typed",
    text: "Bring extra graph paper",
  })).toMatchObject({ is: "kept" });

  expect(await b.press({
    do: "keep_photo",
    tap: "atk-ow1-other-01",
    kind: "other",
    digest,
  }, [`photo:${digest}`])).toMatchObject({ is: "kept" });
});

test("R74 keep_photo when bytes were never uploaded is refused file_missing and stores no phantom photo", async () => {
  const b = await openHouse();
  const missingDigest = "f".repeat(64);
  const res = await b.press({
    do: "keep_photo",
    tap: "atk-ow2-missing1",
    student: PUPILS.mira.key,
    kind: "marked_sheet",
    digest: missingDigest,
  }, [`photo:${missingDigest}`]);
  expect(res).toMatchObject({ is: "refused", code: "file_missing" });
  expect(b.store.m.get("photo", missingDigest)).toBeNull();
});

test("R73 R23 same photo sent again with identical metadata succeeds cleanly, but reassigning same digest to another pupil returns changed_since", async () => {
  const b = await openHouse();
  const bytes = png(10, 20, 30, 40);
  const digest = sha256(bytes);
  expect((await putPhoto(b, digest, bytes)).status).toBeLessThan(300);

  expect(await b.press({
    do: "keep_photo",
    tap: "atk-ow3-mira-001",
    student: PUPILS.mira.key,
    kind: "marked_sheet",
    digest,
  }, [`photo:${digest}`])).toMatchObject({ is: "kept" });

  expect(await b.press({
    do: "mark_read",
    tap: "atk-ow3-read-001",
    what: "photo",
    key: digest,
  }, [`photo:${digest}`])).toMatchObject({ is: "kept" });
  expect(b.store.m.get("photo", digest)?.props["seen"]).toBe(true);

  expect(await b.press({
    do: "keep_photo",
    tap: "atk-ow3-again-01",
    saw: { [`photo:${digest}`]: "" },
    student: PUPILS.mira.key,
    kind: "marked_sheet",
    digest,
  })).toMatchObject({ is: "kept" });
  expect(b.store.m.get("photo", digest)?.props["seen"]).toBe(false);

  const cross = await b.press({
    do: "keep_photo",
    tap: "atk-ow3-vega-001",
    saw: { [`photo:${digest}`]: "" },
    student: PUPILS.vega.key,
    kind: "marked_sheet",
    digest,
  });
  expect(cross).toMatchObject({ is: "question", code: "changed_since" });
  expect((b.store.m.get("photo", digest)?.props["student"] as { native_key: string }).native_key).toBe(PUPILS.mira.key);
});

test("R74 slip in the book keeps unit for a pupil with a book, and stores inside cover (no unit) for a pupil without a book", async () => {
  const b = await openHouse();
  expect(await b.press({
    do: "take_in",
    tap: "atk-ow4-nobook-p",
    name: "Lyra 리라",
    class_label: "Part 1",
    part: 1,
    weekdays: ["mon", "wed"],
    from_on: TODAY,
  })).toMatchObject({ is: "kept" });
  const lyra = (b.store.m.fn("sql_students", {}) as { key: string; name: string }[]).find((s) => s.name === "Lyra 리라")!;

  expect(await b.press({
    do: "keep_note",
    tap: "atk-ow4-lyra-tlk",
    student: lyra.key,
    kind: "talk",
    way: "spoken",
    text: "First day orientation talk",
  })).toMatchObject({ is: "kept" });
  const lyraNote = b.store.m.get("field_note", noteKey("atk-ow4-lyra-tlk"))!;
  expect(lyraNote.props["unit"]).toBeUndefined();

  expect(await b.press({
    do: "keep_note",
    tap: "atk-ow4-mira-tlk",
    student: PUPILS.mira.key,
    kind: "talk",
    way: "spoken",
    text: "Struggled with word problem step",
    unit: "ZZ01|12",
  })).toMatchObject({ is: "kept" });
  const unread = b.store.m.fn("sql_unread", {}) as { key: string; unit_key: string; student: string }[];
  expect(unread.find((u) => u.key === noteKey("atk-ow4-mira-tlk"))?.unit_key).toBe("ZZ01|12");
  expect(unread.find((u) => u.key === noteKey("atk-ow4-lyra-tlk"))?.unit_key).toBe("");
});

test("R74 unread list shows known book/unit title for another pupil's slip instead of saying 'Not known', and mark_read clears only that slip", async () => {
  const b = await openHouse();
  // Deneb has book ZZ02 ("Lantern 1-1") with unit ZZ02|10 ("Review"), which Mira does NOT have.
  const tocBytes = png(55, 66, 77);
  const tocDigest = sha256(tocBytes);
  expect((await putPhoto(b, tocDigest, tocBytes)).status).toBeLessThan(300);

  expect(await b.press({
    do: "keep_photo",
    tap: "atk-ow5-den-toc1",
    kind: "contents_page",
    edition: "ZZ02",
    digest: tocDigest,
  }, [`photo:${tocDigest}`])).toMatchObject({ is: "kept" });

  expect(await b.press({
    do: "keep_note",
    tap: "atk-ow5-den-tlk1",
    student: PUPILS.deneb.key,
    kind: "talk",
    way: "typed",
    text: "Deneb finished review chapter",
    unit: "ZZ02|10",
  })).toMatchObject({ is: "kept" });

  // Mark Mira's seeded note read -> Deneb's slips stay unread.
  expect(await b.press({
    do: "mark_read",
    tap: "atk-ow5-read-mra",
    what: "field_note",
    key: "n-invented-1",
  }, ["field_note:n-invented-1"])).toMatchObject({ is: "kept" });

  // Open on_the_way while Mira is active: Deneb's known ZZ02 book and ZZ02|10 unit must NOT be told as unknown (null)!
  const v = await b.view("on_the_way", { student: PUPILS.mira.key, day: TODAY });
  const unread = (v.content as { unread: { key: string; unit_title: string | null; edition_label: string | null }[] }).unread;
  expect(unread.some((u) => u.key === "n-invented-1")).toBe(false);
  const denebNote = unread.find((u) => u.key === noteKey("atk-ow5-den-tlk1"));
  const denebToc = unread.find((u) => u.key === tocDigest);
  expect(denebNote?.unit_title).toBe("Review");
  expect(denebToc?.edition_label).toBe("Lantern 1-1");
});

test("R72 R67 Korean note at exact 12,000-byte UTF-8 bound fits, 12,003 bytes and whitespace-only text are refused", async () => {
  const b = await openHouse();
  const ko = (n: number) => "한".repeat(n);
  expect(bytesIn(ko(4000))).toBe(BYTES.field);
  expect(bytesIn(ko(4001))).toBe(12003);

  expect(await b.press({
    do: "keep_note",
    tap: "atk-ow6-ko-exact",
    student: PUPILS.mira.key,
    kind: "talk",
    way: "typed",
    text: ko(4000),
  })).toMatchObject({ is: "kept" });

  const overRes = await b.ask("/api/press", {
    do: "keep_note",
    tap: "atk-ow6-ko-over1",
    at: b.utc,
    device: "phone",
    saw: {},
    student: PUPILS.mira.key,
    kind: "talk",
    way: "typed",
    text: ko(4001),
  });
  expect(overRes.status).toBeGreaterThanOrEqual(400);

  // Whitespace-only note must be refused text_empty (never stored as a blank unread slip on the board).
  const blankRes = await b.press({
    do: "keep_note",
    tap: "atk-ow6-blank-01",
    student: PUPILS.mira.key,
    kind: "talk",
    way: "typed",
    text: "   ",
  });
  expect(blankRes).toMatchObject({ is: "refused", code: "text_empty" });
});

test("R72 R56 offline talks captured on phone before Seoul midnight sync after midnight preserving device='phone' and original tapped_at", async () => {
  const b = await openHouse();
  const tapTimeBeforeMidnight = "2027-01-11T09:00:00Z";
  b.now = Date.parse("2027-01-11T16:00:00Z");

  const res = (await (await b.ask("/api/outbox", {
    taps: [
      {
        do: "keep_note",
        tap: "atk-ow7-off-0001",
        at: tapTimeBeforeMidnight,
        device: "phone",
        saw: {},
        student: PUPILS.mira.key,
        kind: "talk",
        way: "spoken",
        text: "Spoken on the bus at 18:00",
      },
      {
        do: "keep_note",
        tap: "atk-ow7-off-0002",
        at: "2027-01-11T09:05:00Z",
        device: "phone",
        saw: {},
        kind: "thought",
        way: "typed",
        text: "Idea at 18:05",
      },
    ],
  })).json()) as { answers: PressAnswer[] };

  expect(res.answers.map((a) => a.is)).toEqual(["kept", "kept"]);
  const n1 = b.store.m.get("field_note", noteKey("atk-ow7-off-0001"))!;
  expect(n1.props["device"]).toBe("phone");
  expect(n1.props["noted_at"]).toBe(tapTimeBeforeMidnight);
});

test("R73 R24 offline photo via Desk outbox uploads bytes via PUT /api/photo before keep_photo and GET returns exact bytes", async () => {
  const b = await openHouse();
  const line = { on: true };
  const payload = png(42, 99, 101);
  const digest = sha256(payload);
  const device = madeUpDevice({ line });
  const desk = new Desk(transportOf(b, line), device, () => {}, () => b.now);
  desks.push(desk);
  await desk.open();

  line.on = false;
  await device.files.keep(digest, new Blob([payload]));
  desk.give({
    do: "keep_photo",
    tap: "atk-ow8-photo-01",
    at: b.utc,
    device: "phone",
    saw: { [`photo:${digest}`]: "" },
    student: PUPILS.mira.key,
    kind: "marked_sheet",
    digest,
  } as Press);
  await Bun.sleep(50);
  expect(desk.outbox.waiting.length).toBe(1);
  expect(b.store.m.get("photo", digest)).toBeNull();

  line.on = true;
  desk.outbox.line = true;
  desk.outbox.wake();
  await b.until("outbox drained after reconnect", () => desk.outbox.waiting.length === 0 && b.store.m.get("photo", digest) !== null);
  expect(desk.outbox.waiting.length).toBe(0);

  const fetched = await b.ask(`/api/photo/${digest}`);
  expect(fetched.status).toBe(200);
  expect(new Uint8Array(await fetched.arrayBuffer())).toEqual(payload);
});

test("R72 R92 two rapid presses on Talk: same tap is idempotent, two distinct rapid talks both save in order without blocking", async () => {
  const b = await openHouse();
  const p1 = {
    do: "keep_note",
    tap: "atk-ow9-rapid-01",
    student: PUPILS.mira.key,
    kind: "talk",
    way: "spoken",
    text: "First rapid talk",
  };
  const [a1, a2] = await Promise.all([b.press(p1), b.press(p1)]);
  expect([a1.is, a2.is]).toEqual(["kept", "kept"]);

  const a3 = await b.press({
    do: "keep_note",
    tap: "atk-ow9-rapid-02",
    student: PUPILS.mira.key,
    kind: "talk",
    way: "typed",
    text: "Second rapid talk right after",
  });
  expect(a3).toMatchObject({ is: "kept" });

  const miraNotes = b.store.m.keys("field_note")
    .map((k) => b.store.m.get("field_note", k)!)
    .filter((n) => (n.props["student"] as { native_key?: string } | undefined)?.native_key === PUPILS.mira.key);
  expect(miraNotes.filter((n) => n.props["text"] === "First rapid talk")).toHaveLength(1);
  expect(miraNotes.filter((n) => n.props["text"] === "Second rapid talk right after")).toHaveLength(1);
});

test("R73 R35 marked-sheet photo pad must NOT offer unprinted 'chosen' papers that were never given to the pupil", async () => {
  const b = await openHouse();
  // Create a clinic paper that is ONLY chosen (NOT printed, NOT on Drive!).
  expect(await b.press({
    do: "choose_clinic",
    tap: "atk-ow10-chosen1",
    decided: JUDGED,
    student: PUPILS.mira.key,
    kind: "similar_items",
    occasion: "book_or_lesson",
    title: "Never Printed Clinic",
    sources: [],
    section: "ZZ01|12|1",
    items: [itemKey(1), itemKey(2), itemKey(3)],
    types: [],
    dropped: [],
    on: TODAY,
  })).toMatchObject({ is: "kept" });
  const chosenKey = paperKey("atk-ow10-chosen1");

  // Also check device without mic/camera & OCR off on Desk model.
  const device = madeUpDevice({ without: ["voice", "photo"] });
  const desk = new Desk(transportOf(b), device, () => {}, () => b.now);
  desks.push(desk);
  await desk.open();
  const job = (await desk.openJob("on_the_way", PUPILS.mira.key, { student: PUPILS.mira.key, day: TODAY }))!;
  expect(otwModel(job).ocrKey.off).toBe("not_here");

  // Unprinted 'chosen' paper must NOT appear in on_the_way's markable papers list!
  const v = await b.view("on_the_way", { student: PUPILS.mira.key, day: TODAY });
  const papers = (v.content as { papers: { key: string }[] }).papers;
  expect(papers.some((p) => p.key === chosenKey)).toBe(false);
});
