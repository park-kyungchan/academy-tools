/**
 * The page with the invented class, all in one file. Nobody in it exists and nothing goes out. `?job=<kind>` lets a job of the contract live
 * its whole life here from its own example, not only show it; `?bare` lets a proof walk each step itself.
 */
import { webDevice } from "../contract/device/web.ts";
import { JOBS } from "../contract/job/registry.ts";
import type { Desk } from "./desk.ts";
import { h, type Child } from "./dom.ts";
import { exampleOf, FACES } from "./faces.ts";
import starFace from "./invented/star-map/face.ts";
import { starMap } from "./invented/star-map/kind.ts";
import skyFace from "./invented/sky-sheet/face.ts";
import { skySheet } from "./invented/sky-sheet/kind.ts";
import board from "./invented/board.json";
import type { InventedBoard } from "./invented/make.ts";
import { Page } from "./page.ts";
import type { RoomModule } from "./kit/scene.ts";
import type { ReliefModule } from "./relief.ts";
import type { BoardRow } from "../contract/schema/functions.ts";
import { bringWords } from "./words.ts";
import { EVIDENCE, type EvidenceState } from "./transport/invented-evidence.ts";
import { asLongAsReal, crowded, dayWithout, InventedClass, lengthened, sixEvenings } from "./transport/invented.ts";

// Where the address cannot carry a question, the file itself does: `data-ask` of its first element.
const asked = new URLSearchParams(location.search || (document.documentElement.dataset["ask"] ?? "")), given = board as unknown as InventedBoard, morning = asked.has("long") ? lengthened(given) : given;
// `?today=sunday|closed|half|never`: a day when not everybody comes, or a service that does not answer.
const other = asked.get("today");
const from = other === "sunday" || other === "closed" || other === "half" ? dayWithout(morning, other) : asked.has("six") ? (asked.has("real") ? asLongAsReal(sixEvenings(asLongAsReal(morning))) : sixEvenings(morning)) : asked.has("full") ? crowded(morning, Number(asked.get("full")) || 200) : morning;
// `?six`: six pupils, each with another evening; with `&real` their names and those of the sections are as long as real ones. `?full=n`: six pupils with n items, for the load.
// `?paper`: a paper of one pupil waits to be printed; what has come out waits no more.
const paper: BoardRow | null = asked.has("paper") ? { part: "paper", student: "p-invented-3", key: "c-try", revision: "act-000100#9", about: "", label: "DailyTest 1.1", state: "chosen", kind: "daily_test", day: from.day, n: 2, text: "", early: 0, copied: 0, was: "" } : null;
if (paper) from.rows["1"].push(paper);
const service = new InventedClass(from, exampleOf, undefined, [starMap, skySheet, ...JOBS.filter((j) => asked.getAll("job").includes(j.id))]);
if (asked.get("look") !== "today") {
  const was = service.jobs.onStep;
  // As the store does it: what was read back waits no more, neither the paper nor the record.
  service.jobs.onStep = (l) => {
    was?.(l);
    if (l.state !== "confirmed") return;
    if (l.kind === "print" && paper) service.jobs.on.rows([{ ...paper, revision: "act-000100#10", state: "printed" }], []);
    const record = l.kind === "daily_record" ? page.desk.pupils().find((p) => p.key === l.subject)?.rest.find((r) => r.part === "record" && r.day === l.day) : undefined;
    if (record) service.jobs.on.rows([{ ...record, state: "on_lms" }], []);
  };
}
// `?evidence=<state>`: what stands beside the lines of a homework check, one name for each case (transport/invented-evidence.ts).
const wanted = asked.get("evidence");
if (wanted && Object.hasOwn(EVIDENCE, wanted)) service.evidence = wanted as EvidenceState;
const refused = asked.get("refuse"), answers = service.answer.bind(service);
if (refused) service.answer = (p) => (p.do === "set_day" && p.day === refused ? { is: "refused", tap: p.tap, code: "changed_since" } : answers(p));
if (other === "never") service.board = () => new Promise(() => {});
const waits = service.line, SLOW = 1500;

/** What can go wrong, as presses: a slow line, no line, another device that was first. */
function beside(desk: Desk): Child {
  if (asked.has("bare")) return null;
  const again = (f: () => void) => (): void => { f(); desk.changed(); };
  return h("details", { key: "try", class: "try" }, h("summary", null, desk.word("try_title")), h("p", null, desk.word("try_note")), h("div", { class: "pick" },
    h("button", { type: "button", "data-press": "try:slow", "aria-pressed": String(waits.slow > 0), press: again(() => service.setLine({ slow: waits.slow ? 0 : SLOW })) }, desk.word("try_slow")),
    h("button", { type: "button", "data-press": "try:away", "aria-pressed": String(waits.away), press: again(() => service.setLine({ away: !waits.away })) }, desk.word("try_away")),
    h("button", { type: "button", "data-press": "try:other", "aria-pressed": String(service.otherFirst), press: again(() => { service.otherFirst = !service.otherFirst; }) }, desk.word("try_other"))));
}

/** The 3D bench, and the bodies of the room, lie in this file as text and become a module only when the board stands. */
const embedded = async (id: string): Promise<unknown> => {
  const text = document.getElementById(id)?.textContent;
  if (!text || asked.has("drawn")) throw new Error(`no ${id}`);
  const url = URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
  try { return await import(url); } finally { URL.revokeObjectURL(url); }
};

// The invented job lives its life by itself, unless a proof walks it step by step.
service.jobs.pace = asked.has("bare") ? 0 : 900;
// Here a reading takes twelve seconds and not two minutes, and brings something, so that he sees each step of it.
Object.assign(service.reading, asked.has("bare") ? {} : { pace: 12_000, brings: 2 });
for (const kind of new Set(["cism" as const, ...JOBS.filter((j) => asked.getAll("job").includes(j.id)).flatMap((j) => j.effects.map((e) => e.kind))])) service.jobs.open(kind);
service.proposes = true;
bringWords([...FACES, starFace, skyFace]);
// The invented class lives in this file and needs no network: its line is cut by `service.setLine`, not by the computer it is shown on.
const look = asked.get("look"), device = { ...webDevice(), online: () => true };
const page = new Page({ root: document.getElementById("app")!, transport: service, device, relief: () => embedded("relief") as Promise<ReliefModule>, room: () => embedded("room") as Promise<RoomModule>, look: look === "bench" || look === "today" ? look : undefined, patient: asked.has("patient"), beside });
// The two samples of how a job is built hang here only for the proof that asks for one of them: they are no tools of his.
page.desk.faces = [...FACES, ...[starFace, skyFace].filter((f) => asked.getAll("job").includes(f.kind))];
Object.assign(globalThis, { gangA: { page, service } });
void page.open();
