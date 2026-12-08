-- ArogyaFlow PostgreSQL Production Schema Migration (v1.0)
-- Normalized 10-table healthcare inventory, demand forecasting, lateral redistribution,
-- procurement, multimodal ingestion, and append-only audit schema.
--
-- Production Geospatial Scaling Note:
-- MVP uses Haversine distance calculations in server application code for zero-dependency portability.
-- For national / multi-state scale on PostgreSQL, enable PostGIS:
--   CREATE EXTENSION IF NOT EXISTS postgis;
--   ALTER TABLE facilities ADD COLUMN geom geography(Point, 4326)
--     GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography) STORED;
--   CREATE INDEX idx_facilities_geom ON facilities USING GIST (geom);

CREATE TABLE IF NOT EXISTS facilities (
  id TEXT PRIMARY KEY,
  facility_code TEXT NOT NULL UNIQUE,
  facility_name TEXT NOT NULL,
  facility_type TEXT NOT NULL CHECK (facility_type IN ('PHC', 'SC', 'CHC', 'JAN_AUSHADHI')),
  district TEXT NOT NULL,
  state TEXT NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  address TEXT NOT NULL,
  has_cold_storage BOOLEAN NOT NULL DEFAULT FALSE,
  has_refrigerated_storage BOOLEAN NOT NULL DEFAULT FALSE,
  cold_storage_verified_at TIMESTAMPTZ,
  road_accessibility TEXT NOT NULL CHECK (road_accessibility IN ('ALL_WEATHER', 'RURAL_FAIR', 'MONSOON_PRONE', 'BLOCKED')),
  next_expected_replenishment_date TIMESTAMPTZ NOT NULL,
  last_synced_at TIMESTAMPTZ NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS medicine_catalog (
  id TEXT PRIMARY KEY,
  medicine_code TEXT NOT NULL UNIQUE,
  generic_name TEXT NOT NULL,
  generic_salt TEXT NOT NULL,
  brand_name TEXT,
  strength TEXT NOT NULL,
  dosage_form TEXT NOT NULL,
  route_of_administration TEXT NOT NULL,
  standard_unit TEXT NOT NULL,
  units_per_pack INTEGER NOT NULL CHECK (units_per_pack > 0),
  unit_cost_inr NUMERIC(10, 2) NOT NULL CHECK (unit_cost_inr >= 0),
  ved_tier TEXT NOT NULL CHECK (ved_tier IN ('VITAL', 'ESSENTIAL', 'DESIRABLE')),
  cold_chain_required BOOLEAN NOT NULL DEFAULT FALSE,
  minimum_temperature DOUBLE PRECISION,
  maximum_temperature DOUBLE PRECISION,
  approved_substitution_group TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS inventory_batches (
  id TEXT PRIMARY KEY,
  medicine_id TEXT NOT NULL REFERENCES medicine_catalog(id),
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  batch_no TEXT NOT NULL,
  quantity_on_hand INTEGER NOT NULL CHECK (quantity_on_hand >= 0),
  quantity_reserved INTEGER NOT NULL DEFAULT 0 CHECK (quantity_reserved >= 0),
  quantity_quarantined INTEGER NOT NULL DEFAULT 0 CHECK (quantity_quarantined >= 0),
  expiry_date DATE NOT NULL,
  manufacturing_date DATE NOT NULL,
  received_at TIMESTAMPTZ NOT NULL,
  storage_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (storage_status IN ('ACTIVE', 'QUARANTINED', 'EXPIRED', 'DEPLETED')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (facility_id, medicine_id, batch_no)
);

CREATE TABLE IF NOT EXISTS data_submissions (
  id TEXT PRIMARY KEY,
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  source_type TEXT NOT NULL CHECK (source_type IN ('WHATSAPP_TEXT', 'IMAGE_REGISTER', 'AUDIO_VOICE', 'MANUAL_FORM')),
  raw_payload_reference TEXT NOT NULL,
  extracted_payload JSONB NOT NULL,
  confidence DOUBLE PRECISION NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  verification_status TEXT NOT NULL CHECK (verification_status IN ('AUTO_VALIDATED', 'NEEDS_REVIEW', 'APPROVED_POSTED', 'REJECTED', 'DUPLICATE_BLOCKED')),
  captured_at TIMESTAMPTZ NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL,
  gps_latitude DOUBLE PRECISION,
  gps_longitude DOUBLE PRECISION,
  gps_accuracy DOUBLE PRECISION,
  verified_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inventory_transactions (
  id TEXT PRIMARY KEY,
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  medicine_id TEXT NOT NULL REFERENCES medicine_catalog(id),
  batch_id TEXT REFERENCES inventory_batches(id),
  transaction_type TEXT NOT NULL CHECK (transaction_type IN (
    'RECEIPT', 'DISPENSE', 'TRANSFER_OUT', 'TRANSFER_IN',
    'ADJUSTMENT', 'EXPIRED', 'DAMAGED', 'QUARANTINED', 'RELEASED_FROM_QUARANTINE'
  )),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  source_submission_id TEXT REFERENCES data_submissions(id),
  reference_order_id TEXT,
  performed_by TEXT NOT NULL,
  approved_by TEXT,
  transaction_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS demand_forecasts (
  id TEXT PRIMARY KEY,
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  medicine_id TEXT NOT NULL REFERENCES medicine_catalog(id),
  forecast_date DATE NOT NULL,
  forecast_horizon_days INTEGER NOT NULL,
  predicted_daily_demand DOUBLE PRECISION NOT NULL,
  predicted_total_demand DOUBLE PRECISION NOT NULL,
  lower_demand_estimate DOUBLE PRECISION NOT NULL,
  upper_demand_estimate DOUBLE PRECISION NOT NULL,
  model_version TEXT NOT NULL,
  scenario_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS weather_observations (
  id TEXT PRIMARY KEY,
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  observation_timestamp TIMESTAMPTZ NOT NULL,
  rainfall DOUBLE PRECISION NOT NULL,
  humidity DOUBLE PRECISION NOT NULL,
  temperature DOUBLE PRECISION NOT NULL,
  aqi DOUBLE PRECISION NOT NULL,
  data_provider TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS transfer_orders (
  id TEXT PRIMARY KEY,
  transfer_code TEXT NOT NULL UNIQUE,
  source_facility_id TEXT NOT NULL REFERENCES facilities(id),
  destination_facility_id TEXT NOT NULL REFERENCES facilities(id),
  medicine_id TEXT NOT NULL REFERENCES medicine_catalog(id),
  batch_id TEXT NOT NULL REFERENCES inventory_batches(id),
  proposed_quantity INTEGER NOT NULL CHECK (proposed_quantity > 0),
  approved_quantity INTEGER,
  dispatched_quantity INTEGER,
  received_quantity INTEGER,
  estimated_road_distance DOUBLE PRECISION NOT NULL,
  estimated_travel_time DOUBLE PRECISION NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('CRITICAL', 'HIGH', 'MEDIUM')),
  status TEXT NOT NULL CHECK (status IN (
    'PROPOSED', 'APPROVED', 'RESERVED', 'DISPATCHED', 'RECEIVED',
    'CLOSED', 'REJECTED', 'CANCELLED', 'DELIVERY_EXCEPTION'
  )),
  proposed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_by TEXT,
  dispatched_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY,
  purchase_order_code TEXT NOT NULL UNIQUE,
  facility_id TEXT NOT NULL REFERENCES facilities(id),
  medicine_id TEXT NOT NULL REFERENCES medicine_catalog(id),
  requested_quantity INTEGER NOT NULL CHECK (requested_quantity > 0),
  priority TEXT NOT NULL CHECK (priority IN ('CRITICAL', 'HIGH', 'MEDIUM')),
  reason TEXT NOT NULL,
  expected_delivery_date TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PROPOSED', 'APPROVED', 'DISPATCHED', 'DELIVERED', 'REJECTED')),
  approved_by TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  previous_value JSONB,
  new_value JSONB,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reason TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS policy_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Core operational & composite hot-path indexes
CREATE INDEX IF NOT EXISTS idx_batches_facility_medicine ON inventory_batches (facility_id, medicine_id);
CREATE INDEX IF NOT EXISTS idx_batches_medicine_expiry ON inventory_batches (medicine_id, expiry_date);
CREATE INDEX IF NOT EXISTS idx_batches_expiry_date ON inventory_batches (expiry_date);
CREATE INDEX IF NOT EXISTS idx_transactions_facility_medicine ON inventory_transactions (facility_id, medicine_id);
CREATE INDEX IF NOT EXISTS idx_transactions_facility_timestamp ON inventory_transactions (facility_id, transaction_timestamp);
CREATE INDEX IF NOT EXISTS idx_transactions_timestamp ON inventory_transactions (transaction_timestamp);
CREATE INDEX IF NOT EXISTS idx_forecasts_date ON demand_forecasts (forecast_date);
CREATE INDEX IF NOT EXISTS idx_forecasts_facility_medicine ON demand_forecasts (facility_id, medicine_id);
CREATE INDEX IF NOT EXISTS idx_transfers_status_proposed ON transfer_orders (status, proposed_at DESC);
CREATE INDEX IF NOT EXISTS idx_po_status ON purchase_orders (status);
CREATE INDEX IF NOT EXISTS idx_submissions_status ON data_submissions (verification_status);
CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs (timestamp DESC);
