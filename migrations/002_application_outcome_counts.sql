CREATE TABLE IF NOT EXISTS application_outcome_counts (
    issue_id uuid NOT NULL REFERENCES issues,
    reason text NOT NULL,
    total bigint NOT NULL CHECK (total > 0),
    PRIMARY KEY (issue_id, reason)
);
