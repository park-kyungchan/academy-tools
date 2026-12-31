/** Which page lies in a directory, in the words of `/api/health`: `bun service/page-version.ts <page>`. The installer compares the two. */
import { pageVersion, readPage } from "./page.ts";

if (import.meta.main) {
  const dir = Bun.argv[2];
  if (!dir) { console.error("usage: bun service/page-version.ts <directory of the page>"); process.exit(2); }
  try {
    const page = readPage(dir);
    // A directory without a page has a version too, and it would fit a service without one.
    if (!page.has("/index.html")) throw new Error(`${dir}: no index.html`);
    console.log(pageVersion(page));
  } catch (e) { console.error(`page-version: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); }
}
