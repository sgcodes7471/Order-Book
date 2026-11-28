import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import pino from "pino";
import "../config.js";
import { latency } from "./metrics.js";

const host = process.env.LOKI_URL;
export const logger = pino(host ? { transport: { targets: [
  { target: "pino/file", options: { destination: 1 } },
  { target: "pino-loki", options: { host, labels: { service: "public-issue-order-book" },
    basicAuth: process.env.LOKI_USERNAME ? {
      username: process.env.LOKI_USERNAME, password: process.env.LOKI_PASSWORD,
    } : undefined } },
] } } : {});

export const observeRequest: RequestHandler = (request, response, next) => {
  const requestId = randomUUID();
  response.setHeader("X-Request-Id", requestId);
  const stop = latency.startTimer();
  response.once("finish", () => {
    const route = request.route?.path ?? "unmatched";
    const status = response.statusCode;
    stop({ route, status: String(status) });
    const client = response.locals.investor?.client_code;
    logger.info({ request_id: requestId, route, status,
      client_code: client?.replace(/[A-Z]{5}\d{4}[A-Z]/gi, "[masked]") ?? null,
      outcome: response.locals.outcome ?? String(status),
    }, "request completed");
  });
  next();
};
