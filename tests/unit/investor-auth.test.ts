import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, it, mock } from "node:test";
import express from "express";
import { SignJWT } from "jose";

process.env.ADMIN_API_KEY = "test-admin";
process.env.JWT_SECRET = "test-signing-secret";
process.env.DATABASE_URL = "postgresql://unused:unused@localhost/test";
const { adminRoutes } = await import("../../src/modules/admin/routes.js");
const { authenticateInvestor } = await import("../../src/middlewares/investorMiddleware.js");
const app = express();
app.use(adminRoutes);
const { pool } = await import("../../src/db/pool.js");
const paths = ["/issues/test/applications", "/applications/test/withdraw"];
app.post(paths, authenticateInvestor, (_request, response) => {
  const investor = response.locals.investor;
  response.json({ code: investor?.client_code, category: investor?.category });
});

const server = app.listen(0, "127.0.0.1");
let base: string;
before(async () => {
  if (!server.listening) await once(server, "listening");
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
});
afterEach(() => mock.restoreAll());
after(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  await pool.end();
});

function post(path: string, authorization = "", body: object = {}) {
  return fetch(base + path, {
    method: "POST",
    headers: { Authorization: authorization, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

it("uses an admin-issued token and loads the current investor for both routes", async () => {
  const investor = { client_code: "AC1", category: "IV", pan: "ABCDE1234F" };
  mock.method(pool, "query", async (_sql: string, params: string[]) => {
    assert.deepEqual(params, ["AC1"]);
    return { rows: [investor], rowCount: 1 };
  });
  const issued = await fetch(base + "/auth/token", {
    method: "POST",
    headers: { "X-Admin-Key": "test-admin", "Content-Type": "application/json" },
    body: JSON.stringify({ client_code: "AC1" }),
  });
  assert.equal(issued.status, 200);
  const { token } = await issued.json();
  for (const path of paths) {
    const response = await post(path, "Bearer " + token, { client_code: "AC2", category: "I", pan: "OTHER1234X" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { code: "AC1", category: "IV" });
  }
});

function sign(subject: string, expiry: number, secret = "test-signing-secret", alg = "HS256") {
  return new SignJWT({}).setSubject(subject).setExpirationTime(expiry)
    .setProtectedHeader({ alg }).sign(new TextEncoder().encode(secret));
}

it("rejects invalid credentials before querying the client master", async () => {
  const query = mock.method(pool, "query", () => assert.fail("unexpected lookup"));
  const future = Math.floor(Date.now() / 1000) + 60;
  for (const header of ["", "Basic abc", "Bearer malformed", ...await Promise.all([
    sign("AC1", 1), sign("AC1", future, "wrong-key"), sign("", future),
    sign("AC1", future, "test-signing-secret", "HS384"),
  ].map(async token => "Bearer " + await token))]) {
    assert.equal((await post(paths[0], header)).status, 401);
  }
  assert.equal(query.mock.callCount(), 0);
});

it("rejects a signed token for a missing client", async () => {
  mock.method(pool, "query", async () => ({ rows: [] }));
  const token = await sign("removed", Math.floor(Date.now() / 1000) + 60);
  assert.equal((await post(paths[1], "Bearer " + token)).status, 401);
});
