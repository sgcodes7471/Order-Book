import { Router } from "express";
import { adminMiddleware } from "../../middlewares/adminMiddleware.js";
import { closeIssueById, createClient, issueToken, openIssue } from "./controllers.js";
import { handleBodyError } from "../../utils/handleBodyError.js";

export const adminRoutes = Router();

adminRoutes.post("/clients", adminMiddleware, createClient);
adminRoutes.post("/auth/token", adminMiddleware, issueToken);
adminRoutes.post("/issues", adminMiddleware, openIssue);
adminRoutes.post("/issues/:id/close", adminMiddleware, closeIssueById);
adminRoutes.use(handleBodyError);
