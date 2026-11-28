# NCD Public Issue Order Book

## Start the service

From the repository root, run:

```sh
docker compose up
```

Compose builds the API, starts PostgreSQL, applies migrations, and starts Prometheus and Loki. Check [API readiness](http://localhost:3000/readyz). Use a second terminal for the commands below.

## Run the scripts

**Smoke test** with 120 synthetic clients and 100 application attempts:

```sh
docker compose exec -T -e BURST_CLIENTS=120 -e BURST_ATTEMPTS=100 api npm run burst -- http://127.0.0.1:3000
```

**Full burst** with 25,000 clients and 20,000 attempts:

```sh
docker compose exec -T api npm run burst -- http://127.0.0.1:3000
```

The runner seeds clients, creates and closes an issue, and reports outcomes, p50/p99 latency, and reconciliation results. To target a deployed API, set its `ADMIN_API_KEY` in your shell, pass it through with `docker compose exec -T -e ADMIN_API_KEY api npm run burst -- <BASE_URL>`, and replace `<BASE_URL>` with the deployed URL.

**Unit and integration tests** use the compiled files in the running container:

```sh
docker compose exec -T api sh -c 'node --test dist/tests/unit/*.test.js dist/tests/integration/*.js'
```

**Local development** with Node.js 24:

```sh
npm ci
npm run typecheck
npm run build
npm run test-uni
```

For `npm run test-int`, build first and configure `DATABASE_URL` for a reachable PostgreSQL test database, plus `ADMIN_API_KEY` and `JWT_SECRET`. With a migrated database and the same variables, `npm start` runs the compiled API.
