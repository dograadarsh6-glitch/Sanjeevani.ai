import { memo, useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, TrendingDown } from 'lucide-react';
import type { ForecastItem } from '../../shared/types';

interface StockoutForecastChartProps {
  forecasts: ForecastItem[];
  onSelectFacility?: (facilityId: string) => void;
}

const SERIES_COLORS = [
  { key: 's0', stroke: '#EF4444', gradId: 'afGradRed', labelText: 'text-red-300' },
  { key: 's1', stroke: '#3B82F6', gradId: 'afGradBlue', labelText: 'text-blue-300' },
  { key: 's2', stroke: '#06B6D4', gradId: 'afGradCyan', labelText: 'text-cyan-300' },
];

export const StockoutForecastChart = memo(function StockoutForecastChart({
  forecasts,
  onSelectFacility,
}: StockoutForecastChartProps) {
  // Select 3 representative at-risk / watchlist medicines spanning Critical (<=4d), Warning (5-9d), and Watch (9-15d)
  const trackedSeries = useMemo(() => {
    const valid = forecasts
      .filter((f) => !f.is_stale && f.days_of_stock !== null && f.forecast_daily_demand > 0)
      .sort((a, b) => (a.days_of_stock ?? 999) - (b.days_of_stock ?? 999));

    const picked: ForecastItem[] = [];
    const seenMeds = new Set<string>();

    const tryPick = (predicate: (f: ForecastItem) => boolean) => {
      const found = valid.find((f) => !seenMeds.has(f.medicine_id) && predicate(f));
      if (found) {
        seenMeds.add(found.medicine_id);
        picked.push(found);
      }
    };

    // 1. Primary critical stockout curve (prefer ORS at PHC Rampur or lowest critical <= 4.5d)
    tryPick((f) => f.medicine_id === 'med_ors' && (f.days_of_stock ?? 99) <= 5);
    if (picked.length === 0) tryPick((f) => (f.days_of_stock ?? 99) <= 5);

    // 2. Warning / mid-horizon curve (5d - 9.5d DOS)
    tryPick((f) => (f.days_of_stock ?? 0) >= 5 && (f.days_of_stock ?? 99) <= 9.5);

    // 3. Watchlist / 14-day horizon curve (9.5d - 16d DOS)
    tryPick((f) => (f.days_of_stock ?? 0) > 9.5 && (f.days_of_stock ?? 99) <= 18);

    // Backfill if any bucket was empty
    for (const item of valid) {
      if (picked.length >= 3) break;
      if (seenMeds.has(item.medicine_id)) continue;
      seenMeds.add(item.medicine_id);
      picked.push(item);
    }

    return picked;
  }, [forecasts]);

  const { chartData, criticalPoint, criticalDays } = useMemo(() => {
    const horizons = [
      { day: 0, label: 'Today' },
      { day: 3, label: '3 Days' },
      { day: 7, label: '7 Days' },
      { day: 14, label: '14 Days' },
    ];

    const points = horizons.map(({ day, label }) => {
      const row: Record<string, string | number> = { label, day };
      trackedSeries.forEach((item, idx) => {
        // Normalize against a 12-day safe buffer target so critical, warning, and watchlist curves fill 0-100% cleanly
        const targetStock = Math.max(item.forecast_daily_demand * 12, 1);
        const remainingUnits = Math.max(
          0,
          Math.round(item.available_quantity - item.forecast_daily_demand * day)
        );
        const pct = Math.min(100, Math.round((remainingUnits / targetStock) * 100));
        row[`s${idx}`] = pct;
        row[`u${idx}`] = remainingUnits;
      });
      return row;
    });

    const leadItem = trackedSeries[0];
    const leadDays =
      leadItem?.days_of_stock !== null && leadItem?.days_of_stock !== undefined
        ? Math.max(1, Math.round(leadItem.days_of_stock))
        : 3;

    const anchorLabel = leadDays <= 4 ? '3 Days' : leadDays <= 9 ? '7 Days' : '14 Days';
    const anchorRow = points.find((p) => p.label === anchorLabel) || points[1];

    return {
      chartData: points,
      criticalPoint: {
        label: anchorLabel,
        value: Number(anchorRow?.s0 ?? 0),
      },
      criticalDays: leadDays,
    };
  }, [trackedSeries]);

  const leadItem = trackedSeries[0] ?? null;

  return (
    <section className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl p-5 flex flex-col justify-between h-full">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-white flex items-center gap-2 whitespace-nowrap">
            <TrendingDown className="w-4 h-4 text-red-400 shrink-0" aria-hidden="true" />
            <span>Predictive Stockout Forecast</span>
          </h2>
          {leadItem && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/15 border border-red-500/40 text-[10px] font-semibold text-red-300 shadow-[0_0_16px_-4px_rgba(239,68,68,0.65)] whitespace-nowrap shrink-0">
              <AlertTriangle className="w-3 h-3 text-red-400 shrink-0" aria-hidden="true" />
              <span>Risk in {criticalDays}d</span>
            </span>
          )}
        </div>
        <p className="text-xs text-slate-400 mt-1">
          Projected depletion across Today → 14 Days (% of 12-day safe cover)
        </p>

        {/* Highlighted floating critical callout strip */}
        {leadItem && (
          <button
            type="button"
            onClick={() => onSelectFacility?.(leadItem.facility_id)}
            className="mt-3 w-full text-left px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/35 hover:border-red-400/55 transition-colors flex items-center justify-between gap-2 cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold text-red-200 truncate">
                Stockout Risk in {criticalDays} Days · {leadItem.facility_name}
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
                {leadItem.medicine_name.split('(')[0].trim()} · {leadItem.available_quantity} {leadItem.standard_unit}s left
              </div>
            </div>
            <span className="text-xs font-mono font-bold text-red-300 whitespace-nowrap shrink-0">
              {leadItem.days_of_stock}d
            </span>
          </button>
        )}
      </div>

      {/* Glowing Dark Spline / Area Chart */}
      <div
        role="img"
        aria-label={
          leadItem
            ? `Predictive stockout depletion chart tracking ${trackedSeries.length} medicines over 14 days. Most urgent: ${leadItem.medicine_name} at ${leadItem.facility_name} with ${leadItem.days_of_stock} days of stock remaining.`
            : 'Predictive stockout depletion chart showing no active depletion risks.'
        }
        className="relative h-[230px] w-full mt-4"
      >
        {trackedSeries.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-300">
            No active stock depletion risks detected.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={chartData}
              margin={{ top: 14, right: 14, left: -18, bottom: 2 }}
            >
              <defs>
                <linearGradient id="afGradRed" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#EF4444" stopOpacity={0.42} />
                  <stop offset="95%" stopColor="#EF4444" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="afGradBlue" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.34} />
                  <stop offset="95%" stopColor="#3B82F6" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="afGradCyan" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#06B6D4" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#06B6D4" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="rgba(148, 163, 184, 0.14)"
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#94A3B8' }}
                axisLine={{ stroke: 'rgba(148, 163, 184, 0.2)' }}
                tickLine={false}
              />
              <YAxis
                domain={[0, 100]}
                tickFormatter={(v) => `${v}%`}
                tick={{ fontSize: 10, fill: '#94A3B8' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0B132B',
                  borderColor: 'rgba(71, 85, 105, 0.7)',
                  borderRadius: '12px',
                  fontSize: '12px',
                  color: '#F8FAFC',
                  boxShadow: '0 10px 30px rgba(0, 0, 0, 0.55)',
                }}
                labelStyle={{ color: '#CBD5E1', fontWeight: 600, marginBottom: '4px' }}
                formatter={(value: unknown, name: unknown, props: { payload?: Record<string, number> }) => {
                  const idx = SERIES_COLORS.findIndex((s) => s.key === String(name));
                  const item = trackedSeries[idx];
                  const units = props?.payload?.[`u${idx}`];
                  if (!item) return [`${value}%`, String(name)];
                  return [
                    `${value}% cover (${units ?? 0} ${item.standard_unit}s)`,
                    `${item.medicine_name.split('(')[0].trim()} · ${item.facility_name}`,
                  ];
                }}
              />
              {/* Render background cyan/blue first so crimson critical line sits crisply on top */}
              {[...trackedSeries].reverse().map((item) => {
                const origIdx = trackedSeries.indexOf(item);
                const cfg = SERIES_COLORS[origIdx];
                return (
                  <Area
                    key={item.medicine_id}
                    type="monotone"
                    dataKey={cfg.key}
                    name={cfg.key}
                    stroke={cfg.stroke}
                    strokeWidth={2.5}
                    fill={`url(#${cfg.gradId})`}
                    dot={{ r: 3.5, fill: cfg.stroke, stroke: '#0B132B', strokeWidth: 1.5 }}
                    activeDot={{ r: 5.5, fill: cfg.stroke, stroke: '#FFFFFF', strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                );
              })}
              {leadItem && (
                <ReferenceDot
                  x={criticalPoint.label}
                  y={criticalPoint.value}
                  r={6}
                  fill="#EF4444"
                  stroke="#FCA5A5"
                  strokeWidth={2}
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Compact Interactive Legend */}
      <div className="mt-3 pt-3 border-t border-slate-700/50 space-y-1.5">
        {trackedSeries.map((item, idx) => {
          const cfg = SERIES_COLORS[idx];
          return (
            <button
              key={`${item.facility_id}-${item.medicine_id}`}
              type="button"
              onClick={() => onSelectFacility?.(item.facility_id)}
              className="w-full flex items-center justify-between gap-2 text-xs py-1 px-2 -mx-2 rounded-lg hover:bg-slate-800/60 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{
                    backgroundColor: cfg.stroke,
                    boxShadow: `0 0 8px ${cfg.stroke}`,
                  }}
                  aria-hidden="true"
                />
                <span className="text-slate-200 font-medium truncate">
                  {item.medicine_name.split('(')[0].trim()}
                </span>
                <span className="text-slate-400 text-[11px] truncate">
                  ({item.facility_name})
                </span>
              </span>
              <span className={`font-mono tabular-nums font-semibold shrink-0 ${cfg.labelText}`}>
                {item.days_of_stock}d
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
});
