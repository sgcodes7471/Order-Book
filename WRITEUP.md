# NCD Public Issue Order Book

### Atomic allocation

One PostgreSQL transaction makes the all-or-nothing decision. It acquires row locks in this order: issue, investor category, then requested series sorted by code with `COLLATE "C"`. The API reads availability under those locks and checks the entire request. For retail, it then inserts or updates the balance keyed by `(issue_id, category, pan)`. The insert amount must fit the configured limit, and the upsert only adds it if the existing balance is at most the limit minus the requested amount. Client codes sharing a PAN share this balance within an issue.

The issue lock serializes writers for that issue, so reversed series order cannot cause a lock cycle between them. Balances, sequence number, application, and lines commit together. Database checks bound accepted units, and generated columns calculate availability as capacity minus accepted units. The sequence counter is assigned under the issue lock, so it follows commit order. The issue-state endpoint reads both sets of balances in one statement.

### Idempotency

The application row stores the key, SHA-256 digest, and original masked acceptance body. The digest covers the issue ID and lines sorted by series. Ignored identity fields and line order do not change it. PostgreSQL enforces `UNIQUE (client_code, idempotency_key)`. A matching retry returns the stored body with `200` and `Idempotent-Replay: true`. A changed allocation or issue returns `409 idempotency_conflict` for a valid request reusing an accepted key. If another issue wins the unique-key race, rollback to the savepoint undoes the provisional allocation and sequence increment before recording the decline. Accepted keys live as long as their application rows, with no TTL. Declines are counted but do not reserve keys.

### Close and withdrawal

Close takes the same issue lock, sets `closed_at`, and replies after commit. Apply and withdraw check status under that lock, so each either commits before close or, for a new mutation, returns `409 issue_closed`. An accepted replay may still return its original response. Withdrawal matches the authenticated owner and updates only an application with `withdrawn_at IS NULL`. Only the transaction that makes that change subtracts the accepted units from the category and series and releases retail PAN usage. The same transaction commits all changes, and the nonnegative accepted-unit checks keep availability at or below capacity.

### Hot-row throughput

A hot category queues on the issue row in the current design. The ceiling depends on how long each writer holds that lock, including SQL round trips and commit latency. More API instances share that same ceiling. I would measure lock and pool wait, then move the locked decision into one database call to reduce round trips. If needed, I would batch decisions sequentially per issue, preserving quota checks and ordered sequence assignment, and acknowledge the batch only after commit.

### Exchange delivery and database failure

For production, I would insert an exchange-upload outbox row in the acceptance transaction. A worker would retry with backoff using the application ID as the exchange idempotency key, reconcile ambiguous responses against the exchange, and alert on old pending work. A failed upload leaves the committed allocation and pending work intact.

PostgreSQL is the authority. During a partition or failover, writes require a reachable authoritative primary and readiness returns `503` when its database check fails. If a commit result is uncertain, clients can retry with the same key after recovery. That guarantee depends on preserving acknowledged commits. In production I would use fenced promotion and synchronous replication where preserving acknowledged allocations takes priority over write availability.

### Observability

At 10:02 I would page on failed readiness or scrapes, sustained application `5xx` or timeouts, p99 latency breaching the issue-day target, or availability that fails to reconcile with active application lines. Expected quota exhaustion and replays are tracked business outcomes. The service exposes database-backed acceptance, decline, withdrawal, and availability metrics, plus per-instance HTTP latency and structured logs with request IDs. Count shared database metrics once and aggregate HTTP histograms across instances. Exchange backlog alerts would come with the outbox design.


