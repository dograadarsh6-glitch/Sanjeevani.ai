import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_POLICY_SETTINGS } from '../../src/shared/constants.ts';

export { DEFAULT_POLICY_SETTINGS };

let dbInstance: DatabaseSync | null = null;
let activeDbPath = '';

export function getDatabasePath(): string {
  const configured = process.env.DATABASE_PATH?.trim();
  const baseDir = path.resolve(process.cwd(), 'data');
  if (!configured) {
    return path.join(baseDir, 'arogyaflow.db');
  }
  const resolved = path.resolve(process.cwd(), configured);
  return resolved;
}

/**
 * Lazily opens and initializes the local SQLite database with production performance pragmas.
 */
export function getDb(): DatabaseSync {
  const dbPath = getDatabasePath();
  if (dbInstance && activeDbPath === dbPath) {
    return dbInstance;
  }

  if (dbInstance && activeDbPath !== dbPath) {
    try {
      dbInstance.close();
    } catch {
      // Ignore close errors when switching test DB paths
    }
    dbInstance = null;
  }

  activeDbPath = dbPath;
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA cache_size = -64000;');
  db.exec('PRAGMA foreign_keys = ON;');
  initializeSchema(db);
  dbInstance = db;
  return db;
}

/** Closes the cached database handle (used by isolated integration test suites). */
export function closeDb(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // Ignore close error if already closed
    }
    dbInstance = null;
    activeDbPath = '';
  }
}

export function getPersistenceModeLabel(): string {
  const rel = path.relative(process.cwd(), activeDbPath || getDatabasePath());
  return `Local SQLite (${rel}) · PostgreSQL schema ready`;
}

export function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS facilities (
      id TEXT PRIMARY KEY,
      facility_code TEXT NOT NULL UNIQUE,
      facility_name TEXT NOT NULL,
      facility_type TEXT NOT NULL CHECK (facility_type IN ('PHC', 'SC', 'CHC', 'JAN_AUSHADHI')),
      district TEXT NOT NULL,
      state TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      address TEXT NOT NULL,
      has_cold_storage INTEGER NOT NULL DEFAULT 0,
      has_refrigerated_storage INTEGER NOT NULL DEFAULT 0,
      cold_storage_verified_at TEXT,
      road_accessibility TEXT NOT NULL CHECK (road_accessibility IN ('ALL_WEATHER', 'RURAL_FAIR', 'MONSOON_PRONE', 'BLOCKED')),
      next_expected_replenishment_date TEXT NOT NULL,
      last_synced_at TEXT NOT NULL,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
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
      unit_cost_inr REAL NOT NULL CHECK (unit_cost_inr >= 0),
      ved_tier TEXT NOT NULL CHECK (ved_tier IN ('VITAL', 'ESSENTIAL', 'DESIRABLE')),
      cold_chain_required INTEGER NOT NULL DEFAULT 0,
      minimum_temperature REAL,
      maximum_temperature REAL,
      approved_substitution_group TEXT,
      metadata TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS inventory_batches (
      id TEXT PRIMARY KEY,
      medicine_id TEXT NOT NULL REFERENCES medicine_catalog(id),
      facility_id TEXT NOT NULL REFERENCES facilities(id),
      batch_no TEXT NOT NULL,
      quantity_on_hand INTEGER NOT NULL CHECK (quantity_on_hand >= 0),
      quantity_reserved INTEGER NOT NULL DEFAULT 0 CHECK (quantity_reserved >= 0),
      quantity_quarantined INTEGER NOT NULL DEFAULT 0 CHECK (quantity_quarantined >= 0),
      expiry_date TEXT NOT NULL,
      manufacturing_date TEXT NOT NULL,
      received_at TEXT NOT NULL,
      storage_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (storage_status IN ('ACTIVE', 'QUARANTINED', 'EXPIRED', 'DEPLETED')),
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (facility_id, medicine_id, batch_no)
    );

    CREATE TABLE IF NOT EXISTS data_submissions (
      id TEXT PRIMARY KEY,
      facility_id TEXT NOT NULL REFERENCES facilities(id),
      source_type TEXT NOT NULL CHECK (source_type IN ('WHATSAPP_TEXT', 'IMAGE_REGISTER', 'AUDIO_VOICE', 'MANUAL_FORM')),
      raw_payload_reference TEXT NOT NULL,
      extracted_payload TEXT NOT NULL,
      confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
      verification_status TEXT NOT NULL CHECK (verification_status IN ('AUTO_VALIDATED', 'NEEDS_REVIEW', 'APPROVED_POSTED', 'REJECTED', 'DUPLICATE_BLOCKED')),
      captured_at TEXT NOT NULL,
      synced_at TEXT NOT NULL,
      gps_latitude REAL,
      gps_longitude REAL,
      gps_accuracy REAL,
      verified_by TEXT,
      created_at TEXT NOT NULL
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
      transaction_timestamp TEXT NOT NULL,
      metadata TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS demand_forecasts (
      id TEXT PRIMARY KEY,
      facility_id TEXT NOT NULL REFERENCES facilities(id),
      medicine_id TEXT NOT NULL REFERENCES medicine_catalog(id),
      forecast_date TEXT NOT NULL,
      forecast_horizon_days INTEGER NOT NULL,
      predicted_daily_demand REAL NOT NULL,
      predicted_total_demand REAL NOT NULL,
      lower_demand_estimate REAL NOT NULL,
      upper_demand_estimate REAL NOT NULL,
      model_version TEXT NOT NULL,
      scenario_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS weather_observations (
      id TEXT PRIMARY KEY,
      facility_id TEXT NOT NULL REFERENCES facilities(id),
      observation_timestamp TEXT NOT NULL,
      rainfall REAL NOT NULL,
      humidity REAL NOT NULL,
      temperature REAL NOT NULL,
      aqi REAL NOT NULL,
      data_provider TEXT NOT NULL,
      metadata TEXT NOT NULL DEFAULT '{}'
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
      estimated_road_distance REAL NOT NULL,
      estimated_travel_time REAL NOT NULL,
      priority TEXT NOT NULL CHECK (priority IN ('CRITICAL', 'HIGH', 'MEDIUM')),
      status TEXT NOT NULL CHECK (status IN (
        'PROPOSED', 'APPROVED', 'RESERVED', 'DISPATCHED', 'RECEIVED',
        'CLOSED', 'REJECTED', 'CANCELLED', 'DELIVERY_EXCEPTION'
      )),
      proposed_at TEXT NOT NULL,
      approved_by TEXT,
      dispatched_at TEXT,
      received_at TEXT,
      metadata TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      purchase_order_code TEXT NOT NULL UNIQUE,
      facility_id TEXT NOT NULL REFERENCES facilities(id),
      medicine_id TEXT NOT NULL REFERENCES medicine_catalog(id),
      requested_quantity INTEGER NOT NULL CHECK (requested_quantity > 0),
      priority TEXT NOT NULL CHECK (priority IN ('CRITICAL', 'HIGH', 'MEDIUM')),
      reason TEXT NOT NULL,
      expected_delivery_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('PROPOSED', 'APPROVED', 'DISPATCHED', 'DELIVERED', 'REJECTED')),
      approved_by TEXT,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor TEXT NOT NULL,
      role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      previous_value TEXT,
      new_value TEXT,
      timestamp TEXT NOT NULL,
      reason TEXT,
      metadata TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS policy_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_batches_facility_medicine ON inventory_batches (facility_id, medicine_id);
    CREATE INDEX IF NOT EXISTS idx_batches_medicine_expiry ON inventory_batches (medicine_id, expiry_date);
    CREATE INDEX IF NOT EXISTS idx_batches_expiry_date ON inventory_batches (expiry_date);
    CREATE INDEX IF NOT EXISTS idx_transactions_facility_medicine ON inventory_transactions (facility_id, medicine_id);
    CREATE INDEX IF NOT EXISTS idx_transactions_facility_timestamp ON inventory_transactions (facility_id, transaction_timestamp);
    CREATE INDEX IF NOT EXISTS idx_transactions_timestamp ON inventory_transactions (transaction_timestamp);
    CREATE INDEX IF NOT EXISTS idx_forecasts_date ON demand_forecasts (forecast_date);
    CREATE INDEX IF NOT EXISTS idx_transfers_status_proposed ON transfer_orders (status, proposed_at DESC);
    CREATE INDEX IF NOT EXISTS idx_transfers_status ON transfer_orders (status);
    CREATE INDEX IF NOT EXISTS idx_po_status ON purchase_orders (status);
    CREATE INDEX IF NOT EXISTS idx_submissions_status ON data_submissions (verification_status);
    CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs (timestamp DESC);
  `);
}

export function clearAllTables(db: DatabaseSync): void {
  db.exec('PRAGMA foreign_keys = OFF;');
  const tables = [
    'audit_logs',
    'purchase_orders',
    'transfer_orders',
    'weather_observations',
    'demand_forecasts',
    'inventory_transactions',
    'data_submissions',
    'inventory_batches',
    'medicine_catalog',
    'facilities',
    'policy_settings',
  ];
  for (const table of tables) {
    db.exec(`DELETE FROM ${table};`);
  }
  db.exec('PRAGMA foreign_keys = ON;');
}

export function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
