import { z } from 'zod';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{2,80}$/;
const SAFE_IDEMPOTENCY_REGEX = /^[a-zA-Z0-9._:-]{4,128}$/;

export const idParamSchema = z.object({
  id: z.string().regex(SAFE_ID_REGEX, 'Invalid resource identifier format.'),
});

export const batchesQuerySchema = z.object({
  facility_id: z.string().regex(SAFE_ID_REGEX, 'Invalid facility_id format.').optional(),
  medicine_id: z.string().regex(SAFE_ID_REGEX, 'Invalid medicine_id format.').optional(),
});

export const demandSeriesQuerySchema = z.object({
  facility_id: z.string().regex(SAFE_ID_REGEX, 'Valid facility_id is required.'),
  medicine_id: z.string().regex(SAFE_ID_REGEX, 'Valid medicine_id is required.'),
});

export const transactionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(10).max(500).default(100),
});

export const auditLogsQuerySchema = z.object({
  limit: z.coerce.number().int().min(10).max(200).default(100),
});

const transactionTypeEnum = z.enum([
  'RECEIPT',
  'DISPENSE',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'ADJUSTMENT',
  'EXPIRED',
  'DAMAGED',
  'QUARANTINED',
  'RELEASED_FROM_QUARANTINE',
]);

export const extractedLineItemSchema = z.object({
  medicine_raw: z.string().max(200).default(''),
  matched_medicine_id: z.string().regex(SAFE_ID_REGEX).nullable(),
  matched_medicine_name: z.string().max(200).nullable().default(null),
  quantity: z.number().int().positive().max(1_000_000).nullable(),
  unit: z.string().max(40).nullable().default(null),
  action: transactionTypeEnum.nullable(),
  batch_no: z.string().max(64).nullable().default(null),
  expiry_date: z.string().max(40).nullable().default(null),
  facility_name_mentioned: z.string().max(160).nullable().default(null),
  matched_facility_id: z.string().regex(SAFE_ID_REGEX).nullable().default(null),
  field_confidence: z
    .object({
      medicine: z.number().min(0).max(1),
      quantity: z.number().min(0).max(1),
      unit: z.number().min(0).max(1),
      action: z.number().min(0).max(1),
      facility: z.number().min(0).max(1),
      batch_no: z.number().min(0).max(1),
    })
    .default({
      medicine: 1,
      quantity: 1,
      unit: 1,
      action: 1,
      facility: 1,
      batch_no: 1,
    }),
  warnings: z.array(z.string().max(300)).max(20).default([]),
});

const optionalNumberFromForm = z.preprocess((val) => {
  if (val === undefined || val === null || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : val;
}, z.number().finite().nullable().optional());

const optionalManualItemsFromForm = z.preprocess((val) => {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return val;
    }
  }
  return val;
}, z.array(extractedLineItemSchema).max(50).optional());

export const ingestionExtractBodySchema = z.object({
  facility_id: z.string().regex(SAFE_ID_REGEX, 'Invalid facility_id format.').default('fac_phc_rampur'),
  source_type: z
    .enum(['WHATSAPP_TEXT', 'IMAGE_REGISTER', 'AUDIO_VOICE', 'MANUAL_FORM'])
    .optional(),
  raw_text: z.string().max(2000).optional().default(''),
  captured_at: z
    .string()
    .datetime({ offset: true })
    .optional()
    .or(z.string().max(64).optional()),
  idempotency_key: z
    .string()
    .regex(SAFE_IDEMPOTENCY_REGEX, 'Invalid idempotency_key format.')
    .optional(),
  gps_latitude: optionalNumberFromForm.refine(
    (v) => v === undefined || v === null || (v >= -90 && v <= 90),
    'gps_latitude must be between -90 and 90.'
  ),
  gps_longitude: optionalNumberFromForm.refine(
    (v) => v === undefined || v === null || (v >= -180 && v <= 180),
    'gps_longitude must be between -180 and 180.'
  ),
  gps_accuracy: optionalNumberFromForm.refine(
    (v) => v === undefined || v === null || (v >= 0 && v <= 100_000),
    'gps_accuracy must be non-negative.'
  ),
  manual_items: optionalManualItemsFromForm,
});

export const ingestionApproveBodySchema = z.object({
  submission_id: z.string().regex(SAFE_ID_REGEX, 'Valid submission_id is required.'),
  decision: z.enum(['APPROVE', 'REJECT']),
  edited_items: z.array(extractedLineItemSchema).min(1).max(50).optional(),
  reason: z.string().max(500).optional(),
});

export const createTransferBodySchema = z
  .object({
    source_facility_id: z.string().regex(SAFE_ID_REGEX, 'Valid source_facility_id is required.'),
    destination_facility_id: z
      .string()
      .regex(SAFE_ID_REGEX, 'Valid destination_facility_id is required.'),
    medicine_id: z.string().regex(SAFE_ID_REGEX, 'Valid medicine_id is required.'),
    batch_id: z.string().regex(SAFE_ID_REGEX, 'Valid batch_id is required.'),
    quantity: z.coerce.number().int().positive().max(1_000_000),
    distance_km: z.coerce.number().min(0).max(5000).default(0),
    travel_time_hours: z.coerce.number().min(0).max(240).default(1),
    priority: z.enum(['CRITICAL', 'HIGH', 'MEDIUM']).default('HIGH'),
    metadata: z.record(z.string(), z.unknown()).default({}),
    approve_immediately: z.boolean().default(false),
  })
  .refine((data) => data.source_facility_id !== data.destination_facility_id, {
    message: 'Source and destination facilities must be different.',
    path: ['destination_facility_id'],
  });

export const transferTransitionBodySchema = z.object({
  status: z.enum([
    'PROPOSED',
    'APPROVED',
    'RESERVED',
    'DISPATCHED',
    'RECEIVED',
    'CLOSED',
    'REJECTED',
    'CANCELLED',
    'DELIVERY_EXCEPTION',
  ]),
  reason: z.string().max(500).optional(),
});

export const poTransitionBodySchema = z.object({
  status: z.enum(['PROPOSED', 'APPROVED', 'DISPATCHED', 'DELIVERED', 'REJECTED']),
  reason: z.string().max(500).optional(),
});

export const simulatorRunBodySchema = z.object({
  weather: z.enum(['NORMAL', 'MODERATE', 'HEAVY', 'EXTREME']).default('NORMAL'),
  outbreak: z.enum(['NONE', 'LOW', 'MEDIUM', 'HIGH']).default('NONE'),
  logistics: z
    .enum(['NORMAL', 'RURAL_DISRUPTION', 'MONSOON_BLOCKAGE', 'CENTRAL_WAREHOUSE_DELAY'])
    .default('NORMAL'),
});

export const policyUpdateBodySchema = z
  .object({
    weight7d: z.number().min(0).max(1).optional(),
    weight30d: z.number().min(0).max(1).optional(),
    warningHorizonDays: z.number().int().min(3).max(30).optional(),
    donorProtectionHorizonDays: z.number().int().min(5).max(45).optional(),
    donorSafetyStockDays: z.number().int().min(1).max(20).optional(),
    recipientSafetyStockDays: z.number().int().min(1).max(20).optional(),
    defaultReplenishmentLeadDays: z.number().int().min(1).max(30).optional(),
    maxRedistributionRadiusKm: z.number().min(5).max(100).optional(),
    expiryBufferDays: z.number().int().min(1).max(45).optional(),
    freshnessThresholdHours: z.number().int().min(6).max(168).optional(),
    aiConfidenceThreshold: z.number().min(0.5).max(0.99).optional(),
    rainfallMultiplierModerate: z.number().min(1).max(3.5).optional(),
    rainfallMultiplierHeavy: z.number().min(1).max(3.5).optional(),
    rainfallMultiplierExtreme: z.number().min(1).max(4.0).optional(),
    outbreakMultiplierLow: z.number().min(1).max(3.5).optional(),
    outbreakMultiplierMedium: z.number().min(1).max(3.5).optional(),
    outbreakMultiplierHigh: z.number().min(1).max(4.0).optional(),
    aqiRespiratoryMultiplier: z.number().min(1).max(3.5).optional(),
  })
  .strict();
