import { z } from "zod";
import { pool } from "../../db/pool.js";
import { NotFoundError } from "../../http/api-error.js";
import { asyncHandler } from "../../http/async-handler.js";
import { parseInput } from "../../utils/inputParser.js";

export const getIssueState = asyncHandler(async (request, response) => {
  const id = parseInput(z.guid(), request.params.id);
  const { rows: [issue] } = await pool.query<{ state: string }>(
    `SELECT jsonb_build_object(
       'id', i.id, 'name', i.name, 'status', i.status,
       'categories', COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'code', c.category, 'quota_units', c.quota_units,
           'accepted_units', c.accepted_units, 'available_units', c.available_units
         ) ORDER BY c.category)
         FROM issue_categories c WHERE c.issue_id = i.id
       ), '[]'::jsonb),
       'series', COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'code', s.code, 'cap_units', s.cap_units,
           'accepted_units', s.accepted_units, 'available_units', s.available_units
         ) ORDER BY s.code)
         FROM issue_series s WHERE s.issue_id = i.id
       ), '[]'::jsonb)
     )::text AS state FROM issues i WHERE i.id = $1`, [id],
  );
  if (!issue) throw new NotFoundError("Issue not found");
  response.set("Cache-Control", "no-store").type("json").send(issue.state);
});
