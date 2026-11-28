import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { withTransaction } from "../../../db/transaction.js";
import { ConflictError, NotFoundError, ValidationError } from "../../../http/api-error.js";
import type { InvestorIdentity } from "../../../types/investor.js";

type Line = { series: string; units: number };

export async function acceptApplication(issueId: string, investor: InvestorIdentity, key: string, lines: Line[]) {

  const result = await withTransaction(async client => {
    await client.query("SAVEPOINT application_decision");
    try {
      const decision = await decide(client, issueId, investor, key, lines);
      if (decision.replay) await recordOutcome(client, issueId, "idempotent_replay");
      return decision;
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      // A cross-issue key conflict can be discovered after provisional balance updates.
      await client.query("ROLLBACK TO SAVEPOINT application_decision");
      await recordOutcome(client, issueId, error.body.reason);
      return error;
    }
  });
  if (result instanceof ConflictError) throw result;
  return result;
}

async function recordOutcome(client: PoolClient, issueId: string, reason: string) {
  await client.query(
    `INSERT INTO application_outcome_counts (issue_id, reason, total) VALUES ($1, $2, 1)
     ON CONFLICT (issue_id, reason) DO UPDATE SET total = application_outcome_counts.total + 1`,
    [issueId, reason],
  );
}

async function decide(client: PoolClient, issueId: string, investor: InvestorIdentity, key: string, lines: Line[]) {
  const ordered = [...lines].sort((a, b) => Buffer.compare(Buffer.from(a.series), Buffer.from(b.series)));
  const digest = createHash("sha256").update(JSON.stringify([issueId, ordered])).digest();
  const units = lines.reduce((sum, line) => sum + BigInt(line.units), 0n);
  const { client_code, category, pan } = investor;

  const { rows: [issue] } = await client.query(
    "SELECT status, min_units, face_value_paise FROM issues WHERE id = $1 FOR UPDATE", [issueId],
  );
  if (!issue) throw new NotFoundError("Issue not found");

  const { rows: [prior] } = await client.query<{ request_digest: Buffer; body: string }>(
    `SELECT request_digest, acceptance_response::text AS body FROM applications
     WHERE client_code = $1 AND idempotency_key = $2`, [client_code, key],
  );
  if (prior) {
    if (!prior.request_digest.equals(digest)) throw new ConflictError("idempotency_conflict", "This key belongs to a different application request");
    return { replay: true, body: prior.body };
  }
  if (issue.status !== "open") throw new ConflictError("issue_closed", "Issue is closed");
  if (units < BigInt(issue.min_units)) throw new ValidationError("Application is below the issue minimum");

  const { rows: [quota] } = await client.query(
    `SELECT available_units, per_pan_limit_paise FROM issue_categories
     WHERE issue_id = $1 AND category = $2 FOR UPDATE`, [issueId, category],
  );
  const { rows: capacities } = await client.query<{ code: string; available_units: string }>(
    `SELECT code, available_units FROM issue_series WHERE issue_id = $1 AND code = ANY($2::text[])
     ORDER BY code COLLATE "C" FOR UPDATE`, [issueId, ordered.map(line => line.series)],
  );
  if (capacities.length !== ordered.length) throw new ValidationError("Unknown series");
  if (!quota || units > BigInt(quota.available_units)) {
    throw new ConflictError("category_exhausted", "Insufficient category capacity");
  }
  const available = new Map(capacities.map(row => [row.code, BigInt(row.available_units)]));
  for (const line of ordered) {
    if (BigInt(line.units) > available.get(line.series)!) {
      throw new ConflictError("series_exhausted", "Insufficient series capacity", line.series);
    }
  }

  const amount = units * BigInt(issue.face_value_paise);
  if (quota.per_pan_limit_paise !== null) {
    const limit = BigInt(quota.per_pan_limit_paise);
    if (amount > limit) throw new ConflictError("pan_limit_exceeded", "Retail PAN limit exceeded");
    const balance = await client.query(
      `INSERT INTO pan_balances (issue_id, category, pan, open_amount_paise) VALUES ($1, $2, $3, $4)
       ON CONFLICT (issue_id, category, pan) DO UPDATE
       SET open_amount_paise = pan_balances.open_amount_paise + EXCLUDED.open_amount_paise
       WHERE pan_balances.open_amount_paise <= $5::bigint - EXCLUDED.open_amount_paise`,
      [issueId, category, pan, amount.toString(), limit.toString()],
    );
    if (!balance.rowCount) throw new ConflictError("pan_limit_exceeded", "Retail PAN limit exceeded");
  }

  await client.query(
    "UPDATE issue_categories SET accepted_units = accepted_units + $3 WHERE issue_id = $1 AND category = $2",
    [issueId, category, units.toString()],
  );
  const seriesCodes = ordered.map(line => line.series);
  const lineUnits = ordered.map(line => line.units);
  await client.query(
    `UPDATE issue_series s SET accepted_units = s.accepted_units + line.units
     FROM unnest($2::text[], $3::bigint[]) AS line(code, units)
     WHERE s.issue_id = $1 AND s.code = line.code`, [issueId, seriesCodes, lineUnits],
  );
  const { rows: [sequence] } = await client.query<{ last_sequence_no: string }>(
    "UPDATE issues SET last_sequence_no = last_sequence_no + 1 WHERE id = $1 RETURNING last_sequence_no", [issueId],
  );
  const applicationId = randomUUID();
  const accepted = await client.query<{ body: string }>(
    `INSERT INTO applications (id, issue_id, client_code, pan, category, sequence_no,
       idempotency_key, request_digest, acceptance_response)
     VALUES ($1, $2, $3, $4, $5::text, $6, $7, $8, jsonb_build_object(
       'application_id', $1::uuid, 'issue_id', $2::uuid, 'client_code', $3::text,
       'pan_masked', $9::text, 'category', $5::text, 'lines', $10::jsonb,
       'total_units', $11::bigint, 'amount_paise', $12::numeric, 'sequence_no', $6::bigint, 'status', 'accepted'))
     ON CONFLICT (client_code, idempotency_key) DO NOTHING RETURNING acceptance_response::text AS body`,
    [applicationId, issueId, client_code, pan, category, sequence.last_sequence_no, key, digest,
      pan.slice(0, 3) + "XXXX" + pan.slice(-3), JSON.stringify(lines), units.toString(), amount.toString()],
  );
  if (!accepted.rowCount) throw new ConflictError("idempotency_conflict", "This key belongs to a different application request");
  await client.query(
    `INSERT INTO application_lines (issue_id, application_id, series_code, units)
     SELECT $1, $2, code, units FROM unnest($3::text[], $4::bigint[]) AS line(code, units)`,
    [issueId, applicationId, seriesCodes, lineUnits],
  );
  return { 
    replay: false, 
    body: accepted.rows[0].body 
  };
}
