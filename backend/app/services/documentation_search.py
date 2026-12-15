"""Official documentation search for error remediation context."""

import logging
from typing import Any, Dict, List
from urllib.parse import quote_plus

import httpx

logger = logging.getLogger(__name__)

CURATED_DOCS: Dict[str, List[Dict[str, str]]] = {
    "TEST_FAILURE": [
        {
            "title": "pytest: How to write and report assertions in tests",
            "url": "https://docs.pytest.org/en/stable/how-to/assert.html",
            "source": "docs.pytest.org",
            "summary": "Official pytest guide on assertion introspection, expected vs actual comparisons, and debugging failed assertions.",
        },
        {
            "title": "Python Built-in Types & Numeric Operations",
            "url": "https://docs.python.org/3/library/stdtypes.html#numeric-types-int-float-complex",
            "source": "docs.python.org",
            "summary": "Official Python documentation on arithmetic operators, floating-point precision, and numeric expressions.",
        },
    ],
    "IMPORT_ERROR": [
        {
            "title": "Python Import System & Module Resolution",
            "url": "https://docs.python.org/3/reference/import.html",
            "source": "docs.python.org",
            "summary": "Official Python reference for module search paths, sys.path, and resolving ImportError / ModuleNotFoundError.",
        },
    ],
    "DEPENDENCY_ERROR": [
        {
            "title": "pip-audit: Auditing Python environments for known vulnerabilities",
            "url": "https://pypi.org/project/pip-audit/",
            "source": "pypi.org",
            "summary": "Official pip-audit documentation for scanning requirements.txt and upgrading vulnerable packages.",
        },
    ],
    "SYNTAX_ERROR": [
        {
            "title": "Python Errors and Exceptions",
            "url": "https://docs.python.org/3/tutorial/errors.html",
            "source": "docs.python.org",
            "summary": "Official Python tutorial covering SyntaxError, IndentationError, and exception handling.",
        },
    ],
}


def search_documentation(
    error_classification: str,
    keywords: List[str],
    timeout_seconds: int = 8,
) -> List[Dict[str, Any]]:
    """
    Search official Python / pytest documentation and return relevant references.
    Combines live PyPI/Python docs lookup (if reachable) with curated official docs.
    """
    results: List[Dict[str, Any]] = []
    seen_urls = set()

    # Attempt lightweight live lookup against PyPI JSON or DuckDuckGo instant answer API
    for kw in keywords[:2]:
        try:
            query = quote_plus(f"{kw} site:docs.python.org OR site:docs.pytest.org")
            with httpx.Client(timeout=timeout_seconds, follow_redirects=True) as client:
                resp = client.get(
                    "https://api.duckduckgo.com/",
                    params={"q": kw, "format": "json", "no_html": "1", "skip_disambig": "1"},
                )
                if resp.status_code == 200:
                    data = resp.json()
                    abstract_url = data.get("AbstractURL")
                    abstract_text = data.get("AbstractText")
                    if abstract_url and abstract_text and abstract_url not in seen_urls:
                        seen_urls.add(abstract_url)
                        results.append(
                            {
                                "title": data.get("Heading") or f"Documentation: {kw}",
                                "url": abstract_url,
                                "source": data.get("AbstractSource") or "web-reference",
                                "summary": abstract_text[:300],
                                "retrieval_mode": "live_search",
                            }
                        )
        except Exception as exc:
            logger.debug("Live documentation search skipped/unavailable for '%s': %s", kw, exc)

    # Always include curated official documentation for the error classification
    curated = CURATED_DOCS.get(error_classification, CURATED_DOCS["TEST_FAILURE"])
    for item in curated:
        if item["url"] not in seen_urls:
            seen_urls.add(item["url"])
            results.append({**item, "retrieval_mode": "official_docs_index"})

    return results[:5]
