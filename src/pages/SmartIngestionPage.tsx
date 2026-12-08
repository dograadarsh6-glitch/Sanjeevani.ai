import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardList,
  Mic,
  Send,
  ShieldCheck,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type {
  DataSubmission,
  ExtractedLineItem,
  Facility,
  Medicine,
  TransactionType,
} from '../../shared/types';
import { useAppContext } from '../context/AppContext';
import {
  apiFetch,
  formatDateTime,
  loadOfflineQueue,
  saveOfflineQueue,
  type OfflineQueueItem,
} from '../lib/api';
import { StatusText } from '../components/StatusIndicator';

const DEMO_CHIPS = [
  {
    id: 'chip_hinglish',
    label: 'High-Confidence Hinglish',
    text: 'Aaj 40 strips Paracetamol aur 15 ORS packets distribute hue',
  },
  {
    id: 'chip_receipt',
    label: 'Receipt with Batch',
    text: 'Received 100 vials Insulin Glargine batch B2026-88A at PHC Rampur',
  },
  {
    id: 'chip_ambiguous',
    label: 'Low-Confidence / Ambiguous',
    text: 'Kal lagbhag 20-25 patte dawai diye the shayad amox',
  },
];

export function SmartIngestionPage() {
  const { role, actor, refreshTick, triggerRefresh, notify } = useAppContext();
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [submissions, setSubmissions] = useState<DataSubmission[]>([]);
  const [selectedFacilityId, setSelectedFacilityId] = useState('fac_phc_rampur');
  const [inputMode, setInputMode] = useState<'chat' | 'manual'>('chat');

  // Offline-first queue state
  const [isOffline, setIsOffline] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueueItem[]>(() => loadOfflineQueue());
  const [syncingOffline, setSyncingOffline] = useState(false);

  // Dark WhatsApp-style chat input
  const [messageText, setMessageText] = useState('');
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [chatHistory, setChatHistory] = useState<
    Array<{ id: string; text: string; time: string; offlineQueued?: boolean; facilityName: string; fileName?: string }>
  >([]);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  // Manual fallback state
  const [manualMedId, setManualMedId] = useState('med_ors');
  const [manualAction, setManualAction] = useState<TransactionType>('DISPENSE');
  const [manualQty, setManualQty] = useState('25');
  const [manualBatch, setManualBatch] = useState('');

  // Editable review overrides per submission
  const [reviewEdits, setReviewEdits] = useState<Record<string, ExtractedLineItem[]>>({});
  const [busySubId, setBusySubId] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [manualQtyError, setManualQtyError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [facRes, medRes, subRes] = await Promise.all([
        apiFetch<{ facilities: Facility[] }>('/api/facilities', { role, actor }),
        apiFetch<{ medicines: Medicine[] }>('/api/medicines', { role, actor }),
        apiFetch<{ submissions: DataSubmission[] }>('/api/ingestion/submissions', { role, actor }),
      ]);
      setFacilities(facRes.facilities);
      setMedicines(medRes.medicines);
      setSubmissions(subRes.submissions);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load ingestion queue', 'error');
    }
  }, [role, actor, notify]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  const syncOfflineItems = useCallback(
    async (queueToSync: OfflineQueueItem[]) => {
      if (queueToSync.length === 0) return;
      setSyncingOffline(true);
      let syncedCount = 0;
      let duplicateCount = 0;
      const remaining: OfflineQueueItem[] = [];

      for (const item of queueToSync) {
        try {
          const res = await apiFetch<{ submission: DataSubmission; duplicate: boolean }>(
            '/api/ingestion/extract',
            {
              method: 'POST',
              role,
              actor,
              body: {
                facility_id: item.facility_id,
                source_type: item.source_type,
                raw_text: item.raw_text,
                captured_at: item.captured_at,
                idempotency_key: item.idempotency_key,
                gps_latitude: item.gps_latitude,
                gps_longitude: item.gps_longitude,
                gps_accuracy: item.gps_accuracy,
                manual_items: item.manual_items,
              },
            }
          );
          if (res.duplicate) duplicateCount++;
          else syncedCount++;
        } catch {
          remaining.push(item);
        }
      }

      saveOfflineQueue(remaining);
      setOfflineQueue(remaining);
      setSyncingOffline(false);

      if (syncedCount > 0 || duplicateCount > 0) {
        notify(
          `Offline sync complete: ${syncedCount} submission(s) synced with idempotency protection${
            duplicateCount > 0 ? ` (${duplicateCount} duplicate blocked)` : ''
          }.`,
          'success'
        );
        triggerRefresh();
      }
    },
    [role, actor, notify, triggerRefresh]
  );

  const handleToggleOffline = async () => {
    const nextOffline = !isOffline;
    setIsOffline(nextOffline);
    if (!nextOffline && offlineQueue.length > 0) {
      await syncOfflineItems(offlineQueue);
    } else if (nextOffline) {
      notify('Offline Mode active — field submissions will queue locally in browser storage until reconnected.', 'info');
    }
  };

  const selectedFacility = facilities.find((f) => f.id === selectedFacilityId);

  const submitChatText = async (textOverride?: string) => {
    const text = (textOverride ?? messageText).trim();
    if (!text && !attachedFile) {
      setChatError('Enter a field update message or attach a register photo/audio note.');
      notify('Enter a field update message or attach a register photo/audio note.', 'error');
      return;
    }
    setChatError(null);

    const facName = selectedFacility?.facility_name || 'PHC Rampur';
    const capturedAt = new Date().toISOString();
    const idempotencyKey = `web_${selectedFacilityId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    setChatHistory((prev) => [
      ...prev,
      {
        id: idempotencyKey,
        text: text || `[Attached ${attachedFile?.name}]`,
        time: capturedAt,
        offlineQueued: isOffline,
        facilityName: facName,
        fileName: attachedFile?.name,
      },
    ]);

    if (isOffline) {
      if (attachedFile) {
        notify('Binary photo/audio attachments require Online connectivity; text messages queue offline.', 'error');
        return;
      }
      const nextItem: OfflineQueueItem = {
        id: idempotencyKey,
        idempotency_key: idempotencyKey,
        facility_id: selectedFacilityId,
        facility_name: facName,
        source_type: 'WHATSAPP_TEXT',
        raw_text: text,
        captured_at: capturedAt,
        gps_latitude: selectedFacility?.latitude ?? 26.868,
        gps_longitude: selectedFacility?.longitude ?? 80.912,
        gps_accuracy: 12.5,
      };
      const updated = [...offlineQueue, nextItem];
      saveOfflineQueue(updated);
      setOfflineQueue(updated);
      setMessageText('');
      notify(`Queued offline (${updated.length} pending). Toggle Online to auto-sync.`, 'info');
      return;
    }

    setSubmitting(true);
    try {
      let res: { submission: DataSubmission; duplicate: boolean };
      if (attachedFile) {
        const fd = new FormData();
        fd.append('media', attachedFile);
        fd.append('facility_id', selectedFacilityId);
        fd.append('raw_text', text);
        fd.append('captured_at', capturedAt);
        fd.append('idempotency_key', idempotencyKey);
        fd.append('gps_latitude', String(selectedFacility?.latitude ?? 26.868));
        fd.append('gps_longitude', String(selectedFacility?.longitude ?? 80.912));
        fd.append('gps_accuracy', '12.5');
        res = await apiFetch<{ submission: DataSubmission; duplicate: boolean }>(
          '/api/ingestion/extract',
          { method: 'POST', role, actor, formData: fd }
        );
      } else {
        res = await apiFetch<{ submission: DataSubmission; duplicate: boolean }>(
          '/api/ingestion/extract',
          {
            method: 'POST',
            role,
            actor,
            body: {
              facility_id: selectedFacilityId,
              source_type: 'WHATSAPP_TEXT',
              raw_text: text,
              captured_at: capturedAt,
              idempotency_key: idempotencyKey,
              gps_latitude: selectedFacility?.latitude ?? 26.868,
              gps_longitude: selectedFacility?.longitude ?? 80.912,
              gps_accuracy: 12.5,
            },
          }
        );
      }

      setMessageText('');
      setAttachedFile(null);
      notify(
        res.submission.verification_status === 'NEEDS_REVIEW'
          ? `Extracted with ${(res.submission.confidence * 100).toFixed(0)}% confidence (<80%) — flagged for mandatory human review.`
          : `Extracted structured proposal (${(res.submission.confidence * 100).toFixed(0)}% confidence). Review & Approve to post to ledger.`,
        'success'
      );
      triggerRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Extraction failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const qtyNum = parseInt(manualQty, 10);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setManualQtyError('Enter a valid positive whole number greater than 0.');
      notify('Enter a valid positive quantity.', 'error');
      return;
    }
    setManualQtyError(null);
    const med = medicines.find((m) => m.id === manualMedId);
    if (!med) return;

    const facName = selectedFacility?.facility_name || 'PHC Rampur';
    const capturedAt = new Date().toISOString();
    const idempotencyKey = `man_${selectedFacilityId}_${Date.now()}`;
    const manualItem: ExtractedLineItem = {
      medicine_raw: med.generic_name,
      matched_medicine_id: med.id,
      matched_medicine_name: med.generic_name,
      quantity: qtyNum,
      unit: med.standard_unit,
      action: manualAction,
      batch_no: manualBatch.trim() || null,
      expiry_date: null,
      facility_name_mentioned: facName,
      matched_facility_id: selectedFacilityId,
      field_confidence: {
        medicine: 1,
        quantity: 1,
        unit: 1,
        action: 1,
        facility: 1,
        batch_no: manualBatch.trim() ? 1 : 0.85,
      },
      warnings: [],
    };

    if (isOffline) {
      const nextItem: OfflineQueueItem = {
        id: idempotencyKey,
        idempotency_key: idempotencyKey,
        facility_id: selectedFacilityId,
        facility_name: facName,
        source_type: 'MANUAL_FORM',
        raw_text: `Manual ${manualAction}: ${qtyNum} ${med.standard_unit}s ${med.generic_name}`,
        captured_at: capturedAt,
        gps_latitude: selectedFacility?.latitude ?? null,
        gps_longitude: selectedFacility?.longitude ?? null,
        gps_accuracy: 10,
        manual_items: [manualItem],
      };
      const updated = [...offlineQueue, nextItem];
      saveOfflineQueue(updated);
      setOfflineQueue(updated);
      notify('Manual entry queued offline. Toggle Online to sync.', 'info');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch('/api/ingestion/extract', {
        method: 'POST',
        role,
        actor,
        body: {
          facility_id: selectedFacilityId,
          source_type: 'MANUAL_FORM',
          raw_text: `Manual ${manualAction}: ${qtyNum} ${med.standard_unit}s ${med.generic_name}${manualBatch ? ` (Batch ${manualBatch})` : ''}`,
          captured_at: capturedAt,
          idempotency_key: idempotencyKey,
          manual_items: [manualItem],
        },
      });
      setManualBatch('');
      notify('Manual proposal created. Approve in Review Queue to post to ledger.', 'success');
      triggerRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Manual submission failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const getEditableItems = (sub: DataSubmission): ExtractedLineItem[] =>
    reviewEdits[sub.id] ?? sub.extracted_payload.items;

  const updateEditableItem = (
    sub: DataSubmission,
    index: number,
    patch: Partial<ExtractedLineItem>
  ) => {
    const current = [...getEditableItems(sub)];
    current[index] = { ...current[index], ...patch };
    setReviewEdits((prev) => ({ ...prev, [sub.id]: current }));
  };

  const handleDecision = async (sub: DataSubmission, decision: 'APPROVE' | 'REJECT') => {
    setBusySubId(sub.id);
    try {
      const res = await apiFetch<{ submission: DataSubmission; postedTransactions: number }>(
        '/api/ingestion/approve',
        {
          method: 'POST',
          role,
          actor,
          body: {
            submission_id: sub.id,
            decision,
            edited_items: decision === 'APPROVE' ? getEditableItems(sub) : undefined,
          },
        }
      );
      notify(
        decision === 'APPROVE'
          ? `Approved and posted ${res.postedTransactions} transaction(s) to the inventory ledger. Facility freshness updated.`
          : 'Submission rejected and logged to audit trail.',
        'success'
      );
      triggerRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Decision failed', 'error');
    } finally {
      setBusySubId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Safety Governance Strip */}
      <div className="bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5 text-slate-300">
          <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
          <span>
            <strong className="text-white">Human-in-the-Loop Safety:</strong> AI extracts structured transaction proposals only and never modifies inventory directly. Items below 80% confidence require DMO/Admin review.
          </span>
        </div>

        {/* 1-Click Offline Mode Toggle */}
        <button
          type="button"
          onClick={handleToggleOffline}
          disabled={syncingOffline}
          aria-pressed={isOffline}
          className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
            isOffline
              ? 'bg-amber-500/15 border-amber-500/45 text-amber-200 hover:bg-amber-500/25'
              : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/25'
          }`}
        >
          {isOffline ? (
            <>
              <WifiOff className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
              <span>Offline Mode ({offlineQueue.length} queued) — Click to Go Online</span>
            </>
          ) : (
            <>
              <Wifi className="w-3.5 h-3.5 text-emerald-300" aria-hidden="true" />
              <span>{syncingOffline ? 'Syncing Queue...' : 'Online Mode — Simulate Offline'}</span>
            </>
          )}
        </button>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Dark WhatsApp-Style Field Input + Manual Fallback */}
        <section className="lg:col-span-5 bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl overflow-hidden">
          <div className="bg-[#0B132B] px-5 py-3.5 border-b border-slate-700/60 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Field Worker Stock Reporter
              </h2>
              <p className="text-[11px] text-slate-400">
                Hinglish · Hindi · English · Register Photo · Voice Note
              </p>
            </div>
            <div className="inline-flex bg-[#080E1E] border border-slate-700/60 p-0.5 rounded-lg text-[11px] shrink-0">
              <button
                type="button"
                onClick={() => setInputMode('chat')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  inputMode === 'chat'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Field Chat
              </button>
              <button
                type="button"
                onClick={() => setInputMode('manual')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  inputMode === 'manual'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Manual Form
              </button>
            </div>
          </div>

          {/* Facility selector */}
          <div className="px-5 py-3 bg-[#0B132B]/55 border-b border-slate-800 flex items-center justify-between gap-3">
            <label htmlFor="ingestion-facility" className="text-xs font-medium text-slate-300 whitespace-nowrap">
              Reporting Facility
            </label>
            <select
              id="ingestion-facility"
              value={selectedFacilityId}
              onChange={(e) => setSelectedFacilityId(e.target.value)}
              className="text-xs font-medium bg-[#080E1E] border border-slate-700/70 rounded-xl px-3 py-1.5 text-slate-100 max-w-[240px] w-full focus:outline-none focus:border-blue-500/70"
            >
              {facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.facility_name} ({f.facility_type})
                </option>
              ))}
            </select>
          </div>

          {inputMode === 'chat' ? (
            <div className="p-5 space-y-4">
              {/* 3 Clickable 1-Click Demo Chips */}
              <div>
                <div className="text-[11px] font-medium text-slate-400 mb-2">
                  1-Click Field Message Demos
                </div>
                <div className="space-y-2">
                  {DEMO_CHIPS.map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      disabled={submitting}
                      onClick={() => submitChatText(chip.text)}
                      className="w-full text-left px-3.5 py-2.5 text-xs bg-[#0B132B]/80 hover:bg-blue-500/12 border border-slate-700/60 hover:border-blue-400/50 rounded-xl transition-all cursor-pointer"
                    >
                      <div className="font-semibold text-cyan-300">{chip.label}</div>
                      <div className="text-slate-300 mt-0.5">&ldquo;{chip.text}&rdquo;</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Dark WhatsApp-Style Chat Thread Display */}
              <div className="bg-[#080E1E]/90 border border-slate-700/60 rounded-xl p-3.5 min-h-[150px] max-h-[220px] overflow-y-auto space-y-2.5">
                {chatHistory.length === 0 ? (
                  <div className="text-xs text-slate-400 py-8 text-center">
                    Click a demo message above or type a stock update in Hinglish/English below.
                  </div>
                ) : (
                  chatHistory.map((m) => (
                    <div
                      key={m.id}
                      className="ml-auto max-w-[90%] bg-gradient-to-br from-emerald-800/80 to-teal-900/85 border border-emerald-500/35 text-slate-100 rounded-2xl rounded-tr-xs px-3.5 py-2.5 text-xs shadow-md"
                    >
                      <div className="leading-relaxed text-white">{m.text}</div>
                      <div className="mt-1.5 text-[10px] text-emerald-200/80 flex items-center justify-between gap-2">
                        <span>{m.facilityName}</span>
                        <span className="font-mono">{m.offlineQueued ? 'Queued Offline' : 'Sent ✓✓'}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Pending Offline Queue Preview */}
              {offlineQueue.length > 0 && (
                <div className="bg-amber-500/12 border border-amber-500/35 rounded-xl p-3 text-xs space-y-1.5">
                  <div className="font-semibold text-amber-200">
                    Local Offline Queue ({offlineQueue.length} waiting for network)
                  </div>
                  {offlineQueue.map((q) => (
                    <div key={q.id} className="text-[11px] text-amber-100/85 flex justify-between gap-2">
                      <span className="truncate">{q.raw_text}</span>
                      <span className="font-mono shrink-0">{formatDateTime(q.captured_at)}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Message Composer + Multimodal Upload */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitChatText();
                }}
                className="space-y-2.5"
              >
                <label htmlFor="field-message-input" className="sr-only">
                  Type stock update in Hindi, Hinglish, or English
                </label>
                <textarea
                  id="field-message-input"
                  rows={2}
                  value={messageText}
                  onChange={(e) => {
                    setMessageText(e.target.value);
                    if (chatError) setChatError(null);
                  }}
                  aria-invalid={Boolean(chatError)}
                  aria-describedby={chatError ? 'field-message-error' : undefined}
                  placeholder="e.g. Aaj 40 strips Paracetamol aur 15 ORS packets distribute hue"
                  className="w-full px-3.5 py-2.5 text-xs bg-[#080E1E] border border-slate-700/70 rounded-xl text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500/70 resize-none"
                />
                {chatError && (
                  <p id="field-message-error" role="alert" className="text-[11px] font-medium text-red-300">
                    {chatError}
                  </p>
                )}

                {attachedFile && (
                  <div className="text-xs bg-[#0B132B] border border-slate-700 rounded-lg px-3 py-2 flex items-center justify-between">
                    <span className="truncate text-slate-200">Attached: {attachedFile.name}</span>
                    <button
                      type="button"
                      onClick={() => setAttachedFile(null)}
                      className="text-red-300 hover:text-red-200 font-medium ml-2 cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={photoInputRef}
                      type="file"
                      accept="image/jpeg,image/png"
                      aria-label="Upload register photo (JPEG or PNG)"
                      className="hidden"
                      onChange={(e) => setAttachedFile(e.target.files?.[0] ?? null)}
                    />
                    <input
                      ref={audioInputRef}
                      type="file"
                      accept="audio/mpeg,audio/wav,audio/webm"
                      aria-label="Upload voice note audio (MP3, WAV, or WebM)"
                      className="hidden"
                      onChange={(e) => setAttachedFile(e.target.files?.[0] ?? null)}
                    />
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-[#0B132B] border border-slate-700/70 rounded-xl hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                    >
                      <Camera className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                      <span>Register Photo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => audioInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-[#0B132B] border border-slate-700/70 rounded-xl hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                    >
                      <Mic className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                      <span>Voice Note</span>
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 rounded-xl shadow-[0_0_16px_-4px_rgba(59,130,246,0.65)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{submitting ? 'Extracting...' : isOffline ? 'Queue Offline' : 'Extract Update'}</span>
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <form onSubmit={handleManualSubmit} className="p-5 space-y-3.5 text-xs">
              <div>
                <label htmlFor="manual-med" className="block font-medium text-slate-300 mb-1">
                  Medicine
                </label>
                <select
                  id="manual-med"
                  value={manualMedId}
                  onChange={(e) => setManualMedId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-700/70 rounded-xl bg-[#080E1E] text-slate-100 focus:outline-none focus:border-blue-500/70"
                >
                  {medicines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.brand_name ? `${m.brand_name} (${m.generic_name})` : m.generic_name} ({m.standard_unit})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="manual-action" className="block font-medium text-slate-300 mb-1">
                    Transaction Type
                  </label>
                  <select
                    id="manual-action"
                    value={manualAction}
                    onChange={(e) => setManualAction(e.target.value as TransactionType)}
                    className="w-full px-3 py-2 border border-slate-700/70 rounded-xl bg-[#080E1E] text-slate-100 focus:outline-none focus:border-blue-500/70"
                  >
                    <option value="DISPENSE">Dispense</option>
                    <option value="RECEIPT">Receipt</option>
                    <option value="ADJUSTMENT">Adjustment</option>
                    <option value="EXPIRED">Expired</option>
                    <option value="DAMAGED">Damaged</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="manual-qty" className="block font-medium text-slate-300 mb-1">
                    Quantity
                  </label>
                  <input
                    id="manual-qty"
                    type="number"
                    min={1}
                    value={manualQty}
                    onChange={(e) => {
                      setManualQty(e.target.value);
                      if (manualQtyError) setManualQtyError(null);
                    }}
                    aria-invalid={Boolean(manualQtyError)}
                    aria-describedby={manualQtyError ? 'manual-qty-error' : undefined}
                    className="w-full px-3 py-2 border border-slate-700/70 rounded-xl bg-[#080E1E] text-slate-100 font-mono focus:outline-none focus:border-blue-500/70"
                  />
                  {manualQtyError && (
                    <p id="manual-qty-error" role="alert" className="mt-1 text-[11px] font-medium text-red-300">
                      {manualQtyError}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label htmlFor="manual-batch" className="block font-medium text-slate-300 mb-1">
                  Batch Number (required for Receipts)
                </label>
                <input
                  id="manual-batch"
                  type="text"
                  value={manualBatch}
                  onChange={(e) => setManualBatch(e.target.value)}
                  placeholder="e.g. B2026-901A"
                  className="w-full px-3 py-2 border border-slate-700/70 rounded-xl bg-[#080E1E] text-slate-100 placeholder:text-slate-400 font-mono focus:outline-none focus:border-blue-500/70"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 rounded-xl cursor-pointer"
              >
                {isOffline ? 'Queue Manual Entry Offline' : 'Create Structured Proposal'}
              </button>
            </form>
          )}
        </section>

        {/* Right: AI Extraction & Human Review Queue */}
        <section className="lg:col-span-7 bg-[#111A30]/80 backdrop-blur-md border border-slate-700/50 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-700/50 flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-white flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                <span>AI Extraction &amp; Human Review Queue ({submissions.length})</span>
              </h2>
              <p className="text-xs text-slate-400">
                Verify extracted medicine, quantity, action, and batch before posting to the inventory ledger.
              </p>
            </div>
          </div>

          <div
            aria-live="polite"
            className="divide-y divide-slate-800/80 max-h-[740px] overflow-y-auto"
          >
            {submissions.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No field submissions yet. Click one of the 1-click Hinglish/English chips on the left to test extraction.
              </div>
            ) : (
              submissions.map((sub) => {
                const items = getEditableItems(sub);
                const isPending =
                  sub.verification_status === 'NEEDS_REVIEW' ||
                  sub.verification_status === 'AUTO_VALIDATED';
                const lowConfidence = sub.verification_status === 'NEEDS_REVIEW';
                const canApproveThis =
                  !lowConfidence || role === 'DMO' || role === 'DISTRICT_ADMIN';

                return (
                  <article key={sub.id} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                          <span className="font-semibold text-white">{sub.facility_name}</span>
                          <span aria-hidden="true">·</span>
                          <span>{sub.extracted_payload.language_detected}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-cyan-300">
                            {sub.extracted_payload.parser_engine === 'GEMINI_AI'
                              ? `Gemini (${sub.extracted_payload.model_name || 'AI'})`
                              : sub.extracted_payload.parser_engine === 'MANUAL_ENTRY'
                                ? 'Manual Form'
                                : 'Deterministic NLP Fallback'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-200 italic">
                          &ldquo;{sub.raw_payload_reference}&rdquo;
                        </div>
                      </div>

                      <div className="text-right shrink-0 space-y-1">
                        <StatusText status={sub.verification_status} />
                        <div
                          className={`text-[11px] font-mono tabular-nums font-semibold ${
                            sub.confidence >= 0.8 ? 'text-emerald-300' : 'text-amber-300'
                          }`}
                        >
                          Confidence: {(sub.confidence * 100).toFixed(0)}%
                        </div>
                      </div>
                    </div>

                    {sub.extracted_payload.fallback_reason && (
                      <div className="text-[11px] text-slate-400">
                        Note: {sub.extracted_payload.fallback_reason}
                      </div>
                    )}

                    {/* Extracted Line Items (Editable while pending) */}
                    <div className="space-y-2">
                      {items.map((item, idx) => (
                        <div
                          key={`${sub.id}-${idx}`}
                          className="bg-[#0B132B]/85 border border-slate-700/60 rounded-xl p-3.5 space-y-2 text-xs"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                            <div className="sm:col-span-2">
                              <div className="text-[11px] text-slate-400 mb-1">
                                Medicine (conf {(item.field_confidence.medicine * 100).toFixed(0)}%)
                              </div>
                              {isPending ? (
                                <select
                                  aria-label={`Medicine for item ${idx + 1}`}
                                  value={item.matched_medicine_id || ''}
                                  onChange={(e) => {
                                    const med = medicines.find((m) => m.id === e.target.value);
                                    updateEditableItem(sub, idx, {
                                      matched_medicine_id: med?.id ?? null,
                                      matched_medicine_name: med?.generic_name ?? null,
                                      unit: med?.standard_unit ?? item.unit,
                                    });
                                  }}
                                  className="w-full px-2.5 py-1.5 text-xs bg-[#080E1E] border border-slate-700 rounded-lg text-slate-100"
                                >
                                  <option value="">Select medicine...</option>
                                  {medicines.map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {m.brand_name ? `${m.brand_name} (${m.generic_name})` : m.generic_name}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <div className="font-semibold text-white">
                                  {item.matched_medicine_name || item.medicine_raw}
                                </div>
                              )}
                            </div>

                            <div>
                              <div className="text-[11px] text-slate-400 mb-1">
                                Qty / Unit (conf {(item.field_confidence.quantity * 100).toFixed(0)}%)
                              </div>
                              {isPending ? (
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    min={1}
                                    aria-label={`Quantity for item ${idx + 1}`}
                                    value={item.quantity ?? ''}
                                    onChange={(e) =>
                                      updateEditableItem(sub, idx, {
                                        quantity: parseInt(e.target.value, 10) || 0,
                                      })
                                    }
                                    className="w-16 px-2 py-1.5 text-xs bg-[#080E1E] border border-slate-700 rounded-lg font-mono text-white"
                                  />
                                  <span className="text-slate-400">{item.unit || 'units'}</span>
                                </div>
                              ) : (
                                <div className="font-mono font-semibold text-white">
                                  {item.quantity} {item.unit}
                                </div>
                              )}
                            </div>

                            <div>
                              <div className="text-[11px] text-slate-400 mb-1">
                                Action / Batch
                              </div>
                              <div className="font-mono font-semibold text-cyan-300">
                                {item.action}
                                {item.batch_no ? ` · ${item.batch_no}` : ''}
                              </div>
                            </div>
                          </div>

                          {item.warnings.length > 0 && (
                            <div className="space-y-1 pt-1">
                              {item.warnings.map((w, wIdx) => (
                                <div
                                  key={wIdx}
                                  className="flex items-start gap-1.5 text-[11px] text-amber-300"
                                >
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
                                  <span>{w}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Metadata + Action Buttons */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[11px] text-slate-400">
                      <div className="font-mono">
                        Captured: {formatDateTime(sub.captured_at)} · Synced: {formatDateTime(sub.synced_at)}
                        {sub.verified_by ? ` · Verified by ${sub.verified_by}` : ''}
                      </div>

                      {isPending && (
                        <div className="flex items-center gap-2">
                          {!canApproveThis && (
                            <span className="text-amber-300 font-medium">
                              Switch to DMO to verify &lt;80% item
                            </span>
                          )}
                          <button
                            type="button"
                            disabled={busySubId === sub.id || !canApproveThis}
                            onClick={() => handleDecision(sub, 'APPROVE')}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-xl disabled:opacity-45 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Approve &amp; Post to Ledger</span>
                          </button>
                          <button
                            type="button"
                            disabled={busySubId === sub.id}
                            onClick={() => handleDecision(sub, 'REJECT')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-300 border border-red-500/40 hover:bg-red-500/15 rounded-xl disabled:opacity-45 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Reject</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
