import express, { Router } from "express";
import { authenticateInvestor } from "../../middlewares/investorMiddleware.js";
import { handleBodyError } from "../../utils/handleBodyError.js";
import { apply } from "./controllers.js";

export const applicationRoutes = Router();
applicationRoutes.post("/issues/:id/applications", authenticateInvestor, express.json(), apply);
applicationRoutes.use(handleBodyError);
