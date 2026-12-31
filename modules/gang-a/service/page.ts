/** The page as it lies on the disk, and its version: what `/api/health` says, and what the installer reads of a directory. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { canonical } from "../contract/canonical.ts";
import { sha256 } from "../contract/effect/approval.ts";

export interface PageFile { type: string; tag: string; body: Buffer }
/** The page is read once: a request can only name a file that was there, never a path. */
export function readPage(dir: string | undefined): Map<string, PageFile> {
  const files = new Map<string, PageFile>();
  if (dir === undefined) return files;
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const path = join(e.parentPath, e.name), body = readFileSync(path);
    files.set(`/${relative(dir, path)}`, { type: Bun.file(path).type, tag: `"${sha256(body.toString("base64")).slice(0, 32)}"`, body });
  }
  const index = files.get("/index.html");
  if (index) files.set("/", index);
  return files;
}
/** Another file, another content or another name is another version. */
export const pageVersion = (page: ReadonlyMap<string, PageFile>): string => sha256(canonical([...page].map(([k, f]) => [k, f.tag]).sort())).slice(0, 12);
