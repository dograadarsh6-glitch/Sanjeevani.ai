/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { AppProvider } from './context/AppContext';

const CommandCenterPage = lazy(() =>
  import('./pages/CommandCenterPage').then((m) => ({ default: m.CommandCenterPage }))
);
const RedistributionPage = lazy(() =>
  import('./pages/RedistributionPage').then((m) => ({ default: m.RedistributionPage }))
);
const SmartIngestionPage = lazy(() =>
  import('./pages/SmartIngestionPage').then((m) => ({ default: m.SmartIngestionPage }))
);
const InventoryForecastsPage = lazy(() =>
  import('./pages/InventoryForecastsPage').then((m) => ({ default: m.InventoryForecastsPage }))
);
const SimulatorPage = lazy(() =>
  import('./pages/SimulatorPage').then((m) => ({ default: m.SimulatorPage }))
);
const AuditSettingsPage = lazy(() =>
  import('./pages/AuditSettingsPage').then((m) => ({ default: m.AuditSettingsPage }))
);

function RouteLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[55vh] flex-col items-center justify-center gap-3 rounded-2xl border border-slate-700/50 bg-[#111A30]/80 p-8 backdrop-blur-md"
    >
      <div
        aria-hidden="true"
        className="h-9 w-9 animate-spin rounded-full border-2 border-cyan-400/30 border-t-cyan-400"
      />
      <p className="text-sm font-medium text-slate-300">Loading module…</p>
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <Layout>
          <Suspense fallback={<RouteLoadingFallback />}>
            <Routes>
              <Route path="/" element={<CommandCenterPage />} />
              <Route path="/redistribution" element={<RedistributionPage />} />
              <Route path="/ingestion" element={<SmartIngestionPage />} />
              <Route path="/inventory" element={<InventoryForecastsPage />} />
              <Route path="/simulator" element={<SimulatorPage />} />
              <Route path="/audit" element={<AuditSettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </Layout>
      </BrowserRouter>
    </AppProvider>
  );
}
