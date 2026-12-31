# Sourced by scripts/deliver-host.sh and edu-ops's install-worker.sh: the install record
# (specs/host/install-record.md). One JSON line for each installed file, in a file beside what was
# installed. The store's `install` type does not admit these installs, so nothing here calls the store.

record_repository=park-kyungchan/academy-tools

# record_value <text>: a JSON string, or null for the empty text.
record_value() {
  local v=$1
  [ -n "$v" ] || { printf 'null'; return 0; }
  v=${v//\\/\\\\}
  v=${v//\"/\\\"}
  printf '"%s"' "$v"
}

# record_write <script> <file> <kind> <commit> <what> <from> <to> <outcome>: appends one line. A line that
# cannot be appended is said and never changes the status of the installation: this always returns 0.
record_write() {
  local script=$1 file=$2 line
  line=$(printf '{"at":"%s","kind":"%s","repository":"%s","commit":%s,"what":%s,"from":%s,"to":%s,"outcome":"%s"}' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$3" "$record_repository" "$(record_value "$4")" "$(record_value "$5")" \
    "$(record_value "$6")" "$(record_value "$7")" "$8")
  if [ -L "$file" ] || { [ -e "$file" ] && [ ! -f "$file" ]; } ||
    ! (umask 077 && printf '%s\n' "$line" >>"$file" && chmod 0600 "$file") 2>/dev/null; then
    echo "record_missing@$script:${BASH_LINENO[0]}: $file (the line was not appended; the installation is not affected)" >&2
  fi
  return 0
}

# record_commit_of <file> <digest>: the commit of the newest installed line that read <digest> back, if any.
record_commit_of() {
  local file=$1 digest=$2
  [ -n "$digest" ] && [ -f "$file" ] && [ ! -L "$file" ] || return 0
  { grep -F "\"to\":\"$digest\",\"outcome\":\"installed\"" -- "$file" 2>/dev/null || true; } |
    sed -n 's/.*"commit":"\([0-9a-f]\{40\}\)".*/\1/p' | tail -n 1
}

# record_status <script> <file>: the lines as they were written.
record_status() {
  local script=$1 file=$2
  if [ ! -e "$file" ] && [ ! -L "$file" ]; then
    echo "record_missing@$script:${BASH_LINENO[0]}: $file (no installation is recorded there)" >&2
    return 1
  fi
  if [ -L "$file" ] || [ ! -f "$file" ] || ! cat -- "$file" 2>/dev/null; then
    echo "record_unreadable@$script:${BASH_LINENO[0]}: $file (a regular file is expected; read it as root)" >&2
    return 1
  fi
}
