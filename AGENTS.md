# Working in academy-tools

Shared host rules: `/root/.agents/AGENTS.md`. Repo overview: `README.md`. Classroom practice locators: `docs/academy-practical-entry.md`.

## What this is

Tooling for Academy lesson operations. Live route: `edu-ops` CLI (`modules/academy-workbench/tools/edu-ops`, bundled into `/opt/edu-ops/current/` by `scripts/install-worker.sh`, paired with `modules/academy-workbench/tools/edu-ops-pdf`) + `edu-academy-memory` (`ontology/academy-memory.schema.json`, `academy_memory@5`: SQL functions `sql_roster_overview`, `sql_student_brief`, `sql_observation_coverage`, `sql_student_grades`; `observations`/`counselings` views; set `ONT_ROLE=academy` for direct `ont fn`). The legacy TypeScript MCP server (`academy_operations` / `modules/academy-workbench/tools/academy-mcp`) has been retired. The Rust workspace is the active migration; host delivery runs via `scripts/deliver-host.sh` (Apollo Plan/HealthGate/Rollback).

## The check & parallel CI

Run targeted checks locally before pushing (`./check` takes the build lock and fixture dir automatically; do not wrap in `flock` or point `CHECK_FIXTURE_BASE` under `/tmp`):
- `./check python` — Python checks (no Rust lock; a small part of the cuts of `scripts/tests/test_gang_a_install.py`, which kills the installation at every step; after a change of `scripts/gang-a-install` run every cut: `GANG_A_PART=1/1 python3 -B scripts/tests/test_gang_a_install.py`).
- `./check typescript` — Bun/TypeScript checks (`apps/academy` + `modules/academy-workbench`, including `edu-ops` and `edu-ops-pdf`).
- `./check rust` — Rust format, clippy, unit/ledger tests (`cargo` workspace).
- `./check` (or `./check all`) — full suite.

GitHub Actions runs `light` first (privacy checks, scope decision, and `./check python` when prescribed), then `typescript` and `cargo` in parallel when prescribed, gated by the aggregate job `rust`.

## Contracts you can break

| Contract | Where | Relied on by |
| --- | --- | --- |
| Record store, ledger, bounds, refusal codes | `docs/academy-record-cutover.md` | `edu-academy-core`, `edu-academy-teacher`, live driver |
| `academy` & `academy_memory` schemas | `ontology/academy.schema.json`, `ontology/academy-memory.schema.json` | Store files & `edu-academy-memory` |
| Engine pin (`ont*` `rev` in `Cargo.toml`) | `lifecycle-platform` (`engine/`) | `edu-academy-ontology` ledger tests |
| Shared LMS account lock | `docs/academy-account-lock.md` | `edu-ops` worker & lesson sessions |
| Live driver & `edu-academy-memory` CLIs | `crates/edu-academy-sources/README.md`, `crates/edu-academy-memory/README.md` | Lesson sessions & skills |
| Crate-owned fixtures & hashes | `docs/fixture-ownership.md` | Workspace tests |

Any contract change must state so in the PR and include a test that fails on the old behavior.

## Frozen boundaries

- **Frozen**: `crates/edu-academy-mcp` was removed in PR #167 of the private predecessor. Keep `modules/`, `apps/`, `migration/` until retirement conditions hold; do not restore retired Bun harnesses or custom gates. Live entrypoints use `apps/academy/dc-gang-a/`.

## This repository is public

- **Never commit** credentials, tokens, a name or a record of a student, a parent or a colleague, a real payload, the contents of a real book, an address (the learning system's public one apart), a login or a project id of a real host, or a description of a weakness in a system that others run. Every fixture is invented. What is pushed once stays public, also after it is deleted.
- **Workflows** take no secret, hold `contents: read`, use hosted standard runners and never `pull_request_target`; what a run prints or uploads is open to everybody (`content/tests/test_workflows_public.py`).
- **Real books**: `modules/academy-workbench/tools/edu-ops/data/` holds invented books for the tests. An installation takes the real ones from `EDU_OPS_TEXTBOOK_DIR` on the server and refuses the invented ones or none (`specs/edu-ops/real-books.md`).
- **Programs of the LMS's pages** are the vendor's and stay out. The tests use invented ones (`apps/academy/dc-gang-a/tests/lms/inventedPagePrograms.ts`) with pins of their own; the production pins are held to the real programs by `lmsPagePins.test.ts`, which skips that test openly where `ACADEMY_LMS_PAGE_DIR` (default `/root/workspace/private/lms-page-source`) is absent. After a change of a pin, run it where they are.
- **Predecessor**: this repository began on 2026-12-31 with the files of a private one, without its history. Its records, designs and research stay on the server; a name such as "academy-platform #366" or a commit before that day means the predecessor.
- **Host effects**: Do not mutate installed bundles, host configs, or LMS state as a side effect of source edits. DailyRecord authoring separates drafts, review, save, and transmission (`apps/academy/dc-gang-a/docs/daily-record-authoring-policy.md`).

## Pull request

One mergeable PR per unit of work (description = plan + verification). Never force-push. Review policy: `REVIEW.md`.
