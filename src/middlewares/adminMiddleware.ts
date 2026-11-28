import { createHash, timingSafeEqual} from "node:crypto";
import express from "express";
import { config } from "../config.js";
import { asyncHandler } from "../http/async-handler.js";
import { UnauthorizedError } from "../http/api-error.js";

const keyDigest = (key: string) => createHash("sha256").update(key).digest();
const adminDigest = keyDigest(config.adminApiKey);

const authenticate = asyncHandler((request, response, next) => {
  const key = request.get("X-Admin-Key");
  if (!key || !timingSafeEqual(adminDigest, keyDigest(key))) throw new UnauthorizedError();
  
  next();
});

export const adminMiddleware = [authenticate, express.json() , express.urlencoded( { extended : false } )];
