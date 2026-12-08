import crypto from 'node:crypto';
import type {
  AuditLog,
  DashboardSummary,
  DataSubmission,
  ExtractedLineItem,
  Facility,
  FacilitySummary,
  ForecastItem,
  InventoryBatch,
  InventoryTransaction,
  Medicine,
  PolicySettings,
  PurchaseOrder,
  PurchaseOrderStatus,
  RiskStatus,
  SimulationComparison,
  SimulationParams,
  TransferOrder,
  TransferStatus,
  UserRole,
  WeatherObservation,
} from '../../shared/types.ts';
import {
  DEFAULT_POLICY_SETTINGS,
  getDb,
  getPersistenceModeLabel,
  parseJsonSafe,
} from '../db/database.ts';
import { seedSuryanagarDistrict } from '../db/seed.ts';
import { computeDistrictForecasts } from '../engines/forecasting.ts';
import { extractInventoryWithAI } from '../engines/ingestion.ts';
import { runRedistributionOptimization } from '../engines/redistribution.ts';

const BASELINE_SCENARIO: SimulationParams = {
  weather: 'NORMAL',
  outbreak: 'NONE',
  logistics: 'NORMAL',
};

let activeScenario: SimulationParams = { ...BASELINE_SCENARIO };
let weatherProviderMode = 'Deterministic Demo Weather (Open-Meteo ready)';
let lastWeatherFetchTs = 0;

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function ensureSeeded(): void {
  const db = getDb();
  seedSuryanagarDistrict(db, false);
}

export function getPolicySettings(): PolicySettings {
  const db = getDb();
  const row = db
    .prepare(`SELECT value FROM policy_settings WHERE key = 'global_policy'`)
    .get() as { value: string } | undefined;
  if (!row) return { ...DEFAULT_POLICY_SETTINGS };
  return {
    ...DEFAULT_POLICY_SETTINGS,
    ...parseJsonSafe<Partial<PolicySettings>>(row.value, {}),
  };
}

export function updatePolicySettings(
  updates: Partial<PolicySettings>,
  actor: string,
  role: UserRole
): PolicySettings {
  const db = getDb();
  const prev = getPolicySettings();
  const next: PolicySettings = { ...prev, ...updates };
  const nowIso = new Date().toISOString();

  db.prepare(
    `INSERT INTO policy_settings (key, value, updated_by, updated_at)
     VALUES ('global_policy', ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).run(JSON.stringify(next), actor, nowIso);

  appendAuditLog({
    actor,
    role,
    action: 'POLICY_UPDATED',
    entity_type: 'policy_settings',
    entity_id: 'global_policy',
    previous_value: prev as unknown as Record<string, unknown>,
    new_value: next as unknown as Record<string, unknown>,
    reason: 'District Administrator updated inventory governance thresholds',
  });

  return next;
}

export function appendAuditLog(entry: {
  actor: string;
  role: UserRole;
  action: string;
  entity_type: string;
  entity_id: string;
  previous_value?: Record<string, unknown> | null;
  new_value?: Record<string, unknown> | null;
  reason?: string | null;
  metadata?: Record<string, unknown>;
}): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO audit_logs (
      id, actor, role, action, entity_type, entity_id,
      previous_value, new_value, timestamp, reason, metadata
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    newId('aud'),
    entry.actor,
    entry.role,
    entry.action,
    entry.entity_type,
    entry.entity_id,
    entry.previous_value ? JSON.stringify(entry.previous_value) : null,
    entry.new_value ? JSON.stringify(entry.new_value) : null,
    new Date().toISOString(),
    entry.reason ?? null,
    JSON.stringify(entry.metadata ?? {})
  );
}

export function listFacilities(): Facility[] {
  const db = getDb();
  const rows = db.prepare(`SELECT * FROM facilities ORDER BY facility_code ASC`).all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    id: String(r.id),
    facility_code: String(r.facility_code),
    facility_name: String(r.facility_name),
    facility_type: r.facility_type as Facility['facility_type'],
    district: String(r.district),
    state: String(r.state),
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    address: String(r.address),
    has_cold_storage: Boolean(r.has_cold_storage),
    has_refrigerated_storage: Boolean(r.has_refrigerated_storage),
    cold_storage_verified_at: r.cold_storage_verified_at ? String(r.cold_storage_verified_at) : null,
    road_accessibility: r.road_accessibility as Facility['road_accessibility'],
    next_expected_replenishment_date: String(r.next_expected_replenishment_date),
    last_synced_at: String(r.last_synced_at),
    metadata: parseJsonSafe<Record<string, unknown>>(r.metadata, {}),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  }));
}

export function listMedicines(): Medicine[] {
  const db = getDb();
  const rows = db.prepare(`SELECT * FROM medicine_catalog ORDER BY ved_tier DESC, generic_name ASC`).all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    id: String(r.id),
    medicine_code: String(r.medicine_code),
    generic_name: String(r.generic_name),
    generic_salt: String(r.generic_salt),
    brand_name: r.brand_name ? String(r.brand_name) : null,
    strength: String(r.strength),
    dosage_form: String(r.dosage_form),
    route_of_administration: String(r.route_of_administration),
    standard_unit: String(r.standard_unit),
    units_per_pack: Number(r.units_per_pack),
    unit_cost_inr: Number(r.unit_cost_inr),
    ved_tier: r.ved_tier as Medicine['ved_tier'],
    cold_chain_required: Boolean(r.cold_chain_required),
    minimum_temperature: r.minimum_temperature !== null ? Number(r.minimum_temperature) : null,
    maximum_temperature: r.maximum_temperature !== null ? Number(r.maximum_temperature) : null,
    approved_substitution_group: r.approved_substitution_group ? String(r.approved_substitution_group) : null,
    metadata: parseJsonSafe<Medicine['metadata']>(r.metadata, {}),
  }));
}

export function listBatches(facilityId?: string, medicineId?: string): InventoryBatch[] {
  const db = getDb();
  let sql = `SELECT * FROM inventory_batches WHERE 1=1`;
  const args: string[] = [];
  if (facilityId) {
    sql += ` AND facility_id = ?`;
    args.push(facilityId);
  }
  if (medicineId) {
    sql += ` AND medicine_id = ?`;
    args.push(medicineId);
  }
  sql += ` ORDER BY expiry_date ASC`;

  const rows = db.prepare(sql).all(...args) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    medicine_id: String(r.medicine_id),
    facility_id: String(r.facility_id),
    batch_no: String(r.batch_no),
    quantity_on_hand: Number(r.quantity_on_hand),
    quantity_reserved: Number(r.quantity_reserved),
    quantity_quarantined: Number(r.quantity_quarantined),
    expiry_date: String(r.expiry_date),
    manufacturing_date: String(r.manufacturing_date),
    received_at: String(r.received_at),
    storage_status: r.storage_status as InventoryBatch['storage_status'],
    metadata: parseJsonSafe<Record<string, unknown>>(r.metadata, {}),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  }));
}

export function listTransactions(limit = 2000): InventoryTransaction[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM inventory_transactions ORDER BY transaction_timestamp DESC LIMIT ?`)
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    facility_id: String(r.facility_id),
    medicine_id: String(r.medicine_id),
    batch_id: r.batch_id ? String(r.batch_id) : null,
    transaction_type: r.transaction_type as InventoryTransaction['transaction_type'],
    quantity: Number(r.quantity),
    unit: String(r.unit),
    idempotency_key: String(r.idempotency_key),
    source_submission_id: r.source_submission_id ? String(r.source_submission_id) : null,
    reference_order_id: r.reference_order_id ? String(r.reference_order_id) : null,
    performed_by: String(r.performed_by),
    approved_by: r.approved_by ? String(r.approved_by) : null,
    transaction_timestamp: String(r.transaction_timestamp),
    metadata: parseJsonSafe<Record<string, unknown>>(r.metadata, {}),
  }));
}

export function listWeatherByFacility(): Map<string, WeatherObservation> {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM weather_observations ORDER BY observation_timestamp DESC`)
    .all() as Array<Record<string, unknown>>;
  const map = new Map<string, WeatherObservation>();
  for (const r of rows) {
    const facId = String(r.facility_id);
    if (!map.has(facId)) {
      map.set(facId, {
        id: String(r.id),
        facility_id: facId,
        observation_timestamp: String(r.observation_timestamp),
        rainfall: Number(r.rainfall),
        humidity: Number(r.humidity),
        temperature: Number(r.temperature),
        aqi: Number(r.aqi),
        data_provider: String(r.data_provider),
        metadata: parseJsonSafe<Record<string, unknown>>(r.metadata, {}),
      });
    }
  }
  return map;
}

export async function refreshLiveWeatherIfEnabled(): Promise<void> {
  if (process.env.OPEN_METEO_ENABLED === 'false') return;
  if (Date.now() - lastWeatherFetchTs < 15 * 60 * 1000) return;
  lastWeatherFetchTs = Date.now();

  try {
    // Hardcoded safe Open-Meteo endpoint for Suryanagar District centroid (zero user-controlled URL)
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const resp = await fetch(
      'https://api.open-meteo.com/v1/forecast?latitude=26.85&longitude=80.95&current=temperature_2m,relative_humidity_2m,rain',
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!resp.ok) return;

    const json = (await resp.json()) as {
      current?: { temperature_2m?: number; relative_humidity_2m?: number; rain?: number };
    };
    if (!json.current) return;

    const db = getDb();
    const nowIso = new Date().toISOString();
    const rain = Number(json.current.rain ?? 0);
    const humidity = Number(json.current.relative_humidity_2m ?? 65);
    const temp = Number(json.current.temperature_2m ?? 28);

    db.prepare(`
      UPDATE weather_observations
      SET observation_timestamp = ?, rainfall = ?, humidity = ?, temperature = ?, data_provider = ?
    `).run(nowIso, rain, humidity, temp, 'Open-Meteo Live API');
    weatherProviderMode = `Open-Meteo Live (${temp}°C, ${humidity}% RH, ${rain}mm rain)`;
  } catch {
    weatherProviderMode = 'Deterministic Demo Weather (Open-Meteo offline fallback)';
  }
}

export function listTransferOrders(): TransferOrder[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT t.*,
        sf.facility_name AS source_facility_name,
        df.facility_name AS destination_facility_name,
        m.generic_name AS medicine_name,
        b.batch_no AS batch_no,
        b.expiry_date AS batch_expiry_date
      FROM transfer_orders t
      JOIN facilities sf ON sf.id = t.source_facility_id
      JOIN facilities df ON df.id = t.destination_facility_id
      JOIN medicine_catalog m ON m.id = t.medicine_id
      JOIN inventory_batches b ON b.id = t.batch_id
      ORDER BY t.proposed_at DESC
    `)
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    transfer_code: String(r.transfer_code),
    source_facility_id: String(r.source_facility_id),
    source_facility_name: String(r.source_facility_name),
    destination_facility_id: String(r.destination_facility_id),
    destination_facility_name: String(r.destination_facility_name),
    medicine_id: String(r.medicine_id),
    medicine_name: String(r.medicine_name),
    batch_id: String(r.batch_id),
    batch_no: String(r.batch_no),
    batch_expiry_date: String(r.batch_expiry_date),
    proposed_quantity: Number(r.proposed_quantity),
    approved_quantity: r.approved_quantity !== null ? Number(r.approved_quantity) : null,
    dispatched_quantity: r.dispatched_quantity !== null ? Number(r.dispatched_quantity) : null,
    received_quantity: r.received_quantity !== null ? Number(r.received_quantity) : null,
    estimated_road_distance: Number(r.estimated_road_distance),
    estimated_travel_time: Number(r.estimated_travel_time),
    priority: r.priority as TransferOrder['priority'],
    status: r.status as TransferStatus,
    proposed_at: String(r.proposed_at),
    approved_by: r.approved_by ? String(r.approved_by) : null,
    dispatched_at: r.dispatched_at ? String(r.dispatched_at) : null,
    received_at: r.received_at ? String(r.received_at) : null,
    metadata: parseJsonSafe<TransferOrder['metadata']>(r.metadata, {}),
  }));
}

export function listPurchaseOrders(): PurchaseOrder[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT p.*,
        f.facility_name AS facility_name,
        m.generic_name AS medicine_name,
        m.ved_tier AS ved_tier
      FROM purchase_orders p
      JOIN facilities f ON f.id = p.facility_id
      JOIN medicine_catalog m ON m.id = p.medicine_id
      ORDER BY p.created_at DESC
    `)
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    purchase_order_code: String(r.purchase_order_code),
    facility_id: String(r.facility_id),
    facility_name: String(r.facility_name),
    medicine_id: String(r.medicine_id),
    medicine_name: String(r.medicine_name),
    ved_tier: r.ved_tier as PurchaseOrder['ved_tier'],
    requested_quantity: Number(r.requested_quantity),
    priority: r.priority as PurchaseOrder['priority'],
    reason: String(r.reason),
    expected_delivery_date: String(r.expected_delivery_date),
    status: r.status as PurchaseOrderStatus,
    approved_by: r.approved_by ? String(r.approved_by) : null,
    metadata: parseJsonSafe<PurchaseOrder['metadata']>(r.metadata, {}),
    created_at: String(r.created_at),
  }));
}

export function listDataSubmissions(): DataSubmission[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT s.*, f.facility_name AS facility_name
      FROM data_submissions s
      JOIN facilities f ON f.id = s.facility_id
      ORDER BY s.created_at DESC
      LIMIT 60
    `)
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    facility_id: String(r.facility_id),
    facility_name: String(r.facility_name),
    source_type: r.source_type as DataSubmission['source_type'],
    raw_payload_reference: String(r.raw_payload_reference),
    extracted_payload: parseJsonSafe<DataSubmission['extracted_payload']>(r.extracted_payload, {
      parser_engine: 'DETERMINISTIC_FALLBACK',
      language_detected: 'English',
      items: [],
      idempotency_key: '',
    }),
    confidence: Number(r.confidence),
    verification_status: r.verification_status as DataSubmission['verification_status'],
    captured_at: String(r.captured_at),
    synced_at: String(r.synced_at),
    gps_latitude: r.gps_latitude !== null ? Number(r.gps_latitude) : null,
    gps_longitude: r.gps_longitude !== null ? Number(r.gps_longitude) : null,
    gps_accuracy: r.gps_accuracy !== null ? Number(r.gps_accuracy) : null,
    verified_by: r.verified_by ? String(r.verified_by) : null,
    created_at: String(r.created_at),
  }));
}

export function listAuditLogs(limit = 120): AuditLog[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?`)
    .all(limit) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    actor: String(r.actor),
    role: r.role as UserRole,
    action: String(r.action),
    entity_type: String(r.entity_type),
    entity_id: String(r.entity_id),
    previous_value: parseJsonSafe<Record<string, unknown> | null>(r.previous_value, null),
    new_value: parseJsonSafe<Record<string, unknown> | null>(r.new_value, null),
    timestamp: String(r.timestamp),
    reason: r.reason ? String(r.reason) : null,
    metadata: parseJsonSafe<Record<string, unknown>>(r.metadata, {}),
  }));
}

export function evaluateDistrictState(scenario: SimulationParams = activeScenario) {
  const facilities = listFacilities();
  const medicines = listMedicines();
  const batches = listBatches();
  const transactions = listTransactions(5000);
  const weatherByFacility = listWeatherByFacility();
  const policy = getPolicySettings();
  const referenceDate = new Date();

  const forecasts = computeDistrictForecasts({
    facilities,
    medicines,
    batches,
    transactions,
    weatherByFacility,
    policy,
    scenario,
    referenceDate,
  });

  const optimization = runRedistributionOptimization({
    facilities,
    medicines,
    batches,
    forecasts,
    policy,
    scenario,
    referenceDate,
  });

  // Sync fallback POs into DB if not already present (for active orders)
  return {
    facilities,
    medicines,
    batches,
    transactions,
    weatherByFacility,
    policy,
    forecasts,
    optimization,
    referenceDate,
  };
}

export function persistForecastSnapshot(forecasts: ForecastItem[], scenario: SimulationParams): void {
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();
  const scenarioId = `${scenario.weather}_${scenario.outbreak}_${scenario.logistics}`;

  db.exec('BEGIN TRANSACTION;');
  try {
    db.prepare(`DELETE FROM demand_forecasts WHERE forecast_date = ? AND scenario_id = ?`).run(
      today,
      scenarioId
    );
    const insert = db.prepare(`
      INSERT INTO demand_forecasts (
        id, facility_id, medicine_id, forecast_date, forecast_horizon_days,
        predicted_daily_demand, predicted_total_demand, lower_demand_estimate,
        upper_demand_estimate, model_version, scenario_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const f of forecasts) {
      insert.run(
        newId('fc'),
        f.facility_id,
        f.medicine_id,
        today,
        14,
        f.forecast_daily_demand,
        Number((f.forecast_daily_demand * 14).toFixed(1)),
        f.lower_demand_estimate,
        f.upper_demand_estimate,
        'weighted-7d30d-v1.0',
        scenarioId,
        nowIso
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function ensureFallbackPurchaseOrdersSaved(fallbackPos: PurchaseOrder[]): PurchaseOrder[] {
  const db = getDb();
  const existing = listPurchaseOrders();
  const activeKeySet = new Set(
    existing
      .filter((p) => p.status !== 'DELIVERED' && p.status !== 'REJECTED')
      .map((p) => `${p.facility_id}::${p.medicine_id}`)
  );

  const insertPo = db.prepare(`
    INSERT INTO purchase_orders (
      id, purchase_order_code, facility_id, medicine_id, requested_quantity,
      priority, reason, expected_delivery_date, status, approved_by, metadata, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const po of fallbackPos) {
    const key = `${po.facility_id}::${po.medicine_id}`;
    if (!activeKeySet.has(key)) {
      const code = `PO-SN-2026-${String(Math.floor(100 + Math.random() * 899))}`;
      insertPo.run(
        newId('po'),
        code,
        po.facility_id,
        po.medicine_id,
        po.requested_quantity,
        po.priority,
        po.reason,
        po.expected_delivery_date,
        'PROPOSED',
        null,
        JSON.stringify(po.metadata),
        po.created_at
      );
      activeKeySet.add(key);
    }
  }

  return listPurchaseOrders();
}

export function buildFacilitySummaries(
  facilities: Facility[],
  forecasts: ForecastItem[],
  weatherByFacility: Map<string, WeatherObservation>,
  policy: PolicySettings,
  referenceDate: Date
): FacilitySummary[] {
  const forecastsByFac = new Map<string, ForecastItem[]>();
  for (const f of forecasts) {
    const list = forecastsByFac.get(f.facility_id) ?? [];
    list.push(f);
    forecastsByFac.set(f.facility_id, list);
  }

  return facilities.map((fac) => {
    const items = forecastsByFac.get(fac.id) ?? [];
    const hoursSinceSync = Number(
      Math.max(0, (referenceDate.getTime() - new Date(fac.last_synced_at).getTime()) / 3600000).toFixed(1)
    );
    const isStale = hoursSinceSync > policy.freshnessThresholdHours;

    let criticalCount = 0;
    let warningCount = 0;
    let safeCount = 0;
    let totalAvailable = 0;
    let nearExpiryValue = 0;
    let lowestDos: number | null = null;
    let lowestDosMedicine: string | null = null;

    for (const item of items) {
      totalAvailable += item.available_quantity;
      nearExpiryValue += item.near_expiry_value_inr;
      if (item.risk_status === 'RED') criticalCount++;
      else if (item.risk_status === 'AMBER') warningCount++;
      else if (item.risk_status === 'GREEN') safeCount++;

      if (item.days_of_stock !== null && (lowestDos === null || item.days_of_stock < lowestDos)) {
        lowestDos = item.days_of_stock;
        lowestDosMedicine = item.medicine_name;
      }
    }

    let overallRisk: RiskStatus = 'GREEN';
    if (isStale) {
      overallRisk = 'GREY';
    } else if (criticalCount > 0) {
      overallRisk = 'RED';
    } else if (warningCount > 0) {
      overallRisk = 'AMBER';
    }

    return {
      ...fac,
      overall_risk: overallRisk,
      is_stale: isStale,
      hours_since_sync: hoursSinceSync,
      critical_sku_count: criticalCount,
      warning_sku_count: warningCount,
      safe_sku_count: safeCount,
      total_available_units: totalAvailable,
      near_expiry_value_inr: Number(nearExpiryValue.toFixed(2)),
      lowest_dos: lowestDos,
      lowest_dos_medicine: lowestDosMedicine,
      latest_weather: weatherByFacility.get(fac.id) ?? null,
    };
  });
}

export async function getDashboardSummary(): Promise<DashboardSummary> {
  ensureSeeded();
  await refreshLiveWeatherIfEnabled();

  const state = evaluateDistrictState(activeScenario);
  const transferOrders = listTransferOrders();
  const purchaseOrders = ensureFallbackPurchaseOrdersSaved(state.optimization.fallbackPurchaseOrders);

  const facilitySummaries = buildFacilitySummaries(
    state.facilities,
    state.forecasts,
    state.weatherByFacility,
    state.policy,
    state.referenceDate
  );

  // Filter out recommendations that already have an active (non-rejected/closed) transfer order
  const activeOrderKeys = new Set(
    transferOrders
      .filter((t) => ['PROPOSED', 'APPROVED', 'RESERVED', 'DISPATCHED'].includes(t.status))
      .map((t) => `${t.destination_facility_id}::${t.medicine_id}`)
  );

  const liveRecommendations = state.optimization.recommendations.filter(
    (rec) => !activeOrderKeys.has(`${rec.destination_facility_id}::${rec.medicine_id}`)
  );

  // Impact Metrics calculated strictly from real ledger + active recommendations
  const completedTransfers = transferOrders.filter(
    (t) => t.status === 'CLOSED' || t.status === 'RECEIVED'
  );
  const activeTransfers = transferOrders.filter((t) =>
    ['APPROVED', 'RESERVED', 'DISPATCHED'].includes(t.status)
  );

  const stockoutsPrevented =
    completedTransfers.length + activeTransfers.length + liveRecommendations.length;

  const realizedSavings = completedTransfers.reduce(
    (sum, t) => sum + Number(t.metadata?.expiry_wastage_saved_inr ?? 0),
    0
  );
  const activeSavings = activeTransfers.reduce(
    (sum, t) => sum + Number(t.metadata?.expiry_wastage_saved_inr ?? 0),
    0
  );
  const projectedSavings = liveRecommendations.reduce(
    (sum, r) => sum + r.expiry_wastage_saved_inr,
    0
  );
  const totalExpiryWastageSaved = Math.round(realizedSavings + activeSavings + projectedSavings);

  const allTravelTimes = [
    ...completedTransfers.map((t) => Number(t.metadata?.actual_fulfillment_hours ?? t.estimated_travel_time + 1.5)),
    ...liveRecommendations.map((r) => r.estimated_travel_time_hours + 1.4),
  ];
  const avgLateralHours =
    allTravelTimes.length > 0
      ? Number((allTravelTimes.reduce((a, b) => a + b, 0) / allTravelTimes.length).toFixed(1))
      : 2.4;

  const avgCentralDays =
    activeScenario.logistics === 'CENTRAL_WAREHOUSE_DELAY'
      ? state.policy.defaultReplenishmentLeadDays + 5
      : state.policy.defaultReplenishmentLeadDays;

  const expiryExposureInr = Math.round(
    state.forecasts.reduce((sum, f) => sum + f.near_expiry_value_inr, 0)
  );

  // Build prioritized Alert Center items
  const alerts: DashboardSummary['alerts'] = [];

  for (const fac of facilitySummaries) {
    if (fac.is_stale) {
      alerts.push({
        id: `alert_stale_${fac.id}`,
        severity: 'GREY',
        category: 'STALE_DATA',
        facility_id: fac.id,
        facility_name: fac.facility_name,
        medicine_name: null,
        title: `Stale inventory sync (${fac.hours_since_sync}h ago)`,
        detail: `${fac.facility_name} exceeded the ${state.policy.freshnessThresholdHours}h freshness threshold and is excluded as a donor until verified.`,
        dos: null,
      });
    }
  }

  const coveredDestMeds = new Set(
    liveRecommendations.map((r) => `${r.destination_facility_id}::${r.medicine_id}`)
  );

  for (const rej of state.optimization.rejectedCandidates) {
    if (rej.rejection_stage === 'COLD_CHAIN_VIOLATION') {
      const recipientFac = state.facilities.find((f) => f.id === rej.recipient_facility_id);
      const alreadyCovered = coveredDestMeds.has(`${rej.recipient_facility_id}::${rej.medicine_id}`);
      if (alreadyCovered && recipientFac?.has_cold_storage) continue;

      const exists = alerts.some(
        (a) => a.category === 'COLD_CHAIN' && a.facility_id === rej.recipient_facility_id && a.medicine_name === rej.medicine_name
      );
      if (!exists) {
        alerts.push({
          id: `alert_cold_${rej.recipient_facility_id}_${rej.medicine_id}`,
          severity: 'RED',
          category: 'COLD_CHAIN',
          facility_id: rej.recipient_facility_id,
          facility_name: rej.recipient_facility_name,
          medicine_name: rej.medicine_name,
          title: `Cold-chain transfer blocked: ${rej.medicine_name}`,
          detail: rej.explanation,
          dos:
            state.forecasts.find(
              (f) => f.facility_id === rej.recipient_facility_id && f.medicine_id === rej.medicine_id
            )?.days_of_stock ?? null,
        });
      }
    }
  }

  for (const rec of liveRecommendations) {
    if (rec.is_substitution) {
      alerts.push({
        id: `alert_sub_${rec.id}`,
        severity: 'AMBER',
        category: 'SUBSTITUTION',
        facility_id: rec.destination_facility_id,
        facility_name: rec.destination_facility_name,
        medicine_name: rec.medicine_name,
        title: `Approved generic substitution awaits DMO sign-off`,
        detail: `${rec.source_facility_name} can supply ${rec.recommended_quantity} ${rec.unit}s of ${rec.source_medicine_name} (${rec.substitution_group}) for ${rec.destination_facility_name}.`,
        dos: rec.recipient_dos_before,
      });
    }
  }

  for (const f of state.forecasts) {
    if (f.risk_status === 'RED' || f.risk_status === 'AMBER') {
      alerts.push({
        id: `alert_stock_${f.facility_id}_${f.medicine_id}`,
        severity: f.risk_status,
        category: 'STOCKOUT',
        facility_id: f.facility_id,
        facility_name: f.facility_name,
        medicine_name: f.medicine_name,
        title: `${f.medicine_name} · ${f.days_of_stock}d cover (${f.ved_tier})`,
        detail: f.risk_reason,
        dos: f.days_of_stock,
      });
    }
  }

  const severityOrder = { RED: 0, AMBER: 1, GREY: 2 };
  alerts.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  return {
    persistence_mode: getPersistenceModeLabel(),
    weather_provider_mode: weatherProviderMode,
    active_scenario: activeScenario,
    impact_metrics: {
      stockouts_prevented: stockoutsPrevented,
      expiry_wastage_saved_inr: totalExpiryWastageSaved,
      avg_lateral_fulfillment_hours: avgLateralHours,
      avg_central_warehouse_days: avgCentralDays,
      fulfillment_time_saved_label: `~${avgLateralHours} hrs lateral vs. ${avgCentralDays} days central`,
    },
    operational_kpis: {
      total_facilities: facilitySummaries.length,
      active_skus: state.medicines.length,
      safe_facilities: facilitySummaries.filter((f) => f.overall_risk === 'GREEN').length,
      amber_facilities: facilitySummaries.filter((f) => f.overall_risk === 'AMBER').length,
      red_facilities: facilitySummaries.filter((f) => f.overall_risk === 'RED').length,
      stale_facilities: facilitySummaries.filter((f) => f.overall_risk === 'GREY').length,
      pending_transfer_proposals: liveRecommendations.length,
      active_transfer_orders: activeTransfers.length,
      pending_purchase_orders: purchaseOrders.filter((p) => p.status === 'PROPOSED').length,
      expiry_exposure_inr: expiryExposureInr,
    },
    facilities: facilitySummaries,
    recommendations: liveRecommendations,
    rejected_candidates: state.optimization.rejectedCandidates,
    alerts: alerts.slice(0, 18),
  };
}

export async function ingestRawSubmission(params: {
  facilityId: string;
  sourceType: DataSubmission['source_type'];
  rawText: string;
  capturedAt?: string;
  idempotencyKey?: string;
  gpsLatitude?: number | null;
  gpsLongitude?: number | null;
  gpsAccuracy?: number | null;
  media?: { mimeType: string; base64Data: string; originalName: string } | null;
  manualItems?: ExtractedLineItem[];
  actor: string;
  role: UserRole;
}): Promise<{ submission: DataSubmission; duplicate: boolean }> {
  ensureSeeded();
  const db = getDb();
  const facilities = listFacilities();
  const medicines = listMedicines();
  const policy = getPolicySettings();

  const idempotencyKey =
    params.idempotencyKey?.trim() ||
    `sub_${crypto.createHash('sha256').update(`${params.facilityId}:${params.rawText}:${params.capturedAt ?? Date.now()}`).digest('hex').slice(0, 16)}`;

  // Duplicate detection on submission idempotency key
  const existingSub = db
    .prepare(`SELECT id FROM data_submissions WHERE extracted_payload LIKE ?`)
    .get(`%"idempotency_key":"${idempotencyKey}"%`) as { id: string } | undefined;

  if (existingSub) {
    const existingList = listDataSubmissions();
    const found = existingList.find((s) => s.id === existingSub.id)!;
    return { submission: found, duplicate: true };
  }

  let extraction;
  if (params.sourceType === 'MANUAL_FORM' && params.manualItems && params.manualItems.length > 0) {
    extraction = {
      parser_engine: 'MANUAL_ENTRY' as const,
      language_detected: 'Structured Form',
      overall_confidence: 1.0,
      requires_human_review: false,
      items: params.manualItems,
    };
  } else {
    extraction = await extractInventoryWithAI({
      rawText: params.rawText,
      defaultFacilityId: params.facilityId,
      facilities,
      medicines,
      confidenceThreshold: policy.aiConfidenceThreshold,
      media: params.media,
    });
  }

  // Validate stock availability for DISPENSE items and annotate warnings
  const allBatches = listBatches();
  for (const item of extraction.items) {
    if (item.action === 'DISPENSE' && item.matched_medicine_id && item.matched_facility_id && item.quantity) {
      const avail = allBatches
        .filter(
          (b) =>
            b.facility_id === item.matched_facility_id &&
            b.medicine_id === item.matched_medicine_id &&
            b.storage_status === 'ACTIVE'
        )
        .reduce((sum, b) => sum + Math.max(0, b.quantity_on_hand - b.quantity_reserved - b.quantity_quarantined), 0);
      if (item.quantity > avail) {
        item.warnings.push(
          `Dispense quantity (${item.quantity}) exceeds current available stock (${avail}) at facility — verify before approval.`
        );
        extraction.requires_human_review = true;
      }
    }
  }

  const nowIso = new Date().toISOString();
  const capturedAt = params.capturedAt || nowIso;
  const subId = newId('sub');

  // CRITICAL SAFETY RULE: AI NEVER directly modifies inventory balances!
  // High-confidence items become AUTO_VALIDATED (awaiting 1-click ledger approval);
  // low-confidence items (<0.80) become NEEDS_REVIEW.
  const verificationStatus = extraction.requires_human_review
    ? 'NEEDS_REVIEW'
    : 'AUTO_VALIDATED';

  const payload = {
    parser_engine: extraction.parser_engine,
    model_name: 'model_name' in extraction ? extraction.model_name : undefined,
    fallback_reason: 'fallback_reason' in extraction ? extraction.fallback_reason : undefined,
    language_detected: extraction.language_detected,
    items: extraction.items,
    idempotency_key: idempotencyKey,
  };

  db.prepare(`
    INSERT INTO data_submissions (
      id, facility_id, source_type, raw_payload_reference, extracted_payload,
      confidence, verification_status, captured_at, synced_at,
      gps_latitude, gps_longitude, gps_accuracy, verified_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    subId,
    extraction.items[0]?.matched_facility_id || params.facilityId,
    params.sourceType,
    params.media ? `[${params.media.originalName}] ${params.rawText}`.trim() : params.rawText,
    JSON.stringify(payload),
    extraction.overall_confidence,
    verificationStatus,
    capturedAt,
    nowIso,
    params.gpsLatitude ?? null,
    params.gpsLongitude ?? null,
    params.gpsAccuracy ?? null,
    null,
    nowIso
  );

  appendAuditLog({
    actor: params.actor,
    role: params.role,
    action: 'SUBMISSION_EXTRACTED',
    entity_type: 'data_submission',
    entity_id: subId,
    new_value: {
      source_type: params.sourceType,
      parser_engine: extraction.parser_engine,
      confidence: extraction.overall_confidence,
      verification_status: verificationStatus,
      item_count: extraction.items.length,
    },
    reason: 'Structured proposal generated — awaiting authorized ledger approval',
  });

  const saved = listDataSubmissions().find((s) => s.id === subId)!;
  return { submission: saved, duplicate: false };
}

export function approveOrRejectSubmission(params: {
  submissionId: string;
  decision: 'APPROVE' | 'REJECT';
  editedItems?: ExtractedLineItem[];
  reason?: string;
  actor: string;
  role: UserRole;
}): { submission: DataSubmission; postedTransactions: number } {
  ensureSeeded();
  const db = getDb();
  const submission = listDataSubmissions().find((s) => s.id === params.submissionId);
  if (!submission) {
    throw new Error('Submission not found');
  }
  if (submission.verification_status === 'APPROVED_POSTED') {
    return { submission, postedTransactions: 0 };
  }

  // Low-confidence review requires DMO or District Admin
  if (
    submission.verification_status === 'NEEDS_REVIEW' &&
    params.decision === 'APPROVE' &&
    params.role !== 'DMO' &&
    params.role !== 'DISTRICT_ADMIN'
  ) {
    throw new Error('Low-confidence submissions (< 0.80) require DMO or District Administrator verification.');
  }

  const nowIso = new Date().toISOString();

  if (params.decision === 'REJECT') {
    db.prepare(
      `UPDATE data_submissions SET verification_status = 'REJECTED', verified_by = ? WHERE id = ?`
    ).run(params.actor, submission.id);

    appendAuditLog({
      actor: params.actor,
      role: params.role,
      action: 'SUBMISSION_REJECTED',
      entity_type: 'data_submission',
      entity_id: submission.id,
      previous_value: { verification_status: submission.verification_status },
      new_value: { verification_status: 'REJECTED' },
      reason: params.reason || 'Rejected during verification review',
    });

    return {
      submission: listDataSubmissions().find((s) => s.id === submission.id)!,
      postedTransactions: 0,
    };
  }

  const itemsToPost = params.editedItems ?? submission.extracted_payload.items;
  if (!itemsToPost || itemsToPost.length === 0) {
    throw new Error('No line items to post.');
  }

  let postedCount = 0;

  db.exec('BEGIN TRANSACTION;');
  try {
    for (let idx = 0; idx < itemsToPost.length; idx++) {
      const item = itemsToPost[idx];
      if (!item.matched_medicine_id || !item.quantity || item.quantity <= 0 || !item.action) {
        throw new Error(`Line item #${idx + 1} is incomplete (medicine, quantity, and action are required).`);
      }

      const facId = item.matched_facility_id || submission.facility_id;
      const medId = item.matched_medicine_id;
      const txnIdempKey = `${submission.extracted_payload.idempotency_key}_item_${idx}`;

      // Idempotent duplicate ledger guard
      const dupTxn = db
        .prepare(`SELECT id FROM inventory_transactions WHERE idempotency_key = ?`)
        .get(txnIdempKey);
      if (dupTxn) continue;

      const medRow = db
        .prepare(`SELECT standard_unit FROM medicine_catalog WHERE id = ?`)
        .get(medId) as { standard_unit: string } | undefined;
      const unit = item.unit || medRow?.standard_unit || 'unit';

      let batchId: string | null = null;

      if (item.action === 'RECEIPT' || item.action === 'TRANSFER_IN') {
        const batchNo = item.batch_no?.trim() || `RCP-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const existingBatch = db
          .prepare(`SELECT id, quantity_on_hand FROM inventory_batches WHERE facility_id = ? AND medicine_id = ? AND batch_no = ?`)
          .get(facId, medId, batchNo) as { id: string; quantity_on_hand: number } | undefined;

        if (existingBatch) {
          batchId = existingBatch.id;
          db.prepare(
            `UPDATE inventory_batches SET quantity_on_hand = quantity_on_hand + ?, storage_status = 'ACTIVE', updated_at = ? WHERE id = ?`
          ).run(item.quantity, nowIso, existingBatch.id);
        } else {
          batchId = newId('bat');
          const defaultExp =
            item.expiry_date ||
            new Date(Date.now() + 240 * 86400000).toISOString().slice(0, 10);
          db.prepare(`
            INSERT INTO inventory_batches (
              id, medicine_id, facility_id, batch_no, quantity_on_hand, quantity_reserved,
              quantity_quarantined, expiry_date, manufacturing_date, received_at,
              storage_status, metadata, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 'ACTIVE', ?, ?, ?)
          `).run(
            batchId,
            medId,
            facId,
            batchNo,
            item.quantity,
            defaultExp,
            new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10),
            nowIso,
            JSON.stringify({ source_submission_id: submission.id }),
            nowIso,
            nowIso
          );
        }
      } else {
        // FEFO deduction across active batches
        const activeBatches = db
          .prepare(
            `SELECT id, quantity_on_hand, quantity_reserved, quantity_quarantined
             FROM inventory_batches
             WHERE facility_id = ? AND medicine_id = ? AND storage_status = 'ACTIVE'
             ORDER BY expiry_date ASC`
          )
          .all(facId, medId) as Array<{
          id: string;
          quantity_on_hand: number;
          quantity_reserved: number;
          quantity_quarantined: number;
        }>;

        let remainingToDeduct = item.quantity;
        for (const b of activeBatches) {
          if (remainingToDeduct <= 0) break;
          const avail = Math.max(0, b.quantity_on_hand - b.quantity_reserved - b.quantity_quarantined);
          if (avail <= 0) continue;
          const take = Math.min(avail, remainingToDeduct);
          if (!batchId) batchId = b.id;
          db.prepare(
            `UPDATE inventory_batches SET quantity_on_hand = quantity_on_hand - ?, updated_at = ? WHERE id = ?`
          ).run(take, nowIso, b.id);
          remainingToDeduct -= take;
        }
      }

      db.prepare(`
        INSERT INTO inventory_transactions (
          id, facility_id, medicine_id, batch_id, transaction_type, quantity, unit,
          idempotency_key, source_submission_id, reference_order_id, performed_by,
          approved_by, transaction_timestamp, metadata
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)
      `).run(
        newId('txn'),
        facId,
        medId,
        batchId,
        item.action,
        item.quantity,
        unit,
        txnIdempKey,
        submission.id,
        params.actor,
        params.actor,
        nowIso,
        JSON.stringify({
          batch_no: item.batch_no,
          source_type: submission.source_type,
        })
      );

      // Update facility freshness timestamp!
      db.prepare(`UPDATE facilities SET last_synced_at = ?, updated_at = ? WHERE id = ?`).run(
        nowIso,
        nowIso,
        facId
      );
      postedCount++;
    }

    const updatedPayload = {
      ...submission.extracted_payload,
      items: itemsToPost,
    };

    db.prepare(
      `UPDATE data_submissions
       SET verification_status = 'APPROVED_POSTED', verified_by = ?, extracted_payload = ?
       WHERE id = ?`
    ).run(params.actor, JSON.stringify(updatedPayload), submission.id);

    appendAuditLog({
      actor: params.actor,
      role: params.role,
      action: 'SUBMISSION_APPROVED_LEDGER_POSTED',
      entity_type: 'data_submission',
      entity_id: submission.id,
      previous_value: { verification_status: submission.verification_status },
      new_value: { verification_status: 'APPROVED_POSTED', posted_transactions: postedCount },
      reason: params.reason || 'Verified and posted to inventory ledger',
    });

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return {
    submission: listDataSubmissions().find((s) => s.id === submission.id)!,
    postedTransactions: postedCount,
  };
}

export function createTransferOrderFromRecommendation(params: {
  sourceFacilityId: string;
  destinationFacilityId: string;
  medicineId: string;
  batchId: string;
  quantity: number;
  distanceKm: number;
  travelTimeHours: number;
  priority: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  metadata: TransferOrder['metadata'];
  approveImmediately: boolean;
  actor: string;
  role: UserRole;
}): TransferOrder {
  ensureSeeded();
  if (params.approveImmediately && params.role !== 'DMO' && params.role !== 'DISTRICT_ADMIN') {
    throw new Error('Only the District Medical Officer (DMO) or District Administrator can approve lateral transfers.');
  }

  const db = getDb();
  const batch = db
    .prepare(`SELECT * FROM inventory_batches WHERE id = ?`)
    .get(params.batchId) as Record<string, unknown> | undefined;
  if (!batch) throw new Error('Source batch not found.');

  const avail =
    Number(batch.quantity_on_hand) -
    Number(batch.quantity_reserved) -
    Number(batch.quantity_quarantined);
  if (params.quantity <= 0 || params.quantity > avail) {
    throw new Error(`Requested transfer quantity (${params.quantity}) exceeds available batch stock (${avail}).`);
  }

  const nowIso = new Date().toISOString();
  const id = newId('trf');
  const code = `TRF-SN-2026-${String(Math.floor(100 + Math.random() * 899))}`;
  // Atomic reservation when approved immediately: PROPOSED -> APPROVED -> RESERVED
  const status: TransferStatus = params.approveImmediately ? 'RESERVED' : 'PROPOSED';

  db.exec('BEGIN TRANSACTION;');
  try {
    db.prepare(`
      INSERT INTO transfer_orders (
        id, transfer_code, source_facility_id, destination_facility_id, medicine_id, batch_id,
        proposed_quantity, approved_quantity, dispatched_quantity, received_quantity,
        estimated_road_distance, estimated_travel_time, priority, status,
        proposed_at, approved_by, dispatched_at, received_at, metadata
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)
    `).run(
      id,
      code,
      params.sourceFacilityId,
      params.destinationFacilityId,
      params.medicineId,
      params.batchId,
      params.quantity,
      params.approveImmediately ? params.quantity : null,
      params.distanceKm,
      params.travelTimeHours,
      params.priority,
      status,
      nowIso,
      params.approveImmediately ? params.actor : null,
      JSON.stringify(params.metadata ?? {})
    );

    if (params.approveImmediately) {
      // Immediately reserve stock on source batch to prevent double-allocation!
      db.prepare(
        `UPDATE inventory_batches SET quantity_reserved = quantity_reserved + ?, updated_at = ? WHERE id = ?`
      ).run(params.quantity, nowIso, params.batchId);
    }

    appendAuditLog({
      actor: params.actor,
      role: params.role,
      action: params.approveImmediately ? 'TRANSFER_APPROVED_AND_RESERVED' : 'TRANSFER_PROPOSED',
      entity_type: 'transfer_order',
      entity_id: id,
      new_value: {
        transfer_code: code,
        status,
        quantity: params.quantity,
        batch_id: params.batchId,
        is_substitution: Boolean(params.metadata?.is_substitution),
      },
      reason: params.metadata?.explanation || 'Lateral transfer order created',
    });

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return listTransferOrders().find((t) => t.id === id)!;
}

export function transitionTransferOrder(params: {
  transferId: string;
  nextStatus: TransferStatus;
  reason?: string;
  actor: string;
  role: UserRole;
}): TransferOrder {
  ensureSeeded();
  const db = getDb();
  const order = listTransferOrders().find((t) => t.id === params.transferId);
  if (!order) throw new Error('Transfer order not found.');

  const prevStatus = order.status;
  const nowIso = new Date().toISOString();
  const qty = order.approved_quantity ?? order.proposed_quantity;

  // Enforce role permissions per transition
  if (
    (params.nextStatus === 'APPROVED' ||
      params.nextStatus === 'RESERVED' ||
      params.nextStatus === 'REJECTED') &&
    params.role !== 'DMO' &&
    params.role !== 'DISTRICT_ADMIN'
  ) {
    throw new Error('Only DMO or District Administrator can approve or reject transfer orders.');
  }

  db.exec('BEGIN TRANSACTION;');
  try {
    if (params.nextStatus === 'RESERVED' || params.nextStatus === 'APPROVED') {
      const batch = db
        .prepare(`SELECT quantity_on_hand, quantity_reserved, quantity_quarantined FROM inventory_batches WHERE id = ?`)
        .get(order.batch_id) as { quantity_on_hand: number; quantity_reserved: number; quantity_quarantined: number };
      const avail = batch.quantity_on_hand - batch.quantity_reserved - batch.quantity_quarantined;
      if (qty > avail) {
        throw new Error(`Cannot reserve ${qty} units — only ${avail} available on batch.`);
      }
      db.prepare(
        `UPDATE inventory_batches SET quantity_reserved = quantity_reserved + ?, updated_at = ? WHERE id = ?`
      ).run(qty, nowIso, order.batch_id);

      db.prepare(
        `UPDATE transfer_orders SET status = 'RESERVED', approved_quantity = ?, approved_by = ? WHERE id = ?`
      ).run(qty, params.actor, order.id);
    } else if (params.nextStatus === 'DISPATCHED') {
      if (prevStatus !== 'RESERVED' && prevStatus !== 'APPROVED') {
        throw new Error(`Transfer must be RESERVED before dispatch (current: ${prevStatus}).`);
      }
      // Release reservation and deduct on-hand at source (stock now in-transit!)
      db.prepare(
        `UPDATE inventory_batches
         SET quantity_on_hand = MAX(0, quantity_on_hand - ?),
             quantity_reserved = MAX(0, quantity_reserved - ?),
             updated_at = ?
         WHERE id = ?`
      ).run(qty, qty, nowIso, order.batch_id);

      const medRow = db
        .prepare(`SELECT standard_unit FROM medicine_catalog WHERE id = ?`)
        .get(order.medicine_id) as { standard_unit: string };

      db.prepare(`
        INSERT INTO inventory_transactions (
          id, facility_id, medicine_id, batch_id, transaction_type, quantity, unit,
          idempotency_key, source_submission_id, reference_order_id, performed_by,
          approved_by, transaction_timestamp, metadata
        ) VALUES (?, ?, ?, ?, 'TRANSFER_OUT', ?, ?, ?, NULL, ?, ?, ?, ?, ?)
      `).run(
        newId('txn'),
        order.source_facility_id,
        order.medicine_id,
        order.batch_id,
        qty,
        medRow?.standard_unit || 'unit',
        `trf_out_${order.id}`,
        order.id,
        params.actor,
        order.approved_by || params.actor,
        nowIso,
        JSON.stringify({ transfer_code: order.transfer_code, in_transit: true })
      );

      db.prepare(
        `UPDATE transfer_orders SET status = 'DISPATCHED', dispatched_quantity = ?, dispatched_at = ? WHERE id = ?`
      ).run(qty, nowIso, order.id);
    } else if (params.nextStatus === 'RECEIVED' || params.nextStatus === 'CLOSED') {
      if (prevStatus === 'DISPATCHED') {
        // Credit destination facility batch and post TRANSFER_IN ledger entry
        const srcBatch = db
          .prepare(`SELECT * FROM inventory_batches WHERE id = ?`)
          .get(order.batch_id) as Record<string, unknown>;
        const batchNo = String(srcBatch.batch_no);
        const destMedId = order.medicine_id;

        const existingDestBatch = db
          .prepare(`SELECT id FROM inventory_batches WHERE facility_id = ? AND medicine_id = ? AND batch_no = ?`)
          .get(order.destination_facility_id, destMedId, batchNo) as { id: string } | undefined;

        let destBatchId: string;
        if (existingDestBatch) {
          destBatchId = existingDestBatch.id;
          db.prepare(
            `UPDATE inventory_batches SET quantity_on_hand = quantity_on_hand + ?, storage_status = 'ACTIVE', updated_at = ? WHERE id = ?`
          ).run(qty, nowIso, destBatchId);
        } else {
          destBatchId = newId('bat');
          db.prepare(`
            INSERT INTO inventory_batches (
              id, medicine_id, facility_id, batch_no, quantity_on_hand, quantity_reserved,
              quantity_quarantined, expiry_date, manufacturing_date, received_at,
              storage_status, metadata, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 'ACTIVE', ?, ?, ?)
          `).run(
            destBatchId,
            destMedId,
            order.destination_facility_id,
            batchNo,
            qty,
            String(srcBatch.expiry_date),
            String(srcBatch.manufacturing_date),
            nowIso,
            JSON.stringify({ transfer_code: order.transfer_code }),
            nowIso,
            nowIso
          );
        }

        const medRow = db
          .prepare(`SELECT standard_unit FROM medicine_catalog WHERE id = ?`)
          .get(destMedId) as { standard_unit: string };

        db.prepare(`
          INSERT INTO inventory_transactions (
            id, facility_id, medicine_id, batch_id, transaction_type, quantity, unit,
            idempotency_key, source_submission_id, reference_order_id, performed_by,
            approved_by, transaction_timestamp, metadata
          ) VALUES (?, ?, ?, ?, 'TRANSFER_IN', ?, ?, ?, NULL, ?, ?, ?, ?, ?)
        `).run(
          newId('txn'),
          order.destination_facility_id,
          destMedId,
          destBatchId,
          qty,
          medRow?.standard_unit || 'unit',
          `trf_in_${order.id}`,
          order.id,
          params.actor,
          order.approved_by || params.actor,
          nowIso,
          JSON.stringify({ transfer_code: order.transfer_code })
        );

        db.prepare(`UPDATE facilities SET last_synced_at = ?, updated_at = ? WHERE id = ?`).run(
          nowIso,
          nowIso,
          order.destination_facility_id
        );
      }

      db.prepare(
        `UPDATE transfer_orders SET status = ?, received_quantity = ?, received_at = ? WHERE id = ?`
      ).run(params.nextStatus, qty, nowIso, order.id);
    } else if (params.nextStatus === 'REJECTED' || params.nextStatus === 'CANCELLED') {
      if (prevStatus === 'RESERVED') {
        // Release reserved quantity back to available stock
        db.prepare(
          `UPDATE inventory_batches SET quantity_reserved = MAX(0, quantity_reserved - ?), updated_at = ? WHERE id = ?`
        ).run(qty, nowIso, order.batch_id);
      }
      const nextMeta = { ...order.metadata, rejection_reason: params.reason || 'Cancelled' };
      db.prepare(`UPDATE transfer_orders SET status = ?, metadata = ? WHERE id = ?`).run(
        params.nextStatus,
        JSON.stringify(nextMeta),
        order.id
      );
    } else {
      db.prepare(`UPDATE transfer_orders SET status = ? WHERE id = ?`).run(
        params.nextStatus,
        order.id
      );
    }

    appendAuditLog({
      actor: params.actor,
      role: params.role,
      action: `TRANSFER_${params.nextStatus}`,
      entity_type: 'transfer_order',
      entity_id: order.id,
      previous_value: { status: prevStatus },
      new_value: { status: params.nextStatus, quantity: qty },
      reason: params.reason || `Transfer ${order.transfer_code} transitioned to ${params.nextStatus}`,
    });

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return listTransferOrders().find((t) => t.id === order.id)!;
}

export function transitionPurchaseOrder(params: {
  poId: string;
  nextStatus: PurchaseOrderStatus;
  reason?: string;
  actor: string;
  role: UserRole;
}): PurchaseOrder {
  ensureSeeded();
  const db = getDb();
  const po = listPurchaseOrders().find((p) => p.id === params.poId);
  if (!po) throw new Error('Purchase order not found.');

  if (
    (params.nextStatus === 'APPROVED' || params.nextStatus === 'REJECTED') &&
    params.role !== 'DMO' &&
    params.role !== 'DISTRICT_ADMIN'
  ) {
    throw new Error('Only DMO or District Administrator can approve or reject purchase orders.');
  }

  if (
    (params.nextStatus === 'DISPATCHED' || params.nextStatus === 'DELIVERED') &&
    params.role !== 'WAREHOUSE_MANAGER' &&
    params.role !== 'DISTRICT_ADMIN' &&
    params.role !== 'DMO'
  ) {
    throw new Error('Only Warehouse Manager, DMO, or District Admin can dispatch or deliver central purchase orders.');
  }

  const nowIso = new Date().toISOString();
  db.exec('BEGIN TRANSACTION;');
  try {
    db.prepare(
      `UPDATE purchase_orders SET status = ?, approved_by = COALESCE(approved_by, ?) WHERE id = ?`
    ).run(params.nextStatus, params.actor, po.id);

    if (params.nextStatus === 'DELIVERED') {
      const batchId = newId('bat');
      const batchNo = `CWH-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      db.prepare(`
        INSERT INTO inventory_batches (
          id, medicine_id, facility_id, batch_no, quantity_on_hand, quantity_reserved,
          quantity_quarantined, expiry_date, manufacturing_date, received_at,
          storage_status, metadata, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 'ACTIVE', ?, ?, ?)
      `).run(
        batchId,
        po.medicine_id,
        po.facility_id,
        batchNo,
        po.requested_quantity,
        new Date(Date.now() + 300 * 86400000).toISOString().slice(0, 10),
        new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10),
        nowIso,
        JSON.stringify({ purchase_order_code: po.purchase_order_code }),
        nowIso,
        nowIso
      );

      db.prepare(`
        INSERT INTO inventory_transactions (
          id, facility_id, medicine_id, batch_id, transaction_type, quantity, unit,
          idempotency_key, source_submission_id, reference_order_id, performed_by,
          approved_by, transaction_timestamp, metadata
        ) VALUES (?, ?, ?, ?, 'RECEIPT', ?, ?, ?, NULL, ?, ?, ?, ?, ?)
      `).run(
        newId('txn'),
        po.facility_id,
        po.medicine_id,
        batchId,
        po.requested_quantity,
        po.metadata?.unit || 'unit',
        `po_deliv_${po.id}`,
        po.id,
        params.actor,
        po.approved_by || params.actor,
        nowIso,
        JSON.stringify({ purchase_order_code: po.purchase_order_code })
      );

      db.prepare(`UPDATE facilities SET last_synced_at = ?, updated_at = ? WHERE id = ?`).run(
        nowIso,
        nowIso,
        po.facility_id
      );
    }

    appendAuditLog({
      actor: params.actor,
      role: params.role,
      action: `PO_${params.nextStatus}`,
      entity_type: 'purchase_order',
      entity_id: po.id,
      previous_value: { status: po.status },
      new_value: { status: params.nextStatus, quantity: po.requested_quantity },
      reason: params.reason || `Purchase Order ${po.purchase_order_code} marked ${params.nextStatus}`,
    });

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return listPurchaseOrders().find((p) => p.id === po.id)!;
}

export function runScenarioSimulation(
  scenario: SimulationParams,
  actor: string,
  role: UserRole
): SimulationComparison {
  ensureSeeded();
  const beforeState = evaluateDistrictState(BASELINE_SCENARIO);
  const afterState = evaluateDistrictState(scenario);

  // Activate scenario for the live Command Center & Redistribution views too
  activeScenario = { ...scenario };
  persistForecastSnapshot(afterState.forecasts, scenario);

  const beforeFacs = buildFacilitySummaries(
    beforeState.facilities,
    beforeState.forecasts,
    beforeState.weatherByFacility,
    beforeState.policy,
    beforeState.referenceDate
  );
  const afterFacs = buildFacilitySummaries(
    afterState.facilities,
    afterState.forecasts,
    afterState.weatherByFacility,
    afterState.policy,
    afterState.referenceDate
  );

  const beforeForecastMap = new Map(
    beforeState.forecasts.map((f) => [`${f.facility_id}::${f.medicine_id}`, f])
  );

  const deltas: SimulationComparison['facility_deltas'] = [];
  for (const afterF of afterState.forecasts) {
    const key = `${afterF.facility_id}::${afterF.medicine_id}`;
    const beforeF = beforeForecastMap.get(key);
    if (!beforeF) continue;

    const changed =
      beforeF.risk_status !== afterF.risk_status ||
      Math.abs((beforeF.days_of_stock ?? 0) - (afterF.days_of_stock ?? 0)) >= 1.5;

    if (changed) {
      const rec = afterState.optimization.recommendations.find(
        (r) => r.destination_facility_id === afterF.facility_id && r.medicine_id === afterF.medicine_id
      );
      const po = afterState.optimization.fallbackPurchaseOrders.find(
        (p) => p.facility_id === afterF.facility_id && p.medicine_id === afterF.medicine_id
      );
      const blocked = afterState.optimization.rejectedCandidates.some(
        (r) =>
          r.recipient_facility_id === afterF.facility_id &&
          r.medicine_id === afterF.medicine_id &&
          r.rejection_stage === 'ROUTE_BLOCKED'
      );

      let actionTriggered = 'Monitoring elevated consumption';
      if (rec) {
        actionTriggered = `Lateral transfer: ${rec.recommended_quantity} ${rec.unit}s from ${rec.source_facility_name}`;
      } else if (blocked && po) {
        actionTriggered = `Route blocked → Central PO (${po.requested_quantity} ${afterF.standard_unit}s)`;
      } else if (po) {
        actionTriggered = `Central Warehouse PO (${po.requested_quantity} ${afterF.standard_unit}s)`;
      }

      deltas.push({
        facility_id: afterF.facility_id,
        facility_name: afterF.facility_name,
        facility_type: afterF.facility_type,
        medicine_name: afterF.medicine_name,
        ved_tier: afterF.ved_tier,
        before_dos: beforeF.days_of_stock,
        after_dos: afterF.days_of_stock,
        before_risk: beforeF.risk_status,
        after_risk: afterF.risk_status,
        demand_multiplier_after: Number(
          (afterF.weather_multiplier * afterF.outbreak_multiplier).toFixed(2)
        ),
        action_triggered: actionTriggered,
      });
    }
  }

  // Sort most severe risk escalations first
  const riskScore: Record<RiskStatus, number> = { RED: 3, AMBER: 2, GREY: 1, GREEN: 0 };
  deltas.sort((a, b) => {
    const diff = (riskScore[b.after_risk] - riskScore[b.before_risk]) - (riskScore[a.after_risk] - riskScore[a.before_risk]);
    if (diff !== 0) return diff;
    return (a.after_dos ?? 999) - (b.after_dos ?? 999);
  });

  appendAuditLog({
    actor,
    role,
    action: 'SIMULATION_EXECUTED',
    entity_type: 'scenario',
    entity_id: `${scenario.weather}_${scenario.outbreak}_${scenario.logistics}`,
    new_value: {
      scenario,
      red_before: beforeFacs.filter((f) => f.overall_risk === 'RED').length,
      red_after: afterFacs.filter((f) => f.overall_risk === 'RED').length,
      transfers_after: afterState.optimization.recommendations.length,
    },
    reason: 'Live Monsoon/Outbreak backend recalculation executed',
  });

  return {
    scenario,
    before: {
      safe_facilities: beforeFacs.filter((f) => f.overall_risk === 'GREEN').length,
      amber_facilities: beforeFacs.filter((f) => f.overall_risk === 'AMBER').length,
      red_facilities: beforeFacs.filter((f) => f.overall_risk === 'RED').length,
      stale_facilities: beforeFacs.filter((f) => f.overall_risk === 'GREY').length,
      recommended_transfers: beforeState.optimization.recommendations.length,
      fallback_pos: beforeState.optimization.fallbackPurchaseOrders.length,
      expiry_wastage_saved_inr: Math.round(
        beforeState.optimization.recommendations.reduce((s, r) => s + r.expiry_wastage_saved_inr, 0)
      ),
    },
    after: {
      safe_facilities: afterFacs.filter((f) => f.overall_risk === 'GREEN').length,
      amber_facilities: afterFacs.filter((f) => f.overall_risk === 'AMBER').length,
      red_facilities: afterFacs.filter((f) => f.overall_risk === 'RED').length,
      stale_facilities: afterFacs.filter((f) => f.overall_risk === 'GREY').length,
      recommended_transfers: afterState.optimization.recommendations.length,
      fallback_pos: afterState.optimization.fallbackPurchaseOrders.length,
      expiry_wastage_saved_inr: Math.round(
        afterState.optimization.recommendations.reduce((s, r) => s + r.expiry_wastage_saved_inr, 0)
      ),
    },
    facility_deltas: deltas,
    recommendations: afterState.optimization.recommendations,
    rejected_candidates: afterState.optimization.rejectedCandidates,
    generated_pos: afterState.optimization.fallbackPurchaseOrders,
  };
}

export function resetDemoDataset(actor: string, role: UserRole): void {
  const db = getDb();
  activeScenario = { ...BASELINE_SCENARIO };
  seedSuryanagarDistrict(db, true);
  appendAuditLog({
    actor,
    role,
    action: 'DEMO_DATASET_RESET',
    entity_type: 'system',
    entity_id: 'suryanagar_district',
    reason: 'Clean baseline Suryanagar District dataset restored',
  });
}

export function getMedicineDemandSeries(facilityId: string, medicineId: string) {
  ensureSeeded();
  const state = evaluateDistrictState(activeScenario);
  const forecast = state.forecasts.find(
    (f) => f.facility_id === facilityId && f.medicine_id === medicineId
  );

  const txns = listTransactions(5000).filter(
    (t) => t.facility_id === facilityId && t.medicine_id === medicineId && t.transaction_type === 'DISPENSE'
  );

  // Build 14 historical days + 14 projected days chart series
  const now = new Date();
  const dailyMap = new Map<string, number>();
  for (const t of txns) {
    const day = t.transaction_timestamp.slice(0, 10);
    dailyMap.set(day, (dailyMap.get(day) ?? 0) + t.quantity);
  }

  const series: Array<{
    date: string;
    label: string;
    historical: number | null;
    projected: number | null;
    lower: number | null;
    upper: number | null;
  }> = [];

  for (let d = -13; d <= 0; d++) {
    const dt = new Date(now.getTime() + d * 86400000);
    const key = dt.toISOString().slice(0, 10);
    const actual = dailyMap.get(key) ?? (forecast ? Math.round(forecast.average_30d) : 0);
    series.push({
      date: key,
      label: dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
      historical: actual,
      projected: d === 0 && forecast ? forecast.forecast_daily_demand : null,
      lower: d === 0 && forecast ? forecast.lower_demand_estimate : null,
      upper: d === 0 && forecast ? forecast.upper_demand_estimate : null,
    });
  }

  for (let d = 1; d <= 14; d++) {
    const dt = new Date(now.getTime() + d * 86400000);
    const key = dt.toISOString().slice(0, 10);
    series.push({
      date: key,
      label: dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
      historical: null,
      projected: forecast ? forecast.forecast_daily_demand : 0,
      lower: forecast ? forecast.lower_demand_estimate : 0,
      upper: forecast ? forecast.upper_demand_estimate : 0,
    });
  }

  return {
    forecast: forecast ?? null,
    batches: listBatches(facilityId, medicineId),
    series,
  };
}
