import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { UserRole } from '../../shared/types';
import { useDebounce } from '../hooks/useDebounce';
import { apiFetch, DEMO_ROLES, type RoleConfig } from '../lib/api';

interface ToastMessage {
  id: number;
  tone: 'success' | 'error' | 'info';
  text: string;
}

interface AppContextValue {
  roleConfig: RoleConfig;
  role: UserRole;
  actor: string;
  setRole: (role: UserRole) => void;
  globalSearch: string;
  debouncedSearch: string;
  setGlobalSearch: (val: string) => void;
  refreshTick: number;
  triggerRefresh: () => void;
  resetting: boolean;
  resetDemo: () => Promise<void>;
  toast: ToastMessage | null;
  notify: (text: string, tone?: ToastMessage['tone']) => void;
  clearToast: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [role, setRoleState] = useState<UserRole>('DMO');
  const [globalSearch, setGlobalSearch] = useState('');
  const debouncedSearch = useDebounce(globalSearch, 250);
  const [refreshTick, setRefreshTick] = useState(0);
  const [resetting, setResetting] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const roleConfig = useMemo(
    () => DEMO_ROLES.find((r) => r.role === role) ?? DEMO_ROLES[0],
    [role]
  );

  const notify = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    setToast({ id: Date.now(), tone, text });
  }, []);

  const clearToast = useCallback(() => setToast(null), []);

  const triggerRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  const setRole = useCallback(
    (nextRole: UserRole) => {
      setRoleState(nextRole);
      const cfg = DEMO_ROLES.find((r) => r.role === nextRole);
      if (cfg) {
        notify(`Switched demo role to ${cfg.label}`, 'info');
      }
    },
    [notify]
  );

  const resetDemo = useCallback(async () => {
    setResetting(true);
    try {
      await apiFetch('/api/simulator/reset', {
        method: 'POST',
        role: roleConfig.role,
        actor: roleConfig.actorName,
      });
      triggerRefresh();
      notify('Suryanagar District demo dataset restored to clean baseline.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to reset demo dataset', 'error');
    } finally {
      setResetting(false);
    }
  }, [roleConfig, triggerRefresh, notify]);

  const value = useMemo<AppContextValue>(
    () => ({
      roleConfig,
      role: roleConfig.role,
      actor: roleConfig.actorName,
      setRole,
      globalSearch,
      debouncedSearch,
      setGlobalSearch,
      refreshTick,
      triggerRefresh,
      resetting,
      resetDemo,
      toast,
      notify,
      clearToast,
    }),
    [
      roleConfig,
      setRole,
      globalSearch,
      debouncedSearch,
      refreshTick,
      triggerRefresh,
      resetting,
      resetDemo,
      toast,
      notify,
      clearToast,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useAppContext(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppContext must be used inside AppProvider');
  return ctx;
}
