import { declines } from "../observability/metrics.js";
import type { RequestHandler } from "express";
import { ApiError, InternalServerError } from "./api-error.js";

export function asyncHandler(
  controller: RequestHandler,
  unexpectedError: () => ApiError<object> = () => new InternalServerError(),
): RequestHandler {
  return async (request, response, next) => {
    try {
      await controller(request, response, next);
    } catch (error) {
      if (response.headersSent) {
        next(error);
        return;
      }
      const failure = error instanceof ApiError ? error : unexpectedError();
      if ("reason" in failure.body && typeof failure.body.reason === "string") {
        response.locals.outcome = failure.body.reason;
        if (failure.statusCode === 409 && response.locals.applicationIssue) {
          declines.inc({ issue: response.locals.applicationIssue, reason: failure.body.reason });
        }
      }
      response.status(failure.statusCode).json(failure.body);
    }
  };
}
