#!/usr/bin/env bash
# Build and atomically install host binaries (`edu`, `edu-academy-memory`) and optionally refill the Bun cache.
#   scripts/deliver-host.sh [--root <dir>] [--cache <dir>] [--no-build]
#   scripts/deliver-host.sh --undo [--root <dir>]
#   scripts/deliver-host.sh --status [--root <dir>]
# Each installation and each --undo appends one line for each binary to <root>/deliver-host.installs.jsonl
# (specs/host/install-record.md); --status prints it.
set -euo pipefail
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR

REPO_ROOT=$(cd -- "$(dirname -- "$(realpath "$0")")/.." && pwd -P)
# shellcheck source=scripts/install-record.sh
source "$REPO_ROOT/scripts/install-record.sh"
BINS=(edu edu-academy-memory)
DISK_FLOOR_MIB=10240

usage="usage: scripts/deliver-host.sh [--root <dir>] [--cache <dir>] [--no-build] | --undo [--root <dir>] | --status [--root <dir>]"
root="/usr/local/bin"
cache_arg=""
no_build=0
undo=0
status=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --root)
      [ "$#" -ge 2 ] && [ -n "$2" ] || { echo "$usage" >&2; exit 2; }
      root=$2
      shift 2
      ;;
    --cache)
      [ "$#" -ge 2 ] && [ -n "$2" ] || { echo "$usage" >&2; exit 2; }
      cache_arg=$2
      shift 2
      ;;
    --no-build)
      no_build=1
      shift
      ;;
    --undo)
      undo=1
      shift
      ;;
    --status)
      status=1
      shift
      ;;
    *)
      echo "$usage" >&2
      exit 2
      ;;
  esac
done

while [[ "$root" != / && "$root" == */ ]]; do
  root=${root%/}
done
[ -n "$root" ] || { echo "$usage" >&2; exit 2; }

if [ $((undo + status)) -gt 0 ] && { [ -n "$cache_arg" ] || [ "$no_build" -eq 1 ] || [ $((undo + status)) -gt 1 ]; }; then
  echo "$usage" >&2
  exit 2
fi

record="$root/deliver-host.installs.jsonl"
if [ "$status" -eq 1 ]; then
  record_status deliver-host.sh "$record"
  exit
fi

# What becomes active is on the disk before: after a power loss a renamed name must not lead to an empty file.
activate() {
  sync -f "$1"
  mv -f -- "$1" "$2"
}

sha256_of() {
  sha256sum "$1" | cut -d' ' -f1
}

check_health() {
  local bin=$1 name=$2 out rc=0
  if [ "$name" = "edu-academy-memory" ]; then
    env -u EDU_ACADEMY_STORE -u EDU_ONT_BIN "$bin" roster >/dev/null 2>&1
    return $?
  fi
  out=$(env -u EDU_ACADEMY_STORE -u EDU_ONT_BIN "$bin" --version 2>/dev/null) || rc=$?
  [ "$rc" -eq 0 ] || return 1
  [ "$(printf '%s\n' "$out" | wc -l)" -eq 1 ] || return 1
  case "$out" in
    "$name "*) [ -n "${out#"$name "}" ] || return 1 ;;
    *) return 1 ;;
  esac
}

# The record: what was there before (a digest, and its commit when a line recorded one) and the commit of
# the bytes that are to be installed; each line's `to` and outcome come from a read of the path.
declare -A before=() from=() commit=()
updated_bins=()

digest_of() {
  [ ! -f "$1" ] || sha256_of "$1" || true
}

# clean_head: the checkout's HEAD when git status shows no change, else nothing.
clean_head() {
  local changes
  changes=$(git -C "$REPO_ROOT" --no-optional-locks status --porcelain 2>/dev/null) || return 0
  [ -n "$changes" ] || git -C "$REPO_ROOT" rev-parse --verify -q HEAD 2>/dev/null || true
}

read_before() {
  local name=$1 source=$2
  before[$name]=$(digest_of "$root/$name")
  from[$name]=$(record_commit_of "$record" "${before[$name]}")
  from[$name]=${from[$name]:-${before[$name]}}
  commit[$name]=$(record_commit_of "$record" "$(digest_of "$source")")
}

record_binary() {
  local name=$1 kind=$2 outcome=$3
  record_write deliver-host.sh "$record" "$kind" "${commit[$name]}" "$root/$name" "${from[$name]}" \
    "$(digest_of "$root/$name")" "$outcome"
}

replaced() {
  [[ " ${updated_bins[*]:-} " == *" $1 "* ]]
}

# record_forward <1 when every binary is in place and healthy>
record_forward() {
  local name outcome
  for name in "${BINS[@]}"; do
    if [ "$1" -eq 1 ]; then
      outcome=installed
    elif [ "$(digest_of "$root/$name")" != "${before[$name]}" ]; then
      outcome=failed
    elif replaced "$name"; then
      outcome=failed_restored
    else
      outcome=not_started
    fi
    record_binary "$name" forward "$outcome"
  done
}

record_undo() {
  local name outcome
  for name in "${!before[@]}"; do
    if replaced "$name"; then
      outcome=installed
    elif [ "$(digest_of "$root/$name")" = "${before[$name]}" ]; then
      outcome=not_started
    else
      outcome=failed
    fi
    record_binary "$name" rollback "$outcome"
  done
}

if [ "$undo" -eq 1 ]; then
  for name in "${BINS[@]}"; do
    prev="$root/$name.prev"
    [ ! -f "$prev" ] || [ -L "$prev" ] || read_before "$name" "$prev"
  done
  trap 'record_undo || true' EXIT
  restored=0
  for name in "${BINS[@]}"; do
    dst="$root/$name"
    prev="$dst.prev"
    tmp_restore="$dst.undo.$$"
    [ -f "$prev" ] && [ ! -L "$prev" ] || continue
    prev_sha=$(sha256_of "$prev")
    install -m 0755 -- "$prev" "$tmp_restore"
    tmp_sha=$(sha256_of "$tmp_restore")
    if [ "$prev_sha" != "$tmp_sha" ]; then
      rm -f -- "$tmp_restore"
      echo "sha256_mismatch@deliver-host.sh:$LINENO: $prev" >&2
      exit 1
    fi
    activate "$tmp_restore" "$dst"
    rm -f -- "$prev"
    updated_bins+=("$name")
    echo "deliver-host: restored $dst from $prev"
    restored=$((restored + 1))
  done
  if [ "$restored" -eq 0 ]; then
    echo "deliver-host: nothing to restore in $root" >&2
    exit 1
  fi
  exit 0
fi

# Startup recovery: restore .prev if <name> is missing, and clear stale staging files.
if [ -d "$root" ]; then
  for name in "${BINS[@]}"; do
    dst="$root/$name"
    prev="$dst.prev"
    rm -f -- "$dst.new" "$dst.prev.tmp" "$dst.recover"
    if [ ! -e "$dst" ] && [ ! -L "$dst" ] && [ -f "$prev" ] && [ ! -L "$prev" ]; then
      install -m 0755 -- "$prev" "$dst.recover"
      activate "$dst.recover" "$dst"
      echo "deliver-host: recovered missing $dst from $prev"
    fi
  done
fi

built_commit=""
if [ "$no_build" -eq 0 ]; then
  head_before_build=$(clean_head)
  free=$(df -BM --output=avail "$REPO_ROOT" | tail -n 1 | tr -dc 0-9)
  if [ "$free" -lt "$DISK_FLOOR_MIB" ]; then
    echo "disk_floor@deliver-host.sh:$LINENO: ${free} MiB free, ${DISK_FLOOR_MIB} needed" >&2
    exit 3
  fi
  lock=${HOST_CARGO_LOCK:-/var/lib/agent-platform/build.lock}
  export CARGO_INCREMENTAL="${CARGO_INCREMENTAL:-0}"
  export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
  if [ "${CI:-}" != true ] && { [ -e "$lock" ] || mkdir -p -- "$(dirname "$lock")" 2>/dev/null; }; then
    (cd "$REPO_ROOT" && flock "$lock" cargo build --release --locked -p edu -p edu-academy-memory)
  else
    (cd "$REPO_ROOT" && cargo build --release --locked -p edu -p edu-academy-memory)
  fi
  # A commit names the built bytes only when the tree showed no change on both sides of the build.
  [ "$(clean_head)" != "$head_before_build" ] || built_commit=$head_before_build
fi

target_dir="${CARGO_TARGET_DIR:-$REPO_ROOT/target}"
for name in "${BINS[@]}"; do
  src="$target_dir/release/$name"
  if [ ! -f "$src" ] || [ ! -x "$src" ]; then
    echo "binary_missing@deliver-host.sh:$LINENO: $src" >&2
    exit 1
  fi
done

mkdir -p -- "$root"

for name in "${BINS[@]}"; do
  read_before "$name" "$target_dir/release/$name"
  commit[$name]=${built_commit:-${commit[$name]}}
done
# From here a failed run leaves its lines too.
trap 'record_forward 0 || true' EXIT

rollback() {
  local name dst prev
  for name in "${updated_bins[@]:-}"; do
    [ -n "$name" ] || continue
    dst="$root/$name"
    prev="$dst.prev"
    rm -f -- "$dst.new" "$dst.prev.tmp"
    if [ -f "$prev" ] && [ ! -L "$prev" ]; then
      install -m 0755 -- "$prev" "$dst.recover"
      activate "$dst.recover" "$dst"
      echo "deliver-host: rolled back $dst from $prev" >&2
    else
      rm -f -- "$dst"
      echo "deliver-host: removed failed fresh install $dst" >&2
    fi
  done
}

for name in "${BINS[@]}"; do
  src="$target_dir/release/$name"
  dst="$root/$name"
  new="$dst.new"
  prev="$dst.prev"

  src_sha=$(sha256_of "$src")
  if [ -f "$dst" ] && [ ! -L "$dst" ]; then
    dst_sha=$(sha256_of "$dst")
    if [ "$src_sha" = "$dst_sha" ]; then
      if check_health "$dst" "$name"; then
        echo "deliver-host: $name: up-to-date"
        continue
      fi
      if [ "$name" = "edu-academy-memory" ]; then
        echo "health_check_failed@deliver-host.sh:$LINENO: $dst roster (installed bytes match source)" >&2
      else
        echo "health_check_failed@deliver-host.sh:$LINENO: $dst --version (installed bytes match source)" >&2
      fi
      rollback
      exit 1
    fi
  fi

  install -m 0755 -- "$src" "$new"
  if [ "$(sha256_of "$new")" != "$src_sha" ]; then
    rm -f -- "$new"
    echo "sha256_mismatch@deliver-host.sh:$LINENO: $new" >&2
    rollback
    exit 1
  fi

  if [ -f "$dst" ] || [ -L "$dst" ]; then
    cur_sha=$(sha256_of "$dst")
    install -m 0755 -- "$dst" "$prev.tmp"
    if [ "$(sha256_of "$prev.tmp")" != "$cur_sha" ]; then
      rm -f -- "$new" "$prev.tmp"
      echo "sha256_mismatch@deliver-host.sh:$LINENO: $prev.tmp" >&2
      rollback
      exit 1
    fi
    mv -f -- "$prev.tmp" "$prev"
  fi

  activate "$new" "$dst"
  updated_bins+=("$name")

  if ! check_health "$dst" "$name"; then
    if [ "$name" = "edu-academy-memory" ]; then
      echo "health_check_failed@deliver-host.sh:$LINENO: $dst roster" >&2
    else
      echo "health_check_failed@deliver-host.sh:$LINENO: $dst --version" >&2
    fi
    rollback
    exit 1
  fi
  echo "deliver-host: installed $dst ($("$dst" --version))"
done
trap - EXIT
record_forward 1

cache_dir="${cache_arg:-${BUN_INSTALL_CACHE_DIR:-}}"
if [ -n "$cache_dir" ]; then
  command -v bun >/dev/null || { echo "bun_missing@deliver-host.sh:$LINENO: bun is not on PATH" >&2; exit 4; }
  mkdir -p -- "$cache_dir"
  export BUN_INSTALL_CACHE_DIR="$cache_dir"
  prune=(\( -path ./imported -o -path ./.git -o -path ./target -o -name node_modules \) -prune)
  while IFS= read -r lockfile; do
    dir=$(dirname "$lockfile")
    dir=${dir#./}
    (cd "$REPO_ROOT/$dir" && bun install --frozen-lockfile --ignore-scripts </dev/null)
    echo "deliver-host: bun cache refilled for $dir"
  done < <(cd "$REPO_ROOT" && find . "${prune[@]}" -o -type f -name bun.lock -print | LC_ALL=C sort)
fi

echo "deliver-host: ok"
