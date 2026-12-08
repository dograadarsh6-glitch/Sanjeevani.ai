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

export interface BatchStockBreakdown {
  available: number;
  reserved: number;
  quarantined: number;
  expired: number;
  nearExpiry: number;
  daysUntilExpiry: number;
}

export function daysBetween(dateIso: string, referenceDate: Date): number {
  const target = new Date(dateIso);
  return Math.floor((target.getTime() - referenceDate.getTime()) / 86400000);
}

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
      expired: batch.quantity_on_hand,
      nearExpiry: 0,
      daysUntilExpiry,
    };
  }

  if (batch.storage_status === 'QUARANTINED') {
    return {
      available: 0,
      reserved: 0,
      quarantined: batch.quantity_on_hand,
      expired: 0,
      nearExpiry: 0,
      daysUntilExpiry,
    };
  }

  const available = Math.max(
    0,
    batch.quantity_on_hand - batch.quantity_reserved - batch.quantity_quarantined
  );
  const nearExpiry = daysUntilExpiry <= 60 ? available : 0;

  return {
    available,
    reserved: batch.quantity_reserved,
    quarantined: batch.quantity_quarantined,
    expired: 0,
    nearExpiry,
    daysUntilExpiry,
  };
}

export function calculateWeightedDailyDemand(
  dispense7d: number,
  dispense30d: number,
  weight7d: number = 0.6,
  weight30d: number = 0.4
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
    } else if (weatherObs && weatherObs.rainfall >= 30) {
      weatherMultiplier = policy.rainfallMultiplierModerate;
    }
  } else if (sensitivity === 'AQI_RESPIRATORY') {
    if (weatherObs && weatherObs.aqi >= 180) {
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

  const seasonalityMultiplier = 1.0;

  return {
    weatherMultiplier: Number(weatherMultiplier.toFixed(2)),
    seasonalityMultiplier,
    outbreakMultiplier: Number(outbreakMultiplier.toFixed(2)),
  };
}

export function calculateDaysOfStock(
  availableQuantity: number,
  forecastDailyDemand: number
): number | null {
  if (forecastDailyDemand <= 0.001) {
    return null;
  }
  return Number((Math.max(0, availableQuantity) / forecastDailyDemand).toFixed(1));
}

export function calculateReorderPoint(
  forecastDailyDemand: number,
  replenishmentLeadDays: number,
  safetyStockDays: number
): number {
  if (forecastDailyDemand <= 0) return 0;
  return Math.ceil(forecastDailyDemand * (replenishmentLeadDays + safetyStockDays));
}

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

  // Hard governance rule: NEVER mark stale inventory as GREEN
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

  if (vedTier === 'VITAL' && daysOfStock <= 5) {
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

  // Aggregate batches per (facility_id, medicine_id)
  const batchGroups = new Map<string, InventoryBatch[]>();
  for (const b of batches) {
    const key = `${b.facility_id}::${b.medicine_id}`;
    const list = batchGroups.get(key) ?? [];
    list.push(b);
    batchGroups.set(key, list);
  }

  // Aggregate strictly DISPENSE transactions for 7d and 30d windows
  const dispense7dMap = new Map<string, number>();
  const dispense30dMap = new Map<string, number>();
  const cutoff7 = referenceDate.getTime() - 7 * 86400000;
  const cutoff30 = referenceDate.getTime() - 30 * 86400000;

  for (const txn of transactions) {
    if (txn.transaction_type !== 'DISPENSE') continue;
    const ts = new Date(txn.transaction_timestamp).getTime();
    const key = `${txn.facility_id}::${txn.medicine_id}`;
    if (ts >= cutoff30 && ts <= referenceDate.getTime() + 60000) {
      dispense30dMap.set(key, (dispense30dMap.get(key) ?? 0) + txn.quantity);
      if (ts >= cutoff7) {
        dispense7dMap.set(key, (dispense7dMap.get(key) ?? 0) + txn.quantity);
      }
    }
  }

  const allKeys = new Set<string>([
    ...batchGroups.keys(),
    ...dispense30dMap.keys(),
  ]);

  const items: ForecastItem[] = [];

  for (const key of allKeys) {
    const [facilityId, medicineId] = key.split('::');
    const facility = facilityMap.get(facilityId);
    const medicine = medicineMap.get(medicineId);
    if (!facility || !medicine) continue;

    const groupBatches = batchGroups.get(key) ?? [];
    let availableQty = 0;
    let reservedQty = 0;
    let quarantinedQty = 0;
    let expiredQty = 0;
    let nearExpiryQty = 0;

    for (const batch of groupBatches) {
      const bd = calculateBatchBreakdown(batch, referenceDate);
      availableQty += bd.available;
      reservedQty += bd.reserved;
      quarantinedQty += bd.quarantined;
      expiredQty += bd.expired;
      nearExpiryQty += bd.nearExpiry;
    }

    const hoursSinceSync = Number(
      Math.max(
        0,
        (referenceDate.getTime() - new Date(facility.last_synced_at).getTime()) / 3600000
      ).toFixed(1)
    );
    const isStale = hoursSinceSync > policy.freshnessThresholdHours;

    const d7 = dispense7dMap.get(key) ?? 0;
    const d30 = dispense30dMap.get(key) ?? 0;
    const { average7d, average30d, weightedDailyDemand } = calculateWeightedDailyDemand(
      d7,
      d30,
      policy.weight7d,
      policy.weight30d
    );

    const weatherObs = weatherByFacility.get(facilityId) ?? null;
    const { weatherMultiplier, seasonalityMultiplier, outbreakMultiplier } =
      calculateDemandMultipliers(medicine, weatherObs, scenario, policy);

    const forecastDailyDemand = Number(
      (weightedDailyDemand * weatherMultiplier * seasonalityMultiplier * outbreakMultiplier).toFixed(2)
    );

    const baseLeadDays = Math.max(
      1,
      daysBetween(facility.next_expected_replenishment_date, referenceDate)
    );
    const replenishmentLeadDays =
      scenario.logistics === 'CENTRAL_WAREHOUSE_DELAY'
        ? baseLeadDays + 5
        : baseLeadDays;

    const daysOfStock = calculateDaysOfStock(availableQty, forecastDailyDemand);
    const reorderPoint = calculateReorderPoint(
      forecastDailyDemand,
      replenishmentLeadDays,
      policy.recipientSafetyStockDays
    );
    const stockDeficit = Math.max(0, reorderPoint - availableQty);

    const projectedStockoutDate =
      daysOfStock !== null && daysOfStock < 90
        ? new Date(referenceDate.getTime() + Math.floor(daysOfStock) * 86400000)
            .toISOString()
            .slice(0, 10)
        : null;

    const { status: riskStatus, reason: riskReason } = classifyRiskStatus({
      isStale,
      daysOfStock,
      availableQuantity: availableQty,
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
      available_quantity: availableQty,
      reserved_quantity: reservedQty,
      quarantined_quantity: quarantinedQty,
      expired_quantity: expiredQty,
      near_expiry_quantity: nearExpiryQty,
      near_expiry_value_inr: Number((nearExpiryQty * medicine.unit_cost_inr).toFixed(2)),
      average_7d: average7d,
      average_30d: average30d,
      weighted_daily_demand: weightedDailyDemand,
      weather_multiplier: weatherMultiplier,
      seasonality_multiplier: seasonalityMultiplier,
      outbreak_multiplier: outbreakMultiplier,
      forecast_daily_demand: forecastDailyDemand,
      lower_demand_estimate: Number((forecastDailyDemand * 0.85).toFixed(2)),
      upper_demand_estimate: Number((forecastDailyDemand * 1.2).toFixed(2)),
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
