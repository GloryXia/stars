-- Zero-PII daily aggregate counts for first-session onboarding funnel and Day-2 retention.
-- Stores strictly (day_utc, event_name, count) with no IP, cookie, account_id, or fingerprint.
CREATE TABLE IF NOT EXISTS funnel_daily_counts (
  day_utc DATE NOT NULL,
  event_name TEXT NOT NULL,
  count BIGINT NOT NULL DEFAULT 0 CHECK (count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (day_utc, event_name)
);
