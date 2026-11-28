import cors from "cors";
import express from "express";
import type { Response } from "express";
import { pool } from "./db/pool.js";
import { ServiceUnavailableError } from "./http/api-error.js";
import { asyncHandler } from "./http/async-handler.js";
import type { ApiResponse } from "./types/api.js";

import { applicationRoutes } from "./modules/applications/routes.js";
import { issueRoutes } from "./modules/issues/routes.js";
import { adminRoutes } from "./modules/admin/routes.js";

export const app = express();

app.disable("x-powered-by");
app.use(cors());


app.use(issueRoutes);
app.use(adminRoutes);
app.use(applicationRoutes);
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

app.get("/healthz", (_request, response) => {
  response.json({ status: "ok" });
});

type ReadinessResponse = ApiResponse<{ status: "ready" }, { status: "unavailable" }>;

app.get("/readyz", asyncHandler(
  async (_request, response: Response<ReadinessResponse>) => {
    const readinessQuery = { text: "SELECT 56", query_timeout: 2000 };
    await pool.query(readinessQuery);
    response.json({ status: "ready" });
  },
  () => new ServiceUnavailableError(),
));
