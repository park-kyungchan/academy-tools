/**
 * The door to what the room shows: facts and presses of the desk, and the few small views it still shares with the other look.
 * No other file of the room looks outside; when the parts without a view move to another directory, only this file changes.
 */
// ---- Facts, rules and presses ----
export { settings, type Doubt, type Settings } from "../../contract/messages/api.ts";
export type { Evidence, EvidenceFilm, EvidenceSitting, EvidenceUnit } from "../../contract/rules/evidence.ts";
export { inkOn, pupilColours } from "../colour.ts";
export type { Desk } from "../desk.ts";
export { compared, lostList, roll, toolSays, waitingFor, type Face } from "../frame.ts";
export type { OpenJob } from "../job.ts";
export type { Layout } from "../layout.ts";
export { BEFORE, beforeOf, hasBefore, sectionDays, wayOf, weeksUp, type Held, type Item, type Pupil, type Section, type Unit } from "../model.ts";
export { standOf, type Stand } from "../stand.ts";
export { model as recordOf, type DailyRecordModel, type RecordFieldModel, type RecordNeed, type RecordOfferedLine } from "../jobs/model/daily-record.ts";
// ---- Lent by the present look, until each is drawn on the kit ----
export { absent } from "../views/absent.ts";
export { foot } from "../views/foot.ts";
export { goingOut, leaving, unsent } from "../views/going.ts";
export { KEPT_BAND, keptBand } from "../views/kept.ts";
export { asideBar, counter, GA, hideButton, overdueBar, tabs } from "../views/head.ts";
export { tagOf } from "../views/lane.ts";
export { outcome, toTell } from "../views/outcome.ts";
export { MARK, told } from "../views/plate.ts";
export { left, results } from "../views/pupil.ts";
export { readingLine } from "../views/reading.ts";
export { remindSlip, slips } from "../views/remind.ts";
export { drawer, list, lookDrawer, question } from "../views/rest.ts";
export { offerSlip, whySlip } from "../views/why.ts";
