/**
 * The page: draws the desk, listens to finger, mouse and keyboard, and lays the bench beneath the buttons. A press is
 * answered in the same turn from what is on the page; the picture follows when it can.
 */
import type { DevicePort } from "../contract/device/port.ts";
import { Aim, REST_MS, type Meant, type Point } from "./aim.ts";
import { bedAt, inkOn, partsAt, pupilColours } from "./colour.ts";
import { Desk } from "./desk.ts";
import { h, holdOf, keysOf, patch, pressOf, type Child, type Node0 } from "./dom.ts";
import { layoutOf, type Layout } from "./layout.ts";
import { findHeld, type Pupil } from "./model.ts";
import { Motion, type Solid } from "./motion.ts";
import type { Relief, ReliefModule } from "./relief.ts";
import type { Transport } from "./transport/port.ts";
import { deck } from "./views/deck.ts";
import { asideBar, head, overdueBar, tabs } from "./views/head.ts";
import { opening, waitsForBoard } from "./views/opening.ts";
import { goingMark, goingOut, leaving } from "./views/going.ts";
import { lane, tagOf } from "./views/lane.ts";
import { pupilPage } from "./views/pupil.ts";
import { outcome, toTell } from "./views/outcome.ts";
import { drawer, glance, list, question } from "./views/rest.ts";
import { asRoot, paintOf } from "./kit/colours.ts";
import { paceOf, restingRect } from "./kit/motion.ts";
import type { RoomModule } from "./kit/scene.ts";
import { Stage } from "./kit/stage.ts";
import { room } from "./room/room.ts";
import { round } from "./views/round.ts";
import { KEPT_BAND, keptBand } from "./views/kept.ts";
import { sealed } from "./kept-day.ts";

/** So long he presses a number to make it blank. */
const HOLD_MS = 420;
/** The bar for what was put aside; the bench gives up so much. */
const BAR_PX = 48;
/** The shutters of the messages that are about to go out, where no pupil's bed bears them. */
const STRIP_PX = 60;
/** A bench that needs longer than this for one picture is left to the drawn relief. */
const SLOW_PICTURE_MS = 45;

export interface PageOptions {
  root: HTMLElement; transport: Transport; device: DevicePort;
  /** Loads the 3D bench; the page is whole without it. */
  relief: () => Promise<ReliefModule>;
  /** Loads the bodies of the room, for the look `bench`; that page too is whole without them. */
  room?: () => Promise<RoomModule>;
  /** The look he asked for in the address; it is kept with his settings once they are read. */
  look?: "today" | "bench" | undefined;
  /** Keep the 3D bench however slow it is, for pictures and tests. */
  patient?: boolean;
  /** Something beside the board, for the page that tries the invented class. */
  beside?: (desk: Desk) => Child;
}

export class Page {
  readonly desk: Desk;
  readonly motion = new Motion();
  layout: Layout;
  /** For tests: how long the last presses took, from the press to the changed page. */
  readonly took: number[] = [];
  relief: Relief | null = null;
  #scene = -1;
  #drawn = false; #whom = "";
  #rects = new Map<string, DOMRect>(); #scrolled = 0;
  /** In a drawer: until when a key rests that has come to lie where he has just pressed another one. */
  readonly #until = new Map<string, number>();
  readonly #aim = new Aim();
  /** What is drawn now is the answer to his own press. */
  #answers = false;
  #shape = "";
  #awake: (() => void) | null = null;
  #queued = false;
  #inPress = false;
  #reliefAsked = false;
  #solids: Solid[] = [];
  /** The room, when his look is `bench`. */
  readonly stage: Stage;
  #look: "today" | "bench" | undefined; #inRoom = false;

  constructor(readonly o: PageOptions) {
    this.layout = layoutOf(o.device.shape(), { text_px: 18, parts_scale: 1, pupils: 3 });
    this.desk = new Desk(o.transport, o.device, () => this.#soon());
    const { root } = o;
    this.#look = o.look;
    this.stage = new Stage({ load: o.room ?? (() => Promise.reject(new Error("no room"))), patient: o.patient ?? false, turned: () => this.#soon() });
    root.addEventListener("pointerdown", (e) => { if (this.#inRoom) this.stage.press((e.target as Element).closest("[data-press]"), true); });
    for (const t of ["pointerup", "pointercancel"]) root.addEventListener(t, (e) => { if (this.#inRoom) this.stage.press((e.target as Element).closest?.("[data-press]") ?? null, false); });
    root.addEventListener("scroll", (e) => { if (this.#inRoom && (e.target as Element).classList?.contains("r-roll")) this.stage.rolled(); }, true);
    root.addEventListener("click", (e) => this.#click(e));
    root.addEventListener("scroll", () => this.#sight(), true);
    document.addEventListener("keydown", (e) => this.#key(e));
    this.#gesture();
    o.device.onShape(() => this.#soon());
    // The style sheet tells of night and of a wish for no movement by a transition of nothing (look.css, #tell).
    document.getElementById("tell")?.addEventListener("transitionend", () => { this.#colours(); this.#soon(); });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void this.#keepAwake(); else { this.desk.because(); this.desk.flushMoments(true); this.desk.keepBoard(true); } });
    // The line goes without a press or a word of the service: what rests on it, such as the button of a tool, says so at once.
    for (const e of ["offline", "online"]) addEventListener(e, () => this.#soon());
    // The letters come after the first drawing, and a key is as wide as its word: the bodies are laid anew under it, and what moved then has not moved under his finger.
    document.fonts?.addEventListener?.("loadingdone", () => { if (this.#inRoom) this.#soon(); });
    // Leaving the page flushes any judgement press waiting in its take-back moment (R92).
    for (const e of ["beforeunload", "pagehide"]) addEventListener(e, () => { this.desk.flushMoments(true); this.desk.keepBoard(true); });
    // A press that is not through would be lost with the page: the browser asks him first, where it can (a phone does not).
    addEventListener("beforeunload", (e) => { if (this.desk.unfinished) e.preventDefault(); });
    addEventListener("hashchange", () => { const a = location.hash.slice(2); if (a !== this.desk.address()) this.desk.goTo(a); });
  }
  async open(): Promise<void> { const place = location.hash.slice(2); this.render(); await this.desk.open(place); if (this.#look && this.desk.settings.look !== this.#look) this.desk.change({ look: this.#look }); this.#look = undefined; this.render(); void this.#keepAwake(); }

  async #keepAwake(): Promise<void> { this.#awake?.(); const w = await this.o.device.wake(); this.#awake = w.here ? w.release : null; }

  // ---- Drawing -------------------------------------------------------------------------------------------------

  #soon(): void {
    if (this.#inPress || this.#queued) { this.#queued = true; return; }
    this.#queued = true;
    requestAnimationFrame(() => { if (this.#queued) this.render(); });
  }
  /** Colours and sizes for the whole page. Written only when they change: every write here styles every element anew. */
  #root(name: string, value: string): void { if (this.#wrote.get(name) !== value) { this.#wrote.set(name, value); document.documentElement.style.setProperty(`--${name}`, value); } }
  readonly #wrote = new Map<string, string>();
  #css(name: string): string { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  get still(): "full" | "little" | "none" { return this.#css("--still") === "1" || (this.#inRoom && this.stage.still) ? "none" : this.desk.settings.motion; }

  #colours(): Map<string, string> {
    const d = this.desk, night = this.#css("--night") === "1", parts = partsAt(night, d.settings);
    // Without a lesson today both parts lie on the page, each pupil in the colour of the bench.
    const of = new Map((d.stands === "no_lesson" ? [d.pupilsIn(1), d.pupilsIn(2)] : [d.pupils()]).flatMap((all) => [...pupilColours(all.map((p) => p.key), d.settings.pupil_colours)]));
    for (const [k, v] of Object.entries(parts)) { this.#root(k, v); this.#root(`on-${k}`, inkOn(v)); }
    const beds = new Map([...of].map(([k, c]) => [k, bedAt(night, c)]));
    for (const [k, c] of beds) { this.#root(`c-${k}`, c); this.#root(`on-c-${k}`, inkOn(c)); }
    if ((this.#look ?? d.settings.look) === "bench") for (const [k, v] of Object.entries(asRoot(paintOf(d.settings, night)))) this.#root(k, v);
    return beds;
  }
  /** The look of today takes its colours from the style sheet again. */
  #leaveRoom(): void { this.#inRoom = false; this.stage.leave(); for (const k of Object.keys(asRoot(paintOf(this.desk.settings, false)))) { this.#wrote.delete(k); document.documentElement.style.removeProperty(`--${k}`); } delete document.documentElement.dataset["look"]; }
  #enterRoom(): void { this.#inRoom = true; document.documentElement.dataset["look"] = "bench"; this.relief?.drop(); this.relief = null; this.motion.draw = null; this.#reliefAsked = false; }

  render(): void {
    this.#queued = false;
    if (this.desk.mayReload) { location.reload(); return; }
    const d = this.desk, all = d.pupils(), bar = asideBar(d), late = overdueBar(d), shape = this.o.device.shape(), out = goingOut(d), strips = out.length === 0 || (shape.width >= 900 && !d.at.pupil && d.settings.scene !== "flat") ? 0 : shape.width < 700 ? out.length : 1, less = BAR_PX * [bar, late].filter(Boolean).length + strips * STRIP_PX + (d.keptAt ? KEPT_BAND : 0), l = (this.layout = layoutOf(less ? { ...shape, height: shape.height - less } : shape, { text_px: d.settings.text_px, parts_scale: d.settings.parts_scale, pupils: all.length }));
    d.kind = l.mode === "bench" || l.width >= 700 ? "pc" : "phone";
    d.resized();
    const stands = d.stands, opens = stands === "no_lesson" && !d.at.pupil;
    const inRoom = (this.#look ?? d.settings.look) === "bench" && all.length > 0 && !opens && stands !== "waiting" && l.mode !== "glance";
    if (this.#inRoom && !inRoom) this.#leaveRoom(); else if (inRoom && !this.#inRoom) this.#enterRoom();
    const beds = this.#colours(), colour = (k: string): string => beds.get(k) ?? "";
    if (document.documentElement.dataset["motion"] !== this.still) document.documentElement.dataset["motion"] = this.still;
    // Even the same language written again styles the whole page anew.
    if (document.documentElement.lang !== d.settings.language) document.documentElement.lang = d.settings.language;
    for (const [k, v] of Object.entries({ text: l.text, head: l.head, deck: l.deck, lane: l.lane, key: l.key, rise: l.rise, lip: l.lip, week: l.week, "big-key": l.bigKey, "big-rise": l.bigRise, "big-week": l.bigWeek, notch: notch(l.week), "big-notch": notch(l.bigWeek) })) this.#root(k, `${v}px`);

    const one = d.pupil(), flat = d.settings.scene === "flat", moved = this.#scene !== d.scene, wide = l.mode === "bench" && !d.at.pupil;
    let body: Child;
    if (stands === "waiting") body = waitsForBoard(d);
    else if (opens) body = opening(d, l, colour);
    else if (!all.length) body = h("p", { key: "part-empty", class: "getting", role: "status" }, d.away() || d.word("no_lesson_in_part", { n: d.part }));
    else if (wide) body = flat ? list(d, all) : this.#lanes(all, l, colour);
    else if (!one) body = h("section", { key: "pupil-gone", class: "getting pupil-gone", role: "status" }, h("p", null, d.word("pupil_left_part")), h("div", { class: "slip-keys" }, all.map((p) => h("button", { key: p.key, type: "button", class: "yellow key", "data-press": `pupil:${p.key}`, press: () => d.goPupil(p.key) }, h("span", { class: "face" }, p.name)))));
    else if (l.mode === "glance") body = glance(d, one, colour(one.key));
    else if (flat) body = list(d, [one]);
    else body = pupilPage(d, one, l, colour(one.key));
    const asking = d.asking().filter((a) => wide || flat || !one || findHeld([one], a.object) !== null), ask = asking.find((a) => a.object === d.hand) ?? asking[0], said = d.sheet ? undefined : toTell(d);

    const shown = inRoom ? room(d, this.layout, shape.height - (parseFloat(this.#css("--bar")) || 0), colour, beds, this.#css("--night") === "1") : null;
    // Over the kept board every key is off, whichever view drew it.
    const lay = (nodes: Child[]): void => patch(this.o.root, d.keptAt ? sealed(nodes, d) : nodes);
    if (shown) lay([h("canvas", { key: "room", class: "r-canvas", "aria-hidden": "true" }), ...shown.nodes, this.o.beside?.(d)]);
    else lay([
      head(d, l), keptBand(d), l.mode !== "glance" && bar, l.mode !== "glance" && late,
      all.length > 0 && !opens && l.width < 700 && l.mode !== "glance" && tabs(d, beds),
      l.mode !== "glance" && !(wide && !flat) && leaving(d, out),
      h("main", { key: "main", class: opens ? "scene opens" : `scene ${l.mode} ${flat ? "flat" : wide ? "wide" : "single"}` }, h("canvas", { key: "relief", "aria-hidden": "true" }), body, ask && l.mode !== "glance" && question(d, ask.object, ask.own), said && outcome(d, said)),
      l.mode !== "glance" && all.length > 0 && !opens && deck(d, l), round(d, l), drawer(d, l), this.o.beside?.(d),
    ]);
    const dialog = this.o.root.querySelector("dialog");
    if (dialog && !dialog.open) { dialog.showModal(); ((d.kind === "pc" ? dialog.querySelector<HTMLElement>("[data-first]") : null) ?? dialog.querySelector<HTMLElement>(".inside[tabindex]"))?.focus({ preventScroll: true }); dialog.oncancel = (e) => { e.preventDefault(); d.show(null); }; }

    // The key he pressed may be gone with what it did: then the next one has the keyboard, never the page behind the drawer. Where he types figures it is the sheet, so that Enter pressed twice is one press.
    if (dialog?.open && !dialog.contains(document.activeElement)) ((dialog.querySelector("[data-keys]") ? null : dialog.querySelector<HTMLElement>('.foot .key:not([aria-disabled]):not([data-press^="stand:leave_"])')) ?? dialog.querySelector<HTMLElement>(".inside[tabindex]") ?? dialog.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });

    if (moved) this.o.root.querySelector("main")!.scrollTop = 0;
    // Another scene is another place too: he chose to go there, so nothing there has slid under his finger.
    const kind = this.o.root.querySelector("main")!.className;
    this.#place(moved || !this.#drawn, all.length > 0 && !opens, this.#answers && (moved || kind !== this.#shape));
    this.#scene = d.scene; this.#shape = kind;
    const address = `#/${d.address()}`;
    if (location.hash !== address && (location.hash || address !== "#/1")) history[moved && this.#drawn ? "pushState" : "replaceState"](null, "", address);
    // For whom the tool works must be in sight in the row of names; once, or his own scrolling would be fought.
    const whom = this.o.root.querySelector<HTMLElement>('.r-whom [aria-pressed="true"]'), names = whom?.parentElement, now = whom?.dataset["press"] ?? "";
    if (whom && names && now !== this.#whom && names.scrollWidth > names.clientWidth) names.scrollLeft = whom.offsetLeft - names.offsetLeft - (names.clientWidth - whom.offsetWidth) / 2;
    this.#whom = now;
    if (shown) { const canvas = this.o.root.querySelector<HTMLCanvasElement>("canvas.r-canvas")!; this.#drawn = true; if (flat) this.stage.leave(); else { this.stage.lay({ root: this.o.root, canvas, paint: paintOf(d.settings, this.#css("--night") === "1"), night: this.#css("--night") === "1", pace: paceOf(this.still), place: shown.place, view: this.o.device.shape() }); this.stage.ask(); } }
    else if (all.length) { this.#drawn = true; if (!opens && !flat && l.mode !== "glance") this.#askRelief(); }
  }

  /** A press changes one pupil; the lanes of the others are handed over as they were drawn. */
  #lanes(all: readonly Pupil[], l: Layout, colour: (k: string) => string): Node0[] {
    const d = this.desk, hangs = all.map((x) => tagOf(d, x)), out = goingOut(d), trays = out.length > 0 || hangs.some((x) => x !== null), held = d.held()?.pupil.key, same = JSON.stringify([l, d.settings, d.hidden, trays]);
    return all.map((p, i) => {
      const from = JSON.stringify([p, hangs[i], goingMark(out, p.key), held === p.key && d.hand, [...d.marks], d.present === p.key, colour(p.key)]) + same, was = this.#lane.get(p.key);
      if (was?.from === from) return was.node;
      const node = lane(d, p, l, colour(p.key), trays);
      this.#lane.set(p.key, { from, node });
      return node;
    });
  }
  readonly #lane = new Map<string, { from: string; node: Node0 }>();

  /** Measures what was drawn: where the plates are, where each ball has to lie, and what has moved under his finger. */
  #place(moved: boolean, ready: boolean, went: boolean): void {
    const root = this.o.root, main = root.querySelector<HTMLElement>("main")!, l = this.layout, now = performance.now();
    const rects = new Map<string, DOMRect>();
    const inDrawer = new Set<string>(), own = new Set<string>(), quicks = new Map<string, number>(), hit = this.#hit && now - this.#hit.at < REST_MS ? this.#hit : null;
    for (const e of root.querySelectorAll<HTMLElement>("main [data-press], .tabs [data-press], .drawer [data-press]")) { const id = e.dataset["press"]!; rects.set(id, this.#inRoom ? resting(e) : e.getBoundingClientRect()); if (e.closest(".drawer")) inDrawer.add(id); if (e.dataset["rests"]) own.add(id); if (e.dataset["rest"]) quicks.set(id, Number(e.dataset["rest"])); }
    // What he scrolled himself has not moved under his finger.
    const before = this.#scrolled, up = before - main.scrollTop; this.#scrolled = main.scrollTop;
    let slid = false;
    if (this.#drawn) for (const [id, r] of rects) {
      const was = this.#rects.get(id);
      if (was && Math.abs(was.x - r.x) <= 5 && (Math.abs(was.y - r.y) <= 5 || Math.abs(was.y + up - r.y) <= 5)) continue;
      // On the page itself `aim.ts` tells from the press what it was meant for.
      if (!inDrawer.has(id)) { slid = true; continue; }
      // In a drawer nothing holds back a press (R2 of jobs.md), but for a key that has come to lie where he has just pressed another one.
      // `data-rests`: the tool itself holds that key back, and shows it: it would look ready here and yet take no press.
      if (own.has(id)) continue;
      // A key may ask for a shorter rest from that press on (`data-rest`): where he goes fast, only the second half of a double tap is held back.
      const quick = hit && inDrawer.has(id) ? quicks.get(id) : undefined;
      if (hit && hit.id !== id && r.left < hit.r.right && r.right > hit.r.left && r.top < hit.r.bottom && r.bottom > hit.r.top) this.#until.set(id, quick !== undefined ? hit.at + quick : now + REST_MS);
    }
    if (went) this.#aim.went(); else if (slid) this.#aim.slid(new Map([...this.#rects].filter(([id]) => !inDrawer.has(id))), before, now);
    this.#rects = rects;

    this.#solids = [...main.querySelectorAll<HTMLElement>("[data-solid]")].map((el): Solid => {
      const is = el.dataset["solid"] as Solid["is"], id = el.dataset["id"]!;
      if (is === "plate") return { id, el, is, to: Number(el.dataset["weeks"]) * (el.classList.contains("whole") ? 7 : el.classList.contains("big") ? l.bigWeek : l.week) };
      if (is === "ball") return { id, el, is, to: ballAt(el) };
      if (is === "peg") pegAt(el);
      return { id, el, is, to: 0 };
    });
    // The drawn shadow falls on the face of a neighbour only where that one stands lower; 3D knows this by itself.
    let left: { to: number; at: DOMRect } | null = null;
    for (const s of this.#solids) {
      const at = s.is === "plate" ? rects.get(s.id) : undefined;
      if (!at) continue;
      const lit = left && Math.abs(left.at.bottom - at.bottom) < 4 && s.to < left.to - 1 ? "0" : "2";
      if (s.el.style.getPropertyValue("--lit") !== lit) s.el.style.setProperty("--lit", lit);
      left = { to: s.to, at };
    }
    this.motion.set(this.#solids, { amount: this.still, jump: moved && this.#drawn, rises: ready && !this.#drawn });
    // The slip above the keys must not lie over the plate that it speaks of.
    const slip = root.querySelector(".deck .slip"), spoken = slip && this.desk.hand && main.querySelector(`.stage [data-object="${CSS.escape(this.desk.hand)}"]`);
    if (spoken) { const over = spoken.getBoundingClientRect().bottom + 6 - slip.getBoundingClientRect().top; if (over > 0) main.scrollTop += over; }
    const card = main.querySelector<HTMLElement>(".ask:not(.said)");
    if (card) this.#beside(card, main);
    this.#sight();
    this.relief?.measure(main, this.#solids);
    if (this.relief && this.#css("--night")) this.motion.wake();
  }
  #hit: { id: string; at: number; r: DOMRect } | null = null;
  /** Which blocks of the open tool have been in sight (contract R49): told whenever something is drawn, scrolled or resized. */
  #sight(): void {
    const s = this.desk.sheet, inside = s?.is === "job" ? this.o.root.querySelector<HTMLElement>(".tool-drawer .inside") : null;
    if (s?.is !== "job" || !inside || !s.job.shown) return;
    const box = inside.getBoundingClientRect(), seen: number[] = [];
    if (box.height < 1) return;
    for (const b of inside.querySelectorAll<HTMLElement>("[data-n]")) { const r = b.getBoundingClientRect(); if (r.bottom <= box.bottom + 2 && r.bottom > box.top) seen.push(Number(b.dataset["n"])); }
    // In the room a part of the tool stands on the machine beside the sheet, and is read there.
    if (this.#inRoom) for (const b of this.o.root.querySelectorAll<HTMLElement>(".near .r-engine [data-n]")) { const r = b.getBoundingClientRect(); if (r.height > 0 && r.top >= 0 && r.bottom <= this.o.device.shape().height + 2) seen.push(Number(b.dataset["n"])); }
    // A face with a drawing of its own numbers nothing: there the end of the roll is the end.
    if (inside.scrollTop + inside.clientHeight >= inside.scrollHeight - 4) seen.push(s.job.shown.view.pages.reduce((n, p) => n + p.blocks.length, 0) - 1);
    s.job.saw(seen);
    inside.classList.toggle("more", inside.scrollTop + inside.clientHeight < inside.scrollHeight - 4);
  }
  /** The question hangs on its plate: below it, or above where there is no room, and never over the plate. */
  #beside(card: HTMLElement, main: HTMLElement): void {
    const plate = main.querySelector<HTMLElement>(`[data-object="${CSS.escape(card.dataset["at"]!)}"]`), box = main.getBoundingClientRect(), c = card.getBoundingClientRect();
    const p = plate?.getBoundingClientRect() ?? new DOMRect(box.x + 12, box.y + 40, 60, 0);
    const x = Math.max(8, Math.min(box.width - c.width - 8, p.x - box.x + p.width / 2 - 40)), below = p.bottom - box.y + 12, fits = below + c.height < box.height - 4;
    const y = fits ? below : Math.max(4, p.y - box.y - this.layout.rise - c.height - 12);
    card.style.setProperty("left", `${x}px`); card.style.setProperty("top", `${y + main.scrollTop}px`);
    card.style.setProperty("--tip", `${Math.max(14, Math.min(c.width - 26, p.x - box.x + p.width / 2 - x - 8))}px`);
    card.classList.toggle("above", !fits);
  }

  // ---- The 3D bench ----------------------------------------------------------------------------------------------

  /** Asked for once, when the board stands and the page has nothing else to do. */
  #askRelief(): void {
    if (this.#reliefAsked) return;
    this.#reliefAsked = true;
    const idle = (globalThis as { requestIdleCallback?: (f: () => void, o: { timeout: number }) => void }).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 300));
    idle(() => { void this.o.relief().then((m) => this.#lay(m)).catch(() => { /* the drawn relief stays */ }); }, { timeout: 2000 });
  }
  #lay(m: ReliefModule): void {
    const main = this.o.root.querySelector<HTMLElement>("main")!;
    let slow = -1; // the first picture also builds the programs of the graphics, so it does not count
    const relief = m.makeRelief(main.querySelector("canvas")!, (ms) => {
      slow = ms > SLOW_PICTURE_MS ? slow + 1 : 0;
      if (slow > 3 && !this.o.patient) { this.motion.draw = null; this.relief = null; this.o.root.querySelector("main")!.classList.remove("solid"); relief?.drop(); }
    }, this.o.patient ?? false);
    if (!relief) return;
    this.relief = relief;
    relief.measure(main, this.#solids);
    this.motion.draw = (rise, resting) => {
      if (this.desk.settings.scene === "flat" || this.layout.mode === "glance") return;
      relief.draw(rise, resting, slow > 0);
      main.classList.add("solid");
    };
    this.motion.wake();
  }

  // ---- Finger, mouse, keyboard ---------------------------------------------------------------------------------------

  /** Runs a press and draws at once, in the same turn. */
  #do(f: () => void): void {
    const t = performance.now();
    this.#inPress = true;
    this.motion.opened();
    try { f(); } finally { this.#inPress = false; }
    this.#answers = true;
    try { if (this.#queued) this.render(); } finally { this.#answers = false; }
    this.took.push(performance.now() - t);
    if (this.took.length > 500) this.took.shift();
  }
  #click(e: Event): void {
    const m = e as MouseEvent, under = (e.target as Element).closest("[data-press]"), now = performance.now();
    // Only a finger or a mouse has a place; the keyboard and a script name the key itself.
    const point = m.detail > 0 ? { x: m.clientX, y: m.clientY } : null;
    let meant: Meant = this.#aim.meant(under && { id: under.getAttribute("data-press") ?? "", box: under.getBoundingClientRect() }, point, this.o.root.querySelector("main")?.scrollTop ?? 0, now);
    // What moves behind an open drawer lay never under his finger: there a press counts as it is (R2 of jobs.md).
    if (meant.is === "slid" && under?.closest(".drawer")) meant = { is: "press", id: under.getAttribute("data-press") ?? "" };
    if (meant.is === "nothing" || meant.is === "second") return;
    const el = meant.is === "slid" ? null : under?.getAttribute("data-press") === meant.id ? under : [...this.o.root.querySelectorAll("[data-press]")].find((x) => x.getAttribute("data-press") === meant.id), go = el && pressOf(el);
    // Never lost without a word: he reads it above the keys, and the next press is his again.
    if (meant.is === "slid" || !el) { this.desk.line = { word: "moved_press_again" }; this.desk.touch(); return; }
    if (!go || (this.#until.get(meant.id) ?? 0) > now) return;
    if (this.desk.line?.word === "moved_press_again") this.desk.line = null;
    this.#pressed(el, point);
    this.#do(go);
  }
  #pressed(el: Element, point: Point | null): void {
    const id = el.getAttribute("data-press") ?? "", at = performance.now(), r = el.getBoundingClientRect();
    this.#hit = { id, at, r }; this.#aim.took(id, r, point, at);
  }
  #key(e: KeyboardEvent): void {
    const d = this.desk, field = (e.target as Element).closest("input, textarea");
    if (e.ctrlKey && e.code === "KeyZ" && !field) { e.preventDefault(); if (!e.repeat) this.#do(() => d.takeBack()); return; }
    // In an open tool: its main button, also out of the text he types. It obeys the same reasons for being off.
    if (e.ctrlKey && e.key === "Enter" && d.sheet?.is === "job") { e.preventDefault(); const main = this.o.root.querySelector<HTMLElement>(".foot .main"); if (main && !e.repeat) main.click(); return; }
    // Enter in a field that names its key presses that key, never what lies elsewhere.
    const enters = e.key === "Enter" && !e.isComposing ? field?.getAttribute("data-enter") : null, go = enters ? [...this.o.root.querySelectorAll("[data-press]")].find((x) => x.getAttribute("data-press") === enters) : undefined, press = go && pressOf(go);
    if (press) { e.preventDefault(); if (!e.repeat) this.#do(press); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || field) return;
    // Enter held down is one press everywhere: the key that has the keyboard next was not chosen by him.
    if (e.key === "Enter" && e.repeat) { e.preventDefault(); return; }
    // In a drawer the pad of numbers takes figures and letters; everything else stays with the browser.
    if (d.sheet) {
      const pad = this.o.root.querySelector(".drawer [data-keys]"), take = pad && keysOf(pad), focused = document.activeElement?.getAttribute("data-number") ?? "";
      const key = /^(Digit|Numpad)[0-9]$/.test(e.code) ? e.code.slice(-1) : e.code === "Space" ? " " : e.code === "KeyB" ? "B" : ["Backspace", "Tab"].includes(e.code) ? e.code : e.key === "Enter" ? "Enter" : "";
      let took = false;
      if (take && key && !e.repeat) this.#do(() => { took = take(key, focused); });
      // A key held down is one press; and a drawer closes by Escape, by the pointer, or by ✕ when Tab has just led there, never by a space or Enter left over from his work in it.
      const presses = key === " " || key === "Enter", shut = document.activeElement?.closest(".shut") ?? null;
      if (took || (take && presses && e.repeat) || (shut && presses && !this.#tabbed)) e.preventDefault();
      this.#tabbed = e.code === "Tab";
      return;
    }
    if (/^(Digit|Numpad)[0-9]$/.test(e.code)) { this.#do(() => d.type(e.code.slice(-1))); return; }
    // By the place of the key, so that a Korean keyboard gives the same letters.
    const letter = e.code.startsWith("Key") ? e.code.slice(3) : "", key = letter && d.keys().find((k) => k.letter === letter);
    if (key) { if (!e.repeat) this.#do(() => d.press(key)); return; }
    if (letter === "H") { if (!e.repeat) this.#do(() => d.hide()); return; }
    if (letter === "L") { this.#do(() => d.change({ scene: d.settings.scene === "flat" ? "3d" : "flat" })); return; }
    if (e.code === "Backspace") { e.preventDefault(); if (!e.repeat) this.#do(() => d.takeBack()); return; }
    if (e.code === "Escape") { this.#do(() => { if (!d.drop()) d.out(); }); return; }
    if (e.code === "PageDown" || e.code === "PageUp") { e.preventDefault(); this.#do(() => d.nextPupil(e.code === "PageDown" ? 1 : -1)); return; }
    if (e.code.startsWith("Arrow")) this.#arrow(e);
  }
  /** The last key in a drawer was Tab: what has the keyboard now was chosen by him. */
  #tabbed = false;
  /** Arrows go to the next press in that direction, across the whole page. */
  #arrow(e: KeyboardEvent): void {
    const [dx, dy] = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const)[e.code as "ArrowLeft"] ?? [0, 0];
    const at = document.activeElement?.closest("[data-press]")?.getBoundingClientRect() ?? this.o.root.querySelector("main [data-press]")?.getBoundingClientRect();
    if (!at) return;
    let best: HTMLElement | null = null, near = Infinity;
    for (const el of this.o.root.querySelectorAll<HTMLElement>("[data-press]")) {
      if (el === document.activeElement) continue;
      const r = el.getBoundingClientRect(), x = r.x + r.width / 2 - at.x - at.width / 2, y = r.y + r.height / 2 - at.y - at.height / 2, along = x * dx + y * dy, across = Math.abs(x * dy) + Math.abs(y * dx);
      if (along > 6 && along + across * 2.6 < near) { near = along + across * 2.6; best = el; }
    }
    if (best) { e.preventDefault(); best.focus(); }
  }
  /** Drawing the head bar down like a blind hides the names; drawing it again shows them. On a narrow page a sweep changes the pupil. */
  #gesture(): void {
    let from: { x: number; y: number; head: boolean; id: number } | null = null, done = false, held: ReturnType<typeof setTimeout> | undefined;
    const root = this.o.root;
    root.addEventListener("pointerdown", (e) => { from = { x: e.clientX, y: e.clientY, head: (e.target as Element).closest(".head") !== null, id: e.pointerId }; done = false;
      const el = (e.target as Element).closest("[data-press]"), hold = el && holdOf(el);
      this.#aim.down(el?.getAttribute("data-press") ?? "", from, performance.now());
      clearTimeout(held);
      if (hold && e.button === 0) held = setTimeout(() => { if (!from) return; done = true; this.#do(hold); this.#pressed(el!, from); }, HOLD_MS);
    });
    // A finger that moves scrolls; a long press opens no menu of the browser over a number.
    root.addEventListener("pointercancel", () => { clearTimeout(held); from = null; this.#aim.lost(); });
    root.addEventListener("contextmenu", (e) => { const el = (e.target as Element).closest("[data-press]"); if (el && holdOf(el)) e.preventDefault(); });
    // Where a drawer is laid out anew when its field loses the keyboard (`data-keeps-field`), the press would land beside its key: there the field gives the keyboard away only after the press.
    const leaves = (e: Event): HTMLElement | null => { const key = (e.target as Element).closest<HTMLElement>("[data-press]"); return key && document.activeElement?.localName === "textarea" && key.closest("dialog")?.querySelector("[data-keeps-field]") ? key : null; };
    root.addEventListener("mousedown", (e) => { if (leaves(e)) e.preventDefault(); });
    root.addEventListener("click", (e) => { const key = leaves(e), field = document.activeElement as HTMLElement; if (key) setTimeout(() => { if (key.isConnected) key.focus({ preventScroll: true }); if (document.activeElement === field) field.blur(); }); });
    root.addEventListener("pointermove", (e) => {
      if (!from || done || e.pointerId !== from.id) return;
      const x = e.clientX - from.x, y = e.clientY - from.y;
      if (Math.abs(x) > 8 || Math.abs(y) > 8) clearTimeout(held);
      if (from.head && y > 70 && this.desk.settings.hide_by.includes("gesture")) { done = true; this.#do(() => this.desk.hide()); }
    });
    root.addEventListener("pointerup", (e) => {
      clearTimeout(held);
      if (from && !done && !from.head && e.pointerType === "touch" && this.layout.width < 700 && !this.desk.sheet) {
        const x = e.clientX - from.x;
        if (Math.abs(x) > 70 && Math.abs(e.clientY - from.y) < 40) { done = true; this.#do(() => this.desk.nextPupil(x < 0 ? 1 : -1)); }
      }
      from = null;
    });
    // A gesture that began on a button is not a press of it.
    root.addEventListener("click", (e) => { if (done) { done = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  }
}

/** In the room a thing on its way counts as arrived: its place is where the page has laid it. */
const resting = (e: HTMLElement): DOMRect => { const r = restingRect(e); return new DOMRect(r.x, r.y, r.w, r.h); };
/** A line for every week, or for every second one where they would run together. */
const notch = (week: number): number => (week < 4 ? week * 2 : week);
/** The peg that holds the ball: it stands where the first open plate begins. */
function pegAt(peg: HTMLElement): void {
  const way = peg.parentElement!, stop = way.querySelector(".stop .group.stop") ?? way.querySelector(".stop");
  // Written only when it changes: a write between two measures makes the browser lay out the page once more.
  const write = (el: HTMLElement, name: string, v: string): void => { if (el.style.getPropertyValue(name) !== v) el.style.setProperty(name, v); };
  if (stop) write(peg, "left", `${stop.getBoundingClientRect().x - way.getBoundingClientRect().x - 4}px`);
  // The ball lies in front, where the title stands: the title begins behind the peg, not under the ball.
  for (const cell of way.querySelectorAll<HTMLElement>(".cell.open")) {
    const lip = cell.querySelector<HTMLElement>(".lip"), past = stop?.parentElement?.parentElement === cell ? stop.getBoundingClientRect().x - cell.getBoundingClientRect().x : 0;
    if (lip) write(lip, "--past", `${past}px`);
  }
}
/** The ball lies before the first plate that stands up; on a level way it has run to its end. */
function ballAt(ball: HTMLElement): number {
  const way = ball.parentElement!, box = way.getBoundingClientRect(), stop = way.querySelector(".stop .group.stop") ?? way.querySelector(".stop"), size = ball.offsetWidth;
  if (stop) return stop.getBoundingClientRect().x - box.x - size - 4;
  const last = [...way.querySelectorAll(".cell")].at(-1)?.getBoundingClientRect();
  return last ? last.right - box.x - size : 0;
}
