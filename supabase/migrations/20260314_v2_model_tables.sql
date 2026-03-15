-- poweee v2 model tables
-- Percentile baselines, EWMA state, and calibration parameters

-- Percentile baselines per corridor per time bucket (Spec §9.1)
CREATE TABLE IF NOT EXISTS route_time_quantiles (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  origin_bucket TEXT NOT NULL,
  corridor_key TEXT NOT NULL,
  time_bucket_id TEXT NOT NULL,        -- e.g. "weekday_08", "sat_10", "sun_14"
  season TEXT NOT NULL DEFAULT 'winter',
  t_ff_p10 REAL,                       -- free-flow: 10th percentile
  t_50 REAL,                           -- median travel time (minutes)
  t_80 REAL,                           -- 80th percentile
  t_90 REAL,                           -- 90th percentile
  t_95 REAL,                           -- 95th percentile
  n_samples INT NOT NULL DEFAULT 0,
  last_updated TIMESTAMPTZ DEFAULT now(),
  UNIQUE(origin_bucket, corridor_key, time_bucket_id, season)
);

-- EWMA / CUSUM state per corridor (Spec §9.1, Eq. 13-17)
CREATE TABLE IF NOT EXISTS route_residual_state (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  origin_bucket TEXT NOT NULL,
  corridor_key TEXT NOT NULL,
  ewma_z REAL NOT NULL DEFAULT 0,
  cusum_hi REAL NOT NULL DEFAULT 0,
  cusum_lo REAL NOT NULL DEFAULT 0,
  build_state TEXT NOT NULL DEFAULT 'none',  -- 'none', 'building', 'clearing'
  consecutive_count INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(origin_bucket, corridor_key)
);

-- Model calibration parameters per region/resort (Spec §9.1)
CREATE TABLE IF NOT EXISTS model_calibration (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  region_id TEXT NOT NULL,
  resort_id TEXT,                       -- nullable = region-level default
  tw_50_offset REAL NOT NULL DEFAULT 0, -- wet-bulb 50% threshold offset from global
  snow_threshold REAL NOT NULL DEFAULT 8, -- S* in cm/12h
  density_threshold REAL NOT NULL DEFAULT 100, -- rho* in kg/m3
  logistic_coeffs JSONB DEFAULT '{"a0": -3.0, "a3": 0.6, "a12": 0.35, "a24": 0.15}'::jsonb,
  brier_score REAL,
  calibration_timestamp TIMESTAMPTZ DEFAULT now(),
  model_version TEXT NOT NULL DEFAULT 'v2.0'
);

-- Insert Wasatch default calibration
INSERT INTO model_calibration (region_id, tw_50_offset, snow_threshold, density_threshold)
VALUES ('wasatch', 0.5, 8, 100)
ON CONFLICT DO NOTHING;

-- Indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_quantiles_lookup
  ON route_time_quantiles (origin_bucket, corridor_key, time_bucket_id, season);

CREATE INDEX IF NOT EXISTS idx_residual_lookup
  ON route_residual_state (origin_bucket, corridor_key);
