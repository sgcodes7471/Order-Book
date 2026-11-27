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
      response.status(failure.statusCode).json(failure.body);
    }
  };
}
