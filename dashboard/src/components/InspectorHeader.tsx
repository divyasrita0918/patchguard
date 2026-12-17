import { NavLink } from 'react-router-dom';
import {
  Activity,
  Bot,
  CheckCircle2,
  Code2,
  Container,
  GitBranch,
  GitCommit,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { FailureDetail, FailureSummary } from '../types';
import { StatusBadge } from './StatusBadge';

interface InspectorHeaderProps {
  title: string;
  subtitle: string;
  failures: FailureSummary[];
  selectedId: number | null;
  onSelect: (id: number) => void;
  failure: FailureDetail | null;
  showPicker?: boolean;
}

export function InspectorHeader({
  title,
  subtitle,
  failures,
  selectedId,
  onSelect,
  failure,
  showPicker = true,
}: InspectorHeaderProps) {
  const activeId = selectedId ?? failure?.id ?? failures[0]?.id ?? null;

  const stages = [
    {
      to: activeId ? `/failures/${activeId}` : '/failure-details',
      label: '1. Logs',
      icon: Activity,
      state: failure?.redacted_logs ? 'done' : 'idle',
    },
    {
      to: '/diagnosis',
      label: '2. AI Diagnosis',
      icon: Bot,
      state: failure?.diagnosis_json ? 'done' : 'idle',
    },
    {
      to: '/patches',
      label: '3. Code Diff',
      icon: Code2,
      state: failure?.patch_validation_json
        ? failure.patch_validation_json.valid
          ? 'done'
          : 'fail'
        : 'idle',
    },
    {
      to: '/sandbox',
      label: '4. Sandbox',
      icon: Container,
      state:
        failure?.sandbox_result_json != null
          ? failure.sandbox_result_json.passed
            ? 'done'
            : 'fail'
          : 'idle',
    },
    {
      to: '/security',
      label: '5. Security',
      icon: ShieldAlert,
      state:
        failure?.security_scan_json != null
          ? failure.security_scan_json.passed
            ? 'done'
            : 'fail'
          : 'idle',
    },
    {
      to: '/approval',
      label: '6. Approval',
      icon: CheckCircle2,
      state:
        failure?.status === 'APPROVED' || failure?.status === 'PR_CREATED'
          ? 'done'
          : failure?.status === 'REJECTED'
          ? 'fail'
          : 'idle',
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
            {title}
          </h1>
          <p className="mt-1 text-sm text-slate-600">{subtitle}</p>
        </div>

        {showPicker && failures.length > 0 && (
          <div className="flex items-center gap-2.5">
            <label htmlFor="job-switcher" className="sr-only">
              Select workflow failure
            </label>
            <select
              id="job-switcher"
              value={activeId ?? ''}
              onChange={(e) => onSelect(Number(e.target.value))}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 shadow-sm transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            >
              {failures.map((f) => (
                <option key={f.id} value={f.id}>
                  #{f.id} · {f.repository_name} ({f.branch}) — {f.status.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
            {failure && <StatusBadge status={failure.status} />}
          </div>
        )}
      </div>

      {failure && (
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5 px-1 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-4">
              <span className="font-semibold text-slate-900">
                #{failure.id} · {failure.repository_name}
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-slate-700">
                <GitBranch className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                {failure.branch}
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-slate-700">
                <GitCommit className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                {failure.commit_sha.slice(0, 7)}
              </span>
            </div>
            <StatusBadge status={failure.status} />
          </div>

          <nav aria-label="Failure inspection stages" className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
            {stages.map(({ to, label, icon: Icon, state }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  `flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                    isActive
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900'
                  }`
                }
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                </span>
                {state === 'done' && (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-label="Passed" />
                )}
                {state === 'fail' && (
                  <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" aria-label="Attention required" />
                )}
              </NavLink>
            ))}
          </nav>
        </div>
      )}
    </div>
  );
}
