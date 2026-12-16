import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Code2,
  Container,
  FolderGit2,
  GitPullRequest,
  History,
  LayoutDashboard,
  Menu,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import type { SystemStatus } from '../types';

const NAV_ITEMS = [
  { to: '/', label: 'Overview Dashboard', icon: LayoutDashboard },
  { to: '/repositories', label: 'GitHub Repositories', icon: FolderGit2 },
  { to: '/failures', label: 'CI/CD Failure History', icon: History },
  { to: '/failure-details', label: 'Failure Details', icon: Activity },
  { to: '/diagnosis', label: 'AI Diagnosis', icon: Bot },
  { to: '/patches', label: 'Proposed Code Changes', icon: Code2 },
  { to: '/sandbox', label: 'Sandbox Validation', icon: Container },
  { to: '/security', label: 'Security Scan Results', icon: ShieldAlert },
  { to: '/approval', label: 'Human Approval', icon: CheckCircle2 },
  { to: '/pull-requests', label: 'Generated Pull Requests', icon: GitPullRequest },
];

export function Layout() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    api.getStatus().then(setStatus).catch(() => {});
  }, []);

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 transform border-r border-slate-800/80 bg-slate-900/95 backdrop-blur transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-800 px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-white">PatchGuard</div>
              <div className="text-[11px] text-slate-400">AI CI/CD Auto-Repair</div>
            </div>
          </div>
          <button
            className="rounded-md p-1 text-slate-400 hover:text-white lg:hidden"
            onClick={() => setMobileOpen(false)}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="space-y-1 p-3">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{label}</span>
            </NavLink>
          ))}
        </nav>

        {status && (
          <div className="mx-3 mt-4 rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
            <div className="mb-2 font-semibold text-slate-300">Integrations</div>
            <div className="space-y-1.5 text-slate-400">
              <IntegrationRow label="DeepSeek AI" ok={status.deepseek_configured} />
              <IntegrationRow label="Darkbloom AI" ok={status.darkbloom_configured} />
              <IntegrationRow label="Gemini AI" ok={status.gemini_configured} />
              <IntegrationRow label="Claude Code" ok={status.claude_configured} />
              <IntegrationRow label="GitHub API" ok={status.github_configured} />
              <IntegrationRow label="Docker Sandbox" ok={status.docker_available} />
            </div>
          </div>
        )}
      </aside>

      {/* Main Content */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-800/80 bg-slate-950/90 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <button
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-sm font-medium text-slate-300">
              Autonomous CI/CD Diagnostics &amp; Human-Gated Repair
            </span>
          </div>

          <div className="flex items-center gap-3">
            {status?.demo_mode_active && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" />
                DEMO MODE ACTIVE
              </span>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function IntegrationRow({ label, ok }: { label: string; ok: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span>{label}</span>
      <span className={ok ? 'text-emerald-400' : 'text-amber-400'}>
        {ok ? 'Connected' : 'Demo/Off'}
      </span>
    </div>
  );
}
