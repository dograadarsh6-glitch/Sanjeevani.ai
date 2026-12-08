import compression from 'compression';
import express, { type Express } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ExtractedLineItem,
  PolicySettings,
  PurchaseOrderStatus,
  SimulationParams,
  TransferOrder,
  TransferStatus,
} from '../shared/types.ts';
import { SECURITY_CONSTANTS } from '../src/shared/constants.ts';
import {
  centralErrorHandler,
  createCorsMiddleware,
  createHelmetMiddleware,
  createStandardApiLimiter,
  createStrictApiLimiter,
  getActorContext,
  invalidateCacheOnMutation,
  requireRole,
  secureMediaUpload,
  validateBody,
  validateParams,
  validateQuery,
} from './middleware/security.ts';
import {
  approveOrRejectSubmission,
  createTransferOrderFromRecommendation,
  ensureFallbackPurchaseOrdersSaved,
  ensureSeeded,
  evaluateDistrictState,
  getDashboardSummary,
  getMedicineDemandSeries,
  getPolicySettings,
  ingestRawSubmission,
  listAuditLogs,
  listBatches,
  listDataSubmissions,
  listFacilities,
  listMedicines,
  listPurchaseOrders,
  listTransactions,
  listTransferOrders,
  persistForecastSnapshot,
  resetDemoDataset,
  runScenarioSimulation,
  transitionPurchaseOrder,
  transitionTransferOrder,
  updatePolicySettings,
} from './services/arogyaflowService.ts';
import { readCache } from './utils/cache.ts';
import { NotFoundError, ValidationError } from './utils/errors.ts';
import {
  auditLogsQuerySchema,
  batchesQuerySchema,
  createTransferBodySchema,
  demandSeriesQuerySchema,
  idParamSchema,
  ingestionApproveBodySchema,
  ingestionExtractBodySchema,
  policyUpdateBodySchema,
  poTransitionBodySchema,
  simulatorRunBodySchema,
  transactionsQuerySchema,
  transferTransitionBodySchema,
} from './validation/schemas.ts';

export interface CreateAppOptions {
  enableVite?: boolean;
  enableRateLimit?: boolean;
}

/**
 * Constructs and configures the hardened Sanjeevani.ai Express application.
 * Exported as a factory so integration and security tests can run Supertest directly
 * against the exact production middleware and route stack without binding a network port.
 */
export async function createApp(options: CreateAppOptions = {}): Promise<Express> {
  const { enableVite = false, enableRateLimit = true } = options;

  ensureSeeded();

  const app = express();
  app.set('trust proxy', 1);

  // Security headers, CORS allowlist, response compression, and bounded payload parsing
  app.use(createHelmetMiddleware());
  app.use(createCorsMiddleware());
  app.use(compression());
  app.use(express.json({ limit: SECURITY_CONSTANTS.JSON_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: false, limit: SECURITY_CONSTANTS.JSON_BODY_LIMIT }));

  if (enableRateLimit) {
    app.use('/api', createStandardApiLimiter());
    app.use('/api/ingestion', createStrictApiLimiter());
    app.use('/api/simulator', createStrictApiLimiter());
  }

  app.use('/api', invalidateCacheOnMutation);

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'Sanjeevani.ai',
      timestamp: new Date().toISOString(),
    });
  });

  // 1. Dashboard Summary (Command Center — 30s TTL cached)
  app.get('/api/dashboard/summary', async (_req, res, next) => {
    try {
      const summary = await readCache.getOrSet(
        'dashboard:summary',
        () => getDashboardSummary(),
        SECURITY_CONSTANTS.CACHE_TTL_MS
      );
      res.json(summary);
    } catch (err) {
      next(err);
    }
  });

  // 2. Facilities (30s TTL cached)
  app.get('/api/facilities', async (_req, res, next) => {
    try {
      const facilities = await readCache.getOrSet(
        'facilities:list',
        () => listFacilities(),
        SECURITY_CONSTANTS.CACHE_TTL_MS
      );
      res.json({ facilities });
    } catch (err) {
      next(err);
    }
  });

  // 3. Medicines Catalogue
  app.get('/api/medicines', (_req, res) => {
    res.json({ medicines: listMedicines() });
  });

  // 4. Inventory Batches & Forecasts
  app.get('/api/inventory/batches', validateQuery(batchesQuerySchema), (_req, res) => {
    const query = res.locals.validatedQuery as { facility_id?: string; medicine_id?: string };
    res.json({ batches: listBatches(query.facility_id, query.medicine_id) });
  });

  app.get('/api/inventory/forecasts', (_req, res) => {
    const state = evaluateDistrictState();
    res.json({
      forecasts: state.forecasts,
      policy: state.policy,
    });
  });

  app.get(
    '/api/inventory/demand-series',
    validateQuery(demandSeriesQuerySchema),
    (_req, res, next) => {
      try {
        const query = res.locals.validatedQuery as { facility_id: string; medicine_id: string };
        res.json(getMedicineDemandSeries(query.facility_id, query.medicine_id));
      } catch (err) {
        next(err);
      }
    }
  );

  // 5. Inventory Transactions Ledger
  app.get('/api/inventory/transactions', validateQuery(transactionsQuerySchema), (_req, res) => {
    const query = res.locals.validatedQuery as { limit: number };
    res.json({ transactions: listTransactions(query.limit) });
  });

  // 6. Multimodal & Offline-First Ingestion
  app.get('/api/ingestion/submissions', (_req, res) => {
    res.json({ submissions: listDataSubmissions() });
  });

  app.post(
    '/api/ingestion/extract',
    secureMediaUpload.single('media'),
    validateBody(ingestionExtractBodySchema),
    async (req, res, next) => {
      try {
        const { role, actor } = getActorContext(req);
        const body = req.body as {
          facility_id: string;
          source_type?: 'WHATSAPP_TEXT' | 'IMAGE_REGISTER' | 'AUDIO_VOICE' | 'MANUAL_FORM';
          raw_text: string;
          captured_at?: string;
          idempotency_key?: string;
          gps_latitude?: number | null;
          gps_longitude?: number | null;
          gps_accuracy?: number | null;
          manual_items?: ExtractedLineItem[];
        };

        const sourceType =
          body.source_type ||
          (req.file
            ? req.file.mimetype.startsWith('image/')
              ? 'IMAGE_REGISTER'
              : 'AUDIO_VOICE'
            : 'WHATSAPP_TEXT');

        if (!body.raw_text.trim() && !req.file && (!body.manual_items || body.manual_items.length === 0)) {
          throw new ValidationError(
            'Provide a field message, register photo/audio, or manual entry line items.'
          );
        }

        const media = req.file
          ? {
              mimeType: req.file.mimetype,
              base64Data: req.file.buffer.toString('base64'),
              originalName: req.file.originalname,
            }
          : null;

        const result = await ingestRawSubmission({
          facilityId: body.facility_id,
          sourceType,
          rawText: body.raw_text,
          capturedAt: body.captured_at,
          idempotencyKey: body.idempotency_key,
          gpsLatitude: body.gps_latitude ?? null,
          gpsLongitude: body.gps_longitude ?? null,
          gpsAccuracy: body.gps_accuracy ?? null,
          media,
          manualItems: body.manual_items,
          actor,
          role,
        });

        res.status(result.duplicate ? 200 : 201).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/ingestion/approve',
    validateBody(ingestionApproveBodySchema),
    (req, res, next) => {
      try {
        const { role, actor } = getActorContext(req);
        const body = req.body as {
          submission_id: string;
          decision: 'APPROVE' | 'REJECT';
          edited_items?: ExtractedLineItem[];
          reason?: string;
        };

        const result = approveOrRejectSubmission({
          submissionId: body.submission_id,
          decision: body.decision,
          editedItems: body.edited_items,
          reason: body.reason,
          actor,
          role,
        });

        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  // 7. Forecasting & Redistribution Engine Endpoints
  app.post('/api/forecast/recalculate', (_req, res) => {
    const state = evaluateDistrictState();
    persistForecastSnapshot(state.forecasts, {
      weather: 'NORMAL',
      outbreak: 'NONE',
      logistics: 'NORMAL',
    });
    res.json({
      recalculated_at: new Date().toISOString(),
      count: state.forecasts.length,
      forecasts: state.forecasts,
    });
  });

  // Cached redistribution recommendations endpoint (30s TTL)
  app.get('/api/redistribution/recommendations', async (_req, res, next) => {
    try {
      const payload = await readCache.getOrSet(
        'redistribution:recommendations',
        () => {
          const state = evaluateDistrictState();
          const pos = ensureFallbackPurchaseOrdersSaved(state.optimization.fallbackPurchaseOrders);
          return {
            recommendations: state.optimization.recommendations,
            rejected_candidates: state.optimization.rejectedCandidates,
            purchase_orders: pos,
          };
        },
        SECURITY_CONSTANTS.CACHE_TTL_MS
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/redistribution/run', (_req, res) => {
    const state = evaluateDistrictState();
    const pos = ensureFallbackPurchaseOrdersSaved(state.optimization.fallbackPurchaseOrders);
    res.json({
      recommendations: state.optimization.recommendations,
      rejected_candidates: state.optimization.rejectedCandidates,
      purchase_orders: pos,
    });
  });

  // 8. Transfer Orders Lifecycle
  app.get('/api/transfers', (_req, res) => {
    res.json({ transfers: listTransferOrders() });
  });

  app.post(
    '/api/transfers/create',
    validateBody(createTransferBodySchema),
    (req, res, next) => {
      try {
        const { role, actor } = getActorContext(req);
        const body = req.body as {
          source_facility_id: string;
          destination_facility_id: string;
          medicine_id: string;
          batch_id: string;
          quantity: number;
          distance_km: number;
          travel_time_hours: number;
          priority: 'CRITICAL' | 'HIGH' | 'MEDIUM';
          metadata: TransferOrder['metadata'];
          approve_immediately: boolean;
        };

        const order = createTransferOrderFromRecommendation({
          sourceFacilityId: body.source_facility_id,
          destinationFacilityId: body.destination_facility_id,
          medicineId: body.medicine_id,
          batchId: body.batch_id,
          quantity: body.quantity,
          distanceKm: body.distance_km,
          travelTimeHours: body.travel_time_hours,
          priority: body.priority,
          metadata: body.metadata,
          approveImmediately: body.approve_immediately,
          actor,
          role,
        });
        res.status(201).json({ transfer: order });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/transfers/:id/transition',
    validateParams(idParamSchema),
    validateBody(transferTransitionBodySchema),
    (req, res, next) => {
      try {
        const { role, actor } = getActorContext(req);
        const params = res.locals.validatedParams as { id: string };
        const body = req.body as { status: TransferStatus; reason?: string };

        const transfer = transitionTransferOrder({
          transferId: params.id,
          nextStatus: body.status,
          reason: body.reason,
          actor,
          role,
        });
        res.json({ transfer });
      } catch (err) {
        next(err);
      }
    }
  );

  // 9. Central Warehouse Purchase Orders
  app.get('/api/procurement/orders', (_req, res) => {
    res.json({ purchase_orders: listPurchaseOrders() });
  });

  app.post('/api/procurement/generate', (_req, res) => {
    const state = evaluateDistrictState();
    const orders = ensureFallbackPurchaseOrdersSaved(state.optimization.fallbackPurchaseOrders);
    res.json({ purchase_orders: orders });
  });

  app.post(
    '/api/procurement/:id/transition',
    validateParams(idParamSchema),
    validateBody(poTransitionBodySchema),
    (req, res, next) => {
      try {
        const { role, actor } = getActorContext(req);
        const params = res.locals.validatedParams as { id: string };
        const body = req.body as { status: PurchaseOrderStatus; reason?: string };

        const order = transitionPurchaseOrder({
          poId: params.id,
          nextStatus: body.status,
          reason: body.reason,
          actor,
          role,
        });
        res.json({ purchase_order: order });
      } catch (err) {
        next(err);
      }
    }
  );

  // 10. Live Monsoon / Outbreak Simulator & Reset
  app.post(
    '/api/simulator/run',
    validateBody(simulatorRunBodySchema),
    (req, res, next) => {
      try {
        const { role, actor } = getActorContext(req);
        const scenario = req.body as SimulationParams;
        const comparison = runScenarioSimulation(scenario, actor, role);
        res.json(comparison);
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/simulator/reset',
    requireRole(['DMO', 'DISTRICT_ADMIN']),
    (req, res, next) => {
      try {
        const { role, actor } = getActorContext(req);
        resetDemoDataset(actor, role);
        res.json({ ok: true, message: 'Suryanagar District demo dataset reset to clean baseline.' });
      } catch (err) {
        next(err);
      }
    }
  );

  // 11. Audit Logs & Governance Policy Settings
  app.get('/api/audit-logs', validateQuery(auditLogsQuerySchema), (_req, res) => {
    const query = res.locals.validatedQuery as { limit: number };
    res.json({ logs: listAuditLogs(query.limit) });
  });

  app.get('/api/settings/policy', (_req, res) => {
    res.json({ policy: getPolicySettings() });
  });

  app.put(
    '/api/settings/policy',
    requireRole(['DISTRICT_ADMIN']),
    validateBody(policyUpdateBodySchema),
    (req, res, next) => {
      try {
        const { role, actor } = getActorContext(req);
        const updates = req.body as Partial<PolicySettings>;
        const updated = updatePolicySettings(updates, actor, role);
        res.json({ policy: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  // Unknown API route → 404 JSON
  app.use('/api', (_req, _res, next) => {
    next(new NotFoundError('API endpoint not found.'));
  });

  // Centralized sanitized API error handler
  app.use('/api', centralErrorHandler);

  // Static production assets or Vite middleware
  if (enableVite) {
    const distDir = path.resolve(process.cwd(), 'dist');
    const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

    if (isProd) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    }
  }

  // Final sanitized error handler fallback (e.g., CORS rejections on non-API paths)
  app.use(centralErrorHandler);

  return app;
}
