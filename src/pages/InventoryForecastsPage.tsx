import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Snowflake, X } from 'lucide-react';
import type {
  Facility,
  ForecastItem,
  InventoryBatch,
  Medicine,
  RiskStatus,
  VedTier,
} from '../../shared/types';
import { useAppContext } from '../context/AppContext';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { apiFetch, formatDate, formatINR } from '../lib/api';
import { RiskStatusLabel, VedLabel } from '../components/StatusIndicator';

interface DemandSeriesResponse {
  forecast: ForecastItem | null;
  batches: InventoryBatch[];
  series: Array<{
    date: string;
    label: string;
    historical: number | null;
    projected: number | null;
    lower: number | null;
    upper: number | null;
  }>;
}

export function InventoryForecastsPage() {
  const { role, actor, debouncedSearch, refreshTick, notify } = useAppContext();
  const [tab, setTab] = useState<'inventory' | 'catalogue'>('inventory');
  const [forecasts, setForecasts] = useState<ForecastItem[]>([]);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [loading, setLoading] = useState(true);

  const [facilityFilter, setFacilityFilter] = useState('ALL');
  const [riskFilter, setRiskFilter] = useState<'ALL' | RiskStatus>('ALL');
  const [vedFilter, setVedFilter] = useState<'ALL' | VedTier>('ALL');

  // Detail drawer state
  const [selectedItem, setSelectedItem] = useState<ForecastItem | null>(null);
  const [seriesData, setSeriesData] = useState<DemandSeriesResponse | null>(null);
  const [loadingSeries, setLoadingSeries] = useState(false);

  const closeDetailDrawer = useCallback(() => setSelectedItem(null), []);
  const detailDrawerRef = useFocusTrap<HTMLDivElement>(Boolean(selectedItem), closeDetailDrawer);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [fcRes, facRes, medRes] = await Promise.all([
        apiFetch<{ forecasts: ForecastItem[] }>('/api/inventory/forecasts', { role, actor }),
        apiFetch<{ facilities: Facility[] }>('/api/facilities', { role, actor }),
        apiFetch<{ medicines: Medicine[] }>('/api/medicines', { role, actor }),
      ]);
      setForecasts(fcRes.forecasts);
      setFacilities(facRes.facilities);
      setMedicines(medRes.medicines);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load inventory forecasts', 'error');
    } finally {
      setLoading(false);
    }
  }, [role, actor, notify]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  const openDetailDrawer = async (item: ForecastItem) => {
    setSelectedItem(item);
    setLoadingSeries(true);
    try {
      const data = await apiFetch<DemandSeriesResponse>(
        `/api/inventory/demand-series?facility_id=${encodeURIComponent(item.facility_id)}&medicine_id=${encodeURIComponent(item.medicine_id)}`,
        { role, actor }
      );
      setSeriesData(data);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load forecast chart', 'error');
    } finally {
      setLoadingSeries(false);
    }
  };

  const filteredForecasts = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return forecasts
      .filter((f) => {
        if (facilityFilter !== 'ALL' && f.facility_id !== facilityFilter) return false;
        if (riskFilter !== 'ALL' && f.risk_status !== riskFilter) return false;
        if (vedFilter !== 'ALL' && f.ved_tier !== vedFilter) return false;
        if (!q) return true;
        return (
          f.facility_name.toLowerCase().includes(q) ||
          f.medicine_name.toLowerCase().includes(q) ||
          f.generic_salt.toLowerCase().includes(q) ||
          f.medicine_code.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const order: Record<RiskStatus, number> = { RED: 0, AMBER: 1, GREY: 2, GREEN: 3 };
        if (order[a.risk_status] !== order[b.risk_status]) {
          return order[a.risk_status] - order[b.risk_status];
        }
        return (a.days_of_stock ?? 999) - (b.days_of_stock ?? 999);
      });
  }, [forecasts, facilityFilter, riskFilter, vedFilter, debouncedSearch]);

  const selectedMedicineRecord = useMemo(
    () => (selectedItem ? medicines.find((m) => m.id === selectedItem.medicine_id) ?? null : null),
    [medicines, selectedItem]
  );

  return (
    <div className="space-y-5">
      {/* Tabs & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div
          className="inline-flex items-center gap-1 p-1 bg-[#111A30]/90 border border-slate-700/60 rounded-xl"
          role="tablist"
          aria-label="Inventory views"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'inventory'}
            onClick={() => setTab('inventory')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap transition-all ${
              tab === 'inventory'
                ? 'bg-gradient-to-r from-blue-600/90 to-blue-500/70 text-white shadow-[0_0_16px_-4px_rgba(59,130,246,0.7)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Facility Stock &amp; Forecasts ({filteredForecasts.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'catalogue'}
            onClick={() => setTab('catalogue')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap transition-all ${
              tab === 'catalogue'
                ? 'bg-gradient-to-r from-blue-600/90 to-blue-500/70 text-white shadow-[0_0_16px_-4px_rgba(59,130,246,0.7)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Medicine Catalogue ({medicines.length})
          </button>
        </div>

        {tab === 'inventory' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="Filter by facility"
              value={facilityFilter}
              onChange={(e) => setFacilityFilter(e.target.value)}
              className="bg-[#111A30] border border-slate-700/70 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-blue-500/70"
            >
              <option value="ALL">All Facilities (15)</option>
              {facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.facility_name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by risk status"
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value as 'ALL' | RiskStatus)}
              className="bg-[#111A30] border border-slate-700/70 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-blue-500/70"
            >
              <option value="ALL">All Risk States</option>
              <option value="RED">Critical (Red)</option>
              <option value="AMBER">Warning (Amber)</option>
              <option value="GREY">Stale (Grey)</option>
              <option value="GREEN">Safe (Green)</option>
            </select>

            <select
              aria-label="Filter by VED tier"
              value={vedFilter}
              onChange={(e) => setVedFilter(e.target.value as 'ALL' | VedTier)}
              className="bg-[#111A30] border border-slate-700/70 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-blue-500/70"
            >
              <option value="ALL">All VED Tiers</option>
              <option value="VITAL">VITAL</option>
              <option value="ESSENTIAL">ESSENTIAL</option>
              <option value="DESIRABLE">DESIRABLE</option>
            </select>
          </div>
        )}
      </div>

      {/* Tab 1: Facility Inventory & Forecast Grid */}
      {tab === 'inventory' && (
        <section className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-700/50 flex items-center justify-between text-xs text-slate-400">
            <span>
              Weighted Velocity = 0.60 × 7d Avg + 0.40 × 30d Avg (computed directly from DISPENSE ledger). Click any row to inspect demand chart &amp; batches.
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <caption className="sr-only">
                Facility inventory stock levels, 7-day and 30-day consumption averages, daily demand forecasts, days of stock, and risk status
              </caption>
              <thead className="bg-[#0B132B]/90 border-b border-slate-700/60 text-slate-300">
                <tr>
                  <th scope="col" className="text-left font-medium px-4 py-3">Facility</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Medicine</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">VED</th>
                  <th scope="col" className="text-right font-medium px-4 py-3">Available</th>
                  <th scope="col" className="text-right font-medium px-4 py-3">Reserved</th>
                  <th scope="col" className="text-right font-medium px-4 py-3">7d / 30d Avg</th>
                  <th scope="col" className="text-right font-medium px-4 py-3">Forecast/d</th>
                  <th scope="col" className="text-right font-medium px-4 py-3">DOS</th>
                  <th scope="col" className="text-right font-medium px-4 py-3">Reorder Pt</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Risk Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {loading ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-slate-300">
                      Computing district demand forecasts from ledger...
                    </td>
                  </tr>
                ) : filteredForecasts.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-slate-300">
                      No inventory rows match the active filters.
                    </td>
                  </tr>
                ) : (
                  filteredForecasts.map((row) => (
                    <tr
                      key={`${row.facility_id}-${row.medicine_id}`}
                      tabIndex={0}
                      onClick={() => openDetailDrawer(row)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openDetailDrawer(row);
                        }
                      }}
                      aria-label={`Inspect demand forecast for ${row.medicine_name} at ${row.facility_name}`}
                      className="hover:bg-slate-800/50 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-white">{row.facility_name}</div>
                        <div className="text-[11px] text-slate-400">{row.facility_type}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-100 flex items-center gap-1.5">
                          <span>{row.medicine_name}</span>
                          {row.cold_chain_required && (
                            <Snowflake className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-label="Cold-chain required" />
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">{row.medicine_code}</div>
                      </td>
                      <td className="px-4 py-3">
                        <VedLabel tier={row.ved_tier} />
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-white whitespace-nowrap">
                        {row.available_quantity} {row.standard_unit}s
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-blue-300">
                        {row.reserved_quantity}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                        {row.average_7d} / {row.average_30d}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-slate-100">
                        {row.forecast_daily_demand}
                        {row.weather_multiplier * row.outbreak_multiplier > 1 && (
                          <span className="ml-1 text-[10px] text-amber-300">
                            ×{(row.weather_multiplier * row.outbreak_multiplier).toFixed(2)}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-white">
                        {row.days_of_stock !== null ? `${row.days_of_stock}d` : 'N/A'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-300">
                        {row.reorder_point}
                      </td>
                      <td className="px-4 py-3">
                        <RiskStatusLabel status={row.risk_status} compact />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Tab 2: Medicine Catalogue */}
      {tab === 'catalogue' && (
        <section className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <caption className="sr-only">
                District essential medicine catalog with VED tiers, storage requirements, and substitution groups
              </caption>
              <thead className="bg-[#0B132B]/90 border-b border-slate-700/60 text-slate-300">
                <tr>
                  <th scope="col" className="text-left font-medium px-4 py-3">Code</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Medicine &amp; Salt</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Form / Route</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">VED</th>
                  <th scope="col" className="text-right font-medium px-4 py-3">Unit Cost</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Storage / Cold-Chain</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Substitution Group</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {medicines.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-800/45 transition-colors">
                    <td className="px-4 py-3 font-mono font-medium text-cyan-300 whitespace-nowrap">
                      {m.medicine_code}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-white">
                        {m.brand_name ? `${m.brand_name} (${m.generic_name})` : m.generic_name}
                      </div>
                      <div className="text-[11px] text-slate-400">{m.generic_salt}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-200">
                      {m.dosage_form} · {m.strength}
                      <div className="text-[11px] text-slate-400">
                        {m.route_of_administration} · per {m.standard_unit}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <VedLabel tier={m.ved_tier} />
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-white">
                      {formatINR(m.unit_cost_inr)}
                    </td>
                    <td className="px-4 py-3">
                      {m.cold_chain_required ? (
                        <span className="inline-flex items-center gap-1 text-cyan-300 font-medium">
                          <Snowflake className="w-3.5 h-3.5" aria-hidden="true" />
                          {m.minimum_temperature}°C–{m.maximum_temperature}°C Mandatory
                        </span>
                      ) : (
                        <span className="text-slate-300">
                          Ambient ({m.minimum_temperature}°C–{m.maximum_temperature}°C)
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-300">
                      {m.approved_substitution_group || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Medicine & Forecast Detail Drawer */}
      {selectedItem && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#040814]/70 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={`${selectedItem.medicine_name} Forecast Detail`}
        >
          <div className="flex-1" onClick={closeDetailDrawer} aria-hidden="true" />
          <div
            ref={detailDrawerRef}
            tabIndex={-1}
            className="w-full max-w-2xl bg-[#0E172E] border-l border-slate-700/70 h-full overflow-y-auto shadow-2xl focus:outline-none"
          >
            <div className="sticky top-0 z-10 bg-[#0E172E]/95 backdrop-blur-md px-6 py-4 border-b border-slate-700/60 flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <span className="text-slate-200 font-medium">{selectedItem.facility_name}</span>
                  <span aria-hidden="true">·</span>
                  <VedLabel tier={selectedItem.ved_tier} />
                  <span aria-hidden="true">·</span>
                  <RiskStatusLabel status={selectedItem.risk_status} compact />
                </div>
                <h2 className="mt-1 font-display text-lg font-bold text-white">
                  {selectedItem.medicine_name}
                </h2>
                <p className="text-xs text-slate-300">{selectedItem.generic_salt}</p>
              </div>
              <button
                type="button"
                onClick={closeDetailDrawer}
                aria-label="Close forecast detail drawer"
                className="p-2 text-slate-300 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {/* Forecast Breakdown Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs border-b border-slate-800 pb-5">
                <div>
                  <div className="text-slate-400">Available Stock</div>
                  <div className="mt-1 font-mono text-base font-bold tabular-nums text-white">
                    {selectedItem.available_quantity} {selectedItem.standard_unit}s
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Days of Stock</div>
                  <div className="mt-1 font-mono text-base font-bold tabular-nums text-cyan-300">
                    {selectedItem.days_of_stock !== null ? `${selectedItem.days_of_stock} days` : 'Unknown'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Forecast Daily Demand</div>
                  <div className="mt-1 font-mono text-base font-bold tabular-nums text-white">
                    {selectedItem.forecast_daily_demand}/day
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Reorder Point</div>
                  <div className="mt-1 font-mono text-base font-bold tabular-nums text-white">
                    {selectedItem.reorder_point} {selectedItem.standard_unit}s
                  </div>
                </div>
              </div>

              <div className="text-xs text-slate-300 bg-[#111A30] border border-slate-700/60 rounded-xl p-4 space-y-1.5">
                <div>
                  <strong className="text-white">Risk Assessment:</strong> {selectedItem.risk_reason}
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  Weighted Base = {selectedItem.weighted_daily_demand}/d (7d: {selectedItem.average_7d}, 30d: {selectedItem.average_30d}) · Weather ×{selectedItem.weather_multiplier} · Outbreak ×{selectedItem.outbreak_multiplier}
                </div>
                {selectedMedicineRecord?.approved_substitution_group && (
                  <div className="text-[11px] text-cyan-300">
                    Approved Substitution Group: <span className="font-mono font-semibold">{selectedMedicineRecord.approved_substitution_group}</span>
                  </div>
                )}
              </div>

              {/* Historical vs Projected Demand Chart (Dark Recharts) */}
              <div>
                <h3 className="font-display text-sm font-semibold text-white mb-1">
                  Historical Dispensing vs. 14-Day Projected Demand
                </h3>
                <p className="text-xs text-slate-400 mb-3">
                  Solid electric blue line shows actual daily DISPENSE ledger volume; dashed cyan line shows projected daily demand with confidence band.
                </p>

                <div
                  role="img"
                  aria-label={`Demand chart for ${selectedItem.medicine_name} at ${selectedItem.facility_name}: projected daily demand ${selectedItem.forecast_daily_demand} ${selectedItem.standard_unit}s with ${selectedItem.days_of_stock ?? 'unknown'} days of stock remaining`}
                  className="h-64 w-full border border-slate-700/60 rounded-xl p-3 bg-[#080E1E]/90"
                >
                  {loadingSeries || !seriesData ? (
                    <div className="h-full flex items-center justify-center text-xs text-slate-300">
                      Loading forecast time series...
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={seriesData.series} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.14)" />
                        <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94A3B8' }} interval={3} />
                        <YAxis tick={{ fontSize: 10, fill: '#94A3B8' }} />
                        <Tooltip
                          contentStyle={{
                            fontSize: '12px',
                            borderRadius: '10px',
                            backgroundColor: '#0B132B',
                            border: '1px solid rgba(71, 85, 105, 0.7)',
                            color: '#F8FAFC',
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="upper"
                          name="Upper Estimate"
                          stroke="none"
                          fill="#06B6D4"
                          fillOpacity={0.18}
                          connectNulls
                          isAnimationActive={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="historical"
                          name="Historical Dispensed"
                          stroke="#3B82F6"
                          strokeWidth={2.5}
                          dot={{ r: 2.5, fill: '#3B82F6' }}
                          connectNulls
                          isAnimationActive={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="projected"
                          name="Projected Daily Demand"
                          stroke="#06B6D4"
                          strokeWidth={2.5}
                          strokeDasharray="5 4"
                          dot={false}
                          connectNulls
                          isAnimationActive={false}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>

              {/* Batch-Level Inventory Breakdown */}
              <div>
                <h3 className="font-display text-sm font-semibold text-white mb-2">
                  FEFO Batch Breakdown ({seriesData?.batches.length ?? 0})
                </h3>
                <div className="border border-slate-700/60 rounded-xl overflow-x-auto bg-[#111A30]/70">
                  <table className="w-full text-xs">
                    <caption className="sr-only">
                      FEFO batch breakdown for {selectedItem.medicine_name} at {selectedItem.facility_name}
                    </caption>
                    <thead className="bg-[#0B132B] border-b border-slate-700/60 text-slate-300">
                      <tr>
                        <th scope="col" className="text-left font-medium px-3 py-2.5">Batch No</th>
                        <th scope="col" className="text-left font-medium px-3 py-2.5">Expiry Date</th>
                        <th scope="col" className="text-right font-medium px-3 py-2.5">On Hand</th>
                        <th scope="col" className="text-right font-medium px-3 py-2.5">Reserved</th>
                        <th scope="col" className="text-right font-medium px-3 py-2.5">Quarantined</th>
                        <th scope="col" className="text-left font-medium px-3 py-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {(seriesData?.batches ?? []).map((b) => (
                        <tr key={b.id} className="hover:bg-slate-800/40">
                          <td className="px-3 py-2.5 font-mono font-medium text-white">
                            {b.batch_no}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-slate-300">
                            {formatDate(b.expiry_date)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-100">
                            {b.quantity_on_hand}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-blue-300">
                            {b.quantity_reserved}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-300">
                            {b.quantity_quarantined}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] font-semibold text-emerald-300">
                            {b.storage_status}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
