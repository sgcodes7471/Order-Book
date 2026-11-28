import assert from "node:assert/strict";
import { once } from "node:events";
import { after, afterEach, before, describe, it, mock } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { jwtVerify } from "jose";

process.env.ADMIN_API_KEY = "unit-admin";
process.env.JWT_SECRET = "unit-signing-secret";
process.env.DATABASE_URL = "postgresql://unused:unused@localhost/unit";
const { app } = await import("../../src/app.js");
const { pool } = await import("../../src/db/pool.js");
const investor = { client_code: "AC1", pan: "ABCDE1234F", category: "IV" };
const issue = {
  name: "Test", face_value_paise: 100000, min_units: 10,
  series: [{ code: "S1", tenor_months: 24, coupon_bps: 910, frequency: "annual", cap_units: 50 }],
  categories: [{ code: "IV", quota_units: 100, per_pan_limit_paise: 100000000 }],
};
const id = "00000000-0000-4000-8000-000000000001";
let server: Server;
let base: string;

async function post(path: string, body: unknown, key: string | null = "unit-admin") {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (key !== null) headers.set("X-Admin-Key", key);
  const response = await fetch(base + path, { method: "POST", headers, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json(), headers: response.headers };
}

function mockTransaction(execute: (sql: string) => unknown[]) {
  const statements: string[] = [];
  const release = mock.fn();
  mock.method(pool, "connect", async () => ({
    query: async (sql: string) => {
      statements.push(sql);
      return { rows: execute(sql) };
    },
    release,
  }));
  return { statements, release };
}

describe("Admin HTTP API", () => {
  before(async () => {
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  });
  after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  });
  afterEach(() => mock.restoreAll());

  it("requires an admin key on each endpoint and returns a request ID", async () => {
    for (const path of ["/clients", "/auth/token", "/issues", `/issues/${id}/close`]) {
      for (const key of [null, "wrong"]) {
        const result = await post(path, {}, key);
        assert.equal(result.status, 401);
        assert.ok(result.headers.get("x-request-id"));
      }
    }
  });

  it("authenticates before parsing and hides malformed JSON contents", async () => {
    for (const [key, status] of [["wrong", 401], ["unit-admin", 400]] as const) {
      const response = await fetch(base + "/clients", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Key": key },
        body: '{"pan":"ABCDE1234F"',
      });
      assert.equal(response.status, status);
      assert.ok(response.headers.get("x-request-id"));
      assert.ok(!(await response.text()).includes("ABCDE1234F"));
    }
  });

  it("masks shared PANs and maps duplicate client codes to conflict", async () => {
    const seen = new Set<string>();
    mock.method(pool, "query", async (_sql: string, [code]: string[]) => {
      const exists = seen.has(code);
      seen.add(code);
      return { rowCount: exists ? 0 : 1 };
    });
    for (const code of ["AC1", "AC2"]) {
      const result = await post("/clients", { ...investor, client_code: code });
      assert.equal(result.status, 201);
      assert.deepEqual(result.body, { client_code: code, pan_masked: "ABCXXXX34F", category: "IV" });
    }
    assert.equal((await post("/clients", investor)).body.reason, "client_exists");
  });

  it("rejects invalid client and token inputs before querying", async () => {
    const query = mock.method(pool, "query", () => assert.fail("unexpected query"));
    for (const input of [{ ...investor, pan: "bad" }, { ...investor, category: "V" }, { ...investor, client_code: " " }]) {
      assert.equal((await post("/clients", input)).status, 422);
    }
    assert.equal((await post("/auth/token", {})).status, 422);
    assert.equal(query.mock.callCount(), 0);
  });

  it("signs a one-hour bearer token for an existing client only", async () => {
    mock.method(pool, "query", async (_sql: string, [code]: string[]) => ({ rowCount: Number(code === "AC1") }));
    const result = await post("/auth/token", { client_code: "AC1" });
    assert.equal(result.status, 200);
    const { payload } = await jwtVerify(result.body.token, new TextEncoder().encode("unit-signing-secret"), { algorithms: ["HS256"] });
    assert.equal(payload.sub, "AC1");
    assert.equal(payload.exp! - payload.iat!, 3600);
    assert.equal(payload.pan, undefined);
    assert.equal((await post("/auth/token", { client_code: "unknown" })).status, 404);
  });

  it("creates independent category and series balances in one transaction", async () => {
    const { statements, release } = mockTransaction(sql => sql.startsWith("INSERT INTO issues ") ? [{ id, status: "open" }] : []);
    const result = await post("/issues", issue);
    assert.equal(result.status, 201);
    assert.equal(result.body.id, id);
    assert.equal(result.body.status, "open");
    assert.deepEqual(result.body.categories[0], { ...issue.categories[0], accepted_units: 0, available_units: 100 });
    assert.deepEqual(result.body.series[0], { ...issue.series[0], accepted_units: 0, available_units: 50 });
    assert.equal(statements[0], "BEGIN");
    assert.equal(statements.at(-1), "COMMIT");
    assert.equal(release.mock.callCount(), 1);
  });

  it("rejects duplicate codes, unsafe amounts and invalid limits before opening a transaction", async () => {
    const connect = mock.method(pool, "connect", () => assert.fail("unexpected transaction"));
    for (const input of [
      { ...issue, categories: [...issue.categories, ...issue.categories] },
      { ...issue, series: [...issue.series, ...issue.series] },
      { ...issue, face_value_paise: Number.MAX_SAFE_INTEGER + 1 },
      { ...issue, min_units: 0 }, { ...issue, series: [] },
      { ...issue, categories: [{ code: "IV", quota_units: 1 }] },
      { ...issue, series: [{ ...issue.series[0], cap_units: -1 }] },
    ]) assert.equal((await post("/issues", input)).status, 422);
    assert.equal(connect.mock.callCount(), 0);
  });

  it("rolls back failed issue creation and hides database error details", async () => {
    const { statements, release } = mockTransaction(sql => {
      if (sql.includes("INSERT INTO issue_series")) throw new Error("private");
      return [{ id, status: "open" }];
    });
    const result = await post("/issues", issue);
    assert.equal(result.status, 500);
    assert.equal(result.body.reason, "internal_error");
    assert.equal(statements.at(-1), "ROLLBACK");
    assert.ok(!statements.includes("COMMIT"));
    assert.equal(release.mock.callCount(), 1);
  });

  it("locks the issue before closing and preserves the timestamp on retries", async () => {
    const closed = { id, status: "closed", closed_at: "2026-11-28T10:00:00.000Z" };
    let isClosed = false;
    const { statements } = mockTransaction(sql => {
      if (sql.includes("FOR UPDATE")) return [isClosed ? closed : { id, status: "open", closed_at: null }];
      if (sql.startsWith("UPDATE issues")) { isClosed = true; return [closed]; }
      return [];
    });
    for (let i = 0; i < 2; i++) {
      const result = await post(`/issues/${id}/close`, {});
      assert.equal(result.status, 200);
      assert.deepEqual(result.body, closed);
    }
    assert.match(statements[1], /FOR UPDATE/);
    assert.equal(statements.filter(sql => sql.startsWith("UPDATE issues")).length, 1);
  });

  it("distinguishes missing and malformed issue IDs", async () => {
    mockTransaction(() => []);
    assert.equal((await post(`/issues/${id}/close`, {})).status, 404);
    assert.equal((await post("/issues/invalid/close", {})).status, 422);
  });
});
