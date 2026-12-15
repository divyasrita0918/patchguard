FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

RUN groupadd --gid 1000 sandboxuser \
    && useradd --uid 1000 --gid 1000 --create-home sandboxuser

RUN pip install --upgrade pip \
    && pip install pytest==8.3.4 pip-audit==2.7.3

WORKDIR /workspace
USER 1000:1000

CMD ["python", "-m", "pytest", "-v", "--tb=short"]
