# Bulk Import/Review Tool Upskill Lab

This guide turns the import tool into a training lab for the staged-import pipeline: upload, map columns, validate rows, review, approve, commit idempotently, and roll back. The whole backend is [server/src/index.ts](../server/src/index.ts), 55 lines long. This guide traces every line, records what actually happens when you call each route, and builds the missing pipeline stages as exercises you can test with plain Node.

How to read it:

- **Code beats prose.** Line numbers refer to the committed files.
- **Verified versus inferred.** HTTP behaviour quoted here comes from running the server (see [Verification Notes](#verification-notes)). Install and dev commands are inferred from `package.json` and were not run.

## 1. What Is Actually Here

| Pipeline stage | In running code? | Where |
| --- | --- | --- |
| Upload | Creates a batch record. **The `csv` text is validated as a string and then discarded** | [index.ts:23-28](../server/src/index.ts) |
| Parse CSV into staging rows | **No.** Only the two seed rows exist | [index.ts:13-16](../server/src/index.ts) |
| Map columns | Stores the mapping and sets `MAPPED`. **The mapping is never applied or checked** | [index.ts:30-37](../server/src/index.ts) |
| Validate rows | **No validator.** The seed rows carry pre-written `errors` | index.ts:14-15 |
| Review rows | `GET /api/batches/:id/rows` | [index.ts:21](../server/src/index.ts) |
| Approve | **No.** `APPROVED` exists in the schema enum only | [schema.prisma:14](../server/prisma/schema.prisma) |
| Commit valid rows | Yes, but **not idempotent**, no status gate, raw (unmapped) data | [index.ts:39-45](../server/src/index.ts) |
| Roll back | Yes: removes committed records with the batch ID. Status is not updated | [index.ts:47-53](../server/src/index.ts) |
| Read committed records | **No route** | none |
| Authentication or approval permission | **None** | whole file |
| UI calling the API | **No.** Hardcoded rows, including a "Grace" row the API never had | [App.tsx:1-5](../client/src/App.tsx) |

The schema describes the full pipeline well: `ImportStatus` has six states, `StagingRow` has `raw`, `normalized`, `errors`, and `committed`, and `ImportedRecord` has `@@unique([batchId, externalKey])` for idempotency. The runtime implements a thin slice of it.

## 2. Fast Track

| Goal | Command | Status |
| --- | --- | --- |
| Install | `npm install` from the parent monorepo root | Inferred, not run |
| Run API | `npm run dev -w @learning/bulk-import-review-tool-server` (port 4037 or `$PORT`) | Inferred |
| Run UI | `npm run dev -w @learning/bulk-import-review-tool-client` | Inferred |
| Seed | `npm run seed -w @learning/bulk-import-review-tool-server` | Inferred. [seed.ts](../server/prisma/seed.ts) exports `{ rows: 128, invalidRows: 7 }` and writes nothing; the API has 2 rows |

Both `tsconfig.json` files extend `../../../tsconfig.base.json`, which exists only in the parent `newcodex3` monorepo. The server's `package.json` lists an unused `@learning/shared`.

## 3. Complete Backend Trace

### 3.1 Boot (lines 1-10)

`express.json({ limit: "4mb" })` is the only app in this family that raises the body limit, because CSV content travels inside JSON. That makes 4 MB the de facto maximum file size. It is a reasonable instinct, but a production importer uploads the file separately (multipart or a presigned URL) and parses it asynchronously, rather than holding megabytes of JSON-escaped CSV in one request.

### 3.2 State (lines 12-17)

- `batch-1` (`contacts-july.csv`) starts in `VALIDATED` with mapping `{ Email: "email", Name: "name" }`.
- Two staging rows: row 1 (Ada, no errors) and row 2 (`not-an-email`, `["email is invalid"]`).
- `committed: unknown[]` holds the "production" records.

### 3.3 Reads (lines 20-21)

`GET /api/batches` lists all batches. `GET /api/batches/:id/rows` filters staging rows by batch. An unknown batch returns `[]`, not 404.

### 3.4 `POST /api/batches` (lines 23-28)

```ts
const input = z.object({ sourceName: z.string(), csv: z.string() }).parse(req.body);
const batch = { id: `batch-${batches.length + 1}`, sourceName: input.sourceName, status: "UPLOADED", mapping: {} };
```

`input.csv` is required and then never used. Verified: uploading `"Email,Name\ngrace@example.com,Grace\n"` created `batch-2`, and `GET /api/batches/batch-2/rows` returned `[]`. The earlier docs said "creates batch from CSV payload; parser not implemented". The second half is the important half.

### 3.5 `POST /api/batches/:id/map` (lines 30-37)

- Accepts `mapping: Record<string, string>` (source column to target field). `{"Email": 5}` was rejected with a 500 `ZodError` (verified).
- Does not check that the source columns exist or that required targets are covered. `{"Nope":"email"}` was accepted (verified).
- **Sets `MAPPED` regardless of the current status.** Verified: re-mapping `batch-1` *after* it was committed moved it from `COMMITTED` back to `MAPPED`. A committed import should be immutable.

### 3.6 `POST /api/batches/:id/commit` (lines 39-45)

```ts
const validRows = rows.filter((row) => row.batchId === req.params.batchId && row.errors.length === 0);
validRows.forEach((row) => committed.push({ id: crypto.randomUUID(), batchId: row.batchId, data: row.raw }));
const batch = batches.find((item) => item.id === req.params.batchId);
if (batch) batch.status = "COMMITTED";
res.status(202).json({ committed: validRows.length });
```

What it gets right: it filters out rows with errors (the "invalid rows do not commit" recipe holds), and every committed record carries `batchId`, which is the provenance that makes rollback possible.

What it misses:

- **Not idempotent.** Committing `batch-1` twice returned `{committed: 1}` both times and created two records for Ada. A later rollback reported `removed: 2` (verified). StagingRow has a `committed` flag in the schema (line 37) and ImportedRecord a unique `(batchId, externalKey)` (line 47); neither is used.
- **No status gate.** A batch in `UPLOADED` (never mapped, no rows) was "committed" with 0 rows and its status became `COMMITTED` (verified). There is no `APPROVED` step to require.
- **Unknown batch IDs succeed.** `batch-404` returned `202 {committed: 0}` (verified). The status update is skipped silently because `batch` is undefined.
- **Commits raw data, not mapped data.** `data: row.raw` keeps the CSV headers (`Email`, `Name`). The mapping (`Email -> email`) is never applied, so the target system would receive the wrong field names.
- **`202 Accepted` is misleading.** The work finished synchronously. 202 means "queued, check later"; this should be 200 (or a real job, as in E10).

### 3.7 `POST /api/batches/:id/rollback` (lines 47-53)

- Iterates **backwards** while splicing. That is the correct way to remove items from an array in place: iterating forwards would skip the element after each removal. A good small lesson.
- Removes only records with the matching `batchId`, so rollback is correctly scoped.
- Does **not** set the batch to `ROLLED_BACK`, so `batch-1` still showed its previous status afterwards (verified). It also does not check that the batch exists. A second rollback returns `removed: 0`, which happens to be idempotent.
- In a real system, rollback is only safe if nothing has changed the imported records since. If a user edited Ada after import, deleting the record destroys their edit. That is the "rollback strategy for related records" senior project.

## 4. Concept Chapters

### 4.1 The staged-import pipeline

```text
upload -> parse -> map -> normalize + validate -> review -> approve -> commit -> (rollback)
          [none]   [stored, unused]  [none]       [rows API] [none]    [yes]     [yes]
```

Each arrow is a place where untrusted user data becomes slightly more trusted. Staging tables exist so that *nothing* reaches production records until the last two steps, and so that users see row-level errors before committing.

### 4.2 CSV is harder than `split(",")`

```ts
// Illustrative, not repo code: the classic bug.
text.split("\n").map((line) => line.split(","));
```

This breaks on quoted commas (`"Lovelace, Ada"`), escaped quotes (`"He said ""hi"""`), newlines inside quotes, CRLF line endings, a byte-order mark, and trailing blank lines. The E2 reference parser handles quotes, escaped quotes, commas, and CRLF. Its test shows the naive split producing three fields from a two-column row. In production, use a maintained parser library. Writing one once is how you learn why.

### 4.3 Mapping and normalization

A mapping is configuration supplied by the user, so it must be validated too:

| Check | Example failure |
| --- | --- |
| Every required target is mapped | `email` mapped, `name` not |
| Every source column exists in the file | `{"Nope": "email"}` (accepted today) |
| No target is mapped twice | two columns both mapped to `email` |
| Values are normalized | trim spaces, lowercase emails |

Normalization output belongs in `StagingRow.normalized` (schema line 35), and commit should write `normalized`, never `raw`.

### 4.4 Idempotency keys for imports

"Re-running a commit should not duplicate records" needs a key that identifies a record across attempts. The schema's choice is `(batchId, externalKey)`. The external key is usually something from the data (a normalized email, a customer number) or the row number. The E5 reference commit uses a `Map` keyed by `batchId|lowercased email`: the second commit adds 0 records. In a database, the unique constraint plus `INSERT ... ON CONFLICT DO NOTHING` gives the same guarantee even under concurrent commits.

### 4.5 The batch state machine

| From | Allowed next |
| --- | --- |
| UPLOADED | MAPPED |
| MAPPED | MAPPED (re-map), VALIDATED |
| VALIDATED | MAPPED (re-map), APPROVED |
| APPROVED | COMMITTED |
| COMMITTED | ROLLED_BACK |
| ROLLED_BACK | none |

Two transitions observed in the verification run are illegal under this table: `UPLOADED -> COMMITTED` and `COMMITTED -> MAPPED`.

### 4.6 Schema versus runtime drift

| Concept | schema.prisma | index.ts |
| --- | --- | --- |
| `ImportStatus` (6 states) | enum | strings; `APPROVED` and `ROLLED_BACK` never set |
| `ImportBatch.createdById` | required | absent |
| `StagingRow.normalized` | present | absent |
| `StagingRow.committed` | present | absent, which is why commit is not idempotent |
| `ImportedRecord.externalKey` + unique | present | absent |
| IDs | `cuid()` | `batch-N`; committed records use `randomUUID()` |

## 5. Feature Traces

### Flow: Upload and Map

| Step | Owner | File:line | What happens | Risk |
| --- | --- | --- | --- | --- |
| Receive | Express | index.ts:10 | JSON up to 4 MB | Size cap is implicit |
| Validate | zod | index.ts:24 | `sourceName`, `csv` strings | `csv` discarded |
| Create batch | memory | index.ts:25-26 | `UPLOADED`, empty mapping | No rows staged |
| Map | handler | index.ts:31-35 | Store mapping, set `MAPPED` | No column checks; status regression |

### Flow: Commit and Roll Back

| Step | Owner | File:line | What happens | Risk |
| --- | --- | --- | --- | --- |
| Select | handler | index.ts:40 | Rows of this batch with no errors | Unknown batch gives 0 rows, still 202 |
| Write | memory | index.ts:41 | One record per valid row, with `batchId` | Duplicates on repeat; raw data |
| Status | handler | index.ts:42-43 | `COMMITTED` if the batch exists | No approval gate |
| Rollback | handler | index.ts:49-51 | Reverse splice by `batchId` | Status not updated |

## 6. Pattern Cards

### Pattern: Stage Before Commit

**Problem:** CSVs are messy and user-controlled.
**In this repo:** staging rows exist (seeded) and are separate from `committed`.
**Failure modes seen here:** no parser fills the staging rows, and commit writes raw rather than normalized data.

### Pattern: Row-Level Errors

**Problem:** Users need actionable import feedback.
**In this repo:** `errors: string[]` per row, readable via the rows route.
**Failure modes:** errors are hardcoded, and nothing computes them.

### Pattern: Batch Rollback

**Problem:** Bulk mistakes need reversal.
**In this repo:** provenance by `batchId` and a scoped reverse-splice rollback.
**Failure modes:** duplicates from repeated commits are also rolled back (fine), but status is never `ROLLED_BACK`, and post-import edits would be lost.

## 7. Exercise Ladder

Each exercise has a **Goal** and a **Check**. Items marked *(plain node)* need only Node 22. The reference solutions for E2, E3, E5, and E6 passed with `node --test` (4 tests). The rest need the monorepo install.

**E1. Watch the duplicate** *(read + run)*
Goal: commit `batch-1` twice, then roll back.
Check: you see `{committed:1}` twice and `{removed:2}`. Explain which schema fields (`StagingRow.committed`, `ImportedRecord.externalKey`) would have prevented the duplicate.

**E2. Parse CSV properly** *(plain node)*
Goal: write `parseCsv(text)` that returns `[{ rowNumber, raw }]`, handling quoted commas, doubled quotes, and CRLF, and skipping blank lines.
Check: `'Email,Name\r\nada@example.com,"Lovelace, Ada"\r\n"x@y.z","He said ""hi"""\r\n'` yields two rows with `Name` values `Lovelace, Ada` and `He said "hi"`. Show that a naive `split(",")` gives 3 fields for the first data row.

**E3. Validate and apply the mapping** *(plain node)*
Goal: write `normalize(raw, mapping)` that rejects unmapped required targets and unknown source columns, then returns `{ data, errors }` with trimmed values.
Check: `{Nope:"email"}` reports `unknown columns: Nope`, `{Email:"email"}` alone reports `unmapped: name`, and `" ada@example.com "` normalizes to `ada@example.com` with no errors.

**E4. Wire parse + validate into upload**
Goal: on `POST /api/batches`, parse `csv` into staging rows. On map, compute `normalized` and `errors` for every row and set `VALIDATED`.
Check: uploading the Grace CSV and mapping it gives `GET /rows` one row with a normalized email and no errors.

**E5. Idempotent commit** *(plain node, then wire it in)*
Goal: commit keyed by `batchId|lowercased email`, skipping existing keys, and write `normalized` data.
Check: committing twice adds 1 then 0. Rolling back `batch-1` leaves `batch-2`'s records untouched.

**E6. Enforce the state machine** *(plain node, then wire it in)*
Goal: encode the table in section 4.5 and reject illegal transitions with 409.
Check: committing an `UPLOADED` batch returns 409, re-mapping a `COMMITTED` batch returns 409, and rollback sets `ROLLED_BACK`.

**E7. Approval step**
Goal: add `POST /api/batches/:id/approve`, allowed only from `VALIDATED`, recording an approver from an `x-user-id` header.
Check: commit without approval returns 409, and the approver is visible on the batch.

**E8. 404s and honest statuses**
Goal: return 404 for unknown batches on rows, map, commit, and rollback, and change commit's 202 to 200 while it is synchronous.
Check: `batch-404` commit returns 404, and no status changes.

**E9. Error report download**
Goal: `GET /api/batches/:id/errors.csv` lists the row number, column, and message for each invalid row, escaping cells that start with `= + - @`.
Check: row 2 appears with `email is invalid`. A name of `=SUM(A1)` is exported as `'=SUM(A1)`.

**E10. Asynchronous import (design + build)**
Goal: make upload return 202 with a batch in `UPLOADED`, and have a `setInterval` worker parse and validate it in chunks of 500 rows, updating progress counts.
Check: a 5,000-row CSV reports progress 500, 1000, ... 5000, and the API stays responsive meanwhile. Now 202 is honest.

**E11. Limits**
Goal: reject uploads over 10,000 rows or 2 MB of CSV, and any row with more columns than the header, with clear 400 messages.
Check: each limit has a test, and the error says which limit was hit.

**E12. Wire the review UI**
Goal: make [App.tsx](../client/src/App.tsx) fetch `/api/batches/batch-1/rows`, add an invalid-only filter, and show the batch status in the step bar.
Check: the hardcoded Grace row disappears (the API never had it), and the step bar highlights the real status.

## 7a. Reproduce the Probes

From the monorepo, after `npm install`, start the API (port 4037) and send these requests in order. The table records what the verification run observed and what each row should become after the exercises. It is the quickest regression suite for this app.

| # | Request | Body | Observed | After E4-E8 |
| --- | --- | --- | --- | --- |
| 1 | `POST /api/batches` | `{"sourceName":"new.csv","csv":"Email,Name\ngrace@example.com,Grace\n"}` | 201, `batch-2`, `UPLOADED` | 201 |
| 2 | `GET /api/batches/batch-2/rows` | none | `[]` | one staged Grace row |
| 3 | `POST /api/batches/batch-2/commit` | none | 202 `{committed:0}`, status becomes `COMMITTED` | 409 (not approved) |
| 4 | `POST /api/batches/batch-1/commit` | none | 202 `{committed:1}` | 409 until approved, then 200 `{committed:1}` |
| 5 | same again | none | 202 `{committed:1}` (duplicate) | 200 `{committed:0}`, or 409 because it is already committed |
| 6 | `POST /api/batches/batch-404/commit` | none | 202 `{committed:0}` | 404 |
| 7 | `POST /api/batches/batch-1/map` | `{"mapping":{"Nope":"email"}}` | 200, status `MAPPED` | 409 (committed) or 400 (unknown column) |
| 8 | `POST /api/batches/batch-1/rollback` | none | 200 `{removed:2}` | 200 `{removed:1}`, status `ROLLED_BACK` |
| 9 | same again | none | 200 `{removed:0}` | 409 (already rolled back) or 200 `{removed:0}`; document which |
| 10 | `POST /api/batches/batch-1/map` | `{"mapping":{"Email":5}}` | 500 HTML `ZodError` | 400 JSON |

Row 5 versus row 8 is the clearest demonstration in the app: the duplicate created in row 5 is why rollback removed 2 records for a batch with only one valid row.

## 8. Senior Review Findings

| ID | Finding | Evidence | Impact | Fix |
| --- | --- | --- | --- | --- |
| F1 | Uploaded CSV is discarded | index.ts:24-25; `batch-2` rows were `[]` | Import does not import | E2, E4 |
| F2 | Commit not idempotent | index.ts:40-41; two commits gave two Ada records | Duplicate production records | E5 |
| F3 | No status gate; illegal transitions | `UPLOADED -> COMMITTED` and `COMMITTED -> MAPPED` observed | Unreviewed data committed; history rewritten | E6, E7 |
| F4 | Mapping stored but never applied or validated | index.ts:34, 41 (`data: row.raw`) | Wrong field names downstream | E3 |
| F5 | Unknown batch IDs succeed | `batch-404` commit returned 202 | Silent no-ops hide client bugs | E8 |
| F6 | Rollback does not mark `ROLLED_BACK` | index.ts:47-53 | Status lies after rollback | E6 |
| F7 | 202 for synchronous work | index.ts:44 | Clients poll for nothing | E8 or E10 |
| F8 | No auth or approver | whole file | Anyone can commit or roll back | Auth + E7 |
| F9 | Validation errors return 500 HTML | `{"Email":5}` mapping returned 500 | Poor UX | JSON error handler |

Strengths to keep: invalid rows are excluded from commit, every committed record carries batch provenance, rollback is scoped and splices safely backwards, and there is an explicit body-size limit.

## 9. Cross-Stack Comparison (TypeScript vs the `-net` twin)

| Concern | TypeScript (this repo) | .NET twin `Program.cs` |
| --- | --- | --- |
| CSV parsing | none (csv discarded) | none (`Csv` bound, unused) |
| Idempotent commit | **no** | **yes**: `!row.Committed` filter, and the flag is set per row |
| External key | none | `Raw["Email"]`, or `row-N` |
| Status after commit | `COMMITTED` | **unchanged** (never set) |
| Rollback | removes records; status unchanged | `RemoveAll` + resets `Committed`, so re-commit is possible |
| Record IDs | `randomUUID()` | `rec-{Count+1}`, which can **duplicate** after a partial rollback (rec-1 for A, rec-2 for B; roll back A; the next record is rec-2 again) |
| Unknown batch commit | 202, 0 rows | 202, 0 rows |
| Body limit | 4 MB JSON | framework default request size (*verify*) |
| Concurrency | single thread | `List<T>` and the row flags mutated across threads; two concurrent commits can both see `Committed == false` |

## 10. Debugging Scenarios

1. **"We imported the file but no rows appear."** That is F1. The `csv` field is ignored. Until E4, only the two seed rows exist.
2. **"Duplicate contacts after import."** Someone clicked commit twice (F2). Count records per `batchId`; rollback will remove all of them, duplicates included.
3. **"A committed batch shows as MAPPED."** Someone re-mapped after commit (F3). There is no transition check.
4. **"Imported records have `Email` and `Name` keys instead of `email` and `name`."** Commit writes `raw`, not mapped data (F4).
5. **"Commit says 202 but nothing changed."** Check the batch ID. Unknown IDs succeed with `committed: 0` (F5).
6. **"Rollback removed records but the batch still says COMMITTED."** That is F6.

## 11. Contribution Practice

Good first tickets: E8, F6 (set `ROLLED_BACK`), a JSON error handler, `GET /api/batches/:id/records`, and wiring the UI to the rows route.

Mid-level tickets: E2-E5 (parse, map, validate, idempotent commit), E6 + E7 (state machine + approval), E9 (error report).

Senior projects: E10 (async chunked import with progress), resumable imports, rollback for records that were edited after import, and an import audit trail.

## 12. Interview Prep From This App

- **System design:** "Design a customer import tool for a CRM." Cover staging, mapping validation, row-level errors, idempotent commit with unique keys, approval, async processing, and rollback semantics.
- **Code review:** given lines 39-45, name three defects (idempotency, status gate, raw data).
- **Concept:** why splice backwards (section 3.7).
- **Trade-off:** rollback by deletion versus compensating updates when records may have been edited after import.

## 13. Risk Register

| Risk | Evidence | Impact | Confidence | Suggested fix |
| --- | --- | --- | --- | --- |
| CSV parser omitted | index.ts:24-25, probe | Not functional import | High (run) | E2, E4 |
| Duplicate commits | index.ts:40-41, probe | Duplicate records | High (run) | E5 |
| Commit not transactional once persisted | index.ts:41 is a loop of writes | Partial writes | High (design) | DB transaction |
| Rollback in memory | index.ts:17 | Lost provenance on restart | Medium | Persist records |
| No approval gate | index.ts:39-44 | Unreviewed data in production | High (run) | E6, E7 |

## Verification Notes

Refined on 2026-10-06 against the committed code.

What was run:

- `server/src/index.ts` was copied to a scratch folder, its imports were pointed at already-installed Express 4.22, zod 3.25, and cors 2.8, and helmet was replaced by a pass-through stub (security headers were **not** verified). The copy was run with `node --experimental-strip-types` (Node 22.16) and probed with `fetch`: the upload with no rows, the double commit (1, 1, then rollback removed 2), the `UPLOADED` and `batch-404` commits, the post-commit re-map, the unchanged status after rollback, and the 500 on a numeric mapping value.
- The E2, E3, E5, and E6 reference solutions passed with `node --test` (4 tests).

Not run: `npm install`, `tsc`, Prisma, Vite, the React client, and the .NET twin.
