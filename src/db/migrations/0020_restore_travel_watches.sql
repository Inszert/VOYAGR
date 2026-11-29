-- Restore travel_watches where it is missing.
--
-- Production had provider_requests but not travel_watches, although 0001_init
-- records as applied. This repeats the definition from 0001 with IF NOT EXISTS,
-- so it changes nothing where the table already exists. It creates no data and
-- deletes nothing. It fails loudly if users or trip_searches are missing.

BEGIN;

CREATE TABLE IF NOT EXISTS travel_watches (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  trip_search_id        UUID NOT NULL REFERENCES trip_searches (id) ON DELETE CASCADE,
  status                TEXT NOT NULL DEFAULT 'active'
                          CHECK (status IN ('active', 'paused', 'archived')),
  priority              TEXT NOT NULL DEFAULT 'normal'
                          CHECK (priority IN ('normal', 'high')),
  last_run_at           TIMESTAMPTZ,
  next_run_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  best_known_total      BIGINT,
  best_known_currency   CHAR(3),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT best_known_total_has_currency
    CHECK ((best_known_total IS NULL) = (best_known_currency IS NULL))
);

CREATE INDEX IF NOT EXISTS travel_watches_due_idx
  ON travel_watches (next_run_at)
  WHERE status = 'active';

COMMIT;
