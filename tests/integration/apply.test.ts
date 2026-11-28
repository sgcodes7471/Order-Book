import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { Client } from "pg";
import { config } from "../../src/config.js";

test("application acceptance, replay, rollback and concurrent allocation on PostgreSQL", async t => {
  const schema = "apply_test_" + randomUUID().replaceAll("-", "");
  const admin = new Client({ connectionString: config.databaseUrl });
  await admin.connect();
  t.after(() => admin.end());
  await admin.query("CREATE SCHEMA " + schema);
  t.after(async () => {
    const cleanup = new Client({ connectionString: config.databaseUrl });
    await cleanup.connect();
    try { await cleanup.query("DROP SCHEMA " + schema + " CASCADE"); } finally { await cleanup.end(); }
  });
  await admin.query("SET search_path TO " + schema);
  await admin.query(await readFile("migrations/001_initial_schema.sql", "utf8"));
  // Simulate a pre-migration-runner installation with only the original schema.
  const { pool } = await import("../../src/db/pool.js");
  pool.options.options = "-c search_path=" + schema;
  const { applyMigrations } = await import("../../src/migrate.js");
  const { withTransaction } = await import("../../src/db/transaction.js");
  await withTransaction(client => applyMigrations(client));
  await withTransaction(client => applyMigrations(client));
  assert.equal((await admin.query("SELECT * FROM schema_migrations")).rowCount, 2);
  const { app } = await import("../../src/app.js");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  });
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  assert.equal((await fetch(base + "/readyz")).status, 200);
  async function post(path: string, body: object, headers: Record<string, string>) {
    const response = await fetch(base + path, { method: "POST",
      headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
    return { status: response.status, headers: response.headers, body: await response.json() };
  }
  const auth = { "X-Admin-Key": config.adminApiKey };
  async function issue(quota: number, cap: number, limit: number) {
    const result = await post("/issues", { name: "Test", face_value_paise: 100000, min_units: 10,
      categories: [{ code: "IV", quota_units: quota, per_pan_limit_paise: limit }],
      series: ["S1","S2","S3"].map(code => ({ code, tenor_months: 24, frequency: "annual", coupon_bps: 910,
        cap_units: code === "S1" ? cap : 1000 })) }, auth);
    assert.equal(result.status, 201);
    return result.body.id as string;
  }
  const tokens: string[] = [];
  for (const client_code of ["A", "B"]) {
    assert.equal((await post("/clients", { client_code, pan: "ABCDE1234F", category: "IV" }, auth)).status, 201);
    tokens.push((await post("/auth/token", { client_code }, auth)).body.token);
  }
  const lines = [{ series: "S1", units: 10 }, { series: "S2", units: 10 }, { series: "S3", units: 10 }];
  function apply(id: string, key: string, items = lines, account = 0) {
    return post("/issues/" + id + "/applications", { lines: items, client_code: "spoof", category: "I", pan: "spoof" },
      { Authorization: "Bearer " + tokens[account], "Idempotency-Key": key });
  }
  const id = await issue(180, 60, 100000000);
  async function readState(issueId: string) {
    const response = await fetch(base + "/issues/" + issueId);
    assert.equal(response.status, 200);
    const state = await response.json();
    assert.equal(state.id, issueId);
    let categoryTotal = 0;
    let seriesTotal = 0;
    for (const category of state.categories) {
      assert.equal(category.accepted_units + category.available_units, category.quota_units);
      categoryTotal += category.accepted_units;
    }
    for (const series of state.series) {
      assert.equal(series.accepted_units + series.available_units, series.cap_units);
      seriesTotal += series.accepted_units;
    }
    assert.equal(categoryTotal, seriesTotal);
    return state;
  }
  assert.equal((await fetch(base + "/issues/" + randomUUID())).status, 404);
  assert.equal((await fetch(base + "/issues/invalid")).status, 422);
  const initial = await readState(id);
  assert.equal(initial.status, "open");
  assert.deepEqual(initial.categories, [{ code: "IV", quota_units: 180, accepted_units: 0, available_units: 180 }]);
  assert.deepEqual(initial.series.map((item: { code: string }) => item.code), ["S1", "S2", "S3"]);
  const path = "/issues/" + id + "/applications";
  assert.equal((await post(path, { lines }, {})).status, 401);
  assert.equal((await post(path, { lines }, { Authorization: "Bearer " + tokens[0] })).status, 422);
  for (const items of [[], [lines[0], lines[0]], [{ series: "ZZ", units: 10 }], [{ series: "S1", units: -1 }],
    [{ series: "S1", units: 1 }]]) assert.equal((await apply(id, "invalid", items)).status, 422);

  const retries = await Promise.all(Array.from({ length: 50 }, (_, i) => apply(id, "original", i % 2 ? lines : [...lines].reverse())));
  const created = retries.filter(r => r.status === 201);
  assert.equal(created.length, 1, JSON.stringify(retries[0].body));
  const original = created[0].body;
  assert.equal(original.client_code, "A");
  assert.equal(original.category, "IV");
  assert.equal(original.pan_masked, "ABCXXXX34F");
  assert.equal(original.amount_paise, 3000000);
  assert.equal(original.total_units, 30);
  assert.equal(original.sequence_no, 1);
  for (const replay of retries.filter(r => r !== created[0])) {
    assert.equal(replay.status, 200);
    assert.equal(replay.headers.get("Idempotent-Replay"), "true");
    assert.deepEqual(replay.body, original);
  }
  assert.equal((await apply(id, "original", [lines[0]])).body.reason, "idempotency_conflict");

  const pendingBurst = Promise.all(Array.from({ length: 40 }, (_, i) =>
    apply(id, "key-" + i, i % 2 ? lines : [...lines].reverse(), i % 2)));
  for (let poll = 0; poll < 8; poll++) await readState(id);
  const burst = await pendingBurst;
  assert.deepEqual(burst.filter(r => r.status === 201).map(r => r.body.sequence_no).sort((a,b) => a-b), [2,3,4,5,6]);
  for (const r of burst.filter(r => r.status !== 201)) {
    assert.equal(r.status, 409);
    assert.equal(r.body.reason, "category_exhausted");
  }
  assert.equal((await post("/issues/" + id + "/close", {}, auth)).status, 200);
  assert.deepEqual((await apply(id, "original")).body, original);
  assert.equal((await apply(id, "later")).body.reason, "issue_closed");

  const limited = await issue(1000, 1000, 6000000);
  const shared = await Promise.all(Array.from({length: 20}, (_, i) => apply(limited, "pan-" + i, lines, i % 2)));
  assert.equal(shared.filter(r => r.status === 201).length, 2);
  assert.equal(shared.filter(r => r.status === 409 && r.body.reason === "pan_limit_exceeded").length, 18);

  const capped = await issue(1000, 10, 100000000);
  const other = await issue(1000, 10, 100000000);
  const race = await Promise.all([apply(capped, "cross"), apply(other, "cross")]);
  assert.deepEqual(race.map(r => r.status).sort(), [201,409]);
  const winner = race.find(r => r.status === 201)!.body.issue_id;
  const full = await apply(winner, "series");
  assert.equal(full.status, 409);
  assert.equal(full.body.reason, "series_exhausted");
  assert.equal(full.body.series, "S1");

  const withdrawIssue = await issue(30, 10, 3000000);
  const first = await apply(withdrawIssue, "withdraw-me");
  assert.equal(first.status, 201);
  const withdraw = (applicationId: string, account = 0) =>
    post("/applications/" + applicationId + "/withdraw", {}, { Authorization: "Bearer " + tokens[account] });
  const foreign = await withdraw(first.body.application_id, 1);
  const missing = await withdraw(randomUUID());
  assert.equal(foreign.status, 404);
  assert.equal(missing.status, 404);
  assert.deepEqual(foreign.body, missing.body);
  assert.equal((await readState(withdrawIssue)).categories[0].accepted_units, 30);
  const attempts = await Promise.all(Array.from({ length: 10 }, () => withdraw(first.body.application_id)));
  assert.equal(attempts.filter(r => r.status === 200 && r.body.status === "withdrawn").length, 1);
  assert.equal(attempts.filter(r => r.status === 409 && r.body.reason === "already_withdrawn").length, 9);
  assert.deepEqual((await apply(withdrawIssue, "withdraw-me")).body, first.body);
  assert.equal((await readState(withdrawIssue)).categories[0].available_units, 30);
  const replacement = await apply(withdrawIssue, "reuse-capacity", lines, 1);
  assert.equal(replacement.status, 201);
  assert.equal((await post("/issues/" + withdrawIssue + "/close", {}, auth)).status, 200);
  assert.equal((await readState(withdrawIssue)).status, "closed");
  const closed = await withdraw(replacement.body.application_id, 1);
  assert.equal(closed.status, 409);
  assert.equal(closed.body.reason, "issue_closed");
  assert.equal((await withdraw(replacement.body.application_id)).status, 404);

  const scrape = await fetch(base + "/metrics");
  assert.equal(scrape.status, 200);
  const samples = (await scrape.text()).split("\n");
  for (const sample of [
    `ncd_applications_accepted_total{issue="${withdrawIssue}",category="IV"} 2`,
    `ncd_applications_declined_total{issue="${withdrawIssue}",reason="idempotent_replay"} 1`,
    `ncd_withdrawals_total{issue="${withdrawIssue}"} 1`,
    `ncd_units_available{issue="${withdrawIssue}",category="IV"} 0`,
    `ncd_series_units_available{issue="${withdrawIssue}",series="S1"} 0`,
  ]) assert.ok(samples.includes(sample), sample);

  // A new process has no counters from the API that served these requests.
  const fresh = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", `
    import { scrapeMetrics } from "./dist/src/observability/metrics.js";
    import { pool } from "./dist/src/db/pool.js";
    pool.options.options = "-c search_path=" + process.env.TEST_SCHEMA;
    try { process.stdout.write((await scrapeMetrics()).body); } finally { await pool.end(); }
  `], { env: { ...process.env, TEST_SCHEMA: schema } });
  const business = (lines: string[]) => lines.filter(line => line.startsWith("ncd_")).sort();
  assert.deepEqual(business(fresh.stdout.split("\n")), business(samples));

  for (const sql of [
    `SELECT 1 FROM issue_categories c WHERE accepted_units <> (SELECT coalesce(sum(l.units),0)
     FROM applications a JOIN application_lines l ON l.application_id=a.id WHERE a.issue_id=c.issue_id AND a.category=c.category AND a.withdrawn_at IS NULL)`,
    `SELECT 1 FROM issue_series s WHERE accepted_units <> (SELECT coalesce(sum(units),0)
     FROM application_lines l JOIN applications a ON a.id=l.application_id WHERE a.withdrawn_at IS NULL AND l.issue_id=s.issue_id AND l.series_code=s.code)`,
    `SELECT 1 FROM applications a WHERE (SELECT count(*) FROM application_lines l WHERE l.application_id=a.id) <> 3`,
    `SELECT 1 FROM pan_balances p WHERE open_amount_paise <> (SELECT coalesce(sum((a.acceptance_response->>'amount_paise')::numeric),0)
     FROM applications a WHERE a.issue_id=p.issue_id AND a.pan=p.pan AND a.category=p.category AND a.withdrawn_at IS NULL)`,
  ]) assert.equal((await admin.query(sql)).rowCount, 0);
  await promisify(execFile)(process.execPath, ["dist/scripts/burst.js", base], {
    env: { ...process.env, ADMIN_API_KEY: config.adminApiKey, BURST_ATTEMPTS: "100", BURST_CLIENTS: "120" },
  });
});
