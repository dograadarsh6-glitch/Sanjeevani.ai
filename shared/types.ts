export type UserRole =
  | 'PHC_OPERATOR'
  | 'DMO'
  | 'WAREHOUSE_MANAGER'
  | 'DISTRICT_ADMIN';

export type FacilityType = 'PHC' | 'SC' | 'CHC' | 'JAN_AUSHADHI';
export type RoadAccessibility = 'ALL_WEATHER' | 'RURAL_FAIR' | 'MONSOON_PRONE' | 'BLOCKED';
export type VedTier = 'VITAL' | 'ESSENTIAL' | 'DESIRABLE';
export type RiskStatus = 'GREEN' | 'AMBER' | 'RED' | 'GREY';

export type TransactionType =
  | 'RECEIPT'
  | 'DISPENSE'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  | 'ADJUSTMENT'
  | 'EXPIRED'
  | 'DAMAGED'
  | 'QUARANTINED'
  | 'RELEASED_FROM_QUARANTINE';

export type TransferStatus =
  | 'PROPOSED'
  | 'APPROVED'
  | 'RESERVED'
  | 'DISPATCHED'
  | 'RECEIVED'
  | 'CLOSED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'DELIVERY_EXCEPTION';

export type PurchaseOrderStatus =
  | 'PROPOSED'
  | 'APPROVED'
  | 'DISPATCHED'
  | 'DELIVERED'
  | 'REJECTED';

export type VerificationStatus =
  | 'AUTO_VALIDATED'
  | 'NEEDS_REVIEW'
  | 'APPROVED_POSTED'
  | 'REJECTED'
  | 'DUPLICATE_BLOCKED';

export type WeatherScenario = 'NORMAL' | 'MODERATE' | 'HEAVY' | 'EXTREME';
export type OutbreakScenario = 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH';
export type LogisticsScenario =
  | 'NORMAL'
  | 'RURAL_DISRUPTION'
  | 'MONSOON_BLOCKAGE'
  | 'CENTRAL_WAREHOUSE_DELAY';

export interface SimulationParams {
  weather: WeatherScenario;
  outbreak: OutbreakScenario;
  logistics: LogisticsScenario;
}

export interface PolicySettings {
  weight7d: number;
  weight30d: number;
  warningHorizonDays: number;
  donorProtectionHorizonDays: number;
  donorSafetyStockDays: number;
  recipientSafetyStockDays: number;
  defaultReplenishmentLeadDays: number;
  maxRedistributionRadiusKm: number;
  expiryBufferDays: number;
  freshnessThresholdHours: number;
  aiConfidenceThreshold: number;
  rainfallMultiplierModerate: number;
  rainfallMultiplierHeavy: number;
  rainfallMultiplierExtreme: number;
  outbreakMultiplierLow: number;
  outbreakMultiplierMedium: number;
  outbreakMultiplierHigh: number;
  aqiRespiratoryMultiplier: number;
}

export interface Facility {
  id: string;
  facility_code: string;
  facility_name: string;
  facility_type: FacilityType;
  district: string;
  state: string;
  latitude: number;
  longitude: number;
  address: string;
  has_cold_storage: boolean;
  has_refrigerated_storage: boolean;
  cold_storage_verified_at: string | null;
  road_accessibility: RoadAccessibility;
  next_expected_replenishment_date: string;
  last_synced_at: string;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface Medicine {
  id: string;
  medicine_code: string;
  generic_name: string;
  generic_salt: string;
  brand_name: string | null;
  strength: string;
  dosage_form: string;
  route_of_administration: string;
  standard_unit: string;
  units_per_pack: number;
  unit_cost_inr: number;
  ved_tier: VedTier;
  cold_chain_required: boolean;
  minimum_temperature: number | null;
  maximum_temperature: number | null;
  approved_substitution_group: string | null;
  metadata: {
    weather_sensitive?: 'RAINFALL_VECTOR' | 'AQI_RESPIRATORY' | 'NONE';
    outbreak_sensitive?: boolean;
    category?: string;
    [key: string]: unknown;
  };
}

export interface InventoryBatch {
  id: string;
  medicine_id: string;
  facility_id: string;
  batch_no: string;
  quantity_on_hand: number;
  quantity_reserved: number;
  quantity_quarantined: number;
  expiry_date: string;
  manufacturing_date: string;
  received_at: string;
  storage_status: 'ACTIVE' | 'QUARANTINED' | 'EXPIRED' | 'DEPLETED';
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface InventoryTransaction {
  id: string;
  facility_id: string;
  medicine_id: string;
  batch_id: string | null;
  transaction_type: TransactionType;
  quantity: number;
  unit: string;
  idempotency_key: string;
  source_submission_id: string | null;
  reference_order_id: string | null;
  performed_by: string;
  approved_by: string | null;
  transaction_timestamp: string;
  metadata: Record<string, unknown>;
}

export interface WeatherObservation {
  id: string;
  facility_id: string;
  observation_timestamp: string;
  rainfall: number;
  humidity: number;
  temperature: number;
  aqi: number;
  data_provider: string;
  metadata: Record<string, unknown>;
}

export interface ForecastItem {
  facility_id: string;
  facility_code: string;
  facility_name: string;
  facility_type: FacilityType;
  medicine_id: string;
  medicine_code: string;
  medicine_name: string;
  generic_salt: string;
  ved_tier: VedTier;
  standard_unit: string;
  unit_cost_inr: number;
  cold_chain_required: boolean;
  available_quantity: number;
  reserved_quantity: number;
  quarantined_quantity: number;
  expired_quantity: number;
  near_expiry_quantity: number;
  near_expiry_value_inr: number;
  average_7d: number;
  average_30d: number;
  weighted_daily_demand: number;
  weather_multiplier: number;
  seasonality_multiplier: number;
  outbreak_multiplier: number;
  forecast_daily_demand: number;
  lower_demand_estimate: number;
  upper_demand_estimate: number;
  days_of_stock: number | null;
  projected_stockout_date: string | null;
  replenishment_lead_days: number;
  reorder_point: number;
  stock_deficit: number;
  risk_status: RiskStatus;
  risk_reason: string;
  is_stale: boolean;
  hours_since_sync: number;
}

export interface RejectedCandidate {
  recipient_facility_id: string;
  recipient_facility_name: string;
  medicine_id: string;
  medicine_name: string;
  candidate_facility_id: string;
  candidate_facility_name: string;
  distance_km: number;
  rejection_stage:
    | 'STALE_DATA'
    | 'DISTANCE_LIMIT'
    | 'ROUTE_BLOCKED'
    | 'DONOR_PROTECTION'
    | 'MEDICINE_INCOMPATIBLE'
    | 'COLD_CHAIN_VIOLATION'
    | 'EXPIRY_NOT_CONSUMABLE'
    | 'NO_ELIGIBLE_BATCH';
  explanation: string;
  metrics?: Record<string, number | string | boolean>;
}

export interface TransferRecommendation {
  id: string;
  source_facility_id: string;
  source_facility_name: string;
  source_lat: number;
  source_lng: number;
  destination_facility_id: string;
  destination_facility_name: string;
  destination_lat: number;
  destination_lng: number;
  medicine_id: string;
  medicine_name: string;
  source_medicine_id: string;
  source_medicine_name: string;
  is_substitution: boolean;
  requires_dmo_clinical_approval: boolean;
  substitution_group: string | null;
  batch_id: string;
  batch_no: string;
  batch_expiry_date: string;
  days_until_expiry: number;
  recommended_quantity: number;
  unit: string;
  estimated_value_inr: number;
  expiry_wastage_saved_inr: number;
  distance_km: number;
  estimated_travel_time_hours: number;
  ved_tier: VedTier;
  priority: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  score: number;
  donor_dos_before: number | null;
  donor_dos_after: number | null;
  recipient_dos_before: number | null;
  recipient_dos_after: number | null;
  explanation: string;
  fefo_note: string;
  cold_chain_verified: boolean;
  rejected_alternatives: RejectedCandidate[];
}

export interface TransferOrder {
  id: string;
  transfer_code: string;
  source_facility_id: string;
  source_facility_name?: string;
  destination_facility_id: string;
  destination_facility_name?: string;
  medicine_id: string;
  medicine_name?: string;
  batch_id: string;
  batch_no?: string;
  batch_expiry_date?: string;
  proposed_quantity: number;
  approved_quantity: number | null;
  dispatched_quantity: number | null;
  received_quantity: number | null;
  estimated_road_distance: number;
  estimated_travel_time: number;
  priority: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  status: TransferStatus;
  proposed_at: string;
  approved_by: string | null;
  dispatched_at: string | null;
  received_at: string | null;
  metadata: {
    is_substitution?: boolean;
    source_medicine_id?: string;
    source_medicine_name?: string;
    requires_dmo_clinical_approval?: boolean;
    explanation?: string;
    fefo_note?: string;
    expiry_wastage_saved_inr?: number;
    estimated_value_inr?: number;
    rejection_reason?: string;
    [key: string]: unknown;
  };
}

export interface PurchaseOrder {
  id: string;
  purchase_order_code: string;
  facility_id: string;
  facility_name?: string;
  medicine_id: string;
  medicine_name?: string;
  ved_tier?: VedTier;
  requested_quantity: number;
  priority: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  reason: string;
  expected_delivery_date: string;
  status: PurchaseOrderStatus;
  approved_by: string | null;
  metadata: {
    unit?: string;
    estimated_cost_inr?: number;
    rejected_local_donors?: number;
    cold_chain_blocked?: boolean;
    [key: string]: unknown;
  };
  created_at: string;
}

export interface ExtractedLineItem {
  medicine_raw: string;
  matched_medicine_id: string | null;
  matched_medicine_name: string | null;
  quantity: number | null;
  unit: string | null;
  action: TransactionType | null;
  batch_no: string | null;
  expiry_date: string | null;
  facility_name_mentioned: string | null;
  matched_facility_id: string | null;
  field_confidence: {
    medicine: number;
    quantity: number;
    unit: number;
    action: number;
    facility: number;
    batch_no: number;
  };
  warnings: string[];
}

export interface DataSubmission {
  id: string;
  facility_id: string;
  facility_name?: string;
  source_type: 'WHATSAPP_TEXT' | 'IMAGE_REGISTER' | 'AUDIO_VOICE' | 'MANUAL_FORM';
  raw_payload_reference: string;
  extracted_payload: {
    parser_engine: 'GEMINI_AI' | 'DETERMINISTIC_FALLBACK' | 'MANUAL_ENTRY';
    model_name?: string;
    fallback_reason?: string;
    language_detected: string;
    items: ExtractedLineItem[];
    idempotency_key: string;
    notes?: string;
  };
  confidence: number;
  verification_status: VerificationStatus;
  captured_at: string;
  synced_at: string;
  gps_latitude: number | null;
  gps_longitude: number | null;
  gps_accuracy: number | null;
  verified_by: string | null;
  created_at: string;
}

export interface AuditLog {
  id: string;
  actor: string;
  role: UserRole;
  action: string;
  entity_type: string;
  entity_id: string;
  previous_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  timestamp: string;
  reason: string | null;
  metadata: Record<string, unknown>;
}

export interface FacilitySummary extends Facility {
  overall_risk: RiskStatus;
  is_stale: boolean;
  hours_since_sync: number;
  critical_sku_count: number;
  warning_sku_count: number;
  safe_sku_count: number;
  total_available_units: number;
  near_expiry_value_inr: number;
  lowest_dos: number | null;
  lowest_dos_medicine: string | null;
  latest_weather: WeatherObservation | null;
}

export interface DashboardSummary {
  persistence_mode: string;
  weather_provider_mode: string;
  active_scenario: SimulationParams;
  impact_metrics: {
    stockouts_prevented: number;
    expiry_wastage_saved_inr: number;
    avg_lateral_fulfillment_hours: number;
    avg_central_warehouse_days: number;
    fulfillment_time_saved_label: string;
  };
  operational_kpis: {
    total_facilities: number;
    active_skus: number;
    safe_facilities: number;
    amber_facilities: number;
    red_facilities: number;
    stale_facilities: number;
    pending_transfer_proposals: number;
    active_transfer_orders: number;
    pending_purchase_orders: number;
    expiry_exposure_inr: number;
  };
  facilities: FacilitySummary[];
  recommendations: TransferRecommendation[];
  rejected_candidates: RejectedCandidate[];
  alerts: Array<{
    id: string;
    severity: 'RED' | 'AMBER' | 'GREY';
    category: 'STOCKOUT' | 'COLD_CHAIN' | 'STALE_DATA' | 'SUBSTITUTION' | 'EXPIRY';
    facility_id: string;
    facility_name: string;
    medicine_name: string | null;
    title: string;
    detail: string;
    dos: number | null;
  }>;
}

export interface SimulationComparison {
  scenario: SimulationParams;
  before: {
    safe_facilities: number;
    amber_facilities: number;
    red_facilities: number;
    stale_facilities: number;
    recommended_transfers: number;
    fallback_pos: number;
    expiry_wastage_saved_inr: number;
  };
  after: {
    safe_facilities: number;
    amber_facilities: number;
    red_facilities: number;
    stale_facilities: number;
    recommended_transfers: number;
    fallback_pos: number;
    expiry_wastage_saved_inr: number;
  };
  facility_deltas: Array<{
    facility_id: string;
    facility_name: string;
    facility_type: FacilityType;
    medicine_name: string;
    ved_tier: VedTier;
    before_dos: number | null;
    after_dos: number | null;
    before_risk: RiskStatus;
    after_risk: RiskStatus;
    demand_multiplier_after: number;
    action_triggered: string;
  }>;
  recommendations: TransferRecommendation[];
  rejected_candidates: RejectedCandidate[];
  generated_pos: PurchaseOrder[];
}
