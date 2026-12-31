/**
 * As much of a browser as `page.ts` asks for, so that a test presses the real page by finger: elements, the few selectors that the page uses,
 * and events. Nothing is laid out: the test says where each key lies.
 */
export interface Where { x: number; y: number; w: number; h: number }
interface Listener { type: string; fn: (e: never) => void; capture: boolean }
const rect = (b: Where | undefined) => { const { x, y, w, h } = b ?? { x: -1, y: -1, w: 0, h: 0 }; return { x, y, width: w, height: h, left: x, top: y, right: x + w, bottom: y + h }; };

type Test = (e: Small) => boolean;
/** One step of a selector, such as `.key:not([aria-disabled])[data-press^="x"]`. */
function step(s: string): Test {
  const tests: Test[] = [];
  let rest = s;
  while (rest) {
    const m = /^(?::not\((.+?)\)(?=$|[.:[])|\[([\w-]+)(?:(\^)?="((?:[^"\\]|\\.)*)")?\]|\.([\w-]+)|([a-z][\w-]*))/.exec(rest);
    if (!m) throw new Error(`no such selector here: ${s}`);
    rest = rest.slice(m[0].length);
    const [, not, name, begins, value, cls, tag] = m;
    if (not) { const t = step(not); tests.push((e) => !t(e)); }
    else if (name) { const want = value?.replace(/\\(.)/g, "$1"); tests.push((e) => { const v = e.getAttribute(name); return v !== null && (want === undefined || (begins ? v.startsWith(want) : v === want)); }); }
    else if (cls) tests.push((e) => e.classList.contains(cls));
    else tests.push((e) => e.localName === tag);
  }
  return (e) => tests.every((t) => t(e));
}
const known = new Map<string, Test[][]>();
function fits(e: Small, selector: string): boolean {
  let all = known.get(selector);
  if (!all) known.set(selector, (all = selector.split(/,\s*/).map((one) => one.trim().split(/\s+(?![^[]*\])/).map(step))));
  return all.some((steps) => {
    if (!steps.at(-1)!(e)) return false;
    let at: Small | null = e.parentElement;
    for (let i = steps.length - 2; i >= 0; i--) { while (at && !steps[i]!(at)) at = at.parentElement; if (!at) return false; at = at.parentElement; }
    return true;
  });
}

export class Small {
  readonly nodeType: number = 1;
  readonly childNodes: (Small | { nodeType: 3; nodeValue: string; parentElement: Small | null; remove(): void })[] = [];
  parentElement: Small | null = null;
  readonly #attributes = new Map<string, string>(); readonly #css = new Map<string, string>(); readonly listeners: Listener[] = [];
  scrollTop = 0; readonly offsetWidth = 0; readonly clientHeight = 0; readonly scrollHeight = 0; open = false; oncancel: unknown = null;
  constructor(readonly localName: string, readonly page: SmallPage) {}
  readonly style = { setProperty: (k: string, v: string): void => void this.#css.set(k, v), getPropertyValue: (k: string): string => this.#css.get(k) ?? "", removeProperty: (k: string): void => void this.#css.delete(k) };
  readonly dataset = new Proxy({} as Record<string, string | undefined>, {
    get: (_, k) => this.getAttribute(`data-${String(k).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`) ?? undefined,
    set: (_, k, v) => { this.setAttribute(`data-${String(k)}`, String(v)); return true; },
  });
  readonly classList = {
    list: (): string[] => (this.getAttribute("class") ?? "").split(/\s+/).filter(Boolean),
    contains: (c: string): boolean => this.classList.list().includes(c),
    add: (c: string): void => { if (!this.classList.contains(c)) this.setAttribute("class", [...this.classList.list(), c].join(" ")); },
    remove: (c: string): void => this.setAttribute("class", this.classList.list().filter((x) => x !== c).join(" ")),
    toggle: (c: string, on = !this.classList.contains(c)): void => (on ? this.classList.add(c) : this.classList.remove(c)),
  };
  getAttribute(k: string): string | null { return this.#attributes.get(k) ?? null; }
  setAttribute(k: string, v: string): void { this.#attributes.set(k, v); }
  removeAttribute(k: string): void { this.#attributes.delete(k); }
  get textContent(): string { return this.childNodes.map((n) => (n instanceof Small ? n.textContent : n.nodeValue)).join(""); }
  get isConnected(): boolean { return this === this.page.root || (this.parentElement?.isConnected ?? false); }
  remove(): void { const p = this.parentElement; if (p) p.childNodes.splice(p.childNodes.indexOf(this), 1); this.parentElement = null; if (!this.page.active?.isConnected) this.page.active = null; }
  insertBefore(n: this["childNodes"][number], before: unknown): void { n.remove(); const at = this.childNodes.findIndex((x) => x === before); this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, n); n.parentElement = this; }
  get under(): Small[] { const all: Small[] = [], walk = (e: Small): void => { for (const n of e.childNodes) if (n instanceof Small) { all.push(n); walk(n); } }; walk(this); return all; }
  querySelectorAll(s: string): Small[] { return this.under.filter((e) => fits(e, s)); }
  querySelector(s: string): Small | null { return this.querySelectorAll(s)[0] ?? null; }
  closest(s: string): Small | null { return fits(this, s) ? this : this.parentElement?.closest(s) ?? null; }
  contains(e: unknown): boolean { for (let at = e instanceof Small ? e : null; at; at = at.parentElement) if (at === this) return true; return false; }
  focus(): void { this.page.active = this; }
  blur(): void { if (this.page.active === this) this.page.active = null; }
  showModal(): void { this.open = true; }
  getContext(): null { return null; }
  getBoundingClientRect(): ReturnType<typeof rect> { return rect(this.page.lies(this.getAttribute("data-press") ?? "", this)); }
  addEventListener(type: string, fn: Listener["fn"], capture: unknown = false): void { this.listeners.push({ type, fn, capture: capture === true }); }
  /** A press by a script or the keyboard: it has no place. */
  click(): void { this.page.tell("click", this, { detail: 0, clientX: 0, clientY: 0 }); }
}

export class SmallPage {
  readonly root: Small; active: Small | null = null;
  /** Where a key lies now; said by the test. */
  lies: (id: string, e: Small) => Where | undefined = () => undefined;
  readonly #before = new Map<string, PropertyDescriptor | undefined>(); #frames: (() => void)[] = [];
  constructor() {
    const root = new Small("div", this), top = new Small("html", this), quiet = (): void => {}, page = this;
    this.root = root;
    const text = (nodeValue: string) => { const n = { nodeType: 3 as const, nodeValue, parentElement: null as Small | null, remove: () => { const p = n.parentElement; if (p) p.childNodes.splice(p.childNodes.indexOf(n), 1); n.parentElement = null; } }; return n; };
    const globals: Record<string, unknown> = {
      document: { documentElement: top, visibilityState: "visible", get activeElement() { return page.active; }, addEventListener: quiet, getElementById: () => null, createElement: (t: string) => new Small(t, this), createElementNS: (_: string, t: string) => new Small(t, this), createTextNode: text },
      getComputedStyle: () => ({ getPropertyValue: () => "" }), location: { hash: "", reload: quiet }, history: { pushState: quiet, replaceState: quiet }, CSS: { escape: (s: string) => s.replace(/["\\]/g, "\\$&") },
      addEventListener: quiet, requestAnimationFrame: (f: () => void) => this.#frames.push(f), requestIdleCallback: quiet, DOMRect: class { constructor(x: number, y: number, width: number, height: number) { Object.assign(this, { x, y, width, height }); } },
    };
    for (const [k, value] of Object.entries(globals)) { this.#before.set(k, Object.getOwnPropertyDescriptor(globalThis, k)); Object.defineProperty(globalThis, k, { value, configurable: true, writable: true }); }
  }
  /** The next pictures are drawn: all that the page asked to do then is done. */
  frame(): void { for (const f of this.#frames.splice(0)) f(); }
  close(): void { for (const [k, d] of this.#before) if (d) Object.defineProperty(globalThis, k, d); else delete (globalThis as Record<string, unknown>)[k]; }

  key(id: string): Small | null { return this.root.querySelectorAll("[data-press]").find((e) => e.getAttribute("data-press") === id) ?? null; }
  /** What lies there: in an open drawer only what is in it. */
  at(x: number, y: number): Small {
    const dialog = this.root.querySelector("dialog"), inThere = (e: Small): boolean => { const b = e.getBoundingClientRect(); return x >= b.left && x < b.right && y >= b.top && y < b.bottom; };
    return (dialog ?? this.root).querySelectorAll("[data-press]").filter(inThere).at(-1) ?? dialog ?? this.root.querySelector("main") ?? this.root;
  }
  tell(type: string, target: Small, more: object): void {
    let stopped = false;
    const e = { type, target, button: 0, pointerId: 1, pointerType: "mouse", preventDefault() {}, stopImmediatePropagation() { stopped = true; }, ...more };
    for (const l of [...this.root.listeners].sort((a, b) => Number(b.capture) - Number(a.capture))) if (l.type === type && !stopped) l.fn(e as never);
  }
  down(x: number, y: number): Small { const t = this.at(x, y), p = { clientX: x, clientY: y, detail: 0 }; this.tell("pointerdown", t, p); this.tell("mousedown", t, { ...p, detail: 1 }); return t; }
  /** As a browser does it: a press that began on one element and ends on another one is told to what holds them both. */
  up(x: number, y: number, from: Small): void {
    const t = this.at(x, y), p = { clientX: x, clientY: y, detail: 1 };
    this.tell("pointerup", t, p);
    let both: Small = t;
    while (!both.contains(from) && both.parentElement) both = both.parentElement;
    this.tell("click", both, p);
  }
  tap(x: number, y: number): void { this.up(x, y, this.down(x, y)); }
}
