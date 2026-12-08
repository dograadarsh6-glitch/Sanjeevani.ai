import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Clock,
  Cpu,
  Pill,
  ShieldAlert,
  ShoppingCart,
  Snowflake,
  Truck,
  X,
} from 'lucide-react';
import type {
  DashboardSummary,
  ForecastItem,
  PurchaseOrder,
  TransferRecommendation,
} from '../../shared/types';
import { useAppContext } from '../context/AppContext';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { apiFetch, formatDate, formatDateTime, formatINR } from '../lib/api';
import { RiskStatusLabel, StatusText, VedLabel } from '../components/StatusIndicator';

const DistrictMap = lazy(() =>
  import('../components/DistrictMap').then((m) => ({ default: m.DistrictMap }))
);
const StockoutForecastChart = lazy(() =>
  import('../components/StockoutForecastChart').then((m) => ({ default: m.StockoutForecastChart }))
);

const HERO_BACKDROP_URL = '/src/assets/images/hero_command_backdrop_1796750448286.jpg';

export function CommandCenterPage() {
  const { role, actor, debouncedSearch, refreshTick, triggerRefresh, notify } = useAppContext();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [forecasts, setForecasts] = useState<ForecastItem[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Interactive panels & modals
  const [selectedFacilityId, setSelectedFacilityId] = useState<string | null>(null);
  const [highlightedRecId, setHighlightedRecId] = useState<string | null>(null);
  const [modalTransferRec, setModalTransferRec] = useState<TransferRecommendation | null>(null);
  const [procurementDrawerOpen, setProcurementDrawerOpen] = useState(false);

  const [statusFilter, setStatusFilter] = useState<'ALL' | 'RED' | 'AMBER' | 'GREEN' | 'GREY'>('ALL');
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [busyPoId, setBusyPoId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sumRes, fcRes, poRes] = await Promise.all([
        apiFetch<DashboardSummary>('/api/dashboard/summary', { role, actor }),
        apiFetch<{ forecasts: ForecastItem[] }>('/api/inventory/forecasts', { role, actor }),
        apiFetch<{ purchase_orders: PurchaseOrder[] }>('/api/procurement/orders', { role, actor }),
      ]);
      setSummary(sumRes);
      setForecasts(fcRes.forecasts);
      setPurchaseOrders(poRes.purchase_orders);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load district command data.');
    } finally {
      setLoading(false);
    }
  }, [role, actor]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  const closeTransferModal = useCallback(() => setModalTransferRec(null), []);
  const closeProcurementDrawer = useCallback(() => setProcurementDrawerOpen(false), []);
  const closeFacilityDrawer = useCallback(() => setSelectedFacilityId(null), []);

  const transferModalRef = useFocusTrap<HTMLDivElement>(Boolean(modalTransferRec), closeTransferModal);
  const procurementDrawerRef = useFocusTrap<HTMLDivElement>(procurementDrawerOpen, closeProcurementDrawer);
  const facilityDrawerRef = useFocusTrap<HTMLDivElement>(Boolean(selectedFacilityId), closeFacilityDrawer);

  const handleSelectFacility = useCallback((id: string) => {
    setHighlightedRecId(null);
    setSelectedFacilityId(id);
  }, []);

  const filteredFacilities = useMemo(() => {
    if (!summary) return [];
    const q = debouncedSearch.trim().toLowerCase();
    return summary.facilities.filter((f) => {
      if (statusFilter !== 'ALL' && f.overall_risk !== statusFilter) return false;
      if (!q) return true;
      return (
        f.facility_name.toLowerCase().includes(q) ||
        f.facility_code.toLowerCase().includes(q) ||
        f.facility_type.toLowerCase().includes(q) ||
        (f.lowest_dos_medicine || '').toLowerCase().includes(q)
      );
    });
  }, [summary, statusFilter, debouncedSearch]);

  const selectedFacility = useMemo(
    () => summary?.facilities.find((f) => f.id === selectedFacilityId) ?? null,
    [summary, selectedFacilityId]
  );

  const selectedFacilityForecasts = useMemo(
    () =>
      selectedFacilityId
        ? forecasts
            .filter((f) => f.facility_id === selectedFacilityId)
            .sort((a, b) => (a.days_of_stock ?? 999) - (b.days_of_stock ?? 999))
        : [],
    [forecasts, selectedFacilityId]
  );

  const selectedFacilityRecs = useMemo(
    () =>
      selectedFacilityId && summary
        ? summary.recommendations.filter(
            (r) =>
              r.destination_facility_id === selectedFacilityId ||
              r.source_facility_id === selectedFacilityId
          )
        : [],
    [summary, selectedFacilityId]
  );

  const selectedFacilityRejections = useMemo(
    () =>
      selectedFacilityId && summary
        ? summary.rejected_candidates.filter(
            (r) => r.recipient_facility_id === selectedFacilityId
          )
        : [],
    [summary, selectedFacilityId]
  );

  // Derived KPI counts matching the 4 glassmorphic hero metric cards
  const atRisk7DaysCount = useMemo(
    () =>
      forecasts.filter(
        (f) => !f.is_stale && ((f.days_of_stock !== null && f.days_of_stock <= 7) || f.risk_status === 'RED')
      ).length,
    [forecasts]
  );

  const expiringSoonCount = useMemo(
    () => forecasts.filter((f) => f.near_expiry_quantity > 0).length,
    [forecasts]
  );

  // Top AI recommendations for the 3 stacked action cards
  const primaryStockoutRec = summary?.recommendations[0] ?? null;
  const secondaryTransferRec =
    summary?.recommendations.find((r) => r.id !== primaryStockoutRec?.id) ??
    summary?.recommendations[0] ??
    null;
  const activePendingPO =
    purchaseOrders.find((p) => p.status === 'PROPOSED' || p.status === 'APPROVED') ??
    purchaseOrders[0] ??
    null;

  const canApproveGovernance = role === 'DMO' || role === 'DISTRICT_ADMIN';
  const canWarehouseAction = role === 'WAREHOUSE_MANAGER' || role === 'DISTRICT_ADMIN' || role === 'DMO';

  const handleQuickApprove = async (rec: TransferRecommendation) => {
    setApprovingId(rec.id);
    try {
      await apiFetch('/api/transfers/create', {
        method: 'POST',
        role,
        actor,
        body: {
          source_facility_id: rec.source_facility_id,
          destination_facility_id: rec.destination_facility_id,
          medicine_id: rec.source_medicine_id,
          batch_id: rec.batch_id,
          quantity: rec.recommended_quantity,
          distance_km: rec.distance_km,
          travel_time_hours: rec.estimated_travel_time_hours,
          priority: rec.priority,
          approve_immediately: canApproveGovernance,
          metadata: {
            is_substitution: rec.is_substitution,
            source_medicine_id: rec.source_medicine_id,
            source_medicine_name: rec.source_medicine_name,
            requires_dmo_clinical_approval: rec.requires_dmo_clinical_approval,
            explanation: rec.explanation,
            fefo_note: rec.fefo_note,
            expiry_wastage_saved_inr: rec.expiry_wastage_saved_inr,
            estimated_value_inr: rec.estimated_value_inr,
          },
        },
      });
      notify(
        canApproveGovernance
          ? `Approved & reserved ${rec.recommended_quantity} ${rec.unit}s from ${rec.source_facility_name} to ${rec.destination_facility_name}.`
          : `Proposed transfer submitted for DMO approval.`,
        'success'
      );
      setModalTransferRec(null);
      triggerRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to create transfer order', 'error');
    } finally {
      setApprovingId(null);
    }
  };

  const handlePoAction = async (po: PurchaseOrder, nextStatus: 'APPROVED' | 'DISPATCHED' | 'DELIVERED') => {
    setBusyPoId(po.id);
    try {
      await apiFetch(`/api/procurement/${po.id}/transition`, {
        method: 'POST',
        role,
        actor,
        body: { status: nextStatus },
      });
      notify(`Purchase Order ${po.purchase_order_code} updated to ${nextStatus}.`, 'success');
      triggerRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update purchase order', 'error');
    } finally {
      setBusyPoId(null);
    }
  };

  if (loading && !summary) {
    return (
      <div className="space-y-5">
        <div className="h-36 bg-[#111A30]/80 border border-slate-700/50 rounded-2xl animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-28 bg-[#111A30]/80 border border-slate-700/50 rounded-2xl animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-[440px] bg-[#111A30]/80 border border-slate-700/50 rounded-2xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div
        role="alert"
        className="bg-[#111A30]/90 border border-red-500/40 rounded-2xl p-6 text-sm text-red-200"
      >
        <div className="font-semibold text-white">Unable to load Command Center</div>
        <p className="mt-1 text-slate-300">{error}</p>
        <button
          type="button"
          onClick={loadData}
          className="mt-4 px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-xl cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const { impact_metrics: impact, operational_kpis: kpis, active_scenario: scenario } = summary;
  const scenarioActive =
    scenario.weather !== 'NORMAL' ||
    scenario.outbreak !== 'NONE' ||
    scenario.logistics !== 'NORMAL';

  return (
    <div className="space-y-6">
      {/* Top Hero Banner */}
      <section className="relative rounded-2xl overflow-hidden border border-slate-700/50 bg-[#0B132B] shadow-[0_12px_40px_-16px_rgba(0,0,0,0.75)]">
        {/* Atmospheric backdrop image + resilient gradient scrim */}
        <img
          src={HERO_BACKDROP_URL}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-45 mix-blend-lighten pointer-events-none select-none"
        />
        <div
          className="absolute inset-0 bg-gradient-to-r from-[#080E1E]/95 via-[#0B132B]/82 to-[#0B132B]/55 pointer-events-none"
          aria-hidden="true"
        />

        <div className="relative z-10 px-6 py-6 sm:px-7 sm:py-7 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="max-w-2xl">
            <h2
              className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white"
              style={{ textWrap: 'balance' }}
            >
              The Last-Mile Healthcare Crisis
            </h2>
            <p className="mt-2 text-sm text-slate-300 leading-relaxed">
              Preventing Essential Medicine Stockouts Before They Happen — AI-powered predictive supply chain &amp; lateral redistribution.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-400">
              <span className="text-slate-200 font-medium">{summary.persistence_mode}</span>
              <span aria-hidden="true">·</span>
              <span>Weather: {summary.weather_provider_mode}</span>
              {scenarioActive && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-300 font-semibold">
                    Simulation Active: {scenario.weather} Rain / {scenario.outbreak} Outbreak / {scenario.logistics.replace(/_/g, ' ')}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <Link
                to="/simulator"
                className="text-cyan-400 hover:text-cyan-300 font-medium whitespace-nowrap"
              >
                Launch Monsoon Simulator →
              </Link>
            </div>
          </div>

          {/* Top-right Glass AI Badge */}
          <div className="shrink-0">
            <div className="inline-flex items-center gap-2.5 px-4 py-2 rounded-full bg-[#111A30]/80 backdrop-blur-md border border-blue-400/35 shadow-[0_0_24px_-6px_rgba(59,130,246,0.65)] text-xs font-semibold text-blue-100 whitespace-nowrap">
              <span className="w-6 h-6 rounded-full bg-blue-500/20 border border-blue-400/40 flex items-center justify-center text-cyan-300 shadow-[0_0_12px_rgba(6,182,212,0.5)]">
                <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
              <span>AI-Powered Supply Chain Intelligence</span>
            </div>
          </div>
        </div>
      </section>

      {/* Row 1: 4 Glassmorphic KPI Cards */}
      <section aria-label="Key Healthcare Inventory Metrics">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* KPI 1: Total Medicines Tracked */}
          <div className="bg-[#111A30]/80 backdrop-blur-md border border-blue-500/35 rounded-2xl p-4 sm:p-5 flex items-center gap-3.5 shadow-[0_0_28px_-14px_rgba(59,130,246,0.45)] hover:border-blue-400/55 transition-colors">
            <div className="w-11 h-11 rounded-2xl bg-blue-500/15 border border-blue-400/30 flex items-center justify-center text-blue-400 shrink-0 shadow-[0_0_18px_-4px_rgba(59,130,246,0.75)]">
              <Pill className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium text-slate-300 leading-snug">
                Total Medicines Tracked
              </div>
              <div className="mt-1 flex items-baseline gap-2 flex-wrap">
                <span className="font-display text-2xl sm:text-3xl font-bold text-white font-mono tabular-nums">
                  {kpis.active_skus}
                </span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-500/15 text-blue-300 border border-blue-500/30 whitespace-nowrap">
                  {kpis.total_facilities} Clinics
                </span>
              </div>
            </div>
          </div>

          {/* KPI 2: At Risk of Stockout (Within 7 Days) */}
          <div className="bg-[#111A30]/80 backdrop-blur-md border border-red-500/35 rounded-2xl p-4 sm:p-5 flex items-center gap-3.5 shadow-[0_0_28px_-14px_rgba(239,68,68,0.45)] hover:border-red-400/55 transition-colors">
            <div className="w-11 h-11 rounded-2xl bg-red-500/15 border border-red-400/30 flex items-center justify-center text-red-400 shrink-0 shadow-[0_0_18px_-4px_rgba(239,68,68,0.75)]">
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium text-slate-300 leading-snug">
                At Risk of Stockout (Within 7 Days)
              </div>
              <div className="mt-1 flex items-baseline gap-2 flex-wrap">
                <span className="font-display text-2xl sm:text-3xl font-bold text-white font-mono tabular-nums">
                  {atRisk7DaysCount}
                </span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-500/15 text-red-300 border border-red-500/30 whitespace-nowrap">
                  {kpis.red_facilities} Critical
                </span>
              </div>
            </div>
          </div>

          {/* KPI 3: Expiring Soon (Within 30 Days) */}
          <div className="bg-[#111A30]/80 backdrop-blur-md border border-amber-500/35 rounded-2xl p-4 sm:p-5 flex items-center gap-3.5 shadow-[0_0_28px_-14px_rgba(245,158,11,0.4)] hover:border-amber-400/55 transition-colors">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-400 shrink-0 shadow-[0_0_18px_-4px_rgba(245,158,11,0.75)]">
              <Clock className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium text-slate-300 leading-snug">
                Expiring Soon (Within 30 Days)
              </div>
              <div className="mt-1 flex items-baseline gap-2 flex-wrap">
                <span className="font-display text-2xl sm:text-3xl font-bold text-white font-mono tabular-nums">
                  {expiringSoonCount}
                </span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30 whitespace-nowrap font-mono tabular-nums">
                  {formatINR(kpis.expiry_exposure_inr)}
                </span>
              </div>
            </div>
          </div>

          {/* KPI 4: Suggested Transfers */}
          <div className="bg-[#111A30]/80 backdrop-blur-md border border-cyan-500/35 rounded-2xl p-4 sm:p-5 flex items-center gap-3.5 shadow-[0_0_28px_-14px_rgba(6,182,212,0.45)] hover:border-cyan-400/55 transition-colors">
            <div className="w-11 h-11 rounded-2xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-400 shrink-0 shadow-[0_0_18px_-4px_rgba(6,182,212,0.75)]">
              <ArrowLeftRight className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium text-slate-300 leading-snug">
                Suggested Transfers
              </div>
              <div className="mt-1 flex items-baseline gap-2 flex-wrap">
                <span className="font-display text-2xl sm:text-3xl font-bold text-white font-mono tabular-nums">
                  {summary.recommendations.length}
                </span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 whitespace-nowrap font-mono tabular-nums">
                  {formatINR(impact.expiry_wastage_saved_inr)} saved
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Row 2: 3-Column Command Center Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.02fr)_minmax(0,1.26fr)_minmax(0,1.02fr)] gap-5 items-stretch">
        {/* Left Panel: Predictive Stockout Forecast (Lazy Recharts) */}
        <Suspense
          fallback={
            <div className="h-[440px] bg-[#111A30]/80 border border-slate-700/50 rounded-2xl animate-pulse" />
          }
        >
          <StockoutForecastChart
            forecasts={forecasts}
            onSelectFacility={handleSelectFacility}
          />
        </Suspense>

        {/* Center Panel: Facility Inventory Overview (Lazy Dark Leaflet Map) */}
        <section className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl p-4 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Facility Inventory Overview
              </h2>
              <p className="text-xs text-slate-300">
                Click any glowing node to inspect stock cover &amp; FEFO routes
              </p>
            </div>

            <div
              className="flex items-center gap-0.5 p-1 bg-[#080E1E]/80 border border-slate-700/60 rounded-xl"
              role="group"
              aria-label="Filter facilities by status"
            >
              {(['ALL', 'RED', 'AMBER', 'GREEN', 'GREY'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  aria-pressed={statusFilter === st}
                  onClick={() => setStatusFilter(st)}
                  className={`px-2 py-1 text-[11px] font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    statusFilter === st
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {st === 'ALL'
                    ? 'All'
                    : st === 'RED'
                      ? 'Risk'
                      : st === 'AMBER'
                        ? 'Warn'
                        : st === 'GREEN'
                          ? 'Safe'
                          : 'Stale'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 min-h-[385px]">
            <Suspense
              fallback={
                <div className="w-full h-full min-h-[380px] rounded-xl border border-slate-700/60 bg-[#090F20] animate-pulse" />
              }
            >
              <DistrictMap
                facilities={filteredFacilities}
                recommendations={summary.recommendations}
                rejectedCandidates={summary.rejected_candidates}
                selectedFacilityId={selectedFacilityId}
                highlightedRecId={highlightedRecId}
                onSelectFacility={handleSelectFacility}
              />
            </Suspense>
          </div>
        </section>

        {/* Right Panel: AI Recommendations (Action Cards) */}
        <section className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold text-white">
                  AI Recommendations
                </h2>
                <p className="text-xs text-slate-400">
                  Prioritized human-in-the-loop actions
                </p>
              </div>
              <Link
                to="/redistribution"
                className="text-xs font-medium text-cyan-400 hover:text-cyan-300 whitespace-nowrap"
              >
                View all ({summary.recommendations.length}) →
              </Link>
            </div>

            {/* Action Card 1: Red Card — Prevent Stockout */}
            <div className="rounded-xl p-4 bg-red-500/10 border border-red-500/35 hover:border-red-400/60 transition-all shadow-[0_0_24px_-12px_rgba(239,68,68,0.45)]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-red-500/20 border border-red-400/35 flex items-center justify-center text-red-400 shrink-0 mt-0.5">
                    <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-red-200">
                      Prevent Stockout:{' '}
                      {primaryStockoutRec
                        ? primaryStockoutRec.medicine_name.split('(')[0].trim()
                        : 'No Critical Shortage'}
                    </div>
                    <p className="mt-1 text-xs text-slate-300 leading-relaxed line-clamp-2">
                      {primaryStockoutRec
                        ? `${primaryStockoutRec.destination_facility_name} may run out in ${primaryStockoutRec.recipient_dos_before ?? '<3'} days. Reserve ${primaryStockoutRec.recommended_quantity} ${primaryStockoutRec.unit}s now.`
                        : 'All monitored essential medicines currently meet safety stock thresholds.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!primaryStockoutRec}
                  onClick={() => {
                    if (primaryStockoutRec) setModalTransferRec(primaryStockoutRec);
                  }}
                  className="px-3.5 py-1.5 rounded-full text-xs font-semibold text-white bg-gradient-to-r from-red-600 to-rose-500 hover:from-red-500 hover:to-rose-400 shadow-[0_0_16px_-4px_rgba(239,68,68,0.75)] disabled:opacity-40 transition-all cursor-pointer whitespace-nowrap shrink-0"
                >
                  Take Action
                </button>
              </div>
            </div>

            {/* Action Card 2: Teal/Green Card — Redistribute Resources */}
            <div className="rounded-xl p-4 bg-emerald-500/10 border border-emerald-500/35 hover:border-emerald-400/60 transition-all shadow-[0_0_24px_-12px_rgba(16,185,129,0.4)]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/35 flex items-center justify-center text-emerald-300 shrink-0 mt-0.5">
                    <ArrowLeftRight className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-emerald-200">
                      Redistribute Resources
                    </div>
                    <p className="mt-1 text-xs text-slate-300 leading-relaxed line-clamp-2">
                      {secondaryTransferRec
                        ? `Transfer ${secondaryTransferRec.recommended_quantity} ${secondaryTransferRec.unit}s of ${secondaryTransferRec.source_medicine_name.split('(')[0].trim()} from ${secondaryTransferRec.source_facility_name} to ${secondaryTransferRec.destination_facility_name}.`
                        : 'No pending lateral redistribution transfers at this time.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!secondaryTransferRec}
                  onClick={() => {
                    if (secondaryTransferRec) {
                      setHighlightedRecId(secondaryTransferRec.id);
                      setSelectedFacilityId(secondaryTransferRec.destination_facility_id);
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-full text-xs font-semibold text-white bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 shadow-[0_0_16px_-4px_rgba(16,185,129,0.7)] disabled:opacity-40 transition-all cursor-pointer whitespace-nowrap shrink-0"
                >
                  View Plan
                </button>
              </div>
            </div>

            {/* Action Card 3: Purple/Indigo Card — Procurement Suggestion */}
            <div className="rounded-xl p-4 bg-indigo-500/12 border border-indigo-500/35 hover:border-indigo-400/60 transition-all shadow-[0_0_24px_-12px_rgba(99,102,241,0.45)]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-indigo-500/20 border border-indigo-400/35 flex items-center justify-center text-indigo-300 shrink-0 mt-0.5">
                    <ShoppingCart className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-indigo-200">
                      Procurement Suggestion
                    </div>
                    <p className="mt-1 text-xs text-slate-300 leading-relaxed line-clamp-2">
                      {activePendingPO
                        ? `Order ${activePendingPO.requested_quantity} ${activePendingPO.metadata?.unit || 'units'} of ${activePendingPO.medicine_name} for ${activePendingPO.facility_name} (Lead Time: ${impact.avg_central_warehouse_days}d).`
                        : 'Central warehouse fallback procurement queue is currently clear.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={purchaseOrders.length === 0}
                  onClick={() => setProcurementDrawerOpen(true)}
                  className="px-3.5 py-1.5 rounded-full text-xs font-semibold text-white bg-gradient-to-r from-indigo-600 to-violet-500 hover:from-indigo-500 hover:to-violet-400 shadow-[0_0_16px_-4px_rgba(99,102,241,0.75)] disabled:opacity-40 transition-all cursor-pointer whitespace-nowrap shrink-0"
                >
                  Review
                </button>
              </div>
            </div>
          </div>

          {/* Executive Impact Summary Footer inside Right Panel */}
          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-700/50 text-center">
            <div className="rounded-xl bg-[#0B132B]/80 border border-slate-800 px-2 py-2.5">
              <div className="text-[10px] text-slate-400">Prevented</div>
              <div className="font-mono text-base font-bold text-emerald-300 tabular-nums mt-0.5">
                {impact.stockouts_prevented}
              </div>
            </div>
            <div className="rounded-xl bg-[#0B132B]/80 border border-slate-800 px-2 py-2.5">
              <div className="text-[10px] text-slate-400">Lateral Speed</div>
              <div className="font-mono text-base font-bold text-cyan-300 tabular-nums mt-0.5">
                {impact.avg_lateral_fulfillment_hours}h
              </div>
            </div>
            <div className="rounded-xl bg-[#0B132B]/80 border border-slate-800 px-2 py-2.5">
              <div className="text-[10px] text-slate-400">Central Depot</div>
              <div className="font-mono text-base font-bold text-slate-200 tabular-nums mt-0.5">
                {impact.avg_central_warehouse_days}d
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Row 3: Quick Facility Inspector (Scenarios A–G) + District Alert Center */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Quick Inspect Facilities */}
        <section className="xl:col-span-7 bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
            <div>
              <h3 className="font-display text-sm font-semibold text-white">
                Suryanagar Facility Network ({filteredFacilities.length})
              </h3>
              <p className="text-xs text-slate-400">
                Inspect individual clinics for FEFO transfers, donor protection math, cold-chain rules, and stale data status.
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
              <span className="text-emerald-300">{kpis.safe_facilities} Safe</span>
              <span className="text-amber-300">{kpis.amber_facilities} Warn</span>
              <span className="text-red-300">{kpis.red_facilities} Crit</span>
              <span className="text-slate-400">{kpis.stale_facilities} Stale</span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {filteredFacilities.map((fac) => (
              <button
                key={fac.id}
                type="button"
                onClick={() => {
                  setHighlightedRecId(null);
                  setSelectedFacilityId(fac.id);
                }}
                className={`px-3 py-1.5 text-xs rounded-xl border transition-all cursor-pointer inline-flex items-center gap-2 whitespace-nowrap ${
                  selectedFacilityId === fac.id
                    ? 'bg-blue-600/30 text-white border-blue-400/60 shadow-[0_0_14px_-4px_rgba(59,130,246,0.65)]'
                    : 'bg-[#0B132B]/75 text-slate-200 border-slate-700/60 hover:border-slate-500 hover:text-white'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    fac.overall_risk === 'RED'
                      ? 'bg-red-500 shadow-[0_0_6px_#EF4444]'
                      : fac.overall_risk === 'AMBER'
                        ? 'bg-amber-500 shadow-[0_0_6px_#F59E0B]'
                        : fac.overall_risk === 'GREY'
                          ? 'bg-slate-400'
                          : 'bg-emerald-500 shadow-[0_0_6px_#10B981]'
                  }`}
                  aria-hidden="true"
                />
                <span>{fac.facility_name}</span>
              </button>
            ))}
          </div>
        </section>

        {/* Live District Alert Feed */}
        <section className="xl:col-span-5 bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-700/50 flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-white">
                District Alert Center
              </h3>
              <p className="text-xs text-slate-400">
                {summary.alerts.length} active operational &amp; clinical alerts
              </p>
            </div>
            <Link
              to="/redistribution"
              className="text-xs font-medium text-cyan-400 hover:text-cyan-300 whitespace-nowrap"
            >
              Act on all →
            </Link>
          </div>

          <div className="max-h-[260px] overflow-y-auto divide-y divide-slate-800/80">
            {summary.alerts.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                All district facilities operating within safe inventory cover.
              </div>
            ) : (
              summary.alerts.map((al) => (
                <button
                  key={al.id}
                  type="button"
                  onClick={() => setSelectedFacilityId(al.facility_id)}
                  className="w-full text-left px-5 py-3 hover:bg-slate-800/50 transition-colors cursor-pointer block"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white truncate">
                      {al.facility_name}
                    </span>
                    <RiskStatusLabel status={al.severity} compact />
                  </div>
                  <div className="mt-1 text-xs font-medium text-slate-200">{al.title}</div>
                  <p className="mt-0.5 text-[11px] text-slate-400 leading-relaxed line-clamp-2">
                    {al.detail}
                  </p>
                </button>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Modal 1: Transfer Approval Modal (Triggered by AI Recommendation "Take Action") */}
      {modalTransferRec && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#040814]/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Approve Lateral Transfer Modal"
        >
          <div
            ref={transferModalRef}
            tabIndex={-1}
            className="w-full max-w-lg bg-[#0E172E] border border-slate-700/70 rounded-2xl shadow-2xl overflow-hidden focus:outline-none"
          >
            <div className="px-6 py-4 border-b border-slate-700/60 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold text-red-300">
                  Stockout Prevention Action · {modalTransferRec.priority} PRIORITY
                </div>
                <h3 className="font-display text-base font-bold text-white mt-0.5">
                  Confirm FEFO Lateral Transfer
                </h3>
              </div>
              <button
                type="button"
                onClick={closeTransferModal}
                aria-label="Close transfer approval modal"
                className="p-2 text-slate-300 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="rounded-xl bg-[#080E1E]/80 border border-slate-700/60 p-4 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-sm text-white flex-wrap">
                  <span>{modalTransferRec.source_facility_name}</span>
                  <ArrowRight className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                  <span>{modalTransferRec.destination_facility_name}</span>
                </div>
                <div className="text-slate-300">
                  <span className="font-mono font-bold text-cyan-300">
                    {modalTransferRec.recommended_quantity} {modalTransferRec.unit}s
                  </span>{' '}
                  of <span className="font-semibold text-white">{modalTransferRec.source_medicine_name}</span>
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  Batch {modalTransferRec.batch_no} · Exp {formatDate(modalTransferRec.batch_expiry_date)} · {modalTransferRec.distance_km} km (~{modalTransferRec.estimated_travel_time_hours}h transit)
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-[#080E1E]/60 border border-slate-800 p-3">
                  <div className="text-slate-400">Recipient Cover</div>
                  <div className="mt-1 font-mono font-bold text-white tabular-nums">
                    {modalTransferRec.recipient_dos_before}d → {modalTransferRec.recipient_dos_after}d
                  </div>
                </div>
                <div className="rounded-xl bg-[#080E1E]/60 border border-slate-800 p-3">
                  <div className="text-slate-400">Donor Protected</div>
                  <div className="mt-1 font-mono font-bold text-emerald-300 tabular-nums">
                    {modalTransferRec.donor_dos_before}d → {modalTransferRec.donor_dos_after}d
                  </div>
                </div>
              </div>

              <p className="text-slate-300 leading-relaxed">{modalTransferRec.explanation}</p>
              <div className="text-cyan-300 font-medium">{modalTransferRec.fefo_note}</div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-700/60">
                <button
                  type="button"
                  onClick={() => setModalTransferRec(null)}
                  className="px-4 py-2 rounded-xl text-xs font-medium text-slate-300 bg-slate-800/80 hover:bg-slate-700 border border-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={approvingId === modalTransferRec.id}
                  onClick={() => handleQuickApprove(modalTransferRec)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 shadow-[0_0_18px_-4px_rgba(59,130,246,0.75)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {approvingId === modalTransferRec.id
                      ? 'Reserving Stock...'
                      : canApproveGovernance
                        ? 'Approve & Reserve Stock'
                        : 'Submit Proposal for DMO'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Drawer 2: Procurement Review Drawer (Triggered by AI Recommendation "Review") */}
      {procurementDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#040814]/70 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Central Procurement Review Drawer"
        >
          <div
            className="flex-1"
            onClick={closeProcurementDrawer}
            aria-hidden="true"
          />
          <div
            ref={procurementDrawerRef}
            tabIndex={-1}
            className="w-full max-w-xl bg-[#0E172E] border-l border-slate-700/70 h-full overflow-y-auto flex flex-col shadow-2xl focus:outline-none"
          >
            <div className="sticky top-0 z-10 bg-[#0E172E]/95 backdrop-blur-md px-6 py-4 border-b border-slate-700/60 flex items-center justify-between gap-4">
              <div>
                <div className="text-[11px] font-semibold text-indigo-300">
                  Fallback Central Procurement Queue
                </div>
                <h2 className="font-display text-lg font-bold text-white mt-0.5">
                  Central Warehouse Purchase Orders ({purchaseOrders.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={closeProcurementDrawer}
                aria-label="Close procurement drawer"
                className="p-2 text-slate-300 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {purchaseOrders.length === 0 ? (
                <div className="text-xs text-slate-400 text-center py-8">
                  No central warehouse purchase orders pending.
                </div>
              ) : (
                purchaseOrders.map((po) => (
                  <div
                    key={po.id}
                    className="rounded-xl bg-[#111A30]/90 border border-indigo-500/30 p-4 space-y-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-mono text-[11px] text-indigo-300 font-semibold">
                          {po.purchase_order_code} · {po.priority}
                        </div>
                        <div className="text-sm font-bold text-white mt-0.5">
                          {po.medicine_name}
                        </div>
                        <div className="text-slate-400">{po.facility_name}</div>
                      </div>
                      <StatusText status={po.status} />
                    </div>

                    <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-[11px] bg-[#080E1E]/70 rounded-lg p-2.5 border border-slate-800">
                      <div>
                        <span className="text-slate-400 block font-sans">Quantity</span>
                        <span className="text-white font-semibold">
                          {po.requested_quantity} {po.metadata?.unit || 'units'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block font-sans">Est. Cost</span>
                        <span className="text-cyan-300 font-semibold">
                          {formatINR(Number(po.metadata?.estimated_cost_inr || 0))}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block font-sans">Est. Delivery</span>
                        <span className="text-slate-200 font-semibold">
                          {formatDate(po.expected_delivery_date)}
                        </span>
                      </div>
                    </div>

                    <p className="text-slate-300 leading-relaxed">{po.reason}</p>

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                      {po.status === 'PROPOSED' && canApproveGovernance && (
                        <button
                          type="button"
                          disabled={busyPoId === po.id}
                          onClick={() => handlePoAction(po, 'APPROVED')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
                        >
                          <ShoppingCart className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{busyPoId === po.id ? 'Approving...' : 'Approve PO'}</span>
                        </button>
                      )}
                      {po.status === 'APPROVED' && canWarehouseAction && (
                        <button
                          type="button"
                          disabled={busyPoId === po.id}
                          onClick={() => handlePoAction(po, 'DISPATCHED')}
                          className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
                        >
                          Dispatch from Warehouse
                        </button>
                      )}
                      {po.status === 'DISPATCHED' && canWarehouseAction && (
                        <button
                          type="button"
                          disabled={busyPoId === po.id}
                          onClick={() => handlePoAction(po, 'DELIVERED')}
                          className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
                        >
                          Confirm Delivery
                        </button>
                      )}
                      <Link
                        to="/redistribution"
                        onClick={() => setProcurementDrawerOpen(false)}
                        className="px-3 py-1.5 rounded-xl text-xs font-medium text-slate-300 hover:text-white bg-slate-800/80 border border-slate-700"
                      >
                        Open Full Queue
                      </Link>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Drawer 3: Facility Detail Slide-Over Panel */}
      {selectedFacility && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#040814]/70 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={`${selectedFacility.facility_name} Details`}
        >
          <div
            className="flex-1"
            onClick={closeFacilityDrawer}
            aria-hidden="true"
          />
          <div
            ref={facilityDrawerRef}
            tabIndex={-1}
            className="w-full max-w-2xl bg-[#0E172E] border-l border-slate-700/70 h-full overflow-y-auto flex flex-col shadow-2xl focus:outline-none"
          >
            <div className="sticky top-0 z-10 bg-[#0E172E]/95 backdrop-blur-md px-6 py-4 border-b border-slate-700/60 flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <span className="font-mono text-cyan-300">{selectedFacility.facility_code}</span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedFacility.facility_type}</span>
                  <span aria-hidden="true">·</span>
                  <RiskStatusLabel status={selectedFacility.overall_risk} />
                </div>
                <h2 className="mt-1 font-display text-lg font-bold text-white">
                  {selectedFacility.facility_name}
                </h2>
                <p className="text-xs text-slate-300">{selectedFacility.address}</p>
              </div>
              <button
                type="button"
                onClick={closeFacilityDrawer}
                aria-label="Close facility panel"
                className="p-2 text-slate-300 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {/* Facility Readiness Metadata */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs border-b border-slate-800 pb-5">
                <div>
                  <div className="text-slate-400">Cold Storage (2–8°C)</div>
                  <div
                    className={`mt-1 font-semibold inline-flex items-center gap-1 ${
                      selectedFacility.has_cold_storage ? 'text-emerald-300' : 'text-red-300'
                    }`}
                  >
                    <Snowflake className="w-3.5 h-3.5" aria-hidden="true" />
                    {selectedFacility.has_cold_storage ? 'Verified Active' : 'Unavailable / Offline'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Road Accessibility</div>
                  <div className="mt-1 font-semibold text-white">
                    {selectedFacility.road_accessibility.replace(/_/g, ' ')}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Last Inventory Sync</div>
                  <div
                    className={`mt-1 font-mono font-semibold tabular-nums ${
                      selectedFacility.is_stale ? 'text-red-300' : 'text-white'
                    }`}
                  >
                    {selectedFacility.hours_since_sync}h ago
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Next Central Delivery</div>
                  <div className="mt-1 font-mono font-semibold tabular-nums text-white">
                    {formatDate(selectedFacility.next_expected_replenishment_date)}
                  </div>
                </div>
              </div>

              {selectedFacility.is_stale && (
                <div className="bg-slate-800/70 border border-slate-600/60 rounded-xl p-4 text-xs text-slate-200">
                  <div className="font-semibold text-white">
                    Stale Data Governance Rule Active (Scenario G)
                  </div>
                  <p className="mt-1 text-slate-300 leading-relaxed">
                    Last sync was {selectedFacility.hours_since_sync} hours ago ({formatDateTime(selectedFacility.last_synced_at)}), exceeding the 48-hour freshness limit. This facility is strictly marked GREY (Stale), never GREEN, and is excluded as a lateral donor until a fresh submission is verified.
                  </p>
                </div>
              )}

              {/* Proposed Lateral Transfers involving this facility */}
              <div>
                <h3 className="font-display text-sm font-semibold text-white mb-3">
                  Recommended Lateral Transfers ({selectedFacilityRecs.length})
                </h3>
                {selectedFacilityRecs.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No active lateral transfer proposals directly linked to this facility.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {selectedFacilityRecs.map((rec) => (
                      <div
                        key={rec.id}
                        className="border border-slate-700/60 rounded-xl p-4 bg-[#111A30]/90 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="text-xs font-semibold text-white flex items-center gap-1.5 flex-wrap">
                              <span>{rec.source_facility_name}</span>
                              <ArrowRight className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                              <span>{rec.destination_facility_name}</span>
                            </div>
                            <div className="mt-1 text-xs text-slate-300">
                              <span className="font-semibold font-mono tabular-nums text-cyan-300">
                                {rec.recommended_quantity} {rec.unit}s
                              </span>{' '}
                              of <span className="font-medium text-white">{rec.source_medicine_name}</span>{' '}
                              · Batch <span className="font-mono text-slate-200">{rec.batch_no}</span> (exp {formatDate(rec.batch_expiry_date)})
                            </div>
                          </div>
                          <VedLabel tier={rec.ved_tier} />
                        </div>

                        {rec.is_substitution && (
                          <div className="bg-amber-500/15 border border-amber-500/35 rounded-lg px-3 py-2 text-xs text-amber-200">
                            <span className="font-semibold text-amber-100">
                              Approved Generic Substitution ({rec.substitution_group}):
                            </span>{' '}
                            Matches requested {rec.medicine_name}. Requires DMO clinical approval.
                          </div>
                        )}

                        <p className="text-xs text-slate-300 leading-relaxed">{rec.explanation}</p>
                        <div className="text-[11px] text-cyan-300 font-medium">{rec.fefo_note}</div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-slate-800">
                          <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                            {rec.distance_km} km · ~{rec.estimated_travel_time_hours}h · Recipient DOS {rec.recipient_dos_before}d → {rec.recipient_dos_after}d
                          </div>
                          <button
                            type="button"
                            disabled={approvingId === rec.id}
                            onClick={() => handleQuickApprove(rec)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 rounded-xl disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {approvingId === rec.id
                                ? 'Processing...'
                                : canApproveGovernance
                                  ? 'Approve & Reserve Stock'
                                  : 'Submit Proposal'}
                            </span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Rejected Nearby Donors (Explainability) */}
              {selectedFacilityRejections.length > 0 && (
                <div>
                  <h3 className="font-display text-sm font-semibold text-white mb-2">
                    Why Other Nearby Facilities Were Rejected ({selectedFacilityRejections.length})
                  </h3>
                  <div className="divide-y divide-slate-800 border border-slate-700/60 rounded-xl bg-[#111A30]/70">
                    {selectedFacilityRejections.map((rej, idx) => (
                      <div key={`${rej.candidate_facility_id}-${rej.medicine_id}-${idx}`} className="p-3.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-white">
                            {rej.candidate_facility_name}{' '}
                            <span className="font-normal text-slate-400 font-mono">
                              ({rej.distance_km} km)
                            </span>
                          </span>
                          <span className="font-mono text-[11px] font-semibold text-red-300">
                            {rej.rejection_stage.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          For: {rej.medicine_name}
                        </div>
                        <p className="mt-1 text-slate-300 leading-relaxed">{rej.explanation}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Facility Stock & DOS Table */}
              <div>
                <h3 className="font-display text-sm font-semibold text-white mb-2">
                  Current Stock &amp; Forecast Cover
                </h3>
                <div className="border border-slate-700/60 rounded-xl overflow-x-auto bg-[#111A30]/70">
                  <table className="w-full text-xs">
                    <caption className="sr-only">
                      Current stock levels, daily demand forecasts, days of stock cover, and risk status at {selectedFacility.facility_name}
                    </caption>
                    <thead className="bg-[#0B132B] border-b border-slate-700/60 text-slate-300">
                      <tr>
                        <th scope="col" className="text-left font-medium px-3 py-2.5">Medicine</th>
                        <th scope="col" className="text-right font-medium px-3 py-2.5">Avail</th>
                        <th scope="col" className="text-right font-medium px-3 py-2.5">Demand/d</th>
                        <th scope="col" className="text-right font-medium px-3 py-2.5">DOS</th>
                        <th scope="col" className="text-left font-medium px-3 py-2.5">Risk</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {selectedFacilityForecasts.map((item) => (
                        <tr key={item.medicine_id} className="hover:bg-slate-800/40">
                          <td className="px-3 py-2.5">
                            <div className="font-medium text-white">{item.medicine_name}</div>
                            <div className="text-[11px] text-slate-400">
                              {item.ved_tier}
                              {item.cold_chain_required ? ' · Cold-chain 2–8°C' : ''}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-100">
                            {item.available_quantity} {item.standard_unit}s
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-400">
                            {item.forecast_daily_demand}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-white">
                            {item.days_of_stock !== null ? `${item.days_of_stock}d` : '—'}
                          </td>
                          <td className="px-3 py-2.5">
                            <RiskStatusLabel status={item.risk_status} compact />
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
