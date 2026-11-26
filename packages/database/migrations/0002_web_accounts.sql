INSERT INTO epochs (epoch_id, galaxy_seed)
VALUES ('00000000-0000-4000-8000-000000000004', 'web-starter-v1');

INSERT INTO sectors (epoch_id, sector_id)
VALUES ('00000000-0000-4000-8000-000000000004', 'web-starter');

CREATE TABLE web_login_attempts (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  state text NOT NULL,
  nonce text NOT NULL,
  verifier text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX web_login_attempts_expires_idx ON web_login_attempts (expires_at);

CREATE TABLE web_sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  account_id uuid NOT NULL REFERENCES accounts(account_id),
  expires_at timestamptz NOT NULL
);
CREATE INDEX web_sessions_expires_idx ON web_sessions (expires_at);
