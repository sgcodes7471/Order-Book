import type { z } from "zod";
import { withTransaction } from "../../../db/transaction.js";
import { NotFoundError } from "../../../http/api-error.js";
import type { issueInput } from "./inputZodCheck.js";

export function createIssue(input: z.infer<typeof issueInput>) {
  return withTransaction(async client => {

    const { rows: [issue] } = await client.query<{ id: string; status: string }>(
      "INSERT INTO issues (name, face_value_paise, min_units) VALUES ($1, $2, $3) RETURNING id, status",
      [input.name, input.face_value_paise, input.min_units],
    );

    await client.query(
      `INSERT INTO issue_categories (issue_id, category, quota_units, per_pan_limit_paise)
       SELECT $1, code, quota_units, per_pan_limit_paise FROM jsonb_to_recordset($2::jsonb)
       AS items(code text, quota_units bigint, per_pan_limit_paise bigint)`,
      [issue.id, JSON.stringify(input.categories)],
    );

    await client.query(
      `INSERT INTO issue_series (issue_id, code, tenor_months, coupon_bps, frequency, cap_units)
       SELECT $1, code, tenor_months, coupon_bps, frequency, cap_units FROM jsonb_to_recordset($2::jsonb)
       AS items(code text, tenor_months integer, coupon_bps integer, frequency text, cap_units bigint)`,
      [issue.id, JSON.stringify(input.series)],
    );

    return {
      ...input, ...issue,
      categories: input.categories.map(item => ({ ...item, accepted_units: 0, available_units: item.quota_units })),
      series: input.series.map(item => ({ ...item, accepted_units: 0, available_units: item.cap_units })),
    };
  });
}

export function closeIssue(id: string) {
  return withTransaction(async client => {
    const { rows: [issue] } = await client.query(
      "SELECT id, status, closed_at FROM issues WHERE id = $1 FOR UPDATE", [id],
    );

    if (!issue) throw new NotFoundError("Issue not found");

    if (issue.closed_at) return issue;
    
    const { rows: [closed] } = await client.query(
      "UPDATE issues SET closed_at = clock_timestamp() WHERE id = $1 RETURNING id, status, closed_at", [id],
    );

    return closed;
  });
}
