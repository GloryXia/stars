-- Account profiles, password credentials, OIDC account linking, and soft account deletion.
ALTER TABLE accounts
  ADD COLUMN email text CHECK (email IS NULL OR length(email) BETWEEN 3 AND 320),
  ADD COLUMN display_name text CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 48),
  ADD COLUMN callsign text CHECK (callsign IS NULL OR length(callsign) BETWEEN 1 AND 48),
  ADD COLUMN birth_zone text NOT NULL DEFAULT 'spiral_arm'
    CHECK (birth_zone IN ('spiral_arm', 'inner_frontier', 'outer_halo')),
  ADD COLUMN avatar_url text CHECK (avatar_url IS NULL OR length(avatar_url) <= 512),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN deleted_at timestamptz;

CREATE UNIQUE INDEX accounts_email_lower_uidx
  ON accounts (lower(email))
  WHERE email IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE password_credentials (
  account_id uuid PRIMARY KEY REFERENCES accounts(account_id),
  password_hash text NOT NULL CHECK (length(password_hash) BETWEEN 32 AND 512),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE web_login_attempts
  ADD COLUMN intent text NOT NULL DEFAULT 'signin' CHECK (intent IN ('signin', 'link')),
  ADD COLUMN link_account_id uuid REFERENCES accounts(account_id),
  ADD COLUMN return_to text CHECK (return_to IS NULL OR length(return_to) <= 512),
  ADD CONSTRAINT web_login_attempts_link_account_chk
    CHECK ((intent = 'link') = (link_account_id IS NOT NULL));
