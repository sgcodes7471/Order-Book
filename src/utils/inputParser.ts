import z from "zod";
import { ValidationError } from "../http/api-error.js";

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const field = result.error.issues[0]?.path.join(".") || "body";
    throw new ValidationError(`Invalid ${field}`);
  }
  return result.data;
}
