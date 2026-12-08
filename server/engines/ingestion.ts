import { GoogleGenAI, Type } from '@google/genai';
import type {
  ExtractedLineItem,
  Facility,
  Medicine,
  TransactionType,
} from '../../shared/types.ts';
import { ValidationError } from '../utils/errors.ts';

export interface ExtractionResult {
  parser_engine: 'GEMINI_AI' | 'DETERMINISTIC_FALLBACK' | 'MANUAL_ENTRY';
  model_name?: string;
  fallback_reason?: string;
  language_detected: string;
  overall_confidence: number;
  requires_human_review: boolean;
  items: ExtractedLineItem[];
  notes?: string;
}

const MEDICINE_ALIASES: Array<{ keywords: string[]; medicineId: string; unitHint?: string }> = [
  { keywords: ['paracetamol', 'pcm', 'dolo', 'crocin', 'para 500'], medicineId: 'med_pcm', unitHint: 'strip' },
  { keywords: ['ors', 'oral rehydration', 'electral', 'jeevan jal'], medicineId: 'med_ors', unitHint: 'packet' },
  { keywords: ['mox-500', 'mox 500', 'mox500'], medicineId: 'med_mox500', unitHint: 'strip' },
  { keywords: ['amoxicillin', 'amoxycillin', 'amox', 'amoxy'], medicineId: 'med_amox500', unitHint: 'strip' },
  { keywords: ['azithromycin', 'azithro', 'azee'], medicineId: 'med_azithro', unitHint: 'strip' },
  { keywords: ['doxycycline', 'doxy'], medicineId: 'med_doxy', unitHint: 'strip' },
  { keywords: ['artemether', 'lumefantrine', 'malaria', 'act'], medicineId: 'med_alu', unitHint: 'course' },
  { keywords: ['salbutamol', 'asthalin', 'inhaler'], medicineId: 'med_salbutamol', unitHint: 'inhaler' },
  { keywords: ['cough syrup', 'dextromethorphan', 'syrup', 'khansi'], medicineId: 'med_cough', unitHint: 'bottle' },
  { keywords: ['insulin glargine', 'insulin', 'glargine', 'lantus'], medicineId: 'med_insulin', unitHint: 'vial' },
  { keywords: ['tetanus', 'tt vaccine', 'ttv'], medicineId: 'med_tetanus', unitHint: 'vial' },
  { keywords: ['oxytocin', 'pitocin'], medicineId: 'med_oxytocin', unitHint: 'ampoule' },
];

const UNIT_MAP: Record<string, string> = {
  strip: 'strip',
  strips: 'strip',
  patta: 'strip',
  patte: 'strip',
  packet: 'packet',
  packets: 'packet',
  pkt: 'packet',
  pkts: 'packet',
  pouch: 'packet',
  pouches: 'packet',
  vial: 'vial',
  vials: 'vial',
  bottle: 'bottle',
  bottles: 'bottle',
  inhaler: 'inhaler',
  inhalers: 'inhaler',
  ampoule: 'ampoule',
  ampoules: 'ampoule',
  course: 'course',
  courses: 'course',
  pack: 'strip',
  packs: 'strip',
  box: 'strip',
};

function detectLanguage(text: string): string {
  const hinglishMarkers = /\b(aaj|kal|aur|hue|hua|diye|diya|bante|bata|lagbhag|shayad|patte|dawai|mila|aaye|subah|shaam|gaye)\b/i;
  const devanagari = /[\u0900-\u097F]/;
  if (devanagari.test(text)) return 'Hindi';
  if (hinglishMarkers.test(text)) return 'Hinglish';
  return 'English';
}

function matchMedicineFromText(
  fragment: string,
  medicineMap: Map<string, Medicine>
): { medicine: Medicine | null; confidence: number; raw: string } {
  const lower = fragment.toLowerCase();
  for (const entry of MEDICINE_ALIASES) {
    for (const kw of entry.keywords) {
      if (lower.includes(kw)) {
        const med = medicineMap.get(entry.medicineId) ?? null;
        if (med) {
          const isAbbrev = kw.length <= 4 && kw !== 'ors';
          return {
            medicine: med,
            confidence: isAbbrev ? 0.72 : 0.94,
            raw: kw,
          };
        }
      }
    }
  }
  return { medicine: null, confidence: 0.25, raw: fragment.trim().slice(0, 40) };
}

function matchFacilityFromText(
  text: string,
  facilities: Facility[],
  facilityMap: Map<string, Facility>,
  defaultFacilityId: string
): { facility: Facility | null; mentioned: string | null; confidence: number } {
  const lower = text.toLowerCase();
  for (const f of facilities) {
    const nameLower = f.facility_name.toLowerCase();
    const shortName = nameLower.replace(/^(phc|sc|chc|jak)\s+/, '');
    if (lower.includes(nameLower) || (shortName.length >= 4 && lower.includes(shortName))) {
      return { facility: f, mentioned: f.facility_name, confidence: 0.96 };
    }
  }
  const fallback = facilityMap.get(defaultFacilityId) ?? null;
  return { facility: fallback, mentioned: fallback?.facility_name ?? null, confidence: 0.85 };
}

function detectAction(text: string): { action: TransactionType; confidence: number } {
  const lower = text.toLowerCase();
  if (/\b(received|receive|aaye|aaya|mila|mile|stock in|delivered|receipt)\b/.test(lower)) {
    return { action: 'RECEIPT', confidence: 0.94 };
  }
  if (/\b(expired|expire|kharab)\b/.test(lower)) {
    return { action: 'EXPIRED', confidence: 0.9 };
  }
  if (/\b(damaged|broken|toot|leak)\b/.test(lower)) {
    return { action: 'DAMAGED', confidence: 0.9 };
  }
  if (/\b(quarantine|quarantined|hold)\b/.test(lower)) {
    return { action: 'QUARANTINED', confidence: 0.88 };
  }
  if (/\b(distribute|distributed|dispense|dispensed|diye|diya|bante|issued|given|used|hue)\b/.test(lower)) {
    return { action: 'DISPENSE', confidence: 0.92 };
  }
  return { action: 'DISPENSE', confidence: 0.65 };
}

/**
 * Deterministic Hinglish/Hindi/English NLP fallback extractor.
 * Never mutates inventory directly; flags items below `confidenceThreshold` for human review.
 */
export function deterministicExtractInventory(params: {
  rawText: string;
  defaultFacilityId: string;
  facilities: Facility[];
  medicines: Medicine[];
  confidenceThreshold: number;
  fallbackReason?: string;
}): ExtractionResult {
  const { rawText, defaultFacilityId, facilities, medicines, confidenceThreshold, fallbackReason } = params;
  const cleaned = rawText.trim();
  const language = detectLanguage(cleaned);
  const { action, confidence: actionConf } = detectAction(cleaned);
  const medicineMap = new Map(medicines.map((m) => [m.id, m]));
  const facilityMap = new Map(facilities.map((f) => [f.id, f]));
  const facMatch = matchFacilityFromText(cleaned, facilities, facilityMap, defaultFacilityId);

  const hasUncertainty = /\b(lagbhag|approx|around|shayad|maybe|probably|roughly)\b/i.test(cleaned);
  const batchMatch = cleaned.match(/\bbatch\s*(?:no\.?|#|:)?\s*([A-Z0-9-]{4,20})/i);
  const batchNo = batchMatch ? batchMatch[1].toUpperCase() : null;

  // Split multi-item messages on "aur", "and", ",", ";"
  const clauses = cleaned
    .split(/\s+(?:aur|and)\s+|[,;]+/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const items: ExtractedLineItem[] = [];

  for (const clause of clauses) {
    const medMatch = matchMedicineFromText(clause, medicineMap);

    // Check for ambiguous range like "20-25"
    const rangeMatch = clause.match(/\b(\d+)\s*[-–to]+\s*(\d+)\b/i);
    const singleNumMatch = clause.match(/\b(\d+)\b/);

    let quantity: number | null = null;
    let qtyConf = 0.93;
    const warnings: string[] = [];

    if (rangeMatch) {
      const low = parseInt(rangeMatch[1], 10);
      const high = parseInt(rangeMatch[2], 10);
      quantity = Math.round((low + high) / 2);
      qtyConf = 0.54;
      warnings.push(`Ambiguous quantity range ("${rangeMatch[1]}-${rangeMatch[2]}") — exact count required before ledger posting.`);
    } else if (singleNumMatch) {
      quantity = parseInt(singleNumMatch[1], 10);
      qtyConf = hasUncertainty ? 0.68 : 0.94;
    } else {
      qtyConf = 0.3;
      warnings.push('No explicit quantity detected in message.');
    }

    // Unit detection
    let detectedUnit: string | null = null;
    let unitConf = 0.88;
    const tokens = clause.toLowerCase().split(/[^a-z0-9-]+/);
    for (const tok of tokens) {
      if (UNIT_MAP[tok]) {
        detectedUnit = UNIT_MAP[tok];
        unitConf = tok === 'patte' || tok === 'patta' ? 0.82 : 0.94;
        break;
      }
    }
    if (!detectedUnit && medMatch.medicine) {
      detectedUnit = medMatch.medicine.standard_unit;
      unitConf = 0.78;
    }

    let medConf = medMatch.confidence;
    if (hasUncertainty) {
      medConf = Math.min(medConf, 0.62);
      warnings.push('Uncertain language detected ("lagbhag" / "shayad") — mandatory human verification.');
    }
    if (!medMatch.medicine) {
      warnings.push('Could not uniquely match medicine in Suryanagar catalogue.');
    }
    if (action === 'RECEIPT' && !batchNo) {
      warnings.push('Receipt transaction missing batch number — verify batch before posting.');
    }

    if (medMatch.medicine || quantity !== null) {
      items.push({
        medicine_raw: medMatch.raw || clause,
        matched_medicine_id: medMatch.medicine?.id ?? null,
        matched_medicine_name: medMatch.medicine
          ? medMatch.medicine.brand_name
            ? `${medMatch.medicine.brand_name} (${medMatch.medicine.generic_name})`
            : medMatch.medicine.generic_name
          : null,
        quantity,
        unit: detectedUnit,
        action,
        batch_no: batchNo,
        expiry_date: null,
        facility_name_mentioned: facMatch.mentioned,
        matched_facility_id: facMatch.facility?.id ?? defaultFacilityId,
        field_confidence: {
          medicine: Number(medConf.toFixed(2)),
          quantity: Number(qtyConf.toFixed(2)),
          unit: Number(unitConf.toFixed(2)),
          action: Number(actionConf.toFixed(2)),
          facility: Number(facMatch.confidence.toFixed(2)),
          batch_no: batchNo ? 0.95 : action === 'RECEIPT' ? 0.45 : 0.85,
        },
        warnings,
      });
    }
  }

  if (items.length === 0) {
    items.push({
      medicine_raw: cleaned.slice(0, 50),
      matched_medicine_id: null,
      matched_medicine_name: null,
      quantity: null,
      unit: null,
      action,
      batch_no: batchNo,
      expiry_date: null,
      facility_name_mentioned: facMatch.mentioned,
      matched_facility_id: facMatch.facility?.id ?? defaultFacilityId,
      field_confidence: {
        medicine: 0.2,
        quantity: 0.2,
        unit: 0.2,
        action: 0.5,
        facility: facMatch.confidence,
        batch_no: 0.2,
      },
      warnings: ['Unable to extract structured medicine/quantity — manual verification required.'],
    });
  }

  const perItemMin = items.map((it) =>
    Math.min(
      it.field_confidence.medicine,
      it.field_confidence.quantity,
      it.field_confidence.unit,
      it.field_confidence.action,
      it.field_confidence.facility
    )
  );
  const overallConfidence = Number(
    (perItemMin.reduce((sum, v) => sum + v, 0) / perItemMin.length).toFixed(2)
  );

  const requiresReview =
    overallConfidence < confidenceThreshold ||
    items.some(
      (it) =>
        !it.matched_medicine_id ||
        it.quantity === null ||
        it.quantity <= 0 ||
        it.field_confidence.medicine < confidenceThreshold ||
        it.field_confidence.quantity < confidenceThreshold ||
        it.field_confidence.action < confidenceThreshold
    );

  return {
    parser_engine: 'DETERMINISTIC_FALLBACK',
    fallback_reason: fallbackReason,
    language_detected: language,
    overall_confidence: overallConfidence,
    requires_human_review: requiresReview,
    items,
  };
}

export async function extractInventoryWithAI(params: {
  rawText: string;
  defaultFacilityId: string;
  facilities: Facility[];
  medicines: Medicine[];
  confidenceThreshold: number;
  media?: {
    mimeType: string;
    base64Data: string;
    originalName: string;
  } | null;
}): Promise<ExtractionResult> {
  const { rawText, defaultFacilityId, facilities, medicines, confidenceThreshold, media } = params;
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  // If no Gemini key is configured:
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    if (media && !rawText.trim()) {
      throw new ValidationError(
        'Multimodal photo/audio OCR requires GEMINI_API_KEY on the server. Add a text description or use the Manual Entry fallback.'
      );
    }
    return deterministicExtractInventory({
      rawText,
      defaultFacilityId,
      facilities,
      medicines,
      confidenceThreshold,
      fallbackReason: 'GEMINI_API_KEY not configured — deterministic Hinglish/English NLP parser active.',
    });
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const catalogList = medicines
      .map(
        (m) =>
          `${m.id}: ${m.brand_name ? `${m.brand_name} / ` : ''}${m.generic_name} (${m.strength}, unit: ${m.standard_unit})`
      )
      .join('\n');

    const facilityList = facilities
      .map((f) => `${f.id}: ${f.facility_name} (${f.facility_type})`)
      .join('\n');

    const systemInstruction = `You are a strict healthcare inventory extraction engine for ArogyaFlow (Suryanagar District public health clinics in India).
Extract structured inventory transactions from Hinglish, Hindi, English field reports, register photos, or voice notes.
CRITICAL SAFETY RULES:
- Match medicines ONLY to the provided catalog IDs; set matched_medicine_id to null if unsure.
- If the input uses uncertain words ("lagbhag", "shayad", "approx", "maybe") or a quantity range ("20-25"), set field confidence strictly below 0.70 and add a warning.
- Allowed actions: DISPENSE, RECEIPT, ADJUSTMENT, EXPIRED, DAMAGED, QUARANTINED.
- Never fabricate batch numbers or quantities not present in the input.

CATALOG:
${catalogList}

FACILITIES:
${facilityList}
Default facility_id if not mentioned: ${defaultFacilityId}`;

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    if (media) {
      parts.push({
        inlineData: {
          mimeType: media.mimeType,
          data: media.base64Data,
        },
      });
    }
    parts.push({
      text:
        rawText.trim() ||
        `Extract all medicine stock transactions visible or spoken in this ${media?.mimeType ?? 'file'}.`,
    });

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: { parts },
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            language_detected: { type: Type.STRING },
            overall_confidence: { type: Type.NUMBER },
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  medicine_raw: { type: Type.STRING },
                  matched_medicine_id: { type: Type.STRING, nullable: true },
                  quantity: { type: Type.NUMBER, nullable: true },
                  unit: { type: Type.STRING, nullable: true },
                  action: { type: Type.STRING, nullable: true },
                  batch_no: { type: Type.STRING, nullable: true },
                  facility_name_mentioned: { type: Type.STRING, nullable: true },
                  matched_facility_id: { type: Type.STRING, nullable: true },
                  confidence_medicine: { type: Type.NUMBER },
                  confidence_quantity: { type: Type.NUMBER },
                  confidence_unit: { type: Type.NUMBER },
                  confidence_action: { type: Type.NUMBER },
                  confidence_facility: { type: Type.NUMBER },
                  confidence_batch: { type: Type.NUMBER },
                  warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
              },
            },
          },
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      language_detected?: string;
      overall_confidence?: number;
      items?: Array<{
        medicine_raw?: string;
        matched_medicine_id?: string | null;
        quantity?: number | null;
        unit?: string | null;
        action?: string | null;
        batch_no?: string | null;
        facility_name_mentioned?: string | null;
        matched_facility_id?: string | null;
        confidence_medicine?: number;
        confidence_quantity?: number;
        confidence_unit?: number;
        confidence_action?: number;
        confidence_facility?: number;
        confidence_batch?: number;
        warnings?: string[];
      }>;
    };

    const medMap = new Map(medicines.map((m) => [m.id, m]));
    const facMap = new Map(facilities.map((f) => [f.id, f]));

    const normalizedItems: ExtractedLineItem[] = (parsed.items ?? []).map((raw) => {
      const med = raw.matched_medicine_id ? medMap.get(raw.matched_medicine_id) ?? null : null;
      const fac = raw.matched_facility_id ? facMap.get(raw.matched_facility_id) ?? null : facMap.get(defaultFacilityId) ?? null;
      const allowedActions: TransactionType[] = ['DISPENSE', 'RECEIPT', 'ADJUSTMENT', 'EXPIRED', 'DAMAGED', 'QUARANTINED'];
      const action = allowedActions.includes(raw.action as TransactionType)
        ? (raw.action as TransactionType)
        : 'DISPENSE';

      return {
        medicine_raw: raw.medicine_raw ?? '',
        matched_medicine_id: med?.id ?? null,
        matched_medicine_name: med
          ? med.brand_name
            ? `${med.brand_name} (${med.generic_name})`
            : med.generic_name
          : null,
        quantity: typeof raw.quantity === 'number' && Number.isFinite(raw.quantity) ? Math.round(raw.quantity) : null,
        unit: raw.unit ?? med?.standard_unit ?? null,
        action,
        batch_no: raw.batch_no ?? null,
        expiry_date: null,
        facility_name_mentioned: raw.facility_name_mentioned ?? fac?.facility_name ?? null,
        matched_facility_id: fac?.id ?? defaultFacilityId,
        field_confidence: {
          medicine: Number((raw.confidence_medicine ?? 0.5).toFixed(2)),
          quantity: Number((raw.confidence_quantity ?? 0.5).toFixed(2)),
          unit: Number((raw.confidence_unit ?? 0.7).toFixed(2)),
          action: Number((raw.confidence_action ?? 0.7).toFixed(2)),
          facility: Number((raw.confidence_facility ?? 0.8).toFixed(2)),
          batch_no: Number((raw.confidence_batch ?? 0.7).toFixed(2)),
        },
        warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
      };
    });

    if (normalizedItems.length === 0) {
      throw new Error('Gemini returned zero extractable line items.');
    }

    const overallConf = Number(
      (
        parsed.overall_confidence ??
        Math.min(
          ...normalizedItems.map((i) =>
            Math.min(
              i.field_confidence.medicine,
              i.field_confidence.quantity,
              i.field_confidence.action
            )
          )
        )
      ).toFixed(2)
    );

    const requiresReview =
      overallConf < confidenceThreshold ||
      normalizedItems.some(
        (i) =>
          !i.matched_medicine_id ||
          i.quantity === null ||
          i.quantity <= 0 ||
          i.field_confidence.medicine < confidenceThreshold ||
          i.field_confidence.quantity < confidenceThreshold ||
          i.field_confidence.action < confidenceThreshold
      );

    return {
      parser_engine: 'GEMINI_AI',
      model_name: 'gemini-4-hydrogen',
      language_detected: parsed.language_detected ?? detectLanguage(rawText),
      overall_confidence: overallConf,
      requires_human_review: requiresReview,
      items: normalizedItems,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Gemini request failed';
    const cleanReason = errMsg.includes('503') || errMsg.includes('high demand')
      ? 'Gemini API temporarily busy (HTTP 503) — deterministic Hinglish/English NLP parser engaged.'
      : errMsg.includes('429') || errMsg.includes('RESOURCE_EXHAUSTED')
        ? 'Gemini API rate-limited (HTTP 429) — deterministic Hinglish/English NLP parser engaged.'
        : 'Gemini API unavailable — deterministic Hinglish/English NLP parser engaged.';

    if (media && !rawText.trim()) {
      throw new Error(`Multimodal AI extraction unavailable (${cleanReason}). Please enter details manually or attach text.`);
    }
    return deterministicExtractInventory({
      rawText,
      defaultFacilityId,
      facilities,
      medicines,
      confidenceThreshold,
      fallbackReason: cleanReason,
    });
  }
}
