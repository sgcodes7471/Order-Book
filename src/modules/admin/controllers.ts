import { SignJWT } from "jose";
import { z } from "zod";
import { config } from "../../config.js";
import { pool } from "../../db/pool.js";
import { ConflictError, NotFoundError } from "../../http/api-error.js";
import { asyncHandler } from "../../http/async-handler.js";
import { clientInput, issueInput, parseInput, tokenInput } from "./utils/inputZodCheck.js";
import { closeIssue, createIssue } from "./utils/issues.js";

const signingKey = new TextEncoder().encode(config.jwtSecret);


export const createClient = asyncHandler(async (request, response) => {});

export const issueToken = asyncHandler(async (request, response) => {});

export const openIssue = asyncHandler(async (request, response) => {});

export const closeIssueById = asyncHandler(async (request, response) => {});

