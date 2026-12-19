"""GitHub REST API v3 client for PatchGuard."""

import base64
import io
import logging
import stat
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any, Dict, List, Optional

import httpx

from app.config import get_settings

logger = logging.getLogger(__name__)


class GitHubAPIError(Exception):
    """Raised when a GitHub API request fails."""

    def __init__(self, message: str, status_code: Optional[int] = None):
        super().__init__(message)
        self.status_code = status_code


class GitHubClient:
    """Async/Sync GitHub API client using httpx."""

    def __init__(self, token: Optional[str] = None, base_url: Optional[str] = None):
        settings = get_settings()
        self.token = (token if token is not None else settings.GITHUB_TOKEN).strip()
        self.base_url = (base_url or settings.GITHUB_API_BASE).rstrip("/")
        self.timeout = settings.GITHUB_TIMEOUT_SECONDS

    @property
    def is_configured(self) -> bool:
        return bool(self.token)

    def _headers(self) -> Dict[str, str]:
        headers = {
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "PatchGuard-Bot/1.0",
        }
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        return headers

    def _request(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        url = f"{self.base_url}{path}" if path.startswith("/") else path
        with httpx.Client(timeout=self.timeout, follow_redirects=True) as client:
            resp = client.request(method, url, headers=self._headers(), **kwargs)
        if resp.status_code >= 400:
            detail = resp.text[:400]
            raise GitHubAPIError(
                f"GitHub API {method} {path} failed ({resp.status_code}): {detail}",
                status_code=resp.status_code,
            )
        return resp

    def get_repository(self, full_name: str) -> Dict[str, Any]:
        """Fetch repository metadata."""
        return self._request("GET", f"/repos/{full_name}").json()

    def get_workflow_run(self, full_name: str, run_id: str) -> Dict[str, Any]:
        """Fetch workflow run metadata."""
        return self._request("GET", f"/repos/{full_name}/actions/runs/{run_id}").json()

    def list_workflow_runs(self, full_name: str, status: str = "failure", per_page: int = 10) -> List[Dict[str, Any]]:
        """List recent workflow runs for a repository."""
        data = self._request(
            "GET",
            f"/repos/{full_name}/actions/runs",
            params={"status": status, "per_page": per_page},
        ).json()
        return data.get("workflow_runs", [])

    def download_workflow_logs(self, full_name: str, run_id: str) -> str:
        """Download and concatenate text logs from a GitHub Actions workflow run zip."""
        resp = self._request("GET", f"/repos/{full_name}/actions/runs/{run_id}/logs")
        logs_buffer: List[str] = []
        with zipfile.ZipFile(io.BytesIO(resp.content)) as zf:
            for name in sorted(zf.namelist()):
                if name.endswith(".txt"):
                    with zf.open(name) as f:
                        content = f.read().decode("utf-8", errors="replace")
                        logs_buffer.append(f"=== {name} ===\n{content}")
        return "\n\n".join(logs_buffer)

    def get_file_content(self, full_name: str, file_path: str, ref: str = "main") -> Dict[str, Any]:
        """Get file content and SHA from GitHub."""
        data = self._request(
            "GET",
            f"/repos/{full_name}/contents/{file_path}",
            params={"ref": ref},
        ).json()
        decoded = ""
        if data.get("encoding") == "base64" and data.get("content"):
            decoded = base64.b64decode(data["content"]).decode("utf-8", errors="replace")
        return {
            "path": data.get("path", file_path),
            "sha": data.get("sha"),
            "content": decoded,
        }

    def download_repo_archive(
        self,
        full_name: str,
        ref: str,
        target_dir: Path,
        max_files: int = 1000,
        max_total_bytes: int = 150_000_000,
        max_file_bytes: int = 50_000_000,
    ) -> bool:
        """Download and safely extract a repository zipball for ref into target_dir."""
        ignored_parts = {".git", "__pycache__", ".venv", "venv", "node_modules", ".pytest_cache"}
        try:
            resp = self._request("GET", f"/repos/{full_name}/zipball/{ref}")
            root_resolved = target_dir.resolve()
            entries: List[tuple[zipfile.ZipInfo, Path]] = []
            total_bytes = 0
            with zipfile.ZipFile(io.BytesIO(resp.content)) as zf:
                for info in zf.infolist():
                    if info.is_dir() or stat.S_ISLNK(info.external_attr >> 16):
                        continue
                    parts = PurePosixPath(info.filename).parts
                    if len(parts) < 2:
                        continue
                    rel_parts = parts[1:]
                    if any(part in ("", ".", "..") or part in ignored_parts for part in rel_parts):
                        continue
                    if info.file_size > max_file_bytes:
                        continue
                    total_bytes += info.file_size
                    if len(entries) >= max_files or total_bytes > max_total_bytes:
                        logger.warning("Repo archive %s@%s exceeds extraction limit; falling back.", full_name, ref)
                        return False
                    dest = (root_resolved / Path(*rel_parts)).resolve()
                    if not dest.is_relative_to(root_resolved):
                        continue
                    entries.append((info, dest))

                for info, dest in entries:
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(zf.read(info))
            return len(entries) > 0
        except Exception as exc:
            logger.warning("Could not download archive for %s@%s: %s", full_name, ref, exc)
            return False

    def get_branch_sha(self, full_name: str, branch: str) -> str:
        """Get the latest commit SHA of a branch."""
        data = self._request("GET", f"/repos/{full_name}/git/ref/heads/{branch}").json()
        return data["object"]["sha"]

    def create_branch(self, full_name: str, new_branch: str, base_sha: str) -> Dict[str, Any]:
        """Create a new branch from base_sha."""
        return self._request(
            "POST",
            f"/repos/{full_name}/git/refs",
            json={"ref": f"refs/heads/{new_branch}", "sha": base_sha},
        ).json()

    def update_file(
        self,
        full_name: str,
        file_path: str,
        content: str,
        message: str,
        branch: str,
        sha: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Create or update a file on a branch."""
        encoded = base64.b64encode(content.encode("utf-8")).decode("ascii")
        payload: Dict[str, Any] = {
            "message": message,
            "content": encoded,
            "branch": branch,
        }
        if sha:
            payload["sha"] = sha
        return self._request(
            "PUT",
            f"/repos/{full_name}/contents/{file_path}",
            json=payload,
        ).json()

    def delete_file(
        self,
        full_name: str,
        file_path: str,
        message: str,
        branch: str,
        sha: str,
    ) -> Dict[str, Any]:
        """Delete a file on a branch."""
        return self._request(
            "DELETE",
            f"/repos/{full_name}/contents/{file_path}",
            json={"message": message, "branch": branch, "sha": sha},
        ).json()

    def create_pull_request(
        self,
        full_name: str,
        title: str,
        body: str,
        head: str,
        base: str,
    ) -> Dict[str, Any]:
        """Open a GitHub pull request."""
        return self._request(
            "POST",
            f"/repos/{full_name}/pulls",
            json={
                "title": title,
                "body": body,
                "head": head,
                "base": base,
                "draft": False,
            },
        ).json()
