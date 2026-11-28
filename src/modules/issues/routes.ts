import { Router } from "express";
import { getIssueState } from "./controllers.js";

export const issueRoutes = Router();
issueRoutes.get("/issues/:id", getIssueState);
