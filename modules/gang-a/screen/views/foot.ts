/**
 * The foot of an open tool: the rail on which the steel ball of the board runs from his press to what was read back, the state in words,
 * and every key there is. Nothing of it moves while he reads above; the main button lies at the same place in every tool.
 */
import { h, type Child, type Node0 } from "../dom.ts";
import type { OpenJob } from "../job.ts";
import type { Stand, StandKey } from "../stand.ts";
import { icon } from "./plate.ts";
import { whySlip } from "./why.ts";

const LONG = ["run.start", "run.kept", "run.turn", "run.way", "run.back"] as const;
/** What the ball bears besides its place, so that no state is told by colour or by movement alone. */
const SIGN: Readonly<Record<Stand["ball"], string>> = { rests: "", rolls: "", asks: "?", fell: "!", gap: "", done: "M5 13l4 4L19 7" };

function rail(job: OpenJob, s: Stand): Node0 {
  const { desk } = job, names: readonly string[] = job.face.gates?.(job) ?? ((job.face.effects?.length ?? 0) > 0 ? LONG : LONG.slice(0, 2)), at = Math.min(s.at, names.length), done = s.ball === "done" ? names.length : at;
  return h("div", { key: "run", class: names.length > 2 ? `course ${s.ball}` : `course short ${s.ball}`, css: { "--at": at, "--of": names.length }, "aria-hidden": "true" },
    h("i", { class: "rail" }), s.ball === "gap" && h("i", { class: "missing" }),
    names.map((n, i) => h("span", { key: n, class: i < done ? "station past" : "station", css: { "--i": i + 1 } }, h("i", null), h("small", null, desk.word(n)))),
    h("b", { key: "ball", class: "steel" }, SIGN[s.ball].length > 1 ? icon(SIGN[s.ball]) : SIGN[s.ball]), h("i", { key: "latch", class: s.ball === "done" ? "latch shut" : "latch" }));
}
export function bar(n: number, of: number): Node0 { return h("i", { class: "bar", css: { "--part": of > 0 ? Math.min(1, n / of) : 0 }, "aria-hidden": "true" }); }
/** How far a long thing is, by the name the service gives it. */
export function going(job: OpenJob, name: string): Child {
  const p = job.desk.progress.get(name);
  return p && h("span", { key: "going", class: "going" }, bar(p.n, p.of), `${job.desk.word(p.word)} ${p.n} / ${p.of}`);
}

export interface StandKeyFill { id: string; text: string; go: () => void; off?: string; offText?: string; plain?: boolean }
/** A reason that the state above says already does not stand on the key again; whoever hears the page is told it there too. */
const button = (job: OpenJob, k: StandKey | StandKeyFill, main = false, said = false, still = false): Node0 => {
  const offLabel = "offText" in k && k.offText ? k.offText : k.off ? job.desk.word(k.off) : "";
  return h("button", { key: k.id, type: "button", "aria-label": k.off ? `${k.text}. ${offLabel}` : undefined, class: k.plain ? "plain key" : main ? "yellow key main" : "yellow key", "data-press": main ? `does:${k.id}` : `stand:${k.id}`, "aria-disabled": k.off || still ? "true" : undefined, press: () => { if (still) job.face.rests?.(job, true); else if (!k.off) k.go(); } },
    h("span", { class: "face" }, h("span", null, k.text), k.off && !said && h("small", null, offLabel)));
};

export function foot(job: OpenJob, s: Stand): Node0 {
  const { desk } = job, w = (code: string): string => desk.word(code), coded = s.code !== undefined && (s.ball === "fell" || s.ball === "asks"), open = coded && job.typed.get("details") === "yes", l = job.line, field = desk.settings.button_places["verdict"] ?? "middle", still = job.face.rests?.(job) ?? false;
  // While he is asked what really happened, or the answer was lost, that alone is asked.
  const rests = job.face.off?.(job) ?? "";
  const saveNote = job.face.saveNote?.(job) ?? "";
  const mains = (["happened", "sheets", "stop_printer"].includes(s.is) || s.code === "answer_lost" || job.face.out?.(job) ? [] : job.shown?.view.presses ?? []).map((p): StandKeyFill => {
    const off = job.off(p);
    const offText = off && typeof rests === "object" && rests.code === off ? desk.word(off, rests.fill) : undefined;
    // Pressed in vain, the key itself says that it wants him once more.
    const text = desk.word(p.word, p.fill);
    return { id: p.word, text: s.is === "stopped" && job.face.keeps ? desk.word("again_key", { what: text }) : text, go: () => job.press(p), ...(off ? { off } : {}), ...(offText ? { offText } : {}) };
  });
  // He goes on where his thumb lies: only while every press of the tool rests, and nothing is asked.
  const then = mains.length > 0 && mains.every((k) => k.off) ? job.face.onward?.(job, s) ?? null : null, keys = then && s.is === "confirmed" ? s.keys.filter((k) => k.id !== "next" && k.id !== "close") : s.keys;
  // "Nothing pressed yet" is said of a key that lies here. Where there is none, all keys lie on the sheet, and he may just have pressed one of those.
  const hand = (job.shown || job.face.bare) && job.face.hand?.(job), says = s.is === "idle" && s.says === w("nothing_pressed") && !hand && mains.length + s.keys.length === 0 ? "" : s.says;
  // What the state says already need not stand on the button as well.
  const said = new Set([s.says, ...s.also]);
  const forEffect = job.typed.get("number_for"), sameEffect = !forEffect || forEffect === l?.effect;
  const numberVal = sameEffect ? (job.typed.get("number") ?? "") : "", noNumber = sameEffect && job.typed.get("no_number") === "yes";
  return h("footer", { key: "foot", class: `foot s-${s.is}`, "data-stand": s.is, "data-place": field },
    job.tap !== "" && whySlip(desk, job.tap, job.said && job.face.whom?.(job, job.said.press as unknown as Record<string, unknown>)),
    rail(job, s),
    h("div", { key: "says", class: "state", role: "status", "aria-live": "polite" }, h("p", null, h("b", null, job.face.says?.(job, s.is) ?? says), s.also.map((x) => h("span", null, x)), l && going(job, l.effect), open && s.code && h("code", null, s.code)),
      coded && h("button", { key: "details", type: "button", class: "quiet", "data-press": "details", "aria-expanded": String(open), press: () => { job.typed.set("details", open ? "" : "yes"); desk.touch(); } }, w("details"))),
    s.number && h("div", { key: "number", class: "there-number" }, h("label", null, h("span", null, w("number_there")), h("input", { type: "text", inputmode: "numeric", autocomplete: "off", maxlength: 32, value: numberVal, input: (v) => { job.typed.set("number", v); if (l) job.typed.set("number_for", l.effect); job.typed.delete("no_number"); desk.touch(); } })),
      s.number === "or_none" && h("button", { type: "button", class: "plain", "data-press": "no-number", "aria-pressed": String(noNumber), press: () => { job.typed.set("no_number", noNumber ? "" : "yes"); if (l) job.typed.set("number_for", l.effect); desk.touch(); } }, w("no_number_there"))),
    (keys.length > 0 || mains.length > 0) && h("div", { key: "keys", class: "foot-keys" },
      keys.length > 0 && h("div", { key: "stand", class: keys.length > 5 ? "of-stand fan" : "of-stand" }, keys.map((k) => button(job, k, false, k.off !== undefined && said.has(w(k.off)), still))),
      h("div", { key: "main", class: "of-main" }, then ? [then.note && h("small", { key: "then-note", class: "save-note" }, then.note),
        h("button", { key: then.id, type: "button", class: "yellow key main then", "data-press": then.id, press: then.go }, h("span", { class: "face" }, h("span", null, then.text)))] : [saveNote && h("small", { key: "save-note", class: "save-note" }, saveNote), mains.map((k) => button(job, k, true, k.off !== undefined && said.has(k.offText ?? w(k.off)), still))])),
    hand);
}
