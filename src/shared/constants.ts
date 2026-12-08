import type { PolicySettings, SimulationParams, UserRole, VedTier } from '../../shared/types.ts';

/**
 * Default Suryanagar District inventory governance and forecasting thresholds.
 * Centralized so backend engines, API validators, and UI defaults remain strictly aligned.
 */
export const DEFAULT_POLICY_SETTINGS: PolicySettings = {
  weight7d: 0.6,
  weight30d: 0.4,
  warningHorizonDays: 10,
  donorProtectionHorizonDays: 14,
  donorSafetyStockDays: 5,
  recipientSafetyStockDays: 4,
  defaultReplenishmentLeadDays: 9,
  maxRedistributionRadiusKm: 25,
  expiryBufferDays: 7,
  freshnessThresholdHours: 48,
  aiConfidenceThreshold: 0.8,
  rainfallMultiplierModerate: 1.25,
  rainfallMultiplierHeavy: 1.6,
  rainfallMultiplierExtreme: 2.0,
  outbreakMultiplierLow: 1.25,
  outbreakMultiplierMedium: 1.55,
  outbreakMultiplierHigh: 2.1,
  aqiRespiratoryMultiplier: 1.45,
};

/** Baseline normal-operations scenario for before/after comparisons. */
export const BASELINE_SCENARIO: SimulationParams = {
  weather: 'NORMAL',
  outbreak: 'NONE',
  logistics: 'NORMAL',
};

/** VED priority weights (Vital > Essential > Desirable). */
export const VED_PRIORITY_WEIGHT: Record<VedTier, number> = {
  VITAL: 3,
  ESSENTIAL: 2,
  DESIRABLE: 1,
};

/** Forecasting engine thresholds and numeric constants. */
export const FORECAST_CONSTANTS = {
  MS_PER_DAY: 86_400_000,
  MS_PER_HOUR: 3_600_000,
  NEAR_EXPIRY_WINDOW_DAYS: 60,
  NEAR_EXPIRY_RESCUE_DAYS: 75,
  ZERO_DEMAND_EPSILON: 0.001,
  VITAL_IMMEDIATE_RISK_DAYS: 5,
  MAX_PROJECTED_STOCKOUT_HORIZON_DAYS: 90,
  CENTRAL_WAREHOUSE_DELAY_EXTRA_DAYS: 5,
  LOWER_DEMAND_BAND_FACTOR: 0.85,
  UPPER_DEMAND_BAND_FACTOR: 1.2,
  RAINFALL_OBSERVATION_TRIGGER_MM: 30,
  AQI_RESPIRATORY_TRIGGER: 180,
  CLOCK_SKEW_TOLERANCE_MS: 60_000,
  FORECAST_SNAPSHOT_HORIZON_DAYS: 14,
  FORECAST_MODEL_VERSION: 'weighted-7d30d-v1.1',
} as const;

/** Lateral redistribution logistics and multi-criteria scoring constants. */
export const REDISTRIBUTION_CONSTANTS = {
  EARTH_RADIUS_KM: 6371,
  ROAD_TORTUOSITY_FACTOR: 1.25,
  SPEED_ALL_WEATHER_KMH: 30,
  SPEED_RURAL_FAIR_KMH: 22,
  SPEED_MONSOON_PRONE_KMH: 18,
  DISPATCH_OVERHEAD_ALL_WEATHER_H: 0.4,
  DISPATCH_OVERHEAD_RURAL_FAIR_H: 0.45,
  DISPATCH_OVERHEAD_MONSOON_H: 0.55,
  RURAL_DISRUPTION_SPEED_FACTOR: 0.55,
  RURAL_DISRUPTION_MIN_SPEED_KMH: 10,
  RURAL_DISRUPTION_EXTRA_OVERHEAD_H: 0.7,
  MIN_EFFECTIVE_RECIPIENT_DEMAND: 0.5,
  SCORE_EXACT_MATCH_BONUS: 25,
  SCORE_FEFO_URGENT_BONUS: 30,
  SCORE_FEFO_MEDIUM_BONUS: 16,
  SCORE_FEFO_BASE_BONUS: 5,
  SCORE_FEFO_URGENT_DAYS: 60,
  SCORE_FEFO_MEDIUM_DAYS: 120,
  SCORE_TRAVEL_MAX: 20,
  SCORE_TRAVEL_PENALTY_PER_HOUR: 6,
  SCORE_RESILIENCE_MAX: 20,
  SCORE_RESILIENCE_FACTOR: 0.6,
  SCORE_COVERAGE_WEIGHT: 20,
  CRITICAL_PRIORITY_DOS_DAYS: 4,
} as const;

/** Security, caching, upload, and rate-limiting defaults. */
export const SECURITY_CONSTANTS = {
  JSON_BODY_LIMIT: '1mb',
  MAX_UPLOAD_BYTES: 5 * 1024 * 1024, // 5 MB
  ALLOWED_UPLOAD_MIMES: [
    'image/jpeg',
    'image/png',
    'audio/mpeg',
    'audio/wav',
    'audio/webm',
  ] as readonly string[],
  CACHE_TTL_MS: 30_000, // 30 seconds
  RATE_LIMIT_WINDOW_MS: 60_000, // 1 minute
  RATE_LIMIT_STANDARD_MAX: 120,
  RATE_LIMIT_STRICT_MAX: 30,
  WEATHER_REFRESH_INTERVAL_MS: 15 * 60 * 1000,
  WEATHER_FETCH_TIMEOUT_MS: 2500,
  SEARCH_DEBOUNCE_MS: 250,
  MAX_TEXT_FIELD_LENGTH: 4000,
} as const;

/** Recognized governance roles for RBAC enforcement. */
export const ALLOWED_ROLES: readonly UserRole[] = [
  'PHC_OPERATOR',
  'DMO',
  'WAREHOUSE_MANAGER',
  'DISTRICT_ADMIN',
] as const;

/** Default actor display names by role when no explicit actor header is supplied. */
export const DEFAULT_ACTOR_BY_ROLE: Record<UserRole, string> = {
  PHC_OPERATOR: 'Sunita Devi (PHC Operator)',
  DMO: 'Dr. Arvind Saxena (DMO)',
  WAREHOUSE_MANAGER: 'Rajesh Kulkarni (Warehouse Mgr)',
  DISTRICT_ADMIN: 'Priya Nair (District Admin)',
};
