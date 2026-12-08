import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  CloudRain,
  Play,
  RotateCcw,
  Truck,
} from 'lucide-react';
import type {
  LogisticsScenario,
  OutbreakScenario,
  SimulationComparison,
  SimulationParams,
  WeatherScenario,
} from '../../shared/types';
import { useAppContext } from '../context/AppContext';
import { apiFetch, formatINR } from '../lib/api';
import { RiskStatusLabel, VedLabel } from '../components/StatusIndicator';

const WEATHER_OPTIONS: Array<{ value: WeatherScenario; label: string; hint: string }> = [
  { value: 'NORMAL', label: 'Normal', hint: '1.0× baseline' },
  { value: 'MODERATE', label: 'Moderate Rain', hint: '1.25× ORS/Vector' },
  { value: 'HEAVY', label: 'Heavy Rainfall', hint: '1.60× ORS/Vector' },
  { value: 'EXTREME', label: 'Extreme Rainfall', hint: '2.00× ORS/Vector' },
];

const OUTBREAK_OPTIONS: Array<{ value: OutbreakScenario; label: string; hint: string }> = [
  { value: 'NONE', label: 'None', hint: '1.0× baseline' },
  { value: 'LOW', label: 'Low Alert', hint: '1.25× surge' },
  { value: 'MEDIUM', label: 'Medium Outbreak', hint: '1.55× surge' },
  { value: 'HIGH', label: 'High Outbreak', hint: '2.10× surge' },
];

const LOGISTICS_OPTIONS: Array<{ value: LogisticsScenario; label: string; hint: string }> = [
  { value: 'NORMAL', label: 'Normal Roads', hint: 'All corridors open' },
  { value: 'RURAL_DISRUPTION', label: 'Rural Road Disruption', hint: 'Slower rural transit' },
  { value: 'MONSOON_BLOCKAGE', label: 'Monsoon Route Blockage', hint: 'Blocks flood-prone links' },
  { value: 'CENTRAL_WAREHOUSE_DELAY', label: 'Delayed Central Warehouse', hint: '+5d central lead time' },
];

export function SimulatorPage() {
  const { role, actor, triggerRefresh, resetDemo, notify } = useAppContext();
  const [params, setParams] = useState<SimulationParams>({
    weather: 'HEAVY',
    outbreak: 'MEDIUM',
    logistics: 'MONSOON_BLOCKAGE',
  });
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SimulationComparison | null>(null);

  const runSimulation = async (overrideParams?: SimulationParams) => {
    const target = overrideParams ?? params;
    setRunning(true);
    try {
      const comparison = await apiFetch<SimulationComparison>('/api/simulator/run', {
        method: 'POST',
        role,
        actor,
        body: target,
      });
      setResult(comparison);
      triggerRefresh();
      notify(
        `Simulation executed: ${comparison.before.red_facilities} → ${comparison.after.red_facilities} critical facilities, ${comparison.after.recommended_transfers} transfers & ${comparison.after.fallback_pos} central POs computed.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Simulation failed', 'error');
    } finally {
      setRunning(false);
    }
  };

  const handleReset = async () => {
    setParams({ weather: 'NORMAL', outbreak: 'NONE', logistics: 'NORMAL' });
    setResult(null);
    await resetDemo();
  };

  const routeBlockedRejections = result
    ? result.rejected_candidates.filter((r) => r.rejection_stage === 'ROUTE_BLOCKED')
    : [];

  return (
    <div className="space-y-6">
      {/* Control Deck */}
      <section className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-700/50 pb-4">
          <div>
            <h2 className="font-display text-base font-bold text-white">
              Live Monsoon, Outbreak &amp; Logistics Stress-Test Simulator
            </h2>
            <p className="mt-1 text-xs text-slate-400 max-w-3xl leading-relaxed">
              Invokes the live backend forecasting and 10-stage redistribution engine against Suryanagar District inventory. Multipliers shown below are configurable simulation parameters for operational preparedness, not clinically validated epidemiological constants.
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B132B] border border-slate-700/70 rounded-xl hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
              <span>Reset to Baseline</span>
            </button>
            <button
              type="button"
              disabled={running}
              onClick={() => runSimulation()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 rounded-xl shadow-[0_0_18px_-4px_rgba(59,130,246,0.7)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{running ? 'Recalculating District...' : 'Run Live Simulation'}</span>
            </button>
          </div>
        </div>

        {/* 3 Parameter Selector Groups */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Weather */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <CloudRain className="w-4 h-4 text-cyan-400" aria-hidden="true" />
              <span>1. Weather Signal (Rainfall / Vector Surge)</span>
            </div>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Weather signal severity">
              {WEATHER_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={params.weather === opt.value}
                  onClick={() => setParams((p) => ({ ...p, weather: opt.value }))}
                  className={`text-left px-3 py-2.5 rounded-xl border text-xs transition-all cursor-pointer ${
                    params.weather === opt.value
                      ? 'bg-gradient-to-r from-blue-600/80 to-cyan-600/50 text-white border-blue-400/50 shadow-[0_0_18px_-6px_rgba(59,130,246,0.7)]'
                      : 'bg-[#0B132B]/80 text-slate-200 border-slate-700/60 hover:border-slate-500'
                  }`}
                >
                  <div className="font-semibold">{opt.label}</div>
                  <div
                    className={`text-[11px] font-mono mt-0.5 ${
                      params.weather === opt.value ? 'text-cyan-200' : 'text-slate-300'
                    }`}
                  >
                    {opt.hint}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Outbreak */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-amber-400" aria-hidden="true" />
              <span>2. Disease Outbreak Signal</span>
            </div>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Disease outbreak severity">
              {OUTBREAK_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={params.outbreak === opt.value}
                  onClick={() => setParams((p) => ({ ...p, outbreak: opt.value }))}
                  className={`text-left px-3 py-2.5 rounded-xl border text-xs transition-all cursor-pointer ${
                    params.outbreak === opt.value
                      ? 'bg-gradient-to-r from-amber-600/80 to-orange-600/50 text-white border-amber-400/50 shadow-[0_0_18px_-6px_rgba(245,158,11,0.65)]'
                      : 'bg-[#0B132B]/80 text-slate-200 border-slate-700/60 hover:border-slate-500'
                  }`}
                >
                  <div className="font-semibold">{opt.label}</div>
                  <div
                    className={`text-[11px] font-mono mt-0.5 ${
                      params.outbreak === opt.value ? 'text-amber-100' : 'text-slate-300'
                    }`}
                  >
                    {opt.hint}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Logistics */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <Truck className="w-4 h-4 text-indigo-400" aria-hidden="true" />
              <span>3. Road &amp; Warehouse Logistics</span>
            </div>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Road and warehouse logistics">
              {LOGISTICS_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={params.logistics === opt.value}
                  onClick={() => setParams((p) => ({ ...p, logistics: opt.value }))}
                  className={`text-left px-3 py-2.5 rounded-xl border text-xs transition-all cursor-pointer ${
                    params.logistics === opt.value
                      ? 'bg-gradient-to-r from-indigo-600/80 to-violet-600/50 text-white border-indigo-400/50 shadow-[0_0_18px_-6px_rgba(99,102,241,0.7)]'
                      : 'bg-[#0B132B]/80 text-slate-200 border-slate-700/60 hover:border-slate-500'
                  }`}
                >
                  <div className="font-semibold">{opt.label}</div>
                  <div
                    className={`text-[11px] mt-0.5 ${
                      params.logistics === opt.value ? 'text-indigo-100' : 'text-slate-300'
                    }`}
                  >
                    {opt.hint}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Simulation Results: Before vs After Comparison */}
      {!result ? (
        <div className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl p-10 text-center space-y-3">
          <div className="text-base font-display font-semibold text-white">
            Ready to Run Scenario E (Monsoon Outbreak Cascade)
          </div>
          <p className="text-xs text-slate-400 max-w-xl mx-auto leading-relaxed">
            Click <strong className="text-slate-200">Run Live Simulation</strong> above to stress-test Suryanagar District under Heavy Rainfall + Medium Outbreak + Monsoon Route Blockage and compare Before vs. After DOS, risk transitions, and recomputed transfers.
          </p>
          <button
            type="button"
            onClick={() =>
              runSimulation({
                weather: 'HEAVY',
                outbreak: 'MEDIUM',
                logistics: 'MONSOON_BLOCKAGE',
              })
            }
            className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 rounded-xl shadow-[0_0_20px_-4px_rgba(59,130,246,0.7)] cursor-pointer mt-1"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Run Scenario E Preset Now</span>
          </button>
        </div>
      ) : (
        <div className="space-y-5" aria-live="polite">
          {/* Before vs After Summary Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#111A30]/80 backdrop-blur-md border border-red-500/35 rounded-2xl p-5">
              <div className="text-xs text-slate-400">Critical Facilities (Red)</div>
              <div className="mt-1.5 flex items-center gap-2 font-mono text-2xl font-bold tabular-nums">
                <span className="text-slate-400">{result.before.red_facilities}</span>
                <ArrowRight className="w-4 h-4 text-red-400" aria-hidden="true" />
                <span className="text-red-300">{result.after.red_facilities}</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                Safe facilities: {result.before.safe_facilities} → {result.after.safe_facilities}
              </div>
            </div>

            <div className="bg-[#111A30]/80 backdrop-blur-md border border-amber-500/35 rounded-2xl p-5">
              <div className="text-xs text-slate-400">Warning Facilities (Amber)</div>
              <div className="mt-1.5 flex items-center gap-2 font-mono text-2xl font-bold tabular-nums">
                <span className="text-slate-400">{result.before.amber_facilities}</span>
                <ArrowRight className="w-4 h-4 text-amber-400" aria-hidden="true" />
                <span className="text-amber-300">{result.after.amber_facilities}</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                Stale facilities unchanged: {result.after.stale_facilities}
              </div>
            </div>

            <div className="bg-[#111A30]/80 backdrop-blur-md border border-cyan-500/35 rounded-2xl p-5">
              <div className="text-xs text-slate-400">Lateral Transfer Proposals</div>
              <div className="mt-1.5 flex items-center gap-2 font-mono text-2xl font-bold tabular-nums">
                <span className="text-slate-400">{result.before.recommended_transfers}</span>
                <ArrowRight className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                <span className="text-cyan-300">{result.after.recommended_transfers}</span>
              </div>
              <div className="mt-1 text-[11px] text-emerald-300 font-mono">
                FEFO savings: {formatINR(result.after.expiry_wastage_saved_inr)}
              </div>
            </div>

            <div className="bg-[#111A30]/80 backdrop-blur-md border border-indigo-500/35 rounded-2xl p-5">
              <div className="text-xs text-slate-400">Central Warehouse POs Triggered</div>
              <div className="mt-1.5 flex items-center gap-2 font-mono text-2xl font-bold tabular-nums">
                <span className="text-slate-400">{result.before.fallback_pos}</span>
                <ArrowRight className="w-4 h-4 text-indigo-400" aria-hidden="true" />
                <span className="text-indigo-200">{result.after.fallback_pos}</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                Route blockages detected: {routeBlockedRejections.length}
              </div>
            </div>
          </section>

          {/* Before vs After Facility Delta Table */}
          <section className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-700/50 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-white">
                  Before vs. After Facility Impact Cascade ({result.facility_deltas.length} SKU shifts)
                </h3>
                <p className="text-xs text-slate-400">
                  Live Command Center map and Redistribution queue have been updated with this active scenario.
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs">
                <Link to="/" className="font-semibold text-cyan-400 hover:text-cyan-300">
                  Inspect on District Map →
                </Link>
                <Link to="/redistribution" className="font-medium text-slate-300 hover:text-white">
                  Review Recomputed Orders →
                </Link>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <caption className="sr-only">
                  Before and after simulation impact cascade showing facility SKU demand multiplier, days of stock shift, risk change, and triggered action
                </caption>
                <thead className="bg-[#0B132B]/90 border-b border-slate-700/60 text-slate-300">
                  <tr>
                    <th scope="col" className="text-left font-medium px-4 py-3">Facility</th>
                    <th scope="col" className="text-left font-medium px-4 py-3">Medicine</th>
                    <th scope="col" className="text-left font-medium px-4 py-3">VED</th>
                    <th scope="col" className="text-right font-medium px-4 py-3">Demand Mult.</th>
                    <th scope="col" className="text-right font-medium px-4 py-3">DOS (Before → After)</th>
                    <th scope="col" className="text-left font-medium px-4 py-3">Risk Shift</th>
                    <th scope="col" className="text-left font-medium px-4 py-3">System Action Triggered</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {result.facility_deltas.map((d, idx) => (
                    <tr key={`${d.facility_id}-${d.medicine_name}-${idx}`} className="hover:bg-slate-800/45">
                      <td className="px-4 py-3 font-medium text-white whitespace-nowrap">
                        {d.facility_name}
                        <span className="ml-1.5 text-[11px] text-slate-300 font-normal">
                          {d.facility_type}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-200">{d.medicine_name}</td>
                      <td className="px-4 py-3">
                        <VedLabel tier={d.ved_tier} />
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-amber-300">
                        ×{d.demand_multiplier_after}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="text-slate-300">{d.before_dos}d</span>
                        <span className="mx-1.5 text-slate-400" aria-hidden="true">→</span>
                        <span className="font-bold text-white">{d.after_dos}d</span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <RiskStatusLabel status={d.before_risk} compact />
                          <ArrowRight className="w-3 h-3 text-slate-400" aria-hidden="true" />
                          <RiskStatusLabel status={d.after_risk} compact />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-300">{d.action_triggered}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Route Blockage Rejections */}
          {routeBlockedRejections.length > 0 && (
            <section className="bg-amber-950/25 backdrop-blur-md border border-amber-500/35 rounded-2xl p-5 space-y-2.5">
              <h3 className="font-display text-sm font-semibold text-amber-200">
                Monsoon Road Corridors Blocked ({routeBlockedRejections.length} route checks rejected)
              </h3>
              <div className="divide-y divide-amber-500/20">
                {routeBlockedRejections.slice(0, 6).map((rej, idx) => (
                  <div key={`blk-${idx}`} className="py-2.5 text-xs flex flex-wrap justify-between gap-2">
                    <span className="font-medium text-white">
                      {rej.candidate_facility_name} → {rej.recipient_facility_name} ({rej.medicine_name})
                    </span>
                    <span className="text-amber-300">{rej.explanation}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
