import type { ErrorRequestHandler } from "express";

export const handleBodyError: ErrorRequestHandler = (error, _request, response, next) => {
  if (error?.type === "entity.parse.failed") {
    response.status(400).json({ reason: "invalid_json", message: "Invalid JSON body" });
    return;
  }

  if (error?.type === "entity.too.large") {
    response.status(413).json({ reason: "body_too_large", message: "Request body too large" });
    return;
  }
  
  next(error);
};