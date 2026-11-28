import { errors, jwtVerify } from "jose";
import { config } from "../config.js";
import { pool } from "../db/pool.js";
import { UnauthorizedError } from "../http/api-error.js";
import { asyncHandler } from "../http/async-handler.js";
import type { InvestorIdentity } from "../types/investor.js";

const signingKey = new TextEncoder().encode(config.jwtSecret);

async function getAuthToken(token: string): Promise<string> {
  try {
    const { payload } = await jwtVerify(
      token, 
      signingKey, 
      {
        algorithms: ["HS256"],
        requiredClaims: ["sub", "exp"],
      }
    );

    if (typeof payload.sub === "string" && payload.sub.trim()) return payload.sub;
  } catch (error) {
    if (!(error instanceof errors.JOSEError)) throw error;
  }
  throw new UnauthorizedError();
}

export const authenticateInvestor = asyncHandler(async (request, response, next) => {
  const tokenHeader = /^Bearer +([^\s,]+)$/i.exec(request.get("Authorization") ?? "");

  if (!tokenHeader) throw new UnauthorizedError();

  const clientCode = await getAuthToken(tokenHeader[1]);
  const { rows: [investor] } = await pool.query<InvestorIdentity>(
    "SELECT client_code, pan, category FROM clients WHERE client_code = $1",
    [clientCode],
  );
  if (!investor) throw new UnauthorizedError();

  response.locals.investor = investor;
  next();
});
