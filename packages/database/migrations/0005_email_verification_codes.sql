-- Email verification codes for email/password registration and verified email timestamp.
ALTER TABLE accounts
  ADD COLUMN email_verified_at timestamptz;

CREATE TABLE email_verification_codes (
  verification_id uuid PRIMARY KEY,
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 320),
  purpose text NOT NULL DEFAULT 'register' CHECK (purpose IN ('register')),
  code_hash text NOT NULL CHECK (length(code_hash) = 64),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX email_verification_codes_lookup_idx
  ON email_verification_codes (lower(email), purpose, created_at DESC)
  WHERE consumed_at IS NULL;

CREATE INDEX email_verification_codes_expires_idx
  ON email_verification_codes (expires_at);
