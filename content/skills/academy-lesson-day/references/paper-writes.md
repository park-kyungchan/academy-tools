# Paper, CISM & Clinic Writes (Reference)

Read this reference only when executing a weekly CISM write, creating/printing a wrong-note or clinic paper, creating/assigning an FA or unit-exam paper, or rendering an existing paper PDF. Every write happens only on explicit teacher request in the current session, after dry-run planning and teacher approval of `planSha256`, and when no hold in the day's `STATE.md` forbids it.

Keep every worker file (`--input`, `--pat-list`, `--plan`, `--out`, `--draft`) under `/var/lib/academy-read/edu-ops/files/`, owned by uid 10000, using absolute paths.

## 1. Weekly CISM Write (`edu-ops cism plan|save|reconcile`)

Run only when the teacher asks to update a weekly CISM (principal-only; colleague `--teacher` is forbidden on writes):

1. **Read current state.** `edu-ops cism get --date <YYYY-MM-DD> --fresh` to inspect each field's `fieldRef`, `fieldName`, and current `value`.
2. **Plan (0 writes).** Write the teacher-approved changes JSON (`{ instruction, requestRef?, changes: [{ fieldRef|fieldName, after, before?, edit?: "fill_empty"|"complete_existing_narrative", evidenceRefs: [...] }] }`) to a file under `/var/lib/academy-read/edu-ops/files/`, then run:
   ```sh
   edu-ops cism plan --date <YYYY-MM-DD> --input <changes.json> --out <cism-plan.json>
   ```
   - Verifies live CISM state, wire hash, existing-value preservation (non-empty fields refuse `cism_existing_value_preserved` unless `class_mode === "0"` or `narrative` with `edit: "complete_existing_narrative"`), and any unsettled legacy/v4 dispatch (`cism_uncertain_dispatch`).
   - Emits `planSha256` bound to the exact changes and 15-minute `expiresAt`.
3. **Approve & Save.** Show the diff and `planSha256` to the teacher. Only after explicit approval:
   ```sh
   edu-ops cism save --plan <cism-plan.json> --approve <planSha256>
   ```
   - Opens a fresh write session, checks live drift, records each dispatch durably before its single POST (0 auto-retries), records raw HTTP ack, and confirms live readback.
   - On `status: "unverified"` (exit 3), stop immediately: run `edu-ops cism reconcile --plan <cism-plan.json>` (read-only) and `edu-ops cism get --date <d> --fresh` before any follow-up; never retry automatically.

## 2. Wrong-Note (`오답지`) & Clinic Paper (`클리닉지`) Creation (`edu-ops clinic plan|save|reconcile`)

Never call one by the other's name: a pupil who got the `오답클리닉` still needs the `유사클리닉` (`lesson plan` marks such a section `wrongNote` and keeps it as a candidate). For routine multi-section lesson clinics (`multiply` or `divide`), `edu-ops lesson plan --clinic-mode multiply|divide` + `lesson apply --gate G1` handles saves and merged PDF rendering together. For single-attempt `custom` (`--pat-list`), `divide`, `advance`, or book wrong-note (`book_incorrect`) papers, use `edu-ops clinic`:

### Phase 1: `edu-ops clinic plan` (0 writes)
- **Clinic paper (`클리닉지`)**; mode `multiply` or `divide` is a `유사클리닉` (similar items), `custom` is chosen types and the teacher names it (before a retest `재시험클리닉`):
  ```sh
  edu-ops clinic plan <student> --testing-no <n> --mode multiply|divide|custom \
    [--similar-count <n>] [--pat-list <pats.json>] [--advance] [--advance-count <n>] [--no-similar] \
    --out <clinic-plan.json>
  ```
  (`--pat-list` JSON array: `[{ "pat_no": <id>, "d4_cnt": 0, "d3_cnt": 2, "d2_cnt": 1, "d1_cnt": 0 }]`.)
- **Wrong-note paper (`오답지`)**, the `오답클리닉` (the very items that were wrong):
  ```sh
  edu-ops clinic plan <student> --course-key <k> --book-no <n> [--testing-nos <n1,n2,...>] \
    --out <wrong-note-plan.json>
  ```
- Returns `change`, `postedParameters`, `testingSources` (for `book_incorrect`), and `planSha256` valid for 15 minutes. Refuses `clinic_no_wrong_items` on 100-point attempts and `reconcile_blocks_retry` if an earlier attempt on the same scope is still open in `/var/lib/academy-gated-writes/ledger.jsonl`.

Item count: `multiply` x1 makes one similar item per distinct wrong pattern (`pat_no`), not one per wrong item; confirm the count from `confirmedItems` after save.

### Phase 2: `edu-ops clinic save`
Show `change` and `postedParameters` to the teacher. Only after explicit approval:
```sh
edu-ops clinic save --plan <clinic-plan.json> --approve <planSha256>
```
- Saves once (1 POST, 0 auto-retries), confirms read-only scope readback, and caches `print_list` permanently in `/opt/data/profiles/dc-gang-a-dev/artifacts/clinic-write/reprint/<attemptId>.json`.
- Render PDFs separately after commit (credential-free): `edu-ops pdf merge --clinic <attemptId> --variant both --dispose d4 --output <pdf>`.

### Outcomes, Reconciliation & Refusal Codes

| Outcome / Code | Meaning & Next Step |
| --- | --- |
| `status: 'saved'` | LMS answered a non-empty `print_list`, readback confirmed scope, and `reprintCached: true` kept the reprint entry (`attemptId`, `confirmedItems`). |
| `clinic_nothing_created` | LMS answered `{result: 'OK', print_list: []}`: no paper created; the attempt is closed absent and does not block a fresh plan. |
| `status: 'unverified'` (exit 3) | Readback did not confirm the write. Never call save again; run `edu-ops clinic reconcile --plan <file>` (read-only) to settle by readback. |
| `reconcile_blocks_retry` | An open `write_dispatched`/`response_unparsed` attempt cannot be decided automatically. Inspect the LMS with the teacher; never retry blindly. |
| `public_scope_forbidden`, `approval_expired`, `approval_plan_mismatch`, `ledger_unavailable`, `wire_hash_mismatch` | Ended with 0 writes: report the code and stop. |

## 3. FA / Unit-Exam Paper (`시험지`) Creation & Assignment (`edu-ops exam`)

Run only when the teacher asks to create and assign an exam paper (`testgubun`: `1161` 현행 월말평가, `1260` 선행 월말평가, etc.):

1. **Draft & Curate (0 writes):** `edu-ops exam draft --test-name <n> --test-gubun <id> --candidates <json> --out <draft.json>` -> `edu-ops exam curate --draft <draft.json> ... --out <draft2.json>`.
2. **Decoupled Save (Steps A+B only, 0 assignments):**
   - `edu-ops exam save --draft <draft.json> --dry-run --plan-out <save-plan.json>` (0 writes, emits `planSha256`).
   - Teacher approval -> `edu-ops exam save --draft <draft.json> --plan <save-plan.json> --approve <planSha256>` -> returns `paperNo`.
3. **Decoupled Assign (Step C only, individual students `iden=1`; class targets refuse `class_target_deferred`):**
   - `edu-ops exam assign --paper-no <n> --targets <targets.json> --dry-run --plan-out <assign-plan.json>`.
   - Teacher approval -> `edu-ops exam assign --paper-no <n> --plan <assign-plan.json> --approve <planSha256>`.
4. **Reusable test pool (`exam pool-save`, 1 to 60 `sbj`/`des` items):** `--draft <f> --title2 <t> --dry-run --plan-out <pool-plan.json>` -> teacher approval -> the same with `--plan` and `--approve` -> returns `poolNo`.
5. **Effect unknown (`status: unverified`, a killed run, or `reconcile_blocks_retry`): never send again.** Each save, pool-save and assign is recorded before its first request.
   - `edu-ops exam reconcile --plan <the same plan file>` reads the server (0 writes) and names the state: `confirmed` (with the number; go on), `not_found` (a new send needs a valid approval), or `uncertain` with its reason; follow its `nextAction` (within 60 seconds of the send: run it again later; `made_by_another_plan`: use the plan file with the `planSha256` it names).
   - `uncertain` with an `abandonSha256`: the read did not settle it (for example the server acknowledged the save and does not show it; a page that could not be read may be readable later, so read once more). Look in the LMS with the teacher. Only on the teacher's explicit word that it is not there: `--abandon <attemptId> --approve <its abandonSha256>`. `edu-ops exam reconcile` without a plan lists what is open; `--plan-lost` only when the plan file is gone and cannot be written again.
   - `attempt.notRecorded` in a send's output (StudyReport and notice too): the attempt record could not be written. Before any new send of that target, look in the LMS with the teacher, whatever `reconcile` says.

## 4. Rendering Existing Papers (`edu-ops pdf paper` / `edu-ops pdf merge`)

Only when the teacher asks to render an existing paper (`인쇄용 시험지`, `정답지`, `채점지`) or saved clinic paper (0 LMS writes, runs credential-free on 2-Tier PC/GCP router):
- Single paper, one call: `edu-ops pdf merge --paper-no <paperNo> --variant student|answer|both --output <pdf>` (one source renders the paper alone, DT/ZT included). `edu-ops pdf paper` takes only a built `--input <json>` (`{item, principal}`); it has no `--paper-no`.
- Merged clinic paper: `edu-ops pdf merge --clinic <attemptId,...> --variant student|answer|both --dispose d4 --output <pdf>`.
- Refusals: `pc_unreachable` (teacher's PC is off — offer `--target auto|gcp`), `pc_busy` (teacher is currently printing there).
