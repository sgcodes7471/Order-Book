# Phase 0 plan — DB design


- [DONE] **Model the seven tables in the initial PostgreSQL migration.**
  - `clients` identifies each account by `client_code` and records its PAN and category. Two accounts can share a PAN, which is why the account key is the client code.
  - `issues` gives each offering its own ID, open or closed state, and sequence counter for ordering accepted applications.
  - `issue_categories` belongs to an issue and tracks its quota for each investor category. The key `(issue_id, category)` gives each issue one quota per category.
  - `issue_series` belongs to an issue and stores each serie's terms and unit cap. Its key `(issue_id, code)` lets different issues reuse a series code. All categories draw from the same series cap within an issue.
  - `pan_balances` links to an issue category and tracks the open amount per PAN. Its key `(issue_id, category, pan)` gives accounts sharing a PAN one balance against which to check the retail limit.
  - `applications` gives each accepted request an ID and links it to the matching client identity and issue category. It records withdrawals and the original acceptance response. A unique key per client and idempotency key prevents duplicate applications on retry.
  - `application_lines` links an application to each requested series in the same issue and records its units. The key `(application_id, series_code)` allows several series per application and prevents duplicate lines for a series.
- [DONE] **Verify the design.** Apply the migration to a fresh database. Confirm that two clients can share a PAN, a duplicate series line is rejected, and a line cannot reference another issue’s series. During acceptance and withdrawal, update the lines’ associated quota, series, and PAN balances in the same transaction as the application change.




# Phase 1 plan — Admin API 

- [DONE] **Protect all four routes.** Validate configuration at startup. Require `X-Admin-Key` and return `401` for invalid or missing credentials. Include request IDs in responses and logs. Keep full PANs, tokens, and keys out of logs.
  - Read `ADMIN_API_KEY` and `JWT_SECRET` from the environment. Test missing and incorrect admin keys on all four routes, including token issuance.
- [DONE] **Create clients with `POST /clients`.** Validate client code, PAN, and category. Reject duplicate client codes, allow shared PANs, and mask any PAN in the response.
  - Accept categories I–IV. Return `201` on creation and `409` if the client code already exists. Verify that a duplicate request cannot overwrite the original PAN or category.
- [DONE] **Issue tokens with `POST /auth/token`.** Verify that the client exists and sign a bearer token with the client code as its subject. Return `404` for unknown clients.
  - Accept a client code and return a signed token with that code in `sub`. Keep PAN out of the payload and document the token field and expiry for the burst script.
- [DONE] **Open issues with `POST /issues`.** Validate integer paise, minimum units, category quotas, retail PAN limit, and series caps. Reject duplicate category or series codes. Create the issue, categories, and series atomically and return the open issue with full availability.
  - Validate the code, tenor, coupon in basis points, payment frequency, and cap for each series. Treat category quotas and series caps independently. Verify that the response includes the issue ID and that each opening balance equals its configured quota or cap.
- [DONE] **Close issues with `POST /issues/{id}/close`.** Lock the issue row, record closure, and respond after commit. Preserve the original timestamp on retries. Future apply and withdraw operations must acquire the same lock before checking status.
  - Return `404` for an unknown issue. Verify that a repeated close returns the existing closed state. Phase 2 will exercise apply and withdraw requests racing against this endpoint.
- [ ] **Verify and document.** Test authentication on every route, shared PANs, token subjects, rollback on failed issue creation, and repeated closure. Exercise setup with 25,000 clients and tokens. Document configuration and example requests in the README.



# Phase 2 plan - Core Engine


- [DONE] **Authenticate and validate applications.** For `POST /issues/{id}/applications`, require a valid bearer token and an `Idempotency-Key`. Resolve the client from the token subject and ignore identity fields in the body. Reject missing or invalid tokens with `401`. Require nonempty lines, distinct series codes, positive integer units, known issue series, and at least the issue minimum across all lines. Return `422` for invalid lines. Calculate amounts in integer paise with exact arithmetic.

- [ ] **Serialize changes to an issue.** Use a single checked-out PostgreSQL connection for each transaction at `READ COMMITTED`. Apply, withdraw, and close must lock the issue row with `SELECT ... FOR UPDATE` before checking its status or balances. Hold the lock through commit. Use the same order for balance updates on every path: category, series sorted by code, then PAN balance.

- [ ] **Handle retries before checking closure or capacity.** Look up the key by client code. Compare a digest of the issue ID and normalized lines sorted by series. A match returns the original masked acceptance body with `200` and `Idempotent-Replay: true`, including after withdrawal or close. A mismatch returns `409 idempotency_conflict`. Keep the unique constraint on `(client_code, idempotency_key)`. If requests reuse a key concurrently on different issues, roll back the losing transaction before resolving the conflict.

- [ ] **Accept all lines or decline the whole application.** Under the issue lock, check closure, category availability, every requested series cap, and the retail PAN’s open amount across all its client codes. Return `409` with `issue_closed`, `category_exhausted`, `series_exhausted` (identify the series), or `pan_limit_exceeded`. On success, update the balances, increment the issue sequence counter, and insert the application, lines, digest, and original response in one transaction. Return `201` after commit. The issue lock keeps sequence numbers in commit order and a rollback releases every allocation.

- [ ] **Withdraw exactly once.** For `POST /applications/{id}/withdraw`, resolve the issue using the authenticated owner’s client code. Return `404` for missing or foreign applications. Lock the issue, check closure, and update the application only if it is still accepted. Only the transaction that marks it withdrawn may restore category units, restore each series’ units, and release PAN usage. Commit those changes together.

- [ ] **Expose consistent issue state.** Implement `GET /issues/{id}` using one statement on the primary so all category and series totals come from one snapshot. Return configured quotas or caps, accepted units, and available units. Derive availability gauges from the same database values. When aggregating metrics across instances, report each shared balance once.

- [ ] **Verify correctness across instances.** Run two API instances with the same signing configuration and PostgreSQL primary. Split 50 same-key retries, shared-PAN applications, reversed series orders, and 10 concurrent withdrawals between them. Race apply and withdraw against close. Test a retry routed to the other instance after a committed response is lost. Check replay identity, exactly one successful withdrawal, no commits accepting or withdrawing after the close response, and unique commit-ordered sequence numbers.

- [ ] **Measure the hot issue under load.** Run the roughly 20,000-request concurrent burst while polling issue state. Reconcile category and series counters against accepted application lines in a consistent database snapshot. Verify zero over-allocation, lost units, timeouts, or `5xx` responses. Budget pool connections across instances and record pool wait, issue-lock wait, and p99 request latency to see where requests queue.


# Phase 3 plan — Deploy and observe

- [ ] **Run from a clean checkout.** Build the API with a Dockerfile and configure Docker Compose to start the API and PostgreSQL, wait for database readiness, and apply migrations. Verify that `docker compose up` brings up a working service without manual setup.
- [ ] **Deploy the same API image to a public URL.** Supply database credentials, the admin key, and the token-signing secret through deployment configuration. Test a cold start and confirm that the public service becomes ready and can serve issue state.
  - Exercise the first public request after an idle service has spun down, without a warm-up probe. Record its status and elapsed time, then confirm readiness and persisted issue state. For the separate burst test, wake the public URL, wait for `/readyz` to return `200`, and require zero `5xx` responses and zero timeouts throughout the burst. The brief gives no guarantee that evaluators will pre-warm the service.
- [ ] **Separate liveness and readiness.** Make `GET /healthz` report whether the process is alive. Make `GET /readyz` run a bounded database check and return a non-success status when PostgreSQL is unreachable. Disconnect and restore the database to verify both transitions.
- [ ] **Expose Prometheus metrics at `GET /metrics`.** Record the following metrics and use route templates as latency labels to avoid a distinct label for every issue or application ID.
  - `ncd_applications_accepted_total{issue,category}` counts newly committed acceptances.
  - `ncd_applications_declined_total{issue,reason}` counts outcomes by the specified decline reason and records successful replays under `idempotent_replay`.
  - `ncd_units_available{issue,category}` and `ncd_series_units_available{issue,series}` report current database balances.
  - `ncd_withdrawals_total{issue}` counts successful withdrawals. A request latency histogram records duration by route and HTTP status.
- [ ] **Verify metrics under load.** Compare counter changes with observed request outcomes and availability gauges with `GET /issues/{id}` at the same settled point. Verify that a replay leaves the acceptance counter unchanged and a withdrawal restores availability. Document how counters add across instances and how each shared database gauge is reported once.
- [ ] **Provide traceable logs.** Emit structured JSON with a request ID and return it in `X-Request-Id`. Log the client code and outcome of every application. Verify that full PANs and bearer tokens never appear in logs. Provide public log access if the platform supports it, otherwise capture a short recording of live logs under load.
