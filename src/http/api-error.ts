import type { ApiErrorBody } from "../types/api-response.js";

export class ApiError<Body extends object = ApiErrorBody> extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
    readonly body: Body,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class UnauthorizedError extends ApiError {
  constructor(message = "Authentication required") {
    super(401, message, { reason: "unauthorized", message });
  }
}

export class NotFoundError extends ApiError {
  constructor(message = "Resource not found") {
    super(404, message, { reason: "not_found", message });
  }
}

type ConflictReason =
  | "category_exhausted"
  | "series_exhausted"
  | "pan_limit_exceeded"
  | "idempotency_conflict"
  | "issue_closed"
  | "client_exists"
  | "already_withdrawn";

export class ConflictError extends ApiError {
  constructor(reason: ConflictReason, message: string, series?: string) {
    super(409, message, { reason, message, ...(series === undefined ? {} : { series }) });
  }
}

export class ValidationError extends ApiError {
  constructor(message: string) {
    super(422, message, { reason: "invalid_input", message });
  }
}

export class ServiceUnavailableError extends ApiError<{ status: "unavailable" }> {
  constructor() {
    super(503, "Service unavailable", { status: "unavailable" });
  }
}

export class InternalServerError extends ApiError {
  constructor() {
    const message = "Internal server error";
    super(500, message, { reason: "internal_error", message });
  }
}

export class CustomError<Body extends ApiErrorBody = ApiErrorBody> extends ApiError<Body> {
  constructor(statusCode: number, body: Body) {
    if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode > 599) {
      throw new RangeError("CustomError requires an HTTP error status from 400 to 599");
    }
    super(statusCode, body.message, body);
  }
}
