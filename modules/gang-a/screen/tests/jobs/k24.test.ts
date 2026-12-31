import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { PUPILS, TODAY } from "../../../contract/invented/class.ts";
import { addDays } from "../../../contract/rules.ts";
import { storeRef as ref } from "../../../contract/keys.ts";
import { model, press } from "../../jobs/model/daily-record.ts";
import { layoutOf } from "../../layout.ts";
import { drawer } from "../../views/rest.ts";
import { act, judged, Room, VEGA } from "./daily-record-day.ts";
import { all, text, until } from "./open.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

setDefaultTimeout(30_000);
let room: Room;
afterEach(async () => { await room?.close(); });

const LAYOUT = layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 });

test("K24-1d class overview reuses remindSlip/slips with two days to create, mend, and end a class notice; daily_record offers pale notices + calendar lines with Take all", async () => {
  const examDay = addDays(TODAY, 3);
  room = await new Room().open(
    act("set_calendar_day", { this: ref("calendar_day", `${examDay}|all`), day: examDay, kind: "exam", label: "월말평가" }),
  );
  await room.page();
  // Open class overview drawer
  room.desk.show({ is: "class" });
  const classDrawn = () => all(drawer(room.desk, LAYOUT));
  const classKey = (id: string) => classDrawn().find((n) => n.props["data-press"] === id);

  // Open the reused remind slip for the class
  const openBtn = classKey("remind:class");
  expect(openBtn).toBeDefined();
  openBtn!.props.press!();
  // First day starts at today (today allowed), last day starts at +14
  expect(room.desk.slipOf(null).due).toBe(TODAY);
  expect(room.desk.slipOf(null).until).toBe(addDays(TODAY, 14));
  // Type notice text and step last day back one day
  classDrawn().find((n) => n.props["data-field"] === "remind")!.props.input!("겨울방학 휴원 안내");
  classKey("remind:until_earlier:class")!.props.press!();
  expect(room.desk.slipOf(null).until).toBe(addDays(TODAY, 13));
  classKey("remind:parent_notice:class")!.props.press!();

  // Notice appears in class overview slips
  await until(() => (room.desk.board?.class_notices?.length ?? 0) === 1, "class notice on board", 5000);
  const noticeKey = room.desk.board!.class_notices![0]!.key;
  expect(text(classDrawn())).toContain("겨울방학 휴원 안내");

  // Mend the text from the class overview
  classKey(`remind:edit:${noticeKey}`)!.props.press!();
  classDrawn().find((n) => n.props["data-field"] === "remind")!.props.input!("겨울방학 휴원 안내 (수정)");
  classKey("remind:parent_notice:class")!.props.press!();
  await until(() => room.desk.board?.class_notices?.[0]?.text === "겨울방학 휴원 안내 (수정)", "mended text", 5000);

  // Open daily_record for Vega: class notice + calendar notices (exam + seeded closed day) stand pale, with "Take all"
  const t = await room.tool();
  const m0 = model(t.job);
  expect(m0.offered.notices.length).toBeGreaterThanOrEqual(2);
  expect(m0.offered.notices.some((n) => n.text === "겨울방학 휴원 안내 (수정)")).toBe(true);
  expect(m0.offered.notices.some((n) => n.text.includes(examDay) && n.text.includes("월말평가"))).toBe(true);
  expect(m0.offered.takeAllNoticesKey).not.toBeNull();
  // Nothing went into lessonMemo by itself
  expect(t.value("lessonMemo")).toBe("");

  // One press of "Take all" takes both class and calendar notices into lessonMemo
  expect(press(t.job, "notices:take_all")).toBe(true);
  await t.settled();
  expect(t.value("lessonMemo")).toContain("겨울방학 휴원 안내 (수정)");
  expect(t.value("lessonMemo")).toContain(examDay);
  expect(model(t.job).offered.takeAllNoticesKey).toBeNull();

  // Back to class overview: "Done" ends the class notice
  room.desk.show({ is: "class" });
  classKey(`reminded:${noticeKey}`)!.props.press!();
  await until(() => (room.desk.board?.class_notices?.length ?? 0) === 0, "class notice closed", 5000);
});

test("K24-2b pale carryover lines at progress: one press takes as-is, second key takes with 완료, never by itself, suppressed when today tells that section", async () => {
  const prevDay = addDays(TODAY, -3);
  const prevKey = `${VEGA}|${prevDay}`;
  room = await new Room().open(
    act("write_record", {
      this: ref("lesson_record", prevKey),
      student: ref("student", VEGA),
      lesson_on: prevDay,
      progress: "- Orrery 1-1, Step 2 진행 중\n- Orrery 1-1, Step 3 20쪽까지 진행\n- Orrery 1-1, 오답클리닉 이월",
      own_fields: ["progress"],
      version: 1,
      written_at: `${prevDay}T09:40:00Z`,
    }),
    act("approve_record", { this: ref("lesson_record", prevKey) }),
    act("settle_record", { this: ref("lesson_record", prevKey), state: "on_lms" }),
  );
  const t = await room.tool();
  // Never goes into progress by itself
  expect(t.value("progress")).toBe("");
  const m0 = model(t.job);
  const carryover = m0.offered.carryover;
  expect(carryover.map((x) => x.text)).toEqual([
    "- Orrery 1-1, Step 2 진행 중",
    "- Orrery 1-1, Step 3 20쪽까지 진행",
    "- Orrery 1-1, 오답클리닉 이월",
  ]);
  // One press takes it as it stands
  expect(press(t.job, carryover[0]!.press)).toBe(true);
  await t.settled();
  expect(t.value("progress")).toBe("- Orrery 1-1, Step 2 진행 중");
  // Second key beside it replaces 진행 중 with 완료
  expect(carryover[0]!.doneKey).not.toBeNull();
  expect(press(t.job, carryover[0]!.doneKey!.press)).toBe(true);
  await t.settled();
  expect(t.value("progress")).toBe("- Orrery 1-1, Step 2 완료");
  // Taking the third as-is appends it
  expect(press(t.job, carryover[2]!.press)).toBe(true);
  await t.settled();
  expect(t.value("progress")).toBe("- Orrery 1-1, Step 2 완료\n- Orrery 1-1, 오답클리닉 이월");
  // When today's own decisions tell Step 2 already, Step 2 진행 중 is no longer offered in a fresh record
  await room.close();
  room = await new Room().open(
    act("write_record", {
      this: ref("lesson_record", prevKey),
      student: ref("student", VEGA),
      lesson_on: prevDay,
      progress: "- Orrery 1-1, Step 2 진행 중\n- Orrery 1-1, Step 3 20쪽까지 진행",
      own_fields: ["progress"],
      version: 1,
      written_at: `${prevDay}T09:40:00Z`,
    }),
    act("approve_record", { this: ref("lesson_record", prevKey) }),
    act("settle_record", { this: ref("lesson_record", prevKey), state: "on_lms" }),
    ...judged("k24-s2", "ZZ01|12|2"),
  );
  const t2 = await room.tool();
  expect(model(t2.job).offered.carryover.map((x) => x.text)).toEqual(["- Orrery 1-1, Step 3 20쪽까지 진행"]);
});
