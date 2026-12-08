import type { DatabaseSync } from 'node:sqlite';
import { clearAllTables, DEFAULT_POLICY_SETTINGS } from './database.ts';

function addDays(base: Date, days: number): string {
  const d = new Date(base.getTime() + days * 86400000);
  return d.toISOString();
}

function addDaysDateOnly(base: Date, days: number): string {
  return addDays(base, days).slice(0, 10);
}

function minusHours(base: Date, hours: number): string {
  return new Date(base.getTime() - hours * 3600000).toISOString();
}

export function seedSuryanagarDistrict(db: DatabaseSync, forceReset = false): void {
  const existing = db.prepare('SELECT COUNT(*) as count FROM facilities').get() as { count: number };
  if (existing.count > 0 && !forceReset) {
    return;
  }

  const now = new Date();
  const nowIso = now.toISOString();

  db.exec('BEGIN TRANSACTION;');
  try {
    if (forceReset) {
      clearAllTables(db);
    }

    // 1. Policy Settings
    db.prepare(
      `INSERT INTO policy_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)`
    ).run('global_policy', JSON.stringify(DEFAULT_POLICY_SETTINGS), 'System Seed', nowIso);

    // 2. 15 Facilities in Suryanagar District (3 PHCs, 8 SCs, 2 CHCs, 2 Jan Aushadhi Kendras)
    const facilities = [
      // 2 CHCs
      {
        id: 'fac_chc_central',
        code: 'SN-CHC-01',
        name: 'CHC Suryanagar Central',
        type: 'CHC',
        lat: 26.85,
        lng: 80.96,
        address: 'District Hospital Road, Suryanagar HQ',
        cold: 1,
        refrig: 1,
        coldVerified: minusHours(now, 18),
        road: 'ALL_WEATHER',
        replenishDays: 7,
        syncHoursAgo: 2,
        meta: { block: 'Suryanagar Central', beds: 30, cold_chain_transport: true, officer: 'Dr. R. K. Verma' },
      },
      {
        id: 'fac_chc_bharatpur',
        code: 'SN-CHC-02',
        name: 'CHC Bharatpur',
        type: 'CHC',
        lat: 26.785,
        lng: 80.905,
        address: 'State Highway 24, Bharatpur Block',
        cold: 1,
        refrig: 1,
        coldVerified: minusHours(now, 24),
        road: 'ALL_WEATHER',
        replenishDays: 8,
        syncHoursAgo: 4,
        meta: { block: 'Bharatpur', beds: 30, cold_chain_transport: true, officer: 'Dr. Meena Joshi' },
      },
      // 3 PHCs
      {
        id: 'fac_phc_rampur',
        code: 'SN-PHC-01',
        name: 'PHC Rampur',
        type: 'PHC',
        lat: 26.868,
        lng: 80.912,
        address: 'Main Bazaar Road, Rampur Gram Panchayat',
        cold: 1,
        refrig: 1,
        coldVerified: minusHours(now, 30),
        road: 'ALL_WEATHER',
        replenishDays: 9,
        syncHoursAgo: 3,
        meta: { block: 'Rampur', beds: 10, cold_chain_transport: true, officer: 'Dr. Sanjay Tiwari' },
      },
      {
        id: 'fac_phc_east',
        code: 'SN-PHC-02',
        name: 'PHC Suryanagar East',
        type: 'PHC',
        lat: 26.86,
        lng: 80.985,
        address: 'Kisan Mandi Marg, Suryanagar East',
        cold: 1,
        refrig: 1,
        coldVerified: minusHours(now, 12),
        road: 'ALL_WEATHER',
        replenishDays: 9,
        syncHoursAgo: 5,
        meta: { block: 'Suryanagar East', beds: 10, cold_chain_transport: true, officer: 'Dr. Ananya Rao' },
      },
      {
        id: 'fac_phc_kalyani',
        code: 'SN-PHC-03',
        name: 'PHC Kalyani',
        type: 'PHC',
        lat: 26.915,
        lng: 80.955,
        address: 'Kalyani Canal Crossing, North Sector',
        cold: 1,
        refrig: 1,
        coldVerified: minusHours(now, 22),
        road: 'RURAL_FAIR',
        replenishDays: 10,
        syncHoursAgo: 6,
        meta: { block: 'Kalyani', beds: 8, cold_chain_transport: true, officer: 'Dr. Vivek Mishra' },
      },
      // 8 Sub-Centres
      {
        id: 'fac_sc_devgarh',
        code: 'SN-SC-01',
        name: 'SC Devgarh',
        type: 'SC',
        lat: 26.834,
        lng: 80.922,
        address: 'Panchayat Bhawan Lane, Devgarh',
        cold: 0, // Scenario C: NO verified cold storage!
        refrig: 0,
        coldVerified: null,
        road: 'RURAL_FAIR',
        replenishDays: 11,
        syncHoursAgo: 5,
        meta: { block: 'Rampur', ilr_status: 'Offline - Compressor Fault', anm: 'Sunita Devi' },
      },
      {
        id: 'fac_sc_chandpur',
        code: 'SN-SC-02',
        name: 'SC Chandpur',
        type: 'SC',
        lat: 26.82,
        lng: 80.98,
        address: 'Primary School Chowk, Chandpur',
        cold: 0,
        refrig: 0,
        coldVerified: null,
        road: 'RURAL_FAIR',
        replenishDays: 10,
        syncHoursAgo: 96, // Scenario G: STALE (>48h freshness threshold)
        meta: { block: 'Suryanagar East', connectivity: 'Intermittent 2G', anm: 'Kavita Yadav' },
      },
      {
        id: 'fac_sc_bhojpur',
        code: 'SN-SC-03',
        name: 'SC Bhojpur',
        type: 'SC',
        lat: 26.882,
        lng: 80.93,
        address: 'Bhojpur Chauraha, Near Water Tank',
        cold: 0,
        refrig: 0,
        coldVerified: null,
        road: 'ALL_WEATHER',
        replenishDays: 9,
        syncHoursAgo: 3,
        meta: { block: 'Rampur', anm: 'Rekha Sharma' },
      },
      {
        id: 'fac_sc_nawabganj',
        code: 'SN-SC-04',
        name: 'SC Nawabganj',
        type: 'SC',
        lat: 26.895,
        lng: 80.992,
        address: 'Nawabganj Link Road, Sector 4',
        cold: 0,
        refrig: 1,
        coldVerified: null,
        road: 'RURAL_FAIR',
        replenishDays: 10,
        syncHoursAgo: 7,
        meta: { block: 'Kalyani', anm: 'Pooja Verma' },
      },
      {
        id: 'fac_sc_mohanpur',
        code: 'SN-SC-05',
        name: 'SC Mohanpur',
        type: 'SC',
        lat: 26.81,
        lng: 80.945,
        address: 'Mohanpur Village Center',
        cold: 0,
        refrig: 0,
        coldVerified: null,
        road: 'RURAL_FAIR',
        replenishDays: 10,
        syncHoursAgo: 4,
        meta: { block: 'Bharatpur', anm: 'Geeta Kumari' },
      },
      {
        id: 'fac_sc_haripur',
        code: 'SN-SC-06',
        name: 'SC Haripur',
        type: 'SC',
        lat: 26.845,
        lng: 81.015,
        address: 'Haripur Riverbank Road',
        cold: 0,
        refrig: 0,
        coldVerified: null,
        road: 'MONSOON_PRONE',
        replenishDays: 11,
        syncHoursAgo: 8,
        meta: { block: 'Suryanagar East', flood_zone: true, anm: 'Savitri Devi' },
      },
      {
        id: 'fac_sc_pipariya',
        code: 'SN-SC-07',
        name: 'SC Pipariya',
        type: 'SC',
        lat: 26.905,
        lng: 80.89,
        address: 'Pipariya Low-Bridge Causeway',
        cold: 0,
        refrig: 0,
        coldVerified: null,
        road: 'MONSOON_PRONE',
        replenishDays: 12,
        syncHoursAgo: 6,
        meta: { block: 'Rampur', flood_zone: true, anm: 'Nirmala Singh' },
      },
      {
        id: 'fac_sc_sitapur',
        code: 'SN-SC-08',
        name: 'SC Sitapur',
        type: 'SC',
        lat: 26.765,
        lng: 80.96,
        address: 'Sitapur Southern Gram Marg',
        cold: 0,
        refrig: 0,
        coldVerified: null,
        road: 'MONSOON_PRONE',
        replenishDays: 11,
        syncHoursAgo: 9,
        meta: { block: 'Bharatpur', flood_zone: true, anm: 'Lata Chauhan' },
      },
      // 2 Jan Aushadhi Kendras
      {
        id: 'fac_jak_bazaar',
        code: 'SN-JAK-01',
        name: 'JAK Suryanagar Bazaar',
        type: 'JAN_AUSHADHI',
        lat: 26.854,
        lng: 80.952,
        address: 'Clock Tower Market, Suryanagar',
        cold: 1,
        refrig: 1,
        coldVerified: minusHours(now, 15),
        road: 'ALL_WEATHER',
        replenishDays: 7,
        syncHoursAgo: 2,
        meta: { block: 'Suryanagar Central', pharmacist: 'Ramesh Gupta' },
      },
      {
        id: 'fac_jak_rampur',
        code: 'SN-JAK-02',
        name: 'JAK Rampur Chowk',
        type: 'JAN_AUSHADHI',
        lat: 26.872,
        lng: 80.918,
        address: 'Bus Stand Complex, Rampur',
        cold: 1,
        refrig: 1,
        coldVerified: minusHours(now, 20),
        road: 'ALL_WEATHER',
        replenishDays: 9,
        syncHoursAgo: 3,
        meta: { block: 'Rampur', pharmacist: 'Alok Pandey' },
      },
    ];

    const insertFac = db.prepare(`
      INSERT INTO facilities (
        id, facility_code, facility_name, facility_type, district, state,
        latitude, longitude, address, has_cold_storage, has_refrigerated_storage,
        cold_storage_verified_at, road_accessibility, next_expected_replenishment_date,
        last_synced_at, metadata, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const f of facilities) {
      insertFac.run(
        f.id,
        f.code,
        f.name,
        f.type,
        'Suryanagar',
        'Uttar Pradesh',
        f.lat,
        f.lng,
        f.address,
        f.cold,
        f.refrig,
        f.coldVerified,
        f.road,
        addDays(now, f.replenishDays),
        minusHours(now, f.syncHoursAgo),
        JSON.stringify(f.meta),
        addDays(now, -90),
        nowIso
      );
    }

    // 3. 12 Essential Medicines
    const medicines = [
      {
        id: 'med_pcm',
        code: 'MED-PCM-500',
        generic: 'Paracetamol 500mg',
        salt: 'Paracetamol IP 500mg',
        brand: null,
        strength: '500 mg',
        form: 'Tablet',
        route: 'Oral',
        unit: 'strip',
        pack: 10,
        cost: 12,
        ved: 'ESSENTIAL',
        cold: 0,
        minT: 15,
        maxT: 30,
        subGroup: 'PCM_500_TAB',
        meta: { weather_sensitive: 'RAINFALL_VECTOR', outbreak_sensitive: true, category: 'Antipyretic' },
      },
      {
        id: 'med_ors',
        code: 'MED-ORS-WHO',
        generic: 'Oral Rehydration Salts (WHO)',
        salt: 'Sodium Chloride + Potassium Chloride + Sodium Citrate + Dextrose',
        brand: null,
        strength: '20.5 g',
        form: 'Oral Powder',
        route: 'Oral',
        unit: 'packet',
        pack: 1,
        cost: 18,
        ved: 'VITAL',
        cold: 0,
        minT: 15,
        maxT: 30,
        subGroup: 'ORS_WHO_20G',
        meta: { weather_sensitive: 'RAINFALL_VECTOR', outbreak_sensitive: true, category: 'Rehydration' },
      },
      {
        id: 'med_amox500',
        code: 'MED-AMX-500',
        generic: 'Amoxicillin 500mg (Generic)',
        salt: 'Amoxicillin Trihydrate IP 500mg',
        brand: null,
        strength: '500 mg',
        form: 'Capsule',
        route: 'Oral',
        unit: 'strip',
        pack: 10,
        cost: 45,
        ved: 'ESSENTIAL',
        cold: 0,
        minT: 15,
        maxT: 25,
        subGroup: 'AMOX_500_CAP',
        meta: { weather_sensitive: 'NONE', outbreak_sensitive: true, category: 'Antibiotic' },
      },
      {
        id: 'med_mox500',
        code: 'MED-MOX-500',
        generic: 'Amoxicillin 500mg',
        salt: 'Amoxicillin Trihydrate IP 500mg',
        brand: 'Mox-500',
        strength: '500 mg',
        form: 'Capsule',
        route: 'Oral',
        unit: 'strip',
        pack: 10,
        cost: 78,
        ved: 'ESSENTIAL',
        cold: 0,
        minT: 15,
        maxT: 25,
        subGroup: 'AMOX_500_CAP',
        meta: { weather_sensitive: 'NONE', outbreak_sensitive: true, category: 'Antibiotic' },
      },
      {
        id: 'med_azithro',
        code: 'MED-AZM-500',
        generic: 'Azithromycin 500mg',
        salt: 'Azithromycin IP 500mg',
        brand: null,
        strength: '500 mg',
        form: 'Tablet',
        route: 'Oral',
        unit: 'strip',
        pack: 5,
        cost: 65,
        ved: 'ESSENTIAL',
        cold: 0,
        minT: 15,
        maxT: 30,
        subGroup: 'AZM_500_TAB',
        meta: { weather_sensitive: 'AQI_RESPIRATORY', outbreak_sensitive: true, category: 'Antibiotic' },
      },
      {
        id: 'med_doxy',
        code: 'MED-DOX-100',
        generic: 'Doxycycline 100mg',
        salt: 'Doxycycline Hyclate IP 100mg',
        brand: null,
        strength: '100 mg',
        form: 'Capsule',
        route: 'Oral',
        unit: 'strip',
        pack: 10,
        cost: 32,
        ved: 'ESSENTIAL',
        cold: 0,
        minT: 15,
        maxT: 25,
        subGroup: 'DOX_100_CAP',
        meta: { weather_sensitive: 'RAINFALL_VECTOR', outbreak_sensitive: true, category: 'Antibiotic / Vector-Borne' },
      },
      {
        id: 'med_alu',
        code: 'MED-ALU-ACT',
        generic: 'Artemether-Lumefantrine',
        salt: 'Artemether 80mg + Lumefantrine 480mg',
        brand: null,
        strength: '80mg/480mg',
        form: 'Tablet',
        route: 'Oral',
        unit: 'course',
        pack: 6,
        cost: 115,
        ved: 'VITAL',
        cold: 0,
        minT: 15,
        maxT: 30,
        subGroup: 'ALU_ACT_80_480',
        meta: { weather_sensitive: 'RAINFALL_VECTOR', outbreak_sensitive: true, category: 'Antimalarial' },
      },
      {
        id: 'med_salbutamol',
        code: 'MED-SAL-INH',
        generic: 'Salbutamol Inhaler 100mcg',
        salt: 'Salbutamol Sulphate IP 100mcg',
        brand: null,
        strength: '100 mcg/puff',
        form: 'MDI Inhaler',
        route: 'Inhalation',
        unit: 'inhaler',
        pack: 1,
        cost: 135,
        ved: 'VITAL',
        cold: 0,
        minT: 15,
        maxT: 30,
        subGroup: 'SAL_100_MDI',
        meta: { weather_sensitive: 'AQI_RESPIRATORY', outbreak_sensitive: false, category: 'Respiratory' },
      },
      {
        id: 'med_cough',
        code: 'MED-CGH-SYR',
        generic: 'Dextromethorphan Cough Syrup',
        salt: 'Dextromethorphan Hydrobromide 10mg/5mL',
        brand: null,
        strength: '100 mL',
        form: 'Syrup',
        route: 'Oral',
        unit: 'bottle',
        pack: 1,
        cost: 55,
        ved: 'DESIRABLE',
        cold: 0,
        minT: 15,
        maxT: 25,
        subGroup: 'DEX_SYR_100ML',
        meta: { weather_sensitive: 'AQI_RESPIRATORY', outbreak_sensitive: false, category: 'Respiratory' },
      },
      {
        id: 'med_insulin',
        code: 'MED-INS-GLA',
        generic: 'Insulin Glargine 100IU/mL',
        salt: 'Insulin Glargine r-DNA 100 IU/mL',
        brand: null,
        strength: '100 IU/mL (3mL)',
        form: 'Injection Vial',
        route: 'Subcutaneous',
        unit: 'vial',
        pack: 1,
        cost: 480,
        ved: 'VITAL',
        cold: 1,
        minT: 2,
        maxT: 8,
        subGroup: 'INS_GLA_100',
        meta: { weather_sensitive: 'NONE', outbreak_sensitive: false, category: 'Endocrine / Cold-Chain' },
      },
      {
        id: 'med_tetanus',
        code: 'MED-TTV-05',
        generic: 'Tetanus Toxoid Vaccine',
        salt: 'Tetanus Toxoid Adsorbed 0.5mL',
        brand: null,
        strength: '0.5 mL (10-dose)',
        form: 'Vaccine Vial',
        route: 'Intramuscular',
        unit: 'vial',
        pack: 1,
        cost: 95,
        ved: 'VITAL',
        cold: 1,
        minT: 2,
        maxT: 8,
        subGroup: 'TT_VAC_05',
        meta: { weather_sensitive: 'NONE', outbreak_sensitive: false, category: 'Immunization / Cold-Chain' },
      },
      {
        id: 'med_oxytocin',
        code: 'MED-OXY-10',
        generic: 'Oxytocin Injection 10IU',
        salt: 'Oxytocin IP 10 IU/mL',
        brand: null,
        strength: '10 IU/mL',
        form: 'Ampoule',
        route: 'Intravenous/IM',
        unit: 'ampoule',
        pack: 1,
        cost: 42,
        ved: 'VITAL',
        cold: 1,
        minT: 2,
        maxT: 8,
        subGroup: 'OXY_10_AMP',
        meta: { weather_sensitive: 'NONE', outbreak_sensitive: false, category: 'Maternal Health / Cold-Chain' },
      },
    ];

    const insertMed = db.prepare(`
      INSERT INTO medicine_catalog (
        id, medicine_code, generic_name, generic_salt, brand_name, strength,
        dosage_form, route_of_administration, standard_unit, units_per_pack,
        unit_cost_inr, ved_tier, cold_chain_required, minimum_temperature,
        maximum_temperature, approved_substitution_group, metadata
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const m of medicines) {
      insertMed.run(
        m.id,
        m.code,
        m.generic,
        m.salt,
        m.brand,
        m.strength,
        m.form,
        m.route,
        m.unit,
        m.pack,
        m.cost,
        m.ved,
        m.cold,
        m.minT,
        m.maxT,
        m.subGroup,
        JSON.stringify(m.meta)
      );
    }

    // 4. Inventory Batches & 30-day Historical Dispensing Ledger
    // Carefully tuned so Scenarios A-G work deterministically out-of-the-box!
    interface StockSeed {
      facId: string;
      medId: string;
      dailyDemand: number; // generates realistic 7d & 30d DISPENSE transactions
      batches: Array<{
        id: string;
        batchNo: string;
        qty: number;
        reserved?: number;
        quarantined?: number;
        expDays: number;
        status?: 'ACTIVE' | 'QUARANTINED' | 'EXPIRED';
      }>;
    }

    const stockPlan: StockSeed[] = [
      // --- SCENARIO A: FEFO ORS Rescue (PHC Rampur critical, CHC Central has near-expiry + long-expiry batches) ---
      {
        facId: 'fac_phc_rampur',
        medId: 'med_ors',
        dailyDemand: 15,
        batches: [{ id: 'bat_rmp_ors_1', batchNo: 'ORS-2026-R1', qty: 45, expDays: 140 }], // 3.0 DOS -> RED
      },
      {
        facId: 'fac_chc_central',
        medId: 'med_ors',
        dailyDemand: 10,
        batches: [
          { id: 'bat_chc_ors_fefo', batchNo: 'ORS-2026-E1', qty: 210, expDays: 35 }, // FEFO target!
          { id: 'bat_chc_ors_long', batchNo: 'ORS-2027-L2', qty: 340, expDays: 245 },
          { id: 'bat_chc_ors_exp', batchNo: 'ORS-2025-X0', qty: 20, expDays: -12, status: 'EXPIRED' }, // Must be excluded!
        ],
      },
      // --- SCENARIO B: Donor Protection (SC Bhojpur is closest to PHC Rampur, 2.4km, holds 185 pkts, needs 228 protected) ---
      {
        facId: 'fac_sc_bhojpur',
        medId: 'med_ors',
        dailyDemand: 12,
        batches: [{ id: 'bat_bhj_ors_1', batchNo: 'ORS-2026-B1', qty: 185, expDays: 110 }], // 15.4 DOS (GREEN) but <19d protected!
      },

      // --- SCENARIO C: Cold-Chain Rejection (SC Devgarh needs Insulin Glargine, has NO verified cold storage) ---
      {
        facId: 'fac_sc_devgarh',
        medId: 'med_insulin',
        dailyDemand: 1.5,
        batches: [{ id: 'bat_dev_ins_1', batchNo: 'INS-2026-D1', qty: 2, expDays: 90 }], // 1.3 DOS -> RED, NO COLD STORAGE!
      },
      {
        facId: 'fac_chc_central',
        medId: 'med_insulin',
        dailyDemand: 2,
        batches: [{ id: 'bat_chc_ins_1', batchNo: 'INS-2026-C1', qty: 96, expDays: 85 }], // Surplus 58 vials
      },
      {
        facId: 'fac_phc_east',
        medId: 'med_insulin',
        dailyDemand: 2,
        batches: [{ id: 'bat_est_ins_1', batchNo: 'INS-2026-E2', qty: 14, expDays: 120 }], // 7.0 DOS -> AMBER (HAS verified cold storage!)
      },

      // --- SCENARIO D: Approved Generic Substitution (JAK Rampur short on Branded Mox-500; PHC East has generic Amox 500) ---
      {
        facId: 'fac_jak_rampur',
        medId: 'med_mox500',
        dailyDemand: 4,
        batches: [{ id: 'bat_jrm_mox_1', batchNo: 'MOX-2026-J1', qty: 10, expDays: 160 }], // 2.5 DOS -> RED
      },
      {
        facId: 'fac_phc_east',
        medId: 'med_amox500',
        dailyDemand: 6,
        batches: [
          { id: 'bat_est_amx_1', batchNo: 'AMX-2026-E1', qty: 280, expDays: 46 }, // Near-expiry eligible generic substitute!
        ],
      },
      {
        facId: 'fac_jak_bazaar',
        medId: 'med_amox500',
        dailyDemand: 8,
        batches: [{ id: 'bat_jbz_amx_1', batchNo: 'AMX-2026-B1', qty: 160, expDays: 180 }], // 20 DOS -> small surplus
      },

      // --- SCENARIO F: No Local Donor -> Central PO (PHC Kalyani critically short of VITAL Artemether-Lumefantrine) ---
      {
        facId: 'fac_phc_kalyani',
        medId: 'med_alu',
        dailyDemand: 8,
        batches: [{ id: 'bat_kal_alu_1', batchNo: 'ALU-2026-K1', qty: 19, expDays: 150 }], // 2.4 DOS -> RED, NO SAFE LOCAL DONOR
      },
      {
        facId: 'fac_chc_central',
        medId: 'med_alu',
        dailyDemand: 5,
        batches: [{ id: 'bat_chc_alu_1', batchNo: 'ALU-2026-C1', qty: 75, expDays: 190 }], // 15 DOS (<19d protected -> rejected!)
      },
      {
        facId: 'fac_chc_bharatpur',
        medId: 'med_alu',
        dailyDemand: 4,
        batches: [{ id: 'bat_bhr_alu_1', batchNo: 'ALU-2026-B1', qty: 58, expDays: 210 }], // 14.5 DOS (<19d protected -> rejected!)
      },

      // --- SCENARIO G: Stale Data Detection (SC Chandpur last synced 96h ago -> ALWAYS GREY) ---
      {
        facId: 'fac_sc_chandpur',
        medId: 'med_ors',
        dailyDemand: 6,
        batches: [{ id: 'bat_chd_ors_1', batchNo: 'ORS-2026-CH1', qty: 240, expDays: 170 }], // Looks abundant, MUST BE GREY!
      },
      {
        facId: 'fac_sc_chandpur',
        medId: 'med_pcm',
        dailyDemand: 10,
        batches: [{ id: 'bat_chd_pcm_1', batchNo: 'PCM-2026-CH1', qty: 220, expDays: 200 }],
      },

      // --- SCENARIO E: Monsoon Outbreak Cascade Candidates (GREEN at baseline ~14-16 DOS, drop to RED/AMBER under Heavy Rain + Medium Outbreak) ---
      {
        facId: 'fac_sc_mohanpur',
        medId: 'med_ors',
        dailyDemand: 8,
        batches: [{ id: 'bat_moh_ors_1', batchNo: 'ORS-2026-M1', qty: 120, expDays: 180 }], // 15.0 DOS baseline -> 6.0 DOS monsoon!
      },
      {
        facId: 'fac_sc_mohanpur',
        medId: 'med_doxy',
        dailyDemand: 5,
        batches: [{ id: 'bat_moh_dox_1', batchNo: 'DOX-2026-M1', qty: 78, expDays: 190 }], // 15.6 DOS baseline
      },
      {
        facId: 'fac_sc_haripur',
        medId: 'med_ors',
        dailyDemand: 7,
        batches: [{ id: 'bat_har_ors_1', batchNo: 'ORS-2026-H1', qty: 102, expDays: 165 }], // 14.6 DOS baseline, MONSOON_PRONE road!
      },
      {
        facId: 'fac_sc_haripur',
        medId: 'med_doxy',
        dailyDemand: 4,
        batches: [{ id: 'bat_har_dox_1', batchNo: 'DOX-2026-H1', qty: 58, expDays: 175 }], // 14.5 DOS baseline
      },
      {
        facId: 'fac_sc_pipariya',
        medId: 'med_ors',
        dailyDemand: 6,
        batches: [{ id: 'bat_pip_ors_1', batchNo: 'ORS-2026-P1', qty: 86, expDays: 160 }], // 14.3 DOS baseline, MONSOON_PRONE road!
      },
      {
        facId: 'fac_sc_sitapur',
        medId: 'med_doxy',
        dailyDemand: 5,
        batches: [{ id: 'bat_sit_dox_1', batchNo: 'DOX-2026-S1', qty: 74, expDays: 155 }], // 14.8 DOS baseline, MONSOON_PRONE road!
      },
      {
        facId: 'fac_sc_nawabganj',
        medId: 'med_ors',
        dailyDemand: 6,
        batches: [{ id: 'bat_naw_ors_1', batchNo: 'ORS-2026-N1', qty: 92, expDays: 145 }], // 15.3 DOS baseline
      },

      // --- Additional realistic district-wide inventory across all 15 facilities ---
      {
        facId: 'fac_phc_rampur',
        medId: 'med_pcm',
        dailyDemand: 18,
        batches: [{ id: 'bat_rmp_pcm_1', batchNo: 'PCM-2026-R2', qty: 320, expDays: 220 }],
      },
      {
        facId: 'fac_phc_rampur',
        medId: 'med_doxy',
        dailyDemand: 6,
        batches: [{ id: 'bat_rmp_dox_1', batchNo: 'DOX-2026-R1', qty: 48, expDays: 170 }], // 8.0 DOS -> AMBER
      },
      {
        facId: 'fac_chc_central',
        medId: 'med_pcm',
        dailyDemand: 22,
        batches: [
          { id: 'bat_chc_pcm_1', batchNo: 'PCM-2026-C1', qty: 680, expDays: 52 },
          { id: 'bat_chc_pcm_2', batchNo: 'PCM-2027-C2', qty: 420, expDays: 310 },
        ],
      },
      {
        facId: 'fac_chc_central',
        medId: 'med_doxy',
        dailyDemand: 6,
        batches: [
          { id: 'bat_chc_dox_1', batchNo: 'DOX-2026-C1', qty: 290, expDays: 42 }, // FEFO surplus for Doxycycline!
        ],
      },
      {
        facId: 'fac_chc_central',
        medId: 'med_tetanus',
        dailyDemand: 4,
        batches: [{ id: 'bat_chc_ttv_1', batchNo: 'TTV-2026-C1', qty: 160, expDays: 130 }],
      },
      {
        facId: 'fac_chc_central',
        medId: 'med_oxytocin',
        dailyDemand: 5,
        batches: [{ id: 'bat_chc_oxy_1', batchNo: 'OXY-2026-C1', qty: 180, expDays: 95 }],
      },
      {
        facId: 'fac_chc_bharatpur',
        medId: 'med_ors',
        dailyDemand: 8,
        batches: [
          { id: 'bat_bhr_ors_1', batchNo: 'ORS-2026-BH1', qty: 310, expDays: 55 }, // Safe surplus in south sector
        ],
      },
      {
        facId: 'fac_chc_bharatpur',
        medId: 'med_salbutamol',
        dailyDemand: 4,
        batches: [{ id: 'bat_bhr_sal_1', batchNo: 'SAL-2026-B1', qty: 26, expDays: 210 }], // 6.5 DOS -> AMBER
      },
      {
        facId: 'fac_chc_bharatpur',
        medId: 'med_pcm',
        dailyDemand: 14,
        batches: [{ id: 'bat_bhr_pcm_1', batchNo: 'PCM-2026-B1', qty: 440, expDays: 260 }],
      },
      {
        facId: 'fac_phc_east',
        medId: 'med_salbutamol',
        dailyDemand: 3,
        batches: [{ id: 'bat_est_sal_1', batchNo: 'SAL-2026-E1', qty: 125, expDays: 180 }], // Surplus Salbutamol
      },
      {
        facId: 'fac_phc_east',
        medId: 'med_azithro',
        dailyDemand: 6,
        batches: [{ id: 'bat_est_azm_1', batchNo: 'AZM-2026-E1', qty: 195, expDays: 140 }],
      },
      {
        facId: 'fac_phc_kalyani',
        medId: 'med_pcm',
        dailyDemand: 12,
        batches: [{ id: 'bat_kal_pcm_1', batchNo: 'PCM-2026-K1', qty: 260, expDays: 230 }],
      },
      {
        facId: 'fac_phc_kalyani',
        medId: 'med_tetanus',
        dailyDemand: 2.5,
        batches: [{ id: 'bat_kal_ttv_1', batchNo: 'TTV-2026-K1', qty: 62, expDays: 110 }],
      },
      {
        facId: 'fac_sc_devgarh',
        medId: 'med_pcm',
        dailyDemand: 8,
        batches: [{ id: 'bat_dev_pcm_1', batchNo: 'PCM-2026-D1', qty: 150, expDays: 205 }],
      },
      {
        facId: 'fac_sc_bhojpur',
        medId: 'med_azithro',
        dailyDemand: 3,
        batches: [{ id: 'bat_bhj_azm_1', batchNo: 'AZM-2026-B1', qty: 56, expDays: 160 }],
      },
      {
        facId: 'fac_sc_nawabganj',
        medId: 'med_pcm',
        dailyDemand: 9,
        batches: [{ id: 'bat_naw_pcm_1', batchNo: 'PCM-2026-N1', qty: 170, expDays: 185 }],
      },
      {
        facId: 'fac_sc_pipariya',
        medId: 'med_cough',
        dailyDemand: 3,
        batches: [{ id: 'bat_pip_cgh_1', batchNo: 'CGH-2026-P1', qty: 48, expDays: 175 }],
      },
      {
        facId: 'fac_sc_sitapur',
        medId: 'med_pcm',
        dailyDemand: 7,
        batches: [{ id: 'bat_sit_pcm_1', batchNo: 'PCM-2026-S1', qty: 135, expDays: 195 }],
      },
      {
        facId: 'fac_jak_bazaar',
        medId: 'med_salbutamol',
        dailyDemand: 3,
        batches: [{ id: 'bat_jbz_sal_1', batchNo: 'SAL-2026-J1', qty: 130, expDays: 50 }], // Near-expiry eligible Salbutamol!
      },
      {
        facId: 'fac_jak_bazaar',
        medId: 'med_cough',
        dailyDemand: 4,
        batches: [{ id: 'bat_jbz_cgh_1', batchNo: 'CGH-2026-J1', qty: 140, expDays: 140 }],
      },
      {
        facId: 'fac_jak_rampur',
        medId: 'med_pcm',
        dailyDemand: 10,
        batches: [{ id: 'bat_jrm_pcm_1', batchNo: 'PCM-2026-J1', qty: 210, expDays: 240 }],
      },
    ];

    const insertBatch = db.prepare(`
      INSERT INTO inventory_batches (
        id, medicine_id, facility_id, batch_no, quantity_on_hand, quantity_reserved,
        quantity_quarantined, expiry_date, manufacturing_date, received_at,
        storage_status, metadata, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertTxn = db.prepare(`
      INSERT INTO inventory_transactions (
        id, facility_id, medicine_id, batch_id, transaction_type, quantity, unit,
        idempotency_key, source_submission_id, reference_order_id, performed_by,
        approved_by, transaction_timestamp, metadata
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const medUnitMap = new Map(medicines.map((m) => [m.id, m.unit]));
    let txnCounter = 1;

    for (const item of stockPlan) {
      const unit = medUnitMap.get(item.medId) || 'unit';
      for (const b of item.batches) {
        insertBatch.run(
          b.id,
          item.medId,
          item.facId,
          b.batchNo,
          b.qty,
          b.reserved ?? 0,
          b.quarantined ?? 0,
          addDaysDateOnly(now, b.expDays),
          addDaysDateOnly(now, b.expDays - 365),
          addDays(now, -25),
          b.status ?? 'ACTIVE',
          JSON.stringify({ seeded: true }),
          addDays(now, -25),
          nowIso
        );
      }

      // Generate genuine 30-day DISPENSE history in inventory_transactions
      // Daily entries for days 1..14 (smooth historical trend chart) + 4 buckets for days 15..30
      const activeBatchId = item.batches[0].id;
      const weeklyTotal = Math.max(1, Math.round(item.dailyDemand * 7));
      const days8To14Total = Math.max(1, Math.round(item.dailyDemand * 7));
      const prior16DaysTotal = Math.max(1, Math.round(item.dailyDemand * 16));

      // Recent 7 days (days 1..7)
      let rem7 = weeklyTotal;
      for (let d = 1; d <= 7; d++) {
        const share = d === 7 ? rem7 : Math.max(1, Math.round(rem7 / (8 - d)));
        if (share <= 0) continue;
        rem7 -= share;
        insertTxn.run(
          `txn_seed_${txnCounter++}`,
          item.facId,
          item.medId,
          activeBatchId,
          'DISPENSE',
          share,
          unit,
          `seed_disp_${item.facId}_${item.medId}_d${d}`,
          null,
          null,
          'Facility Operator',
          'Facility Operator',
          addDays(now, -d),
          JSON.stringify({ seeded: true, window: '7d' })
        );
      }

      // Days 8..14 (daily so 14-day historical chart is smooth & realistic)
      let rem8to14 = days8To14Total;
      for (let d = 8; d <= 14; d++) {
        const share = d === 14 ? rem8to14 : Math.max(1, Math.round(rem8to14 / (15 - d)));
        if (share <= 0) continue;
        rem8to14 -= share;
        insertTxn.run(
          `txn_seed_${txnCounter++}`,
          item.facId,
          item.medId,
          activeBatchId,
          'DISPENSE',
          share,
          unit,
          `seed_disp_${item.facId}_${item.medId}_d${d}`,
          null,
          null,
          'Facility Operator',
          'Facility Operator',
          addDays(now, -d),
          JSON.stringify({ seeded: true, window: '14d' })
        );
      }

      // Days 15..30
      let rem16 = prior16DaysTotal;
      const offsets = [17, 21, 25, 29];
      for (let i = 0; i < offsets.length; i++) {
        const share = i === offsets.length - 1 ? rem16 : Math.max(1, Math.round(rem16 / (offsets.length - i)));
        if (share <= 0) continue;
        rem16 -= share;
        insertTxn.run(
          `txn_seed_${txnCounter++}`,
          item.facId,
          item.medId,
          activeBatchId,
          'DISPENSE',
          share,
          unit,
          `seed_disp_${item.facId}_${item.medId}_p${offsets[i]}`,
          null,
          null,
          'Facility Operator',
          'Facility Operator',
          addDays(now, -offsets[i]),
          JSON.stringify({ seeded: true, window: '30d' })
        );
      }
    }

    // 5. Weather observations for all facilities (baseline deterministic)
    const insertWeather = db.prepare(`
      INSERT INTO weather_observations (
        id, facility_id, observation_timestamp, rainfall, humidity, temperature, aqi, data_provider, metadata
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const f of facilities) {
      insertWeather.run(
        `wx_${f.id}`,
        f.id,
        minusHours(now, 1),
        4.2,
        64,
        29.4,
        92,
        'Deterministic Baseline (Open-Meteo Ready)',
        JSON.stringify({ condition: 'Partly Cloudy · Normal Pre-Monsoon' })
      );
    }

    // 6. Seed 2 historical CLOSED lateral transfers (demonstrating real ledger-backed impact savings)
    const insertTransfer = db.prepare(`
      INSERT INTO transfer_orders (
        id, transfer_code, source_facility_id, destination_facility_id, medicine_id, batch_id,
        proposed_quantity, approved_quantity, dispatched_quantity, received_quantity,
        estimated_road_distance, estimated_travel_time, priority, status,
        proposed_at, approved_by, dispatched_at, received_at, metadata
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertTransfer.run(
      'trf_hist_001',
      'TRF-SN-2026-001',
      'fac_chc_central',
      'fac_sc_nawabganj',
      'med_pcm',
      'bat_chc_pcm_1',
      120,
      120,
      120,
      120,
      6.1,
      0.55,
      'HIGH',
      'CLOSED',
      addDays(now, -4),
      'Dr. Arvind Saxena (DMO)',
      addDays(now, -4),
      addDays(now, -4),
      JSON.stringify({
        is_substitution: false,
        explanation: 'FEFO rescue prevented Paracetamol stockout at SC Nawabganj using near-expiry CHC batch.',
        fefo_note: 'Batch PCM-2026-C1 prioritized (52d expiry)',
        expiry_wastage_saved_inr: 1440,
        estimated_value_inr: 1440,
        actual_fulfillment_hours: 2.1,
      })
    );

    insertTransfer.run(
      'trf_hist_002',
      'TRF-SN-2026-002',
      'fac_chc_central',
      'fac_phc_kalyani',
      'med_tetanus',
      'bat_chc_ttv_1',
      35,
      35,
      35,
      35,
      7.3,
      0.7,
      'CRITICAL',
      'CLOSED',
      addDays(now, -2),
      'Dr. Arvind Saxena (DMO)',
      addDays(now, -2),
      addDays(now, -2),
      JSON.stringify({
        is_substitution: false,
        explanation: 'Cold-chain verified Tetanus Toxoid Vaccine lateral transfer to PHC Kalyani (2°C–8°C carrier).',
        fefo_note: 'Batch TTV-2026-C1 cold-chain verified',
        expiry_wastage_saved_inr: 3325,
        estimated_value_inr: 3325,
        actual_fulfillment_hours: 2.6,
      })
    );

    // 7. Seed 1 initial pending low-confidence submission in the AI review queue
    db.prepare(`
      INSERT INTO data_submissions (
        id, facility_id, source_type, raw_payload_reference, extracted_payload,
        confidence, verification_status, captured_at, synced_at,
        gps_latitude, gps_longitude, gps_accuracy, verified_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'sub_seed_001',
      'fac_phc_rampur',
      'WHATSAPP_TEXT',
      'Subah lagbhag 18-20 patte dawai bante the shayad amox',
      JSON.stringify({
        parser_engine: 'DETERMINISTIC_FALLBACK',
        language_detected: 'Hinglish',
        idempotency_key: 'seed-sub-001',
        items: [
          {
            medicine_raw: 'amox',
            matched_medicine_id: 'med_amox500',
            matched_medicine_name: 'Amoxicillin 500mg (Generic)',
            quantity: 19,
            unit: 'strip',
            action: 'DISPENSE',
            batch_no: null,
            expiry_date: null,
            facility_name_mentioned: 'PHC Rampur',
            matched_facility_id: 'fac_phc_rampur',
            field_confidence: {
              medicine: 0.62,
              quantity: 0.58,
              unit: 0.85,
              action: 0.86,
              facility: 0.9,
              batch_no: 0.4,
            },
            warnings: [
              'Ambiguous quantity range ("18-20") requires pharmacist verification.',
              'Uncertain medicine phrasing ("shayad amox") — confidence below 0.80 threshold.',
            ],
          },
        ],
      }),
      0.61,
      'NEEDS_REVIEW',
      minusHours(now, 3),
      minusHours(now, 3),
      26.8681,
      80.9122,
      14.5,
      null,
      minusHours(now, 3)
    );

    // 8. Seed initial append-only audit logs
    const insertAudit = db.prepare(`
      INSERT INTO audit_logs (
        id, actor, role, action, entity_type, entity_id, previous_value, new_value, timestamp, reason, metadata
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertAudit.run(
      'aud_seed_001',
      'Dr. Arvind Saxena (DMO)',
      'DMO',
      'TRANSFER_CLOSED',
      'transfer_order',
      'trf_hist_001',
      JSON.stringify({ status: 'RECEIVED' }),
      JSON.stringify({ status: 'CLOSED', received_quantity: 120 }),
      addDays(now, -4),
      'SC Nawabganj confirmed receipt of 120 strips Paracetamol (Batch PCM-2026-C1)',
      JSON.stringify({ transfer_code: 'TRF-SN-2026-001' })
    );

    insertAudit.run(
      'aud_seed_002',
      'Dr. Arvind Saxena (DMO)',
      'DMO',
      'TRANSFER_CLOSED',
      'transfer_order',
      'trf_hist_002',
      JSON.stringify({ status: 'RECEIVED' }),
      JSON.stringify({ status: 'CLOSED', received_quantity: 35 }),
      addDays(now, -2),
      'Cold-chain carrier log verified 4.2°C on arrival at PHC Kalyani',
      JSON.stringify({ transfer_code: 'TRF-SN-2026-002' })
    );

    insertAudit.run(
      'aud_seed_003',
      'District Administrator',
      'DISTRICT_ADMIN',
      'POLICY_INITIALIZED',
      'policy_settings',
      'global_policy',
      null,
      JSON.stringify({
        donorProtectionHorizonDays: 14,
        warningHorizonDays: 10,
        freshnessThresholdHours: 48,
        aiConfidenceThreshold: 0.8,
      }),
      addDays(now, -1),
      'Suryanagar District baseline governance rules activated',
      JSON.stringify({ district: 'Suryanagar' })
    );

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
