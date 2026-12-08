import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type {
  Facility,
  InventoryBatch,
  InventoryTransaction,
  Medicine,
} from '../../shared/types.ts';
import { DEFAULT_POLICY_SETTINGS, initializeSchema } from '../db/database.ts';
import { seedSuryanagarDistrict } from '../db/seed.ts';
import {
  calculateBatchBreakdown,
  calculateDaysOfStock,
  calculateReorderPoint,
  calculateWeightedDailyDemand,
  classifyRiskStatus,
  computeDistrictForecasts,
} from '../engines/forecasting.ts';
import { deterministicExtractInventory } from '../engines/ingestion.ts';
import {
  calculateDonorSafeSurplus,
  calculateTransferQuantity,
  checkColdChainEligibility,
  checkMedicineCompatibility,
  evaluateRouteLogistics,
  haversineDistanceKm,
  runRedistributionOptimization,
  selectFefoEligibleBatches,
} from '../engines/redistribution.ts';
import { TtlCache } from '../utils/cache.ts';
import {
  isSafeUploadFilename,
  sanitizeRecord,
  sanitizeString,
} from '../utils/sanitize.ts';

const REF_DATE = new Date('2026-12-08T12:00:00.000Z');

function makeFacility(overrides: Partial<Facility>): Facility {
  return {
    id: 'fac_1',
    facility_code: 'F-01',
    facility_name: 'Test Facility',
    facility_type: 'PHC',
    district: 'Suryanagar',
    state: 'UP',
    latitude: 26.85,
    longitude: 80.95,
    address: 'Main Road',
    has_cold_storage: true,
    has_refrigerated_storage: true,
    cold_storage_verified_at: '2026-12-07T12:00:00.000Z',
    road_accessibility: 'ALL_WEATHER',
    next_expected_replenishment_date: '2026-12-17T12:00:00.000Z',
    last_synced_at: '2026-12-08T10:00:00.000Z',
    metadata: { cold_chain_transport: true },
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-12-08T10:00:00.000Z',
    ...overrides,
  };
}

function makeMedicine(overrides: Partial<Medicine>): Medicine {
  return {
    id: 'med_1',
    medicine_code: 'M-01',
    generic_name: 'ORS WHO',
    generic_salt: 'ORS Salt',
    brand_name: null,
    strength: '20.5 g',
    dosage_form: 'Oral Powder',
    route_of_administration: 'Oral',
    standard_unit: 'packet',
    units_per_pack: 1,
    unit_cost_inr: 18,
    ved_tier: 'VITAL',
    cold_chain_required: false,
    minimum_temperature: 15,
    maximum_temperature: 30,
    approved_substitution_group: 'ORS_WHO',
    metadata: { weather_sensitive: 'RAINFALL_VECTOR', outbreak_sensitive: true },
    ...overrides,
  };
}

function makeBatch(overrides: Partial<InventoryBatch>): InventoryBatch {
  return {
    id: 'bat_1',
    medicine_id: 'med_1',
    facility_id: 'fac_1',
    batch_no: 'B-001',
    quantity_on_hand: 100,
    quantity_reserved: 0,
    quantity_quarantined: 0,
    expiry_date: '2027-06-01',
    manufacturing_date: '2026-01-01',
    received_at: '2026-11-01T00:00:00.000Z',
    storage_status: 'ACTIVE',
    metadata: {},
    created_at: '2026-11-01T00:00:00.000Z',
    updated_at: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

function loadSeededState(): {
  facilities: Facility[];
  medicines: Medicine[];
  batches: InventoryBatch[];
  txns: InventoryTransaction[];
} {
  const memDb = new DatabaseSync(':memory:');
  initializeSchema(memDb);
  seedSuryanagarDistrict(memDb, true);

  const facilities = (memDb.prepare('SELECT * FROM facilities').all() as Record<string, unknown>[]).map(
    (r) =>
      ({
        ...r,
        has_cold_storage: Boolean(r.has_cold_storage),
        has_refrigerated_storage: Boolean(r.has_refrigerated_storage),
        metadata: JSON.parse(String(r.metadata)) as Record<string, unknown>,
      }) as unknown as Facility
  );

  const medicines = (
    memDb.prepare('SELECT * FROM medicine_catalog').all() as Record<string, unknown>[]
  ).map(
    (r) =>
      ({
        ...r,
        cold_chain_required: Boolean(r.cold_chain_required),
        metadata: JSON.parse(String(r.metadata)) as Record<string, unknown>,
      }) as unknown as Medicine
  );

  const batches = (
    memDb.prepare('SELECT * FROM inventory_batches').all() as Record<string, unknown>[]
  ).map(
    (r) =>
      ({
        ...r,
        metadata: JSON.parse(String(r.metadata)) as Record<string, unknown>,
      }) as unknown as InventoryBatch
  );

  const txns = (
    memDb.prepare('SELECT * FROM inventory_transactions').all() as Record<string, unknown>[]
  ).map(
    (r) =>
      ({
        ...r,
        metadata: JSON.parse(String(r.metadata)) as Record<string, unknown>,
      }) as unknown as InventoryTransaction
  );

  return { facilities, medicines, batches, txns };
}

test('1. DOS calculation computes exact cover and safely handles zero/negative demand without Infinity', () => {
  assert.equal(calculateDaysOfStock(45, 15), 3.0);
  assert.equal(calculateDaysOfStock(0, 10), 0);
  assert.equal(calculateDaysOfStock(100, 0), null);
  assert.equal(calculateDaysOfStock(100, -5), null);
  assert.equal(calculateDaysOfStock(-10, 5), 0);
});

test('2. Weighted daily demand applies 0.60 * Avg7D + 0.40 * Avg30D and clamps negative inputs', () => {
  const res = calculateWeightedDailyDemand(140, 300, 0.6, 0.4);
  assert.equal(res.average7d, 20);
  assert.equal(res.average30d, 10);
  assert.equal(res.weightedDailyDemand, 16);

  const zeroRes = calculateWeightedDailyDemand(-10, -20, 0.6, 0.4);
  assert.equal(zeroRes.weightedDailyDemand, 0);
});

test('3. Reorder point equals ceil(demand * (leadTime + safetyStock)) and guards invalid demand', () => {
  assert.equal(calculateReorderPoint(15, 9, 4), 195);
  assert.equal(calculateReorderPoint(0, 9, 4), 0);
  assert.equal(calculateReorderPoint(-3, 9, 4), 0);
});

test('4. Available quantity excludes reserved, quarantined, and expired stock', () => {
  const active = calculateBatchBreakdown(
    makeBatch({
      quantity_on_hand: 100,
      quantity_reserved: 25,
      quantity_quarantined: 10,
      expiry_date: '2027-02-01',
    }),
    REF_DATE
  );
  assert.equal(active.available, 65);
  assert.equal(active.expired, 0);

  const expired = calculateBatchBreakdown(
    makeBatch({ quantity_on_hand: 80, expiry_date: '2026-12-01' }),
    REF_DATE
  );
  assert.equal(expired.available, 0);
  assert.equal(expired.expired, 80);

  const quarantined = calculateBatchBreakdown(
    makeBatch({ quantity_on_hand: 50, storage_status: 'QUARANTINED' }),
    REF_DATE
  );
  assert.equal(quarantined.available, 0);
  assert.equal(quarantined.quarantined, 50);
});

test('5. Donor protection blocks transfer when stock is below protection horizon + safety stock', () => {
  const res = calculateDonorSafeSurplus(185, 12, 14, 5);
  assert.equal(res.protectedMinimum, 228);
  assert.equal(res.safeSurplus, 0);

  const surplusRes = calculateDonorSafeSurplus(530, 10, 14, 5);
  assert.equal(surplusRes.protectedMinimum, 190);
  assert.equal(surplusRes.safeSurplus, 340);
});

test('6. FEFO prioritizes earliest-expiring eligible batch over later-expiring batch', () => {
  const early = makeBatch({
    id: 'b_early',
    batch_no: 'EARLY-35D',
    expiry_date: '2027-01-12',
    quantity_on_hand: 120,
  });
  const late = makeBatch({
    id: 'b_late',
    batch_no: 'LATE-200D',
    expiry_date: '2027-06-26',
    quantity_on_hand: 300,
  });
  const { eligible } = selectFefoEligibleBatches({
    batches: [late, early],
    allocatedByBatch: new Map(),
    recipientDailyDemand: 10,
    transitTimeHours: 1.5,
    expiryBufferDays: 7,
    referenceDate: REF_DATE,
  });
  assert.equal(eligible.length, 2);
  assert.equal(eligible[0].batch.batch_no, 'EARLY-35D');
});

test('7. Recipient consumption-before-expiry rule excludes batches expiring inside transit + buffer window', () => {
  const tooSoon = makeBatch({
    id: 'b_soon',
    batch_no: 'EXP-5D',
    expiry_date: '2026-12-13',
    quantity_on_hand: 100,
  });
  const boundaryOk = makeBatch({
    id: 'b_boundary',
    batch_no: 'EXP-10D',
    expiry_date: '2026-12-18',
    quantity_on_hand: 100,
  });
  const { eligible, rejectedForExpiry } = selectFefoEligibleBatches({
    batches: [tooSoon, boundaryOk],
    allocatedByBatch: new Map(),
    recipientDailyDemand: 10,
    transitTimeHours: 24,
    expiryBufferDays: 7,
    referenceDate: REF_DATE,
  });
  assert.equal(rejectedForExpiry.length, 1);
  assert.equal(rejectedForExpiry[0].batchNo, 'EXP-5D');
  assert.equal(eligible.length, 1);
  assert.equal(eligible[0].batch.batch_no, 'EXP-10D');
});

test('8. Cold-chain hard constraint rejects transfer when recipient lacks verified cold storage', () => {
  const insulin = makeMedicine({
    id: 'med_insulin',
    generic_name: 'Insulin Glargine',
    cold_chain_required: true,
    minimum_temperature: 2,
    maximum_temperature: 8,
  });
  const donor = makeFacility({
    id: 'chc',
    has_cold_storage: true,
    cold_storage_verified_at: '2026-12-08T00:00:00.000Z',
  });
  const recipientNoCold = makeFacility({
    id: 'sc_dev',
    facility_name: 'SC Devgarh',
    has_cold_storage: false,
    cold_storage_verified_at: null,
  });

  const check = checkColdChainEligibility(insulin, donor, recipientNoCold);
  assert.equal(check.valid, false);
  assert.match(check.reason, /Cold-chain hard constraint failed/i);
});

test('9. Approved medicine equivalence permits same substitution group with DMO flag and rejects unrelated drugs', () => {
  const branded = makeMedicine({
    id: 'med_mox500',
    generic_name: 'Amoxicillin 500mg',
    brand_name: 'Mox-500',
    strength: '500 mg',
    dosage_form: 'Capsule',
    route_of_administration: 'Oral',
    approved_substitution_group: 'AMOX_500_CAP',
  });
  const generic = makeMedicine({
    id: 'med_amox500',
    generic_name: 'Amoxicillin 500mg (Generic)',
    strength: '500 mg',
    dosage_form: 'Capsule',
    route_of_administration: 'Oral',
    approved_substitution_group: 'AMOX_500_CAP',
  });
  const differentStrength = makeMedicine({
    id: 'med_amox250',
    generic_name: 'Amoxicillin 250mg',
    strength: '250 mg',
    dosage_form: 'Capsule',
    route_of_administration: 'Oral',
    approved_substitution_group: 'AMOX_500_CAP',
  });

  const subCheck = checkMedicineCompatibility(branded, generic);
  assert.equal(subCheck.compatible, true);
  assert.equal(subCheck.isSubstitution, true);
  assert.equal(subCheck.requiresDmoApproval, true);

  const failCheck = checkMedicineCompatibility(branded, differentStrength);
  assert.equal(failCheck.compatible, false);
});

test('10. Transfer quantity takes MIN of donor surplus, recipient deficit, batch avail, and consumable before expiry', () => {
  assert.equal(
    calculateTransferQuantity({
      donorSafeSurplus: 200,
      recipientStockDeficit: 150,
      eligibleBatchAvailable: 90,
      recipientConsumableBeforeExpiry: 180,
    }),
    90
  );
  assert.equal(
    calculateTransferQuantity({
      donorSafeSurplus: 200,
      recipientStockDeficit: 150,
      eligibleBatchAvailable: 300,
      recipientConsumableBeforeExpiry: 65,
    }),
    65
  );
  assert.equal(
    calculateTransferQuantity({
      donorSafeSurplus: 0,
      recipientStockDeficit: 150,
      eligibleBatchAvailable: 300,
      recipientConsumableBeforeExpiry: 65,
    }),
    0
  );
});

test('11. Stale inventory ALWAYS classifies as GREY and never GREEN', () => {
  const res = classifyRiskStatus({
    isStale: true,
    daysOfStock: 45,
    availableQuantity: 500,
    replenishmentLeadDays: 9,
    warningHorizonDays: 10,
    vedTier: 'ESSENTIAL',
  });
  assert.equal(res.status, 'GREY');
});

test('12. Route blockage rejects MONSOON_PRONE corridors under MONSOON_BLOCKAGE', () => {
  const blocked = evaluateRouteLogistics(8.5, 'ALL_WEATHER', 'MONSOON_PRONE', 'MONSOON_BLOCKAGE');
  assert.equal(blocked.accessible, false);
  assert.equal(blocked.travelTimeHours, null);

  const open = evaluateRouteLogistics(8.5, 'ALL_WEATHER', 'ALL_WEATHER', 'MONSOON_BLOCKAGE');
  assert.equal(open.accessible, true);
  assert.ok((open.travelTimeHours ?? 0) > 0);
});

test('13. Haversine distance computes accurate district distances in km', () => {
  const km = haversineDistanceKm(26.868, 80.912, 26.85, 80.96);
  assert.ok(km > 4.5 && km < 6.0, `Expected ~5.2 km, got ${km}`);
});

test('14. Deterministic Hinglish NLP parser handles high-confidence multi-item, batch receipt, and low-confidence review', () => {
  const facs = [makeFacility({ id: 'fac_phc_rampur', facility_name: 'PHC Rampur' })];
  const meds = [
    makeMedicine({ id: 'med_pcm', generic_name: 'Paracetamol 500mg', standard_unit: 'strip' }),
    makeMedicine({ id: 'med_ors', generic_name: 'Oral Rehydration Salts (WHO)', standard_unit: 'packet' }),
    makeMedicine({ id: 'med_insulin', generic_name: 'Insulin Glargine 100IU/mL', standard_unit: 'vial' }),
    makeMedicine({ id: 'med_amox500', generic_name: 'Amoxicillin 500mg (Generic)', standard_unit: 'strip' }),
  ];

  const c1 = deterministicExtractInventory({
    rawText: 'Aaj 40 strips Paracetamol aur 15 ORS packets distribute hue',
    defaultFacilityId: 'fac_phc_rampur',
    facilities: facs,
    medicines: meds,
    confidenceThreshold: 0.8,
  });
  assert.equal(c1.items.length, 2);
  assert.equal(c1.items[0].matched_medicine_id, 'med_pcm');
  assert.equal(c1.items[0].quantity, 40);
  assert.equal(c1.items[1].matched_medicine_id, 'med_ors');
  assert.equal(c1.items[1].quantity, 15);
  assert.equal(c1.requires_human_review, false);

  const c2 = deterministicExtractInventory({
    rawText: 'Received 100 vials Insulin Glargine batch B2026-88A at PHC Rampur',
    defaultFacilityId: 'fac_phc_rampur',
    facilities: facs,
    medicines: meds,
    confidenceThreshold: 0.8,
  });
  assert.equal(c2.items[0].action, 'RECEIPT');
  assert.equal(c2.items[0].batch_no, 'B2026-88A');
  assert.equal(c2.items[0].quantity, 100);
  assert.equal(c2.requires_human_review, false);

  const c3 = deterministicExtractInventory({
    rawText: 'Kal lagbhag 20-25 patte dawai diye the shayad amox',
    defaultFacilityId: 'fac_phc_rampur',
    facilities: facs,
    medicines: meds,
    confidenceThreshold: 0.8,
  });
  assert.equal(c3.requires_human_review, true);
  assert.ok(c3.overall_confidence < 0.8, `Expected confidence < 0.80, got ${c3.overall_confidence}`);
});

test('15. Scenarios A, B, C: FEFO ORS rescue, Donor Protection rejection, and Cold-Chain rejection', () => {
  const { facilities, medicines, batches, txns } = loadSeededState();
  const baselineScenario = { weather: 'NORMAL' as const, outbreak: 'NONE' as const, logistics: 'NORMAL' as const };
  const baseForecasts = computeDistrictForecasts({
    facilities,
    medicines,
    batches,
    transactions: txns,
    weatherByFacility: new Map(),
    policy: DEFAULT_POLICY_SETTINGS,
    scenario: baselineScenario,
  });
  const baseOpt = runRedistributionOptimization({
    facilities,
    medicines,
    batches,
    forecasts: baseForecasts,
    policy: DEFAULT_POLICY_SETTINGS,
    scenario: baselineScenario,
  });

  const orsRescue = baseOpt.recommendations.find(
    (r) => r.destination_facility_id === 'fac_phc_rampur' && r.medicine_id === 'med_ors'
  );
  assert.ok(orsRescue);
  assert.equal(orsRescue.source_facility_id, 'fac_chc_central');
  assert.equal(orsRescue.batch_no, 'ORS-2026-E1');
  assert.ok(orsRescue.expiry_wastage_saved_inr > 0);

  const donorProtected = baseOpt.rejectedCandidates.find(
    (r) =>
      r.recipient_facility_id === 'fac_phc_rampur' &&
      r.candidate_facility_id === 'fac_sc_bhojpur' &&
      r.rejection_stage === 'DONOR_PROTECTION'
  );
  assert.ok(donorProtected);

  const coldBlocked = baseOpt.rejectedCandidates.find(
    (r) =>
      r.recipient_facility_id === 'fac_sc_devgarh' &&
      r.medicine_id === 'med_insulin' &&
      r.rejection_stage === 'COLD_CHAIN_VIOLATION'
  );
  assert.ok(coldBlocked);
  const devgarhTransfer = baseOpt.recommendations.find(
    (r) => r.destination_facility_id === 'fac_sc_devgarh' && r.medicine_id === 'med_insulin'
  );
  assert.equal(devgarhTransfer, undefined);
});

test('16. Scenario D & VED Priority: Approved generic substitution flagged for DMO and VITAL prioritized first', () => {
  const { facilities, medicines, batches, txns } = loadSeededState();
  const baselineScenario = { weather: 'NORMAL' as const, outbreak: 'NONE' as const, logistics: 'NORMAL' as const };
  const baseForecasts = computeDistrictForecasts({
    facilities,
    medicines,
    batches,
    transactions: txns,
    weatherByFacility: new Map(),
    policy: DEFAULT_POLICY_SETTINGS,
    scenario: baselineScenario,
  });
  const baseOpt = runRedistributionOptimization({
    facilities,
    medicines,
    batches,
    forecasts: baseForecasts,
    policy: DEFAULT_POLICY_SETTINGS,
    scenario: baselineScenario,
  });

  const genericSub = baseOpt.recommendations.find(
    (r) => r.destination_facility_id === 'fac_jak_rampur' && r.medicine_id === 'med_mox500'
  );
  assert.ok(genericSub);
  assert.equal(genericSub.is_substitution, true);
  assert.equal(genericSub.requires_dmo_clinical_approval, true);
  assert.equal(genericSub.source_medicine_id, 'med_amox500');
  assert.equal(baseOpt.recommendations[0].ved_tier, 'VITAL');
});

test('17. Scenarios F & G: Fallback Central PO when no local donor exists and Stale GREY exclusion', () => {
  const { facilities, medicines, batches, txns } = loadSeededState();
  const baselineScenario = { weather: 'NORMAL' as const, outbreak: 'NONE' as const, logistics: 'NORMAL' as const };
  const baseForecasts = computeDistrictForecasts({
    facilities,
    medicines,
    batches,
    transactions: txns,
    weatherByFacility: new Map(),
    policy: DEFAULT_POLICY_SETTINGS,
    scenario: baselineScenario,
  });
  const baseOpt = runRedistributionOptimization({
    facilities,
    medicines,
    batches,
    forecasts: baseForecasts,
    policy: DEFAULT_POLICY_SETTINGS,
    scenario: baselineScenario,
  });

  const centralPo = baseOpt.fallbackPurchaseOrders.find(
    (p) => p.facility_id === 'fac_phc_kalyani' && p.medicine_id === 'med_alu'
  );
  assert.ok(centralPo);
  assert.equal(centralPo.priority, 'CRITICAL');

  const chandpurItems = baseForecasts.filter((f) => f.facility_id === 'fac_sc_chandpur');
  assert.ok(chandpurItems.length > 0);
  assert.ok(chandpurItems.every((f) => f.risk_status === 'GREY' && f.is_stale));
  const staleRejected = baseOpt.rejectedCandidates.find(
    (r) => r.candidate_facility_id === 'fac_sc_chandpur' && r.rejection_stage === 'STALE_DATA'
  );
  assert.ok(staleRejected);
});

test('18. Scenario E: Monsoon Outbreak Cascade shifts GREEN clinics to RED and blocks MONSOON_PRONE routes', () => {
  const { facilities, medicines, batches, txns } = loadSeededState();
  const baseForecasts = computeDistrictForecasts({
    facilities,
    medicines,
    batches,
    transactions: txns,
    weatherByFacility: new Map(),
    policy: DEFAULT_POLICY_SETTINGS,
    scenario: { weather: 'NORMAL', outbreak: 'NONE', logistics: 'NORMAL' },
  });
  const monsoonScenario = {
    weather: 'HEAVY' as const,
    outbreak: 'MEDIUM' as const,
    logistics: 'MONSOON_BLOCKAGE' as const,
  };
  const monsoonForecasts = computeDistrictForecasts({
    facilities,
    medicines,
    batches,
    transactions: txns,
    weatherByFacility: new Map(),
    policy: DEFAULT_POLICY_SETTINGS,
    scenario: monsoonScenario,
  });

  const baseRedCount = baseForecasts.filter((f) => f.risk_status === 'RED').length;
  const monsoonRedCount = monsoonForecasts.filter((f) => f.risk_status === 'RED').length;
  assert.ok(monsoonRedCount > baseRedCount);

  const monsoonOpt = runRedistributionOptimization({
    facilities,
    medicines,
    batches,
    forecasts: monsoonForecasts,
    policy: DEFAULT_POLICY_SETTINGS,
    scenario: monsoonScenario,
  });
  assert.ok(monsoonOpt.rejectedCandidates.some((r) => r.rejection_stage === 'ROUTE_BLOCKED'));
});

test('19. SQLite ledger enforces unique idempotency_key to prevent duplicate posting', () => {
  const memDb = new DatabaseSync(':memory:');
  initializeSchema(memDb);
  seedSuryanagarDistrict(memDb, true);

  const stmt = memDb.prepare(`
    INSERT INTO inventory_transactions (
      id, facility_id, medicine_id, batch_id, transaction_type, quantity, unit,
      idempotency_key, performed_by, transaction_timestamp, metadata
    ) VALUES (?, 'fac_phc_rampur', 'med_pcm', 'bat_rmp_pcm_1', 'DISPENSE', 5, 'strip', ?, 'Tester', ?, '{}')
  `);

  stmt.run('txn_dup_1', 'idemp_unique_key_99', new Date().toISOString());
  assert.throws(() => {
    stmt.run('txn_dup_2', 'idemp_unique_key_99', new Date().toISOString());
  }, /UNIQUE constraint failed/i);
});

test('20. sanitizeString strips XSS script/iframe tags, javascript URIs, and control bytes', () => {
  const dirty = '<script>alert("xss")</script><iframe src="evil"></iframe>javascript:void(0)  ORS 10 packets\u0000';
  const clean = sanitizeString(dirty);
  assert.equal(clean.includes('<script>'), false);
  assert.equal(clean.includes('<iframe'), false);
  assert.equal(clean.toLowerCase().includes('javascript:'), false);
  assert.equal(clean.includes('\u0000'), false);
  assert.match(clean, /ORS 10 packets/);
});

test('21. sanitizeRecord strips prototype-pollution keys and sanitizes nested strings', () => {
  const payload = JSON.parse(
    '{"note":"<b>hello</b>","__proto__":{"polluted":true},"constructor":{"bad":1},"nested":["<script>x</script>ok"]}'
  ) as Record<string, unknown>;
  const cleaned = sanitizeRecord(payload);
  assert.equal(cleaned.note, 'hello');
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'constructor'), false);
  assert.deepEqual(cleaned.nested, ['ok']);
});

test('22. isSafeUploadFilename blocks path traversal, slashes, and null bytes while permitting safe filenames', () => {
  assert.equal(isSafeUploadFilename('register_page_01.jpg'), true);
  assert.equal(isSafeUploadFilename('voice-note (2).webm'), true);
  assert.equal(isSafeUploadFilename('../../etc/passwd.png'), false);
  assert.equal(isSafeUploadFilename('folder/file.jpg'), false);
  assert.equal(isSafeUploadFilename('folder\\file.jpg'), false);
  assert.equal(isSafeUploadFilename('evil\u0000.png'), false);
  assert.equal(isSafeUploadFilename(''), false);
});

test('23. TtlCache serves hits, expires entries after TTL, and clears on invalidate()', async () => {
  const cache = new TtlCache(40);
  let calls = 0;

  const first = await cache.getOrSet('k1', () => {
    calls++;
    return { count: calls };
  });
  const second = await cache.getOrSet('k1', () => {
    calls++;
    return { count: calls };
  });

  assert.equal(first.count, 1);
  assert.equal(second.count, 1);
  assert.equal(cache.getStats().hits, 1);

  cache.invalidate();
  const third = await cache.getOrSet('k1', () => {
    calls++;
    return { count: calls };
  });
  assert.equal(third.count, 2);

  await new Promise((resolve) => setTimeout(resolve, 60));
  const afterExpiry = cache.get<{ count: number }>('k1');
  assert.equal(afterExpiry, undefined);
});
