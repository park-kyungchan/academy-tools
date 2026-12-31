/**
 * The lens. Its picture plane is the page: one unit of the room is one pixel at depth 0, y goes down on the page and up in the room.
 * Rule: a front keeps its rectangle on the page at whatever depth it stands; only its top, its sides and its shadow show the depth.
 */
import type { Matrix4, PerspectiveCamera } from "three";

/** The room seen from where he stands: how large the page is, how high his eye, how far he is. */
export interface View { w: number; h: number; eye: number; far: number }
export interface Lying { x: number; y: number; w: number; h: number }
/** The wall behind the bench. */
export const WALL = -250;

export const viewOf = (w: number, h: number): View => ({ w, h, eye: Math.round(h * 0.2), far: Math.round(Math.max(1150, h * 1.6)) });
/** How much smaller a thing must be built at this depth to look as large as on the page. */
export const shrink = (v: View, z: number): number => (v.far - z) / v.far;
/** The place in the room of the middle of a rectangle on the page. */
export const placeOf = (v: View, r: Lying, z: number): [number, number, number] => { const k = shrink(v, z); return [(r.x + r.w / 2 - v.w / 2) * k, (v.eye - r.y - r.h / 2) * k, z]; };

export function look(lens: PerspectiveCamera, v: View): void {
  const near = 40, k = near / v.far, m = lens.projectionMatrix as Matrix4;
  m.makePerspective((-v.w / 2) * k, (v.w / 2) * k, v.eye * k, (v.eye - v.h) * k, near, v.far + 2600); lens.projectionMatrixInverse.copy(m).invert();
  lens.matrixAutoUpdate = false; lens.matrix.makeTranslation(0, 0, v.far); lens.matrixWorld.copy(lens.matrix); lens.matrixWorldInverse.copy(lens.matrixWorld).invert();
}
