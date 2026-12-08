import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import type {
  ExtractedLineItem,
  PolicySettings,
  PurchaseOrderStatus,
  SimulationParams,
  TransferStatus,
  UserRole,
} from './shared/types.ts';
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
} from './server/services/arogyaflowService.ts';

const ALLOWED_ROLES: UserRole[] = [
  'PHC_OPERATOR',
  'DMO',
  'WAREHOUSE_MANAGER',
  'DISTRICT_ADMIN',
];

const DEFAULT_ACTOR_BY_ROLE: Record<UserRole, string> = {
  PHC_OPERATOR: 'Sunita Devi (PHC Operator)',
  DMO: 'Dr. Arvind Saxena (DMO)',
  WAREHOUSE_MANAGER: 'Rajesh Kulkarni (Warehouse Mgr)',
  DISTRICT_ADMIN: 'Priya Nair (District Admin)',
};

function getActorContext(req: Request): { role: UserRole; actor: string } {
  const rawRole = String(req.header('x-demo-role') || 'DMO').toUpperCase() as UserRole;
  const role: UserRole = ALLOWED_ROLES.includes(rawRole) ? rawRole : 'DMO';
  const rawActor = req.header('x-demo-actor')?.trim();
  const actor = rawActor && rawActor.length <= 80 ? rawActor : DEFAULT_ACTOR_BY_ROLE[role];
  return { role, actor };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('audio/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image (register/medicine photo) or audio (voice note) files are permitted.'));
    }
  },
});

async function startServer() {
  ensureSeeded();

  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '4mb' }));

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'Sanjeevani.ai', timestamp: new Date().toISOString() });
  });

  // 1. Dashboard Summary (Command Center)
  app.get('/api/dashboard/summary', async (_req, res, next) => {
    try {
      const summary = await getDashboardSummary();
      res.json(summary);
    } catch (err) {
      next(err);
    }
  });

  // 2. Facilities
  app.get('/api/facilities', (_req, res) => {
    res.json({ facilities: listFacilities() });
  });

  // 3. Medicines Catalogue
  app.get('/api/medicines', (_req, res) => {
    res.json({ medicines: listMedicines() });
  });

  // 4. Inventory Batches & Forecasts
  app.get('/api/inventory/batches', (req, res) => {
    const facilityId = typeof req.query.facility_id === 'string' ? req.query.facility_id : undefined;
    const medicineId = typeof req.query.medicine_id === 'string' ? req.query.medicine_id : undefined;
    res.json({ batches: listBatches(facilityId, medicineId) });
  });

  app.get('/api/inventory/forecasts', (_req, res) => {
    const state = evaluateDistrictState();
    res.json({
      forecasts: state.forecasts,
      policy: state.policy,
    });
  });

  app.get('/api/inventory/demand-series', (req, res) => {
    const facilityId = String(req.query.facility_id || '');
    const medicineId = String(req.query.medicine_id || '');
    if (!facilityId || !medicineId) {
      res.status(400).json({ error: 'facility_id and medicine_id are required.' });
      return;
    }
    res.json(getMedicineDemandSeries(facilityId, medicineId));
  });

  // 5. Inventory Transactions Ledger
  app.get('/api/inventory/transactions', (req, res) => {
    const limit = Math.min(500, Math.max(10, Number(req.query.limit || 100)));
    res.json({ transactions: listTransactions(limit) });
  });

  // 6. Multimodal & Offline-First Ingestion
  app.get('/api/ingestion/submissions', (_req, res) => {
    res.json({ submissions: listDataSubmissions() });
  });

  app.post('/api/ingestion/extract', upload.single('media'), async (req, res, next) => {
    try {
      const { role, actor } = getActorContext(req);
      const facilityId = String(req.body.facility_id || 'fac_phc_rampur');
      const sourceType = (req.body.source_type || (req.file ? (req.file.mimetype.startsWith('image/') ? 'IMAGE_REGISTER' : 'AUDIO_VOICE') : 'WHATSAPP_TEXT')) as
        | 'WHATSAPP_TEXT'
        | 'IMAGE_REGISTER'
        | 'AUDIO_VOICE'
        | 'MANUAL_FORM';
      const rawText = String(req.body.raw_text || '');
      const capturedAt = req.body.captured_at ? String(req.body.captured_at) : undefined;
      const idempotencyKey = req.body.idempotency_key ? String(req.body.idempotency_key) : undefined;
      const gpsLatitude = req.body.gps_latitude !== undefined && req.body.gps_latitude !== '' ? Number(req.body.gps_latitude) : null;
      const gpsLongitude = req.body.gps_longitude !== undefined && req.body.gps_longitude !== '' ? Number(req.body.gps_longitude) : null;
      const gpsAccuracy = req.body.gps_accuracy !== undefined && req.body.gps_accuracy !== '' ? Number(req.body.gps_accuracy) : null;

      let manualItems: ExtractedLineItem[] | undefined;
      if (req.body.manual_items) {
        manualItems =
          typeof req.body.manual_items === 'string'
            ? (JSON.parse(req.body.manual_items) as ExtractedLineItem[])
            : (req.body.manual_items as ExtractedLineItem[]);
      }

      if (!rawText.trim() && !req.file && (!manualItems || manualItems.length === 0)) {
        res.status(400).json({ error: 'Provide a field message, register photo/audio, or manual entry line items.' });
        return;
      }

      const media = req.file
        ? {
            mimeType: req.file.mimetype,
            base64Data: req.file.buffer.toString('base64'),
            originalName: req.file.originalname,
          }
        : null;

      const result = await ingestRawSubmission({
        facilityId,
        sourceType,
        rawText,
        capturedAt,
        idempotencyKey,
        gpsLatitude,
        gpsLongitude,
        gpsAccuracy,
        media,
        manualItems,
        actor,
        role,
      });

      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/ingestion/approve', (req, res, next) => {
    try {
      const { role, actor } = getActorContext(req);
      const submissionId = String(req.body.submission_id || '');
      const decision = String(req.body.decision || 'APPROVE').toUpperCase() as 'APPROVE' | 'REJECT';
      if (!submissionId || (decision !== 'APPROVE' && decision !== 'REJECT')) {
        res.status(400).json({ error: 'submission_id and decision (APPROVE or REJECT) are required.' });
        return;
      }

      const result = approveOrRejectSubmission({
        submissionId,
        decision,
        editedItems: req.body.edited_items as ExtractedLineItem[] | undefined,
        reason: req.body.reason ? String(req.body.reason) : undefined,
        actor,
        role,
      });

      res.json(result);
    } catch (err) {
      next(err);
    }
  });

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

  app.post('/api/transfers/create', (req, res, next) => {
    try {
      const { role, actor } = getActorContext(req);
      const order = createTransferOrderFromRecommendation({
        sourceFacilityId: String(req.body.source_facility_id),
        destinationFacilityId: String(req.body.destination_facility_id),
        medicineId: String(req.body.medicine_id),
        batchId: String(req.body.batch_id),
        quantity: Number(req.body.quantity),
        distanceKm: Number(req.body.distance_km || 0),
        travelTimeHours: Number(req.body.travel_time_hours || 1),
        priority: (req.body.priority || 'HIGH') as 'CRITICAL' | 'HIGH' | 'MEDIUM',
        metadata: req.body.metadata || {},
        approveImmediately: Boolean(req.body.approve_immediately),
        actor,
        role,
      });
      res.status(201).json({ transfer: order });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/transfers/:id/transition', (req, res, next) => {
    try {
      const { role, actor } = getActorContext(req);
      const nextStatus = String(req.body.status || '').toUpperCase() as TransferStatus;
      const transfer = transitionTransferOrder({
        transferId: req.params.id,
        nextStatus,
        reason: req.body.reason ? String(req.body.reason) : undefined,
        actor,
        role,
      });
      res.json({ transfer });
    } catch (err) {
      next(err);
    }
  });

  // 9. Central Warehouse Purchase Orders
  app.get('/api/procurement/orders', (_req, res) => {
    res.json({ purchase_orders: listPurchaseOrders() });
  });

  app.post('/api/procurement/generate', (_req, res) => {
    const state = evaluateDistrictState();
    const orders = ensureFallbackPurchaseOrdersSaved(state.optimization.fallbackPurchaseOrders);
    res.json({ purchase_orders: orders });
  });

  app.post('/api/procurement/:id/transition', (req, res, next) => {
    try {
      const { role, actor } = getActorContext(req);
      const nextStatus = String(req.body.status || '').toUpperCase() as PurchaseOrderStatus;
      const order = transitionPurchaseOrder({
        poId: req.params.id,
        nextStatus,
        reason: req.body.reason ? String(req.body.reason) : undefined,
        actor,
        role,
      });
      res.json({ purchase_order: order });
    } catch (err) {
      next(err);
    }
  });

  // 10. Live Monsoon / Outbreak Simulator & Reset
  app.post('/api/simulator/run', (req, res, next) => {
    try {
      const { role, actor } = getActorContext(req);
      const scenario: SimulationParams = {
        weather: (req.body.weather || 'NORMAL') as SimulationParams['weather'],
        outbreak: (req.body.outbreak || 'NONE') as SimulationParams['outbreak'],
        logistics: (req.body.logistics || 'NORMAL') as SimulationParams['logistics'],
      };
      const comparison = runScenarioSimulation(scenario, actor, role);
      res.json(comparison);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/simulator/reset', (req, res, next) => {
    try {
      const { role, actor } = getActorContext(req);
      resetDemoDataset(actor, role);
      res.json({ ok: true, message: 'Suryanagar District demo dataset reset to clean baseline.' });
    } catch (err) {
      next(err);
    }
  });

  // 11. Audit Logs & Governance Policy Settings
  app.get('/api/audit-logs', (req, res) => {
    const limit = Math.min(200, Math.max(20, Number(req.query.limit || 100)));
    res.json({ logs: listAuditLogs(limit) });
  });

  app.get('/api/settings/policy', (_req, res) => {
    res.json({ policy: getPolicySettings() });
  });

  app.put('/api/settings/policy', (req, res, next) => {
    try {
      const { role, actor } = getActorContext(req);
      if (role !== 'DISTRICT_ADMIN') {
        res.status(403).json({ error: 'Only District Administrator can modify governance thresholds.' });
        return;
      }
      const updates = req.body as Partial<PolicySettings>;
      const updated = updatePolicySettings(updates, actor, role);
      res.json({ policy: updated });
    } catch (err) {
      next(err);
    }
  });

  // API error handler
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Internal server error';
    const status = message.includes('Only ') || message.includes('require DMO') ? 403 : 400;
    res.status(status).json({ error: message });
  });

  // Mount Vite middleware in dev, or serve built dist/ in production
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sanjeevani.ai server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Sanjeevani.ai server:', err);
  process.exit(1);
});
