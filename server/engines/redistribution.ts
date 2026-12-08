import type {
  Facility,
  ForecastItem,
  InventoryBatch,
  LogisticsScenario,
  Medicine,
  PolicySettings,
  PurchaseOrder,
  RejectedCandidate,
  RoadAccessibility,
  SimulationParams,
  TransferRecommendation,
} from '../../shared/types.ts';
import {
  FORECAST_CONSTANTS,
  REDISTRIBUTION_CONSTANTS,
  VED_PRIORITY_WEIGHT,
} from '../../src/shared/constants.ts';
import { calculateBatchBreakdown, calculateDaysOfStock, daysBetween } from './forecasting.ts';

/**
 * Computes straight-line geographic distance in kilometers via the Haversine formula.
 */
export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((REDISTRIBUTION_CONSTANTS.EARTH_RADIUS_KM * c).toFixed(2));
}

/**
 * Stage 3: Evaluates road corridor passability and estimated transit duration
 * given donor/recipient road classifications and active monsoon/logistics scenarios.
 */
export function evaluateRouteLogistics(
  distanceKm: number,
  donorRoad: RoadAccessibility,
  recipientRoad: RoadAccessibility,
  logistics: LogisticsScenario
): { accessible: boolean; travelTimeHours: number | null; reason?: string } {
  if (donorRoad === 'BLOCKED' || recipientRoad === 'BLOCKED') {
    return {
      accessible: false,
      travelTimeHours: null,
      reason: 'Road corridor marked BLOCKED in district logistics registry.',
    };
  }

  if (
    logistics === 'MONSOON_BLOCKAGE' &&
    (donorRoad === 'MONSOON_PRONE' || recipientRoad === 'MONSOON_PRONE')
  ) {
    return {
      accessible: false,
      travelTimeHours: null,
      reason: 'Monsoon Route Blockage active — monsoon-prone rural causeway impassable.',
    };
  }

  let speedKmh: number = REDISTRIBUTION_CONSTANTS.SPEED_ALL_WEATHER_KMH;
  let dispatchOverheadHours: number = REDISTRIBUTION_CONSTANTS.DISPATCH_OVERHEAD_ALL_WEATHER_H;

  if (donorRoad === 'MONSOON_PRONE' || recipientRoad === 'MONSOON_PRONE') {
    speedKmh = REDISTRIBUTION_CONSTANTS.SPEED_MONSOON_PRONE_KMH;
    dispatchOverheadHours = REDISTRIBUTION_CONSTANTS.DISPATCH_OVERHEAD_MONSOON_H;
  } else if (donorRoad === 'RURAL_FAIR' || recipientRoad === 'RURAL_FAIR') {
    speedKmh = REDISTRIBUTION_CONSTANTS.SPEED_RURAL_FAIR_KMH;
    dispatchOverheadHours = REDISTRIBUTION_CONSTANTS.DISPATCH_OVERHEAD_RURAL_FAIR_H;
  }

  if (logistics === 'RURAL_DISRUPTION' && (donorRoad !== 'ALL_WEATHER' || recipientRoad !== 'ALL_WEATHER')) {
    speedKmh = Math.max(
      REDISTRIBUTION_CONSTANTS.RURAL_DISRUPTION_MIN_SPEED_KMH,
      speedKmh * REDISTRIBUTION_CONSTANTS.RURAL_DISRUPTION_SPEED_FACTOR
    );
    dispatchOverheadHours += REDISTRIBUTION_CONSTANTS.RURAL_DISRUPTION_EXTRA_OVERHEAD_H;
  }

  const estRoadKm = Math.max(0, distanceKm) * REDISTRIBUTION_CONSTANTS.ROAD_TORTUOSITY_FACTOR;
  const travelTimeHours = Number((estRoadKm / speedKmh + dispatchOverheadHours).toFixed(2));
  return { accessible: true, travelTimeHours };
}

/**
 * Stage 5: Donor Protection Formula preventing secondary stockouts at donor facilities.
 * `protectedMinimum = ceil(demand * (protectionHorizonDays + safetyStockDays))`
 * `safeSurplus = max(0, availableStock - protectedMinimum)`
 */
export function calculateDonorSafeSurplus(
  availableStock: number,
  forecastDailyDemand: number,
  donorProtectionHorizonDays: number,
  donorSafetyStockDays: number
): { protectedMinimum: number; safeSurplus: number } {
  const safeDemand = Math.max(0, forecastDailyDemand);
  const protectedMinimum = Math.ceil(
    safeDemand * (Math.max(0, donorProtectionHorizonDays) + Math.max(0, donorSafetyStockDays))
  );
  const safeSurplus = Math.max(0, Math.floor(availableStock) - protectedMinimum);
  return { protectedMinimum, safeSurplus };
}

/**
 * Stage 4a: Clinically governed medicine compatibility check.
 * Allows exact SKU match or identical approved substitution group, strength, dosage form,
 * and route of administration (flagged for mandatory DMO clinical approval).
 */
export function checkMedicineCompatibility(
  recipientMed: Medicine,
  donorMed: Medicine
): {
  compatible: boolean;
  isSubstitution: boolean;
  requiresDmoApproval: boolean;
  reason: string;
} {
  if (recipientMed.id === donorMed.id) {
    return {
      compatible: true,
      isSubstitution: false,
      requiresDmoApproval: false,
      reason: 'Exact SKU medicine match.',
    };
  }

  if (
    recipientMed.approved_substitution_group &&
    donorMed.approved_substitution_group &&
    recipientMed.approved_substitution_group === donorMed.approved_substitution_group &&
    recipientMed.strength === donorMed.strength &&
    recipientMed.dosage_form === donorMed.dosage_form &&
    recipientMed.route_of_administration === donorMed.route_of_administration
  ) {
    return {
      compatible: true,
      isSubstitution: true,
      requiresDmoApproval: true,
      reason: `Clinically approved substitution group (${recipientMed.approved_substitution_group}): identical active salt (${recipientMed.generic_salt}), strength (${recipientMed.strength}), dosage form (${recipientMed.dosage_form}), and route (${recipientMed.route_of_administration}). Requires DMO approval.`,
    };
  }

  return {
    compatible: false,
    isSubstitution: false,
    requiresDmoApproval: false,
    reason: 'Incompatible medicine — different active salt, strength, or substitution group.',
  };
}

/**
 * Stage 4b: Hard cold-chain eligibility constraint (2°C–8°C).
 * Rejects lateral transfer whenever donor, recipient, or transit cold-chain validation is absent.
 */
export function checkColdChainEligibility(
  medicine: Medicine,
  donor: Facility,
  recipient: Facility
): { valid: boolean; reason: string } {
  if (!medicine.cold_chain_required) {
    return { valid: true, reason: 'Ambient storage medicine (no cold-chain required).' };
  }

  const tempRange = `${medicine.minimum_temperature ?? 2}°C–${medicine.maximum_temperature ?? 8}°C`;

  if (!recipient.has_cold_storage || !recipient.cold_storage_verified_at) {
    return {
      valid: false,
      reason: `Cold-chain hard constraint failed: ${medicine.generic_name} requires ${tempRange} storage, but recipient ${recipient.facility_name} lacks verified cold storage.`,
    };
  }

  if (!donor.has_cold_storage || !donor.cold_storage_verified_at) {
    return {
      valid: false,
      reason: `Cold-chain hard constraint failed: donor ${donor.facility_name} lacks verified cold storage verification.`,
    };
  }

  if (donor.metadata?.cold_chain_transport === false) {
    return {
      valid: false,
      reason: `Cold-chain hard constraint failed: donor ${donor.facility_name} has no validated insulated cold-chain carrier available.`,
    };
  }

  return {
    valid: true,
    reason: `Cold-chain verified (${tempRange}) at both ${donor.facility_name} and ${recipient.facility_name}.`,
  };
}

export interface FefoBatchCandidate {
  batch: InventoryBatch;
  availableQuantity: number;
  daysUntilExpiry: number;
  maxConsumableBeforeExpiry: number;
}

/**
 * Stage 6: First-Expired, First-Out (FEFO) batch selector enforcing the
 * recipient consumption-before-expiry rule across transit time and expiry buffer.
 */
export function selectFefoEligibleBatches(params: {
  batches: InventoryBatch[];
  allocatedByBatch: Map<string, number>;
  recipientDailyDemand: number;
  transitTimeHours: number;
  expiryBufferDays: number;
  referenceDate: Date;
}): {
  eligible: FefoBatchCandidate[];
  rejectedForExpiry: Array<{ batchNo: string; daysUntilExpiry: number; reason: string }>;
} {
  const {
    batches,
    allocatedByBatch,
    recipientDailyDemand,
    transitTimeHours,
    expiryBufferDays,
    referenceDate,
  } = params;

  const eligible: FefoBatchCandidate[] = [];
  const rejectedForExpiry: Array<{ batchNo: string; daysUntilExpiry: number; reason: string }> = [];

  const sorted = [...batches].sort(
    (a, b) => new Date(a.expiry_date).getTime() - new Date(b.expiry_date).getTime()
  );

  const transitDays = Math.max(0, transitTimeHours) / 24;
  const effectiveDemand = Math.max(recipientDailyDemand, REDISTRIBUTION_CONSTANTS.MIN_EFFECTIVE_RECIPIENT_DEMAND);

  for (const batch of sorted) {
    const bd = calculateBatchBreakdown(batch, referenceDate);
    const alreadyAllocated = allocatedByBatch.get(batch.id) ?? 0;
    const remainingAvailable = Math.max(0, bd.available - alreadyAllocated);
    if (remainingAvailable <= 0) continue;

    const daysUntilExpiry = daysBetween(batch.expiry_date, referenceDate);
    const usableDaysAtRecipient = daysUntilExpiry - transitDays - expiryBufferDays;

    if (usableDaysAtRecipient <= 0) {
      rejectedForExpiry.push({
        batchNo: batch.batch_no,
        daysUntilExpiry,
        reason: `Batch ${batch.batch_no} expires in ${daysUntilExpiry}d, which leaves insufficient shelf life after transit (${transitTimeHours}h) and ${expiryBufferDays}d expiry buffer.`,
      });
      continue;
    }

    const maxConsumableBeforeExpiry = Math.floor(usableDaysAtRecipient * effectiveDemand);
    if (maxConsumableBeforeExpiry <= 0) {
      rejectedForExpiry.push({
        batchNo: batch.batch_no,
        daysUntilExpiry,
        reason: `Batch ${batch.batch_no} cannot be consumed before expiry at recipient demand rate (${recipientDailyDemand}/day).`,
      });
      continue;
    }

    eligible.push({
      batch,
      availableQuantity: remainingAvailable,
      daysUntilExpiry,
      maxConsumableBeforeExpiry,
    });
  }

  return { eligible, rejectedForExpiry };
}

/**
 * Computes the safe transfer quantity as the minimum of donor safe surplus,
 * recipient deficit, eligible FEFO batch quantity, and recipient pre-expiry consumption cap.
 */
export function calculateTransferQuantity(params: {
  donorSafeSurplus: number;
  recipientStockDeficit: number;
  eligibleBatchAvailable: number;
  recipientConsumableBeforeExpiry: number;
}): number {
  return Math.max(
    0,
    Math.floor(
      Math.min(
        params.donorSafeSurplus,
        params.recipientStockDeficit,
        params.eligibleBatchAvailable,
        params.recipientConsumableBeforeExpiry
      )
    )
  );
}

export interface RedistributionResult {
  recommendations: TransferRecommendation[];
  rejectedCandidates: RejectedCandidate[];
  fallbackPurchaseOrders: PurchaseOrder[];
}

interface ScoredCandidate {
  donor: Facility;
  donorMed: Medicine;
  donorForecast: ForecastItem;
  compatibility: ReturnType<typeof checkMedicineCompatibility>;
  distanceKm: number;
  travelTimeHours: number;
  batchCandidate: FefoBatchCandidate;
  transferQty: number;
  donorDosAfter: number | null;
  score: number;
}

interface OptimizationIndexes {
  facilityMap: Map<string, Facility>;
  medicineMap: Map<string, Medicine>;
  forecastByKey: Map<string, ForecastItem>;
  batchesByFacMed: Map<string, InventoryBatch[]>;
  compatibleMedsByReqId: Map<string, Medicine[]>;
  donorsWithStockByMedId: Map<string, Facility[]>;
}

/** Pre-indexes all lookup tables once in O(F + M + B + N) to eliminate nested O(N²) scans. */
function buildOptimizationIndexes(
  facilities: Facility[],
  medicines: Medicine[],
  batches: InventoryBatch[],
  forecasts: ForecastItem[]
): OptimizationIndexes {
  const facilityMap = new Map(facilities.map((f) => [f.id, f]));
  const medicineMap = new Map(medicines.map((m) => [m.id, m]));
  const forecastByKey = new Map(forecasts.map((f) => [`${f.facility_id}::${f.medicine_id}`, f]));

  const batchesByFacMed = new Map<string, InventoryBatch[]>();
  for (const b of batches) {
    const key = `${b.facility_id}::${b.medicine_id}`;
    const existing = batchesByFacMed.get(key);
    if (existing) existing.push(b);
    else batchesByFacMed.set(key, [b]);
  }

  const compatibleMedsByReqId = new Map<string, Medicine[]>();
  for (const reqMed of medicines) {
    const compatList: Medicine[] = [];
    for (const candMed of medicines) {
      if (checkMedicineCompatibility(reqMed, candMed).compatible) {
        compatList.push(candMed);
      }
    }
    compatibleMedsByReqId.set(reqMed.id, compatList);
  }

  const donorsWithStockByMedId = new Map<string, Facility[]>();
  for (const f of forecasts) {
    if (f.available_quantity <= 0) continue;
    const fac = facilityMap.get(f.facility_id);
    if (!fac) continue;
    const list = donorsWithStockByMedId.get(f.medicine_id);
    if (list) list.push(fac);
    else donorsWithStockByMedId.set(f.medicine_id, [fac]);
  }

  return {
    facilityMap,
    medicineMap,
    forecastByKey,
    batchesByFacMed,
    compatibleMedsByReqId,
    donorsWithStockByMedId,
  };
}

/** Stage 7: Multi-criteria explainable ranking score (exact match, FEFO urgency, speed, resilience, coverage). */
function computeCandidateScore(params: {
  isSubstitution: boolean;
  daysUntilExpiry: number;
  travelTimeHours: number;
  donorDosAfter: number | null;
  transferQty: number;
  remainingDeficit: number;
}): number {
  const exactMatchBonus = params.isSubstitution ? 0 : REDISTRIBUTION_CONSTANTS.SCORE_EXACT_MATCH_BONUS;
  const fefoUrgencyBonus =
    params.daysUntilExpiry <= REDISTRIBUTION_CONSTANTS.SCORE_FEFO_URGENT_DAYS
      ? REDISTRIBUTION_CONSTANTS.SCORE_FEFO_URGENT_BONUS
      : params.daysUntilExpiry <= REDISTRIBUTION_CONSTANTS.SCORE_FEFO_MEDIUM_DAYS
        ? REDISTRIBUTION_CONSTANTS.SCORE_FEFO_MEDIUM_BONUS
        : REDISTRIBUTION_CONSTANTS.SCORE_FEFO_BASE_BONUS;
  const travelScore = Math.max(
    0,
    REDISTRIBUTION_CONSTANTS.SCORE_TRAVEL_MAX -
      params.travelTimeHours * REDISTRIBUTION_CONSTANTS.SCORE_TRAVEL_PENALTY_PER_HOUR
  );
  const resilienceScore = Math.min(
    REDISTRIBUTION_CONSTANTS.SCORE_RESILIENCE_MAX,
    (params.donorDosAfter ?? REDISTRIBUTION_CONSTANTS.SCORE_RESILIENCE_MAX) *
      REDISTRIBUTION_CONSTANTS.SCORE_RESILIENCE_FACTOR
  );
  const coverageRatio =
    (params.transferQty / Math.max(1, params.remainingDeficit)) *
    REDISTRIBUTION_CONSTANTS.SCORE_COVERAGE_WEIGHT;

  return Number(
    (exactMatchBonus + fefoUrgencyBonus + travelScore + resilienceScore + coverageRatio).toFixed(1)
  );
}

function classifyOrderPriority(deficitItem: ForecastItem): 'CRITICAL' | 'HIGH' | 'MEDIUM' {
  if (
    deficitItem.ved_tier === 'VITAL' ||
    (deficitItem.days_of_stock ?? 99) <= REDISTRIBUTION_CONSTANTS.CRITICAL_PRIORITY_DOS_DAYS
  ) {
    return 'CRITICAL';
  }
  return deficitItem.risk_status === 'RED' ? 'HIGH' : 'MEDIUM';
}

function createFallbackPurchaseOrder(params: {
  poIndex: number;
  recipient: Facility;
  reqMedicine: Medicine;
  deficitItem: ForecastItem;
  remainingDeficit: number;
  coldChainBlocked: boolean;
  itemRejected: RejectedCandidate[];
  policy: PolicySettings;
  referenceDate: Date;
}): PurchaseOrder {
  const {
    poIndex,
    recipient,
    reqMedicine,
    deficitItem,
    remainingDeficit,
    coldChainBlocked,
    itemRejected,
    policy,
    referenceDate,
  } = params;

  const expectedDelivery = new Date(
    referenceDate.getTime() + deficitItem.replenishment_lead_days * FORECAST_CONSTANTS.MS_PER_DAY
  ).toISOString();

  let reason: string;
  if (coldChainBlocked) {
    reason = `Lateral transfer blocked by cold-chain safety constraint (${recipient.facility_name} lacks verified 2°C–8°C storage). Escalated to Central Warehouse & District Cold-Chain Officer for emergency cold-box / ILR restoration.`;
  } else if (itemRejected.length > 0) {
    const stages = [...new Set(itemRejected.map((r) => r.rejection_stage))].join(', ');
    reason = `No sufficient safe local donor within ${policy.maxRedistributionRadiusKm} km (${itemRejected.length} nearby candidate(s) rejected: ${stages}). Central replenishment required for ${remainingDeficit} ${reqMedicine.standard_unit}s.`;
  } else {
    reason = `No local surplus available in Suryanagar District for ${deficitItem.medicine_name}. Central Warehouse procurement required for ${remainingDeficit} ${reqMedicine.standard_unit}s.`;
  }

  return {
    id: `po_auto_${poIndex}_${recipient.id}_${reqMedicine.id}`,
    purchase_order_code: `PO-SN-2026-${String(100 + poIndex).padStart(3, '0')}`,
    facility_id: recipient.id,
    facility_name: recipient.facility_name,
    medicine_id: reqMedicine.id,
    medicine_name: deficitItem.medicine_name,
    ved_tier: deficitItem.ved_tier,
    requested_quantity: remainingDeficit,
    priority: classifyOrderPriority(deficitItem),
    reason,
    expected_delivery_date: expectedDelivery,
    status: 'PROPOSED',
    approved_by: null,
    metadata: {
      unit: reqMedicine.standard_unit,
      estimated_cost_inr: Number((remainingDeficit * reqMedicine.unit_cost_inr).toFixed(2)),
      rejected_local_donors: itemRejected.length,
      cold_chain_blocked: coldChainBlocked,
    },
    created_at: referenceDate.toISOString(),
  };
}

/**
 * Runs the 10-stage predictive lateral redistribution optimization engine across Suryanagar District.
 * Uses pre-built O(1) Maps for medicines, batches, and donor availability to eliminate O(N²) loops,
 * while preventing double allocation across concurrent shortages.
 */
export function runRedistributionOptimization(params: {
  facilities: Facility[];
  medicines: Medicine[];
  batches: InventoryBatch[];
  forecasts: ForecastItem[];
  policy: PolicySettings;
  scenario: SimulationParams;
  referenceDate?: Date;
}): RedistributionResult {
  const {
    facilities,
    medicines,
    batches,
    forecasts,
    policy,
    scenario,
    referenceDate = new Date(),
  } = params;

  const idx = buildOptimizationIndexes(facilities, medicines, batches, forecasts);
  const allocatedByBatch = new Map<string, number>();
  const allocatedByDonorKey = new Map<string, number>();

  const needyItems = forecasts
    .filter(
      (f) =>
        !f.is_stale &&
        (f.risk_status === 'RED' || f.risk_status === 'AMBER') &&
        f.stock_deficit > 0
    )
    .sort((a, b) => {
      const vedDiff = VED_PRIORITY_WEIGHT[b.ved_tier] - VED_PRIORITY_WEIGHT[a.ved_tier];
      if (vedDiff !== 0) return vedDiff;
      if (a.risk_status !== b.risk_status) return a.risk_status === 'RED' ? -1 : 1;
      return (a.days_of_stock ?? 999) - (b.days_of_stock ?? 999);
    });

  const recommendations: TransferRecommendation[] = [];
  const allRejected: RejectedCandidate[] = [];
  const fallbackPurchaseOrders: PurchaseOrder[] = [];
  let recIndex = 1;
  let poIndex = 1;

  for (const deficitItem of needyItems) {
    const recipient = idx.facilityMap.get(deficitItem.facility_id);
    const reqMedicine = idx.medicineMap.get(deficitItem.medicine_id);
    if (!recipient || !reqMedicine) continue;

    let remainingDeficit = deficitItem.stock_deficit;
    const itemRejected: RejectedCandidate[] = [];
    let coldChainBlocked = false;
    const validCandidates: ScoredCandidate[] = [];

    // Gather only donor facilities that actually hold a compatible medicine with >0 available stock
    const compatibleMeds = idx.compatibleMedsByReqId.get(reqMedicine.id) ?? [];
    const donorCompatMedsMap = new Map<string, { donor: Facility; meds: Medicine[] }>();
    for (const candMed of compatibleMeds) {
      const donors = idx.donorsWithStockByMedId.get(candMed.id) ?? [];
      for (const donor of donors) {
        if (donor.id === recipient.id) continue;
        const entry = donorCompatMedsMap.get(donor.id);
        if (entry) entry.meds.push(candMed);
        else donorCompatMedsMap.set(donor.id, { donor, meds: [candMed] });
      }
    }

    for (const { donor, meds: compatibleDonorMeds } of donorCompatMedsMap.values()) {
      const distanceKm = haversineDistanceKm(
        recipient.latitude,
        recipient.longitude,
        donor.latitude,
        donor.longitude
      );

      // Stage 1: Distance radius check
      if (distanceKm > policy.maxRedistributionRadiusKm) {
        itemRejected.push({
          recipient_facility_id: recipient.id,
          recipient_facility_name: recipient.facility_name,
          medicine_id: reqMedicine.id,
          medicine_name: deficitItem.medicine_name,
          candidate_facility_id: donor.id,
          candidate_facility_name: donor.facility_name,
          distance_km: distanceKm,
          rejection_stage: 'DISTANCE_LIMIT',
          explanation: `${donor.facility_name} is ${distanceKm} km away, exceeding the ${policy.maxRedistributionRadiusKm} km lateral redistribution radius.`,
        });
        continue;
      }

      // Stage 2: Stale donor check
      const donorHoursSinceSync =
        (referenceDate.getTime() - new Date(donor.last_synced_at).getTime()) /
        FORECAST_CONSTANTS.MS_PER_HOUR;
      if (donorHoursSinceSync > policy.freshnessThresholdHours) {
        itemRejected.push({
          recipient_facility_id: recipient.id,
          recipient_facility_name: recipient.facility_name,
          medicine_id: reqMedicine.id,
          medicine_name: deficitItem.medicine_name,
          candidate_facility_id: donor.id,
          candidate_facility_name: donor.facility_name,
          distance_km: distanceKm,
          rejection_stage: 'STALE_DATA',
          explanation: `${donor.facility_name} inventory data is stale (${Math.round(donorHoursSinceSync)}h since last sync > ${policy.freshnessThresholdHours}h threshold). Excluded as donor until refreshed.`,
          metrics: { hours_since_sync: Math.round(donorHoursSinceSync) },
        });
        continue;
      }

      // Stage 3: Route & Logistics check
      const route = evaluateRouteLogistics(
        distanceKm,
        donor.road_accessibility,
        recipient.road_accessibility,
        scenario.logistics
      );
      if (!route.accessible || route.travelTimeHours === null) {
        itemRejected.push({
          recipient_facility_id: recipient.id,
          recipient_facility_name: recipient.facility_name,
          medicine_id: reqMedicine.id,
          medicine_name: deficitItem.medicine_name,
          candidate_facility_id: donor.id,
          candidate_facility_name: donor.facility_name,
          distance_km: distanceKm,
          rejection_stage: 'ROUTE_BLOCKED',
          explanation: `${donor.facility_name} (${distanceKm} km): ${route.reason}`,
        });
        continue;
      }

      // Stage 4: Cold-chain hard constraint
      const coldCheck = checkColdChainEligibility(reqMedicine, donor, recipient);
      if (!coldCheck.valid) {
        coldChainBlocked = true;
        itemRejected.push({
          recipient_facility_id: recipient.id,
          recipient_facility_name: recipient.facility_name,
          medicine_id: reqMedicine.id,
          medicine_name: deficitItem.medicine_name,
          candidate_facility_id: donor.id,
          candidate_facility_name: donor.facility_name,
          distance_km: distanceKm,
          rejection_stage: 'COLD_CHAIN_VIOLATION',
          explanation: coldCheck.reason,
        });
        continue;
      }

      // Stage 5–7: Evaluate compatible medicines at this donor
      for (const donorMed of compatibleDonorMeds) {
        const compat = checkMedicineCompatibility(reqMedicine, donorMed);
        const donorKey = `${donor.id}::${donorMed.id}`;
        const donorForecast = idx.forecastByKey.get(donorKey);
        if (!donorForecast) continue;

        const effectiveDonorAvailable = Math.max(
          0,
          donorForecast.available_quantity - (allocatedByDonorKey.get(donorKey) ?? 0)
        );

        const { protectedMinimum, safeSurplus } = calculateDonorSafeSurplus(
          effectiveDonorAvailable,
          donorForecast.forecast_daily_demand,
          policy.donorProtectionHorizonDays,
          policy.donorSafetyStockDays
        );

        if (safeSurplus <= 0) {
          itemRejected.push({
            recipient_facility_id: recipient.id,
            recipient_facility_name: recipient.facility_name,
            medicine_id: reqMedicine.id,
            medicine_name: deficitItem.medicine_name,
            candidate_facility_id: donor.id,
            candidate_facility_name: donor.facility_name,
            distance_km: distanceKm,
            rejection_stage: 'DONOR_PROTECTION',
            explanation: `${donor.facility_name} holds ${effectiveDonorAvailable} ${donorMed.standard_unit}s (${donorForecast.days_of_stock ?? 'N/A'} DOS), below its ${protectedMinimum}-${donorMed.standard_unit} protected reserve (${policy.donorProtectionHorizonDays}d protection + ${policy.donorSafetyStockDays}d safety stock at ${donorForecast.forecast_daily_demand}/day).`,
            metrics: {
              available: effectiveDonorAvailable,
              protected_minimum: protectedMinimum,
              daily_demand: donorForecast.forecast_daily_demand,
            },
          });
          continue;
        }

        const donorBatches = idx.batchesByFacMed.get(donorKey) ?? [];
        const { eligible, rejectedForExpiry } = selectFefoEligibleBatches({
          batches: donorBatches,
          allocatedByBatch,
          recipientDailyDemand: deficitItem.forecast_daily_demand,
          transitTimeHours: route.travelTimeHours,
          expiryBufferDays: policy.expiryBufferDays,
          referenceDate,
        });

        if (eligible.length === 0) {
          itemRejected.push({
            recipient_facility_id: recipient.id,
            recipient_facility_name: recipient.facility_name,
            medicine_id: reqMedicine.id,
            medicine_name: deficitItem.medicine_name,
            candidate_facility_id: donor.id,
            candidate_facility_name: donor.facility_name,
            distance_km: distanceKm,
            rejection_stage:
              rejectedForExpiry.length > 0 ? 'EXPIRY_NOT_CONSUMABLE' : 'NO_ELIGIBLE_BATCH',
            explanation:
              rejectedForExpiry[0]?.reason ??
              `${donor.facility_name} has no active, unquarantined batch available.`,
          });
          continue;
        }

        const fefoBatch = eligible[0];
        const transferQty = calculateTransferQuantity({
          donorSafeSurplus: safeSurplus,
          recipientStockDeficit: remainingDeficit,
          eligibleBatchAvailable: fefoBatch.availableQuantity,
          recipientConsumableBeforeExpiry: fefoBatch.maxConsumableBeforeExpiry,
        });
        if (transferQty <= 0) continue;

        const donorDosAfter = calculateDaysOfStock(
          effectiveDonorAvailable - transferQty,
          donorForecast.forecast_daily_demand
        );

        const score = computeCandidateScore({
          isSubstitution: compat.isSubstitution,
          daysUntilExpiry: fefoBatch.daysUntilExpiry,
          travelTimeHours: route.travelTimeHours,
          donorDosAfter,
          transferQty,
          remainingDeficit,
        });

        validCandidates.push({
          donor,
          donorMed,
          donorForecast,
          compatibility: compat,
          distanceKm,
          travelTimeHours: route.travelTimeHours,
          batchCandidate: fefoBatch,
          transferQty,
          donorDosAfter,
          score,
        });
      }
    }

    validCandidates.sort((a, b) => b.score - a.score);

    for (const cand of validCandidates) {
      if (remainingDeficit <= 0) break;

      const donorKey = `${cand.donor.id}::${cand.donorMed.id}`;
      const alreadyTakenFromDonor = allocatedByDonorKey.get(donorKey) ?? 0;
      const effectiveDonorAvailable = Math.max(
        0,
        cand.donorForecast.available_quantity - alreadyTakenFromDonor
      );
      const { safeSurplus } = calculateDonorSafeSurplus(
        effectiveDonorAvailable,
        cand.donorForecast.forecast_daily_demand,
        policy.donorProtectionHorizonDays,
        policy.donorSafetyStockDays
      );
      const batchAlreadyAlloc = allocatedByBatch.get(cand.batchCandidate.batch.id) ?? 0;
      const batchAvail = Math.max(
        0,
        calculateBatchBreakdown(cand.batchCandidate.batch, referenceDate).available -
          batchAlreadyAlloc
      );

      const qty = calculateTransferQuantity({
        donorSafeSurplus: safeSurplus,
        recipientStockDeficit: remainingDeficit,
        eligibleBatchAvailable: batchAvail,
        recipientConsumableBeforeExpiry: cand.batchCandidate.maxConsumableBeforeExpiry,
      });
      if (qty <= 0) continue;

      allocatedByBatch.set(cand.batchCandidate.batch.id, batchAlreadyAlloc + qty);
      allocatedByDonorKey.set(donorKey, alreadyTakenFromDonor + qty);
      remainingDeficit -= qty;

      const recipientStockAfter =
        deficitItem.available_quantity + (deficitItem.stock_deficit - remainingDeficit);
      const recipientDosAfter = calculateDaysOfStock(
        recipientStockAfter,
        deficitItem.forecast_daily_demand
      );
      const donorDosAfter = calculateDaysOfStock(
        effectiveDonorAvailable - qty,
        cand.donorForecast.forecast_daily_demand
      );

      const estValue = Number((qty * cand.donorMed.unit_cost_inr).toFixed(2));
      const isNearExpiryRescue =
        cand.batchCandidate.daysUntilExpiry <= FORECAST_CONSTANTS.NEAR_EXPIRY_RESCUE_DAYS;
      const wastageSaved = isNearExpiryRescue ? estValue : 0;

      const fefoNote = isNearExpiryRescue
        ? `FEFO priority: Batch ${cand.batchCandidate.batch.batch_no} expires in ${cand.batchCandidate.daysUntilExpiry}d (saving ₹${wastageSaved.toLocaleString('en-IN')} from expiry wastage).`
        : `FEFO selected earliest-expiring eligible batch ${cand.batchCandidate.batch.batch_no} (${cand.batchCandidate.daysUntilExpiry}d remaining).`;

      const explanation = cand.compatibility.isSubstitution
        ? `Approved Generic Substitution (${reqMedicine.approved_substitution_group}): Transfer ${qty} ${cand.donorMed.standard_unit}s of ${cand.donorMed.generic_name} from ${cand.donor.facility_name} (${cand.distanceKm} km, ~${cand.travelTimeHours}h) to cover ${deficitItem.medicine_name} shortage. Subject to DMO clinical approval.`
        : `Transfer ${qty} ${cand.donorMed.standard_unit}s of ${deficitItem.medicine_name} from ${cand.donor.facility_name} (${cand.distanceKm} km, ~${cand.travelTimeHours}h) to lift ${recipient.facility_name} from ${deficitItem.days_of_stock}d to ${recipientDosAfter}d stock cover while keeping donor safe at ${donorDosAfter}d.`;

      recommendations.push({
        id: `rec_${recIndex++}_${cand.donor.id}_${recipient.id}_${reqMedicine.id}`,
        source_facility_id: cand.donor.id,
        source_facility_name: cand.donor.facility_name,
        source_lat: cand.donor.latitude,
        source_lng: cand.donor.longitude,
        destination_facility_id: recipient.id,
        destination_facility_name: recipient.facility_name,
        destination_lat: recipient.latitude,
        destination_lng: recipient.longitude,
        medicine_id: reqMedicine.id,
        medicine_name: deficitItem.medicine_name,
        source_medicine_id: cand.donorMed.id,
        source_medicine_name: cand.donorMed.brand_name
          ? `${cand.donorMed.brand_name} (${cand.donorMed.generic_name})`
          : cand.donorMed.generic_name,
        is_substitution: cand.compatibility.isSubstitution,
        requires_dmo_clinical_approval: cand.compatibility.requiresDmoApproval,
        substitution_group: reqMedicine.approved_substitution_group,
        batch_id: cand.batchCandidate.batch.id,
        batch_no: cand.batchCandidate.batch.batch_no,
        batch_expiry_date: cand.batchCandidate.batch.expiry_date,
        days_until_expiry: cand.batchCandidate.daysUntilExpiry,
        recommended_quantity: qty,
        unit: cand.donorMed.standard_unit,
        estimated_value_inr: estValue,
        expiry_wastage_saved_inr: wastageSaved,
        distance_km: cand.distanceKm,
        estimated_travel_time_hours: cand.travelTimeHours,
        ved_tier: deficitItem.ved_tier,
        priority: classifyOrderPriority(deficitItem),
        score: cand.score,
        donor_dos_before: cand.donorForecast.days_of_stock,
        donor_dos_after: donorDosAfter,
        recipient_dos_before: deficitItem.days_of_stock,
        recipient_dos_after: recipientDosAfter,
        explanation,
        fefo_note: fefoNote,
        cold_chain_verified: reqMedicine.cold_chain_required,
        rejected_alternatives: itemRejected,
      });
    }

    allRejected.push(...itemRejected);

    if (remainingDeficit > 0) {
      fallbackPurchaseOrders.push(
        createFallbackPurchaseOrder({
          poIndex: poIndex++,
          recipient,
          reqMedicine,
          deficitItem,
          remainingDeficit,
          coldChainBlocked,
          itemRejected,
          policy,
          referenceDate,
        })
      );
    }
  }

  return {
    recommendations,
    rejectedCandidates: allRejected,
    fallbackPurchaseOrders,
  };
}
