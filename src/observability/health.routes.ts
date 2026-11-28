import { scrapeMetrics } from "./metrics.js";
import { Router } from 'express';
import type { Response } from "express";
import { pool } from "../db/pool.js";
import { ServiceUnavailableError } from "../http/api-error.js";
import { asyncHandler } from "../http/async-handler.js";
import type { ApiResponse } from "../types/api.js";

export const healthRoutes = Router();
healthRoutes.get("/healthz", (_request, response) => {
  response.json({ status: "ok" });
});

type ReadinessResponse = ApiResponse<{ status: "ready" }, { status: "unavailable" }>;

healthRoutes.get("/readyz", asyncHandler(
  async (_request, response: Response<ReadinessResponse>) => {
    const readinessQuery = { text: "SELECT 1 FROM schema_migrations WHERE filename = $1", values: ["002_application_outcome_counts.sql"], query_timeout: 2000 };
    const result = await pool.query(readinessQuery);
    if (!result.rowCount) throw new ServiceUnavailableError();
    response.json({ status: "ready" });
  },
  () => new ServiceUnavailableError(),
));

healthRoutes.get("/metrics", asyncHandler(async (_request, response) => {
  const { type, body } = await scrapeMetrics();
  response.type(type).send(body);
}, () => new ServiceUnavailableError()));
