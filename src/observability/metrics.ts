import { Counter, Gauge, Histogram, Registry } from "@prometheus-io/client";
import { pool } from "../db/pool.js";



const events = new Registry();
export const declines = new Counter({
  name: "ncd_applications_declined_total", help: "Domain declines and idempotent replays",
  labelNames: ["issue", "reason"], registers: [events],
});
export const accepted = new Counter({
  name: "ncd_applications_accepted_total", help: "Newly committed applications",
  labelNames: ["issue", "category"], registers: [events],
});
export const withdrawals = new Counter({
  name: "ncd_withdrawals_total", help: "Committed withdrawals",
  labelNames: ["issue"], registers: [events],
});
export const latency = new Histogram({
  name: "http_request_duration_seconds", help: "HTTP response duration in seconds",
  labelNames: ["route", "status"], registers: [events],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60],
});

export async function scrapeMetrics() {
  const { rows } = await pool.query(`
    SELECT issue_id, category AS label, available_units, true AS is_category FROM issue_categories
    UNION ALL
    SELECT issue_id, code, available_units, false FROM issue_series`);
  const snapshot = new Registry();
  const category = new Gauge({ name: "ncd_units_available", help: "Available category units",
    labelNames: ["issue", "category"], registers: [snapshot] });
  const series = new Gauge({ name: "ncd_series_units_available", help: "Available series units",
    labelNames: ["issue", "series"], registers: [snapshot] });
  for (const row of rows) {
    (row.is_category ? category : series).labels(row.issue_id, row.label).set(Number(row.available_units));
  }
  return { type: events.contentType, body: await Registry.merge([events, snapshot]).metrics() };
}
