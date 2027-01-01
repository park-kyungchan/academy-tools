/** A face that still draws itself is cut in two: what is read stays on the sheet, what is pressed goes onto the machine. Its presses and its rules stay its own. */
import type { Child, Node0 } from "../../kit.ts";

const isNode = (x: Child): x is Node0 => typeof x === "object" && x !== null && !Array.isArray(x), named = (x: Node0, cls: string): boolean => String(x.props["class"] ?? "").split(" ").includes(cls);
/** Takes the first element of this class out of the drawing, at whatever depth, and leaves the rest as it was. */
export function takeOut(from: Child, cls: string): { out: Node0 | null; rest: Child } {
  let out: Node0 | null = null;
  const walk = (x: Child): Child => {
    if (out) return x;
    if (Array.isArray(x)) return x.map(walk);
    if (!isNode(x)) return x;
    if (named(x, cls)) { out = x; return null; }
    const children = x.children.map(walk).filter((c) => c !== null) as Node0["children"];
    return out ? { ...x, children } : x;
  };
  const rest = walk(from);
  return { out, rest };
}
/** Lays something behind what an element has already, wherever `more` gives something for it; the rest stays as it was. */
export function layInto(from: Child, more: (x: Node0) => Child): Child {
  if (Array.isArray(from)) return from.map((x) => layInto(x, more));
  if (!isNode(from)) return from;
  const own = more(from), children = from.children.map((x) => layInto(x, more));
  return { ...from, children: (own ? [...children, own] : children) as Node0["children"] };
}
