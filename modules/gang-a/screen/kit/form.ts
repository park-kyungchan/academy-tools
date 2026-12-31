/**
 * The one form of everything that stands in the room. A thing is one small file in `things/`: what it is for the page (where it stands, how
 * wide, what of the day it shows) and how it is built. It names no library: the kit it is given has every shape and finish there is.
 * To add a thing: write `things/<name>.ts` with `export default thing({...})` and put it into `things/all.ts`. A kind of job without one gets the plain box.
 */
import type { Group, Object3D } from "three";
import type { View } from "./lens.ts";

export type Solid = Object3D;
/** Finishes. A colour is the name of a part of his palette (colours.ts) or a "#rrggbb". */
export interface Finish { rough?: number; metal?: number; /** Darker below 1. */ shade?: number; /** See-through: how much of it is seen. */ clear?: number; glow?: number }
export const CHROME: Finish = { metal: 0.9, rough: 0.2 }, SATIN: Finish = { metal: 0.75, rough: 0.38 }, ENAMEL: Finish = { rough: 0.32 }, MATT: Finish = { rough: 0.85 };

/** Every shape: sizes in pixels, the origin in its middle. The numbers after the colour are where its middle lies: x to the right, y up, z towards him. */
export interface Kit {
  /** A rounded box: width, height, depth, radius. */ box(w: number, h: number, d: number, r: number, c: string, f?: Finish, x?: number, y?: number, z?: number): Solid;
  /** A cylinder that lies, stands, or looks at him; `top` and `front` are the radius at the other end. */
  rod(r: number, len: number, c: string, f?: Finish, x?: number, y?: number, z?: number): Solid;
  post(r: number, len: number, c: string, f?: Finish, x?: number, y?: number, z?: number, top?: number): Solid;
  disc(r: number, d: number, c: string, f?: Finish, x?: number, y?: number, z?: number, front?: number): Solid;
  /** An open tube that stands. */ tube(r: number, len: number, c: string, f?: Finish, x?: number, y?: number, z?: number, foot?: number): Solid;
  ring(r: number, t: number, c: string, f?: Finish, x?: number, y?: number, z?: number): Solid;
  ball(r: number, c: string, f?: Finish, x?: number, y?: number, z?: number): Solid;
  /** A shape turned on the lathe: radius and height, from the foot up; its origin is its foot. */ turned(outline: readonly (readonly [number, number])[], c: string, f?: Finish, x?: number, y?: number, z?: number): Solid;
  pipe(way: readonly (readonly [number, number, number])[], r: number, c: string, f?: Finish): Solid;
  group(parts: readonly Solid[], x?: number, y?: number, z?: number): Group;
  /** Four screws in the corners of a front. */ screws(w: number, h: number, inset: number, r?: number): Solid;
}
/** Where it stands: whether he stands before it, and the depth of the wall and of the bench's edge seen from its front, in its own pixels. */
export interface Where { near: boolean; view: View; wall: number }
export interface Built { solid: Solid; /** Moves a part: 0 to 1. The value comes from `shows`, so from what the store says, never from a press alone. */ set?: (name: string, value: number) => void }
export type Data = Readonly<Record<string, string>>;
export type Build = (k: Kit, w: number, h: number, o: Data, at: Where) => Built;

/** How far a pupil is at one machine; "" is nothing there, or not known. The last four are the record's. */
export type Is = "" | "waits" | "done" | "excused" | "away" | "open" | "written" | "saved" | "sent";
/** Where the rows of a front lie, as shares of the thing from its upper left, and what they are. */
export interface Tells { as: "slats" | "lamps" | "slips" | "cards"; x: number; w: number; y: number; h: number }
/** The rows lie at one height on all machines, whatever part of the full height a machine takes. */
const ROWS = { foot: 0.17, high: 0.63 };
export const rowsAt = (as: Tells["as"], x: number, w: number, high = 1): Tells => ({ as, x, w, y: 1 - (ROWS.foot + ROWS.high) / high, h: ROWS.high / high });
export const ROWS_HIGH = ROWS.high;

/** What the page knows of a job when its thing is drawn. */
export interface Shown {
  /** How much waits. */ n: number;
  /** The pupils it is about, in the order of the shafts: colour, and how much waits for each. */ who: readonly { colour: string; n: number; is: Is }[];
  /** Open marbles of these pupils. */ open: number;
  /** What nobody has read yet. */ unread: number;
  /** The state of its last effect, "" for none. */ state: string;
}
export interface Thing {
  /** The kind of job it stands for. */ kind: string;
  /** On the bench because he works it every lesson, or in the case on the wall. */ stands: "bench" | "case";
  /** On the bench: its share of the width, and how much of the full height it takes. */ wide?: number; high?: number;
  /** Where the page lays the hands of a clock on it: shares of its width and height, from the upper left. */ dial?: { x: number; y: number };
  /** The rows on its front, one for each pupil. */ tells?: Tells;
  /** The colour of its body when he stands before it. */ body?: string;
  /** His keys lie on the thing itself when he stands before it; the others stand behind a front with the keys. */ front?: true;
  /** What of the day it shows, as plain data for `build`; `v` holds what moves, as "name:value". */ shows?: (s: Shown) => Data;
  build: Build;
}
export const thing = (t: Thing): Thing => t;
