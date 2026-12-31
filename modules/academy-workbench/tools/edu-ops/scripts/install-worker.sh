#!/usr/bin/env bash
# Installs the edu-ops uid 10000 worker bundle (spec R2): a single root-owned 0644 file that the
# owner uid can read, under /opt/edu-ops/releases/<commit>, with /opt/edu-ops/current pointing at it,
# and the worker's own cache directory owned by uid 10000. Refuses a dirty tree so installed = commit.
# The contents of the real books are no part of the repository, whose data/ holds invented ones for the tests. An installation takes
# them from EDU_OPS_TEXTBOOK_DIR (default /root/workspace/private/textbook-structure: the two files and facts.json, what is known
# of them) and refuses when they are missing, invented or not as facts.json says. provenance.json names their digests.
# Each installation appends one line to <base>/installs.jsonl (specs/host/install-record.md).
#   install-worker.sh              install
#   install-worker.sh --status     print the install record
set -euo pipefail
usage="usage: install-worker.sh [--status]"
case "$#:${1:-}" in
  0:) status=0 ;;
  1:--status) status=1 ;;
  *) echo "$usage" >&2; exit 2 ;;
esac
tool=$(cd -P "$(dirname "$0")/.." && pwd)
base=${EDU_OPS_WORKER_BASE:-/opt/edu-ops}
case "$base" in /*) ;; *) echo "install_worker_base_not_absolute: $base" >&2; exit 2 ;; esac
while [ "$base" != / ] && [ "${base%/}" != "$base" ]; do base=${base%/}; done
record="$base/installs.jsonl"
if [ "$status" = 1 ]; then
  # shellcheck source=scripts/install-record.sh
  source "$tool/../../../../scripts/install-record.sh"
  record_status install-worker.sh "$record"
  exit
fi
[ "$(id -u)" = 0 ] || { echo "install_worker_requires_root" >&2; exit 2; }
repo=$(git -C "$tool" rev-parse --show-toplevel)
# shellcheck source=scripts/install-record.sh
source "$repo/scripts/install-record.sh"
if [ -n "$(git -C "$repo" status --porcelain -- modules/academy-workbench/tools/edu-ops apps/academy)" ]; then
  echo "install_worker_dirty_tree" >&2; exit 2
fi
# installed = merged: only origin/main installs, unless a staging run says so explicitly.
if [ "${EDU_OPS_WORKER_ALLOW_UNMERGED:-0}" != 1 ]; then
  git -C "$repo" fetch -q origin main
  [ "$(git -C "$repo" rev-parse HEAD)" = "$(git -C "$repo" rev-parse origin/main)" ] || {
    echo "install_worker_not_merged: HEAD is not origin/main (EDU_OPS_WORKER_ALLOW_UNMERGED=1 for a staging run)" >&2; exit 2; }
fi
# The books of this host, before anything is built or changed. There is no way round: never the invented ones, never none.
books=${EDU_OPS_TEXTBOOK_DIR:-/root/workspace/private/textbook-structure}
for f in textbook-structure.json:academy.textbook-structure/2 textbook-structure-lms.json:academy.textbook-structure-lms/1; do
  name=${f%%:*}
  if [ ! -s "$books/$name" ] || ! head -c 200 "$books/$name" | tr -d ' ' | grep -qF "\"schemaVersion\":\"${f#*:}\""; then
    echo "install_worker_textbooks_missing: $books/$name (EDU_OPS_TEXTBOOK_DIR names the directory of the real books)" >&2; exit 2
  fi
  if grep -qE '"invented" *:' "$books/$name"; then
    echo "install_worker_textbooks_invented: $books/$name holds the invented books of the tests" >&2; exit 2
  fi
done
commit=$(git -C "$repo" rev-parse HEAD)
rev=$(git -C "$repo" rev-parse --short=12 HEAD)-$(date -u +%Y%m%dT%H%M%SZ)
store=${EDU_OPS_WORKER_STORE_DIR:-/var/lib/academy-read/edu-ops}
bun=${EDU_OPS_BUN_BIN:-/usr/local/bin/bun}
"$bun" --no-env-file "$tool/scripts/check-real-books.ts" "$books" >&2 || {
  echo "install_worker_textbooks_unfit: the books in $books are not as facts.json there says" >&2; exit 2; }
work=$(mktemp -d)
drive_tmp=
# The record: what a read of `current` shows (the commit its provenance names, else the bundle's digest).
what="$base/current/edu-ops.mjs"
read_current() {
  local found=
  [ ! -f "$base/current/provenance.json" ] ||
    found=$(sed -n 's/.*"sourceCommit":"\([0-9a-f]\{40\}\)".*/\1/p' "$base/current/provenance.json" | head -n 1)
  [ -n "$found" ] || [ ! -f "$what" ] || found=$(sha256sum "$what" | cut -d' ' -f1)
  printf '%s' "$found"
}
record_release() {
  record_write install-worker.sh "$record" forward "$commit" "$what" "$from" "$(read_current)" "$1"
}
recording=0
finish() {
  rm -rf "$work"
  [ -z "$drive_tmp" ] || rm -f "$drive_tmp"
  [ "$recording" = 1 ] || return 0
  if [ "$(readlink "$base/current" 2>/dev/null || true)" = "$link_before" ]; then
    record_release not_started
  else
    record_release failed
  fi
}
trap finish EXIT
# Packages stay external: bundled jsdom reads its own assets relative to the build-time source path,
# which uid 10000 cannot read. The runtime packages come from the Academy app's own lockfile tree.
"$bun" build "$tool/src/cli.ts" --target=bun --packages=external --outfile "$work/edu-ops.mjs" >/dev/null
# The Drive filing commands (academy-gdrive-upload, academy-paper-file) ship in the same release, so one install,
# one provenance and one rollback cover them too. They import no package, so each bundles into one file.
drive_tools="academy-gdrive-upload academy-paper-file"
for s in $drive_tools; do
  "$bun" build "$tool/scripts/$s.ts" --target=bun --outfile "$work/$s.mjs" >/dev/null
done
deps="$repo/apps/academy/dc-gang-a/node_modules"
[ -d "$deps/jsdom" ] || { echo "install_worker_deps_missing: run bun install --frozen-lockfile in apps/academy/dc-gang-a" >&2; exit 2; }
mkdir "$work/node_modules"
for entry in "$deps"/* "$deps"/@*; do
  name=$(basename "$entry")
  case "$name" in playwright|playwright-core|typescript|bun-types|@types|@typescript|.bin|'@*') continue ;; esac
  cp -a "$entry" "$work/node_modules/"
done
# A fresh release directory every time: the active release is never modified in place, and
# current flips only after the new release is complete.
from=$(read_current)
link_before=$(readlink "$base/current" 2>/dev/null || true)
recording=1
install -d -o root -g root -m 0755 "$base" "$base/releases"
partial="$base/releases/.$rev.partial"
rm -rf "$partial"
install -d -o root -g root -m 0755 "$partial"
install -o root -g root -m 0644 "$work/edu-ops.mjs" "$partial/edu-ops.mjs"
for s in $drive_tools; do
  install -o root -g root -m 0644 "$work/$s.mjs" "$partial/$s.mjs"
done
# `dailyrecord draft|check` name books and units from the pinned textbook structure of the real books; the bundle reads it from data/
# beside itself (src/dailyrecord-structure.ts).
install -d -o root -g root -m 0755 "$partial/data"
install -o root -g root -m 0644 "$books/textbook-structure.json" "$partial/data/textbook-structure.json"
# The structures by book code, for `catalog --book-code|--course-key` and the draft (src/textbook-structure-lms.ts).
install -o root -g root -m 0644 "$books/textbook-structure-lms.json" "$partial/data/textbook-structure-lms.json"
digest() { sha256sum "$partial/data/$1" | cut -d' ' -f1; }
printf '{"sourceCommit":"%s","builtAt":"%s","textbooks":{"textbook-structure.json":"%s","textbook-structure-lms.json":"%s"}}\n' "$commit" \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(digest textbook-structure.json)" "$(digest textbook-structure-lms.json)" >"$work/provenance.json"
install -o root -g root -m 0644 "$work/provenance.json" "$partial/provenance.json"
cp -a "$work/node_modules" "$partial/node_modules"
chown -R root:root "$partial/node_modules"
chmod -R u+rwX,go+rX,go-w "$partial/node_modules"
mv -T "$partial" "$base/releases/$rev"
ln -sfn "releases/$rev" "$base/current.next"
# The whole release is on the disk before it becomes the active one: a power loss must not leave current on empty files.
sync -f "$base/releases/$rev/provenance.json"
mv -Tf "$base/current.next" "$base/current"
install -d -o 10000 -g 10000 -m 0700 "$store" "$store/files"
# Keep the active release and the two newest others; drop leftovers of failed runs.
active=$(readlink "$base/current")
rm -rf "$base"/releases/.*.partial
{ ls -1t "$base/releases" | grep -vx "$(basename "$active")" || true; } | tail -n +3 | while read -r old; do
  rm -rf "${base:?}/releases/$old"
done
# The root front runs the same bundle as the worker, so one install moves both halves together
# (a checkout's git pull never changes the CLI). EDU_OPS_FRONT_BIN="" skips it (tests, staging bases).
# Like the Drive wrappers, the front defaults to /usr/local/bin/edu-ops only for the production base, so a staging base never
# repoints the live CLI unless EDU_OPS_FRONT_BIN names a target.
front_default=
[ "$base" != /opt/edu-ops ] || front_default=/usr/local/bin/edu-ops
front=${EDU_OPS_FRONT_BIN-$front_default}
if [ -n "$front" ]; then
  "$repo/scripts/install-edu-ops.sh" "$front" "$base/current/edu-ops.mjs" >/dev/null
fi
# Root wrappers for the Drive filing commands run the active release's copies (through current, so a rollback of
# current moves them too). They default to /usr/local/bin only for the production base: a staging base (another
# EDU_OPS_WORKER_BASE) writes no wrapper unless EDU_OPS_DRIVE_BIN_DIR names a directory; EDU_OPS_DRIVE_BIN_DIR="" skips them.
# A release older than this step has no Drive bundle: after a rollback to one, a wrapper refuses drive_tool_missing_in_release
# instead of failing with a module error (the first release that has them is academy-platform d7001e52).
drive_default=
[ "$base" != /opt/edu-ops ] || drive_default=/usr/local/bin
drive_bin=${EDU_OPS_DRIVE_BIN_DIR-$drive_default}
if [ -n "$drive_bin" ]; then
  install -d -m 0755 "$drive_bin"
  # Paths go into the /bin/sh wrapper single-quoted, so a space or a shell character in them stays a literal path.
  sh_quote() { printf "'%s'" "${1//\'/\'\\\'\'}"; }
  for s in $drive_tools; do
    drive_tmp="$drive_bin/.$s.tmp.$$"
    bundle=$(sh_quote "$base/current/$s.mjs")
    printf '#!/bin/sh\n# Installed by tools/edu-ops/scripts/install-worker.sh: runs the Drive filing script of the active edu-ops release.\n[ -f %s ] || { echo '"'"'{"status":"failed","reasonCode":"drive_tool_missing_in_release"}'"'"'; exit 2; }\nexec %s --no-env-file %s "$@"\n' "$bundle" "$(sh_quote "$bun")" "$bundle" >"$drive_tmp"
    chmod 0755 "$drive_tmp"
    sync -f "$drive_tmp"
    mv -f "$drive_tmp" "$drive_bin/$s"
    drive_tmp=
  done
fi
recording=0
record_release installed
printf '{"installed":"%s","sha256":"%s","storeDir":"%s"}\n' "$base/releases/$rev/edu-ops.mjs" \
  "$(sha256sum "$base/releases/$rev/edu-ops.mjs" | cut -d' ' -f1)" "$store"
