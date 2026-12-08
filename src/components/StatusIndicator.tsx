import { memo } from 'react';
import { AlertTriangle, CheckCircle2, Clock, ShieldAlert } from 'lucide-react';
import type { RiskStatus, VedTier } from '../../shared/types';

export const RiskStatusLabel = memo(function RiskStatusLabel({
  status,
  compact = false,
}: {
  status: RiskStatus;
  compact?: boolean;
}) {
  const config: Record<
    RiskStatus,
    { label: string; pillClass: string; Icon: typeof CheckCircle2 }
  > = {
    GREEN: {
      label: compact ? 'Safe' : 'Safe Cover',
      pillClass:
        'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30',
      Icon: CheckCircle2,
    },
    AMBER: {
      label: compact ? 'Warning' : 'Warning (<10d)',
      pillClass:
        'bg-amber-500/15 text-amber-300 border border-amber-500/30',
      Icon: AlertTriangle,
    },
    RED: {
      label: compact ? 'Critical' : 'Critical Risk',
      pillClass:
        'bg-red-500/15 text-red-300 border border-red-500/35',
      Icon: ShieldAlert,
    },
    GREY: {
      label: compact ? 'Stale' : 'Stale Data',
      pillClass:
        'bg-slate-500/20 text-slate-200 border border-slate-500/35',
      Icon: Clock,
    },
  };

  const { label, pillClass, Icon } = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${pillClass}`}
    >
      <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
});

export const VedLabel = memo(function VedLabel({ tier }: { tier: VedTier }) {
  const cls =
    tier === 'VITAL'
      ? 'bg-red-500/15 text-red-300 border border-red-500/30'
      : tier === 'ESSENTIAL'
        ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
        : 'bg-slate-700/50 text-slate-200 border border-slate-600/50';
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${cls}`}
    >
      {tier}
    </span>
  );
});

export const StatusText = memo(function StatusText({ status }: { status: string }) {
  const colorMap: Record<string, string> = {
    PROPOSED: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    APPROVED: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    RESERVED: 'bg-blue-500/15 text-blue-300 border-blue-500/35',
    DISPATCHED: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
    RECEIVED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    CLOSED: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/35',
    DELIVERED: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/35',
    REJECTED: 'bg-red-500/15 text-red-300 border-red-500/35',
    CANCELLED: 'bg-slate-700/50 text-slate-300 border-slate-600/50',
    AUTO_VALIDATED: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    NEEDS_REVIEW: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    APPROVED_POSTED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    DUPLICATE_BLOCKED: 'bg-slate-700/50 text-slate-200 border-slate-600/50',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap ${
        colorMap[status] || 'bg-slate-700/50 text-slate-200 border-slate-600/50'
      }`}
    >
      {status.replace(/_/g, ' ')}
    </span>
  );
});
