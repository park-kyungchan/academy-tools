/** The drawer of colours: eight palettes, every part alone, the pupils' own; below them the other settings. The room behind it changes while he chooses. */
import { type Child, h, hardToRead, key, mended, type Node0, type Paint, paintOf, PALETTES, ROOM_PARTS, word } from "../kit.ts";
import { type Desk, lookDrawer, pupilColours, type Settings, settings as form } from "./door.ts";

export function colours(desk: Desk, night: boolean, narrow: boolean): Node0 {
  const s = desk.settings, paint = paintOf(s, night), hard = hardToRead(paint), all = desk.pupils(), of = pupilColours(all.map((p) => p.key), s.pupil_colours), w = (c: string): string => desk.word(c);
  const keep = (p: Paint): void => desk.change(night ? { room_night: p } : { room_day: p }), pick = (id: string, name: string, value: string, set: (v: string) => void): Node0 => h("label", { key: id, class: "r-colour" }, h("input", { type: "color", value, input: set, "aria-label": name }), h("span", null, name));
  const chosen = PALETTES.find((x) => ROOM_PARTS.every((k) => x.paint[k] === paint[k]));
  return h("dialog", { key: "drawer:look", class: "drawer look r-colours", "aria-label": w("room.palettes") },
    h("div", { key: "top", class: "top" }, h("h2", null, w("room.palettes"), h("small", null, w(night ? "room.night" : "room.day"))), word("close", () => desk.show(null), { class: "r-out" }, w("close"))),
    h("div", { key: "inside", class: "inside" },
      h("div", { key: "palettes", class: "r-palettes" }, PALETTES.map((x) => word(`palette:${x.word}`, () => keep(x.paint), { pressed: x === chosen, class: "r-palette" }, h("span", { class: "r-swatch", "aria-hidden": "true", css: { "--a": x.paint.wall, "--b": x.paint.desk, "--d": x.paint.touch, "--e": x.paint.printer, "--f": x.paint.bad, "--g": x.paint.bench } }, h("i", null), h("i", null), h("i", null), h("i", null), h("i", null)), h("span", null, w(x.word))))),
      hard.length > 0 && h("div", { key: "hard", class: "r-hard", role: "status" }, hard.map((g) => h("p", { key: g.ink + g.on }, desk.word("room.hard", { ink: w(`part.${g.ink}`), on: w(`part.${g.on}`) }))), key({ id: "mend", press: () => keep(mended(paint)) }, w("room.mend"))),
      h("fieldset", { key: "parts" }, h("legend", null, w("room.single")), h("div", { class: "r-parts-of" }, ROOM_PARTS.map((k) => pick(k, w(`part.${k}`), paint[k], (v) => keep({ ...paint, [k]: v }))))),
      h("fieldset", { key: "pupils" }, h("legend", null, w("pupil_colours")), h("div", { class: "r-parts-of" }, all.map((p) => pick(p.key, p.name, of.get(p.key)!, (v) => desk.change({ pupil_colours: { ...s.pupil_colours, [p.key]: v } }))))),
      word("first-colours", () => desk.change({ ...(night ? { room_night: undefined } : { room_day: undefined }), pupil_colours: form.parse({}).pupil_colours } as Partial<Settings>), { class: "r-plain" }, w("room.first")),
      h("div", { key: "rest", class: "r-rest" }, others(desk, narrow)), word("look:today", () => { desk.show(null); desk.change({ look: "today" }); }, { class: "r-plain" }, w("room.look_today"))));
}
/** The settings that both looks have; the colours of the other look have no place here. */
const others = (desk: Desk, narrow: boolean): Child => (lookDrawer(desk, narrow) as Child[]).filter((x) => { const k = x !== null && typeof x === "object" && !Array.isArray(x) ? x.props.key : ""; return !["pupil_colours", "part_colours", "first", "room"].includes(k ?? ""); });
