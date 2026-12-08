import type {
  AuditLog,
  DataSubmission,
  Facility,
  InventoryBatch,
  InventoryTransaction,
  Medicine,
  PolicySettings,
  PurchaseOrder,
  PurchaseOrderStatus,
  TransferOrder,
  TransferStatus,
  UserRole,
  WeatherObservation,
} from '../../shared/types.ts';
import { DEFAULT_POLICY_SETTINGS, getDb, parseJsonSafe } from '../db/database.ts';

type DbRow = Record<string, unknown>;

function mapFacilityRow(r: DbRow): Facility {
  return {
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
  };
}

function mapMedicineRow(r: DbRow): Medicine {
  return {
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
    approved_substitution_group: r.approved_substitution_group
      ? String(r.approved_substitution_group)
      : null,
    metadata: parseJsonSafe<Medicine['metadata']>(r.metadata, {}),
  };
}

function mapBatchRow(r: DbRow): InventoryBatch {
  return {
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
  };
}

function mapTransactionRow(r: DbRow): InventoryTransaction {
  return {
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
  };
}

function mapTransferRow(r: DbRow): TransferOrder {
  return {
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
  };
}

function mapPurchaseOrderRow(r: DbRow): PurchaseOrder {
  return {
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
  };
}

function mapSubmissionRow(r: DbRow): DataSubmission {
  return {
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
  };
}

const TRANSFER_SELECT_JOIN = `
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
`;

const PO_SELECT_JOIN = `
  SELECT p.*,
    f.facility_name AS facility_name,
    m.generic_name AS medicine_name,
    m.ved_tier AS ved_tier
  FROM purchase_orders p
  JOIN facilities f ON f.id = p.facility_id
  JOIN medicine_catalog m ON m.id = p.medicine_id
`;

const SUBMISSION_SELECT_JOIN = `
  SELECT s.*, f.facility_name AS facility_name
  FROM data_submissions s
  JOIN facilities f ON f.id = s.facility_id
`;

/**
 * Parameterized repository layer isolating SQL queries from business services.
 * Eliminates N+1 and full-table scans via targeted single-row JOIN lookups and indexed queries.
 */
export const inventoryRepository = {
  getPolicySettings(): PolicySettings {
    const db = getDb();
    const row = db
      .prepare(`SELECT value FROM policy_settings WHERE key = 'global_policy'`)
      .get() as { value: string } | undefined;
    if (!row) return { ...DEFAULT_POLICY_SETTINGS };
    return {
      ...DEFAULT_POLICY_SETTINGS,
      ...parseJsonSafe<Partial<PolicySettings>>(row.value, {}),
    };
  },

  savePolicySettings(next: PolicySettings, actor: string, nowIso: string): void {
    const db = getDb();
    db.prepare(
      `INSERT INTO policy_settings (key, value, updated_by, updated_at)
       VALUES ('global_policy', ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    ).run(JSON.stringify(next), actor, nowIso);
  },

  listFacilities(): Facility[] {
    const db = getDb();
    const rows = db.prepare(`SELECT * FROM facilities ORDER BY facility_code ASC`).all() as DbRow[];
    return rows.map(mapFacilityRow);
  },

  findFacilityById(facilityId: string): Facility | null {
    const db = getDb();
    const row = db.prepare(`SELECT * FROM facilities WHERE id = ?`).get(facilityId) as DbRow | undefined;
    return row ? mapFacilityRow(row) : null;
  },

  listMedicines(): Medicine[] {
    const db = getDb();
    const rows = db
      .prepare(`SELECT * FROM medicine_catalog ORDER BY ved_tier DESC, generic_name ASC`)
      .all() as DbRow[];
    return rows.map(mapMedicineRow);
  },

  findMedicineById(medicineId: string): Medicine | null {
    const db = getDb();
    const row = db.prepare(`SELECT * FROM medicine_catalog WHERE id = ?`).get(medicineId) as DbRow | undefined;
    return row ? mapMedicineRow(row) : null;
  },

  listBatches(facilityId?: string, medicineId?: string): InventoryBatch[] {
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
    const rows = db.prepare(sql).all(...args) as DbRow[];
    return rows.map(mapBatchRow);
  },

  findBatchById(batchId: string): InventoryBatch | null {
    const db = getDb();
    const row = db.prepare(`SELECT * FROM inventory_batches WHERE id = ?`).get(batchId) as DbRow | undefined;
    return row ? mapBatchRow(row) : null;
  },

  /** Returns active available stock totals grouped by (facility_id, medicine_id) in one query. */
  getAvailableStockByFacilityMedicine(): Map<string, number> {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT facility_id, medicine_id,
                SUM(MAX(0, quantity_on_hand - quantity_reserved - quantity_quarantined)) AS avail
         FROM inventory_batches
         WHERE storage_status = 'ACTIVE'
         GROUP BY facility_id, medicine_id`
      )
      .all() as Array<{ facility_id: string; medicine_id: string; avail: number }>;
    const map = new Map<string, number>();
    for (const r of rows) {
      map.set(`${r.facility_id}::${r.medicine_id}`, Number(r.avail ?? 0));
    }
    return map;
  },

  listTransactions(limit = 2000): InventoryTransaction[] {
    const db = getDb();
    const rows = db
      .prepare(`SELECT * FROM inventory_transactions ORDER BY transaction_timestamp DESC LIMIT ?`)
      .all(limit) as DbRow[];
    return rows.map(mapTransactionRow);
  },

  /** Targeted indexed query for a single facility+medicine dispensing series. */
  listDispenseTransactionsForSku(facilityId: string, medicineId: string, sinceIso: string): InventoryTransaction[] {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT * FROM inventory_transactions
         WHERE facility_id = ? AND medicine_id = ? AND transaction_type = 'DISPENSE' AND transaction_timestamp >= ?
         ORDER BY transaction_timestamp ASC`
      )
      .all(facilityId, medicineId, sinceIso) as DbRow[];
    return rows.map(mapTransactionRow);
  },

  listWeatherByFacility(): Map<string, WeatherObservation> {
    const db = getDb();
    const rows = db
      .prepare(`SELECT * FROM weather_observations ORDER BY observation_timestamp DESC`)
      .all() as DbRow[];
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
  },

  listTransferOrders(): TransferOrder[] {
    const db = getDb();
    const rows = db
      .prepare(`${TRANSFER_SELECT_JOIN} ORDER BY t.proposed_at DESC`)
      .all() as DbRow[];
    return rows.map(mapTransferRow);
  },

  findTransferOrderById(transferId: string): TransferOrder | null {
    const db = getDb();
    const row = db
      .prepare(`${TRANSFER_SELECT_JOIN} WHERE t.id = ?`)
      .get(transferId) as DbRow | undefined;
    return row ? mapTransferRow(row) : null;
  },

  listPurchaseOrders(): PurchaseOrder[] {
    const db = getDb();
    const rows = db
      .prepare(`${PO_SELECT_JOIN} ORDER BY p.created_at DESC`)
      .all() as DbRow[];
    return rows.map(mapPurchaseOrderRow);
  },

  findPurchaseOrderById(poId: string): PurchaseOrder | null {
    const db = getDb();
    const row = db
      .prepare(`${PO_SELECT_JOIN} WHERE p.id = ?`)
      .get(poId) as DbRow | undefined;
    return row ? mapPurchaseOrderRow(row) : null;
  },

  listDataSubmissions(limit = 60): DataSubmission[] {
    const db = getDb();
    const rows = db
      .prepare(`${SUBMISSION_SELECT_JOIN} ORDER BY s.created_at DESC LIMIT ?`)
      .all(limit) as DbRow[];
    return rows.map(mapSubmissionRow);
  },

  findSubmissionById(submissionId: string): DataSubmission | null {
    const db = getDb();
    const row = db
      .prepare(`${SUBMISSION_SELECT_JOIN} WHERE s.id = ?`)
      .get(submissionId) as DbRow | undefined;
    return row ? mapSubmissionRow(row) : null;
  },

  /** Exact parameterized JSON-extract lookup preventing LIKE wildcard matching. */
  findSubmissionByIdempotencyKey(idempotencyKey: string): DataSubmission | null {
    const db = getDb();
    const row = db
      .prepare(
        `${SUBMISSION_SELECT_JOIN} WHERE json_extract(s.extracted_payload, '$.idempotency_key') = ? LIMIT 1`
      )
      .get(idempotencyKey) as DbRow | undefined;
    return row ? mapSubmissionRow(row) : null;
  },

  listAuditLogs(limit = 120): AuditLog[] {
    const db = getDb();
    const rows = db
      .prepare(`SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?`)
      .all(limit) as DbRow[];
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
  },
};
