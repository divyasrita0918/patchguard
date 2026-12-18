import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  BadgeCheck,
  CheckCircle2,
  FolderGit2,
  GitPullRequest,
  History,
  KeyRound,
  LayoutDashboard,
  Menu,
  X,
} from 'lucide-react';
import { api, getStoredApiToken, setStoredApiToken } from '../services/api';
import type { DashboardStats, SystemStatus } from '../types';

const INSPECTOR_PATHS = [
  '/failures',
  '/failure-details',
  '/diagnosis',
  '/patches',
  '/sandbox',
  '/security',
];

function BrandMark() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="2" y="2" width="20" height="20" rx="3" stroke="#191816" strokeWidth="1.75" />
      <path d="M7 9.5H13.5M7 14.5H11" stroke="#191816" strokeWidth="1.75" strokeLinecap="square" />
      <path d="M15.5 9.5V15.5M12.5 12.5H18.5" stroke="#1B4FD8" strokeWidth="1.9" strokeLinecap="square" />
    </svg>
  );
}

export function Layout() {
  const location = useLocation();
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [tokenSaved, setTokenSaved] = useState<boolean>(() => Boolean(getStoredApiToken()));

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

  const isInspectorRoute = INSPECTOR_PATHS.some((prefix) =>
    location.pathname.startsWith(prefix),
  );

  const activeAiLabel = status
    ? status.deepseek_configured
      ? 'DeepSeek'
      : status.darkbloom_configured
      ? 'Darkbloom'
      : status.gemini_configured
      ? 'Gemini'
      : status.claude_configured
      ? 'Claude Code'
      : 'Demo adapter'
    : null;

  const handleConfigureToken = () => {
    const current = getStoredApiToken();
    const next = window.prompt(
      'Enter PatchGuard API Bearer token (leave blank to clear):',
      current,
    );
    if (next === null) return;
    setStoredApiToken(next);
    setTokenSaved(Boolean(next.trim()));
  };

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
    <div className="flex min-h-screen bg-canvas text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-accent focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-surface"
      >
        Skip to main content
      </a>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-ink/45 lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-60 shrink-0 flex-col overflow-y-auto border-r border-hairline bg-surface transition-transform duration-150 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full invisible lg:visible'
        }`}
      >
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-hairline px-5">
          <NavLink
            to="/"
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-2.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <BrandMark />
            <span className="font-display text-xl font-semibold tracking-tight text-ink leading-none">
              PatchGuard
            </span>
          </NavLink>
          <button
            type="button"
            id="menu-close"
            aria-label="Close navigation menu"
            className="rounded p-1.5 text-ink-muted hover:bg-recessed hover:text-ink lg:hidden"
            onClick={() => setMobileOpen(false)}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {status?.demo_mode_active && (
          <div className="mx-4 mt-4 border-l-2 border-[#B45309] bg-[#FEF7EC] px-3 py-1.5 text-xs font-medium text-[#92400E]">
            Demo adapter active
          </div>
        )}

        <nav aria-label="Main navigation" className="flex-1 space-y-0.5 px-3 py-4">
          {navItems.map(({ to, label, icon: Icon, badge, activeOverride }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) => {
                const active = activeOverride !== undefined ? activeOverride : isActive;
                return `flex items-center justify-between gap-2 rounded px-3 py-2 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  active
                    ? 'bg-ink text-surface'
                    : 'text-ink-muted hover:bg-recessed hover:text-ink'
                }`;
              }}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </span>
              {badge !== undefined && (
                <span className="rounded bg-accent-tint px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-accent">
                  {badge}
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        {status && (
          <div className="mx-4 mb-5 space-y-1.5 border-t border-hairline px-1 pt-4 text-xs">
            <StatusLine label={`AI: ${activeAiLabel}`} ok={activeAiLabel !== 'Demo adapter'} />
            <StatusLine label="GitHub" ok={status.github_configured} />
            <StatusLine
              label={status.docker_available ? 'Docker sandbox' : 'Tempdir runner'}
              ok={status.docker_available}
            />
            {status.api_auth_enabled && (
              <button
                type="button"
                onClick={handleConfigureToken}
                className="mt-2 flex w-full items-center justify-between rounded border border-hairline bg-canvas px-2 py-1 text-[11px] font-medium text-ink-muted transition hover:border-[#C8C2B4] hover:text-ink"
              >
                <span className="inline-flex items-center gap-1.5">
                  <KeyRound className="h-3 w-3" aria-hidden="true" />
                  API Token
                </span>
                <span className={tokenSaved ? 'text-[#166534]' : 'text-[#9F1239]'}>
                  {tokenSaved ? 'Set' : 'Missing'}
                </span>
              </button>
            )}
          </div>
        )}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-hairline bg-surface px-4 lg:hidden">
          <div className="flex items-center gap-3">
            <button
              type="button"
              id="menu-toggle"
              aria-expanded={mobileOpen}
              aria-label="Open navigation menu"
              className="rounded p-1.5 text-ink-muted hover:bg-recessed hover:text-ink lg:hidden"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="font-display text-lg font-semibold text-ink">PatchGuard</span>
          </div>
          {status?.demo_mode_active && (
            <span className="rounded border border-[#E7C697] bg-[#FEF7EC] px-2 py-0.5 text-[11px] font-medium text-[#92400E]">
              Demo
            </span>
          )}
        </header>

        <main id="main-content" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-9">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function StatusLine({ label, ok }: { label: string; ok: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 text-xs text-ink-muted">
      <span className="truncate">{label}</span>
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-[1px] ${ok ? 'bg-[#166534]' : 'bg-[#B45309]'}`}
        aria-hidden="true"
      />
      <span className="sr-only">{ok ? 'available' : 'fallback'}</span>
    </div>
  );
}
