// The page of an invented class, as the service's own is built: empty until this script has run. Three times a second it tells the
// server beside the emulator what it measures, and does what the answer asks. So the app is judged from outside, unchanged.
const load = crypto.randomUUID();
const app = document.getElementById("app");
const title = document.createElement("h1"), words = document.createElement("input");
Object.assign(words, { autocomplete: "off", autocapitalize: "none", spellcheck: false, placeholder: "a thought" });
app.append(title, words);
const draw = () => { title.textContent = `Invented class, ${location.hash || "first page"}`; };
addEventListener("hashchange", draw);
draw();

let tried = 0;
async function tell() {
  const box = words.getBoundingClientRect();
  const state = {
    load, tried, words: words.value, place: location.hash, width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
    field: { x: box.x + box.width / 2, y: box.y + box.height / 2, bottom: box.bottom },
    finished: performance.getEntriesByType("navigation")[0].loadEventEnd > 0,
  };
  try {
    const order = await (await fetch("/api/state", { method: "POST", body: JSON.stringify(state) })).json();
    if (order.go) location.hash = order.go;
    for (const address of order.try ?? []) {
      await fetch(address, { mode: "no-cors" }).catch(() => {});
      await new Promise((done) => { const i = new Image(); i.onload = i.onerror = done; i.src = `${address}.png`; });
      tried++;
    }
  } catch { /* the line is cut: the page stays */ }
  setTimeout(tell, 300);
}
tell();
