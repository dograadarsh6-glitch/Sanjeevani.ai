import type {
  Facility,
  ForecastItem,
  InventoryBatch,
  InventoryTransaction,
  Medicine,
  PolicySettings,
  RiskStatus,
  SimulationParams,
  VedTier,
  WeatherObservation,
} from '../../shared/types.ts';
import { FORECAST_CONSTANTS } from '../../src/shared/constants.ts';

export interface BatchStockBreakdown {
  available: number;
  reserved: number;
  quarantined: number;
  expired: number;
  nearExpiry: number;
  daysUntilExpiry: number;
}

/**
 * Computes whole days between an ISO date string and a reference timestamp.
 */
export function daysBetween(dateIso: string, referenceDate: Date): number {
  const target = new Date(dateIso);
  return Math.floor((target.getTime() - referenceDate.getTime()) / FORECAST_CONSTANTS.MS_PER_DAY);
}

/**
 * Splits a single inventory batch into available, reserved, quarantined, expired,
 * and near-expiry stock quantities using a deterministic reference date.
 */
export function calculateBatchBreakdown(
  batch: InventoryBatch,
  referenceDate: Date = new Date()
): BatchStockBreakdown {
  const daysUntilExpiry = daysBetween(batch.expiry_date, referenceDate);
  const isExpired = batch.storage_status === 'EXPIRED' || daysUntilExpiry <= 0;

  if (isExpired) {
    return {
      available: 0,
      reserved: 0,
      quarantined: 0,
      expired: Math.max(0, batch.quantity_on_hand),
      nearExpiry: 0,
      daysUntilExpiry,
    };
  }

  if (batch.storage_status === 'QUARANTINED') {
    return {
      available: 0,
      reserved: 0,
      quarantined: Math.max(0, batch.quantity_on_hand),
      expired: 0,
      nearExpiry: 0,
      daysUntilExpiry,
    };
  }

  const available = Math.max(
    0,
    batch.quantity_on_hand - batch.quantity_reserved - batch.quantity_quarantined
  );
  const nearExpiry = daysUntilExpiry <= FORECAST_CONSTANTS.NEAR_EXPIRY_WINDOW_DAYS ? available : 0;

  return {
    available,
    reserved: Math.max(0, batch.quantity_reserved),
    quarantined: Math.max(0, batch.quantity_quarantined),
    expired: 0,
    nearExpiry,
    daysUntilExpiry,
  };
}

/**
 * Calculates weighted daily dispensing velocity:
 * `weightedDailyDemand = weight7d * (dispense7d / 7) + weight30d * (dispense30d / 30)`.
 */
export function calculateWeightedDailyDemand(
  dispense7d: number,
  dispense30d: number,
  weight7d = 0.6,
  weight30d = 0.4
): { average7d: number; average30d: number; weightedDailyDemand: number } {
  const average7d = Math.max(0, dispense7d) / 7;
  const average30d = Math.max(0, dispense30d) / 30;
  const weightedDailyDemand = weight7d * average7d + weight30d * average30d;
  return {
    average7d: Number(average7d.toFixed(2)),
    average30d: Number(average30d.toFixed(2)),
    weightedDailyDemand: Number(weightedDailyDemand.toFixed(2)),
  };
}

/**
 * Computes weather, seasonality, and outbreak demand multipliers for a medicine SKU
 * based on live weather observations and active stress-test scenario parameters.
 */
export function calculateDemandMultipliers(
  medicine: Medicine,
  weatherObs: WeatherObservation | null,
  scenario: SimulationParams,
  policy: PolicySettings
): {
  weatherMultiplier: number;
  seasonalityMultiplier: number;
  outbreakMultiplier: number;
} {
  let weatherMultiplier = 1.0;
  const sensitivity = medicine.metadata?.weather_sensitive ?? 'NONE';

  if (sensitivity === 'RAINFALL_VECTOR') {
    if (scenario.weather === 'MODERATE') {
      weatherMultiplier = policy.rainfallMultiplierModerate;
    } else if (scenario.weather === 'HEAVY') {
      weatherMultiplier = policy.rainfallMultiplierHeavy;
    } else if (scenario.weather === 'EXTREME') {
      weatherMultiplier = policy.rainfallMultiplierExtreme;
    } else if (weatherObs && weatherObs.rainfall >= FORECAST_CONSTANTS.RAINFALL_OBSERVATION_TRIGGER_MM) {
      weatherMultiplier = policy.rainfallMultiplierModerate;
    }
  } else if (sensitivity === 'AQI_RESPIRATORY') {
    if (weatherObs && weatherObs.aqi >= FORECAST_CONSTANTS.AQI_RESPIRATORY_TRIGGER) {
      weatherMultiplier = policy.aqiRespiratoryMultiplier;
    }
  }

  let outbreakMultiplier = 1.0;
  if (medicine.metadata?.outbreak_sensitive) {
    if (scenario.outbreak === 'LOW') {
      outbreakMultiplier = policy.outbreakMultiplierLow;
    } else if (scenario.outbreak === 'MEDIUM') {
      outbreakMultiplier = policy.outbreakMultiplierMedium;
    } else if (scenario.outbreak === 'HIGH') {
      outbreakMultiplier = policy.outbreakMultiplierHigh;
    }
  }

  return {
    weatherMultiplier: Number(weatherMultiplier.toFixed(2)),
    seasonalityMultiplier: 1.0,
    outbreakMultiplier: Number(outbreakMultiplier.toFixed(2)),
  };
}

/**
 * Computes Days of Stock (DOS) while safely returning `null` for zero/near-zero demand
 * to prevent division-by-zero or `Infinity` propagation.
 */
export function calculateDaysOfStock(
  availableQuantity: number,
  forecastDailyDemand: number
): number | null {
  if (!Number.isFinite(forecastDailyDemand) || forecastDailyDemand <= FORECAST_CONSTANTS.ZERO_DEMAND_EPSILON) {
    return null;
  }
  return Number((Math.max(0, availableQuantity) / forecastDailyDemand).toFixed(1));
}

/**
 * Computes the reorder point: `ceil(forecastDailyDemand * (replenishmentLeadDays + safetyStockDays))`.
 */
export function calculateReorderPoint(
  forecastDailyDemand: number,
  replenishmentLeadDays: number,
  safetyStockDays: number
): number {
  if (!Number.isFinite(forecastDailyDemand) || forecastDailyDemand <= 0) return 0;
  const effectiveDays = Math.max(0, replenishmentLeadDays) + Math.max(0, safetyStockDays);
  return Math.ceil(forecastDailyDemand * effectiveDays);
}

/**
 * Classifies clinical inventory risk status (`RED`, `AMBER`, `GREEN`, `GREY`).
 * Enforces the hard governance rule that stale data is ALWAYS `GREY` and never `GREEN`.
 */
export function classifyRiskStatus(params: {
  isStale: boolean;
  daysOfStock: number | null;
  availableQuantity: number;
  replenishmentLeadDays: number;
  warningHorizonDays: number;
  vedTier: VedTier;
}): { status: RiskStatus; reason: string } {
  const {
    isStale,
    daysOfStock,
    availableQuantity,
    replenishmentLeadDays,
    warningHorizonDays,
    vedTier,
  } = params;

  if (isStale) {
    return {
      status: 'GREY',
      reason: 'Inventory sync exceeds freshness threshold — data stale until verified.',
    };
  }

  if (daysOfStock === null) {
    if (availableQuantity <= 0) {
      return {
        status: 'AMBER',
        reason: 'Zero available stock with no recent dispensing velocity recorded.',
      };
    }
    return {
      status: 'GREEN',
      reason: 'Stock on hand with zero recent dispensing demand (monitoring).',
    };
  }

  if (daysOfStock <= 0) {
    return {
      status: 'RED',
      reason: `Active stockout (0.0 DOS) before replenishment in ${replenishmentLeadDays} days.`,
    };
  }

  if (daysOfStock < replenishmentLeadDays) {
    return {
      status: 'RED',
      reason: `Projected stockout in ${daysOfStock}d before next replenishment (${replenishmentLeadDays}d lead time).`,
    };
  }

  if (vedTier === 'VITAL' && daysOfStock <= FORECAST_CONSTANTS.VITAL_IMMEDIATE_RISK_DAYS) {
    return {
      status: 'RED',
      reason: `VITAL medicine at immediate risk (${daysOfStock}d cover remaining).`,
    };
  }

  if (daysOfStock < warningHorizonDays) {
    return {
      status: 'AMBER',
      reason: `Stock cover (${daysOfStock}d) below ${warningHorizonDays}d warning horizon.`,
    };
  }

  return {
    status: 'GREEN',
    reason: `Adequate stock cover (${daysOfStock}d) relative to replenishment lead time (${replenishmentLeadDays}d).`,
  };
}

function indexBatchesBySku(batches: InventoryBatch[]): Map<string, InventoryBatch[]> {
  const groups = new Map<string, InventoryBatch[]>();
  for (const b of batches) {
    const key = `${b.facility_id}::${b.medicine_id}`;
    const existing = groups.get(key);
    if (existing) {
      existing.push(b);
    } else {
      groups.set(key, [b]);
    }
  }
  return groups;
}

function aggregateDispenseWindows(
  transactions: InventoryTransaction[],
  referenceDate: Date
): { dispense7dMap: Map<string, number>; dispense30dMap: Map<string, number> } {
  const dispense7dMap = new Map<string, number>();
  const dispense30dMap = new Map<string, number>();
  const refTime = referenceDate.getTime();
  const cutoff7 = refTime - 7 * FORECAST_CONSTANTS.MS_PER_DAY;
  const cutoff30 = refTime - 30 * FORECAST_CONSTANTS.MS_PER_DAY;
  const upperBound = refTime + FORECAST_CONSTANTS.CLOCK_SKEW_TOLERANCE_MS;

  for (const txn of transactions) {
    if (txn.transaction_type !== 'DISPENSE') continue;
    const ts = new Date(txn.transaction_timestamp).getTime();
    if (ts < cutoff30 || ts > upperBound) continue;
    const key = `${txn.facility_id}::${txn.medicine_id}`;
    dispense30dMap.set(key, (dispense30dMap.get(key) ?? 0) + txn.quantity);
    if (ts >= cutoff7) {
      dispense7dMap.set(key, (dispense7dMap.get(key) ?? 0) + txn.quantity);
    }
  }

  return { dispense7dMap, dispense30dMap };
}

function aggregateBatchTotals(batches: InventoryBatch[], referenceDate: Date) {
  let availableQty = 0;
  let reservedQty = 0;
  let quarantinedQty = 0;
  let expiredQty = 0;
  let nearExpiryQty = 0;

  for (const batch of batches) {
    const bd = calculateBatchBreakdown(batch, referenceDate);
    availableQty += bd.available;
    reservedQty += bd.reserved;
    quarantinedQty += bd.quarantined;
    expiredQty += bd.expired;
    nearExpiryQty += bd.nearExpiry;
  }

  return { availableQty, reservedQty, quarantinedQty, expiredQty, nearExpiryQty };
}

/**
 * Computes O(N) district-wide medicine demand forecasts, dynamic DOS, reorder points,
 * and risk statuses for all active `(facility, medicine)` pairs using Map-indexed lookups.
 */
export function computeDistrictForecasts(params: {
  facilities: Facility[];
  medicines: Medicine[];
  batches: InventoryBatch[];
  transactions: InventoryTransaction[];
  weatherByFacility: Map<string, WeatherObservation>;
  policy: PolicySettings;
  scenario: SimulationParams;
  referenceDate?: Date;
}): ForecastItem[] {
  const {
    facilities,
    medicines,
    batches,
    transactions,
    weatherByFacility,
    policy,
    scenario,
    referenceDate = new Date(),
  } = params;

  const facilityMap = new Map(facilities.map((f) => [f.id, f]));
  const medicineMap = new Map(medicines.map((m) => [m.id, m]));
  const batchGroups = indexBatchesBySku(batches);
  const { dispense7dMap, dispense30dMap } = aggregateDispenseWindows(transactions, referenceDate);

  const allKeys = new Set<string>([...batchGroups.keys(), ...dispense30dMap.keys()]);
  const items: ForecastItem[] = [];

  for (const key of allKeys) {
    const [facilityId, medicineId] = key.split('::');
    const facility = facilityMap.get(facilityId);
    const medicine = medicineMap.get(medicineId);
    if (!facility || !medicine) continue;

    const totals = aggregateBatchTotals(batchGroups.get(key) ?? [], referenceDate);
    const hoursSinceSync = Number(
      Math.max(
        0,
        (referenceDate.getTime() - new Date(facility.last_synced_at).getTime()) /
          FORECAST_CONSTANTS.MS_PER_HOUR
      ).toFixed(1)
    );
    const isStale = hoursSinceSync > policy.freshnessThresholdHours;

    const { average7d, average30d, weightedDailyDemand } = calculateWeightedDailyDemand(
      dispense7dMap.get(key) ?? 0,
      dispense30dMap.get(key) ?? 0,
      policy.weight7d,
      policy.weight30d
    );

    const { weatherMultiplier, seasonalityMultiplier, outbreakMultiplier } =
      calculateDemandMultipliers(medicine, weatherByFacility.get(facilityId) ?? null, scenario, policy);

    const forecastDailyDemand = Number(
      (weightedDailyDemand * weatherMultiplier * seasonalityMultiplier * outbreakMultiplier).toFixed(2)
    );

    const baseLeadDays = Math.max(1, daysBetween(facility.next_expected_replenishment_date, referenceDate));
    const replenishmentLeadDays =
      scenario.logistics === 'CENTRAL_WAREHOUSE_DELAY'
        ? baseLeadDays + FORECAST_CONSTANTS.CENTRAL_WAREHOUSE_DELAY_EXTRA_DAYS
        : baseLeadDays;

    const daysOfStock = calculateDaysOfStock(totals.availableQty, forecastDailyDemand);
    const reorderPoint = calculateReorderPoint(
      forecastDailyDemand,
      replenishmentLeadDays,
      policy.recipientSafetyStockDays
    );
    const stockDeficit = Math.max(0, reorderPoint - totals.availableQty);

    const projectedStockoutDate =
      daysOfStock !== null && daysOfStock < FORECAST_CONSTANTS.MAX_PROJECTED_STOCKOUT_HORIZON_DAYS
        ? new Date(referenceDate.getTime() + Math.floor(daysOfStock) * FORECAST_CONSTANTS.MS_PER_DAY)
            .toISOString()
            .slice(0, 10)
        : null;

    const { status: riskStatus, reason: riskReason } = classifyRiskStatus({
      isStale,
      daysOfStock,
      availableQuantity: totals.availableQty,
      replenishmentLeadDays,
      warningHorizonDays: policy.warningHorizonDays,
      vedTier: medicine.ved_tier,
    });

    items.push({
      facility_id: facility.id,
      facility_code: facility.facility_code,
      facility_name: facility.facility_name,
      facility_type: facility.facility_type,
      medicine_id: medicine.id,
      medicine_code: medicine.medicine_code,
      medicine_name: medicine.brand_name
        ? `${medicine.brand_name} (${medicine.generic_name})`
        : medicine.generic_name,
      generic_salt: medicine.generic_salt,
      ved_tier: medicine.ved_tier,
      standard_unit: medicine.standard_unit,
      unit_cost_inr: medicine.unit_cost_inr,
      cold_chain_required: medicine.cold_chain_required,
      available_quantity: totals.availableQty,
      reserved_quantity: totals.reservedQty,
      quarantined_quantity: totals.quarantinedQty,
      expired_quantity: totals.expiredQty,
      near_expiry_quantity: totals.nearExpiryQty,
      near_expiry_value_inr: Number((totals.nearExpiryQty * medicine.unit_cost_inr).toFixed(2)),
      average_7d: average7d,
      average_30d: average30d,
      weighted_daily_demand: weightedDailyDemand,
      weather_multiplier: weatherMultiplier,
      seasonality_multiplier: seasonalityMultiplier,
      outbreak_multiplier: outbreakMultiplier,
      forecast_daily_demand: forecastDailyDemand,
      lower_demand_estimate: Number(
        (forecastDailyDemand * FORECAST_CONSTANTS.LOWER_DEMAND_BAND_FACTOR).toFixed(2)
      ),
      upper_demand_estimate: Number(
        (forecastDailyDemand * FORECAST_CONSTANTS.UPPER_DEMAND_BAND_FACTOR).toFixed(2)
      ),
      days_of_stock: daysOfStock,
      projected_stockout_date: projectedStockoutDate,
      replenishment_lead_days: replenishmentLeadDays,
      reorder_point: reorderPoint,
      stock_deficit: stockDeficit,
      risk_status: riskStatus,
      risk_reason: riskReason,
      is_stale: isStale,
      hours_since_sync: hoursSinceSync,
    });
  }

  return items;
}
