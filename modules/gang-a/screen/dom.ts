/** A page drawn from data: nodes stay when their key stays, so focus, movement and the finger's target survive a change. */
export type Child = Node0 | string | number | null | undefined | false | Child[];
export interface Props {
  key?: string; class?: string | undefined;
  /** What a press does. It goes through one listener at the root, which refuses what has just moved. */
  press?: (() => void) | undefined;
  /** What a long press does, by finger or mouse; the keyboard gets the same by a letter (`keys`). */
  hold?: (() => void) | undefined;
  /** Keys that a view takes while nothing is typed into a field: a figure, `B`, a space, `Backspace`; and the `data-number` that has the keyboard. True: it was for this view. */
  keys?: ((key: string, focused: string) => boolean) | undefined;
  input?: (value: string) => void;
  /** Custom properties and styles, by their CSS name. */
  css?: Readonly<Record<string, string | number>>;
  [attribute: string]: unknown;
}
export interface Node0 { tag: string; props: Props; children: (Node0 | string)[] }

const flat = (c: Child[]): (Node0 | string)[] => c.flatMap((x): (Node0 | string)[] => (Array.isArray(x) ? flat(x) : x === null || x === undefined || x === false ? [] : [typeof x === "number" ? String(x) : x]));
export const h = (tag: string, props: Props | null, ...children: Child[]): Node0 => ({ tag, props: props ?? {}, children: flat(children) });

const PRESS = new WeakMap<Element, () => void>(), HOLD = new WeakMap<Element, () => void>(), KEYS = new WeakMap<Element, (key: string, focused: string) => boolean>(), KEY = new WeakMap<Node, string>(), WAS = new WeakMap<Element, Props>(), SAME = new WeakMap<Node, Node0>();
/** Fields whose text changed while he stood in them: they are written once he has left, or they would go on showing what stands no more. */
const LATE = new WeakSet<Element>();
export const pressOf = (e: Element): (() => void) | undefined => PRESS.get(e);
export const holdOf = (e: Element): (() => void) | undefined => HOLD.get(e);
export const keysOf = (e: Element): ((key: string, focused: string) => boolean) | undefined => KEYS.get(e);
const NOT_AN_ATTRIBUTE = new Set(["key", "press", "hold", "keys", "input", "css"]);
const SVG = new Set(["svg", "path", "circle", "rect", "g"]);

function setProps(e: HTMLElement | SVGElement, p: Props): void {
  const was = WAS.get(e) ?? {};
  for (const k of Object.keys(was)) if (!(k in p) && !NOT_AN_ATTRIBUTE.has(k)) e.removeAttribute(k);
  for (const [k, v] of Object.entries(p)) {
    if (NOT_AN_ATTRIBUTE.has(k) || (was[k] === v && !(k === "value" && LATE.has(e)))) continue;
    if (v === false || v === undefined || v === null) e.removeAttribute(k);
    else if (k === "value" && "value" in e) { if (document.activeElement === e) LATE.add(e); else { LATE.delete(e); (e as HTMLInputElement).value = String(v); } }
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  const css = p.css ?? {}, old = was.css ?? {};
  for (const k of Object.keys(old)) if (!(k in css)) e.style.removeProperty(k);
  for (const [k, v] of Object.entries(css)) if (old[k] !== v) e.style.setProperty(k, String(v));
  if (p.press) PRESS.set(e, p.press); else PRESS.delete(e);
  if (p.hold) HOLD.set(e, p.hold); else HOLD.delete(e);
  if (p.keys) KEYS.set(e, p.keys); else KEYS.delete(e);
  if (p.input) (e as HTMLInputElement).oninput = () => WAS.get(e)?.input?.((e as HTMLInputElement).value);
  WAS.set(e, p);
}
function make(n: Node0 | string): Node {
  if (typeof n === "string") return document.createTextNode(n);
  const e = SVG.has(n.tag) ? document.createElementNS("http://www.w3.org/2000/svg", n.tag) : document.createElement(n.tag);
  setProps(e, n.props);
  if (n.props.key !== undefined) KEY.set(e, n.props.key);
  patch(e, n.children);
  return e;
}
const fits = (node: Node | undefined, n: Node0 | string): boolean =>
  node !== undefined && (typeof n === "string" ? node.nodeType === 3 : node.nodeType === 1 && (node as Element).localName === n.tag && KEY.get(node) === n.props.key);

export function patch(parent: Element, wanted: Child[]): void {
  const children = flat(wanted);
  const old = [...parent.childNodes], keyed = new Map<string, Node>(), used = new Set<Node>();
  for (const o of old) { const k = KEY.get(o); if (k !== undefined) keyed.set(k, o); }
  let from = 0;
  const next = children.map((n) => {
    let at: Node | undefined;
    if (typeof n !== "string" && n.props.key !== undefined) at = keyed.get(n.props.key);
    else { while (from < old.length && (KEY.get(old[from]!) !== undefined || used.has(old[from]!))) from++; at = old[from]; if (fits(at, n)) from++; }
    if (!fits(at, n) || used.has(at!)) return make(n);
    used.add(at!);
    if (typeof n !== "string" && SAME.get(at!) === n) return at!; // the very same drawing: nothing in it can have changed
    if (typeof n === "string") { if (at!.nodeValue !== n) at!.nodeValue = n; } else { setProps(at as HTMLElement, n.props); patch(at as Element, n.children); SAME.set(at!, n); }
    return at!;
  });
  for (const o of old) if (!used.has(o)) (o as ChildNode).remove();
  next.forEach((n, i) => { if (parent.childNodes[i] !== n) parent.insertBefore(n, parent.childNodes[i] ?? null); });
}
