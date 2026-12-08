import React, { useCallback, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  ArrowLeftRight,
  CloudRain,
  FileCheck2,
  Map as MapIcon,
  Menu,
  MessageSquarePlus,
  PackageSearch,
  RotateCcw,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { DEMO_ROLES } from '../lib/api';
import type { UserRole } from '../../shared/types';

const NAV_ITEMS = [
  { to: '/', label: 'Command Center', icon: MapIcon },
  { to: '/redistribution', label: 'Redistribution & Orders', icon: ArrowLeftRight },
  { to: '/ingestion', label: 'Smart Ingestion', icon: MessageSquarePlus },
  { to: '/inventory', label: 'Inventory & Forecasts', icon: PackageSearch },
  { to: '/simulator', label: 'Scenario Simulator', icon: CloudRain },
  { to: '/audit', label: 'Audit & Settings', icon: FileCheck2 },
];

const ROUTE_TITLES: Record<string, string> = {
  '/': 'District Command Center',
  '/redistribution': 'Redistribution & Orders',
  '/ingestion': 'Multimodal Smart Ingestion',
  '/inventory': 'Inventory & Demand Forecasts',
  '/simulator': 'Monsoon & Outbreak Simulator',
  '/audit': 'Audit Trail & Governance Settings',
};

export function Layout({ children }: { children: React.ReactNode }) {
  const {
    role,
    setRole,
    globalSearch,
    setGlobalSearch,
    resetDemo,
    resetting,
    toast,
    clearToast,
  } = useAppContext();
  const location = useLocation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);
  const mobileDrawerRef = useFocusTrap<HTMLElement>(mobileNavOpen, closeMobileNav);

  const pageTitle = ROUTE_TITLES[location.pathname] || 'Sanjeevani.ai';

  const SidebarFooter = ({ idPrefix }: { idPrefix: string }) => (
    <div className="px-4 py-4 border-t border-slate-800/80 bg-[#080E1E]/60 space-y-3">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-medium text-slate-300">Suryanagar District</span>
        <span className="font-mono text-amber-300/90 font-semibold">DEMO DATA</span>
      </div>

      {/* Demo Role-Switcher pinned at sidebar bottom */}
      <div className="space-y-1.5">
        <label
          htmlFor={`${idPrefix}-role-select`}
          className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300"
        >
          <UserCheck className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
          <span>Active Governance Role</span>
        </label>
        <select
          id={`${idPrefix}-role-select`}
          value={role}
          onChange={(e) => setRole(e.target.value as UserRole)}
          title="Demo Role-Switcher (convenience selector for evaluating RBAC)"
          className="w-full text-xs font-medium text-slate-100 bg-[#111A30] border border-slate-700/70 rounded-xl px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 cursor-pointer"
        >
          {DEMO_ROLES.map((r) => (
            <option key={r.role} value={r.role}>
              Role: {r.shortLabel}
            </option>
          ))}
        </select>
      </div>

      {/* 1-Click Reset Demo button */}
      <button
        type="button"
        onClick={resetDemo}
        disabled={resetting}
        aria-label="Reset Demo Dataset"
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 bg-[#111A30]/90 hover:bg-slate-800 border border-slate-700/60 hover:border-slate-600 rounded-xl disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
      >
        <RotateCcw className={`w-3.5 h-3.5 text-cyan-400 ${resetting ? 'animate-spin' : ''}`} aria-hidden="true" />
        <span>{resetting ? 'Resetting Dataset...' : 'Reset Demo'}</span>
      </button>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#080E1E] text-slate-100 relative overflow-x-clip">
      {/* WCAG 2.1 AA Skip Navigation Link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-xl focus:bg-cyan-400 focus:text-slate-950 focus:text-xs focus:font-bold focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* Subtle Ambient Midnight Blue / Indigo Radial Glows */}
      <div
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
        aria-hidden="true"
      >
        <div className="absolute -top-40 left-56 w-[620px] h-[620px] rounded-full bg-blue-600/10 blur-[130px]" />
        <div className="absolute top-1/3 -right-32 w-[540px] h-[540px] rounded-full bg-indigo-600/10 blur-[130px]" />
        <div className="absolute -bottom-40 left-1/3 w-[520px] h-[520px] rounded-full bg-cyan-500/8 blur-[130px]" />
      </div>

      {/* Desktop Fixed Dark Command Sidebar */}
      <aside
        aria-label="Primary application sidebar"
        className="hidden lg:flex lg:flex-col w-[260px] shrink-0 bg-[#0B132B]/95 backdrop-blur-xl text-slate-200 border-r border-slate-800/80 sticky top-0 h-screen z-30"
      >
        {/* Brand Header */}
        <div className="px-5 py-5 border-b border-slate-800/80">
          <div className="flex items-center gap-3">
            <img
              src="/assets/aistudio/image_b6311b02.png"
              alt="Sanjeevani.ai logo"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-xl object-contain shrink-0 drop-shadow-[0_0_12px_rgba(59,130,246,0.45)]"
            />
            <div className="min-w-0">
              <div className="font-display text-lg font-bold tracking-tight text-white leading-tight whitespace-nowrap">
                Sanjeevani.ai
              </div>
              <div className="text-[11px] text-slate-300 tracking-wide whitespace-nowrap mt-0.5">
                Predict • Balance • Prevent
              </div>
            </div>
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-3 py-5 space-y-1.5 overflow-y-auto" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                    isActive
                      ? 'bg-gradient-to-r from-blue-600/80 to-blue-500/40 border border-blue-400/30 text-white shadow-[0_0_22px_-6px_rgba(59,130,246,0.65)]'
                      : 'text-slate-300 border border-transparent hover:bg-slate-800/60 hover:text-white'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        {/* Pinned Bottom Controls */}
        <SidebarFooter idPrefix="demo" />
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#040814]/75 backdrop-blur-xs"
            onClick={closeMobileNav}
            aria-hidden="true"
          />
          <aside
            ref={mobileDrawerRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation menu"
            className="relative z-10 w-72 max-w-[85vw] bg-[#0B132B] text-slate-200 border-r border-slate-800 flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <img
                  src="/assets/aistudio/image_b6311b02.png"
                  alt="Sanjeevani.ai logo"
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-lg object-contain shrink-0"
                />
                <div>
                  <div className="font-display text-base font-bold text-white leading-tight">
                    Sanjeevani.ai
                  </div>
                  <div className="text-[10px] text-slate-300">Predict • Balance • Prevent</div>
                </div>
              </div>
              <button
                type="button"
                onClick={closeMobileNav}
                aria-label="Close navigation menu"
                className="p-2 text-slate-300 hover:text-white rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1.5 overflow-y-auto" aria-label="Mobile navigation">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={closeMobileNav}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                        isActive
                          ? 'bg-gradient-to-r from-blue-600/80 to-blue-500/40 border border-blue-400/30 text-white'
                          : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
            <SidebarFooter idPrefix="mobile" />
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 flex flex-col min-w-0 relative z-10">
        {/* Sleek Dark Glass Top Header */}
        <header className="sticky top-0 z-20 bg-[#080E1E]/80 backdrop-blur-md border-b border-slate-800/80 px-4 lg:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileNavOpen}
              className="lg:hidden p-2 -ml-1 text-slate-300 hover:text-white hover:bg-slate-800/70 rounded-lg shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-300 whitespace-nowrap">Suryanagar</span>
              <span className="hidden sm:inline text-slate-400" aria-hidden="true">/</span>
              <h1 className="font-display font-semibold text-white truncate whitespace-nowrap text-sm">
                {pageTitle}
              </h1>
            </div>
            <span className="hidden xl:inline-flex items-center text-[11px] font-mono font-semibold text-amber-300 bg-amber-500/10 border border-amber-500/30 px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0">
              DEMO DATA / SIMULATED
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Search input */}
            <div className="relative hidden md:block w-60 xl:w-72">
              <Search
                className="w-3.5 h-3.5 text-slate-300 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Filter facility or medicine..."
                aria-label="Filter facilities or medicines across the active view"
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#111A30]/90 border border-slate-700/60 rounded-xl text-slate-100 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              />
            </div>

            {/* Mobile compact Role & Reset quick controls */}
            <div className="flex lg:hidden items-center gap-1.5">
              <span className="text-[11px] font-medium text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 px-2 py-1 rounded-lg whitespace-nowrap">
                {DEMO_ROLES.find((r) => r.role === role)?.shortLabel || role}
              </span>
              <button
                type="button"
                onClick={resetDemo}
                disabled={resetting}
                aria-label="Reset Demo Dataset"
                className="p-2 text-slate-300 hover:text-white bg-[#111A30] border border-slate-700/60 rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${resetting ? 'animate-spin' : ''}`} aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>

        {/* Action feedback toast (accessible live region) */}
        {toast && (
          <div
            role={toast.tone === 'error' ? 'alert' : 'status'}
            aria-live={toast.tone === 'error' ? 'assertive' : 'polite'}
            className={`px-4 lg:px-6 py-2.5 text-xs font-medium flex items-center justify-between gap-4 border-b backdrop-blur-md ${
              toast.tone === 'error'
                ? 'bg-red-950/85 text-red-100 border-red-500/40'
                : toast.tone === 'success'
                  ? 'bg-emerald-950/85 text-emerald-100 border-emerald-500/40'
                  : 'bg-blue-950/85 text-blue-100 border-blue-500/40'
            }`}
          >
            <span>{toast.text}</span>
            <button
              type="button"
              onClick={clearToast}
              aria-label="Dismiss notification"
              className="text-current opacity-80 hover:opacity-100 p-0.5 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Viewport content */}
        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 p-4 lg:p-6 max-w-[1640px] w-full mx-auto focus:outline-none"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
