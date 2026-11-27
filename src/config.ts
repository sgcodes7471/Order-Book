import dotenv from "dotenv";

dotenv.config({ quiet: true });

function requiredVariable(name: string): string {
  const value = process.env[name];
  if (!value?.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const port = Number(process.env.PORT ?? "3000");
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

const databasePoolMax = Number(process.env.DB_POOL_MAX ?? "10");
if (!Number.isSafeInteger(databasePoolMax) || databasePoolMax < 1) {
  throw new Error("DB_POOL_MAX must be a positive integer");
}

export const config = {
  databasePoolMax,
  port,
  databaseUrl: requiredVariable("DATABASE_URL"),
  adminApiKey: requiredVariable("ADMIN_API_KEY"),
  jwtSecret: requiredVariable("JWT_SECRET"),
} as const;
