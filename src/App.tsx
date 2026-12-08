/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import { Layout } from './components/Layout';
import { CommandCenterPage } from './pages/CommandCenterPage';
import { RedistributionPage } from './pages/RedistributionPage';
import { SmartIngestionPage } from './pages/SmartIngestionPage';
import { InventoryForecastsPage } from './pages/InventoryForecastsPage';
import { SimulatorPage } from './pages/SimulatorPage';
import { AuditSettingsPage } from './pages/AuditSettingsPage';

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <Layout>
          <Routes>
            <Route path="/" element={<CommandCenterPage />} />
            <Route path="/redistribution" element={<RedistributionPage />} />
            <Route path="/ingestion" element={<SmartIngestionPage />} />
            <Route path="/inventory" element={<InventoryForecastsPage />} />
            <Route path="/simulator" element={<SimulatorPage />} />
            <Route path="/audit" element={<AuditSettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout>
      </BrowserRouter>
    </AppProvider>
  );
}
