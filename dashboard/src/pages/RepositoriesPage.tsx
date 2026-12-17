import { FormEvent, useEffect, useState } from 'react';
import { ExternalLink, FolderGit2, Plus, Shield, ShieldOff, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import type { Repository } from '../types';

export function RepositoriesPage() {
  const [repos, setRepos] = useState<Repository[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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

  return (
    <div className="max-w-5xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
          Repositories
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Allowlisted GitHub repositories monitored automatically via webhooks or the background poller.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      <form
        onSubmit={handleConnect}
        className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-12"
      >
        <div className="md:col-span-4">
          <label htmlFor="repo-name" className="mb-1 block text-xs font-medium text-slate-600">
            Repository (owner/name)
          </label>
          <input
            id="repo-name"
            type="text"
            required
            placeholder="octocat/hello-world"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        </div>
        <div className="md:col-span-2">
          <label htmlFor="repo-branch" className="mb-1 block text-xs font-medium text-slate-600">
            Default Branch
          </label>
          <input
            id="repo-branch"
            type="text"
            placeholder="main"
            value={defaultBranch}
            onChange={(e) => setDefaultBranch(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        </div>
        <div className="md:col-span-4">
          <label htmlFor="repo-desc" className="mb-1 block text-xs font-medium text-slate-600">
            Description (optional)
          </label>
          <input
            id="repo-desc"
            type="text"
            placeholder="Python service"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        </div>
        <div className="flex items-end md:col-span-2">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Connect
          </button>
        </div>
      </form>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="p-6 text-sm text-slate-500">Loading repositories...</div>
        ) : repos.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No repositories connected yet. Add an `owner/name` repository above.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Repository</th>
                  <th className="px-4 py-2.5">Branch</th>
                  <th className="px-4 py-2.5">Language</th>
                  <th className="px-4 py-2.5">Failures</th>
                  <th className="px-4 py-2.5">Allowlist</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {repos.map((repo) => (
                  <tr key={repo.id} className="transition-colors hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2 font-medium text-slate-900">
                        <FolderGit2 className="h-4 w-4 shrink-0 text-indigo-600" aria-hidden="true" />
                        <span>{repo.full_name}</span>
                        {repo.html_url && (
                          <a
                            href={repo.html_url}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open ${repo.full_name} on GitHub`}
                            className="text-slate-400 hover:text-indigo-600"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                      {repo.description && (
                        <div className="mt-0.5 text-xs text-slate-500">{repo.description}</div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {repo.default_branch}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">{repo.language}</td>
                    <td className="px-4 py-2.5 tabular-nums text-slate-700">{repo.failure_count}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleAllowlist(repo)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                          repo.is_allowed
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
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
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleDelete(repo)}
                        aria-label={`Remove ${repo.full_name}`}
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
