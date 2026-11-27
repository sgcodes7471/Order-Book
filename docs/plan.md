# Phase 0 plan — DB design


- [DONE] **Model the seven tables in the initial PostgreSQL migration.**
  - `clients` identifies each account by `client_code` and records its PAN and category. Two accounts can share a PAN, which is why the account key is the client code.
  - `issues` gives each offering its own ID, open or closed state, and sequence counter for ordering accepted applications.
  - `issue_categories` belongs to an issue and tracks its quota for each investor category. The key `(issue_id, category)` gives each issue one quota per category.
  - `issue_series` belongs to an issue and stores each serie's terms and unit cap. Its key `(issue_id, code)` lets different issues reuse a series code. All categories draw from the same series cap within an issue.
  - `pan_balances` links to an issue category and tracks the open amount per PAN. Its key `(issue_id, category, pan)` gives accounts sharing a PAN one balance against which to check the retail limit.
  - `applications` gives each accepted request an ID and links it to the matching client identity and issue category. It records withdrawals and the original acceptance response. A unique key per client and idempotency key prevents duplicate applications on retry.
  - `application_lines` links an application to each requested series in the same issue and records its units. The key `(application_id, series_code)` allows several series per application and prevents duplicate lines for a series.
- [ ] **Verify the design.** Apply the migration to a fresh database. Confirm that two clients can share a PAN, a duplicate series line is rejected, and a line cannot reference another issue’s series. During acceptance and withdrawal, update the lines’ associated quota, series, and PAN balances in the same transaction as the application change.




# Phase 1 plan — Admin API 

- [ ] **Protect all four routes.** Validate configuration at startup. Require `X-Admin-Key` and return `401` for invalid or missing credentials. Include request IDs in responses and logs. Keep full PANs, tokens, and keys out of logs.
- [ ] **Create clients with `POST /clients`.** Validate client code, PAN, and category. Reject duplicate client codes, allow shared PANs, and mask any PAN in the response.
- [ ] **Issue tokens with `POST /auth/token`.** Verify that the client exists and sign a bearer token with the client code as its subject. Return `404` for unknown clients.
- [ ] **Open issues with `POST /issues`.** Validate integer paise, minimum units, category quotas, retail PAN limit, and series caps. Reject duplicate category or series codes. Create the issue, categories, and series atomically and return the open issue with full availability.
- [ ] **Close issues with `POST /issues/{id}/close`.** Lock the issue row, record closure, and respond after commit. Preserve the original timestamp on retries. Future apply and withdraw operations must acquire the same lock before checking status.
- [ ] **Verify and document.** Test authentication on every route, shared PANs, token subjects, rollback on failed issue creation, and repeated closure. Exercise setup with 25,000 clients and tokens. Document configuration and example requests in the README.



# Phase 2 plan - Core Engine
