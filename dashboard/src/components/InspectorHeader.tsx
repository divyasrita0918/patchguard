import { NavLink } from 'react-router-dom';
import { Check, GitBranch, GitCommit, X } from 'lucide-react';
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
      label: 'Logs',
      state: failure?.redacted_logs ? 'done' : 'idle',
    },
    {
      to: '/diagnosis',
      label: 'Diagnosis',
      state: failure?.diagnosis_json ? 'done' : 'idle',
    },
    {
      to: '/patches',
      label: 'Code Diff',
      state: failure?.patch_validation_json
        ? failure.patch_validation_json.valid
          ? 'done'
          : 'fail'
        : 'idle',
    },
    {
      to: '/sandbox',
      label: 'Sandbox',
      state:
        failure?.sandbox_result_json != null
          ? failure.sandbox_result_json.passed
            ? 'done'
            : 'fail'
          : 'idle',
    },
    {
      to: '/security',
      label: 'Security',
      state:
        failure?.security_scan_json != null
          ? failure.security_scan_json.passed
            ? 'done'
            : 'fail'
          : 'idle',
    },
    {
      to: '/approval',
      label: 'Approval',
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
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink sm:text-3xl">{title}</h1>
          <p className="mt-1 max-w-[65ch] text-sm text-ink-muted">{subtitle}</p>
        </div>

        {showPicker && failures.length > 0 && (
          <div>
            <label htmlFor="job-switcher" className="sr-only">
              Select workflow failure
            </label>
            <select
              id="job-switcher"
              value={activeId ?? ''}
              onChange={(e) => onSelect(Number(e.target.value))}
              className="rounded border border-hairline bg-surface px-3 py-1.5 text-xs font-medium text-ink transition focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25"
            >
              {failures.map((f) => (
                <option key={f.id} value={f.id}>
                  #{f.id} · {f.repository_name} ({f.branch})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {failure && (
        <div className="space-y-3 border-t border-hairline pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
            <div className="flex flex-wrap items-center gap-4">
              <span className="font-medium text-ink">
                <span className="font-mono text-ink-subtle">#{failure.id}</span> · {failure.repository_name}
              </span>
              <span className="inline-flex items-center gap-1 font-mono">
                <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                {failure.branch}
              </span>
              <span className="inline-flex items-center gap-1 font-mono">
                <GitCommit className="h-3.5 w-3.5" aria-hidden="true" />
                {failure.commit_sha.slice(0, 7)}
              </span>
            </div>
            <StatusBadge status={failure.status} />
          </div>

          <nav
            aria-label="Failure inspection stages"
            className="flex items-center gap-5 overflow-x-auto border-b border-hairline"
          >
            {stages.map(({ to, label, state }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  `-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:text-accent ${
                    isActive
                      ? 'border-accent text-ink'
                      : 'border-transparent text-ink-muted hover:text-ink'
                  }`
                }
              >
                <span>{label}</span>
                {state === 'done' && (
                  <Check className="h-3 w-3 text-[#166534]" aria-label="Passed" />
                )}
                {state === 'fail' && (
                  <X className="h-3 w-3 text-[#9F1239]" aria-label="Needs attention" />
                )}
              </NavLink>
            ))}
          </nav>
        </div>
      )}
    </div>
  );
}
