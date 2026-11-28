
import { z } from "zod";

export const applicationInput = z.object({
  lines: z.array(z.object({
    series: z.string().min(1).refine(code => !code.includes("\0")),
    units: z.int().positive(),
  })).min(1).refine(lines => new Set(lines.map(line => line.series)).size === lines.length),
});