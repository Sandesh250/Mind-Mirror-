# ────────────────────────────────────────────────────────────────
# MindMirror · single-container build (SPA + FastAPI + Claude)
# ────────────────────────────────────────────────────────────────

# Stage 1 — build the frontend.
FROM node:20-alpine AS frontend-build
WORKDIR /app/frontend

COPY frontend/package*.json ./
RUN npm ci --include=dev

COPY frontend/ ./
RUN npm run build

# Stage 2 — Python runtime serving API + built SPA on one port.
FROM python:3.12-slim AS runtime
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install -r backend/requirements.txt

COPY backend/ ./backend/
COPY --from=frontend-build /app/frontend/dist ./frontend/dist

# Render / Fly / Railway inject PORT. Default to 8000 for local.
ENV PORT=8000
EXPOSE 8000

# Single uvicorn worker serving the SPA and the API together.
CMD ["sh", "-c", "uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
