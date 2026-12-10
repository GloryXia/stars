-- Cross-player light-speed beacon pings and extinct civilization epitaph/remnant broadcasts.
-- Coordinates are stored in galactic absolute light-years; receivers rotate into their own SO(3) frame.
CREATE TABLE galactic_transmissions (
  transmission_id uuid PRIMARY KEY,
  epoch_id uuid NOT NULL REFERENCES epochs(epoch_id),
  sender_seat_id uuid NOT NULL,
  sender_civ_gen integer NOT NULL CHECK (sender_civ_gen > 0),
  kind text NOT NULL CHECK (kind IN ('ping', 'epitaph')),
  sender_tag text NOT NULL CHECK (char_length(sender_tag) BETWEEN 1 AND 80),
  origin_gal_vec3 double precision[] NOT NULL CHECK (array_length(origin_gal_vec3, 1) = 3),
  dir_gal_vec3 double precision[] CHECK (dir_gal_vec3 IS NULL OR array_length(dir_gal_vec3, 1) = 3),
  emitted_real_ms bigint NOT NULL CHECK (emitted_real_ms >= 0),
  duration_sim_yr double precision NOT NULL CHECK (duration_sim_yr > 0),
  message text NOT NULL DEFAULT '' CHECK (char_length(message) <= 280),
  extinction_cause text CHECK (extinction_cause IS NULL OR char_length(extinction_cause) <= 64),
  lifespan_sim_yr double precision CHECK (lifespan_sim_yr IS NULL OR lifespan_sim_yr >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (epoch_id, sender_seat_id, sender_civ_gen)
    REFERENCES civilization_generations(epoch_id, seat_id, civ_gen)
);

CREATE INDEX galactic_transmissions_epoch_idx
  ON galactic_transmissions(epoch_id, emitted_real_ms DESC);

-- Guarantee at most one epitaph/remnant broadcast per extinct civilization generation.
CREATE UNIQUE INDEX galactic_transmissions_epitaph_unique
  ON galactic_transmissions(epoch_id, sender_seat_id, sender_civ_gen)
  WHERE kind = 'epitaph';
