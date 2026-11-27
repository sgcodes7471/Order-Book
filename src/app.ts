import cors from "cors";
import express from "express";
import { pool } from "./db/pool.js";

export const app = express();

app.disable("x-powered-by");
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

app.get("/healthz", (_request, response) => {
  response.json({ status: "ok" });
});

app.get("/readyz", async (_request, response) => {
  try {
    const readinessQuery = { text: "SELECT 56", query_timeout: 2000 };
    await pool.query(readinessQuery);
    response.json({ status: "ready" });
  } catch {
    response.status(503).json({ status: "unavailable" });
  }
});
