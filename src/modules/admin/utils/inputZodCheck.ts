import { z } from "zod";
import { ValidationError } from "../../../http/api-error.js";

const text = z.string().trim().min(1).refine(value => !value.includes("\0"));
const category = z.enum(["I", "II", "III", "IV"]);

export const tokenInput = z.object({ client_code: text });
export const clientInput = tokenInput.extend({
  pan: z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/),
  category,
});

const issueCategory = z.object({
  code: category,
  quota_units: z.int().nonnegative(),
  per_pan_limit_paise: z.int().positive().nullish(),
}).refine(value => (value.code === "IV") === (value.per_pan_limit_paise != null));

const series = z.object({
  code: text,
  tenor_months: z.int().positive().max(2147483647),
  coupon_bps: z.int().nonnegative().max(2147483647),
  frequency: text,
  cap_units: z.int().nonnegative(),
});

function uniqueCodes(items: { code: string }[]): boolean {
  return new Set(items.map(item => item.code)).size === items.length;
}

export const issueInput = z.object({
  name: text,
  face_value_paise: z.int().positive(),
  min_units: z.int().positive(),
  categories: z.array(issueCategory).min(1).refine(uniqueCodes),
  series: z.array(series).min(1).refine(uniqueCodes),
});

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const field = result.error.issues[0]?.path.join(".") || "body";
    throw new ValidationError(`Invalid ${field}`);
  }
  return result.data;
}
