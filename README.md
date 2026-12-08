# Sanjeevani.ai

**Predict • Balance • Prevent — AI-Powered Predictive Healthcare Inventory & Lateral Redistribution Network**

Sanjeevani.ai prevents last-mile essential medicine stockouts across Primary Health Centres (PHCs), Sub-Centres (SCs), Community Health Centres (CHCs), and Jan Aushadhi Kendras. Instead of waiting 7–14 days for reactive central warehouse replenishment while nearby clinics hold expiring surplus batches, Sanjeevani.ai predicts shortages early, recommends clinically safe lateral transfers, and gives District Medical Officers (DMOs) a live geospatial Command Center.

> **Clinical Governance Boundary:** Sanjeevani.ai is a decision-support platform. Physical transfers, purchase orders, and clinically equivalent substitutions always require authorized human approval and remain fully audited.

---

## System Architecture

```mermaid
flowchart LR
  subgraph Client["React 19 + Vite SPA (Lazy Route & Chart Chunks)"]
    UI["Dark-Mode Command Center\n(Leaflet Map • Recharts • Offline Queue • WCAG 2.1 AA)"]
  end

  subgraph Edge["Hardened Express API (server/app.ts)"]
    SEC["Helmet CSP • CORS Allowlist • Compression\nTiered Rate Limits • 1MB JSON / 5MB Upload Guard"]
    VAL["Zod Validation • XSS Sanitization • RBAC\n30s TTL Read Cache + Auto Mutation Invalidation"]
  end

  subgraph Core["Domain Services & O(1) Engines"]
    SVC["ArogyaFlow Service\n(Atomic Stock Reservation • Audit Trail)"]
    ENG1["Forecasting Engine\n(Weighted 7d/30d • Weather/Outbreak • Stale GREY)"]
    ENG2["10-Stage Redistribution Engine\n(VED • Cold-Chain • FEFO • Donor Protection)"]
    ENG3["Multimodal AI Ingestion\n(Gemini + Deterministic Hinglish Fallback)"]
  end

  subgraph Data["Persistence Layer (server/repositories)"]
    REPO["Parameterized SQL Repository"]
    DB[("SQLite WAL Mode\nComposite Indexes • FK Constraints")]
  end

  UI -->|HTTPS / JSON| SEC --> VAL --> SVC
  SVC --> ENG1 & ENG2 & ENG3
  SVC --> REPO --> DB
```

---

## Problem-to-Implementation Traceability Table

| Problem Statement Requirement / Scenario | Implementation Module(s) | Core Algorithm / Rule | API Endpoint(s) |
| :--- | :--- | :--- | :--- |
| **1. Natural-Language & Offline-First Field Capture** | `src/pages/SmartIngestionPage.tsx`, `src/lib/offlineQueue.ts`, `server/engines/ingestion.ts` | Offline IndexedDB/localStorage sync queue with idempotency keys; Hinglish text, register photo, and voice note capture | `POST /api/ingestion/extract`, `GET /api/ingestion/submissions` |
| **2. AI Structured Extraction + Human-in-the-Loop Safety** | `server/engines/ingestion.ts`, `server/services/arogyaflowService.ts` | Gemini multimodal extraction with deterministic regex fallback; submissions below policy confidence threshold route to mandatory human review before ledger posting | `POST /api/ingestion/extract`, `POST /api/ingestion/approve` |
| **3. Consumption Velocity & Dynamic Days of Stock (DOS)** | `server/engines/forecasting.ts` | Weighted daily demand (`0.60 × Avg7D + 0.40 × Avg30D`), `DOS = Available / AdjustedDemand`, safe zero-demand handling (`null`, never `Infinity`), dynamic reorder points | `GET /api/inventory/forecasts`, `GET /api/inventory/demand-series`, `POST /api/forecast/recalculate` |
| **4. Predictive Risk Classification & Weather/Outbreak Multipliers** | `server/engines/forecasting.ts`, `server/services/weatherService.ts` | Open-Meteo rainfall/temperature signals + outbreak surges amplify demand for vector/water-borne & heat-sensitive medicines; classifies `RED`, `AMBER`, `GREEN`, `GREY` | `GET /api/dashboard/summary`, `POST /api/simulator/run` |
| **5. 10-Stage Lateral Redistribution Optimization** | `server/engines/redistribution.ts` | O(1) indexed matching across VED priority (`VITAL` → `ESSENTIAL` → `DESIRABLE`), medicine compatibility, cold-chain verification, donor protection, FEFO expiry rescue, and Haversine route checks | `GET /api/redistribution/recommendations`, `POST /api/redistribution/run` |
| **6. Transfer Orders & Fallback Central Warehouse POs** | `server/services/arogyaflowService.ts`, `src/pages/RedistributionPage.tsx` | Atomic `BEGIN IMMEDIATE` stock reservation (`409` on over-allocation), role-gated approval/dispatch/receipt transitions, automatic fallback central PO generation | `POST /api/transfers/create`, `POST /api/transfers/:id/transition`, `GET /api/procurement/orders`, `POST /api/procurement/:id/transition` |
| **7. Geospatial DMO Command Center** | `src/pages/CommandCenterPage.tsx`, `src/components/DistrictMap.tsx`, `src/components/StockoutForecastChart.tsx` | Dark-mode Leaflet geospatial risk map, animated transfer corridors, 14-day stockout projection chart, facility detail drawer, and role-switched governance controls | `GET /api/dashboard/summary`, `GET /api/facilities` |
| **8. Live Monsoon / Outbreak Cascade Simulator** | `src/pages/SimulatorPage.tsx`, `server/services/arogyaflowService.ts` | Real-time before/after district risk delta comparison under heavy rainfall, outbreak surges, and `MONSOON_PRONE` route blockages + one-click baseline reset | `POST /api/simulator/run`, `POST /api/simulator/reset` |
| **Scenario A — FEFO ORS Expiry Rescue** | `server/db/seed.ts`, `server/engines/redistribution.ts` | Transfers earliest-expiring eligible batch (`ORS-2026-E1`) from CHC Central to PHC Rampur before expiry, computing ₹ wastage saved | `GET /api/redistribution/recommendations` |
| **Scenario B — Donor Protection Guardrail** | `server/engines/redistribution.ts` | Rejects SC Bhojpur as donor (`DONOR_PROTECTION`) because available stock falls below its own protection horizon + safety buffer | `GET /api/redistribution/recommendations` |
| **Scenario C — Cold-Chain Hard Constraint** | `server/engines/redistribution.ts` | Hard-blocks Insulin Glargine transfer to SC Devgarh (`COLD_CHAIN_VIOLATION`) because recipient lacks verified `2–8 °C` cold storage | `GET /api/redistribution/recommendations` |
| **Scenario D — Approved Generic Substitution** | `server/engines/redistribution.ts` | Matches `Amoxicillin 500mg (Generic)` to `Mox-500` within `AMOX_500_CAP` group with identical strength/form/route and flags mandatory DMO clinical sign-off | `GET /api/redistribution/recommendations` |
| **Scenario E — Monsoon Outbreak Cascade** | `server/engines/forecasting.ts`, `server/engines/redistribution.ts` | Under `HEAVY` rain + `MEDIUM` outbreak + `MONSOON_BLOCKAGE`, elevates multiple clinics to `RED` and blocks `MONSOON_PRONE` corridors (`ROUTE_BLOCKED`) | `POST /api/simulator/run` |
| **Scenario F — Fallback Central Purchase Order** | `server/engines/redistribution.ts`, `server/services/arogyaflowService.ts` | Auto-generates a `CRITICAL` Central Warehouse PO for Artemether-Lumefantrine at PHC Kalyani when no safe local donor exists | `GET /api/procurement/orders` |
| **Scenario G — Stale Data `GREY` Exclusion** | `server/engines/forecasting.ts`, `server/engines/redistribution.ts` | Always classifies SC Chandpur (>72h stale) as `GREY` (never `GREEN`) and blocks unsafe automated donor pulls (`STALE_DATA`) | `GET /api/inventory/forecasts`, `GET /api/redistribution/recommendations` |

---

## Local Setup & Environment Variables

Copy `.env.example` to `.env` and configure as needed:

```bash
cp .env.example .env
npm install
npm run dev
```

| Variable | Required | Description |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | Optional | Enables live Gemini multimodal extraction for register photos, voice notes, and Hinglish messages (falls back cleanly to deterministic NLP when unset). |
| `PORT` | Optional | HTTP server port (defaults to `3000`). |
| `NODE_ENV` | Optional | `development`, `production`, or `test`. |
| `DATABASE_PATH` | Optional | SQLite database file path (defaults to `./data/arogyaflow.sqlite`). |
| `ALLOWED_ORIGINS` | Optional | Comma-separated CORS origin allowlist (localhost, `.onrender.com`, `.run.app`, and AI Studio origins are permitted safely by default). |
| `LOG_LEVEL` | Optional | Structured JSON log threshold (`debug`, `info`, `warn`, `error`). |

---

## Verification & Quality Scripts

```bash
# Strict TypeScript check (zero errors, zero implicit any)
npm run typecheck

# Full unit + API integration & security test suite
npm test

# Production Vite build (splits vendor, leaflet, and recharts chunks)
npm run build
```

---

## Production Deployment (Render / Node.js v22+)

1. **Build Command:** `npm install && npm run build`
2. **Start Command:** `npm start` (runs `node server.ts` natively with Node.js v22 ESM + TypeScript execution — zero separate backend compile step required).
3. **Health Check Path:** `/api/health`
4. **Environment:** Set `NODE_ENV=production`, `ALLOWED_ORIGINS=https://your-domain.onrender.com`, and optionally `GEMINI_API_KEY` and a persistent disk path for `DATABASE_PATH`.
