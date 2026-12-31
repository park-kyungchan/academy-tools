/** Over the kept board, in both looks: as of when it is, in the largest letters of the page, and that it is only to look at. */
import type { Desk } from "../desk.ts";
import { h, type Child } from "../dom.ts";

/** What it takes from the height of the page. */
export const KEPT_BAND = 88;
export const keptBand = (desk: Desk): Child => desk.keptAt !== "" && h("section", { key: "kept-band", class: "kept-band", role: "status", css: { "--band": `${KEPT_BAND}px` } }, h("strong", null, desk.clockAt(desk.keptAt)), h("p", null, h("b", null, desk.word("kept_board")), h("span", null, desk.word("kept_board_why"))));
