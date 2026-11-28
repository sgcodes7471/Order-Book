import { Counter, Gauge, Histogram, Registry } from "@prometheus-io/client";
import { pool } from "../db/pool.js";



const events = new Registry();
export const latency = new Histogram({
  name: "http_request_duration_seconds", help: "HTTP response duration in seconds",
  labelNames: ["route", "status"], registers: [events],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60],
});

export async function scrapeMetrics() {
  const { rows } = await pool.query(`
    WITH counts AS (
      SELECT issue_id, category, count(*) AS accepted,
             count(withdrawn_at) AS withdrawn FROM applications GROUP BY issue_id, category
    )
    SELECT 'accepted' AS metric, c.issue_id, c.category AS label, coalesce(a.accepted, 0) AS value
    FROM issue_categories c LEFT JOIN counts a USING (issue_id, category)
    UNION ALL SELECT 'withdrawn', i.id, NULL, coalesce(sum(a.withdrawn), 0)
      FROM issues i LEFT JOIN counts a ON i.id = a.issue_id GROUP BY i.id
    UNION ALL SELECT 'declined', issue_id, reason, total FROM application_outcome_counts
    UNION ALL SELECT 'category', issue_id, category, available_units FROM issue_categories
    UNION ALL SELECT 'series', issue_id, code, available_units FROM issue_series`);
  const snapshot = new Registry();
  const category = new Gauge({ name: "ncd_units_available", help: "Available category units",
    labelNames: ["issue", "category"], registers: [snapshot] });
  const series = new Gauge({ name: "ncd_series_units_available", help: "Available series units",
    labelNames: ["issue", "series"], registers: [snapshot] });
  const declines = new Counter({
    name: "ncd_applications_declined_total", help: "Domain declines and idempotent replays",
    labelNames: ["issue", "reason"], registers: [snapshot],
  });
  const accepted = new Counter({
    name: "ncd_applications_accepted_total", help: "Newly committed applications",
    labelNames: ["issue", "category"], registers: [snapshot],
  });
  const withdrawals = new Counter({
    name: "ncd_withdrawals_total", help: "Committed withdrawals",
    labelNames: ["issue"], registers: [snapshot],
  });
  for (const { metric, issue_id, label, value } of rows) {
    const n = Number(value);
    switch (metric) {
      case "accepted": accepted.labels(issue_id, label).inc(n); break;
      case "withdrawn": withdrawals.labels(issue_id).inc(n); break;
      case "declined": declines.labels(issue_id, label).inc(n); break;
      case "category": category.labels(issue_id, label).set(n); break;
      case "series": series.labels(issue_id, label).set(n); break;
    }
  }
  return { type: events.contentType, body: await Registry.merge([events, snapshot]).metrics() };
}
