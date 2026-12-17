import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  FolderGit2,
  GitPullRequest,
  History,
  LayoutDashboard,
  Menu,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import type { DashboardStats, SystemStatus } from '../types';

const INSPECTOR_PATHS = [
  '/failures',
  '/failure-details',
  '/diagnosis',
  '/patches',
  '/sandbox',
  '/security',
];

export function Layout() {
  const location = useLocation();
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    api.getStatus().then(setStatus).catch(() => {});
    api.getStats().then(setStats).catch(() => {});
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileOpen(false);
        document.getElementById('menu-toggle')?.focus();
      }
    };
    document.getElementById('menu-close')?.focus();
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [mobileOpen]);

  const activeAiLabel = status
    ? status.deepseek_configured
      ? 'DeepSeek'
      : status.darkbloom_configured
      ? 'Darkbloom'
      : status.gemini_configured
      ? 'Gemini'
      : status.claude_configured
      ? 'Claude Code'
      : 'Demo AI'
    : null;

  const isInspectorRoute = INSPECTOR_PATHS.some((prefix) =>
    location.pathname.startsWith(prefix),
  );

  const navItems = [
    { to: '/', label: 'Overview', icon: LayoutDashboard, activeOverride: undefined },
    { to: '/repositories', label: 'Repositories', icon: FolderGit2, activeOverride: undefined },
    {
      to: '/failures',
      label: 'CI/CD Failures',
      icon: History,
      activeOverride: isInspectorRoute,
    },
    {
      to: '/passed',
      label: 'Passed Fixes',
      icon: BadgeCheck,
      activeOverride: undefined,
    },
    {
      to: '/approval',
      label: 'Approval Queue',
      icon: CheckCircle2,
      badge: stats?.awaiting_approval ? stats.awaiting_approval : undefined,
      activeOverride: undefined,
    },
    { to: '/pull-requests', label: 'Pull Requests', icon: GitPullRequest, activeOverride: undefined },
  ];

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-indigo-600 focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/30 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-slate-200 bg-white transition-transform duration-200 overflow-y-auto shrink-0 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full invisible lg:visible'
        }`}
      >
        <div className="flex h-20 shrink-0 items-center justify-between border-b border-slate-200 px-4">
          <NavLink
            to="/" onClick={() => setMobileOpen(false)}
            className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
              <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <div className="text-lg font-bold tracking-tight text-slate-900">PatchGuard</div>
              <div className="text-[11px] leading-none text-slate-500">CI/CD Auto-Repair</div>
            </div>
          </NavLink>
          <button
            type="button"
            id="menu-close" aria-label="Close navigation menu"
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 lg:hidden"
            onClick={() => setMobileOpen(false)}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {status?.demo_mode_active && <span className="mx-5 mt-4 hidden rounded-lg bg-amber-50 p-2 text-center text-xs font-semibold text-amber-800 lg:block">Demo mode</span>}
        <nav aria-label="Main navigation" className="flex-1 space-y-1 px-3 py-4">
          {navItems.map(({ to, label, icon: Icon, badge, activeOverride }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) => {
                const active = activeOverride !== undefined ? activeOverride : isActive;
                return `flex items-center justify-between gap-2 rounded-lg px-3 py-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`;
              }}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </span>
              {badge !== undefined && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-amber-800">
                  {badge}
                </span>
              )}
            </NavLink>
          ))}
        </nav>
            {status && (
              <div className="mx-4 mb-5 space-y-3 border-t border-slate-200 px-2 pt-5 text-xs">
                <h2 className="font-semibold text-slate-500">System status</h2>
                <StatusPill label={`AI: ${activeAiLabel}`} ok={activeAiLabel !== 'Demo AI'} />
                <StatusPill label="GitHub" ok={status.github_configured} />
                <StatusPill
                  label={status.docker_available ? 'Docker Sandbox' : 'Tempdir Sandbox'}
                  ok={status.docker_available}
                />
              </div>
            )}
      </aside>

      {/* Main Content */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="lg:hidden sticky top-0 z-20 flex h-14 items-center justify-between border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              id="menu-toggle" aria-expanded={mobileOpen} aria-label="Open navigation menu"
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 lg:hidden"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </button>

            <span className="text-sm font-semibold">PatchGuard</span>
          </div>

          <div className="flex items-center gap-2.5">
            {status?.demo_mode_active && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                Demo Mode
              </span>
            )}
          </div>
        </header>

        <main id="main-content" className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8 xl:p-10">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function StatusPill({ label, ok }: { label: string; ok: boolean }) {
  return (
    <span className="flex items-center gap-2.5 text-xs font-medium text-slate-700">
      <span
        className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`}
        aria-hidden="true"
      />
      {label}<span className="sr-only">{ok ? " available" : " limited"}</span>
    </span>
  );
}
