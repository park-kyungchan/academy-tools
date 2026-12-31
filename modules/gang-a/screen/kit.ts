/**
 * The door of the kit: everything the room is made of, and the only place from which a file of the room takes it.
 * What builds the bodies (kit/scene.ts, shapes.ts, glass.ts, light.ts) is not here: a page never needs it, and must never wait for it.
 */
export { h, type Child, type Node0 } from "./dom.ts";
export { key, sign, word, type KeyLook } from "./kit/button.ts";
export { hardToRead, mended, PALETTES, paintOf, ROOM_PARTS, type Paint, type Part } from "./kit/colours.ts";
export { CHROME, ENAMEL, MATT, SATIN, thing, type Build, type Built, type Data, type Kit, type Is, rowsAt, ROWS_HIGH, type Shown, type Solid, type Thing } from "./kit/form.ts";
export { flag, inkOf, partVar } from "./kit/flag.ts";
export { heapSize } from "./kit/heap.ts";
export { heap, homeward, marble, type Tone } from "./kit/marble.ts";
export { asks, blank, choices, offer, row, small, struck, write } from "./kit/paper.ts";
export { lift } from "./kit/plate.ts";
export { sheet } from "./kit/sheet.ts";
export { across, FLAGS, GAP, LOW_BENCH, nameFits, phoneRise, PLATE, PRESS, shortName, sizesOf, type RoomSizes } from "./kit/sizes.ts";
export { fittingRows, tells, type TellRow } from "./kit/tell.ts";
export { dial } from "./kit/clock.ts";
export { NAME } from "./kit/words.ts";
