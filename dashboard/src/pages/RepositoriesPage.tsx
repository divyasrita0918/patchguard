import { FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderGit2, Play, Plus, Shield, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import type { Repository } from '../types';

export function RepositoriesPage() {
  const navigate = useNavigate();
  const [repos, setRepos] = useState<Repository[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fullName, setFullName] = useState('');
  const [defaultBranch, setDefaultBranch] = useState('main');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [scanningId, setScanningId] = useState<number | null>(null);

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
    loadRepos();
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
    try {
      const failure = await api.scanRepository(repo.id);
      navigate(`/failures/${failure.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to scan repository');
    } finally {
      setScanningId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Connected GitHub Repositories</h1>
        <p className="mt-1 text-sm text-slate-400">
          Manage allowlisted repositories and configure GitHub Actions webhook delivery.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <form
        onSubmit={handleConnect}
        className="grid grid-cols-1 gap-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5 md:grid-cols-4"
      >
        <input
          type="text"
          required
          placeholder="owner/repository"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
        />
        <input
          type="text"
          placeholder="Default branch (main)"
          value={defaultBranch}
          onChange={(e) => setDefaultBranch(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
        />
        <input
          type="text"
          placeholder="Description (optional)"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          Connect Repository
        </button>
      </form>

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 overflow-hidden">
        {loading ? (
          <div className="p-6 text-sm text-slate-400">Loading repositories...</div>
        ) : repos.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            No repositories connected yet. Connect one above or trigger a demo from the Overview page.
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 bg-slate-950/60 text-xs uppercase text-slate-400">
              <tr>
                <th className="px-5 py-3">Repository</th>
                <th className="px-5 py-3">Branch</th>
                <th className="px-5 py-3">Language</th>
                <th className="px-5 py-3">Failures</th>
                <th className="px-5 py-3">Allowlist</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {repos.map((repo) => (
                <tr key={repo.id} className="hover:bg-slate-800/30">
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-2 font-medium text-white">
                      <FolderGit2 className="h-4 w-4 text-emerald-400" />
                      {repo.full_name}
                    </div>
                    {repo.description && (
                      <div className="mt-0.5 text-xs text-slate-400">{repo.description}</div>
                    )}
                  </td>
                  <td className="px-5 py-3.5 font-mono text-xs text-slate-300">{repo.default_branch}</td>
                  <td className="px-5 py-3.5 text-slate-300">{repo.language}</td>
                  <td className="px-5 py-3.5 text-slate-300">{repo.failure_count}</td>
                  <td className="px-5 py-3.5">
                    <button
                      onClick={() => toggleAllowlist(repo)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        repo.is_allowed
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      <Shield className="h-3 w-3" />
                      {repo.is_allowed ? 'Allowlisted' : 'Blocked'}
                    </button>
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        onClick={() => handleScan(repo)}
                        disabled={scanningId === repo.id || !repo.is_allowed}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600/20 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-600/30 disabled:opacity-40"
                        title="Fetch latest failed GitHub Actions run and start repair"
                      >
                        <Play className="h-3.5 w-3.5" />
                        {scanningId === repo.id ? 'Scanning...' : 'Scan'}
                      </button>
                      <button
                        onClick={() => handleDelete(repo)}
                        className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                        title="Remove repository"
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
