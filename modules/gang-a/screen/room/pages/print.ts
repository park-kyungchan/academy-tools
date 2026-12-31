/** The print on its machine: on the sheet what will come out and what has come, on the machine the printer, its state and the round key. */
import { h } from "../../kit.ts";
import { takeOut } from "./split.ts";
import type { JobPage } from "./all.ts";

const page: JobPage = {
  kind: "print", paper: (job) => takeOut(job.face.draw!(job), "pr-machine").rest,
  machine(job) { if (!job.shown) return null; const { out } = takeOut(job.face.draw!(job), "pr-machine"); return out && h("div", { key: "front", class: "pr" }, out); },
};
export default page;
