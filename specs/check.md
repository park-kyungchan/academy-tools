# ./check

## Purpose

`./check` at the root of the repository is its one check: an agent runs it before a push, the
stage check of a unit runs it (or one part of it), and the CI job `rust` runs it unchanged. This
contract states its modes, the parts each mode runs, the lines it prints, the skips and quarantined
tests it allows and how the TypeScript part uses a package cache. Callers rely on the lines to tell
which lock, project or package failed, and on the exit status to gate a push or a merge. The check
runs the same steps on the host and in CI: no step depends on `CI`.

## Requirements

- R1: When `./check` is run with no argument or with `all`, it shall run every part: the python
  part first, then the typescript part, then the rust part; with `all` the rust part's Cargo steps
  cover the whole workspace, with no argument the default members (which equal the workspace
  members). (no test yet; observed by the CI job `rust`, which runs `./check`)
- R2: When `./check rust` is run, it shall run, in this order: `cargo fmt --check`,
  `cargo clippy -D warnings`, the privacy scan I6 (scans `specs/`,
  `modules/academy-workbench/tools/edu-ops/src`, `modules/academy-workbench/tools/edu-ops-pdf/src`,
  and `apps/academy/dc-gang-a/src` for secret-value patterns and, when `CHECK_STUDYQ_ROSTER` is set,
  roster names, printing only file/line paths and exiting 5 on match),
  the host delivery-script test (`scripts/test-deliver-host.sh`), `cargo build` and
  `cargo test`, over the default members. The offline teacher harness, lesson eval and content tests
  run in the python part (R16), and the `edu-ops` / `edu-ops-pdf` / `dc-gang-a` TypeScript tests run
  in the typescript part (R12). (no test yet)
- R3: When `./check typescript` is run, it shall run the typescript part only, without the host's
  build lock, the disk floor or a fixture directory. (no test yet; observed by the stage check of
  a TypeScript unit)
- R4: When the typescript part runs, it shall run `bun install --frozen-lockfile --ignore-scripts`
  in the directory of every `bun.lock` outside `imported/` and print, per lock, the line
  `check: bun install <dir>: ok` or `check: bun install <dir>: exit <n>`. (no test yet)
- R5: While `BUN_INSTALL_CACHE_DIR` is set, the typescript part shall install from that cache only
  (`--offline`), and a package missing from the cache shall fail that lock's install with bun's
  message naming the package; a missing package is never skipped. (no test yet)
- R6: When the installs have run, the typescript part shall run `tsc --noEmit -p <path>` with the
  repository's pinned TypeScript (the `typescript` of the root `package.json`) for every
  `tsconfig*.json` outside `imported/` and print, per project, the line `check: tsc <path>: ok` or
  `check: tsc <path>: exit <n>`. (no test yet)
- R7: When the typescript part finds a `tsconfig*.json` under `imported/`, it shall not compile it
  and shall print `check: tsc <path>: skipped (<reason>)`, the reason naming the repository's rule
  that `imported/` is never built or tested (R7, the scope step of `.github/workflows/rust.yml`).
  No other lock or project is skipped. (no test yet)
- R8: If any install or project of the typescript part fails, `./check` shall print every lock's
  and every project's line, the output of each failed command on standard error, then
  `check: typescript: failed` and end with a non-zero status before the rust part. (no test yet)
- R9: If bun is not on `PATH` when the typescript part runs, `./check` shall end non-zero with
  `bun_missing@check:<line>` on standard error. (no test yet)
- R10: When every part the mode runs has passed, `./check` shall print `check: ok` as its last line
  and end with status 0. (no test yet)
- R11: If `./check` is given an argument other than `all`, `rust`, `typescript` or `python`, or more
  than one argument, it shall print `usage: ./check [all|rust|typescript|python]` on standard error
  and end with status 2. (no test yet)
- R12: When the projects have compiled, the typescript part shall run `bun test --no-install` once
  per package that holds test files outside `imported/`, in the package's directory, over exactly
  that package's test files less the quarantined ones (R13), and print, per package, the line
  `check: bun test <package dir>: ok` or `check: bun test <package dir>: exit <n>`, with bun's output
  on standard error when it fails. A test file is a file bun names a test (`*.test.*`, `*_test.*`,
  `*.spec.*`, `*_spec.*` with a JavaScript or TypeScript extension) outside `imported/`, `target/`,
  `node_modules/` and hidden directories; its package is the outermost directory below the root
  that holds a `package.json`, else the root (`.`). So each test file runs once, in one package, on
  the host and in CI alike. (no test yet; observed by the stage check of a TypeScript unit)
- R13: Where a test is quarantined, `./check` shall name it in its list `bun_test_quarantine` with
  its package, its file, its describe names and title (or `*` for the whole file) and the key of
  its finding in the section Quarantine below; it shall not run that test, and shall print
  `check: quarantined <package dir>/<file>: <full test name, or "the whole file"> (<finding key>)`.
  A test is quarantined only when it fails on the host or in CI for a reason that no fix of its code
  or setup within the repository's rules removes, and never deleted. (no test yet)
- R14: If an entry of `bun_test_quarantine` names a file its package no longer holds, a title that
  no longer stands in that file, or a package that holds no test files, the typescript part shall
  fail with `quarantine_stale@check: <what> (<finding key>): <reason>` on standard error. (no test
  yet)
- R15: While the tests run, a package missing from a package's `node_modules` shall fail the test
  file that imports it with bun's message naming it; bun does not install it (`--no-install`). (no
  test yet)
- R16: When `./check python` is run, it shall run the python part only (`python3 -B -m unittest
  discover -s crates/edu-academy-teacher/harness`, `python3 -B -m unittest discover -s
  evals/lesson/tests`, `python3 -B -m unittest discover -s content/tests`, and `python3 -B -m unittest discover -s
  scripts/tests`), without the host's
  build lock, the disk floor, a fixture directory, Cargo or Bun (with `ont` and `bun` on `PATH`,
  `scripts/tests/test_gang_a_real.py` runs too, else it is skipped and says so;
  `scripts/tests/test_gang_a_evening.py` is skipped without its archive; of the places where
  `scripts/tests/test_gang_a_install.py` kills the installation it tries every sixteenth, and
  `specs/gang-a/install.md` names the command for all), printing
  `check: python <suite>: ok` or `check: python <suite>: exit <n>` per suite; if any
  suite fails it shall print `check: python: failed` on standard error and exit 1. (no test yet)
- R17: If `python3` is not on `PATH` when the python part runs, `./check` shall end non-zero with
  `python_missing@check:<line>` on standard error. (no test yet)
- R18: When `.github/workflows/rust.yml` runs (not on a draft pull request), the job `light` shall
  run first on the full checkout (`fetch-depth: 0`) of `github.sha`, pin `HEAD` as a 40-hex commit
  output `commit`, decide once whether `python`, `typescript` and `cargo` run against `HEAD^1`
  using the three path lists (defaulting all three to `true` and changing a job to `false` only
  after `git diff --quiet` returns 0; running all three on `schedule`, `workflow_dispatch`, a push
  to `refs/heads/main`, an unreadable `HEAD^1`, or a failed comparison), run the two privacy steps
  of R20 and R21 unconditionally, and run `./check python` when `run_python` is `true`. The jobs
  `typescript` and `cargo` shall need `light`, run only when `light` prescribes them, check out
  `needs.light.outputs.commit` with `fetch-depth: 2`, and fail first unless that pin is 40 hex
  digits and equals `HEAD`. The required aggregate job `rust` shall run with `if: always()`
  (respecting the draft rule), need `light`, `typescript` and `cargo`, print each result with its
  expected value, and pass only when `light` is `success`, `commit` is 40 hex digits, and each of
  `typescript` and `cargo` is `success` when prescribed `true` or `skipped` when prescribed `false`
  (any other value fails). `.github/workflows/cache.yml` calls `./.github/workflows/rust.yml` on a
  push to `refs/heads/main` that changed `Cargo.lock`, `Cargo.toml`, `**/Cargo.toml`, `.cargo/**`,
  `rust-toolchain.toml` or `.github/workflows/rust.yml` (permissions `contents: read`), because only
  runs of `main` save the cache that pull requests restore. (`content/tests/test_ci_light_job.py`)
- R19: `.github/workflows/rust.yml` shall trigger on `pull_request` (`opened`, `synchronize`,
  `reopened`, `ready_for_review`), `push` on `train/**` only, `workflow_call`, `workflow_dispatch`,
  and the five-day `schedule`, keeping the push concurrency group (no `cancel-in-progress`) for
  non-PR events, permissions `contents: read` alone, and the draft rule and required check name
  `rust`. On a push to `refs/heads/train/**`, `light` shall compare `HEAD` against `HEAD^1` only
  when `HEAD` is a merge of exactly two parents whose first parent equals
  `git rev-parse --verify --quiet refs/remotes/origin/main` as fetched by the job's `fetch-depth: 0`
  checkout (no credentials, no network; if `main` moved before checkout, `HEAD^1` differs and all
  three jobs run, and if it moves afterwards, the merge train refuses the candidate because it lands
  only on the present tip); otherwise (including when `refs/remotes/origin/main` is absent or
  returns no 40-hex commit) it runs all three jobs. The build steps (`./check`, the toolchain, the
  cache) do not change. (`content/tests/test_ci_light_job.py`)
- R20: Every run of `.github/workflows/rust.yml` that runs jobs (not a draft pull request's) shall run
  the privacy scan I6 and `scripts/check_private_data.py` unconditionally in the job `light`,
  whatever paths the change touched (a docs-only or content-only change included): `CHECK_I6_ROOTS`
  names the text directories `docs`, `content`, `specs`, `evals`, `ontology`,
  `releases` and `scripts`, and the aggregate `rust` requires `light` to succeed. The roster-name
  part of I6 needs `CHECK_STUDYQ_ROSTER`, which CI never holds: it stays a check of the host.
  (`content/tests/test_ci_light_job.py`)
- R21: When `./check` runs in any mode (`CHECK_I6_ROOTS` apart), and in the CI job `light`,
  `scripts/check_private_data.py` shall fail when a file other than code (`.ts`, `.tsx`, `.js`, `.mjs`, `.cjs`, `.py`,
  `.sh`, `.rs`) below a directory with `private` as a word of its name (parted by `-`, `_`, `.` or a space)
  is added or changed, whether tracked, staged, in a commit of the branch or in a merge resolution; files tracked when the rule arrived are listed by the sha256 of their path in
  `scripts/private-data-grandfathered.sha256` and may stay or be deleted. It prints path hashes only,
  and a failure exits 1. (`content/tests/test_private_data_check.py`)
- R22: No job of `.github/workflows/rust.yml` shall be skipped because the same head passed before:
  only the scope decision of `light` against `HEAD^1` (R18, R19) decides, because an earlier pass
  tested the head against the base of its time, which a retarget changes.
  (`content/tests/test_ci_no_shortcut.py`)


## Interface

- Forms: `./check`, `./check all`, `./check rust`, `./check typescript`, `./check python`; callable
  from any directory or as `bash <path>`.
- Lines on standard output: `check: python <suite>: ok|exit <n>`, `check: bun install <dir>: ok|exit <n>`,
  `check: tsc <path>: ok|exit <n>`, `check: tsc <path>: skipped (<reason>)`,
  `check: bun test <package dir>: ok|exit <n>`,
  `check: quarantined <package dir>/<file>: <name> (<finding key>)`, `check: ok`. `<dir>`, `<path>`
  and `<package dir>` are relative to the root of the repository; the root itself is `.`.
- The quarantine list: the array `bun_test_quarantine` in `check`, one entry
  `<package dir>|<file>|<describe names>|<title or *>|<finding key>` per test or whole file.
- Environment: `BUN_INSTALL_CACHE_DIR` (R5); `CI` (the fixture parent of the rust part only),
  `CHECK_FIXTURE_BASE`, `HOST_CARGO_LOCK`, `CHECK_I6_ROOTS`, `CHECK_STUDYQ_ROSTER` as the header of
  `check` states.
- Exit status: 0 on success, 1 when the python or typescript part fails, 2 on a usage error, 3 under
  the disk floor, 5 when I6 fails; a failing rust step ends with that step's status.
- Test file: none yet; the stage check of a unit observes the lines.

## Not included

- Which CI job runs `./check` and with which runner is not part of this contract; CI runs it
  unchanged, except R18 and R19, which say how `light` decides and verifies the jobs for each event.
- The lifecycle scripts of packages do not run (`--ignore-scripts`).
- Nothing under `imported/` is installed or compiled; no line is printed for a lock there.
- The check does not fill or change the package cache, and does not decide which CI job runs which
  mode, except R18 and R19, which say how `light` decides and verifies the jobs for each event.

## Quarantine

Each finding below is the reason one entry of `bun_test_quarantine` does not run. It is closed by the
change that makes the test pass, which removes the entry in the same pull request.

The list is empty.

- check-F1: (closed) The test read two catalogues of textbook samples that no maintained directory held. It went out with the
  sample schema when the repository became public.
- check-F2: (closed) The quarantined `MCP C2` test in `apps/academy/dc-gang-a/tests/lms/academyFollowupComposition.test.ts` exercised the retired `academy-mcp` server boundary and was removed when `academy-mcp` was retired.
- check-F3: (closed) The test needed a checkout of agent-platform that nothing provides. It went out with the module's
  `context/` when the repository became public.
