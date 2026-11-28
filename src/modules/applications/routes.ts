import express, { Router } from "express";
import { authenticateInvestor } from "../../middlewares/investorMiddleware.js";
import { handleBodyError } from "../../utils/handleBodyError.js";
import { apply, withdraw } from "./controllers.js";

export const applicationRoutes = Router();
applicationRoutes.post("/issues/:id/applications", authenticateInvestor, express.json(), apply);
applicationRoutes.post("/applications/:id/withdraw", authenticateInvestor, withdraw);
applicationRoutes.use(handleBodyError);
