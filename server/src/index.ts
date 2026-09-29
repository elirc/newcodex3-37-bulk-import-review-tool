import crypto from "node:crypto";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { z } from "zod";

const app = express();
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "4mb" }));

const batches = [{ id: "batch-1", sourceName: "contacts-july.csv", status: "VALIDATED", mapping: { Email: "email", Name: "name" } }];
const rows = [
  { batchId: "batch-1", rowNumber: 1, raw: { Email: "ada@example.com", Name: "Ada" }, errors: [] },
  { batchId: "batch-1", rowNumber: 2, raw: { Email: "not-an-email", Name: "Broken" }, errors: ["email is invalid"] }
];
const committed: unknown[] = [];

app.get("/health", (_req, res) => res.json({ ok: true, service: "bulk-import-review-tool" }));
app.get("/api/batches", (_req, res) => res.json(batches));
app.get("/api/batches/:batchId/rows", (req, res) => res.json(rows.filter((row) => row.batchId === req.params.batchId)));

app.post("/api/batches", (req, res) => {
  const input = z.object({ sourceName: z.string(), csv: z.string() }).parse(req.body);
  const batch = { id: `batch-${batches.length + 1}`, sourceName: input.sourceName, status: "UPLOADED", mapping: {} };
  batches.push(batch);
  res.status(201).json(batch);
});

app.post("/api/batches/:batchId/map", (req, res) => {
  const input = z.object({ mapping: z.record(z.string()) }).parse(req.body);
  const batch = batches.find((item) => item.id === req.params.batchId);
  if (!batch) return res.sendStatus(404);
  batch.mapping = input.mapping;
  batch.status = "MAPPED";
  res.json(batch);
});

app.post("/api/batches/:batchId/commit", (req, res) => {
  const validRows = rows.filter((row) => row.batchId === req.params.batchId && row.errors.length === 0);
  validRows.forEach((row) => committed.push({ id: crypto.randomUUID(), batchId: row.batchId, data: row.raw }));
  const batch = batches.find((item) => item.id === req.params.batchId);
  if (batch) batch.status = "COMMITTED";
  res.status(202).json({ committed: validRows.length });
});

app.post("/api/batches/:batchId/rollback", (req, res) => {
  const before = committed.length;
  for (let index = committed.length - 1; index >= 0; index -= 1) {
    if ((committed[index] as { batchId: string }).batchId === req.params.batchId) committed.splice(index, 1);
  }
  res.json({ removed: before - committed.length });
});

app.listen(process.env.PORT ?? 4037, () => console.log("Bulk Import API listening"));
