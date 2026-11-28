import { withTransaction } from "../../../db/transaction.js";
import { ConflictError, NotFoundError } from "../../../http/api-error.js";

export function withdrawApplication(applicationId: string, clientCode: string) {
  return withTransaction(async client => {
    const { rows: [issue] } = await client.query<{ id: string; status: string }>(
      `SELECT i.id, i.status FROM issues i JOIN applications a ON a.issue_id = i.id
       WHERE a.id = $1 AND a.client_code = $2 FOR UPDATE OF i`,
      [applicationId, clientCode],
    );
    if (!issue) throw new NotFoundError("Application not found");
    if (issue.status !== "open") throw new ConflictError("issue_closed", "Issue is closed");

    const { rows: [application] } = await client.query(
      `UPDATE applications SET withdrawn_at = clock_timestamp()
       WHERE id = $1 AND client_code = $2 AND withdrawn_at IS NULL
       RETURNING category, pan, acceptance_response->>'total_units' AS units,
         acceptance_response->>'amount_paise' AS amount, withdrawn_at`,
      [applicationId, clientCode],
    );
    if (!application) throw new ConflictError("already_withdrawn", "Application already withdrawn");

    const { rows: [category] } = await client.query(
      `UPDATE issue_categories SET accepted_units = accepted_units - $3
       WHERE issue_id = $1 AND category = $2 RETURNING per_pan_limit_paise`,
      [issue.id, application.category, application.units],
    );
    await client.query(
      `UPDATE issue_series s SET accepted_units = s.accepted_units - l.units
       FROM application_lines l WHERE l.application_id = $1
       AND s.issue_id = l.issue_id AND s.code = l.series_code`, [applicationId],
    );
    if (category.per_pan_limit_paise !== null) {
      const balance = await client.query(
        `UPDATE pan_balances SET open_amount_paise = open_amount_paise - $4
         WHERE issue_id = $1 AND category = $2 AND pan = $3`,
        [issue.id, application.category, application.pan, application.amount],
      );
      if (balance.rowCount !== 1) throw new Error("Missing PAN balance");
    }
    return { issueId: issue.id, application_id: applicationId, status: "withdrawn", withdrawn_at: application.withdrawn_at };
  });
}
