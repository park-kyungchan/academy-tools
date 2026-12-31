#!/usr/bin/env bash
# Tests scripts/deliver-host.sh in a scratch temporary directory without root or host mutation:
# forward install, idempotency, failed-readback auto-rollback, startup .prev recovery, and --undo.
set -euo pipefail

REPO_ROOT=$(cd -- "$(dirname -- "$(realpath "$0")")/.." && pwd -P)
DELIVER="$REPO_ROOT/scripts/deliver-host.sh"

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT

unset BUN_INSTALL_CACHE_DIR CARGO_TARGET_DIR

fail() {
  echo "test-deliver-host: FAILED: $*" >&2
  exit 1
}

sha() {
  sha256sum "$1" | cut -d' ' -f1
}

write_stub() {
  local path=$1 version_out=$2 exit_code=${3:-0} roster_exit=${4:-0}
  mkdir -p -- "$(dirname "$path")"
  cat > "$path" <<EOF
#!/usr/bin/env bash
if [ "\${1:-}" = "--version" ]; then
  printf '%s\n' "$version_out"
  exit $exit_code
fi
if [ "\${1:-}" = "roster" ]; then
  if [ -n "\${STUB_ROSTER_LOG:-}" ]; then
    printf '%s store=%s ont=%s\n' "\$0 \$*" "\${EDU_ACADEMY_STORE-<unset>}" "\${EDU_ONT_BIN-<unset>}" >> "\$STUB_ROSTER_LOG"
  fi
  printf 'stu-invented\tclass_slot=slot-1\tmemory_as_of=-\n'
  exit "\${STUB_ROSTER_EXIT:-$roster_exit}"
fi
exit 2
EOF
  chmod 0755 "$path"
}

target="$tmp/target"
root="$tmp/bin"

# 1. Usage errors and missing release binaries.
rc=0
"$DELIVER" --bogus >/dev/null 2>&1 || rc=$?
[ "$rc" -eq 2 ] || fail "expected exit 2 on unknown option, got $rc"

rc=0
"$DELIVER" --undo --no-build --root "$root" >/dev/null 2>&1 || rc=$?
[ "$rc" -eq 2 ] || fail "expected exit 2 on --undo + --no-build, got $rc"

rc=0
CARGO_TARGET_DIR="$target" "$DELIVER" --root "$root" --no-build >/dev/null 2>&1 || rc=$?
[ "$rc" -ne 0 ] || fail "expected non-zero when release binaries are missing"

# 2. Fresh forward install (v1).
write_stub "$target/release/edu" "edu 0.0.0-v1"
write_stub "$target/release/edu-academy-memory" "edu-academy-memory 0.0.0-v1"

roster_log="$tmp/roster.log"
: > "$roster_log"
out=$(STUB_ROSTER_LOG="$roster_log" EDU_ACADEMY_STORE="$tmp/caller-store" EDU_ONT_BIN="$tmp/caller-ont" CARGO_TARGET_DIR="$target" "$DELIVER" --root "$root" --no-build)
[ "$("$root/edu" --version)" = "edu 0.0.0-v1" ] || fail "v1 edu version mismatch"
[ "$("$root/edu-academy-memory" --version)" = "edu-academy-memory 0.0.0-v1" ] || fail "v1 memory version mismatch"
[ -s "$roster_log" ] || fail "expected health check to run edu-academy-memory roster"
grep -q "roster" "$roster_log" || fail "expected roster command in health check log"
grep -q "store=<unset> ont=<unset>" "$roster_log" || fail "health check inherited EDU_ACADEMY_STORE or EDU_ONT_BIN: $(cat "$roster_log")"
! grep -q "stu-invented" <<<"$out" || fail "health check leaked roster output"
[ ! -e "$root/edu.prev" ] || fail "fresh install should not create edu.prev"
[ ! -e "$root/edu.new" ] || fail "stale edu.new left behind"

edu_v1_sha=$(sha "$root/edu")
mem_v1_sha=$(sha "$root/edu-academy-memory")

# 3. Upgrade forward install (v1 -> v2).
write_stub "$target/release/edu" "edu 0.0.0-v2"
write_stub "$target/release/edu-academy-memory" "edu-academy-memory 0.0.0-v2"

CARGO_TARGET_DIR="$target" "$DELIVER" --root "$root" --no-build >/dev/null
[ "$("$root/edu" --version)" = "edu 0.0.0-v2" ] || fail "v2 edu version mismatch"
[ "$("$root/edu-academy-memory" --version)" = "edu-academy-memory 0.0.0-v2" ] || fail "v2 memory version mismatch"
[ "$(sha "$root/edu.prev")" = "$edu_v1_sha" ] || fail "edu.prev does not match v1"
[ "$(sha "$root/edu-academy-memory.prev")" = "$mem_v1_sha" ] || fail "edu-academy-memory.prev does not match v1"

edu_v2_sha=$(sha "$root/edu")
mem_v2_sha=$(sha "$root/edu-academy-memory")

# 4. Idempotency: re-running with v2 keeps v2 installed and preserves v1 in .prev.
out=$(CARGO_TARGET_DIR="$target" "$DELIVER" --root "$root" --no-build)
grep -q "deliver-host: edu: up-to-date" <<<"$out" || fail "expected edu up-to-date line"
grep -q "deliver-host: edu-academy-memory: up-to-date" <<<"$out" || fail "expected edu-academy-memory up-to-date line"
[ "$(sha "$root/edu")" = "$edu_v2_sha" ] || fail "idempotent run changed edu"
[ "$(sha "$root/edu.prev")" = "$edu_v1_sha" ] || fail "idempotent run overwrote edu.prev"
[ "$(sha "$root/edu-academy-memory.prev")" = "$mem_v1_sha" ] || fail "idempotent run overwrote memory.prev"

# 4b. Health check failing on identical bytes exits 1 without rewriting .prev or dst.
rc=0
err=$(STUB_ROSTER_EXIT=2 CARGO_TARGET_DIR="$target" "$DELIVER" --root "$root" --no-build 2>&1 >/dev/null) || rc=$?
[ "$rc" -eq 1 ] || fail "expected exit 1 when identical bytes fail roster health check, got $rc"
grep -q "roster" <<<"$err" || fail "expected identical-bytes health failure to mention roster: $err"
! grep -q "stu-invented" <<<"$err" || fail "identical-bytes health failure leaked roster output"
[ "$(sha "$root/edu-academy-memory")" = "$mem_v2_sha" ] || fail "identical-bytes health failure changed edu-academy-memory"
[ "$(sha "$root/edu-academy-memory.prev")" = "$mem_v1_sha" ] || fail "identical-bytes health failure overwrote edu-academy-memory.prev"
[ "$(sha "$root/edu")" = "$edu_v2_sha" ] || fail "identical-bytes health failure changed edu"
[ "$(sha "$root/edu.prev")" = "$edu_v1_sha" ] || fail "identical-bytes health failure overwrote edu.prev"
[ ! -e "$root/edu-academy-memory.new" ] && [ ! -e "$root/edu-academy-memory.prev.tmp" ] || fail "stale staging file after identical-bytes health failure"

# 5. Failed-readback auto-rollback: edu v3 passes, edu-academy-memory fails roster even with --version ok -> both revert to v2.
write_stub "$target/release/edu" "edu 0.0.0-v3"
write_stub "$target/release/edu-academy-memory" "edu-academy-memory 0.0.0-bad" 0 2

rc=0
err=$(CARGO_TARGET_DIR="$target" "$DELIVER" --root "$root" --no-build 2>&1 >/dev/null) || rc=$?
[ "$rc" -eq 1 ] || fail "expected exit 1 on failed roster health check, got $rc"
grep -q "roster" <<<"$err" || fail "expected health check failure to mention roster: $err"
! grep -q "stu-invented" <<<"$err" || fail "failed health check leaked roster output"
[ "$("$root/edu" --version)" = "edu 0.0.0-v2" ] || fail "edu did not roll back to v2"
[ "$("$root/edu-academy-memory" --version)" = "edu-academy-memory 0.0.0-v2" ] || fail "memory did not roll back to v2"
[ "$(sha "$root/edu")" = "$edu_v2_sha" ] || fail "edu sha mismatch after rollback"
[ "$(sha "$root/edu-academy-memory")" = "$mem_v2_sha" ] || fail "memory sha mismatch after rollback"
[ ! -e "$root/edu.new" ] && [ ! -e "$root/edu-academy-memory.new" ] || fail "stale .new after rollback"

# Also test edu failing --version readback triggers rollback.
write_stub "$target/release/edu" "wrong-package 0.0.0-bad"
write_stub "$target/release/edu-academy-memory" "edu-academy-memory 0.0.0-v2"
rc=0
CARGO_TARGET_DIR="$target" "$DELIVER" --root "$root" --no-build >/dev/null 2>&1 || rc=$?
[ "$rc" -eq 1 ] || fail "expected exit 1 on wrong edu --version, got $rc"
[ "$(sha "$root/edu")" = "$edu_v2_sha" ] || fail "edu sha mismatch after --version rollback"

# 6. Startup recovery when <name> is missing and <name>.prev exists.
write_stub "$target/release/edu" "edu 0.0.0-v2"
write_stub "$target/release/edu-academy-memory" "edu-academy-memory 0.0.0-v2"
rm -f -- "$root/edu"
out=$(CARGO_TARGET_DIR="$target" "$DELIVER" --root "$root" --no-build)
grep -q "deliver-host: recovered missing $root/edu from $root/edu.prev" <<<"$out" || fail "expected startup recovery line"
[ "$("$root/edu" --version)" = "edu 0.0.0-v2" ] || fail "startup recovery + install did not restore edu v2"

# 7. --undo restores .prev (v1) over current (v2), and second --undo exits 1.
# Reset .prev to v1 cleanly by installing v1 then v2 first.
write_stub "$target/release/edu" "edu 0.0.0-v1"
write_stub "$target/release/edu-academy-memory" "edu-academy-memory 0.0.0-v1"
CARGO_TARGET_DIR="$target" "$DELIVER" --root "$root" --no-build >/dev/null
write_stub "$target/release/edu" "edu 0.0.0-v2"
write_stub "$target/release/edu-academy-memory" "edu-academy-memory 0.0.0-v2"
CARGO_TARGET_DIR="$target" "$DELIVER" --root "$root" --no-build >/dev/null

"$DELIVER" --undo --root "$root" >/dev/null
[ "$(sha "$root/edu")" = "$edu_v1_sha" ] || fail "--undo did not restore edu v1"
[ "$(sha "$root/edu-academy-memory")" = "$mem_v1_sha" ] || fail "--undo did not restore memory v1"
[ ! -e "$root/edu.prev" ] && [ ! -e "$root/edu-academy-memory.prev" ] || fail "--undo left .prev behind"

rc=0
"$DELIVER" --undo --root "$root" >/dev/null 2>&1 || rc=$?
[ "$rc" -eq 1 ] || fail "expected exit 1 when nothing to undo, got $rc"

# 8. Build path with HOST_CARGO_LOCK and a cargo shim (no real cargo build).
shim="$tmp/shim"
mkdir -p "$shim"
cat > "$shim/cargo" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$*" > "$tmp/cargo.args"
EOF
chmod 0755 "$shim/cargo"
: > "$tmp/build.lock"
PATH="$shim:$PATH" HOST_CARGO_LOCK="$tmp/build.lock" CARGO_TARGET_DIR="$target" "$DELIVER" --root "$root" >/dev/null
[ "$(cat "$tmp/cargo.args")" = "build --release --locked -p edu -p edu-academy-memory" ] || fail "unexpected cargo args: $(cat "$tmp/cargo.args")"
[ "$("$root/edu" --version)" = "edu 0.0.0-v2" ] || fail "build path did not install edu v2"

# 9. The install record (specs/host/install-record.md). Each function uses its own scratch root.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR

# A scratch checkout holding the delivery scripts, so that its HEAD and its status are the test's own.
fixture_repo="$tmp/repo"
mkdir -p "$fixture_repo/scripts"
cp "$DELIVER" "$REPO_ROOT/scripts/install-record.sh" "$fixture_repo/scripts/"
fixture_git() {
  git -C "$fixture_repo" -c user.name=test -c user.email=test@example.invalid \
    -c commit.gpgsign=false -c core.hooksPath=/dev/null "$@"
}
fixture_git init -q
fixture_git add scripts
fixture_git commit -q -m one

# Shims: `cargo` "builds" the stubs of $STUB_BUILD, `df` reports room, `ont` and `ap` note any call.
record_shim="$tmp/record-shim"
mkdir -p "$record_shim"
cat > "$record_shim/cargo" <<'EOF'
#!/usr/bin/env bash
[ -z "${STUB_CARGO_FAIL:-}" ] || exit 101
mkdir -p "$CARGO_TARGET_DIR/release"
cp "$STUB_BUILD"/edu "$STUB_BUILD"/edu-academy-memory "$CARGO_TARGET_DIR/release/"
EOF
printf '#!/bin/sh\nprintf "Avail\\n999999M\\n"\n' > "$record_shim/df"
printf '#!/bin/sh\necho "ont $*" >> "%s/store-calls"\nexit 1\n' "$tmp" > "$record_shim/ont"
printf '#!/bin/sh\necho "ap $*" >> "%s/store-calls"\nexit 1\n' "$tmp" > "$record_shim/ap"
chmod 0755 "$record_shim"/*

stubs() {
  local dir=$1 version=$2 memory_roster=${3:-0}
  write_stub "$dir/edu" "edu 0.0.0-$version"
  write_stub "$dir/edu-academy-memory" "edu-academy-memory 0.0.0-$version" 0 "$memory_roster"
}

# built <root> <version>: build the stubs of <version> from the scratch checkout and install them.
built() {
  stubs "$tmp/build-$2" "$2"
  PATH="$record_shim:$PATH" HOST_CARGO_LOCK="$tmp/build.lock" CARGO_TARGET_DIR="$tmp/record-target" \
    STUB_BUILD="$tmp/build-$2" "$fixture_repo/scripts/deliver-host.sh" --root "$1" >/dev/null
}

# prebuilt <root> <dir> [args]: install the binaries already in <dir>/release.
prebuilt() {
  local r=$1 t=$2
  shift 2
  PATH="$record_shim:$PATH" CARGO_TARGET_DIR="$t" "$fixture_repo/scripts/deliver-host.sh" --root "$r" --no-build "$@"
}

record_file() { echo "$1/deliver-host.installs.jsonl"; }

lines() {
  if [ -f "$(record_file "$1")" ]; then wc -l < "$(record_file "$1")"; else echo 0; fi
}

# member <root> <binary> <name>: the member of the newest line for <root>/<binary> ("null" when it is null).
member() {
  local line
  line=$(grep -F "\"what\":\"$1/$2\"" "$(record_file "$1")" | tail -n 1)
  [ -n "$line" ] || fail "no record line for $1/$2"
  sed -E "s/.*\"$3\":(null|\"([^\"]*)\").*/\1/; s/^\"(.*)\"\$/\1/" <<<"$line"
}

expect_member() {
  local got
  got=$(member "$1" "$2" "$3")
  [ "$got" = "$4" ] || fail "${FUNCNAME[1]}: $2 $3 = $got, expected $4"
}

# spec: specs/host/install-record.md#R1
# spec: specs/host/install-record.md#R6
record_one_line_for_each_binary() {
  local r="$tmp/r1" t="$tmp/r1-target" b
  stubs "$t/release" v1
  prebuilt "$r" "$t" >/dev/null
  [ "$(lines "$r")" -eq 2 ] || fail "record: expected 2 lines, got $(lines "$r")"
  [ "$(stat -c %a "$(record_file "$r")")" = 600 ] || fail "record: mode is not 0600"
  for b in edu edu-academy-memory; do
    expect_member "$r" "$b" kind forward
    expect_member "$r" "$b" outcome installed
    expect_member "$r" "$b" repository park-kyungchan/academy-tools
    expect_member "$r" "$b" from null
    expect_member "$r" "$b" commit null
    expect_member "$r" "$b" to "$(sha "$r/$b")"
  done
  grep -qE '^\{"at":"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z","kind":' "$(record_file "$r")" || fail "record: no UTC time"
  prebuilt "$r" "$t" >/dev/null
  [ "$(lines "$r")" -eq 4 ] || fail "record: an up-to-date run did not append, $(lines "$r") lines"
  expect_member "$r" edu outcome installed
  expect_member "$r" edu from "$(sha "$r/edu")"
}

# spec: specs/host/install-record.md#R2
record_commit_of_a_clean_build() {
  local r="$tmp/r2" head
  head=$(fixture_git rev-parse HEAD)
  built "$r" c1
  expect_member "$r" edu commit "$head"
  expect_member "$r" edu-academy-memory commit "$head"
}

# spec: specs/host/install-record.md#R2
record_no_commit_for_a_build_of_a_changed_tree() {
  local r="$tmp/r3"
  : > "$fixture_repo/scripts/not-committed"
  built "$r" dirty
  rm "$fixture_repo/scripts/not-committed"
  expect_member "$r" edu commit null
  expect_member "$r" edu outcome installed
}

# spec: specs/host/install-record.md#R2
record_commit_of_bytes_recorded_before() {
  local r="$tmp/r4" head
  head=$(fixture_git rev-parse HEAD)
  built "$r" c4
  prebuilt "$r" "$tmp/record-target" >/dev/null
  expect_member "$r" edu commit "$head"
  expect_member "$r" edu from "$head"
}

# spec: specs/host/install-record.md#R3
record_from_names_what_was_there() {
  local r="$tmp/r5" first second unrecorded
  mkdir -p "$r"
  stubs "$r" unrecorded
  unrecorded=$(sha "$r/edu")
  first=$(fixture_git rev-parse HEAD)
  built "$r" c5
  expect_member "$r" edu from "$unrecorded"
  fixture_git commit -q --allow-empty -m two
  second=$(fixture_git rev-parse HEAD)
  built "$r" c6
  expect_member "$r" edu from "$first"
  expect_member "$r" edu commit "$second"
}

# spec: specs/host/install-record.md#R1
record_stays_installed_when_the_cache_refill_fails() {
  local r="$tmp/r6" t="$tmp/r6-target" rc=0
  stubs "$t/release" v1
  mkdir -p "$fixture_repo/pkg"
  : > "$fixture_repo/pkg/bun.lock"
  printf '#!/bin/sh\nexit 1\n' > "$tmp/record-shim/bun"
  chmod 0755 "$tmp/record-shim/bun"
  prebuilt "$r" "$t" --cache "$tmp/r6-cache" >/dev/null 2>&1 || rc=$?
  rm -rf "$fixture_repo/pkg" "$tmp/record-shim/bun"
  [ "$rc" -ne 0 ] || fail "record: the cache refill was expected to fail"
  [ "$(lines "$r")" -eq 2 ] || fail "record: expected 2 lines, got $(lines "$r")"
  expect_member "$r" edu outcome installed
}

# spec: specs/host/install-record.md#R4
record_failed_restored_after_a_rollback() {
  local r="$tmp/r7" t="$tmp/r7-target" rc=0 v1
  stubs "$t/release" v1
  prebuilt "$r" "$t" >/dev/null
  v1=$(sha "$r/edu")
  stubs "$t/release" bad 2
  prebuilt "$r" "$t" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 1 ] || fail "record: expected exit 1, got $rc"
  expect_member "$r" edu outcome failed_restored
  expect_member "$r" edu to "$v1"
  expect_member "$r" edu-academy-memory outcome failed_restored
  # The first binary fails: the second was never replaced.
  write_stub "$t/release/edu" "wrong-package 0.0.0"
  rc=0
  prebuilt "$r" "$t" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 1 ] || fail "record: expected exit 1, got $rc"
  expect_member "$r" edu outcome failed_restored
  expect_member "$r" edu-academy-memory outcome not_started
}

# spec: specs/host/install-record.md#R4
record_none_before_the_installation() {
  local r="$tmp/r8" rc=0
  mkdir -p "$r"
  prebuilt "$r" "$tmp/r8-nothing" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 1 ] || fail "record: expected exit 1 for a missing binary, got $rc"
  rc=0
  STUB_CARGO_FAIL=1 built "$r" nobuild 2>/dev/null || rc=$?
  [ "$rc" -ne 0 ] || fail "record: the build was expected to fail"
  [ ! -e "$(record_file "$r")" ] || fail "record: a line for a run that installed nothing"
}

# spec: specs/host/install-record.md#R5
record_undo_as_a_rollback() {
  local r="$tmp/r9" first second rc=0 v1
  first=$(fixture_git rev-parse HEAD)
  built "$r" u1
  v1=$(sha "$r/edu")
  fixture_git commit -q --allow-empty -m three
  second=$(fixture_git rev-parse HEAD)
  built "$r" u2
  "$fixture_repo/scripts/deliver-host.sh" --undo --root "$r" >/dev/null
  [ "$(lines "$r")" -eq 6 ] || fail "record: expected 6 lines after --undo, got $(lines "$r")"
  expect_member "$r" edu kind rollback
  expect_member "$r" edu outcome installed
  expect_member "$r" edu commit "$first"
  expect_member "$r" edu from "$second"
  expect_member "$r" edu to "$v1"
  expect_member "$r" edu-academy-memory kind rollback
  "$fixture_repo/scripts/deliver-host.sh" --undo --root "$r" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 1 ] || fail "record: expected exit 1 when nothing to undo, got $rc"
  [ "$(lines "$r")" -eq 6 ] || fail "record: a line for an --undo that restored nothing"
}

# spec: specs/host/install-record.md#R7
record_that_cannot_be_written_fails_no_installation() {
  local r="$tmp/r10" t="$tmp/r10-target" rc=0 err
  stubs "$t/release" v1
  mkdir -p "$(record_file "$r")"
  err=$(prebuilt "$r" "$t" 2>&1 >/dev/null) || fail "record: an unwritable record failed the installation: $err"
  grep -q "record_missing@deliver-host.sh:[0-9]*: $(record_file "$r")" <<<"$err" || fail "record: missing record not said: $err"
  [ "$("$r/edu" --version)" = "edu 0.0.0-v1" ] || fail "record: v1 not installed"
  rmdir "$(record_file "$r")"
  : > "$tmp/r10-elsewhere"
  ln -s "$tmp/r10-elsewhere" "$(record_file "$r")"
  stubs "$t/release" v2
  err=$(prebuilt "$r" "$t" 2>&1 >/dev/null) || fail "record: a linked record failed the installation"
  grep -q record_missing <<<"$err" || fail "record: a linked record was not said to be missing"
  [ ! -s "$tmp/r10-elsewhere" ] || fail "record: wrote through a symbolic link"
  err=$("$fixture_repo/scripts/deliver-host.sh" --undo --root "$r" 2>&1 >/dev/null) || fail "record: an unwritable record failed --undo"
  grep -q record_missing <<<"$err" || fail "record: --undo did not say that the record is missing"
  stubs "$t/release" bad 2
  prebuilt "$r" "$t" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 1 ] || fail "record: a failed installation changed its exit status to $rc"
}

# spec: specs/host/install-record.md#R8
record_calls_no_store() {
  local r="$tmp/r11" t="$tmp/r11-target"
  rm -f "$tmp/store-calls"
  stubs "$t/release" v1
  prebuilt "$r" "$t" >/dev/null
  stubs "$t/release" v2
  prebuilt "$r" "$t" >/dev/null
  PATH="$record_shim:$PATH" "$fixture_repo/scripts/deliver-host.sh" --undo --root "$r" >/dev/null
  [ ! -e "$tmp/store-calls" ] || fail "record: the store was called: $(cat "$tmp/store-calls")"
}

# spec: specs/host/install-record.md#R9
record_status_prints_the_lines() {
  local r="$tmp/r12" t="$tmp/r12-target" rc=0 out before
  out=$("$fixture_repo/scripts/deliver-host.sh" --status --root "$r" 2>&1) || rc=$?
  [ "$rc" -eq 1 ] && grep -q "record_missing@" <<<"$out" || fail "record: --status without a record: $rc $out"
  [ ! -e "$r" ] || fail "record: --status created the root"
  stubs "$t/release" v1
  prebuilt "$r" "$t" >/dev/null
  before=$(cat "$(record_file "$r")")
  out=$("$fixture_repo/scripts/deliver-host.sh" --status --root "$r")
  [ "$out" = "$before" ] || fail "record: --status did not print the lines: $out"
  [ "$(cat "$(record_file "$r")")" = "$before" ] || fail "record: --status changed the record"
  for extra in --undo --no-build "--cache $tmp/x"; do
    rc=0
    # shellcheck disable=SC2086
    "$fixture_repo/scripts/deliver-host.sh" --status --root "$r" $extra >/dev/null 2>&1 || rc=$?
    [ "$rc" -eq 2 ] || fail "record: --status $extra: expected exit 2, got $rc"
  done
  rm "$(record_file "$r")"
  mkdir "$(record_file "$r")"
  rc=0
  out=$("$fixture_repo/scripts/deliver-host.sh" --status --root "$r" 2>&1) || rc=$?
  [ "$rc" -eq 1 ] && grep -q "record_unreadable@" <<<"$out" || fail "record: --status of an unreadable record: $rc $out"
}

record_one_line_for_each_binary
record_commit_of_a_clean_build
record_no_commit_for_a_build_of_a_changed_tree
record_commit_of_bytes_recorded_before
record_from_names_what_was_there
record_stays_installed_when_the_cache_refill_fails
record_failed_restored_after_a_rollback
record_none_before_the_installation
record_undo_as_a_rollback
record_that_cannot_be_written_fails_no_installation
record_calls_no_store
record_status_prints_the_lines

echo "test-deliver-host: ok"
