/** Sideways scroll, small letters, small targets, letters cut off: read from what the browser really laid out. */
export const faults = (p, narrow) => p.evaluate((narrow) => {
  const { clientWidth: across, clientHeight: down } = document.documentElement, out = [], seen = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && r.bottom > 0 && r.top < down; };
  if (document.documentElement.scrollWidth > across) out.push(`scrolls sideways by ${document.documentElement.scrollWidth - across}`);
  const main = document.querySelector("main"); if (main.scrollWidth > main.clientWidth) out.push(`the scene scrolls sideways by ${main.scrollWidth - main.clientWidth}`);
  const top = document.querySelector("dialog[open]") ?? document.body, walk = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) { const e = n.parentElement; if (!n.nodeValue.trim() || !e || e.closest("script, style") || !seen(e)) continue; const px = parseFloat(getComputedStyle(e).fontSize); if (px < (narrow ? 17 : 14)) out.push(`letters of ${px} px: ${n.nodeValue.trim().slice(0, 20)}`); }
  for (const e of top.querySelectorAll("button, input, summary")) { if (!seen(e)) continue; const r = e.getBoundingClientRect(); if (r.width < 47.5 || r.height < 47.5) out.push(`target of ${Math.round(r.width)}x${Math.round(r.height)}: ${e.getAttribute("aria-label") ?? e.textContent}`); if (r.right > across + 1 || r.left < -1) out.push(`off the page: ${e.textContent}`); }
  for (const e of top.querySelectorAll(".face > span, .tool span, .part, .tab[aria-pressed=true] strong, .plate .title, .counter, .in-hand p, .under")) if (seen(e) && (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline")) out.push(`cut off: ${e.textContent}`);
  for (const e of top.querySelectorAll(".deck .face")) if (seen(e) && e.firstElementChild && e.scrollHeight > e.clientHeight + 2) out.push(`too tall for its button: ${e.textContent}`);
  // Words and drawings stay inside their button: measured on the letters themselves, since a button that lets them spill hides nothing.
  for (const e of top.querySelectorAll(".deck .face, .machine, .tab, .plate .cap, .head button:not(.crumb), .tray > span")) {
    if (!seen(e)) continue;
    const box = e.getBoundingClientRect(), all = document.createRange(); all.selectNodeContents(e);
    // The slip with the number hangs out of the tool on purpose.
    if (e.matches(".machine")) all.selectNodeContents(e.querySelector("span"));
    for (const r of all.getClientRects()) if (r.width > 0 && (r.left < box.left - 2 || r.right > box.right + 2)) { out.push(`spills out of its button: ${e.textContent}`); break; }
  }
  // The eye finds out too late that a button is covered: ask the page who gets the press.
  for (const e of top.querySelectorAll(".deck button, .head button, .tab")) { if (!seen(e)) continue; const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); if (at && !e.contains(at) && !at.contains(e)) out.push(`covered: ${e.textContent} by ${at.className}`); }
  return [...new Set(out)];
}, narrow);
