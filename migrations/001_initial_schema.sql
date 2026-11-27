BEGIN;

CREATE DOMAIN ncd_category AS text
    CHECK (VALUE IN ('I', 'II', 'III', 'IV'));

CREATE TABLE clients (
    client_code text PRIMARY KEY CHECK (btrim(client_code) <> ''),
    pan text NOT NULL CHECK (pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
    category ncd_category NOT NULL,
    UNIQUE (client_code, pan, category)
);

CREATE TABLE issues (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (btrim(name) <> ''),
    face_value_paise bigint NOT NULL CHECK (face_value_paise > 0),
    min_units bigint NOT NULL CHECK (min_units > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    closed_at timestamptz,
    status text GENERATED ALWAYS AS
        (CASE WHEN closed_at IS NULL THEN 'open' ELSE 'closed' END) STORED,
    -- Increment under the issue row lock in the acceptance transaction.
    last_sequence_no bigint NOT NULL DEFAULT 0 CHECK (last_sequence_no >= 0)
);

CREATE TABLE issue_categories (
    issue_id uuid NOT NULL REFERENCES issues,
    category ncd_category NOT NULL,
    quota_units bigint NOT NULL CHECK (quota_units >= 0),
    accepted_units bigint NOT NULL DEFAULT 0 CHECK (accepted_units BETWEEN 0 AND quota_units),
    available_units bigint GENERATED ALWAYS AS (quota_units - accepted_units) STORED,
    per_pan_limit_paise bigint CHECK (per_pan_limit_paise > 0),
    PRIMARY KEY (issue_id, category),
    CHECK ((category = 'IV') = (per_pan_limit_paise IS NOT NULL))
);

CREATE TABLE issue_series (
    issue_id uuid NOT NULL REFERENCES issues,
    code text NOT NULL CHECK (btrim(code) <> ''),
    tenor_months integer NOT NULL CHECK (tenor_months > 0),
    coupon_bps integer NOT NULL CHECK (coupon_bps >= 0),
    frequency text NOT NULL CHECK (btrim(frequency) <> ''),
    cap_units bigint NOT NULL CHECK (cap_units >= 0),
    accepted_units bigint NOT NULL DEFAULT 0 CHECK (accepted_units BETWEEN 0 AND cap_units),
    available_units bigint GENERATED ALWAYS AS (cap_units - accepted_units) STORED,
    PRIMARY KEY (issue_id, code)
);

-- Shared across all client codes for this PAN. Update in the same transaction
-- as the application, guarded by the limit from issue_categories.
CREATE TABLE pan_balances (
    issue_id uuid NOT NULL,
    category ncd_category NOT NULL,
    pan text NOT NULL CHECK (pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
    open_amount_paise bigint NOT NULL DEFAULT 0 CHECK (open_amount_paise >= 0),
    PRIMARY KEY (issue_id, category, pan),
    FOREIGN KEY (issue_id, category) REFERENCES issue_categories
);

CREATE TABLE applications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    issue_id uuid NOT NULL,
    client_code text NOT NULL,
    pan text NOT NULL,
    category ncd_category NOT NULL,
    sequence_no bigint NOT NULL CHECK (sequence_no > 0),
    accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    withdrawn_at timestamptz,
    status text GENERATED ALWAYS AS
        (CASE WHEN withdrawn_at IS NULL THEN 'accepted' ELSE 'withdrawn' END) STORED,
    -- Scope spans issues. Include issue ID in the canonical request digest.
    idempotency_key text NOT NULL CHECK (octet_length(idempotency_key) BETWEEN 1 AND 512),
    request_digest bytea NOT NULL CHECK (octet_length(request_digest) = 32),
    -- Original masked 201 payload, also replayed after withdrawal.
    acceptance_response jsonb NOT NULL CHECK (jsonb_typeof(acceptance_response) = 'object'),
    UNIQUE (client_code, idempotency_key),
    UNIQUE (issue_id, sequence_no),
    UNIQUE (issue_id, id),
    FOREIGN KEY (client_code, pan, category) REFERENCES clients (client_code, pan, category),
    FOREIGN KEY (issue_id, category) REFERENCES issue_categories
);

CREATE TABLE application_lines (
    issue_id uuid NOT NULL,
    application_id uuid NOT NULL,
    series_code text NOT NULL,
    units bigint NOT NULL CHECK (units > 0),
    PRIMARY KEY (application_id, series_code),
    FOREIGN KEY (issue_id, application_id) REFERENCES applications (issue_id, id),
    FOREIGN KEY (issue_id, series_code) REFERENCES issue_series (issue_id, code)
);

COMMIT;
