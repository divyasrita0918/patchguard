import { FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, FolderGit2, Loader2, Plus, Radar, Shield, ShieldOff, Trash2 } from 'lucide-react';
import { useSelectedJob } from '../context/SelectedJobContext';
import { api } from '../services/api';
import type { FailureDetail, Repository } from '../types';

export function RepositoriesPage() {
  const { setSelectedJobId } = useSelectedJob();
  const [repos, setRepos] = useState<Repository[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<FailureDetail | null>(null);
  const [scanningId, setScanningId] = useState<number | null>(null);
  const [fullName, setFullName] = useState('');
  const [defaultBranch, setDefaultBranch] = useState('main');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadRepos = async () => {
    setLoading(true);
    setError(null);
    try {
      setRepos(await api.listRepositories());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load repositories');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRepos();
  }, []);

  const handleConnect = async (e: FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.connectRepository({
        full_name: fullName.trim(),
        default_branch: defaultBranch.trim() || 'main',
        language: 'Python',
        description: description.trim() || undefined,
        is_allowed: true,
      });
      setFullName('');
      setDescription('');
      await loadRepos();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect repository');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleAllowlist = async (repo: Repository) => {
    try {
      await api.updateRepository(repo.id, { is_allowed: !repo.is_allowed });
      await loadRepos();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update repository');
    }
  };

  const handleDelete = async (repo: Repository) => {
    if (!window.confirm(`Disconnect repository "${repo.full_name}"?`)) return;
    try {
      await api.deleteRepository(repo.id);
      await loadRepos();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove repository');
    }
  };

  const handleScan = async (repo: Repository) => {
    setScanningId(repo.id);
    setError(null);
    setScanResult(null);
    try {
      const failure = await api.scanRepository(repo.id, false);
      setSelectedJobId(failure.id);
      setScanResult(failure);
      await loadRepos();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to scan ${repo.full_name}`);
    } finally {
      setScanningId(null);
    }
  };

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink sm:text-3xl">Repositories</h1>
        <p className="mt-1.5 max-w-[65ch] text-sm text-ink-muted">
          GitHub repositories monitored by webhooks and the background workflow poller.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded border border-[#F4C7D0] bg-[#FDF2F4] px-4 py-3 text-sm text-[#9F1239]"
        >
          {error}
        </div>
      )}

      {scanResult && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#C1DEC9] bg-[#EFF6F1] px-4 py-3 text-sm text-[#166534]">
          <span>
            Queued run <strong>#{scanResult.id}</strong> ({scanResult.repository_name} ·{' '}
            <code>{scanResult.branch}</code>)
          </span>
          <Link
            to={`/failures/${scanResult.id}`}
            onClick={() => setSelectedJobId(scanResult.id)}
            className="rounded border border-[#A6D1B2] bg-surface px-2.5 py-1 text-xs font-semibold text-[#166534] hover:bg-canvas"
          >
            Inspect run
          </Link>
        </div>
      )}

      <form
        onSubmit={handleConnect}
        className="grid grid-cols-1 gap-3 rounded border border-hairline bg-surface p-4 md:grid-cols-12"
      >
        <div className="md:col-span-4">
          <label htmlFor="repo-name" className="mb-1 block text-xs font-medium text-ink-muted">
            Repository (owner/name)
          </label>
          <input
            id="repo-name"
            type="text"
            required
            placeholder="octocat/hello-world"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="w-full rounded border border-hairline bg-canvas px-3 py-1.5 text-sm text-ink placeholder-ink-subtle focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
        </div>
        <div className="md:col-span-2">
          <label htmlFor="repo-branch" className="mb-1 block text-xs font-medium text-ink-muted">
            Branch
          </label>
          <input
            id="repo-branch"
            type="text"
            placeholder="main"
            value={defaultBranch}
            onChange={(e) => setDefaultBranch(e.target.value)}
            className="w-full rounded border border-hairline bg-canvas px-3 py-1.5 font-mono text-sm text-ink placeholder-ink-subtle focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
        </div>
        <div className="md:col-span-4">
          <label htmlFor="repo-desc" className="mb-1 block text-xs font-medium text-ink-muted">
            Notes (optional)
          </label>
          <input
            id="repo-desc"
            type="text"
            placeholder="Python service"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded border border-hairline bg-canvas px-3 py-1.5 text-sm text-ink placeholder-ink-subtle focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/20"
          />
        </div>
        <div className="flex items-end md:col-span-2">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded bg-accent px-4 py-1.5 text-sm font-semibold text-surface transition hover:bg-accent-hover active:translate-y-px disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {submitting ? 'Adding...' : 'Connect'}
          </button>
        </div>
      </form>

      <div className="overflow-x-auto rounded border border-hairline bg-surface">
        {loading ? (
          <div className="p-6 text-sm text-ink-muted">Loading repositories...</div>
        ) : repos.length === 0 ? (
          <div className="p-8 text-sm text-ink-muted">
            No repositories connected yet. Enter an <code className="text-ink">owner/name</code> repository above.
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-hairline bg-recessed text-xs font-medium text-ink-muted">
              <tr>
                <th className="px-4 py-2.5">Repository</th>
                <th className="px-4 py-2.5">Branch</th>
                <th className="px-4 py-2.5">Language</th>
                <th className="px-4 py-2.5">Failures</th>
                <th className="px-4 py-2.5">Access</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {repos.map((repo) => (
                <tr key={repo.id} className="transition-colors hover:bg-canvas">
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2 font-medium text-ink">
                      <FolderGit2 className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                      <span>{repo.full_name}</span>
                      {repo.html_url && (
                        <a
                          href={repo.html_url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Open ${repo.full_name} on GitHub`}
                          className="text-ink-subtle hover:text-accent"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                    {repo.description && (
                      <div className="mt-0.5 text-xs text-ink-muted">{repo.description}</div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-ink-muted whitespace-nowrap">
                    {repo.default_branch}
                  </td>
                  <td className="px-4 py-2.5 text-ink-muted whitespace-nowrap">{repo.language}</td>
                  <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-ink">{repo.failure_count}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleAllowlist(repo)}
                      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        repo.is_allowed
                          ? 'border-[#C1DEC9] bg-[#EFF6F1] text-[#166534] hover:bg-[#E1F0E5]'
                          : 'border-[#F4C7D0] bg-[#FDF2F4] text-[#9F1239] hover:bg-[#FCE5EA]'
                      }`}
                    >
                      {repo.is_allowed ? (
                        <Shield className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <ShieldOff className="h-3 w-3" aria-hidden="true" />
                      )}
                      {repo.is_allowed ? 'Allowlisted' : 'Blocked'}
                    </button>
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleScan(repo)}
                        disabled={!repo.is_allowed || !repo.is_active || scanningId === repo.id}
                        title="Fetch latest failed GitHub Actions run"
                        className="inline-flex items-center gap-1 rounded border border-hairline bg-canvas px-2.5 py-1 text-xs font-medium text-ink transition hover:border-[#C8C2B4] hover:bg-recessed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        {scanningId === repo.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Radar className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Scan
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(repo)}
                        aria-label={`Remove ${repo.full_name}`}
                        className="rounded p-1.5 text-ink-subtle transition hover:bg-[#FDF2F4] hover:text-[#9F1239] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9F1239]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
