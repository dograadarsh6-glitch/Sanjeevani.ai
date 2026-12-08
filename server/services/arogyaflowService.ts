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
import { BASELINE_SCENARIO, SECURITY_CONSTANTS } from '../../src/shared/constants.ts';
import { getDb, getPersistenceModeLabel } from '../db/database.ts';
import { seedSuryanagarDistrict } from '../db/seed.ts';
import { computeDistrictForecasts } from '../engines/forecasting.ts';
import { extractInventoryWithAI } from '../engines/ingestion.ts';
import { runRedistributionOptimization } from '../engines/redistribution.ts';
import { inventoryRepository } from '../repositories/inventoryRepository.ts';
import { readCache } from '../utils/cache.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../utils/errors.ts';
import { logger } from '../utils/logger.ts';
import { sanitizeRecord, sanitizeString } from '../utils/sanitize.ts';

let activeScenario: SimulationParams = { ...BASELINE_SCENARIO };
let weatherProviderMode = 'Deterministic Demo Weather (Open-Meteo ready)';
let lastWeatherFetchTs = 0;

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function generateOrderCode(prefix: string): string {
  return `${prefix}-SN-2026-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

/** Ensures the Suryanagar District demonstration dataset is initialized. */
export function ensureSeeded(): void {
  const db = getDb();
  seedSuryanagarDistrict(db, false);
}

/** Retrieves active global inventory governance thresholds. */
export function getPolicySettings(): PolicySettings {
  return inventoryRepository.getPolicySettings();
}

/** Updates global inventory governance thresholds and appends an immutable audit log entry. */
export function updatePolicySettings(
  updates: Partial<PolicySettings>,
  actor: string,
  role: UserRole
): PolicySettings {
  if (role !== 'DISTRICT_ADMIN') {
    throw new ForbiddenError('Only District Administrator can modify governance thresholds.');
  }
  const prev = inventoryRepository.getPolicySettings();
  const next: PolicySettings = { ...prev, ...updates };
  const nowIso = new Date().toISOString();
  const safeActor = sanitizeString(actor, 120);

  inventoryRepository.savePolicySettings(next, safeActor, nowIso);
  appendAuditLog({
    actor: safeActor,
    role,
    action: 'POLICY_UPDATED',
    entity_type: 'policy_settings',
    entity_id: 'global_policy',
    previous_value: prev as unknown as Record<string, unknown>,
    new_value: next as unknown as Record<string, unknown>,
    reason: 'District Administrator updated inventory governance thresholds',
  });
  readCache.invalidate();
  return next;
}

/** Appends a tamper-evident audit trail record for any operational mutation. */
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
    sanitizeString(entry.actor, 120),
    entry.role,
    sanitizeString(entry.action, 80),
    sanitizeString(entry.entity_type, 60),
    sanitizeString(entry.entity_id, 80),
    entry.previous_value ? JSON.stringify(entry.previous_value) : null,
    entry.new_value ? JSON.stringify(entry.new_value) : null,
    new Date().toISOString(),
    entry.reason ? sanitizeString(entry.reason, 500) : null,
    JSON.stringify(sanitizeRecord(entry.metadata ?? {}))
  );
}

/** Lists all healthcare facilities ordered by facility code. */
export function listFacilities(): Facility[] {
  return inventoryRepository.listFacilities();
}

/** Lists all medicines in the district catalog ordered by VED criticality and generic name. */
export function listMedicines(): Medicine[] {
  return inventoryRepository.listMedicines();
}

/** Lists inventory batches optionally filtered by facility and/or medicine, ordered FEFO. */
export function listBatches(facilityId?: string, medicineId?: string): InventoryBatch[] {
  return inventoryRepository.listBatches(facilityId, medicineId);
}

/** Lists recent inventory ledger transactions up to the requested limit. */
export function listTransactions(limit = 2000): InventoryTransaction[] {
  return inventoryRepository.listTransactions(limit);
}

/** Returns the latest weather observation per facility keyed by facility_id. */
export function listWeatherByFacility(): Map<string, WeatherObservation> {
  return inventoryRepository.listWeatherByFacility();
}

/** Fetches live weather observations from Open-Meteo at most once every 15 minutes when enabled. */
export async function refreshLiveWeatherIfEnabled(): Promise<void> {
  if (process.env.OPEN_METEO_ENABLED === 'false' || process.env.NODE_ENV === 'test') return;
  if (Date.now() - lastWeatherFetchTs < 15 * 60 * 1000) return;
  lastWeatherFetchTs = Date.now();

  try {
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
  } catch (err) {
    logger.debug('Open-Meteo fetch unavailable; using deterministic weather baseline', {
      reason: err instanceof Error ? err.message : 'unknown',
    });
    weatherProviderMode = 'Deterministic Demo Weather (Open-Meteo offline fallback)';
  }
}

/** Lists all lateral transfer orders with joined facility, medicine, and batch attributes. */
export function listTransferOrders(): TransferOrder[] {
  return inventoryRepository.listTransferOrders();
}

/** Lists all central warehouse purchase orders with joined facility and medicine attributes. */
export function listPurchaseOrders(): PurchaseOrder[] {
  return inventoryRepository.listPurchaseOrders();
}

/** Lists recent multimodal inventory ingestion submissions. */
export function listDataSubmissions(): DataSubmission[] {
  return inventoryRepository.listDataSubmissions(60);
}

/** Lists recent audit log records ordered newest first. */
export function listAuditLogs(limit = 120): AuditLog[] {
  return inventoryRepository.listAuditLogs(limit);
}

/**
 * Computes full district demand forecasts and lateral redistribution recommendations
 * for the supplied scenario without mutating persistent inventory balances.
 */
export function evaluateDistrictState(scenario: SimulationParams = activeScenario) {
  const facilities = inventoryRepository.listFacilities();
  const medicines = inventoryRepository.listMedicines();
  const batches = inventoryRepository.listBatches();
  const transactions = inventoryRepository.listTransactions(5000);
  const weatherByFacility = inventoryRepository.listWeatherByFacility();
  const policy = inventoryRepository.getPolicySettings();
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

/** Persists a daily forecast snapshot for the active scenario inside a single transaction. */
export function persistForecastSnapshot(forecasts: ForecastItem[], scenario: SimulationParams): void {
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();
  const scenarioId = `${scenario.weather}_${scenario.outbreak}_${scenario.logistics}`;

  db.exec('BEGIN IMMEDIATE;');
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

/** Persists any newly generated fallback purchase orders that do not already have an active PO. */
export function ensureFallbackPurchaseOrdersSaved(fallbackPos: PurchaseOrder[]): PurchaseOrder[] {
  const db = getDb();
  const existing = inventoryRepository.listPurchaseOrders();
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

  let inserted = false;
  for (const po of fallbackPos) {
    const key = `${po.facility_id}::${po.medicine_id}`;
    if (!activeKeySet.has(key)) {
      insertPo.run(
        newId('po'),
        generateOrderCode('PO'),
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
      inserted = true;
    }
  }

  return inserted ? inventoryRepository.listPurchaseOrders() : existing;
}

/** Aggregates per-facility health risk, sync freshness, near-expiry exposure, and lowest DOS. */
export function buildFacilitySummaries(
  facilities: Facility[],
  forecasts: ForecastItem[],
  weatherByFacility: Map<string, WeatherObservation>,
  policy: PolicySettings,
  referenceDate: Date
): FacilitySummary[] {
  const forecastsByFac = new Map<string, ForecastItem[]>();
  for (const f of forecasts) {
    const list = forecastsByFac.get(f.facility_id);
    if (list) {
      list.push(f);
    } else {
      forecastsByFac.set(f.facility_id, [f]);
    }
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
    if (isStale) overallRisk = 'GREY';
    else if (criticalCount > 0) overallRisk = 'RED';
    else if (warningCount > 0) overallRisk = 'AMBER';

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

function buildPrioritizedAlerts(params: {
  facilitySummaries: FacilitySummary[];
  facilities: Facility[];
  forecasts: ForecastItem[];
  liveRecommendations: DashboardSummary['recommendations'];
  rejectedCandidates: DashboardSummary['rejected_candidates'];
  policy: PolicySettings;
}): DashboardSummary['alerts'] {
  const {
    facilitySummaries,
    facilities,
    forecasts,
    liveRecommendations,
    rejectedCandidates,
    policy,
  } = params;

  const alerts: DashboardSummary['alerts'] = [];
  const facilityMap = new Map(facilities.map((f) => [f.id, f]));
  const forecastMap = new Map(forecasts.map((f) => [`${f.facility_id}::${f.medicine_id}`, f]));
  const coveredDestMeds = new Set(
    liveRecommendations.map((r) => `${r.destination_facility_id}::${r.medicine_id}`)
  );
  const seenColdChainAlerts = new Set<string>();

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
        detail: `${fac.facility_name} exceeded the ${policy.freshnessThresholdHours}h freshness threshold and is excluded as a donor until verified.`,
        dos: null,
      });
    }
  }

  for (const rej of rejectedCandidates) {
    if (rej.rejection_stage !== 'COLD_CHAIN_VIOLATION') continue;
    const key = `${rej.recipient_facility_id}::${rej.medicine_id}`;
    const recipientFac = facilityMap.get(rej.recipient_facility_id);
    if (coveredDestMeds.has(key) && recipientFac?.has_cold_storage) continue;

    if (!seenColdChainAlerts.has(key)) {
      seenColdChainAlerts.add(key);
      alerts.push({
        id: `alert_cold_${rej.recipient_facility_id}_${rej.medicine_id}`,
        severity: 'RED',
        category: 'COLD_CHAIN',
        facility_id: rej.recipient_facility_id,
        facility_name: rej.recipient_facility_name,
        medicine_name: rej.medicine_name,
        title: `Cold-chain transfer blocked: ${rej.medicine_name}`,
        detail: rej.explanation,
        dos: forecastMap.get(key)?.days_of_stock ?? null,
      });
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

  for (const f of forecasts) {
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
  return alerts.slice(0, 18);
}

/**
 * Builds the live District Command Center summary including impact KPIs,
 * facility statuses, active redistribution recommendations, and prioritized alerts.
 */
export async function getDashboardSummary(): Promise<DashboardSummary> {
  ensureSeeded();
  await refreshLiveWeatherIfEnabled();

  const state = evaluateDistrictState(activeScenario);
  const transferOrders = inventoryRepository.listTransferOrders();
  const purchaseOrders = ensureFallbackPurchaseOrdersSaved(state.optimization.fallbackPurchaseOrders);

  const facilitySummaries = buildFacilitySummaries(
    state.facilities,
    state.forecasts,
    state.weatherByFacility,
    state.policy,
    state.referenceDate
  );

  const activeOrderKeys = new Set(
    transferOrders
      .filter((t) => ['PROPOSED', 'APPROVED', 'RESERVED', 'DISPATCHED'].includes(t.status))
      .map((t) => `${t.destination_facility_id}::${t.medicine_id}`)
  );

  const liveRecommendations = state.optimization.recommendations.filter(
    (rec) => !activeOrderKeys.has(`${rec.destination_facility_id}::${rec.medicine_id}`)
  );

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

  let safeFacilities = 0;
  let amberFacilities = 0;
  let redFacilities = 0;
  let staleFacilities = 0;
  for (const fac of facilitySummaries) {
    if (fac.overall_risk === 'GREEN') safeFacilities++;
    else if (fac.overall_risk === 'AMBER') amberFacilities++;
    else if (fac.overall_risk === 'RED') redFacilities++;
    else staleFacilities++;
  }

  const alerts = buildPrioritizedAlerts({
    facilitySummaries,
    facilities: state.facilities,
    forecasts: state.forecasts,
    liveRecommendations,
    rejectedCandidates: state.optimization.rejectedCandidates,
    policy: state.policy,
  });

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
      safe_facilities: safeFacilities,
      amber_facilities: amberFacilities,
      red_facilities: redFacilities,
      stale_facilities: staleFacilities,
      pending_transfer_proposals: liveRecommendations.length,
      active_transfer_orders: activeTransfers.length,
      pending_purchase_orders: purchaseOrders.filter((p) => p.status === 'PROPOSED').length,
      expiry_exposure_inr: expiryExposureInr,
    },
    facilities: facilitySummaries,
    recommendations: liveRecommendations,
    rejected_candidates: state.optimization.rejectedCandidates,
    alerts,
  };
}

/**
 * Ingests a multimodal or text field report, enforces idempotency and XSS sanitization,
 * runs AI/deterministic extraction, and persists a structured review proposal without altering balances.
 */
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

  const facility = inventoryRepository.findFacilityById(params.facilityId);
  if (!facility) {
    throw new NotFoundError(`Facility '${params.facilityId}' not found.`);
  }

  const sanitizedRawText = sanitizeString(params.rawText, SECURITY_CONSTANTS.MAX_TEXT_FIELD_LENGTH);
  const safeActor = sanitizeString(params.actor, 120);

  const idempotencyKey =
    params.idempotencyKey?.trim() ||
    `sub_${crypto.createHash('sha256').update(`${params.facilityId}:${sanitizedRawText}:${params.capturedAt ?? Date.now()}`).digest('hex').slice(0, 16)}`;

  const existingSub = inventoryRepository.findSubmissionByIdempotencyKey(idempotencyKey);
  if (existingSub) {
    return { submission: existingSub, duplicate: true };
  }

  const facilities = inventoryRepository.listFacilities();
  const medicines = inventoryRepository.listMedicines();
  const policy = inventoryRepository.getPolicySettings();

  let extraction;
  if (params.sourceType === 'MANUAL_FORM' && params.manualItems && params.manualItems.length > 0) {
    extraction = {
      parser_engine: 'MANUAL_ENTRY' as const,
      language_detected: 'Structured Form',
      overall_confidence: 1.0,
      requires_human_review: false,
      items: sanitizeRecord(params.manualItems),
    };
  } else {
    extraction = await extractInventoryWithAI({
      rawText: sanitizedRawText,
      defaultFacilityId: params.facilityId,
      facilities,
      medicines,
      confidenceThreshold: policy.aiConfidenceThreshold,
      media: params.media,
    });
  }

  // O(1) lookup against aggregated facility+medicine stock totals
  const availableStockMap = inventoryRepository.getAvailableStockByFacilityMedicine();
  for (const item of extraction.items) {
    item.medicine_raw = sanitizeString(item.medicine_raw || '', 200);
    if (item.batch_no) item.batch_no = sanitizeString(item.batch_no, 64);
    if (item.action === 'DISPENSE' && item.matched_medicine_id && item.matched_facility_id && item.quantity) {
      const avail = availableStockMap.get(`${item.matched_facility_id}::${item.matched_medicine_id}`) ?? 0;
      if (item.quantity > avail) {
        item.warnings.push(
          `Dispense quantity (${item.quantity}) exceeds current available stock (${avail}) at facility — verify before approval.`
        );
        extraction.requires_human_review = true;
      }
    }
  }

  const nowIso = new Date().toISOString();
  const capturedAt = params.capturedAt ? sanitizeString(params.capturedAt, 64) : nowIso;
  const subId = newId('sub');
  const verificationStatus = extraction.requires_human_review ? 'NEEDS_REVIEW' : 'AUTO_VALIDATED';

  const payload = {
    parser_engine: extraction.parser_engine,
    model_name: 'model_name' in extraction ? extraction.model_name : undefined,
    fallback_reason: 'fallback_reason' in extraction ? extraction.fallback_reason : undefined,
    language_detected: extraction.language_detected,
    items: extraction.items,
    idempotency_key: idempotencyKey,
  };

  const targetFacilityId = extraction.items[0]?.matched_facility_id || params.facilityId;
  const safeOriginalName = params.media ? sanitizeString(params.media.originalName, 160) : '';
  const rawReference = params.media
    ? `[${safeOriginalName}] ${sanitizedRawText}`.trim()
    : sanitizedRawText;

  db.prepare(`
    INSERT INTO data_submissions (
      id, facility_id, source_type, raw_payload_reference, extracted_payload,
      confidence, verification_status, captured_at, synced_at,
      gps_latitude, gps_longitude, gps_accuracy, verified_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    subId,
    targetFacilityId,
    params.sourceType,
    rawReference,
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
    actor: safeActor,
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

  readCache.invalidate();
  const saved = inventoryRepository.findSubmissionById(subId);
  if (!saved) {
    throw new NotFoundError('Failed to retrieve created submission.');
  }
  return { submission: saved, duplicate: false };
}

/**
 * Approves or rejects a parsed ingestion submission, enforcing human-in-the-loop RBAC
 * and atomically posting idempotent FEFO ledger transactions on approval.
 */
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
  const submission = inventoryRepository.findSubmissionById(params.submissionId);
  if (!submission) {
    throw new NotFoundError('Submission not found.');
  }
  if (submission.verification_status === 'APPROVED_POSTED') {
    return { submission, postedTransactions: 0 };
  }

  if (
    submission.verification_status === 'NEEDS_REVIEW' &&
    params.decision === 'APPROVE' &&
    params.role !== 'DMO' &&
    params.role !== 'DISTRICT_ADMIN'
  ) {
    throw new ForbiddenError(
      'Low-confidence submissions (< 0.80) require DMO or District Administrator verification.'
    );
  }

  const nowIso = new Date().toISOString();
  const safeActor = sanitizeString(params.actor, 120);
  const safeReason = params.reason ? sanitizeString(params.reason, 500) : undefined;

  if (params.decision === 'REJECT') {
    db.prepare(
      `UPDATE data_submissions SET verification_status = 'REJECTED', verified_by = ? WHERE id = ?`
    ).run(safeActor, submission.id);

    appendAuditLog({
      actor: safeActor,
      role: params.role,
      action: 'SUBMISSION_REJECTED',
      entity_type: 'data_submission',
      entity_id: submission.id,
      previous_value: { verification_status: submission.verification_status },
      new_value: { verification_status: 'REJECTED' },
      reason: safeReason || 'Rejected during verification review',
    });

    readCache.invalidate();
    return {
      submission: inventoryRepository.findSubmissionById(submission.id)!,
      postedTransactions: 0,
    };
  }

  const itemsToPost = params.editedItems
    ? sanitizeRecord(params.editedItems)
    : submission.extracted_payload.items;
  if (!itemsToPost || itemsToPost.length === 0) {
    throw new ValidationError('No line items to post.');
  }

  let postedCount = 0;

  db.exec('BEGIN IMMEDIATE;');
  try {
    for (let idx = 0; idx < itemsToPost.length; idx++) {
      const item = itemsToPost[idx];
      if (!item.matched_medicine_id || !item.quantity || item.quantity <= 0 || !item.action) {
        throw new ValidationError(
          `Line item #${idx + 1} is incomplete (medicine, quantity, and action are required).`
        );
      }

      const facId = item.matched_facility_id || submission.facility_id;
      const medId = item.matched_medicine_id;
      const txnIdempKey = `${submission.extracted_payload.idempotency_key}_item_${idx}`;

      const dupTxn = db
        .prepare(`SELECT id FROM inventory_transactions WHERE idempotency_key = ?`)
        .get(txnIdempKey);
      if (dupTxn) continue;

      const medRow = db
        .prepare(`SELECT standard_unit FROM medicine_catalog WHERE id = ?`)
        .get(medId) as { standard_unit: string } | undefined;
      if (!medRow) {
        throw new NotFoundError(`Medicine '${medId}' referenced in line item #${idx + 1} not found.`);
      }
      const unit = item.unit || medRow.standard_unit || 'unit';

      let batchId: string | null = null;

      if (item.action === 'RECEIPT' || item.action === 'TRANSFER_IN') {
        const batchNo =
          item.batch_no?.trim() ||
          `RCP-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const existingBatch = db
          .prepare(
            `SELECT id, quantity_on_hand FROM inventory_batches WHERE facility_id = ? AND medicine_id = ? AND batch_no = ?`
          )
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
        safeActor,
        safeActor,
        nowIso,
        JSON.stringify({
          batch_no: item.batch_no,
          source_type: submission.source_type,
        })
      );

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
    ).run(safeActor, JSON.stringify(updatedPayload), submission.id);

    appendAuditLog({
      actor: safeActor,
      role: params.role,
      action: 'SUBMISSION_APPROVED_LEDGER_POSTED',
      entity_type: 'data_submission',
      entity_id: submission.id,
      previous_value: { verification_status: submission.verification_status },
      new_value: { verification_status: 'APPROVED_POSTED', posted_transactions: postedCount },
      reason: safeReason || 'Verified and posted to inventory ledger',
    });

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  readCache.invalidate();
  return {
    submission: inventoryRepository.findSubmissionById(submission.id)!,
    postedTransactions: postedCount,
  };
}

/**
 * Creates a lateral transfer order from a recommendation, atomically reserving source batch
 * stock inside a `BEGIN IMMEDIATE` transaction with conditional availability check when approved.
 */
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
    throw new ForbiddenError(
      'Only the District Medical Officer (DMO) or District Administrator can approve lateral transfers.'
    );
  }
  if (params.sourceFacilityId === params.destinationFacilityId) {
    throw new ValidationError('Source and destination facilities must be different.');
  }

  const sourceFac = inventoryRepository.findFacilityById(params.sourceFacilityId);
  if (!sourceFac) throw new NotFoundError('Source facility not found.');
  const destFac = inventoryRepository.findFacilityById(params.destinationFacilityId);
  if (!destFac) throw new NotFoundError('Destination facility not found.');
  const med = inventoryRepository.findMedicineById(params.medicineId);
  if (!med) throw new NotFoundError('Medicine not found.');

  const db = getDb();
  const nowIso = new Date().toISOString();
  const safeActor = sanitizeString(params.actor, 120);
  const safeMeta = sanitizeRecord(params.metadata ?? {});
  const id = newId('trf');
  const code = generateOrderCode('TRF');
  const status: TransferStatus = params.approveImmediately ? 'RESERVED' : 'PROPOSED';

  db.exec('BEGIN IMMEDIATE;');
  try {
    const batch = db
      .prepare(
        `SELECT id, facility_id, quantity_on_hand, quantity_reserved, quantity_quarantined
         FROM inventory_batches WHERE id = ?`
      )
      .get(params.batchId) as
      | {
          id: string;
          facility_id: string;
          quantity_on_hand: number;
          quantity_reserved: number;
          quantity_quarantined: number;
        }
      | undefined;

    if (!batch) {
      throw new NotFoundError('Source batch not found.');
    }

    const avail = batch.quantity_on_hand - batch.quantity_reserved - batch.quantity_quarantined;
    if (params.quantity <= 0 || params.quantity > avail) {
      throw new ConflictError(
        `Requested transfer quantity (${params.quantity}) exceeds available batch stock (${avail}).`
      );
    }

    if (params.approveImmediately) {
      const updateResult = db
        .prepare(
          `UPDATE inventory_batches
           SET quantity_reserved = quantity_reserved + ?, updated_at = ?
           WHERE id = ? AND (quantity_on_hand - quantity_reserved - quantity_quarantined) >= ?`
        )
        .run(params.quantity, nowIso, params.batchId, params.quantity);

      if (Number(updateResult.changes) !== 1) {
        throw new ConflictError(
          `Concurrent stock reservation conflict: insufficient available stock on batch ${params.batchId}.`
        );
      }
    }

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
      params.approveImmediately ? safeActor : null,
      JSON.stringify(safeMeta)
    );

    appendAuditLog({
      actor: safeActor,
      role: params.role,
      action: params.approveImmediately ? 'TRANSFER_APPROVED_AND_RESERVED' : 'TRANSFER_PROPOSED',
      entity_type: 'transfer_order',
      entity_id: id,
      new_value: {
        transfer_code: code,
        status,
        quantity: params.quantity,
        batch_id: params.batchId,
        is_substitution: Boolean(safeMeta?.is_substitution),
      },
      reason:
        typeof safeMeta?.explanation === 'string' && safeMeta.explanation
          ? safeMeta.explanation
          : 'Lateral transfer order created',
    });

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  readCache.invalidate();
  return inventoryRepository.findTransferOrderById(id)!;
}

/**
 * Transitions a lateral transfer order across its lifecycle (PROPOSED → RESERVED → DISPATCHED → RECEIVED/CLOSED/CANCELLED)
 * while atomically updating batch reservations and posting ledger entries.
 */
export function transitionTransferOrder(params: {
  transferId: string;
  nextStatus: TransferStatus;
  reason?: string;
  actor: string;
  role: UserRole;
}): TransferOrder {
  ensureSeeded();
  const db = getDb();
  const order = inventoryRepository.findTransferOrderById(params.transferId);
  if (!order) throw new NotFoundError('Transfer order not found.');

  const prevStatus = order.status;
  const nowIso = new Date().toISOString();
  const qty = order.approved_quantity ?? order.proposed_quantity;
  const safeActor = sanitizeString(params.actor, 120);
  const safeReason = params.reason ? sanitizeString(params.reason, 500) : undefined;

  if (
    (params.nextStatus === 'APPROVED' ||
      params.nextStatus === 'RESERVED' ||
      params.nextStatus === 'REJECTED') &&
    params.role !== 'DMO' &&
    params.role !== 'DISTRICT_ADMIN'
  ) {
    throw new ForbiddenError(
      'Only DMO or District Administrator can approve or reject transfer orders.'
    );
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (params.nextStatus === 'RESERVED' || params.nextStatus === 'APPROVED') {
      if (prevStatus !== 'PROPOSED') {
        throw new ConflictError(`Transfer cannot be reserved from status ${prevStatus}.`);
      }
      const updateResult = db
        .prepare(
          `UPDATE inventory_batches
           SET quantity_reserved = quantity_reserved + ?, updated_at = ?
           WHERE id = ? AND (quantity_on_hand - quantity_reserved - quantity_quarantined) >= ?`
        )
        .run(qty, nowIso, order.batch_id, qty);

      if (Number(updateResult.changes) !== 1) {
        throw new ConflictError(`Cannot reserve ${qty} units — insufficient available stock on batch.`);
      }

      db.prepare(
        `UPDATE transfer_orders SET status = 'RESERVED', approved_quantity = ?, approved_by = ? WHERE id = ?`
      ).run(qty, safeActor, order.id);
    } else if (params.nextStatus === 'DISPATCHED') {
      if (prevStatus !== 'RESERVED' && prevStatus !== 'APPROVED') {
        throw new ConflictError(`Transfer must be RESERVED before dispatch (current: ${prevStatus}).`);
      }
      db.prepare(
        `UPDATE inventory_batches
         SET quantity_on_hand = MAX(0, quantity_on_hand - ?),
             quantity_reserved = MAX(0, quantity_reserved - ?),
             updated_at = ?
         WHERE id = ?`
      ).run(qty, qty, nowIso, order.batch_id);

      const medRow = db
        .prepare(`SELECT standard_unit FROM medicine_catalog WHERE id = ?`)
        .get(order.medicine_id) as { standard_unit: string } | undefined;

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
        safeActor,
        order.approved_by || safeActor,
        nowIso,
        JSON.stringify({ transfer_code: order.transfer_code, in_transit: true })
      );

      db.prepare(
        `UPDATE transfer_orders SET status = 'DISPATCHED', dispatched_quantity = ?, dispatched_at = ? WHERE id = ?`
      ).run(qty, nowIso, order.id);
    } else if (params.nextStatus === 'RECEIVED' || params.nextStatus === 'CLOSED') {
      if (prevStatus === 'DISPATCHED') {
        const srcBatch = db
          .prepare(`SELECT * FROM inventory_batches WHERE id = ?`)
          .get(order.batch_id) as Record<string, unknown>;
        const batchNo = String(srcBatch.batch_no);
        const destMedId = order.medicine_id;

        const existingDestBatch = db
          .prepare(
            `SELECT id FROM inventory_batches WHERE facility_id = ? AND medicine_id = ? AND batch_no = ?`
          )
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
          .get(destMedId) as { standard_unit: string } | undefined;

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
          safeActor,
          order.approved_by || safeActor,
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
        db.prepare(
          `UPDATE inventory_batches SET quantity_reserved = MAX(0, quantity_reserved - ?), updated_at = ? WHERE id = ?`
        ).run(qty, nowIso, order.batch_id);
      }
      const nextMeta = { ...order.metadata, rejection_reason: safeReason || 'Cancelled' };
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
      actor: safeActor,
      role: params.role,
      action: `TRANSFER_${params.nextStatus}`,
      entity_type: 'transfer_order',
      entity_id: order.id,
      previous_value: { status: prevStatus },
      new_value: { status: params.nextStatus, quantity: qty },
      reason: safeReason || `Transfer ${order.transfer_code} transitioned to ${params.nextStatus}`,
    });

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  readCache.invalidate();
  return inventoryRepository.findTransferOrderById(order.id)!;
}

/**
 * Transitions a central warehouse purchase order, enforcing role permissions and
 * creating an active batch + RECEIPT ledger transaction when marked DELIVERED.
 */
export function transitionPurchaseOrder(params: {
  poId: string;
  nextStatus: PurchaseOrderStatus;
  reason?: string;
  actor: string;
  role: UserRole;
}): PurchaseOrder {
  ensureSeeded();
  const db = getDb();
  const po = inventoryRepository.findPurchaseOrderById(params.poId);
  if (!po) throw new NotFoundError('Purchase order not found.');

  if (
    (params.nextStatus === 'APPROVED' || params.nextStatus === 'REJECTED') &&
    params.role !== 'DMO' &&
    params.role !== 'DISTRICT_ADMIN'
  ) {
    throw new ForbiddenError(
      'Only DMO or District Administrator can approve or reject purchase orders.'
    );
  }

  if (
    (params.nextStatus === 'DISPATCHED' || params.nextStatus === 'DELIVERED') &&
    params.role !== 'WAREHOUSE_MANAGER' &&
    params.role !== 'DISTRICT_ADMIN' &&
    params.role !== 'DMO'
  ) {
    throw new ForbiddenError(
      'Only Warehouse Manager, DMO, or District Admin can dispatch or deliver central purchase orders.'
    );
  }

  const nowIso = new Date().toISOString();
  const safeActor = sanitizeString(params.actor, 120);
  const safeReason = params.reason ? sanitizeString(params.reason, 500) : undefined;

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `UPDATE purchase_orders SET status = ?, approved_by = COALESCE(approved_by, ?) WHERE id = ?`
    ).run(params.nextStatus, safeActor, po.id);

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
        safeActor,
        po.approved_by || safeActor,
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
      actor: safeActor,
      role: params.role,
      action: `PO_${params.nextStatus}`,
      entity_type: 'purchase_order',
      entity_id: po.id,
      previous_value: { status: po.status },
      new_value: { status: params.nextStatus, quantity: po.requested_quantity },
      reason: safeReason || `Purchase Order ${po.purchase_order_code} marked ${params.nextStatus}`,
    });

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  readCache.invalidate();
  return inventoryRepository.findPurchaseOrderById(po.id)!;
}

function summarizeFacilityRisks(facilities: FacilitySummary[]) {
  let safe = 0;
  let amber = 0;
  let red = 0;
  let stale = 0;
  for (const fac of facilities) {
    if (fac.overall_risk === 'GREEN') safe++;
    else if (fac.overall_risk === 'AMBER') amber++;
    else if (fac.overall_risk === 'RED') red++;
    else stale++;
  }
  return { safe, amber, red, stale };
}

/**
 * Runs a live monsoon, outbreak, and logistics shock simulation comparing baseline vs.
 * stress-tested forecasts, recommendations, and central purchase orders in O(N) time.
 */
export function runScenarioSimulation(
  scenario: SimulationParams,
  actor: string,
  role: UserRole
): SimulationComparison {
  ensureSeeded();
  const beforeState = evaluateDistrictState(BASELINE_SCENARIO);
  const afterState = evaluateDistrictState(scenario);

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

  // Pre-indexed O(1) maps replacing nested .find()/.some() scans
  const beforeForecastMap = new Map(
    beforeState.forecasts.map((f) => [`${f.facility_id}::${f.medicine_id}`, f])
  );
  const recByDestMed = new Map(
    afterState.optimization.recommendations.map((r) => [
      `${r.destination_facility_id}::${r.medicine_id}`,
      r,
    ])
  );
  const poByFacMed = new Map(
    afterState.optimization.fallbackPurchaseOrders.map((p) => [
      `${p.facility_id}::${p.medicine_id}`,
      p,
    ])
  );
  const routeBlockedKeys = new Set(
    afterState.optimization.rejectedCandidates
      .filter((r) => r.rejection_stage === 'ROUTE_BLOCKED')
      .map((r) => `${r.recipient_facility_id}::${r.medicine_id}`)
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
      const rec = recByDestMed.get(key);
      const po = poByFacMed.get(key);
      const blocked = routeBlockedKeys.has(key);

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

  const riskScore: Record<RiskStatus, number> = { RED: 3, AMBER: 2, GREY: 1, GREEN: 0 };
  deltas.sort((a, b) => {
    const diff =
      riskScore[b.after_risk] -
      riskScore[b.before_risk] -
      (riskScore[a.after_risk] - riskScore[a.before_risk]);
    if (diff !== 0) return diff;
    return (a.after_dos ?? 999) - (b.after_dos ?? 999);
  });

  const beforeRisk = summarizeFacilityRisks(beforeFacs);
  const afterRisk = summarizeFacilityRisks(afterFacs);

  appendAuditLog({
    actor,
    role,
    action: 'SIMULATION_EXECUTED',
    entity_type: 'scenario',
    entity_id: `${scenario.weather}_${scenario.outbreak}_${scenario.logistics}`,
    new_value: {
      scenario,
      red_before: beforeRisk.red,
      red_after: afterRisk.red,
      transfers_after: afterState.optimization.recommendations.length,
    },
    reason: 'Live Monsoon/Outbreak backend recalculation executed',
  });

  readCache.invalidate();

  return {
    scenario,
    before: {
      safe_facilities: beforeRisk.safe,
      amber_facilities: beforeRisk.amber,
      red_facilities: beforeRisk.red,
      stale_facilities: beforeRisk.stale,
      recommended_transfers: beforeState.optimization.recommendations.length,
      fallback_pos: beforeState.optimization.fallbackPurchaseOrders.length,
      expiry_wastage_saved_inr: Math.round(
        beforeState.optimization.recommendations.reduce((s, r) => s + r.expiry_wastage_saved_inr, 0)
      ),
    },
    after: {
      safe_facilities: afterRisk.safe,
      amber_facilities: afterRisk.amber,
      red_facilities: afterRisk.red,
      stale_facilities: afterRisk.stale,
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

/** Resets the Suryanagar District demo database to its clean 7-scenario baseline and clears caches. */
export function resetDemoDataset(actor: string, role: UserRole): void {
  if (role !== 'DMO' && role !== 'DISTRICT_ADMIN') {
    throw new ForbiddenError('Only DMO or District Administrator can reset the demo dataset.');
  }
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
  readCache.invalidate();
}

/**
 * Returns a 14-day historical + 14-day projected daily consumption series for a single
 * facility+medicine SKU using a targeted indexed transaction query.
 */
export function getMedicineDemandSeries(facilityId: string, medicineId: string) {
  ensureSeeded();
  const facility = inventoryRepository.findFacilityById(facilityId);
  if (!facility) throw new NotFoundError(`Facility '${facilityId}' not found.`);
  const medicine = inventoryRepository.findMedicineById(medicineId);
  if (!medicine) throw new NotFoundError(`Medicine '${medicineId}' not found.`);

  const state = evaluateDistrictState(activeScenario);
  const forecast = state.forecasts.find(
    (f) => f.facility_id === facilityId && f.medicine_id === medicineId
  );

  const now = new Date();
  const sinceIso = new Date(now.getTime() - 15 * 86400000).toISOString();
  const txns = inventoryRepository.listDispenseTransactionsForSku(facilityId, medicineId, sinceIso);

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
    batches: inventoryRepository.listBatches(facilityId, medicineId),
    series,
  };
}
