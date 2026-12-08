import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Express } from 'express';
import request from 'supertest';
import { createApp } from '../app.ts';
import { closeDb } from '../db/database.ts';
import { readCache } from '../utils/cache.ts';

const TEST_DB_PATH = path.join(
  os.tmpdir(),
  `sanjeevani_integration_${process.pid}_${Date.now()}.sqlite`
);

describe('Sanjeevani.ai API Integration & Security Suite', () => {
  let app: Express;

  before(async () => {
    process.env.DATABASE_PATH = TEST_DB_PATH;
    process.env.NODE_ENV = 'test';
    closeDb();
    readCache.invalidate();
    app = await createApp({ enableVite: false, enableRateLimit: true });
  });

  after(() => {
    closeDb();
    for (const suffix of ['', '-wal', '-shm']) {
      fs.rmSync(`${TEST_DB_PATH}${suffix}`, { force: true });
    }
  });

  it('returns hardened Helmet security headers and rate-limit headers on /api/health', async () => {
    const res = await request(app).get('/api/health').expect(200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.service, 'Sanjeevani.ai');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-frame-options'], 'SAMEORIGIN');
    assert.equal(res.headers['referrer-policy'], 'strict-origin-when-cross-origin');
    assert.ok(
      typeof res.headers['content-security-policy'] === 'string' &&
        res.headers['content-security-policy'].includes('basemaps.cartocdn.com'),
      'Expected CSP header permitting CartoDB map tiles'
    );
    assert.ok(
      res.headers['ratelimit'] || res.headers['ratelimit-limit'],
      'Expected standard RateLimit header'
    );
  });

  it('enforces CORS allowlist (blocks untrusted origins, permits localhost)', async () => {
    const blocked = await request(app)
      .get('/api/health')
      .set('Origin', 'https://evil.example.com')
      .expect(403);
    assert.equal(blocked.body.code, 'FORBIDDEN');
    assert.equal(blocked.headers['access-control-allow-origin'], undefined);

    const allowed = await request(app)
      .get('/api/health')
      .set('Origin', 'http://localhost:3000')
      .expect(200);
    assert.equal(allowed.headers['access-control-allow-origin'], 'http://localhost:3000');
  });

  it('rejects malformed inputs with HTTP 400 Zod validation errors', async () => {
    // 1. Invalid query ID format
    const badQuery = await request(app)
      .get('/api/inventory/batches?facility_id=bad;DROP%20TABLE')
      .expect(400);
    assert.equal(badQuery.body.code, 'VALIDATION_ERROR');

    // 2. Negative transfer quantity & identical source/destination
    const badTransfer = await request(app)
      .post('/api/transfers/create')
      .set('x-demo-role', 'DMO')
      .send({
        source_facility_id: 'fac_chc_central',
        destination_facility_id: 'fac_chc_central',
        medicine_id: 'med_ors',
        batch_id: 'bat_chc_ors_e1',
        quantity: -10,
      })
      .expect(400);
    assert.equal(badTransfer.body.code, 'VALIDATION_ERROR');

    // 3. Invalid transfer transition enum
    const badTransition = await request(app)
      .post('/api/transfers/trf_sample/transition')
      .set('x-demo-role', 'DMO')
      .send({ status: 'HACKED_STATE' })
      .expect(400);
    assert.equal(badTransition.body.code, 'VALIDATION_ERROR');

    // 4. Out-of-range policy threshold + unknown strict property
    const badPolicy = await request(app)
      .put('/api/settings/policy')
      .set('x-demo-role', 'DISTRICT_ADMIN')
      .send({ aiConfidenceThreshold: 2.5, unknownField: 'inject' })
      .expect(400);
    assert.equal(badPolicy.body.code, 'VALIDATION_ERROR');
  });

  it('enforces RBAC role authorization (HTTP 403 Forbidden for unauthorized roles)', async () => {
    // PHC_OPERATOR cannot update governance policy
    const policyRes = await request(app)
      .put('/api/settings/policy')
      .set('x-demo-role', 'PHC_OPERATOR')
      .send({ aiConfidenceThreshold: 0.85 })
      .expect(403);
    assert.equal(policyRes.body.code, 'FORBIDDEN');

    // PHC_OPERATOR cannot reset demo dataset
    const resetRes = await request(app)
      .post('/api/simulator/reset')
      .set('x-demo-role', 'PHC_OPERATOR')
      .expect(403);
    assert.equal(resetRes.body.code, 'FORBIDDEN');

    // PHC_OPERATOR cannot approve transfers immediately
    const batchesRes = await request(app)
      .get('/api/inventory/batches?facility_id=fac_chc_central&medicine_id=med_ors')
      .expect(200);
    const activeBatch = (batchesRes.body.batches as Array<{ id: string }>)[0];
    assert.ok(activeBatch);

    const trfRes = await request(app)
      .post('/api/transfers/create')
      .set('x-demo-role', 'PHC_OPERATOR')
      .send({
        source_facility_id: 'fac_chc_central',
        destination_facility_id: 'fac_phc_rampur',
        medicine_id: 'med_ors',
        batch_id: activeBatch.id,
        quantity: 5,
        approve_immediately: true,
      })
      .expect(403);
    assert.equal(trfRes.body.code, 'FORBIDDEN');

    // PHC_OPERATOR cannot approve a purchase order
    const poList = await request(app).get('/api/procurement/orders').expect(200);
    const firstPo = (poList.body.purchase_orders as Array<{ id: string }>)[0];
    if (firstPo) {
      const poRes = await request(app)
        .post(`/api/procurement/${firstPo.id}/transition`)
        .set('x-demo-role', 'PHC_OPERATOR')
        .send({ status: 'APPROVED' })
        .expect(403);
      assert.equal(poRes.body.code, 'FORBIDDEN');
    }
  });

  it('returns clean HTTP 404 JSON without leaking stack traces for unknown resources and routes', async () => {
    const unknownTrf = await request(app)
      .post('/api/transfers/nonexistent_trf_999/transition')
      .set('x-demo-role', 'DMO')
      .send({ status: 'APPROVED' })
      .expect(404);
    assert.equal(unknownTrf.body.code, 'NOT_FOUND');
    assert.equal(unknownTrf.body.stack, undefined);

    const unknownPo = await request(app)
      .post('/api/procurement/nonexistent_po_999/transition')
      .set('x-demo-role', 'DMO')
      .send({ status: 'APPROVED' })
      .expect(404);
    assert.equal(unknownPo.body.code, 'NOT_FOUND');

    const unknownSub = await request(app)
      .post('/api/ingestion/approve')
      .set('x-demo-role', 'DMO')
      .send({ submission_id: 'nonexistent_sub_999', decision: 'APPROVE' })
      .expect(404);
    assert.equal(unknownSub.body.code, 'NOT_FOUND');

    const unknownRoute = await request(app).get('/api/does-not-exist').expect(404);
    assert.equal(unknownRoute.body.code, 'NOT_FOUND');
  });

  it('sanitizes XSS payloads on ingestion and enforces idempotency duplicate protection', async () => {
    const idempKey = `test_idemp_${Date.now()}`;
    const first = await request(app)
      .post('/api/ingestion/extract')
      .set('x-demo-role', 'PHC_OPERATOR')
      .send({
        facility_id: 'fac_phc_rampur',
        source_type: 'WHATSAPP_TEXT',
        raw_text: '<script>alert("pwned")</script>Aaj 10 ORS packets distribute hue',
        idempotency_key: idempKey,
      })
      .expect(201);

    assert.equal(first.body.duplicate, false);
    assert.equal(
      String(first.body.submission.raw_payload_reference).includes('<script>'),
      false,
      'Script tag must be stripped before persistence'
    );

    const second = await request(app)
      .post('/api/ingestion/extract')
      .set('x-demo-role', 'PHC_OPERATOR')
      .send({
        facility_id: 'fac_phc_rampur',
        source_type: 'WHATSAPP_TEXT',
        raw_text: 'Aaj 10 ORS packets distribute hue',
        idempotency_key: idempKey,
      })
      .expect(200);

    assert.equal(second.body.duplicate, true);
    assert.equal(second.body.submission.id, first.body.submission.id);
  });

  it('blocks disallowed upload MIME types and path-traversal filenames', async () => {
    const badMime = await request(app)
      .post('/api/ingestion/extract')
      .field('facility_id', 'fac_phc_rampur')
      .attach('media', Buffer.from('MZ-fake-binary'), {
        filename: 'malware.exe',
        contentType: 'application/x-msdownload',
      })
      .expect(400);
    assert.equal(badMime.body.code, 'VALIDATION_ERROR');

    const pathTraversal = await request(app)
      .post('/api/ingestion/extract')
      .field('facility_id', 'fac_phc_rampur')
      .attach('media', Buffer.from('fake-png-bytes'), {
        filename: '..evil_traversal.png',
        contentType: 'image/png',
      })
      .expect(400);
    assert.equal(pathTraversal.body.code, 'VALIDATION_ERROR');
  });

  it('enforces atomic batch reservation under concurrent transfer approvals (returns 409 on over-allocation)', async () => {
    const batchesRes = await request(app)
      .get('/api/inventory/batches?facility_id=fac_chc_central&medicine_id=med_ors')
      .expect(200);

    const batches = batchesRes.body.batches as Array<{
      id: string;
      quantity_on_hand: number;
      quantity_reserved: number;
      quantity_quarantined: number;
      storage_status: string;
    }>;
    const target = batches.find(
      (b) =>
        b.storage_status === 'ACTIVE' &&
        b.quantity_on_hand - b.quantity_reserved - b.quantity_quarantined >= 20
    );
    assert.ok(target, 'Expected an active batch with at least 20 available units');

    const available =
      target.quantity_on_hand - target.quantity_reserved - target.quantity_quarantined;
    const reqQty = Math.floor(available * 0.7);

    const payload = {
      source_facility_id: 'fac_chc_central',
      destination_facility_id: 'fac_phc_rampur',
      medicine_id: 'med_ors',
      batch_id: target.id,
      quantity: reqQty,
      approve_immediately: true,
    };

    const [r1, r2] = await Promise.all([
      request(app).post('/api/transfers/create').set('x-demo-role', 'DMO').send(payload),
      request(app).post('/api/transfers/create').set('x-demo-role', 'DMO').send(payload),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);

    const conflictResp = r1.status === 409 ? r1 : r2;
    assert.equal(conflictResp.body.code, 'CONFLICT');

    // Confirm reserved never exceeds on-hand
    const verifyRes = await request(app)
      .get('/api/inventory/batches?facility_id=fac_chc_central&medicine_id=med_ors')
      .expect(200);
    const updated = (verifyRes.body.batches as typeof batches).find((b) => b.id === target.id);
    assert.ok(updated);
    assert.ok(updated.quantity_reserved <= updated.quantity_on_hand);
  });

  it('serves cached read endpoints and invalidates cache across simulator run and reset lifecycle', async () => {
    // Warm read caches
    const summary1 = await request(app).get('/api/dashboard/summary').expect(200);
    assert.equal(summary1.body.active_scenario.weather, 'NORMAL');

    const facilitiesRes = await request(app).get('/api/facilities').expect(200);
    assert.ok(Array.isArray(facilitiesRes.body.facilities) && facilitiesRes.body.facilities.length >= 8);

    const recRes = await request(app).get('/api/redistribution/recommendations').expect(200);
    assert.ok(Array.isArray(recRes.body.recommendations));
    assert.ok(Array.isArray(recRes.body.rejected_candidates));

    // Run Monsoon/Outbreak cascade simulation (Scenario E)
    const simRes = await request(app)
      .post('/api/simulator/run')
      .set('x-demo-role', 'DMO')
      .send({
        weather: 'HEAVY',
        outbreak: 'MEDIUM',
        logistics: 'MONSOON_BLOCKAGE',
      })
      .expect(200);

    assert.ok(simRes.body.after.red_facilities >= simRes.body.before.red_facilities);
    assert.ok(Array.isArray(simRes.body.facility_deltas) && simRes.body.facility_deltas.length > 0);

    // Cache must have invalidated automatically after POST /api/simulator/run
    const summary2 = await request(app).get('/api/dashboard/summary').expect(200);
    assert.equal(summary2.body.active_scenario.weather, 'HEAVY');
    assert.equal(summary2.body.active_scenario.logistics, 'MONSOON_BLOCKAGE');

    // Reset back to baseline
    await request(app)
      .post('/api/simulator/reset')
      .set('x-demo-role', 'DMO')
      .expect(200);

    const summary3 = await request(app).get('/api/dashboard/summary').expect(200);
    assert.equal(summary3.body.active_scenario.weather, 'NORMAL');
    assert.equal(summary3.body.active_scenario.outbreak, 'NONE');
  });
});
