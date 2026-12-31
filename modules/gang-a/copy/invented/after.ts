/** What happens in a store after the copy: ten presses on the screen, a call that ends unclear, and two notes by the terminal. */
import { storeRef as ref } from "../../contract/keys.ts";
import type { StoreAction } from "../../contract/effect/store.ts";
import { DEVICE, TEACHER } from "../derive.ts";
import type { Engine } from "../store.ts";
import { TEST } from "./sources.ts";

export const NEW_PUPIL = "p-cccccccccc", PRESSED = "2027-01-11T08:00:00Z", REASON = "He showed it on the board.";
export function goOn(store: Engine, pupil: string): void {
  const who = ref("student", pupil), teacher = ref("teacher", TEACHER), me = { teacher, device: "phone", tapped_at: PRESSED }, digest = "a".repeat(64);
  const decision = { ...me, proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false }, check = { expected: "It stays so.", check_on: "2027-02-01" };
  let n = 0;
  const send = (by: string, ...actions: StoreAction[]): void => {
    const r = store.batch({ request_id: `tap-${String(++n).padStart(4, "0")}`, actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, "", { agent: TEACHER, session: by });
    if (!r.ok) throw new Error(`${actions[r.item]?.action_type}: ${r.code} ${r.failed.join(",")} ${r.field ?? ""}`);
  };
  const act = (action_type: string, parameters: Record<string, unknown>): StoreAction => ({ action_type, parameters });
  const record = (day: string, progress: string): void => send("pc", act("write_record", { this: ref("lesson_record", `${pupil}|${day}`), student: who, lesson_on: day, progress, attendance: "Y", version: 1, written_at: PRESSED }));
  send("pc", act("judge_section", { this: ref("lesson_decision", "d-tap-section"), ...decision, ...check, choice: "open", reason: "Not yet.", section_state: ref("section_state", `${pupil}|ZZ05|12|3`), verdict: "open", since_on: "2027-01-11" }));
  send("phone", act("judge_item", { this: ref("lesson_decision", "d-tap-item"), ...decision, ...check, choice: "done", reason: REASON, attempt_item: ref("attempt_item", `lms:${TEST.similar}|3`), verdict: "done", solved_again: true }));
  record("2027-01-02", "- 4-1 밝은 별"); record("2027-01-08", "- 4-2 어두운 별"); record("2027-01-11", "# a heading by mistake\n- 4-2");
  send("pc", act("name_first", { this: ref("effect_gate", "daily_record"), kind: "daily_record", subject: pupil, teacher }));
  send("pc", act("approve_text", { this: ref("lesson_decision", "d-tap-text"), ...decision, choice: "save", kind: "daily_record", job: "daily_record", subject: pupil, student: who, day: "2027-01-08", recipient: "LMS", digest, base: "", content: "{}", uses: [], text: ref("text_version", "x-tap-text"), effect: ref("effect", "e-tap-text"), decisions: [], sittings: [] }));
  send("pc", act("register_student", { student: ref("student", NEW_PUPIL), slug: NEW_PUPIL, name: "Lyra 리라", status: "active" }));
  send("pc", act("open_reminder", { reminder: ref("reminder", "n-tap-remind"), student: who, text: "Ask about the ruler", provenance: "teacher_confirmed" }));
  send("pc", act("keep_step", { this: ref("lesson_step", "s-tap-step"), student: who, unit: ref("book_unit", "ZZ05|12"), step: "preview", done: true, on_day: "2027-01-11", ...me }));
  // The runner: its turn, the call, and an answer that says nothing.
  const effect = ref("effect", "e-tap-text");
  send("runner", act("take_turn", { effect })); send("runner", act("begin_effect", { effect, digest, base: "", plan_dir: "" })); send("runner", act("doubt_effect", { effect, reason: "timeout" }));
  send(DEVICE, act("write_lesson_note", { note: ref("lesson_note", `${pupil}|2027-01-11`), student: who, lesson_date: "2027-01-11", text: "Came late.", provenance: "teacher_confirmed" }));
  send(DEVICE, act("write_lesson_note", { note: ref("lesson_note", `${pupil}|2027-01-06`), student: who, lesson_date: "2027-01-06", text: "Written anew.", provenance: "teacher_confirmed" }));
}
