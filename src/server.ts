import { app } from "./app.js";
import { config } from "./config.js";
import { pool } from "./db/pool.js";

const server = app.listen(config.port, () => {
  console.info(`Server listening on port ${config.port}`);
});

server.on("error", (error) => {
  console.error("Server error:", error.message);
  process.exitCode = 1;
});

server.once("close", () => {
  void pool.end().catch(() => {
    console.error("Failed to close the PostgreSQL pool");
    process.exitCode = 1;
  });
});

process.once("SIGINT", () => server.close());
process.once("SIGTERM", () => server.close());
