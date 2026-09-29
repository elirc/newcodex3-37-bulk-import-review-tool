# Bulk Import/Review Tool Upskill Lab

This guide turns the import tool into a training lab for CSV uploads, column mapping, staging rows, validation, error review, approval, idempotent commit, and rollback.

## Fast Track

| Goal | Command | Status |
| --- | --- | --- |
| Install | `npm install` from repo root | Inferred, not run |
| Run API | `npm run dev -w @learning/bulk-import-review-tool-server` | Inferred, not run |
| Run UI | `npm run dev -w @learning/bulk-import-review-tool-client` | Inferred, not run |
| Seed | `npm run seed -w @learning/bulk-import-review-tool-server` | Inferred, not run |

First files to open:

1. [schema.prisma](../server/prisma/schema.prisma) - import batches, staging rows, imported records.
2. [index.ts](../server/src/index.ts) - batch create, mapping, commit, rollback.
3. [App.tsx](../client/src/App.tsx) - validation review table.

## Key Flows

### Flow: Map and Validate Import

| Step | Owner | File | What happens | Risk |
| --- | --- | --- | --- | --- |
| Upload batch | API | [index.ts](../server/src/index.ts) | Creates batch from CSV payload | Parser not implemented |
| Save mapping | API | [index.ts](../server/src/index.ts) | Stores source-to-target columns | Bad mapping creates invalid data |
| Review rows | UI | [App.tsx](../client/src/App.tsx) | Shows valid and invalid rows | Needs inline correction |

### Flow: Commit Batch

| Step | Owner | File | What happens | Risk |
| --- | --- | --- | --- | --- |
| Select valid rows | API | [index.ts](../server/src/index.ts) | Ignores rows with errors | Partial import expectations |
| Write records | Domain | [index.ts](../server/src/index.ts) | Adds committed records | Needs transaction/idempotency |
| Mark committed | Schema | [schema.prisma](../server/prisma/schema.prisma) | Batch status should change | Rollback needs provenance |

## Stack Mastery

**Staging tables:** Never dump CSV directly into production records. Stage, validate, preview, then commit.

**Idempotent commit:** [ImportedRecord](../server/prisma/schema.prisma) has a uniqueness concept. Re-running a commit should not duplicate records.

**Rollback:** Rollback works only if every created record keeps batch provenance.

**Bulk UX:** Users need row counts, invalid row filters, mapping previews, and downloadable error reports.

## Pattern Cards

### Pattern: Stage Before Commit

**Problem:** CSVs are messy and user-controlled.
**Real example:** `ImportBatch` and `StagingRow` in [schema.prisma](../server/prisma/schema.prisma).
**Failure modes:** partial dirty writes to production tables.

### Pattern: Row-Level Errors

**Problem:** Users need actionable import feedback.
**Real example:** `StagingRow.errors` in [schema.prisma](../server/prisma/schema.prisma).
**Failure modes:** generic “import failed” messages.

### Pattern: Batch Rollback

**Problem:** Bulk mistakes need reversal.
**Real example:** `/api/batches/:batchId/rollback` in [index.ts](../server/src/index.ts).
**Failure modes:** no way to identify records created by a batch.

## Code Reading Gym

1. Annotate [index.ts](../server/src/index.ts): batch status transitions.
2. Annotate [schema.prisma](../server/prisma/schema.prisma): data needed for rollback.
3. Annotate [App.tsx](../client/src/App.tsx): missing review controls.

Fake-code contrast:

```ts
// Illustrative fake code: not from this repo.
await prisma.contact.createMany({ data: csvRows });
```

Better shape: upload, map, validate, stage, review, approve, commit idempotently.

## Quality Engineering

Testing recipes:

- Invalid rows do not commit.
- Re-running commit does not duplicate records.
- Rollback removes only records from that batch.
- Mapping validation rejects missing required columns.
- Large CSV import runs asynchronously.

Debug scenarios:

1. Duplicate imported records: inspect external key/idempotency.
2. Rollback removes too much: inspect batch provenance.
3. Invalid rows committed: inspect validation gate.

Security checklist:

- Limit file size and row count.
- Treat CSV cells as untrusted.
- Escape CSV exports.
- Require approval permission for commit.

## Contribution Practice

Good first tickets: add column mapping UI, add invalid-row filter, add error CSV export.

Mid-level tickets: add async parser worker, add row correction, add commit transaction.

Senior projects: design resumable imports, design rollback strategy for related records, design import audit trail.

## Interview Prep From This App

System design: Design a customer import tool for a CRM. Mid-level focus: staging, validation, idempotency, rollback, UX.

Code review: Block direct writes from raw CSV into production tables.

## Risk Register

| Risk | Evidence | Impact | Confidence | Suggested fix |
| --- | --- | --- | --- | --- |
| CSV parser omitted | [index.ts](../server/src/index.ts) | Not functional import | High | Add robust parser |
| Commit not transactional | [index.ts](../server/src/index.ts) | Partial writes | High | DB transaction |
| Rollback in memory | [index.ts](../server/src/index.ts) | Lost provenance | Medium | Persist committed records |

## Verification Notes

Created on 2026-07-05. No installs, builds, database migrations, CSV parsing, or tests were run.
