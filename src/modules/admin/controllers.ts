import { SignJWT } from "jose";
import { z } from "zod";
import { asyncHandler } from "../../http/async-handler.js";
import { config } from "../../config.js";
import { pool } from "../../db/pool.js";
import { ConflictError, NotFoundError } from "../../http/api-error.js";
import { clientInput, issueInput, tokenInput } from "./utils/inputZodCheck.js";
import { parseInput } from "../../utils/inputParser.js";
import { closeIssue, createIssue } from "./utils/issues.js";

const signingKey = new TextEncoder().encode(config.jwtSecret);


export const createClient = asyncHandler(async (request, response) => {
  const { client_code, pan, category } = parseInput(clientInput, request.body);

  const result = await pool.query(
    "INSERT INTO clients (client_code, pan, category) VALUES ($1, $2, $3) ON CONFLICT (client_code) DO NOTHING",
    [client_code, pan, category],
  );

  if (!result.rowCount) throw new ConflictError("client_exists", "Client code already exists");

  response.status(201).json({ 
    client_code, 
    pan_masked: pan.slice(0, 3) + "XXXX" + pan.slice(-3), 
    category 
  });
});

export const issueToken = asyncHandler(async (request, response) => {
  const { client_code } = parseInput(tokenInput, request.body);

  const result = await pool.query("SELECT 1 FROM clients WHERE client_code = $1", [client_code]);
  if (!result.rowCount) throw new NotFoundError("Client not found");

  const token = await new SignJWT({}).setProtectedHeader({ 
                                      alg: "HS256", 
                                      typ: "JWT" 
                                    }).setSubject(client_code)
                                    .setIssuedAt()
                                    .setExpirationTime("1h")
                                    .sign(signingKey);

  response.json({ 
    token, 
    token_type: "Bearer", 
    expires_in: 3600 
  });
});

export const openIssue = asyncHandler(async (request, response) => {
  const issue = await createIssue(parseInput(issueInput, request.body));

  response.status(201).json(issue);
});

export const closeIssueById = asyncHandler(async (request, response) => {
  const id = parseInput(z.guid(), request.params.id);

  response.json(await closeIssue(id));
});

