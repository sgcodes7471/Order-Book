import { accepted, declines, withdrawals } from "../../observability/metrics.js";
import { z } from "zod";
import { asyncHandler } from "../../http/async-handler.js";
import { UnauthorizedError, ValidationError } from "../../http/api-error.js";
import { parseInput } from "../../utils/inputParser.js";
import { withdrawApplication } from "./utils/withdraw.js";
import { acceptApplication } from "./utils/apply.js";
import { applicationInput } from "./utils/inputZodCheck.js";

export const apply = asyncHandler(async (request, response) => {
  const investor = response.locals.investor;
  if (!investor) throw new UnauthorizedError();

  const issueId = parseInput(z.guid(), request.params.id).toLowerCase();

  response.locals.applicationIssue = issueId;
  const key = request.get("Idempotency-Key");

  if (!key?.trim() || Buffer.byteLength(key) > 512) {
    throw new ValidationError("A nonempty Idempotency-Key of at most 512 bytes is required");
  }

  const { lines } = parseInput(applicationInput, request.body);
  const result = await acceptApplication(issueId, investor, key, lines);

  response.locals.outcome = result.replay ? "idempotent_replay" : "accepted";
  if (result.replay) {
    declines.inc({ issue: issueId, reason: "idempotent_replay" });
    response.setHeader("Idempotent-Replay", "true");
  } else {
    accepted.inc({ issue: issueId, category: investor.category });
  }
  
  response.status(result.replay ? 200 : 201)
          .type("json")
          .send(result.body);
});

export const withdraw = asyncHandler(async (request, response) => {
  const investor = response.locals.investor;
  if (!investor) throw new UnauthorizedError();

  const id = parseInput(z.guid(), request.params.id);
  
  const { issueId, ...body } = await withdrawApplication(id, investor.client_code);
  withdrawals.inc({ issue: issueId });
  response.locals.outcome = "withdrawn";
  response.json(body);
});
