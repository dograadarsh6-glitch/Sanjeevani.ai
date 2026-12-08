import type { UserRole } from '../../shared/types';

export interface RoleConfig {
  role: UserRole;
  label: string;
  shortLabel: string;
  actorName: string;
  description: string;
}

export const DEMO_ROLES: RoleConfig[] = [
  {
    role: 'DMO',
    label: 'District Medical Officer (DMO)',
    shortLabel: 'DMO',
    actorName: 'Dr. Arvind Saxena (DMO)',
    description: 'Full district visibility, verify low-confidence AI submissions, approve lateral transfers & POs.',
  },
  {
    role: 'PHC_OPERATOR',
    label: 'PHC / Facility Operator',
    shortLabel: 'PHC Operator',
    actorName: 'Sunita Devi (PHC Rampur)',
    description: 'Submit field stock updates, log receipts/dispensing, confirm transfer receipts.',
  },
  {
    role: 'WAREHOUSE_MANAGER',
    label: 'Central Warehouse Manager',
    shortLabel: 'Warehouse Mgr',
    actorName: 'Rajesh Kulkarni (Warehouse)',
    description: 'Manage approved central purchase orders, dispatch supplies, confirm deliveries.',
  },
  {
    role: 'DISTRICT_ADMIN',
    label: 'District Administrator',
    shortLabel: 'District Admin',
    actorName: 'Priya Nair (District Admin)',
    description: 'Configure governance thresholds, freshness rules, and inspect full audit logs.',
  },
];

export interface OfflineQueueItem {
  id: string;
  idempotency_key: string;
  facility_id: string;
  facility_name: string;
  source_type: 'WHATSAPP_TEXT' | 'MANUAL_FORM';
  raw_text: string;
  captured_at: string;
  gps_latitude: number | null;
  gps_longitude: number | null;
  gps_accuracy: number | null;
  manual_items?: unknown[];
}

const OFFLINE_QUEUE_KEY = 'arogyaflow_offline_queue_v1';

export function loadOfflineQueue(): OfflineQueueItem[] {
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueueItem[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(items: OfflineQueueItem[]): void {
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota issues
  }
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    formData?: FormData;
    role: UserRole;
    actor: string;
  }
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Demo-Role': options.role,
    'X-Demo-Actor': options.actor,
  };

  let bodyPayload: BodyInit | undefined;
  if (options.formData) {
    bodyPayload = options.formData;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyPayload = JSON.stringify(options.body);
  }

  const resp = await fetch(path, {
    method: options.method || 'GET',
    headers,
    body: bodyPayload,
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${resp.status})`);
  }
  return data as T;
}

export function formatINR(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}
