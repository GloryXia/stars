-- Password reset, email change verification, per-account login lockout, and session activity metadata.
ALTER TABLE email_verification_codes
  DROP CONSTRAINT IF EXISTS email_verification_codes_purpose_check;

ALTER TABLE email_verification_codes
  ADD COLUMN account_id uuid REFERENCES accounts(account_id),
  ADD CONSTRAINT email_verification_codes_purpose_check
    CHECK (purpose IN ('register', 'reset_password', 'change_email')),
  ADD CONSTRAINT email_verification_codes_change_email_account_chk
    CHECK (purpose <> 'change_email' OR account_id IS NOT NULL);

ALTER TABLE password_credentials
  ADD COLUMN failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  ADD COLUMN locked_until timestamptz;

ALTER TABLE web_sessions
  ADD COLUMN last_used_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN user_agent text CHECK (user_agent IS NULL OR length(user_agent) <= 256);
