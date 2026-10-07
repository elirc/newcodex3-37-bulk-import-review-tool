# 37. Bulk Import/Review Tool

A JS/React/TypeScript/Node learning app about staged bulk imports: CSV upload, column mapping, row validation, error review, approval, batch commit, and rollback.

This repo is one app from the `newcodex3` learning monorepo (`apps/37-bulk-import-review-tool`). Its sibling `newcodex3-37-bulk-import-review-tool-net` implements the same API in ASP.NET Core.

## What is inside

| Path | What it is | Status |
| --- | --- | --- |
| `server/src/index.ts` | The whole Express API in 55 lines: list and create batches, list staging rows, save a mapping, commit valid rows, roll back by batch | Runs. In-memory |
| `server/prisma/schema.prisma` | `ImportBatch` with a six-state `ImportStatus`, `StagingRow` (`raw`, `normalized`, `errors`, `committed`), `ImportedRecord` with a unique `(batchId, externalKey)` | Design only |
| `server/prisma/seed.ts` | A constant describing a 128-row demo file | Writes nothing |
| `client/src/App.tsx` | Review UI mock with a step bar and valid/invalid rows | Hardcoded; does not call the API |
| `docs/upskill.md` | Code trace, pipeline concepts, and exercises that build a CSV parser, mapping validation, idempotent commit, and a batch state machine | Start here |

## Known behaviour worth knowing first

These were verified by running the server:

- The uploaded `csv` text is discarded. No rows are parsed, so only the two seed rows ever exist.
- Committing the same batch twice creates duplicate records.
- Any batch can be committed from any status (even an empty `UPLOADED` batch), and a committed batch can be re-mapped back to `MAPPED`.
- Commit writes raw CSV fields; the saved mapping is never applied.

What works: invalid rows are excluded from commit, every committed record keeps its `batchId`, and rollback removes exactly that batch's records.

## Running it

The app needs the parent monorepo (the `tsconfig.json` files extend `../../../tsconfig.base.json`). Inferred and not run:

```bash
npm install
npm run dev -w @learning/bulk-import-review-tool-server   # API on port 4037
npm run dev -w @learning/bulk-import-review-tool-client   # Vite UI
```

See [docs/upskill.md](docs/upskill.md).
