import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  PackageCheck,
  RefreshCw,
  ShoppingCart,
  Snowflake,
  Truck,
} from 'lucide-react';
import type {
  PurchaseOrder,
  PurchaseOrderStatus,
  RejectedCandidate,
  TransferOrder,
  TransferRecommendation,
  TransferStatus,
} from '../../shared/types';
import { useAppContext } from '../context/AppContext';
import { apiFetch, formatDate, formatDateTime, formatINR } from '../lib/api';
import { StatusText, VedLabel } from '../components/StatusIndicator';

type TabKey = 'recommended' | 'transfers' | 'procurement';

export function RedistributionPage() {
  const { role, actor, debouncedSearch, refreshTick, triggerRefresh, notify } = useAppContext();
  const [activeTab, setActiveTab] = useState<TabKey>('recommended');
  const [recommendations, setRecommendations] = useState<TransferRecommendation[]>([]);
  const [rejectedCandidates, setRejectedCandidates] = useState<RejectedCandidate[]>([]);
  const [transfers, setTransfers] = useState<TransferOrder[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedRecId, setExpandedRecId] = useState<string | null>(null);

  const loadAll = useCallback(async (forceRecalc = false) => {
    setLoading(true);
    try {
      const [redRes, trfRes, poRes] = await Promise.all([
        apiFetch<{
          recommendations: TransferRecommendation[];
          rejected_candidates: RejectedCandidate[];
        }>(
          forceRecalc ? '/api/redistribution/run' : '/api/redistribution/recommendations',
          { method: forceRecalc ? 'POST' : 'GET', role, actor }
        ),
        apiFetch<{ transfers: TransferOrder[] }>('/api/transfers', { role, actor }),
        apiFetch<{ purchase_orders: PurchaseOrder[] }>('/api/procurement/orders', { role, actor }),
      ]);

      // Hide recommendations that already have an active transfer order
      const activeDestMed = new Set(
        trfRes.transfers
          .filter((t) => ['PROPOSED', 'APPROVED', 'RESERVED', 'DISPATCHED'].includes(t.status))
          .map((t) => `${t.destination_facility_id}::${t.medicine_id}`)
      );
      setRecommendations(
        redRes.recommendations.filter(
          (r) => !activeDestMed.has(`${r.destination_facility_id}::${r.medicine_id}`)
        )
      );
      setRejectedCandidates(redRes.rejected_candidates);
      setTransfers(trfRes.transfers);
      setPurchaseOrders(poRes.purchase_orders);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load redistribution engine', 'error');
    } finally {
      setLoading(false);
    }
  }, [role, actor, notify]);

  useEffect(() => {
    loadAll(false);
  }, [loadAll, refreshTick]);

  const query = debouncedSearch.trim().toLowerCase();

  const filteredRecs = useMemo(
    () =>
      recommendations.filter(
        (r) =>
          !query ||
          r.source_facility_name.toLowerCase().includes(query) ||
          r.destination_facility_name.toLowerCase().includes(query) ||
          r.medicine_name.toLowerCase().includes(query) ||
          r.batch_no.toLowerCase().includes(query)
      ),
    [recommendations, query]
  );

  const filteredTransfers = useMemo(
    () =>
      transfers.filter(
        (t) =>
          !query ||
          (t.source_facility_name || '').toLowerCase().includes(query) ||
          (t.destination_facility_name || '').toLowerCase().includes(query) ||
          (t.medicine_name || '').toLowerCase().includes(query) ||
          t.transfer_code.toLowerCase().includes(query)
      ),
    [transfers, query]
  );

  const filteredPOs = useMemo(
    () =>
      purchaseOrders.filter(
        (p) =>
          !query ||
          (p.facility_name || '').toLowerCase().includes(query) ||
          (p.medicine_name || '').toLowerCase().includes(query) ||
          p.purchase_order_code.toLowerCase().includes(query)
      ),
    [purchaseOrders, query]
  );

  const handleCreateTransfer = async (rec: TransferRecommendation, approveImmediately: boolean) => {
    setBusyId(rec.id);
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
          approve_immediately: approveImmediately,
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
        approveImmediately
          ? `Transfer approved & batch ${rec.batch_no} reserved (${rec.recommended_quantity} ${rec.unit}s).`
          : `Transfer proposal created and queued for DMO authorization.`,
        'success'
      );
      setActiveTab('transfers');
      triggerRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create transfer order', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleTransferTransition = async (transferId: string, nextStatus: TransferStatus) => {
    setBusyId(transferId);
    try {
      await apiFetch(`/api/transfers/${transferId}/transition`, {
        method: 'POST',
        role,
        actor,
        body: { status: nextStatus },
      });
      notify(`Transfer order transitioned to ${nextStatus}.`, 'success');
      triggerRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to transition transfer order', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handlePoTransition = async (poId: string, nextStatus: PurchaseOrderStatus) => {
    setBusyId(poId);
    try {
      await apiFetch(`/api/procurement/${poId}/transition`, {
        method: 'POST',
        role,
        actor,
        body: { status: nextStatus },
      });
      notify(`Purchase Order updated to ${nextStatus}.`, 'success');
      triggerRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update purchase order', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const canApproveGovernance = role === 'DMO' || role === 'DISTRICT_ADMIN';
  const canWarehouseAction = role === 'WAREHOUSE_MANAGER' || role === 'DISTRICT_ADMIN' || role === 'DMO';

  return (
    <div className="space-y-5">
      {/* Header & Segmented Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#111A30]/90 border border-slate-700/60 rounded-xl"
          role="tablist"
          aria-label="Redistribution and procurement sections"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'recommended'}
            onClick={() => setActiveTab('recommended')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'recommended'
                ? 'bg-gradient-to-r from-blue-600/90 to-blue-500/70 text-white shadow-[0_0_16px_-4px_rgba(59,130,246,0.7)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Recommended Transfers ({filteredRecs.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'transfers'}
            onClick={() => setActiveTab('transfers')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'transfers'
                ? 'bg-gradient-to-r from-blue-600/90 to-blue-500/70 text-white shadow-[0_0_16px_-4px_rgba(59,130,246,0.7)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Transfer Orders Lifecycle ({filteredTransfers.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'procurement'}
            onClick={() => setActiveTab('procurement')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'procurement'
                ? 'bg-gradient-to-r from-blue-600/90 to-blue-500/70 text-white shadow-[0_0_16px_-4px_rgba(59,130,246,0.7)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Central Purchase Orders ({filteredPOs.length})
          </button>
        </div>

        <button
          type="button"
          onClick={() => loadAll(true)}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-[#111A30]/80 hover:bg-slate-800 border border-slate-700/60 hover:border-blue-500/50 rounded-xl cursor-pointer whitespace-nowrap transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Re-run Optimization Engine</span>
        </button>
      </div>

      {/* Tab 1: Recommended Transfers */}
      {activeTab === 'recommended' && (
        <div className="space-y-4">
          {filteredRecs.length === 0 ? (
            <div className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl p-8 text-center">
              <p className="text-sm font-semibold text-white">
                No pending lateral transfer recommendations.
              </p>
              <p className="mt-1 text-xs text-slate-400">
                All eligible transfers have been actioned or covered by central purchase orders.
              </p>
            </div>
          ) : (
            filteredRecs.map((rec) => {
              const isExpanded = expandedRecId === rec.id;
              return (
                <article
                  key={rec.id}
                  className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 hover:border-blue-500/40 rounded-2xl p-5 space-y-3.5 transition-colors"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <VedLabel tier={rec.ved_tier} />
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-semibold text-slate-200">
                          Priority: {rec.priority}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {rec.distance_km} km · ~{rec.estimated_travel_time_hours}h transit
                        </span>
                        {rec.cold_chain_verified && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-cyan-300 font-medium">
                              <Snowflake className="w-3.5 h-3.5" aria-hidden="true" />
                              Cold-Chain Verified (2–8°C)
                            </span>
                          </>
                        )}
                      </div>

                      <h3 className="font-display text-base font-bold text-white flex flex-wrap items-center gap-2">
                        <span>{rec.source_facility_name}</span>
                        <ArrowRight className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
                        <span>{rec.destination_facility_name}</span>
                      </h3>

                      <div className="text-sm text-slate-200">
                        <span className="font-mono font-bold tabular-nums text-cyan-300">
                          {rec.recommended_quantity} {rec.unit}s
                        </span>{' '}
                        of <span className="font-semibold text-white">{rec.source_medicine_name}</span>{' '}
                        <span className="text-xs text-slate-400 font-mono">
                          (Batch {rec.batch_no} · Exp {formatDate(rec.batch_expiry_date)} · {rec.days_until_expiry}d left)
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {canApproveGovernance ? (
                        <button
                          type="button"
                          disabled={busyId === rec.id}
                          onClick={() => handleCreateTransfer(rec, true)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 rounded-xl shadow-[0_0_18px_-4px_rgba(59,130,246,0.65)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {busyId === rec.id
                              ? 'Reserving...'
                              : rec.requires_dmo_clinical_approval
                                ? 'Approve Substitution & Reserve'
                                : 'Approve & Reserve Stock'}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === rec.id}
                          onClick={() => handleCreateTransfer(rec, false)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-xl disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          <span>Propose for DMO Review</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {rec.is_substitution && (
                    <div className="bg-amber-500/12 border border-amber-500/35 rounded-xl px-4 py-3 text-xs text-amber-200 flex items-start gap-2.5">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
                      <div>
                        <span className="font-semibold text-amber-100">
                          Clinically Approved Generic Substitution ({rec.substitution_group}) — DMO Sign-off Required:
                        </span>{' '}
                        Recipient requested {rec.medicine_name}. Donor holds equivalent active salt &amp; strength ({rec.source_medicine_name}).
                      </div>
                    </div>
                  )}

                  <p className="text-xs text-slate-300 leading-relaxed">{rec.explanation}</p>

                  {/* Quantitative Impact Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-800 text-xs">
                    <div>
                      <span className="text-slate-400">Recipient Cover:</span>{' '}
                      <span className="font-mono font-semibold tabular-nums text-white">
                        {rec.recipient_dos_before}d → {rec.recipient_dos_after}d
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">Donor Protected:</span>{' '}
                      <span className="font-mono font-semibold tabular-nums text-emerald-300">
                        {rec.donor_dos_before}d → {rec.donor_dos_after}d
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">Batch Value:</span>{' '}
                      <span className="font-mono font-semibold tabular-nums text-white">
                        {formatINR(rec.estimated_value_inr)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">FEFO Saved:</span>{' '}
                      <span className="font-mono font-semibold tabular-nums text-cyan-300">
                        {formatINR(rec.expiry_wastage_saved_inr)}
                      </span>
                    </div>
                  </div>

                  {/* Expandable Rejected Alternatives */}
                  {rec.rejected_alternatives.length > 0 && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => setExpandedRecId(isExpanded ? null : rec.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-cyan-300 cursor-pointer"
                      >
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>
                          Explainability: {rec.rejected_alternatives.length} nearby donor(s) rejected for this transfer
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="mt-2.5 border border-slate-700/60 rounded-xl divide-y divide-slate-800 bg-[#0B132B]/80">
                          {rec.rejected_alternatives.map((rej, idx) => (
                            <div key={`${rej.candidate_facility_id}-${idx}`} className="px-4 py-3 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-white">
                                  {rej.candidate_facility_name} ({rej.distance_km} km)
                                </span>
                                <span className="font-mono text-[11px] font-semibold text-red-300">
                                  {rej.rejection_stage.replace(/_/g, ' ')}
                                </span>
                              </div>
                              <p className="mt-1 text-slate-300">{rej.explanation}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })
          )}

          {/* District-wide Blocked / Rejected Safety Log */}
          {rejectedCandidates.some((r) => r.rejection_stage === 'COLD_CHAIN_VIOLATION') && (
            <section className="bg-red-950/25 backdrop-blur-md border border-red-500/35 rounded-2xl p-5 space-y-2.5">
              <h3 className="font-display text-sm font-semibold text-red-200 flex items-center gap-2">
                <Snowflake className="w-4 h-4 text-red-400" aria-hidden="true" />
                <span>Hard-Constraint Safety Rejections (Cold-Chain &amp; Protection Audit)</span>
              </h3>
              <div className="divide-y divide-red-500/20">
                {rejectedCandidates
                  .filter((r) => r.rejection_stage === 'COLD_CHAIN_VIOLATION')
                  .map((rej, idx) => (
                    <div key={`cold-${idx}`} className="py-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-white">
                          {rej.candidate_facility_name} → {rej.recipient_facility_name} · {rej.medicine_name}
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-red-300">
                          COLD CHAIN VIOLATION
                        </span>
                      </div>
                      <p className="mt-1 text-slate-300">{rej.explanation}</p>
                    </div>
                  ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Tab 2: Transfer Orders Lifecycle */}
      {activeTab === 'transfers' && (
        <section className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-700/50 flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Lateral Transfer Orders Lifecycle
              </h2>
              <p className="text-xs text-slate-400">
                Atomic ledger progression: Proposed → Reserved (stock locked) → Dispatched (in-transit) → Received → Closed
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <caption className="sr-only">
                Lateral transfer orders lifecycle tracking transfer code, route, medicine, batch, quantity, status, and actions
              </caption>
              <thead className="bg-[#0B132B]/90 border-b border-slate-700/60 text-slate-300">
                <tr>
                  <th scope="col" className="text-left font-medium px-4 py-3">Transfer Code</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Route</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Medicine &amp; Batch</th>
                  <th scope="col" className="text-right font-medium px-4 py-3">Qty</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Status</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Approved By</th>
                  <th scope="col" className="text-right font-medium px-4 py-3">Lifecycle Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filteredTransfers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                      No transfer orders match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredTransfers.map((trf) => (
                    <tr key={trf.id} className="hover:bg-slate-800/45 transition-colors">
                      <td className="px-4 py-3 font-mono font-medium text-cyan-300 whitespace-nowrap">
                        {trf.transfer_code}
                        <div className="text-[11px] text-slate-400 font-sans">
                          {formatDateTime(trf.proposed_at)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-white">
                          {trf.source_facility_name} → {trf.destination_facility_name}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                          {trf.estimated_road_distance} km · ~{trf.estimated_travel_time}h
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-white">{trf.medicine_name}</div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          Batch {trf.batch_no} · Exp {formatDate(trf.batch_expiry_date)}
                          {trf.metadata?.is_substitution ? ' · Substitution' : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-white">
                        {trf.approved_quantity ?? trf.proposed_quantity}
                      </td>
                      <td className="px-4 py-3">
                        <StatusText status={trf.status} />
                      </td>
                      <td className="px-4 py-3 text-slate-300">
                        {trf.approved_by || 'Pending DMO'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {trf.status === 'PROPOSED' && canApproveGovernance && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === trf.id}
                                onClick={() => handleTransferTransition(trf.id, 'RESERVED')}
                                className="px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg cursor-pointer"
                              >
                                Approve &amp; Reserve
                              </button>
                              <button
                                type="button"
                                disabled={busyId === trf.id}
                                onClick={() => handleTransferTransition(trf.id, 'REJECTED')}
                                className="px-2.5 py-1.5 text-xs font-medium text-red-300 border border-red-500/40 hover:bg-red-500/15 rounded-lg cursor-pointer"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {(trf.status === 'RESERVED' || trf.status === 'APPROVED') && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === trf.id}
                                onClick={() => handleTransferTransition(trf.id, 'DISPATCHED')}
                                className="px-2.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg cursor-pointer"
                              >
                                Mark Dispatched
                              </button>
                              <button
                                type="button"
                                disabled={busyId === trf.id}
                                onClick={() => handleTransferTransition(trf.id, 'CANCELLED')}
                                className="px-2.5 py-1.5 text-xs font-medium text-slate-300 border border-slate-700 hover:bg-slate-800 rounded-lg cursor-pointer"
                              >
                                Cancel
                              </button>
                            </>
                          )}
                          {trf.status === 'DISPATCHED' && (
                            <button
                              type="button"
                              disabled={busyId === trf.id}
                              onClick={() => handleTransferTransition(trf.id, 'RECEIVED')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg cursor-pointer"
                            >
                              <PackageCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Confirm Receipt</span>
                            </button>
                          )}
                          {trf.status === 'RECEIVED' && (
                            <button
                              type="button"
                              disabled={busyId === trf.id}
                              onClick={() => handleTransferTransition(trf.id, 'CLOSED')}
                              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 border border-slate-600 hover:bg-slate-800 rounded-lg cursor-pointer"
                            >
                              Close Order
                            </button>
                          )}
                          {['CLOSED', 'REJECTED', 'CANCELLED'].includes(trf.status) && (
                            <span className="text-[11px] text-slate-300">Completed</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Tab 3: Central Purchase Orders */}
      {activeTab === 'procurement' && (
        <section className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-700/50 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Central Warehouse Purchase Orders (Fallback Procurement)
              </h2>
              <p className="text-xs text-slate-400">
                Automatically generated whenever a critical shortage cannot be covered safely via local lateral transfer.
              </p>
            </div>
            <div className="text-xs text-indigo-300 font-medium">
              {role === 'WAREHOUSE_MANAGER'
                ? 'Warehouse Manager dispatch controls active'
                : 'Switch to DMO to approve or Warehouse Mgr to dispatch'}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <caption className="sr-only">
                Central warehouse purchase orders generated as fallback procurement for uncovered shortages
              </caption>
              <thead className="bg-[#0B132B]/90 border-b border-slate-700/60 text-slate-300">
                <tr>
                  <th scope="col" className="text-left font-medium px-4 py-3">PO Code</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Facility &amp; Medicine</th>
                  <th scope="col" className="text-right font-medium px-4 py-3">Qty</th>
                  <th scope="col" className="text-right font-medium px-4 py-3">Est. Cost</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Reason</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Status</th>
                  <th scope="col" className="text-right font-medium px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filteredPOs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                      No central warehouse purchase orders pending.
                    </td>
                  </tr>
                ) : (
                  filteredPOs.map((po) => (
                    <tr key={po.id} className="hover:bg-slate-800/45 transition-colors">
                      <td className="px-4 py-3 font-mono font-medium text-indigo-300 whitespace-nowrap">
                        {po.purchase_order_code}
                        <div className="text-[11px] font-sans font-semibold text-red-400">
                          {po.priority}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-white">{po.facility_name}</div>
                        <div className="text-slate-300">
                          {po.medicine_name}{' '}
                          {po.ved_tier && <span className="text-slate-400">· {po.ved_tier}</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-white whitespace-nowrap">
                        {po.requested_quantity} {po.metadata?.unit || 'units'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-cyan-300 whitespace-nowrap">
                        {formatINR(Number(po.metadata?.estimated_cost_inr || 0))}
                      </td>
                      <td className="px-4 py-3 max-w-xs text-slate-300 leading-relaxed">
                        {po.reason}
                      </td>
                      <td className="px-4 py-3">
                        <StatusText status={po.status} />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {po.status === 'PROPOSED' && canApproveGovernance && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === po.id}
                                onClick={() => handlePoTransition(po.id, 'APPROVED')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg cursor-pointer"
                              >
                                <ShoppingCart className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Approve PO</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyId === po.id}
                                onClick={() => handlePoTransition(po.id, 'REJECTED')}
                                className="px-2.5 py-1.5 text-xs font-medium text-red-300 border border-red-500/40 hover:bg-red-500/15 rounded-lg cursor-pointer"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {po.status === 'APPROVED' && canWarehouseAction && (
                            <button
                              type="button"
                              disabled={busyId === po.id}
                              onClick={() => handlePoTransition(po.id, 'DISPATCHED')}
                              className="px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg cursor-pointer"
                            >
                              Dispatch from Warehouse
                            </button>
                          )}
                          {po.status === 'DISPATCHED' && canWarehouseAction && (
                            <button
                              type="button"
                              disabled={busyId === po.id}
                              onClick={() => handlePoTransition(po.id, 'DELIVERED')}
                              className="px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg cursor-pointer"
                            >
                              Confirm Delivery
                            </button>
                          )}
                          {['DELIVERED', 'REJECTED'].includes(po.status) && (
                            <span className="text-[11px] text-slate-300">Finalized</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
