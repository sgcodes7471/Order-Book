import { observeRequest } from "./observability/logger.js";

import { healthRoutes } from "./observability/health.routes.js";
import cors from "cors";
import express from "express";
import { applicationRoutes } from "./modules/applications/routes.js";
import { issueRoutes } from "./modules/issues/routes.js";
import { adminRoutes } from "./modules/admin/routes.js";

export const app = express();

app.disable("x-powered-by");
app.use(observeRequest);
app.use(cors({ exposedHeaders: ["X-Request-Id", "Idempotent-Replay"] }));
app.use(healthRoutes);



app.use(issueRoutes);
app.use(adminRoutes);
app.use(applicationRoutes);
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
