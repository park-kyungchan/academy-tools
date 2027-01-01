/** Days and times in words, the same wherever the room says when something was. */
import type { Desk } from "./door.ts";

const inWords = (desk: Desk, day: string, o: Intl.DateTimeFormatOptions): string => { const at = Date.parse(`${day}T00:00:00Z`); return Number.isNaN(at) ? day : new Intl.DateTimeFormat(desk.settings.language === "ko" ? "ko-KR" : "en-GB", { ...o, timeZone: "UTC" }).format(at); };
export const weekday = (desk: Desk, day: string): string => inWords(desk, day, { weekday: "short" });
export const date = (desk: Desk, day: string): string => inWords(desk, day, { month: "short", day: "numeric" });
/** Put together here, so that no browser sets a comma or a gap of its own. */
export const dayOf = (desk: Desk, day: string): string => (desk.settings.language === "ko" ? `${date(desk, day)}(${weekday(desk, day)})` : `${weekday(desk, day)} ${date(desk, day)}`);
/** The time of a reading as the clock of the lesson has it; its day too when that is another one. */
export function timeOf(desk: Desk, utc: string): string {
  const at = Date.parse(utc);
  if (Number.isNaN(at)) return desk.word("not_known");
  const here = new Date(at + 9 * 36e5).toISOString(), day = here.slice(0, 10);
  return day === desk.board?.day ? here.slice(11, 16) : `${dayOf(desk, day)} ${here.slice(11, 16)}`;
}
