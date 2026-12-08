import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock, Save, ShieldCheck } from 'lucide-react';
import type { AuditLog, PolicySettings } from '../../shared/types';
import { useAppContext } from '../context/AppContext';
import { apiFetch, DEMO_ROLES, formatDateTime } from '../lib/api';

export function AuditSettingsPage() {
  const { role, actor, debouncedSearch, refreshTick, triggerRefresh, notify } = useAppContext();
  const [tab, setTab] = useState<'audit' | 'policy'>('audit');
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [policy, setPolicy] = useState<PolicySettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [policyError, setPolicyError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [logRes, polRes] = await Promise.all([
        apiFetch<{ logs: AuditLog[] }>('/api/audit-logs?limit=100', { role, actor }),
        apiFetch<{ policy: PolicySettings }>('/api/settings/policy', { role, actor }),
      ]);
      setLogs(logRes.logs);
      setPolicy(polRes.policy);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load audit & settings', 'error');
    }
  }, [role, actor, notify]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  const isAdmin = role === 'DISTRICT_ADMIN';

  const filteredLogs = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (l) =>
        l.actor.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.entity_type.toLowerCase().includes(q) ||
        (l.reason || '').toLowerCase().includes(q)
    );
  }, [logs, debouncedSearch]);

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!policy) return;
    if (policy.aiConfidenceThreshold < 0.5 || policy.aiConfidenceThreshold > 0.99) {
      setPolicyError('AI Human-Review Confidence Gate must be between 0.50 and 0.99.');
      return;
    }
    setPolicyError(null);
    setSaving(true);
    try {
      const res = await apiFetch<{ policy: PolicySettings }>('/api/settings/policy', {
        method: 'PUT',
        role,
        actor,
        body: policy,
      });
      setPolicy(res.policy);
      notify('District governance thresholds saved and recorded to audit trail.', 'success');
      triggerRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update policy settings';
      setPolicyError(msg);
      notify(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex items-center gap-1 p-1 bg-[#111A30]/90 border border-slate-700/60 rounded-xl"
          role="tablist"
          aria-label="Audit and governance sections"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'audit'}
            onClick={() => setTab('audit')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap transition-all ${
              tab === 'audit'
                ? 'bg-gradient-to-r from-blue-600/90 to-blue-500/70 text-white shadow-[0_0_16px_-4px_rgba(59,130,246,0.7)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Append-Only Audit Trail ({logs.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'policy'}
            onClick={() => setTab('policy')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap transition-all ${
              tab === 'policy'
                ? 'bg-gradient-to-r from-blue-600/90 to-blue-500/70 text-white shadow-[0_0_16px_-4px_rgba(59,130,246,0.7)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Policy Thresholds &amp; RBAC
          </button>
        </div>
      </div>

      {/* Tab 1: Append-Only Audit Log */}
      {tab === 'audit' && (
        <section className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-700/50 flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Immutable Governance Audit Log
              </h2>
              <p className="text-xs text-slate-400">
                Every AI extraction, human ledger posting, lateral transfer transition, PO action, policy change, and simulation run is appended with actor and role provenance.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <caption className="sr-only">
                Immutable governance audit trail listing timestamps, actors, roles, actions, entities, and summaries
              </caption>
              <thead className="bg-[#0B132B]/90 border-b border-slate-700/60 text-slate-300">
                <tr>
                  <th scope="col" className="text-left font-medium px-4 py-3">Timestamp</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Actor &amp; Role</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Action</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Entity</th>
                  <th scope="col" className="text-left font-medium px-4 py-3">Reason / Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-800/45 transition-colors">
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                      {formatDateTime(log.timestamp)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-medium text-white">{log.actor}</div>
                      <div className="text-[11px] text-slate-300 font-mono">{log.role}</div>
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-cyan-300 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                      {log.entity_type}:{log.entity_id.slice(0, 14)}
                    </td>
                    <td className="px-4 py-3 text-slate-200 max-w-md">
                      {log.reason || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Tab 2: Policy Thresholds & Role Permissions */}
      {tab === 'policy' && policy && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form
            onSubmit={handleSavePolicy}
            className="lg:col-span-7 bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl p-6 space-y-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-700/50 pb-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-white">
                  Forecasting, Freshness &amp; Redistribution Policy Thresholds
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Changes immediately govern DOS risk classifications, donor protection reserves, and AI review gates.
                </p>
              </div>
              {!isAdmin && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/35 text-xs font-medium text-amber-300 whitespace-nowrap">
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  Switch to District Admin to edit
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label htmlFor="pol-warning" className="block font-medium text-slate-300 mb-1.5">
                  Amber Warning Horizon (days)
                </label>
                <input
                  id="pol-warning"
                  type="number"
                  min={3}
                  max={30}
                  disabled={!isAdmin}
                  value={policy.warningHorizonDays}
                  onChange={(e) =>
                    setPolicy({ ...policy, warningHorizonDays: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-[#080E1E] border border-slate-700/70 rounded-xl font-mono text-white disabled:opacity-60 focus:outline-none focus:border-blue-500/70"
                />
              </div>

              <div>
                <label htmlFor="pol-donor-horizon" className="block font-medium text-slate-300 mb-1.5">
                  Donor Protection Horizon (days)
                </label>
                <input
                  id="pol-donor-horizon"
                  type="number"
                  min={5}
                  max={45}
                  disabled={!isAdmin}
                  value={policy.donorProtectionHorizonDays}
                  onChange={(e) =>
                    setPolicy({ ...policy, donorProtectionHorizonDays: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-[#080E1E] border border-slate-700/70 rounded-xl font-mono text-white disabled:opacity-60 focus:outline-none focus:border-blue-500/70"
                />
              </div>

              <div>
                <label htmlFor="pol-donor-safety" className="block font-medium text-slate-300 mb-1.5">
                  Donor Safety Stock Buffer (days)
                </label>
                <input
                  id="pol-donor-safety"
                  type="number"
                  min={1}
                  max={20}
                  disabled={!isAdmin}
                  value={policy.donorSafetyStockDays}
                  onChange={(e) =>
                    setPolicy({ ...policy, donorSafetyStockDays: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-[#080E1E] border border-slate-700/70 rounded-xl font-mono text-white disabled:opacity-60 focus:outline-none focus:border-blue-500/70"
                />
              </div>

              <div>
                <label htmlFor="pol-radius" className="block font-medium text-slate-300 mb-1.5">
                  Max Lateral Redistribution Radius (km)
                </label>
                <input
                  id="pol-radius"
                  type="number"
                  min={5}
                  max={100}
                  disabled={!isAdmin}
                  value={policy.maxRedistributionRadiusKm}
                  onChange={(e) =>
                    setPolicy({ ...policy, maxRedistributionRadiusKm: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-[#080E1E] border border-slate-700/70 rounded-xl font-mono text-white disabled:opacity-60 focus:outline-none focus:border-blue-500/70"
                />
              </div>

              <div>
                <label htmlFor="pol-freshness" className="block font-medium text-slate-300 mb-1.5">
                  Stale Inventory Freshness Limit (hours)
                </label>
                <input
                  id="pol-freshness"
                  type="number"
                  min={6}
                  max={168}
                  disabled={!isAdmin}
                  value={policy.freshnessThresholdHours}
                  onChange={(e) =>
                    setPolicy({ ...policy, freshnessThresholdHours: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-[#080E1E] border border-slate-700/70 rounded-xl font-mono text-white disabled:opacity-60 focus:outline-none focus:border-blue-500/70"
                />
              </div>

              <div>
                <label htmlFor="pol-expiry-buf" className="block font-medium text-slate-300 mb-1.5">
                  FEFO Expiry Buffer (days)
                </label>
                <input
                  id="pol-expiry-buf"
                  type="number"
                  min={1}
                  max={45}
                  disabled={!isAdmin}
                  value={policy.expiryBufferDays}
                  onChange={(e) =>
                    setPolicy({ ...policy, expiryBufferDays: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-[#080E1E] border border-slate-700/70 rounded-xl font-mono text-white disabled:opacity-60 focus:outline-none focus:border-blue-500/70"
                />
              </div>

              <div>
                <label htmlFor="pol-ai-conf" className="block font-medium text-slate-300 mb-1.5">
                  AI Human-Review Confidence Gate (0–1)
                </label>
                <input
                  id="pol-ai-conf"
                  type="number"
                  step="0.05"
                  min={0.5}
                  max={0.99}
                  disabled={!isAdmin}
                  value={policy.aiConfidenceThreshold}
                  onChange={(e) =>
                    setPolicy({ ...policy, aiConfidenceThreshold: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-[#080E1E] border border-slate-700/70 rounded-xl font-mono text-white disabled:opacity-60 focus:outline-none focus:border-blue-500/70"
                />
              </div>

              <div>
                <label htmlFor="pol-rain-heavy" className="block font-medium text-slate-300 mb-1.5">
                  Heavy Rainfall Multiplier (Simulation Param)
                </label>
                <input
                  id="pol-rain-heavy"
                  type="number"
                  step="0.05"
                  min={1.0}
                  max={3.5}
                  disabled={!isAdmin}
                  value={policy.rainfallMultiplierHeavy}
                  onChange={(e) =>
                    setPolicy({ ...policy, rainfallMultiplierHeavy: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-[#080E1E] border border-slate-700/70 rounded-xl font-mono text-white disabled:opacity-60 focus:outline-none focus:border-blue-500/70"
                />
              </div>
            </div>

            {policyError && (
              <div
                id="policy-form-error"
                role="alert"
                className="rounded-xl bg-red-950/60 border border-red-500/40 px-4 py-2.5 text-xs font-medium text-red-200"
              >
                {policyError}
              </div>
            )}

            <div className="pt-3 border-t border-slate-700/50 flex items-center justify-end">
              <button
                type="submit"
                disabled={!isAdmin || saving}
                aria-describedby={policyError ? 'policy-form-error' : undefined}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 rounded-xl disabled:opacity-45 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{saving ? 'Saving Policy...' : 'Save Policy Thresholds'}</span>
              </button>
            </div>
          </form>

          {/* Role-Based Access Matrix */}
          <section className="lg:col-span-5 bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-cyan-400" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-white">
                Role Permissions &amp; Decision Governance
              </h2>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Sanjeevani.ai is a clinical and supply-chain decision-support system. Actual lateral transfers, generic substitutions, low-confidence AI reviews, and central procurement orders require authorized human approval enforced server-side.
            </p>

            <div className="divide-y divide-slate-800 border border-slate-700/60 rounded-xl overflow-hidden">
              {DEMO_ROLES.map((r) => (
                <div
                  key={r.role}
                  className={`p-3.5 text-xs ${
                    r.role === role ? 'bg-blue-500/15' : 'bg-[#0B132B]/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">{r.label}</span>
                    {r.role === role && (
                      <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/35 font-mono text-[10px] font-semibold text-cyan-300">
                        ACTIVE ROLE
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-slate-300 leading-relaxed">{r.description}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
