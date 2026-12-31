# Install records of the host installers

## Purpose

What the Academy runs on this host, and since when, is read from a record that the installers
write, not from links and notes. `scripts/deliver-host.sh` installs the binaries `edu` and
`edu-academy-memory`; `modules/academy-workbench/tools/edu-ops/scripts/install-worker.sh` installs
the `edu-ops` release. Each appends one JSON line for each installed file to a file beside what it
installed, and prints that file with `--status`. The line uses the names and the values of the
store's object type `install`, which does not admit these installs today (`## Not included`).

## Requirements

- R1: When `deliver-host.sh` has put every binary in place and each passed its health check, it shall append one line for each binary, also for one that was already up to date, with `kind` `forward`, `outcome` `installed`, `what` the installed path and `to` the digest read from that path; a later failure of the Bun cache refill shall leave those lines as they are. Tests: `record_one_line_for_each_binary`, `record_stays_installed_when_the_cache_refill_fails`.
- R2: The `commit` of a forward line of `deliver-host.sh` shall be the checkout's `HEAD` only when that run built the binaries and `git status` showed no change before and after the build; otherwise the commit an earlier line with `outcome` `installed` recorded for the installed digest, else null. Tests: `record_commit_of_a_clean_build`, `record_no_commit_for_a_build_of_a_changed_tree`, `record_commit_of_bytes_recorded_before`.
- R3: The `from` of a line of `deliver-host.sh` shall be the commit an earlier installed line recorded for the digest read before the first replacement, else that digest, else null when no file was there. Tests: `record_from_names_what_was_there`.
- R4: When a run of `deliver-host.sh` fails after it began to install, it shall append one line for each binary with the `outcome` a read of the path decides: `failed_restored` when the file was replaced and is as before, `not_started` when it was never replaced and is as before, else `failed`. A run that ends before (usage, disk floor, build, a missing release binary) shall append none. Tests: `record_failed_restored_after_a_rollback`, `record_none_before_the_installation`.
- R5: `deliver-host.sh --undo` shall append one line with `kind` `rollback` for each binary it set out to restore, `commit` being the one recorded for the restored digest, else null; a call that found nothing to restore shall append none. Tests: `record_undo_as_a_rollback`.
- R6: A record file shall have mode 0600, owned by the user that runs the installer (root on the host), and lines shall only be appended. Tests: `record_one_line_for_each_binary`, `install_worker_records_the_release`.
- R7: When a line cannot be appended, the installer shall print `record_missing@<script>:<line>: <file>` on standard error and end with the exit status the installation itself has. A record path that is a symbolic link or no regular file is not written. Tests: `record_that_cannot_be_written_fails_no_installation`, `install_worker_succeeds_without_a_record`.
- R8: Writing a record shall run neither `ont` nor `ap`. Tests: `record_calls_no_store`, `install_worker_records_the_release`.
- R9: `--status` of either installer shall print the record's lines as they were written and change nothing; with no record it shall end 1 with `record_missing`, with a record it cannot read 1 with `record_unreadable`, and with another option 2 with the usage line. Tests: `record_status_prints_the_lines`, `install_worker_status_prints_the_record`.
- R10: After an installation `install-worker.sh` shall append one line with `kind` `forward`, `what` `<base>/current/edu-ops.mjs`, `commit` the checkout's `HEAD`, `from` the `sourceCommit` that `<base>/current/provenance.json` named before (else the digest of the bundle that was there, else null) and `to` the `sourceCommit` it names afterwards. Tests: `install_worker_records_the_release`.
- R11: When `install-worker.sh` fails after it began to write under `<base>`, it shall append that line with `outcome` `not_started` when `current` reads as before, else `failed`; a run that ends before (not root, a changed or unmerged tree, a failed build, missing packages) shall append none. Tests: `install_worker_records_a_failed_run`.
- R12: `install-worker.sh` with an argument other than `--status` alone shall end 2 with the usage line before it does anything. Tests: `install_worker_refuses_other_arguments`.

## Interface

### Forms

```text
scripts/deliver-host.sh --status [--root <dir>]
modules/academy-workbench/tools/edu-ops/scripts/install-worker.sh --status
```

### Record files

| Installer | File |
| --- | --- |
| `deliver-host.sh` | `<root>/deliver-host.installs.jsonl`, `<root>` as `--root` (default `/usr/local/bin`) |
| `install-worker.sh` | `<base>/installs.jsonl`, `<base>` as `EDU_OPS_WORKER_BASE` (default `/opt/edu-ops`) |

### A line

One JSON object, its members in this order (the values here are invented):

```json
{"at":"2001-02-03T04:05:06Z","kind":"forward","repository":"park-kyungchan/academy-tools","commit":"0000000000000000000000000000000000000000","what":"/usr/local/bin/edu","from":null,"to":"1111111111111111111111111111111111111111111111111111111111111111","outcome":"installed"}
```

`at` is the time the line was written, UTC. `kind` is `forward` or `rollback`. `commit`, `from` and
`to` are a commit (40 hex), a SHA-256 digest (64 hex) or null. `outcome` is `installed`,
`not_started`, `failed_restored` or `failed`.

### Tests

`scripts/test-deliver-host.sh` (the `record_*` functions) and
`modules/academy-workbench/tools/edu-ops/tests/install-record.test.ts` (the `install_worker_*`
tests).

## Not included

- An `install` object in the store. `start_install` of `lifecycle-platform`'s work schema takes a
  target that is an `installed_artifact`, and those are indexed from four listed paths, none of
  them one of these; it needs the role `deliver`, which is `ap deliver`'s, or the owner's word for
  that one target and install; and a forward attempt needs the accepting review of the merged head.
- A change made by hand: a `current` link moved back, a copied binary.
- `scripts/install-content.sh` (the skills) and `scripts/install-edu-ops.sh` run by itself (the
  root wrapper): they write no record.
