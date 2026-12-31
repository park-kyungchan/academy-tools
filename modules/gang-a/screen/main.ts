/** The page as the service gives it out. */
import { webDevice } from "../contract/device/web.ts";
import { Page } from "./page.ts";
import type { ReliefModule } from "./relief.ts";
import type { RoomModule } from "./kit/scene.ts";
import { Service } from "./transport/http.ts";

// An iPhone enlarges the whole page when he touches a field with letters under 16 px. There this line stops only that: two fingers still enlarge.
if (CSS.supports("-webkit-touch-callout", "none")) { const sight = document.querySelector<HTMLMetaElement>("meta[name=viewport]"); if (sight) sight.content += ", maximum-scale=1"; }
const device = webDevice(), apart = "./relief.js", bodies = "./room.js", look = new URLSearchParams(location.search).get("look"); // files of their own, so that the page does not wait for them
void new Page({ root: document.getElementById("app")!, transport: new Service("", /^\d{4}-\d\d-\d\d$/.exec(new URLSearchParams(location.search).get("day") ?? "")?.[0] ?? ""), device, relief: () => import(apart) as Promise<ReliefModule>, room: () => import(bodies) as Promise<RoomModule>, look: look === "bench" || look === "today" ? look : undefined }).open();
// Only so does a page opened without its server come at all; a browser that cannot do it goes on as before.
void device.shell?.("shell.js");
