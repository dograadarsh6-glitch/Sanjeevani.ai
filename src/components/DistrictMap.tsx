import { memo, useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import type {
  FacilitySummary,
  RejectedCandidate,
  RiskStatus,
  TransferRecommendation,
} from '../../shared/types';

interface DistrictMapProps {
  facilities: FacilitySummary[];
  recommendations: TransferRecommendation[];
  rejectedCandidates: RejectedCandidate[];
  selectedFacilityId: string | null;
  highlightedRecId?: string | null;
  onSelectFacility: (facilityId: string) => void;
}

const RISK_STYLES: Record<
  RiskStatus,
  { color: string; glow: string; label: string; pulse: boolean }
> = {
  GREEN: {
    color: '#10B981',
    glow: 'rgba(16, 185, 129, 0.55)',
    label: 'Surplus / Safe',
    pulse: false,
  },
  AMBER: {
    color: '#F59E0B',
    glow: 'rgba(245, 158, 11, 0.55)',
    label: 'Warning (<10d)',
    pulse: false,
  },
  RED: {
    color: '#EF4444',
    glow: 'rgba(239, 68, 68, 0.65)',
    label: 'At Risk',
    pulse: true,
  },
  GREY: {
    color: '#64748B',
    glow: 'rgba(100, 116, 139, 0.45)',
    label: 'Stale (>48h)',
    pulse: false,
  },
};

/** Generate curved arc coordinates between two lat/lng points for polished route lines */
function computeCurvedArc(
  start: [number, number],
  end: [number, number],
  segments = 24
): [number, number][] {
  const [lat1, lng1] = start;
  const [lat2, lng2] = end;
  const midLat = (lat1 + lat2) / 2;
  const midLng = (lng1 + lng2) / 2;
  const dLat = lat2 - lat1;
  const dLng = lng2 - lng1;
  const dist = Math.hypot(dLat, dLng) || 0.001;
  const offset = dist * 0.22;
  const ctrlLat = midLat - (dLng / dist) * offset;
  const ctrlLng = midLng + (dLat / dist) * offset;

  const pts: [number, number][] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const inv = 1 - t;
    const lat = inv * inv * lat1 + 2 * inv * t * ctrlLat + t * t * lat2;
    const lng = inv * inv * lng1 + 2 * inv * t * ctrlLng + t * t * lng2;
    pts.push([lat, lng]);
  }
  return pts;
}

export const DistrictMap = memo(function DistrictMap({
  facilities,
  recommendations,
  rejectedCandidates,
  selectedFacilityId,
  highlightedRecId,
  onSelectFacility,
}: DistrictMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const hasFittedRef = useRef(false);
  const onSelectRef = useRef(onSelectFacility);
  onSelectRef.current = onSelectFacility;

  // Initialize Leaflet map once with CartoDB Dark Matter tiles
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [26.845, 80.95],
      zoom: 11,
      zoomControl: true,
      scrollWheelZoom: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      hasFittedRef.current = false;
    };
  }, []);

  // Auto-fit bounds once all facilities load
  useEffect(() => {
    const map = mapRef.current;
    if (!map || hasFittedRef.current || facilities.length === 0) return;
    const bounds = L.latLngBounds(
      facilities.map((f) => [f.latitude, f.longitude] as [number, number])
    );
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 12 });
    hasFittedRef.current = true;
  }, [facilities]);

  // Re-render glowing curved routes and pulsing circular markers
  useEffect(() => {
    const group = layerGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;

    group.clearLayers();

    const activeRec = highlightedRecId
      ? recommendations.find((r) => r.id === highlightedRecId) ?? null
      : null;

    const relevantRecs = activeRec
      ? [activeRec]
      : selectedFacilityId
        ? recommendations.filter(
            (r) =>
              r.destination_facility_id === selectedFacilityId ||
              r.source_facility_id === selectedFacilityId
          )
        : recommendations;

    const highlightedDonorIds = new Set(
      activeRec
        ? [activeRec.source_facility_id]
        : selectedFacilityId
          ? recommendations
              .filter((r) => r.destination_facility_id === selectedFacilityId)
              .map((r) => r.source_facility_id)
          : recommendations.slice(0, 3).map((r) => r.source_facility_id)
    );

    const rejectedDonorIds = new Set(
      selectedFacilityId
        ? rejectedCandidates
            .filter((r) => r.recipient_facility_id === selectedFacilityId)
            .map((r) => r.candidate_facility_id)
        : []
    );

    // Draw glowing curved transfer routes
    for (const rec of relevantRecs) {
      const isFocused =
        rec.id === highlightedRecId ||
        (selectedFacilityId &&
          (rec.destination_facility_id === selectedFacilityId ||
            rec.source_facility_id === selectedFacilityId));

      const curvePts = computeCurvedArc(
        [rec.source_lat, rec.source_lng],
        [rec.destination_lat, rec.destination_lng]
      );

      const routeColor = rec.is_substitution ? '#F59E0B' : '#06B6D4';

      // Soft outer glow stroke
      L.polyline(curvePts, {
        color: routeColor,
        weight: isFocused ? 8 : 5,
        opacity: isFocused ? 0.24 : 0.12,
        interactive: false,
      }).addTo(group);

      // Crisp dashed corridor line
      const line = L.polyline(curvePts, {
        color: routeColor,
        weight: isFocused ? 3 : 2,
        opacity: isFocused ? 0.95 : 0.65,
        dashArray: rec.is_substitution ? '6 6' : '8 6',
      });

      const tooltipText = `${rec.source_facility_name} → ${rec.destination_facility_name}: ${rec.recommended_quantity} ${rec.unit}s ${rec.source_medicine_name} (${rec.distance_km} km · ~${rec.estimated_travel_time_hours}h)`;
      line.bindTooltip(tooltipText, { sticky: true });
      line.addTo(group);
    }

    // Draw glowing circular facility markers
    for (const fac of facilities) {
      const style = RISK_STYLES[fac.overall_risk];
      const isSelected = fac.id === selectedFacilityId;
      const isEligibleDonor = highlightedDonorIds.has(fac.id);
      const isRejectedDonor = rejectedDonorIds.has(fac.id) && !isEligibleDonor;
      const isRouteEndpoint =
        activeRec &&
        (fac.id === activeRec.source_facility_id || fac.id === activeRec.destination_facility_id);

      const shouldPulse = style.pulse || isSelected || isRouteEndpoint || (fac.overall_risk === 'GREEN' && isEligibleDonor);
      const dotSize =
        fac.facility_type === 'CHC' ? 16 : fac.facility_type === 'PHC' ? 14 : 12;
      const wrapSize = isSelected || isRouteEndpoint ? dotSize + 18 : dotSize + 12;

      const ringColor = isRouteEndpoint
        ? '#38BDF8'
        : isSelected
          ? '#FFFFFF'
          : isRejectedDonor
            ? '#EF4444'
            : 'rgba(255,255,255,0.85)';

      const pulseMarkup = shouldPulse
        ? `<span class="af-marker-pulse" style="background:${style.color};"></span>`
        : '';

      const icon = L.divIcon({
        className: 'af-custom-div-icon',
        iconSize: [wrapSize, wrapSize],
        iconAnchor: [wrapSize / 2, wrapSize / 2],
        html: `<div class="af-marker-wrap" style="width:${wrapSize}px;height:${wrapSize}px;">
          ${pulseMarkup}
          <span style="
            position:relative;
            width:${dotSize}px;
            height:${dotSize}px;
            border-radius:9999px;
            background:${style.color};
            border:2px solid ${ringColor};
            box-shadow:0 0 ${isSelected || isRouteEndpoint ? 16 : 11}px ${style.glow};
            display:block;
          "></span>
        </div>`,
      });

      const marker = L.marker([fac.latitude, fac.longitude], { icon });

      // Safe textContent tooltip (no raw HTML injection)
      const tooltipEl = document.createElement('div');
      const titleEl = document.createElement('div');
      titleEl.style.fontWeight = '600';
      titleEl.style.color = '#F8FAFC';
      titleEl.textContent = `${fac.facility_name} (${fac.facility_type})`;

      const metaEl = document.createElement('div');
      metaEl.style.fontSize = '11px';
      metaEl.style.color = '#94A3B8';
      metaEl.style.marginTop = '2px';
      metaEl.textContent = fac.is_stale
        ? `Stale · Last synced ${fac.hours_since_sync}h ago`
        : `${style.label} · Lowest DOS: ${fac.lowest_dos !== null ? `${fac.lowest_dos}d (${fac.lowest_dos_medicine})` : 'N/A'}`;
      tooltipEl.appendChild(titleEl);
      tooltipEl.appendChild(metaEl);

      if (isEligibleDonor) {
        const donorEl = document.createElement('div');
        donorEl.style.fontSize = '11px';
        donorEl.style.color = '#34D399';
        donorEl.style.fontWeight = '600';
        donorEl.style.marginTop = '2px';
        donorEl.textContent = 'Eligible FEFO Donor';
        tooltipEl.appendChild(donorEl);
      } else if (isRejectedDonor) {
        const rejEl = document.createElement('div');
        rejEl.style.fontSize = '11px';
        rejEl.style.color = '#F87171';
        rejEl.style.fontWeight = '600';
        rejEl.style.marginTop = '2px';
        rejEl.textContent = 'Rejected candidate donor';
        tooltipEl.appendChild(rejEl);
      }

      marker.bindTooltip(tooltipEl, { direction: 'top', offset: [0, -8] });
      marker.on('click', () => {
        onSelectRef.current(fac.id);
      });
      marker.addTo(group);
    }
  }, [facilities, recommendations, rejectedCandidates, selectedFacilityId, highlightedRecId]);

  // Derive floating dark status badges and accessible summary
  const { focusRec, surplusFacility, atRiskFacility, mapSummaryLabel } = useMemo(() => {
    const rec =
      (highlightedRecId ? recommendations.find((r) => r.id === highlightedRecId) : null) ||
      recommendations[0] ||
      null;
    const surplus =
      (rec && facilities.find((f) => f.id === rec.source_facility_id)) ||
      facilities.find((f) => f.overall_risk === 'GREEN') ||
      null;
    const atRisk =
      (rec && facilities.find((f) => f.id === rec.destination_facility_id)) ||
      facilities.find((f) => f.overall_risk === 'RED') ||
      null;
    const redCount = facilities.filter((f) => f.overall_risk === 'RED').length;
    const amberCount = facilities.filter((f) => f.overall_risk === 'AMBER').length;
    const greenCount = facilities.filter((f) => f.overall_risk === 'GREEN').length;
    return {
      focusRec: rec,
      surplusFacility: surplus,
      atRiskFacility: atRisk,
      mapSummaryLabel: `Suryanagar District geospatial map displaying ${facilities.length} healthcare facilities (${redCount} critical, ${amberCount} warning, ${greenCount} safe) and ${recommendations.length} lateral transfer corridors`,
    };
  }, [facilities, recommendations, highlightedRecId]);

  return (
    <div className="relative w-full h-full min-h-[380px] rounded-xl overflow-hidden border border-slate-700/60 bg-[#090F20]">
      <div
        ref={containerRef}
        data-testid="district-leaflet-map"
        role="region"
        className="w-full h-full min-h-[380px]"
        aria-label={mapSummaryLabel}
      />

      {/* Floating Dark Node Callout Badges (Top-Right inside map) */}
      {(surplusFacility || atRiskFacility) && (
        <div className="absolute top-3 right-3 z-[400] flex flex-col items-end gap-1.5 pointer-events-none">
          {surplusFacility && (
            <button
              type="button"
              onClick={() => onSelectFacility(surplusFacility.id)}
              aria-label={`Inspect surplus facility ${surplusFacility.facility_name}`}
              className="pointer-events-auto inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-[#0B132B]/90 backdrop-blur-md border border-emerald-500/40 shadow-[0_4px_20px_rgba(0,0,0,0.5)] text-[11px] text-slate-100 hover:border-emerald-400 transition-colors cursor-pointer"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#10B981] shrink-0" aria-hidden="true" />
              <span className="font-semibold text-white truncate max-w-[130px]">
                {surplusFacility.facility_name}
              </span>
              <span className="font-mono text-emerald-300 font-semibold whitespace-nowrap">
                Surplus ({focusRec ? `${focusRec.recommended_quantity}+` : surplusFacility.total_available_units})
              </span>
            </button>
          )}
          {atRiskFacility && (
            <button
              type="button"
              onClick={() => onSelectFacility(atRiskFacility.id)}
              aria-label={`Inspect at-risk facility ${atRiskFacility.facility_name}`}
              className="pointer-events-auto inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-[#0B132B]/90 backdrop-blur-md border border-red-500/45 shadow-[0_4px_20px_rgba(0,0,0,0.5)] text-[11px] text-slate-100 hover:border-red-400 transition-colors cursor-pointer"
            >
              <span className="w-2 h-2 rounded-full bg-red-400 shadow-[0_0_8px_#EF4444] shrink-0" aria-hidden="true" />
              <span className="font-semibold text-white truncate max-w-[130px]">
                {atRiskFacility.facility_name}
              </span>
              <span className="font-mono text-red-300 font-semibold whitespace-nowrap">
                At Risk ({atRiskFacility.lowest_dos !== null ? `${atRiskFacility.lowest_dos}d` : 'Critical'})
              </span>
            </button>
          )}
        </div>
      )}

      {/* Compact Dark Glass Map Legend Overlay */}
      <div
        aria-label="Map status legend"
        className="absolute bottom-3 left-3 right-3 sm:right-auto z-[400] bg-[#0B132B]/90 backdrop-blur-md border border-slate-700/60 rounded-xl px-3 py-2 text-[11px] text-slate-200 shadow-lg flex flex-wrap items-center gap-x-3 gap-y-1"
      >
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-[0_0_6px_#10B981] inline-block" aria-hidden="true" />
          Surplus
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shadow-[0_0_6px_#F59E0B] inline-block" aria-hidden="true" />
          Warning
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 shadow-[0_0_6px_#EF4444] inline-block" aria-hidden="true" />
          At Risk
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span className="w-2.5 h-2.5 rounded-full bg-slate-400 inline-block" aria-hidden="true" />
          Stale
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium text-cyan-300">
          <span className="w-4 border-t-2 border-dashed border-cyan-400 inline-block" aria-hidden="true" />
          Transfer Route
        </span>
      </div>
    </div>
  );
});
